import { useState } from "react";
import { FileUp, X, PackagePlus } from "lucide-react";
import {
  productService,
  type ProductDto,
  type ProductImportItem,
  type ProductUnit,
} from "@/services/api/productService";
import { Toast } from "@/hooks/Dialog";

type Props = {
  products: ProductDto[];
  suppliers: string[];
  onClose: () => void;
  onSuccess: () => Promise<void>;
};

const money = (value: number) =>
  value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });

const decimal = (value: string) =>
  Number(value.replace(/\./g, "").replace(",", "."));

const parseUnit = (value: string): ProductUnit => {
  const unit = value.trim().toUpperCase();

  if (["UN", "UND", "UNID", "UNIDADE", "PC", "PÇ"].includes(unit))
    return "unidade";

  if (unit === "KG") return "kg";
  if (unit === "G" || unit === "GR") return "g";
  if (unit === "MG") return "mg";

  throw new Error(`Unidade ${value} não suportada. Confira a embalagem.`);
};

function field(parent: Element, name: string) {
  return parent.getElementsByTagNameNS("*", name)[0]
    ?.textContent?.trim() || "";
}

function productCode(
  barcode: string,
  supplierCode: string,
  key: string
) {
  if (/^\d{8}$|^\d{12,14}$/.test(barcode) &&
      !/^0+$/.test(barcode)) return barcode;

  if (!supplierCode)
    throw new Error("Produto sem código identificável.");

  return `${key.slice(6, 20)}:${supplierCode}`;
}

function groupItems(items: ProductImportItem[]) {
  const grouped = new Map<string, ProductImportItem>();

  for (const item of items) {
    const code = item.code.toLowerCase();
    const old = grouped.get(code);

    if (!old) {
      grouped.set(code, item);
      continue;
    }

    if (old.unit !== item.unit || old.name !== item.name)
      throw new Error(`Código ambíguo: ${item.code}`);

    const quantity = old.quantity + item.quantity;

    grouped.set(code, {
      ...old,
      quantity,
      cost: (
        old.quantity * old.cost +
        item.quantity * item.cost
      ) / quantity,
    });
  }

  return Array.from(grouped.values());
}

async function readXml(file: File) {
  const text = await file.text();

  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("XML inválido.");

  const xml = new DOMParser().parseFromString(
    text, "application/xml"
  );

  if (xml.querySelector("parsererror"))
    throw new Error("Não foi possível ler o XML.");

  const invoices = xml.getElementsByTagNameNS("*", "infNFe");

  if (invoices.length !== 1)
    throw new Error("Selecione um XML contendo uma única NF-e.");

  const invoice = invoices[0];
  const key = (invoice.getAttribute("Id") || "").replace(/^NFe/, "");

  if (!/^\d{44}$/.test(key))
    throw new Error("Chave da NF-e inválida.");

  const emit = invoice.getElementsByTagNameNS("*", "emit")[0];

  if (!emit)
    throw new Error("Fornecedor não identificado.");

  const supplier = field(emit, "xFant") || field(emit, "xNome");

  const items = Array.from(
    invoice.getElementsByTagNameNS("*", "det")
  ).map((det): ProductImportItem => {
    const prod = det.getElementsByTagNameNS("*", "prod")[0];

    if (!prod)
      throw new Error("Item inválido no XML.");

    return {
      code: productCode(
        field(prod, "cEAN"),
        field(prod, "cProd"),
        key,
      ),
      name: field(prod, "xProd"),
      unit: parseUnit(field(prod, "uCom")),
      quantity: Number(field(prod, "qCom")),
      cost: Number(field(prod, "vUnCom")),
      salePrice: 0,
    };
  });

  return { key, supplier, items };
}

