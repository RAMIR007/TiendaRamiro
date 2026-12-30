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
    const endpoint = new URL(String(url));
    if (endpoint.pathname.endsWith("/store_promotions")) return Response.json([]);
    calls += 1;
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

test("store share preview uses RamiroX branding, a Moda image and returns to the full catalog", async () => {
  const response = await worker.fetch(new Request("https://shop.example/share-store"), makeEnv());
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /og:site_name" content="RamiroX Market"/);
  assert.match(html, /og:title" content="RamiroX Market \| Moda, calzado y artículos seleccionados"/);
  assert.match(html, /og:description/);
  assert.match(html, /og:image" content="https:\/\/zpttucawhdmhgqeuzaup\.supabase\.co\/storage\/v1\/object\/public\/product-images\/products\/a17fac3a-b14a-4cba-8031-f7aca89b87ab\.webp"/);
  assert.match(html, /window\.location\.replace\("https:\/\/shop\.example\/"\)/);
  assert.doesNotMatch(html, /\/share\/[0-9a-f-]{36}/);
});

test("store share preview supports HEAD without a response body", async () => {
  const response = await worker.fetch(new Request("https://shop.example/share-store", { method: "HEAD" }), makeEnv());
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "");
  assert.match(response.headers.get("content-type"), /text\/html/);
});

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
    assert.equal(endpoint.searchParams.get("select"), "id,name,category,fashion_type,description,images,price_cents,currency,stock,supplier_available,inventory_policy,discount_enabled,discount_percent,discount_mode,discount_starts_at,discount_ends_at");
  });

  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.match(html, /og:title/);
    assert.match(html, /Silla &lt;script&gt;/);
    assert.match(html, /og:description/);
    assert.match(html, /og:image:secure_url/);
    assert.ok(html.includes('og:image:type" content="image/webp"'));
    assert.doesNotMatch(html, /http-equiv="refresh"/);
    assert.match(html, /setTimeout/);
    assert.match(html, /Precio: 25\.99 USD/);
    assert.match(html, /Disponible/);
    assert.match(html, /https:\/\/cdn\.example\/silla\.webp/);
    assert.match(html, /\?product=123e4567-e89b-12d3-a456-426614174000/);
    assert.doesNotMatch(html, /stock=4|price_cents/);
  } finally {
    mock.restore();
  }
});

test("product share preview applies a valid stacked promotion to the displayed price", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const endpoint = new URL(String(input));
    if (endpoint.pathname.endsWith("/products")) {
      return Response.json([{
        id: productId, name: "Chaqueta", category: "zapatos-de-mujer", fashion_type: "calzado", description: "Chaqueta de marca", images: [],
        price_cents: 2000, stock: 3, active: true,
        discount_enabled: true, discount_percent: 15, discount_mode: "stack",
        discount_starts_at: null, discount_ends_at: null
      }]);
    }
    if (endpoint.pathname.endsWith("/store_promotions")) {
      assert.equal(endpoint.searchParams.get("id"), "eq.2");
      return Response.json([{
        enabled: true, discount_percent: 10,
        starts_at: new Date(Date.now() - 60000).toISOString(),
        ends_at: new Date(Date.now() + 3600000).toISOString()
      }]);
    }
    throw new Error("Unexpected request: " + endpoint.toString());
  };
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Antes: 20\.00 USD/);
    assert.match(html, /Precio: 15\.00 USD/);
    assert.match(html, /Descuento: 25%/);
    assert.match(html, /product:original_price:amount/);
    assert.match(html, /product:sale_price:amount/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("manual fashion metadata in a non-fashion category uses the Moda promotion", async () => {
  const marker = Buffer.from(JSON.stringify({
    fashionType: "calzado",
    brand: null,
    condition: "Nuevo"
  })).toString("base64");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const endpoint = new URL(String(input));
    if (endpoint.pathname.endsWith("/products")) {
      assert.match(endpoint.searchParams.get("select"), /fashion_type/);
      return Response.json([{
        id: productId, name: "Calzado deportivo", category: "deportes",
        fashion_type: null, description: `Descripción. <!--rx-manual-fashion:v1:${marker}-->`,
        images: [], price_cents: 2000, stock: 2, active: true
      }]);
    }
    if (endpoint.pathname.endsWith("/store_promotions")) {
      assert.equal(endpoint.searchParams.get("id"), "eq.2");
      return Response.json([{
        enabled: true, discount_percent: 20,
        starts_at: new Date(Date.now() - 60000).toISOString(),
        ends_at: new Date(Date.now() + 3600000).toISOString()
      }]);
    }
    throw new Error("Unexpected request: " + endpoint.toString());
  };
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Precio: 16\.00 USD/);
    assert.match(html, /Descuento: 20%/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CUP currency is preserved in Open Graph and structured product metadata", async () => {
  const mock = installProductResponse({
    id: productId, name: "Chaqueta CUP", description: "Ropa de marca", images: [],
    price_cents: 125000, currency: "CUP", stock: 4, inventory_policy: "replenishable", active: true
  });
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Precio: 1250\.00 CUP/);
    assert.match(html, /product:price:currency" content="CUP"/);
    assert.match(html, /priceCurrency":"CUP"/);
  } finally {
    mock.restore();
  }
});

