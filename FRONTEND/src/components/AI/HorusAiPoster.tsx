import { useEffect, useRef, useState } from "react";
import type { ProductDto } from "@/services/api/productService";

import {
  Download,
  ImagePlus,
  Search,
  FileText,
  LoaderCircle,
} from "lucide-react";

import {
  money,
  parseMoney,
  getProductPhoto,
  searchBarcodePhoto,
} from "./horusAiTools";

type Props = {
  product: ProductDto;
  initialPrice?: number;
  initialHeadline?: string;
};

const themes = {
  red: ["#b91c1c", "#ef4444", "#fef08a", "#991b1b"],
  blue: ["#1e3a8a", "#2563eb", "#f8fafc", "#1e3a8a"],
  green: ["#14532d", "#16a34a", "#fef9c3", "#14532d"],
  black: ["#111827", "#374151", "#facc15", "#111827"],
};

type Theme = keyof typeof themes;

function drawWrapped(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
) {
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;

    if (
      ctx.measureText(candidate).width > maxWidth &&
      line
    ) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }

  if (line) lines.push(line);

  const visible = lines.slice(0, maxLines);

  if (lines.length > maxLines) {
    visible[visible.length - 1] += "...";
  }

  visible.forEach((text, index) => {
    ctx.fillText(
      text,
      x,
      y + index * lineHeight,
      maxWidth
    );
  });
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();

    if (src.startsWith("https://"))
      image.crossOrigin = "anonymous";

    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