async function readPdf(file: File) {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import(
    "pdfjs-dist/build/pdf.worker.min.mjs?url"
  );

  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
  }).promise;

  const lines: string[] = [];

  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();

      const rows = new Map<number, {
        x: number;
        text: string;
      }[]>();

      for (const item of content.items) {
        if (!("str" in item)) continue;

        const y = Math.round(item.transform[5] / 3) * 3;
        const row = rows.get(y) || [];

        row.push({
          x: item.transform[4],
          text: item.str,
        });

        rows.set(y, row);
      }

      for (const [, row] of [...rows].sort(
        (a, b) => b[0] - a[0]
      )) {
        lines.push(
          row.sort((a, b) => a.x - b.x)
            .map(item => item.text)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim()
        );
      }
    }
  } finally {
    await pdf.destroy();
  }

  const text = lines.join("\n");

  const keys = Array.from(new Set(
    (text.match(
      /\b(?:\d{4}[ \t]+){10}\d{4}\b|\b\d{44}\b/g
    ) || []).map(key => key.replace(/\s/g, ""))
  ));

  if (keys.length !== 1)
    throw new Error(
      "Não foi possível identificar uma única chave no PDF. Utilize o XML."
    );

  const key = keys[0];
  const items: ProductImportItem[] = [];

  // Layout comum de DANFE:
  // Código | Descrição | NCM | CST | CFOP | UN | QTD | V.UNIT | V.TOTAL
  const pattern =
    /^(\S+)\s+(.+?)\s+(\d{8})\s+\d{2,4}\s+\d{4}\s+([A-ZÇ]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)(?:\s|$)/i;

  for (const line of lines) {
    const match = line.match(pattern);

    if (!match) continue;

    const quantity = decimal(match[5]);
    const cost = decimal(match[6]);
    const total = decimal(match[7]);

    if (Math.abs(quantity * cost - total) > 0.10)
      throw new Error(
        `Valores inconsistentes no PDF: ${match[2]}. Utilize o XML.`
      );

    items.push({
      code: productCode("", match[1], key),
      name: match[2].trim(),
      unit: parseUnit(match[4]),
      quantity,
      cost,
      salePrice: 0,
    });
  }

  if (!items.length)
    throw new Error(
      "Layout do PDF não reconhecido ou arquivo digitalizado. Utilize o XML."
    );

  return { key, supplier: "", items };
}