test("manual fashion metadata stays out of shared product previews", async () => {
  const marker = Buffer.from(JSON.stringify({
    fashionType: "ropa",
    brand: "Marca de prueba",
    condition: "Nuevo con etiquetas"
  })).toString("base64");
  const internalBlock = `<!--rx-manual-fashion:v1:${marker}-->`;
  const mock = installProductResponse({
    id: productId,
    name: "Camiseta de prueba",
    description: `Descripción pública.\n\n${internalBlock}`,
    images: [],
    price_cents: 1500,
    stock: 3,
    active: true
  });

  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Descripción pública\./);
    assert.doesNotMatch(html, /rx-manual-fashion|Marca de prueba|Nuevo con etiquetas/);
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

test("supplier-available products are marked as available for order, not physically in stock", async () => {
  const mock = installProductResponse({
    id: productId, name: "Producto disponible con proveedor", description: "", images: [],
    price_cents: 2500, stock: 0, supplier_available: true, active: true
  });
  try {
    const response = await worker.fetch(new Request(requestUrl), makeEnv());
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Disponible con proveedor/);
    assert.match(html, /og:availability" content="available for order"/);
    assert.match(html, /https:\/\/schema\.org\/BackOrder/);
    assert.doesNotMatch(html, /og:availability" content="instock"/);
    assert.doesNotMatch(html, /https:\/\/schema\.org\/InStock/);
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
    if (endpoint.pathname.endsWith("/store_promotions")) return Response.json([]);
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
    assert.equal(calls, 3);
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


const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const validWebpDataUrl = "data:image/webp;base64," + Buffer.from("RIFF0000WEBPdata").toString("base64");

function adminAIRequest(body, options = {}) {
  return new Request("https://shop.example/api/admin/ai-product", {
    method: options.method || "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: options.origin || "https://shop.example",
      ...(options.token === false ? {} : { Authorization: "Bearer valid-admin-token" })
    },
    body: options.method === "GET" ? undefined : JSON.stringify(body || {
      images: [validWebpDataUrl],
      categories: [{ key: "tecnologia", label: "Tecnología" }],
      hint: "Modelo de prueba"
    })
  });
}

function installAdminAuthAndDeepSeek(profileRole = "admin", apiResult = null) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), options });
    if (url.pathname === "/auth/v1/user") {
      assert.equal(options.headers.Authorization, "Bearer valid-admin-token");
      return Response.json({ id: adminId, email: "admin@example.test" });
    }
    if (url.pathname === "/rest/v1/profiles") {
      assert.equal(url.searchParams.get("id"), "eq." + adminId);
      assert.equal(url.searchParams.get("select"), "id,role");
      return Response.json([{ id: adminId, role: profileRole }]);
    }
    if (url.toString() === "https://api.deepseek.com/responses") {
      assert.match(options.headers.Authorization, /^Bearer test-deepseek-secret$/);
      return apiResult instanceof Response ? apiResult : Response.json(apiResult);
    }
    throw new Error("Unexpected external request: " + url.toString());
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

test("AI product endpoint rejects non-POST requests", async () => {
  const response = await worker.fetch(adminAIRequest({}, { method: "GET" }), makeEnv());
  assert.equal(response.status, 405);
});

test("AI product endpoint requires a Supabase session before any external request", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return Response.json({}); };
  try {
    const request = new Request("https://shop.example/api/admin/ai-product", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://shop.example" },
      body: JSON.stringify({ images: [validWebpDataUrl] })
    });
    const response = await worker.fetch(request, makeEnv());
    assert.equal(response.status, 401);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI product endpoint reports temporary Supabase failures with a correlated diagnostic", async () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(" "));
  try {
    for (const upstreamStatus of [429, 503]) {
      globalThis.fetch = async (input) => {
        assert.match(String(input), /\/auth\/v1\/user$/);
        return new Response(JSON.stringify({ message: "private Supabase detail" }), { status: upstreamStatus });
      };
      const response = await worker.fetch(adminAIRequest(), makeEnv());
      const payload = await response.json();
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("x-request-id"), payload.reference);
      assert.match(payload.reference, /^[-a-f0-9]{36}$/i);
    }
    assert.equal(logs.length, 2);
    logs.forEach((log, index) => {
      const diagnostic = JSON.parse(log.slice(log.indexOf("{")));
      assert.equal(diagnostic.stage, "authentication");
      assert.equal(diagnostic.status, "unavailable");
      assert.equal(diagnostic.auth_upstream_status, [429, 503][index]);
      assert.equal(diagnostic.worker_http_status, 503);
      assert.doesNotMatch(log, /private Supabase detail|valid-admin-token|Bearer/);
    });
  } finally {
    console.error = originalError;
    globalThis.fetch = originalFetch;
  }
});

