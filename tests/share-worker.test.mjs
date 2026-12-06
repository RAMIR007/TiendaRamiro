import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.mjs";

const productId = "123e4567-e89b-12d3-a456-426614174000";
const requestUrl = `https://shop.example/share/${productId}`;

function makeEnv() {
  return {
    SUPABASE_URL: "https://project.example.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "public-test-key",
    ASSETS: { fetch: async () => new Response("static asset") }
  };
}

function installProductResponse(product, assertions = () => {}) {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    const endpoint = new URL(String(url));
    assert.equal(endpoint.searchParams.get("id"), `eq.${productId}`);
    assert.equal(endpoint.searchParams.get("active"), "eq.true");
    assert.equal(options.headers.apikey, "public-test-key");
    assert.match(endpoint.searchParams.get("select"), /price_cents/);
    assert.match(endpoint.searchParams.get("select"), /inventory_policy/);
    assertions(endpoint);
    return Response.json(product ? [product] : []);
  };
  return { restore: () => { globalThis.fetch = originalFetch; }, calls: () => calls };
}

test("product preview contains safe Open Graph metadata, current price and availability", async () => {
  const mock = installProductResponse({
    id: productId,
    name: 'Silla <script>alert("x")</script>',
    description: "Silla moderna & cómoda",
    images: ["https://cdn.example/silla.webp"],
    price_cents: 2599,
    stock: 4,
    inventory_policy: "replenishable",
    active: true
  }, (endpoint) => {
    assert.equal(endpoint.searchParams.get("select"), "id,name,description,images,price_cents,stock,supplier_available,inventory_policy");
  });

  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.match(html, /og:title/);
    assert.match(html, /Silla &lt;script&gt;/);
    assert.match(html, /og:description/);
    assert.match(html, /Precio: \$25\.99 USD/);
    assert.match(html, /Disponible/);
    assert.match(html, /https:\/\/cdn\.example\/silla\.webp/);
    assert.match(html, /\?product=123e4567-e89b-12d3-a456-426614174000/);
    assert.doesNotMatch(html, /stock=4|price_cents/);
  } finally {
    mock.restore();
  }
});

test("an exhausted unique lot is hidden even if a stale active flag remains", async () => {
  const mock = installProductResponse({
    id: productId, name: "Vestido único", description: "", images: [],
    price_cents: 1200, stock: 0, inventory_policy: "unique_lot", active: true
  });
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally {
    mock.restore();
  }
});

test("replenishable products remain shareable when sold out and show unavailable", async () => {
  const mock = installProductResponse({
    id: productId, name: "Camiseta", description: "", images: [],
    price_cents: 1500, stock: 0, inventory_policy: "replenishable", active: true
  });
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Agotado/);
    assert.match(html, /OutOfStock/);
  } finally {
    mock.restore();
  }
});

test("each share request revalidates inventory instead of serving stale cached metadata", async () => {
  const mock = installProductResponse({
    id: productId, name: "Accesorio", description: "", images: [],
    price_cents: 800, stock: 1, inventory_policy: "unique_lot", active: true
  });
  try {
    await worker.fetch(new Request(requestUrl), makeEnv());
    await worker.fetch(new Request(requestUrl), makeEnv());
    assert.equal(mock.calls(), 2);
  } finally {
    mock.restore();
  }
});

test("falls back to the legacy catalog while the fashion migration is not yet applied", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    const endpoint = new URL(String(url));
    if (endpoint.searchParams.get("select").includes("inventory_policy")) {
      return new Response(JSON.stringify({ message: "column products.inventory_policy does not exist" }), { status: 400 });
    }
    return Response.json([{
      id: productId, name: "Legacy shared product", description: "Still shareable",
      images: [], price_cents: 1000, stock: 2, active: true
    }]);
  };
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Legacy shared product/);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("invalid product ids are rejected without contacting Supabase", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return Response.json([]); };
  try {
    const response = await worker.fetch(new Request("https://shop.example/share/not-a-uuid"), makeEnv());
    assert.equal(response.status, 404);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("inactive or missing products are not exposed", async () => {
  const mock = installProductResponse(null);
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    assert.equal(response.status, 404);
  } finally {
    mock.restore();
  }
});

test("non-share requests continue to use static assets", async () => {
  const response = await worker.fetch(new Request("https://shop.example/css/store.css"), makeEnv());
  assert.equal(await response.text(), "static asset");
});
