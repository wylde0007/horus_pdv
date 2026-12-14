import { useState } from "react";
import { FileUp, X, PackagePlus } from "lucide-react";
import {
  productService,
  type ProductDto,
  type ProductImportItem,
  type ProductUnit,
} from "@/services/api/productService";
import { Toast } from "@/hooks/Dialog";

type SupplierData = {
  cnpj: string;
  companyName: string;
  fantasyName: string;
  stateRegistration: string;
  cep: string;
  city: string;
  state: string;
  address: string;
  neighborhood: string;
  streetComplement: string;
  number: string;
  telephone: string;
  email: string;
};

type ImportVariant = {
  code: string;
  unit: ProductUnit;
  quantity: number;
  cost: number;
  label: string;
};

type ImportRow = ProductImportItem & {
  variants?: ImportVariant[];
  sourceInfo?: string;
  sourceTotal?: number;
};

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

function groupItems(items: ImportRow[]) {
  const grouped = new Map<string, ImportRow>();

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
      variants: undefined,
      sourceTotal:
        (old.sourceTotal ?? old.quantity * old.cost) +
        (item.sourceTotal ?? item.quantity * item.cost),
      quantity: Math.round(quantity * 1000) / 1000,
      cost: (
        old.quantity * old.cost +
        item.quantity * item.cost
      ) / quantity,
    });
  }

  return Array.from(grouped.values());
}


function tryUnit(value: string): ProductUnit | null {
  try {
    return parseUnit(value);
  } catch {
    return null;
  }
}

function validBarcode(value: string) {
  return /^(?:\d{8}|\d{12,14})$/.test(value)
    && !/^0+$/.test(value);
}