test("AI product endpoint rejects cross-origin requests", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return Response.json({}); };
  try {
    const response = await worker.fetch(adminAIRequest({}, { origin: "https://attacker.example" }), makeEnv());
    assert.equal(response.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI product endpoint refuses non-admin roles", async () => {
  const mock = installAdminAuthAndDeepSeek("staff");
  try {
    const response = await worker.fetch(adminAIRequest(), {
      ...makeEnv(),
      DEEPSEEK_API_KEY: "test-deepseek-secret"
    });
    assert.equal(response.status, 403);
    assert.equal(mock.calls.length, 2);
  } finally {
    mock.restore();
  }
});

test("AI product endpoint does not call DeepSeek until its server secret exists", async () => {
  const mock = installAdminAuthAndDeepSeek("admin");
  try {
    const response = await worker.fetch(adminAIRequest(), makeEnv());
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.match(payload.error, /DEEPSEEK_API_KEY/);
    assert.equal(mock.calls.length, 2);
  } finally {
    mock.restore();
  }
});

test("AI product endpoint validates image signatures and count", async () => {
  const mock = installAdminAuthAndDeepSeek("admin");
  try {
    const invalid = await worker.fetch(adminAIRequest({
      images: ["data:image/webp;base64," + Buffer.from("not-a-webp-image").toString("base64")],
      categories: []
    }), { ...makeEnv(), DEEPSEEK_API_KEY: "test-deepseek-secret" });
    assert.equal(invalid.status, 400);
    const tooMany = await worker.fetch(adminAIRequest({
      images: Array.from({ length: 6 }, () => validWebpDataUrl),
      categories: []
    }), { ...makeEnv(), DEEPSEEK_API_KEY: "test-deepseek-secret" });
    assert.equal(tooMany.status, 400);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("AI product endpoint classifies upstream failures and logs only safe diagnostics", async () => {
  const cases = [
    { upstream: 401, expected: 502, message: /rechazó la autenticación/ },
    { upstream: 402, expected: 502, message: /saldo o crédito/ },
    { upstream: 429, expected: 503, message: /límite temporal/ },
    { upstream: 500, expected: 502, message: /HTTP 500/ }
  ];
  const originalError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(" "));
  try {
    for (const item of cases) {
      const mock = installAdminAuthAndDeepSeek("admin", new Response(
        JSON.stringify({ error: "private provider detail test-deepseek-secret" }),
        { status: item.upstream, headers: { "Content-Type": "application/json", "x-ds-trace-id": "ds-trace-test" } }
      ));
      try {
        const response = await worker.fetch(adminAIRequest(), {
          ...makeEnv(),
          DEEPSEEK_API_KEY: "test-deepseek-secret"
        });
        const payload = await response.json();
        assert.equal(response.status, item.expected);
        assert.match(payload.error, item.message);
        assert.match(payload.reference, /^[-a-f0-9]{36}$/i);
        assert.doesNotMatch(JSON.stringify(payload), /test-deepseek-secret|private provider detail/);
        assert.equal(mock.calls.filter((call) => call.url === "https://api.deepseek.com/responses").length, 1);
      } finally {
        mock.restore();
      }
    }
    assert.equal(logs.length, cases.length);
    logs.forEach((log, index) => {
      assert.match(log, /upstream_error/);
      assert.match(log, /request_id/);
      assert.match(log, /provider_http_status/);
      assert.match(log, /ds-trace-test/);
      assert.equal(JSON.parse(log.slice(log.indexOf("{"))).worker_http_status, cases[index].expected);
      assert.doesNotMatch(log, /test-deepseek-secret|private provider detail|Bearer/);
    });
  } finally {
    console.error = originalError;
  }
});

test("AI product endpoint correlates its response, provider trace, and Cloudflare version", async () => {
  const draft = {
    name: "Artículo de prueba",
    categoryKey: "tecnologia",
    brand: null,
    description: "Borrador de prueba.",
    badge: null,
    fashionType: null,
    condition: null,
    variants: [],
    confidence: 0.7,
    fieldEvidence: [],
    recommendedPhotoOrder: [0]
  };
  const mock = installAdminAuthAndDeepSeek("admin", Response.json({
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(draft) }] }],
    usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 }
  }, { headers: { "x-ds-trace-id": "ds-trace-correlation-test" } }));
  const originalInfo = console.info;
  const logs = [];
  console.info = (...args) => logs.push(args.join(" "));
  try {
    const response = await worker.fetch(adminAIRequest(), {
      ...makeEnv(),
      DEEPSEEK_API_KEY: "test-deepseek-secret",
      CF_VERSION_METADATA: { id: "worker-version-test" }
    });
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-request-id"), payload.reference);
    assert.match(payload.reference, /^[-a-f0-9]{36}$/i);
    assert.equal(logs.length, 5);
    const diagnostics = logs.map((log) => JSON.parse(log.slice(log.indexOf("{"))));
    assert.ok(diagnostics.every((entry) => entry.request_id === payload.reference));
    assert.ok(diagnostics.every((entry) => entry.worker_version_id === "worker-version-test"));
    const providerResponse = diagnostics.find((entry) => entry.stage === "provider_response");
    assert.equal(providerResponse.provider_request_id, "ds-trace-correlation-test");
    assert.equal(providerResponse.provider_http_status, 200);
    const completion = diagnostics.find((entry) => entry.stage === "completed");
    assert.equal(completion.worker_http_status, 200);
    assert.equal(completion.provider_http_status, 200);
    assert.doesNotMatch(logs.join(" "), /test-deepseek-secret|valid-admin-token|Bearer/);
  } finally {
    console.info = originalInfo;
    mock.restore();
  }
});