export default function HorusAiPoster({
  product,
  initialPrice,
  initialHeadline,
}: Props) {
  const [price, setPrice] = useState(
    String(initialPrice ??
      parseMoney(product.productSalePrice))
  );

  const [name, setName] = useState(product.productName);
  const [headline, setHeadline] = useState(
    initialHeadline || "SUPER OFERTA"
  );

  const [store, setStore] = useState("");
  const [footer, setFooter] = useState(
    "Oferta enquanto durarem os estoques."
  );

  const [theme, setTheme] = useState<Theme>("red");
  const [photo, setPhoto] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const sale = parseMoney(price);
  const cost = parseMoney(product.productUnitPrice);
  const original = parseMoney(product.productSalePrice);

  const valid =
    Number.isFinite(sale) && sale > 0;

  const margin = valid && Number.isFinite(cost)
    ? ((sale - cost) / sale) * 100
    : 0;

  useEffect(() => {
    let active = true;

    getProductPhoto(product.id)
      .then(value => {
        if (active) setPhoto(current => current || value);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [product.id]);

  useEffect(() => {
    let cancelled = false;

    setReady(false);

    const render = async () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");

      if (!canvas || !ctx) return;

      let image: HTMLImageElement | null = null;

      if (photo) {
        try {
          image = await loadImage(photo);
        } catch {
          if (!cancelled)
            setError(
              "Não foi possível utilizar esta foto. Envie outra imagem."
            );
        }
      }

      if (cancelled) return;

      canvas.width = 1080;
      canvas.height = 1350;

      const [dark, light, yellow, ink] = themes[theme];

      const gradient = ctx.createLinearGradient(
        0, 0, 1080, 1350
      );

      gradient.addColorStop(0, dark);
      gradient.addColorStop(1, light);

      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 1080, 1350);

      // Faixa superior.
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.font = "bold 36px Arial";

      ctx.fillText(
        store.toUpperCase(),
        540,
        65,
        960
      );

      ctx.fillStyle = yellow;
      ctx.font = "900 92px Arial";

      ctx.fillText(
        headline.toUpperCase(),
        540,
        175,
        960
      );

      // Área da fotografia.
      ctx.fillStyle = "#ffffff";

      ctx.beginPath();
      ctx.roundRect(95, 220, 890, 540, 40);
      ctx.fill();

      if (image) {
        const scale = Math.min(
          820 / image.width,
          470 / image.height
        );

        const width = image.width * scale;
        const height = image.height * scale;

        ctx.drawImage(
          image,
          (1080 - width) / 2,
          220 + (540 - height) / 2,
          width,
          height
        );
      } else {
        ctx.fillStyle = "#e5e7eb";
        ctx.font = "bold 65px Arial";

        ctx.fillText("OFERTA", 540, 510);

        ctx.fillStyle = "#64748b";
        ctx.font = "30px Arial";

        ctx.fillText(
          "Produto em promoção",
          540,
          565
        );
      }

      // Nome do produto.
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 54px Arial";

      drawWrapped(
        ctx,
        name.toUpperCase(),
        540,
        825,
        970,
        62,
        2
      );

      // Preço anterior.
      if (
        Number.isFinite(original) &&
        valid &&
        original > sale
      ) {
        ctx.font = "bold 38px Arial";

        const oldPrice = `DE ${money(original)}`;

        ctx.fillStyle = "#ffffff";

        ctx.fillText(oldPrice, 540, 955);

        const width =
          ctx.measureText(oldPrice).width;

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(540 - width / 2, 942);
        ctx.lineTo(540 + width / 2, 942);
        ctx.stroke();
      }

      // Bloco de preço.
      ctx.fillStyle = yellow;
      ctx.beginPath();
      ctx.roundRect(65, 985, 950, 245, 36);
      ctx.fill();

      ctx.fillStyle = ink;
      ctx.font = "900 160px Arial";

      ctx.fillText(
        valid ? money(sale) : "R$ --",
        540,
        1155,
        880
      );

      ctx.font = "bold 36px Arial";

      ctx.fillText(
        product.productUnit === "unidade"
          ? "A UNIDADE"
          : `POR ${product.productUnit.toUpperCase()}`,
        540,
        1205
      );

      // Rodapé.
      ctx.fillStyle = "#ffffff";
      ctx.font = "28px Arial";

      ctx.fillText(footer, 540, 1295, 980);

      if (source) {
        ctx.font = "18px Arial";

        ctx.fillText(
          "Foto: Open Food Facts — consulte a fonte.",
          540,
          1330,
          970
        );
      }

      setReady(true);
    };

    void render();

    return () => {
      cancelled = true;
    };
  }, [
    photo, theme, price, name,
    headline, store, footer,
    original, sale, valid,
    product.productUnit, source
  ]);

  const searchPhoto = async () => {
    setBusy(true);
    setError("");

    try {
      const result = await searchBarcodePhoto(
        product.productCode
      );

      if (!window.confirm(
        `Imagem encontrada para: ${result.name}.\n` +
        "Confirme se corresponde ao seu produto."
      )) return;

      setPhoto(result.image);
      setSource(result.source);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível localizar a foto."
      );
    } finally {
      setBusy(false);
    }
  };

  const downloadPng = () => {
    if (!ready || !valid) return;

    try {
      const url = canvasRef.current?.toDataURL(
        "image/png"
      );

      if (!url) return;

      const link = document.createElement("a");
      link.href = url;
      link.download = "horus-oferta.png";
      link.click();
    } catch {
      setError(
        "A imagem externa não permite exportação. Envie uma foto local."
      );
    }
  };

  const downloadPdf = async () => {
    if (!ready || !valid) return;

    try {
      const { jsPDF } = await import("jspdf");

      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: [216, 270],
      });

      const image = canvasRef.current?.toDataURL(
        "image/png"
      );

      if (!image) return;

      pdf.addImage(
        image, "PNG", 0, 0, 216, 270
      );

      pdf.save("horus-oferta.pdf");
    } catch {
      setError("Não foi possível exportar o PDF.");
    }
  };

  const fieldClass =
    "w-full rounded-lg border border-border-primary " +
    "bg-transparent p-2 text-sm";

  return (
    <section className="space-y-3 rounded-xl border border-border-primary p-3">
      <h3 className="font-semibold">
        Cartaz promocional
      </h3>

      <input
        className={fieldClass}
        value={name}
        maxLength={180}
        onChange={e => setName(e.target.value)}
        placeholder="Nome do produto"
      />

      <input
        className={fieldClass}
        value={headline}
        maxLength={60}
        onChange={e => setHeadline(e.target.value)}
        placeholder="Título da promoção"
      />

      <input
        className={fieldClass}
        value={store}
        maxLength={80}
        onChange={e => setStore(e.target.value)}
        placeholder="Nome do estabelecimento"
      />

      <label className="block text-xs">
        Preço promocional (R$)
        <input
          type="number"
          min="0.01"
          step="0.01"
          className={fieldClass}
          value={price}
          onChange={e => setPrice(e.target.value)}
        />
      </label>

      <select
        className={fieldClass}
        value={theme}
        onChange={e => setTheme(e.target.value as Theme)}
      >
        <option value="red">Vermelho promocional</option>
        <option value="blue">Azul moderno</option>
        <option value="green">Verde comercial</option>
        <option value="black">Preto e dourado</option>
      </select>

      <input
        className={fieldClass}
        value={footer}
        maxLength={130}
        onChange={e => setFooter(e.target.value)}
        placeholder="Texto do rodapé"
      />

      <div className="grid grid-cols-2 gap-2">
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border-primary p-2 text-xs">
          <ImagePlus size={16} />
          Enviar foto

          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];

              if (!file) return;

              if (file.size > 10 * 1024 * 1024) {
                setError("Imagem maior que 10 MB.");
                return;
              }

              const reader = new FileReader();

              reader.onload = () => {
                setPhoto(String(reader.result));
                setSource("");
                setError("");
              };

              reader.readAsDataURL(file);
            }}
          />
        </label>

        <button
          type="button"
          disabled={busy}
          onClick={() => void searchPhoto()}
          className="flex items-center gap-2 rounded-lg border border-border-primary p-2 text-xs disabled:opacity-50"
        >
          {busy
            ? <LoaderCircle size={16} className="animate-spin" />
            : <Search size={16} />
          }
          Buscar foto por EAN
        </button>
      </div>

      <canvas
        ref={canvasRef}
        className="w-full rounded-xl"
        aria-label="Prévia do cartaz promocional"
      />

      {source && (
        <a
          href={source}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-indigo-500 underline"
        >
          Fonte da imagem e informações de licença
        </a>
      )}

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-border-primary p-2">
          Custo cadastrado
          <strong className="block">{money(cost)}</strong>
        </div>

        <div className="rounded-lg border border-border-primary p-2">
          Lucro bruto
          <strong className="block">
            {valid ? money(sale - cost) : "—"}
          </strong>
        </div>

        <div className="rounded-lg border border-border-primary p-2">
          Margem bruta
          <strong className={
            margin < 0 ? "block text-red-500" : "block"
          }>
            {valid ? `${margin.toFixed(2)}%` : "—"}
          </strong>
        </div>

        <div className="rounded-lg border border-border-primary p-2">
          Estoque
          <strong className="block">
            {product.productQnt} {product.productUnit}
          </strong>
        </div>
      </div>

      {valid && sale < cost && (
        <p className="text-xs text-red-500">
          Atenção: preço promocional abaixo do custo.
        </p>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!ready || !valid}
          onClick={downloadPng}
          className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 p-3 text-xs text-white disabled:opacity-50"
        >
          <Download size={16} /> Baixar PNG
        </button>

        <button
          type="button"
          disabled={!ready || !valid}
          onClick={() => void downloadPdf()}
          className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 p-3 text-xs text-white disabled:opacity-50"
        >
          <FileText size={16} /> Baixar PDF
        </button>
      </div>

      <p className="text-[10px] text-text-secondary">
        Gerar o cartaz não altera o preço cadastrado no PDV.
        Confira a foto e os direitos de utilização antes de publicar.
      </p>
    </section>
  );
}