async function readXml(
  file: File,
  products: ProductDto[]
) {
  const text = await file.text();

  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("XML inválido.");

  const xml = new DOMParser().parseFromString(
    text, "application/xml"
  );

  if (xml.querySelector("parsererror"))
    throw new Error("Não foi possível ler o XML.");

  const invoices =
    xml.getElementsByTagNameNS("*", "infNFe");

  if (invoices.length !== 1)
    throw new Error(
      "Selecione um XML contendo uma única NF-e."
    );

  const invoice = invoices[0];

  const key = (
    invoice.getAttribute("Id") || ""
  ).replace(/^NFe/, "");

  if (!/^\d{44}$/.test(key))
    throw new Error("Chave da NF-e inválida.");

  const protocol =
    xml.getElementsByTagNameNS("*", "infProt")[0];

  if (!protocol ||
      !["100", "150"].includes(field(protocol, "cStat")) ||
      field(protocol, "chNFe") !== key)
    throw new Error(
      "XML sem protocolo de autorização correspondente."
    );

  const emit =
    invoice.getElementsByTagNameNS("*", "emit")[0];

  const dest =
    invoice.getElementsByTagNameNS("*", "dest")[0];

  if (!emit || !dest)
    throw new Error(
      "Emitente ou destinatário não identificado."
    );

  const address =
    emit.getElementsByTagNameNS("*", "enderEmit")[0];

  const addressField = (name: string) =>
    address ? field(address, name) : "";

  const supplierData: SupplierData = {
    cnpj: field(emit, "CNPJ"),
    companyName: field(emit, "xNome"),
    fantasyName:
      field(emit, "xFant") || field(emit, "xNome"),
    stateRegistration: field(emit, "IE"),
    cep: addressField("CEP"),
    city: addressField("xMun"),
    state: addressField("UF"),
    address: addressField("xLgr"),
    neighborhood: addressField("xBairro"),
    streetComplement: addressField("xCpl"),
    number: addressField("nro"),
    telephone: addressField("fone"),
    email: field(emit, "email"),
  };

  const recipientCnpj = field(dest, "CNPJ");

  if (supplierData.cnpj !== key.slice(6, 20))
    throw new Error("CNPJ do fornecedor inconsistente.");

  if (!/^\d{14}$/.test(recipientCnpj))
    throw new Error("CNPJ do destinatário inválido.");

  const items = Array.from(
    invoice.getElementsByTagNameNS("*", "det")
  ).map((det): ImportRow => {
    const prod =
      det.getElementsByTagNameNS("*", "prod")[0];

    if (!prod)
      throw new Error("Produto inválido.");

    const name = field(prod, "xProd");
    const internalCode = field(prod, "cProd");

    const commercialBarcode = field(prod, "cEAN");
    const taxBarcode = field(prod, "cEANTrib");

    const commercialUnit = field(prod, "uCom");
    const taxUnit = field(prod, "uTrib");

    const commercialQuantity = Number(
      field(prod, "qCom")
    );

    const taxQuantity = Number(
      field(prod, "qTrib")
    );

    const commercialCost = Number(
      field(prod, "vUnCom")
    );

    const taxCost = Number(
      field(prod, "vUnTrib")
    );

    const lineTotal = Number(field(prod, "vProd"));

    const variants: ImportVariant[] = [];

    const addVariant = (
      barcode: string,
      unit: ProductUnit | null,
      quantity: number,
      cost: number,
      label: string
    ) => {
      if (!unit ||
          !Number.isFinite(quantity) ||
          !Number.isFinite(cost) ||
          quantity <= 0 || cost <= 0) return;

      if (unit === "unidade" &&
          !Number.isInteger(quantity)) return;

      if (Math.abs(quantity * 1000 -
          Math.round(quantity * 1000)) > 0.000001)
        return;

      if (!Number.isFinite(lineTotal) ||
          Math.abs(quantity * cost - lineTotal) > 0.10)
        return;

      const code = productCode(
        barcode, internalCode, key
      );

      if (!variants.some(v =>
        v.code === code &&
        v.unit === unit &&
        v.quantity === quantity
      )) {
        variants.push({
          code,
          unit,
          quantity,
          cost,
          label,
        });
      }
    };

    const normalizedCommercial =
      tryUnit(commercialUnit);

    const normalizedTax =
      tryUnit(taxUnit);

    const packaged = !normalizedCommercial;

    // Para caixas, pacotes e fardos, sugere a
    // unidade tributável quando ela é suportada.
    if (packaged) {
      addVariant(
        taxBarcode,
        normalizedTax,
        taxQuantity,
        taxCost,
        `Tributável: ${taxQuantity} ${taxUnit}`
      );
    }

    addVariant(
      commercialBarcode,
      normalizedCommercial,
      commercialQuantity,
      commercialCost,
      `Comercial: ${commercialQuantity} ${commercialUnit}`
    );

    addVariant(
      taxBarcode,
      normalizedTax,
      taxQuantity,
      taxCost,
      `Tributável: ${taxQuantity} ${taxUnit}`
    );

    // Permite controlar a embalagem inteira
    // como unidade, mediante conferência.
    if (packaged &&
        /^(CX|CAIXA|PCT|PC|PAC|FD|FARDO|DISPLAY|DP|KIT)$/i
          .test(commercialUnit)) {
      addVariant(
        commercialBarcode,
        "unidade",
        commercialQuantity,
        commercialCost,
        `Embalagem inteira: ${commercialQuantity} ${commercialUnit}`
      );
    }

    if (!variants.length)
      throw new Error(
        `Não foi possível converter a unidade de ${name}.`
      );

    const existingMatches = variants.filter(
      variant => products.some(product =>
        product.productCode.trim().toLowerCase() ===
          variant.code.toLowerCase() &&
        product.productUnit === variant.unit
      )
    );

    const distinctMatches = new Set(
      existingMatches.map(v =>
        `${v.code.toLowerCase()}:${v.unit}`
      )
    );

    if (distinctMatches.size > 1)
      throw new Error(
        `Mais de um cadastro corresponde a ${name}. Confira os códigos.`
      );

    const chosen =
      existingMatches[0] ||
      variants.find(v => products.some(p =>
        p.productCode.toLowerCase() ===
          v.code.toLowerCase()
      )) ||
      variants[0];

    // Preserva o código tributável/comercial
    // correspondente ao produto já cadastrado.
    const alternateCodes = [
      commercialBarcode, taxBarcode
    ].filter(validBarcode);

    for (const code of alternateCodes) {
      if (code === chosen.code) continue;

      const candidate = products.find(p =>
        p.productCode.toLowerCase() ===
          code.toLowerCase()
      );

      if (candidate && !variants.some(v =>
        v.code === code &&
        v.unit === candidate.productUnit
      )) {
        // Não converte entre unidades diferentes
        // sem que o operador confira a quantidade.
        variants.push({
          ...chosen,
          code,
          label: `Vincular código ${code} — conferir unidade`,
        });
      }
    }

    return {
      code: chosen.code,
      name,
      unit: chosen.unit,
      quantity: chosen.quantity,
      cost: chosen.cost,
      salePrice: 0,
      variants,
      sourceTotal: lineTotal,
      sourceInfo:
        `${commercialQuantity} ${commercialUnit}` +
        ` = R$ ${lineTotal.toFixed(2)}`,
    };
  });

  return {
    key,
    supplier: supplierData.fantasyName,
    supplierData,
    recipientCnpj,
    items,
  };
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

  return {
    key,
    supplier: "",
    supplierData: undefined,
    recipientCnpj: "",
    items,
  };
}