test("AI product endpoint logs safe diagnostics when the completed response has an invalid draft", async () => {
  const cases = [
    {
      status: "invalid_response_text",
      text: "private response text that is not JSON",
      error: "La IA no devolvió un borrador estructurado válido."
    },
    {
      status: "invalid_draft",
      text: "null",
      error: "La IA no devolvió un borrador válido."
    }
  ];
  const originalError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(" "));
  try {
    for (const item of cases) {
      const mock = installAdminAuthAndDeepSeek("admin", {
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: item.text }] }],
        usage: { input_tokens: 40, output_tokens: 9, total_tokens: 49 }
      });
      try {
        const response = await worker.fetch(adminAIRequest(), {
          ...makeEnv(),
          DEEPSEEK_API_KEY: "test-deepseek-secret"
        });
        const payload = await response.json();
        assert.equal(response.status, 502);
        assert.equal(payload.error, item.error);
        assert.match(payload.reference, /^[-a-f0-9]{36}$/i);
        assert.doesNotMatch(JSON.stringify(payload), /private response text|test-deepseek-secret/);
        assert.equal(mock.calls.filter((call) => call.url === "https://api.deepseek.com/responses").length, 1);
      } finally {
        mock.restore();
      }
    }
    assert.equal(logs.length, cases.length);
    logs.forEach((log, index) => {
      const diagnostic = JSON.parse(log.slice(log.indexOf("{")));
      assert.equal(diagnostic.status, cases[index].status);
      assert.match(diagnostic.request_id, /^[-a-f0-9]{36}$/i);
      assert.equal(diagnostic.provider_http_status, 200);
      assert.equal(diagnostic.worker_http_status, 502);
      assert.equal(typeof diagnostic.latency_ms, "number");
      assert.equal(diagnostic.input_tokens, 40);
      assert.equal(diagnostic.output_tokens, 9);
      assert.equal(diagnostic.total_tokens, 49);
      assert.doesNotMatch(log, /test-deepseek-secret|private response text|Bearer/);
    });
  } finally {
    console.error = originalError;
  }
});

