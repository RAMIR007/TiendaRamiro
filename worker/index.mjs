const PRODUCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_IMAGE_PATH = "/img/placeholder-800.webp";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanText(value, maxLength) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function getPublicImage(images, origin) {
  const first = Array.isArray(images) ? images.find((item) => typeof item === "string" && item.trim()) : "";
  if (!first || /^data:/i.test(first)) return new URL(DEFAULT_IMAGE_PATH, origin).toString();
  try {
    const image = new URL(first.trim(), origin);
    if (image.protocol !== "https:" && image.protocol !== "http:") {
      return new URL(DEFAULT_IMAGE_PATH, origin).toString();
    }
    return image.toString();
  } catch {
    return new URL(DEFAULT_IMAGE_PATH, origin).toString();
  }
}

function formatPrice(priceCents) {
  const cents = Number(priceCents);
  if (!Number.isSafeInteger(cents) || cents < 0) return "";
  return (cents / 100).toFixed(2);
}

function renderProductPage(product, requestUrl) {
  const url = new URL(requestUrl);
  const productUrl = new URL(`/?product=${encodeURIComponent(product.id)}`, url.origin).toString();
  const shareUrl = new URL(`/share/${encodeURIComponent(product.id)}`, url.origin).toString();
  const title = cleanText(product.name, 120) || "Producto";
  const description = cleanText(product.description, 160);
  const price = formatPrice(product.price_cents);
  const inStock = Number(product.stock) > 0 || product.supplier_available === true;
  const availability = Number(product.stock) > 0
    ? "Disponible"
    : (product.supplier_available === true ? "Disponible con proveedor" : "Agotado");
  const socialDescription = [
    description,
    price ? `Precio: $${price} USD` : "",
    availability
  ].filter(Boolean).join(" · ") || `Descubre ${title} en RamiroX Market.`;
  const image = getPublicImage(product.images, url.origin);
  const safeTitle = escapeHtml(`${title} | RamiroX Market`);
  const safeDescription = escapeHtml(socialDescription);
  const safeImage = escapeHtml(image);
  const safeProductUrl = escapeHtml(productUrl);
  const safeShareUrl = escapeHtml(shareUrl);
  const availabilityUrl = inStock
    ? "https://schema.org/InStock"
    : "https://schema.org/OutOfStock";
  const priceMarkup = price
    ? `<meta property="product:price:amount" content="${price}"><meta property="product:price:currency" content="USD">`
    : "";
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Product",
    name: title,
    description: socialDescription,
    image: [image],
    offers: {
      "@type": "Offer",
      price: price || "0",
      priceCurrency: "USD",
      availability: availabilityUrl
    }
  }).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<meta name="description" content="${safeDescription}">
<link rel="canonical" href="${safeShareUrl}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="RamiroX Market">
<meta property="og:title" content="${safeTitle}">
<meta property="og:description" content="${safeDescription}">
<meta property="og:url" content="${safeShareUrl}">
<meta property="og:image" content="${safeImage}">
<meta property="og:image:alt" content="${escapeHtml(title)}">
${priceMarkup}
<meta property="og:availability" content="${inStock ? "instock" : "oos"}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${safeTitle}">
<meta name="twitter:description" content="${safeDescription}">
<meta name="twitter:image" content="${safeImage}">
<script type="application/ld+json">${jsonLd}</script>
<meta http-equiv="refresh" content="0;url=${safeProductUrl}">
<script>window.location.replace(${JSON.stringify(productUrl)});</script>
</head>
<body>
<p>Abriendo <a href="${safeProductUrl}">${escapeHtml(title)}</a> en RamiroX Market…</p>
</body>
</html>`;
}

function htmlResponse(body, status = 200, headOnly = false) {
  return new Response(headOnly ? null : body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "CDN-Cache-Control": "no-store",
      "Cloudflare-CDN-Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    }
  });
}

async function getPublicSupabaseConfig(env, origin) {
  const baseUrl = String(env.SUPABASE_URL || "").replace(/\/$/, "");
  const publishableKey = String(env.SUPABASE_PUBLISHABLE_KEY || "");
  if (baseUrl && publishableKey) return { baseUrl, publishableKey };

  if (!env.ASSETS) throw new Error("Public catalog configuration is unavailable");
  const configUrl = new URL("/js/supabase-config.js", origin);
  const response = await env.ASSETS.fetch(new Request(configUrl.toString()));
  if (!response.ok) throw new Error("Public catalog configuration could not be loaded");
  const source = await response.text();
  const urlMatch = source.match(/url:\s*['"]([^'"]+)['"]/);
  const keyMatch = source.match(/publishableKey:\s*['"]([^'"]+)['"]/);
  if (!urlMatch || !keyMatch) throw new Error("Public catalog configuration is invalid");
  return { baseUrl: urlMatch[1].replace(/\/$/, ""), publishableKey: keyMatch[1] };
}

async function getProduct(productId, env, origin) {
  const { baseUrl, publishableKey } = await getPublicSupabaseConfig(env, origin);
  const endpoint = new URL(`${baseUrl}/rest/v1/products`);
  endpoint.searchParams.set("id", `eq.${productId}`);
  endpoint.searchParams.set("active", "eq.true");
  endpoint.searchParams.set("select", "id,name,description,images,price_cents,stock,supplier_available,inventory_policy");
  endpoint.searchParams.set("limit", "1");

  const requestOptions = {
    headers: { apikey: publishableKey, Accept: "application/json" },
    signal: AbortSignal.timeout(5000)
  };
  let response = await fetch(endpoint.toString(), requestOptions);

  if (!response.ok) {
    const details = await response.text();
    const missingFashionFields = response.status === 400
      && /inventory_policy|column .* does not exist|could not find the .* column/i.test(details);
    if (!missingFashionFields) throw new Error(`Catalog request failed: ${response.status}`);

    // Backward-compatible mode until the separately approved Supabase migration is applied.
    endpoint.searchParams.set("select", "id,name,description,images,price_cents,stock,supplier_available,active");
    response = await fetch(endpoint.toString(), requestOptions);
    if (!response.ok) throw new Error(`Legacy catalog request failed: ${response.status}`);
  }

  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  const product = rows[0];
  if (product.inventory_policy === "unique_lot" && Number(product.stock) <= 0) return null;
  return product;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/share/")) return env.ASSETS.fetch(request);

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
    }

    const productId = url.pathname.slice("/share/".length);
    if (!PRODUCT_ID_PATTERN.test(productId)) return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });

    try {
      const product = await getProduct(productId, env, url.origin);
      if (!product) return new Response("Product not found", { status: 404, headers: { "Cache-Control": "no-store" } });
      return htmlResponse(renderProductPage(product, request.url), 200, request.method === "HEAD");
    } catch {
      return new Response("Product preview temporarily unavailable", {
        status: 503,
        headers: { "Cache-Control": "no-store", "Retry-After": "30" }
      });
    }
  }
};

export { escapeHtml, getPublicImage, renderProductPage, getProduct };