export default function ProductImportModal({
  products,
  suppliers,
  onClose,
  onSuccess,
}: Props) {
  const [items, setItems] = useState<ImportRow[]>([]);
  const [supplierData, setSupplierData] =
    useState<SupplierData | undefined>();
  const [recipientCnpj, setRecipientCnpj] = useState("");
  const [showExisting, setShowExisting] = useState(false);
  const [allowDifferentRecipient, setAllowDifferentRecipient] =
    useState(false);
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
    setSupplierData(undefined);
    setRecipientCnpj("");
    setAllowDifferentRecipient(false);
    setSupplier("");
    setFileName("");

    try {
      if (file.size > 20 * 1024 * 1024)
        throw new Error("Arquivo maior que 20 MB.");

      const pdf = /\.pdf$/i.test(file.name);

      if (!pdf && !/\.xml$/i.test(file.name))
        throw new Error("Selecione um PDF ou XML.");

      const result = pdf
        ? await readPdf(file)
        : await readXml(file, products);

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

      setSupplier(result.supplier);
      setSupplierData(result.supplierData);
      setRecipientCnpj(result.recipientCnpj);
      setShowExisting(pdf);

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
    changes: Partial<ImportRow>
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

    if (recipientCnpj.replace(/\D/g, "").length !== 14)
      return Toast.error("Informe o CNPJ do destinatário.");

    if (items.some(item => {
      const existing = findProduct(item.code);
      return existing &&
        existing.productUnit !== item.unit;
    }))
      return Toast.error(
        "Existe produto com unidade diferente. Confira as reposições."
      );

    if (items.some(item =>
      !findProduct(item.code) && !(item.salePrice > 0)
    ))
      return Toast.error("Informe os preços de venda dos novos produtos.");

    const invalidItem = items.find(item =>
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0 ||
      (item.unit === "unidade" &&
        !Number.isInteger(item.quantity))
    );

    if (invalidItem) {
      return Toast.error(
        `Informe uma quantidade válida para ${invalidItem.name}. ` +
        `Produtos por unidade exigem números inteiros.`
      );
    }

    const belowCost = items.filter(item =>
      !findProduct(item.code) &&
      item.salePrice < item.cost
    );

    if (belowCost.length > 0) {
      const names = belowCost
        .map(item => item.name)
        .join(", ");

      if (!window.confirm(
        "Existem produtos com preço de venda abaixo do custo:\n" +
        names +
        "\n\nDeseja continuar mesmo assim?"
      )) return;
    }

    setSaving(true);

    try {
      await productService.importInvoice({
        chaveNota: key,
        fornecedor: supplier,
        destinatarioCnpj: recipientCnpj,
        confirmarDestinatarioDiferente: allowDifferentRecipient,
        fornecedorDados: supplierData,
        items: items.map(item => ({
          code: item.code,
          name: item.name,
          unit: item.unit,
          quantity: item.quantity,
          cost: item.cost,
          salePrice: item.salePrice,
        })),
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


              <section className="rounded-xl border border-border-primary p-4 space-y-3">
                <h3 className="font-semibold">
                  Fornecedor da nota fiscal
                </h3>

                {supplierData ? (
                  <>
                    <p className="text-sm">
                      {supplierData.companyName}
                    </p>
                    <p className="text-sm text-text-secondary">
                      CNPJ: {supplierData.cnpj}
                    </p>
                    <p className="text-sm text-text-secondary">
                      {supplierData.address}, {supplierData.number}
                      {" - "}{supplierData.city}/{supplierData.state}
                    </p>
                    <p className="text-sm text-green-500">
                      O fornecedor será localizado pelo CNPJ
                      ou cadastrado automaticamente.
                    </p>
                  </>
                ) : (
                  <label className="block text-sm">
                    Razão social do fornecedor
                    <input
                      className="mt-1 w-full rounded-lg border border-border-primary bg-transparent p-2"
                      value={supplier}
                      list="invoice-supplier-names"
                      disabled={saving}
                      placeholder="Preencha se for um fornecedor novo"
                      onChange={event => {
                        setSupplier(event.target.value);
                        setReviewed(false);
                      }}
                    />
                    <datalist id="invoice-supplier-names">
                      {suppliers.map(name => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    <p className="mt-1 text-xs text-text-secondary">
                      CNPJ identificado pela chave: {key.slice(6, 20)}
                    </p>
                  </label>
                )}

                <label className="block text-sm">
                  CNPJ do destinatário
                  <input
                    className="mt-1 w-full rounded-lg border border-border-primary bg-transparent p-2"
                    value={recipientCnpj}
                    readOnly={!isPdf}
                    disabled={saving}
                    placeholder="CNPJ do destinatário da nota"
                    onChange={event => {
                      setRecipientCnpj(event.target.value);
                      setAllowDifferentRecipient(false);
                      setReviewed(false);
                    }}
                  />
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={allowDifferentRecipient}
                    disabled={saving}
                    onChange={event =>
                      setAllowDifferentRecipient(event.target.checked)
                    }
                  />

                  <div>
                    <p className="text-sm font-semibold">
                      Autorizar importação de nota com CNPJ diferente
                    </p>

                    <p className="mt-1 text-xs text-text-secondary">
                      Confirmo que esta mercadoria deve entrar
                      no estoque da empresa atualmente logada,
                      mesmo que o destinatário da nota seja diferente.
                    </p>
                  </div>
                </label>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold">
                    {newCount > 0
                      ? "Definir preços dos novos produtos"
                      : "Reposição de estoque"}
                  </h3>
                  <p className="text-sm text-text-secondary">
                    {items.length - newCount} produtos existentes
                    terão apenas a quantidade atualizada.
                  </p>
                </div>

                <button
                  type="button"
                  className="rounded-lg border border-border-primary px-3 py-2 text-sm"
                  disabled={saving}
                  onClick={() => setShowExisting(value => !value)}
                >
                  {showExisting
                    ? "Ocultar reposições"
                    : "Conferir reposições"}
                </button>
              </div>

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

                      if (
                        existing && !showExisting &&
                        existing.productUnit === item.unit
                      ) return null;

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

                            {item.sourceInfo && (
                              <p className="text-xs text-text-secondary">
                                Compra: {item.sourceInfo}
                              </p>
                            )}

                            {item.variants &&
                              item.variants.length > 1 && (
                              <select
                                className="mt-2 w-full rounded border border-border-primary bg-transparent p-1 text-xs"
                                value=""
                                disabled={saving}
                                onChange={event => {
                                  if (event.target.value === "") return;

                                  const variant = item.variants?.[
                                    Number(event.target.value)
                                  ];

                                  if (variant) {
                                    update(index, {
                                      code: variant.code,
                                      unit: variant.unit,
                                      quantity: variant.quantity,
                                      cost: variant.cost,
                                      salePrice: 0,
                                    });
                                  }
                                }}
                              >
                                <option value="">
                                  Alterar unidade da nota
                                </option>
                                {item.variants.map((variant, i) => (
                                  <option key={i} value={i}>
                                    {variant.label}
                                  </option>
                                ))}
                              </select>
                            )}

                            <details className="mt-2 text-xs">
                              <summary className="cursor-pointer">
                                Ajustar conversão
                              </summary>

                              <select
                                className="mt-1 w-full rounded border border-border-primary bg-transparent p-1"
                                value={item.unit}
                                disabled={saving}
                                onChange={event => update(index, {
                                  unit: event.target.value as ProductUnit,
                                  sourceTotal:
                                    item.sourceTotal ??
                                    item.quantity * item.cost,
                                  quantity: 0,
                                  salePrice: 0,
                                })}
                              >
                                <option value="unidade">Unidade</option>
                                <option value="kg">Quilograma</option>
                                <option value="g">Grama</option>
                                <option value="mg">Miligrama</option>
                              </select>

                              <input
                                className="mt-1 w-full rounded border border-border-primary bg-transparent p-1"
                                type="number"
                                min="0.001"
                                step={item.unit === "unidade" ? "1" : "0.001"}
                                value={item.quantity || ""}
                                placeholder={
                                  item.unit === "unidade"
                                    ? "Total de peças recebidas"
                                    : "Quantidade recebida"
                                }
                                disabled={saving}
                                onChange={event => {
                                  const quantity =
                                    Number(event.target.value);

                                  const total =
                                    item.sourceTotal ??
                                    item.quantity * item.cost;

                                  update(index, {
                                    sourceTotal: total,
                                    quantity:
                                      Number.isFinite(quantity)
                                        ? quantity : 0,
                                    cost:
                                      quantity > 0
                                        ? total / quantity : 0,
                                    salePrice: 0,
                                  });
                                }}
                              />

                              <p className="mt-1 text-text-secondary">
                                {item.unit === "unidade"
                                  ? "Informe o total de peças individuais recebidas, não o peso em kg."
                                  : "Informe a quantidade na unidade selecionada."}
                                {" O custo será recalculado automaticamente."}
                              </p>
                            </details>

                            {existing &&
                              existing.productUnit !== item.unit && (
                              <p className="mt-1 text-xs text-red-500">
                                Unidade cadastrada:
                                {" "}{existing.productUnit}
                              </p>
                            )}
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
