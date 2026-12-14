import {
  productService,
  type ProductDto,
} from "@/services/api/productService";

export type AiAction = {
  action: "poster" | "product" | "stock" | "margin";
  product?: string;
  price?: number;
  headline?: string;
};

export const money = (value: number) =>
  value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });

export function parseMoney(value: string | number) {
  if (typeof value === "number") return value;

  const text = value.replace(/[^\d,.-]/g, "");

  if (!text) return NaN;

  return Number(
    text.includes(",")
      ? text.replace(/\./g, "").replace(",", ".")
      : text
  );
}

export function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseAction(answer: string): AiAction | null {
  try {
    const text = answer
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");

    const value = JSON.parse(text);

    if (!["poster", "product", "stock", "margin"]
        .includes(value.action)) return null;

    const action: AiAction = {
      action: value.action,
      product: typeof value.product === "string"
        ? value.product.slice(0, 180)
        : "",
      headline: typeof value.headline === "string"
        ? value.headline.slice(0, 60)
        : "SUPER OFERTA",
    };

    if (
      typeof value.price === "number" &&
      Number.isFinite(value.price) &&
      value.price > 0 &&
      value.price <= 1000000
    ) {
      action.price = value.price;
    }

    return action;
  } catch {
    return null;
  }
}

export async function searchProducts(
  query = ""
): Promise<ProductDto[]> {
  const products = await productService.listPdv();

  const search = normalize(query);

  if (!search) return products;

  const exact = products.filter(p =>
    normalize(p.productCode) === search ||
    normalize(p.productName) === search
  );

  if (exact.length) return exact;

  const terms = search.split(" ").filter(Boolean);

  return products
    .map(product => {
      const name = normalize(
        `${product.productName} ${product.productCode}`
      );

      const score = terms.filter(
        term => name.includes(term)
      ).length;

      return { product, score };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(item => item.product);
}

export function productSummary(product: ProductDto) {
  const cost = parseMoney(product.productUnitPrice);
  const price = parseMoney(product.productSalePrice);

  const margin = price > 0
    ? ((price - cost) / price) * 100
    : 0;

  return [
    product.productName,
    `Código: ${product.productCode}`,
    `Estoque: ${product.productQnt} ${product.productUnit}`,
    `Custo: ${money(cost)}`,
    `Venda: ${money(price)}`,
    `Margem bruta: ${margin.toFixed(2)}%`,
  ].join("\n");
}

export async function getProductPhoto(productId: string) {
  const products = await productService.list();

  return products.find(
    item => item.id === productId
  )?.productImageUrl || "";
}

export async function searchBarcodePhoto(barcode: string) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(barcode)) {
    throw new Error(
      "O produto não possui código de barras compatível."
    );
  }

  const url =
    `https://world.openfoodfacts.org/api/v2/product/${barcode}.json` +
    "?fields=product_name,image_front_url,image_url,code";

  const response = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    credentials: "omit",
  });

  if (!response.ok)
    throw new Error("Consulta de imagens indisponível.");

  const data = await response.json();

  if (data.status !== 1 || !data.product)
    throw new Error("Produto não encontrado no Open Food Facts.");

  const image =
    data.product.image_front_url ||
    data.product.image_url ||
    "";

  if (!image)
    throw new Error("Produto encontrado, mas sem fotografia.");

  const parsed = new URL(image);

  if (
    parsed.protocol !== "https:" ||
    !(
      parsed.hostname === "openfoodfacts.org" ||
      parsed.hostname.endsWith(".openfoodfacts.org")
    )
  ) {
    throw new Error("Endereço da imagem não permitido.");
  }

  return {
    image,
    name: data.product.product_name || barcode,
    source: `https://world.openfoodfacts.org/product/${barcode}`,
  };
}