test("AI product endpoint returns a validated draft and safe web sources without writing to Supabase", async () => {
  const draft = {
    name: "Auriculares de prueba",
    categoryKey: "tecnologia",
    brand: "Marca Test",
    description: "Auriculares inalámbricos identificados en la etiqueta.",
    badge: null,
    fashionType: null,
    condition: null,
    variants: ["Negro"],
    confidence: 0.91,
    fieldEvidence: [
      { field: "name", basis: "label", confidence: "high", note: "Leído en la etiqueta." },
      { field: "brand", basis: "web", confidence: "high", note: "Coincide con el fabricante." }
    ],
    recommendedPhotoOrder: [0]
  };
  const mock = installAdminAuthAndDeepSeek("admin", {
    status: "completed",
    output: [
      { type: "message", content: [{ type: "output_text", text: JSON.stringify(draft) }] },
      { type: "web_search_call", action: { sources: [
        { url: "https://manufacturer.example/product", title: "Página oficial", site_name: "Fabricante", published_at: "2026-12-06" },
        { url: "http://unsafe.example/product", title: "No segura" }
      ] } }
    ],
    usage: { input_tokens: 321, output_tokens: 123, total_tokens: 444 }
  });
  try {
    const response = await worker.fetch(adminAIRequest(), {
      ...makeEnv(),
      DEEPSEEK_API_KEY: "test-deepseek-secret"
    });
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.draft.name, "Auriculares de prueba");
    assert.equal(payload.draft.categoryKey, "tecnologia");
    assert.equal(payload.sources.length, 1);
    assert.equal(payload.sources[0].url, "https://manufacturer.example/product");
    assert.equal(payload.usage.totalTokens, 444);
    const deepseekCall = mock.calls.find((call) => call.url === "https://api.deepseek.com/responses");
    assert.ok(deepseekCall);
    const requestBody = JSON.parse(deepseekCall.options.body);
    assert.equal(requestBody.model, "deepseek-flash");
    assert.equal(requestBody.store, undefined);
    assert.equal(requestBody.text.format.type, "json_schema");
    assert.equal(requestBody.tools.some((tool) => tool.type === "deepseek_web_search"), true);
    assert.equal(requestBody.input[0].content.some((part) => part.type === "input_image"), true);
    const prompt = requestBody.input[0].content[0].text;
    assert.match(prompt, /No incluyas campos financieros ni de inventario/);
    assert.equal(mock.calls.filter((call) => call.url.includes("/rest/v1/") && !call.url.includes("/profiles")).length, 0);
  } finally {
    mock.restore();
  }
});