export default function ProductImportModal({
  products,
  suppliers,
  onClose,
  onSuccess,
}: Props) {
  const [items, setItems] = useState<ProductImportItem[]>([]);
  const [key, setKey] = useState("");
  const [supplier, setSupplier] = useState("");
  const [fileName, setFileName] = useState("");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isPdf, setIsPdf] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [completed, setCompleted] = useState(false);

  const findProduct = (code: string) =>
    products.find(
      p => p.productCode.trim().toLowerCase() ===
        code.trim().toLowerCase()
    );

  const readFile = async (file?: File) => {
    if (!file) return;

    setReading(true);
    setItems([]);
    setKey("");
    setReviewed(false);

    try {
      if (file.size > 20 * 1024 * 1024)
        throw new Error("Arquivo maior que 20 MB.");

      const pdf = /\.pdf$/i.test(file.name);

      if (!pdf && !/\.xml$/i.test(file.name))
        throw new Error("Selecione um PDF ou XML.");

      const result = pdf
        ? await readPdf(file)
        : await readXml(file);

      const grouped = groupItems(result.items);

      if (!grouped.length)
        throw new Error("Nenhum produto encontrado.");

      if (grouped.some(item =>
        !item.name ||
        !Number.isFinite(item.quantity) ||
        !Number.isFinite(item.cost) ||
        item.quantity <= 0 ||
        item.cost <= 0
      ))
        throw new Error("O arquivo contém produtos inválidos.");

      setItems(grouped);
      setKey(result.key);
      setFileName(file.name);
      setIsPdf(pdf);

      setSupplier(
        suppliers.find(s =>
          s.toLowerCase() === result.supplier.toLowerCase()
        ) || ""
      );

    } catch (error) {
      Toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível ler o arquivo."
      );
    } finally {
      setReading(false);
    }
  };

  const update = (
    index: number,
    changes: Partial<ProductImportItem>
  ) => {
    setReviewed(false);
    setItems(current => current.map(
      (item, i) => i === index
        ? { ...item, ...changes }
        : item
    ));
  };

  const newCount = items.filter(
    item => !findProduct(item.code)
  ).length;

  const confirm = async () => {
    if (saving || completed) return;

    if (!items.length || !key)
      return Toast.error("Selecione a nota fiscal.");

    if (isPdf && !reviewed)
      return Toast.error("Confira todos os itens do PDF.");

    if (newCount > 0 && !supplier)
      return Toast.error("Selecione o fornecedor.");

    if (items.some(item =>
      !findProduct(item.code) && !(item.salePrice > 0)
    ))
      return Toast.error("Informe os preços de venda dos novos produtos.");

    setSaving(true);

    try {
      await productService.importInvoice({
        chaveNota: key,
        fornecedor: supplier || "Reposição de estoque",
        items,
      });

      setCompleted(true);
      Toast.success("Nota fiscal importada com sucesso!");

      try {
        await onSuccess();
      } catch {
        Toast.error(
          "Importação concluída. Atualize a lista de produtos."
        );
      }

      onClose();
    } catch (error) {
      Toast.error(
        error instanceof Error
          ? error.message
          : "Erro ao importar nota fiscal."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3">
      <div className="card flex max-h-[92vh] w-full max-w-6xl flex-col rounded-2xl">
        <header className="flex items-center justify-between border-b border-border-primary p-5">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-semibold text-text-primary">
              <PackagePlus size={22} />
              Importar nota fiscal
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Cadastre produtos e atualize seu estoque.
            </p>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={22} />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-auto p-5">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-border-primary p-6">
            <FileUp size={30} />
            <span className="font-semibold">
              {reading
                ? "Lendo arquivo..."
                : "Selecionar PDF ou XML"}
            </span>
            <span className="text-sm text-text-secondary">
              {fileName || "Prefira o XML da nota fiscal"}
            </span>
            <input
              className="hidden"
              type="file"
              accept=".xml,.pdf,application/pdf,text/xml,application/xml"
              disabled={reading || saving || completed}
              onChange={event => {
                void readFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>

          {items.length > 0 && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  ["Produtos", items.length],
                  ["Novos", newCount],
                  ["Reposições", items.length - newCount],
                  ["Total de custo", money(items.reduce(
                    (sum, item) => sum + item.quantity * item.cost, 0
                  ))],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-xl border border-border-primary p-3"
                  >
                    <p className="text-sm text-text-secondary">
                      {label}
                    </p>
                    <p className="text-lg font-bold text-text-primary">
                      {value}
                    </p>
                  </div>
                ))}
              </div>

              <label className="block text-sm">
                Fornecedor
                <select
                  className="mt-1 w-full rounded-lg border border-border-primary bg-transparent p-2"
                  value={supplier}
                  disabled={saving}
                  onChange={event => setSupplier(event.target.value)}
                >
                  <option value="">Selecione o fornecedor</option>
                  {suppliers.map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border-primary">
                      <th className="p-3">Produto / código</th>
                      <th className="p-3">Situação</th>
                      <th className="p-3">Entrada</th>
                      <th className="p-3">Custo unit.</th>
                      <th className="p-3">Preço de venda</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      const existing = findProduct(item.code);

                      return (
                        <tr
                          key={index}
                          className="border-b border-border-primary"
                        >
                          <td className="min-w-56 p-3">
                            <p className="font-medium">{item.name}</p>
                            <input
                              className="mt-1 w-full rounded border border-border-primary bg-transparent p-1 text-xs"
                              value={item.code}
                              disabled={saving}
                              onChange={event => update(index, {
                                code: event.target.value,
                              })}
                              aria-label="Código do produto"
                            />
                            {!existing && (
                              <select
                                className="mt-1 w-full rounded border border-border-primary bg-transparent p-1 text-xs"
                                value=""
                                disabled={saving}
                                onChange={event => {
                                  if (event.target.value)
                                    update(index, {
                                      code: event.target.value,
                                    });
                                }}
                              >
                                <option value="">
                                  Vincular a produto existente
                                </option>
                                {products.map(product => (
                                  <option
                                    key={product.id}
                                    value={product.productCode}
                                  >
                                    {product.productName}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>

                          <td className="p-3">
                            <span className={
                              existing
                                ? "text-blue-500"
                                : "text-green-500"
                            }>
                              {existing
                                ? "Reposição"
                                : "Novo produto"}
                            </span>
                            {existing && (
                              <p className="text-xs text-text-secondary">
                                {existing.productName}
                              </p>
                            )}
                          </td>

                          <td className="p-3">
                            +{item.quantity} {item.unit}
                          </td>

                          <td className="p-3">
                            {money(item.cost)}
                          </td>

                          <td className="p-3">
                            {existing ? (
                              <span>
                                {existing.productSalePrice}
                              </span>
                            ) : (
                              <input
                                className="w-28 rounded-lg border border-border-primary bg-transparent p-2"
                                type="number"
                                min="0.01"
                                step="0.01"
                                placeholder="R$ 0,00"
                                disabled={saving}
                                value={item.salePrice || ""}
                                onChange={event =>
                                  update(index, {
                                    salePrice: Number(event.target.value),
                                  })
                                }
                              />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {isPdf && (
                <label className="flex items-start gap-2 rounded-lg border border-border-primary p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    disabled={saving}
                    onChange={event => setReviewed(event.target.checked)}
                  />
                  Conferi todos os produtos, quantidades e valores
                  com a nota fiscal original.
                </label>
              )}

              <p className="text-xs text-text-secondary">
                Chave da nota: {key}
              </p>
            </>
          )}
        </div>

        <footer className="flex justify-end gap-3 border-t border-border-primary p-5">
          <button
            type="button"
            className="rounded-lg border border-border-primary px-4 py-2"
            disabled={saving}
            onClick={onClose}
          >
            Cancelar
          </button>

          <button
            type="button"
            className="btn-primary rounded-lg px-5 py-2 disabled:opacity-50"
            disabled={
              saving || reading || completed ||
              !items.length || (isPdf && !reviewed)
            }
            onClick={() => void confirm()}
          >
            {saving ? "Importando..." : "Confirmar importação"}
          </button>
        </footer>
      </div>
    </div>
  );
}
