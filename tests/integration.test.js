// tests/integration.test.js — Prueba de integración con jsdom y Supabase simulado.
// Carga public/index.html y public/admin.html, intercepta fetch y verifica la
// tienda, el login, los roles, el CRUD y el checkout sin tocar el proyecto real.

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { randomUUID } = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let passed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL ${name}\n       ${error.message}`);
  }
}

const clone = (value) => JSON.parse(JSON.stringify(value));

const PRODUCTS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Auriculares Inalámbricos TWS Pro',
    category: 'tecnologia',
    price_cents: 2800,
    stock: 12,
    badge: 'Más vendido',
    description: 'Auriculares bluetooth con estuche de carga.',
    images: ['https://example.com/auriculares.jpg'],
    variants: ['Negro Mate', 'Blanco Glaciar'],
    active: true,
    created_at: '2026-10-20T10:00:00Z'
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Camiseta Oversize Algodón Premium',
    category: 'moda',
    price_cents: 2000,
    stock: 5,
    badge: null,
    description: 'Camiseta de algodón peinado.',
    images: ['https://example.com/camiseta.jpg'],
    variants: ['S', 'M'],
    active: true,
    created_at: '2026-10-21T10:00:00Z'
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Lámpara de Escritorio LED',
    category: 'hogar',
    price_cents: 3000,
    stock: 0,
    badge: null,
    description: 'Lámpara recargable.',
    images: [],
    variants: [],
    active: true,
    created_at: '2026-10-22T10:00:00Z'
  }
];

const ORDERS = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    created_at: '2026-10-24T12:00:00Z',
    status: 'pendiente',
    client_name: 'María López',
    client_address: 'Playa, La Habana',
    client_notes: 'Entregar después de las 5',
    total_cents: 5600,
    order_items: [
      { name: 'Auriculares Inalámbricos TWS Pro', variant: 'Negro Mate', unit_price_cents: 2800, quantity: 2 }
    ]
  }
];

const AUDIT = [
  { id: 1, created_at: '2026-10-24T11:00:00Z', user_label: 'admin@test.com', action: 'Inició sesión' }
];

const USERS = {
  'admin@test.com': { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'admin@test.com', password: 'Admin12345', name: 'Administrador', role: 'admin' },
  'ventas@test.com': { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'ventas@test.com', password: 'Ventas12345', name: 'Ventas', role: 'staff' },
  'pending@test.com': { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', email: 'pending@test.com', password: 'Pending12345', name: 'Pendiente', role: 'pending' }
};

function createMock(mockOptions = {}) {
  const state = {
    products: clone(PRODUCTS),
    categories: [
      { key: 'tecnologia', label: 'Tecnología', emoji: '⚡', active: true },
      { key: 'moda', label: 'Moda & Calzado', emoji: '👟', active: true },
      { key: 'hogar', label: 'Hogar & Accesorios', emoji: '🏠', active: true },
      { key: 'tipo-moda-ropa', label: 'Ropa', emoji: '👕', active: false },
      { key: 'tipo-moda-calzado', label: 'Calzado', emoji: '👟', active: false }
    ],
    productLocations: [
      {
        product_id: '11111111-1111-4111-8111-111111111111',
        supplier_city: 'La Habana',
        supplier_municipality: 'Playa',
        supplier_address: 'Calle privada 10'
      }
    ],
    productImages: [],
    aiRequests: [],
    aiResponse: { draft: { name: 'Producto IA', categoryKey: 'tecnologia', brand: 'Marca confirmada', description: 'Descripción verificada', badge: null, fashionType: null, condition: null, variants: [], confidence: 0.9, fieldEvidence: [{ field: 'name', basis: 'label', confidence: 'high', note: 'Leído en la etiqueta' }], recommendedPhotoOrder: [0] }, sources: [{ url: 'https://manufacturer.example/product', title: 'Fabricante' }], usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 }, model: 'deepseek-flash' },
    orders: clone(ORDERS),
    storePromotion: { id: 1, enabled: false, discount_percent: 0, starts_at: null, ends_at: null, updated_at: new Date().toISOString() },
    storeSettings: { id: 1, allow_pickup: false, updated_at: new Date().toISOString() },
    audit: clone(AUDIT),
    profiles: Object.fromEntries(Object.values(USERS).map((user) => [
      user.id,
      { id: user.id, name: user.name, role: user.role }
    ])),
    users: USERS,
    requests: [],
    unhandledRequests: [],
    lastOrderPayload: null,
    reservationToken: null,
    reservationExpiresAt: null,
    lastOrderPatch: null,
    orderResponseOverride: null,
    productCosts: [],
    passwordUpdates: [],
    recoveries: [],
    alerts: [],
    failedProductCost: false,
    failedProductLocation: false,
    lostProductCreateResponse: false,
    nextAuditId: 100
  };

  const respond = (data, status = 200) => ({
    ok: status >= 200 && status < 400,
    status,
    json: async () => data,
    text: async () => (data === undefined ? '' : JSON.stringify(data))
  });

  async function fetchMock(input, options = {}) {
    const url = new URL(String(input), 'http://localhost');
    const route = url.pathname;
    const method = String(options.method || 'GET').toUpperCase();
    const headers = options.headers || {};
    const body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : null;
    const authorization = headers.Authorization || headers.authorization || '';
    const token = authorization.replace(/^Bearer\s+/i, '');
    const userId = token.startsWith('token-') ? token.slice(6) : null;

    state.requests.push({ route, method, body, query: url.searchParams, token });

    if (route === '/rest/v1/products' && method === 'POST' && mockOptions.productCreateDelayMs) {
      await tick(mockOptions.productCreateDelayMs);
    }

    if (route === '/functions/v1/admin-users' && method === 'GET') {
      const users = Object.values(state.users).map((user) => ({
        id: user.id, email: user.email, name: user.name, role: user.role,
        created_at: '2026-12-01T10:00:00Z', last_sign_in_at: null, email_confirmed: true
      }));
      return respond({ users, total: users.length });
    }

    if (route === '/functions/v1/admin-users' && method === 'POST') {
      const email = String(body.email || '').toLowerCase();
      if (state.users[email]) return respond({ error: 'Ya existe una cuenta con ese correo.' }, 409);
      const user = {
        id: randomUUID(), email, name: String(body.name || ''), role: body.role,
        password: body.password
      };
      state.users[email] = user;
      state.profiles[user.id] = { id: user.id, name: user.name, role: user.role };
      return respond({ user: { id: user.id, email, name: user.name, role: user.role, email_confirmed: true } }, 201);
    }

    if (route === '/api/admin/ai-product' && method === 'POST') {
      state.aiRequests.push({ body, token });
      return respond(state.aiResponse, 200);
    }

    if (route === '/auth/v1/token' && method === 'POST') {
      const grant = url.searchParams.get('grant_type');

      if (grant === 'refresh_token') {
        return respond({ access_token: 'token-admin', refresh_token: 'refresh', expires_in: 3600, user: { id: USERS['admin@test.com'].id, email: 'admin@test.com' } });
      }

      const email = String(body.email || '').toLowerCase();
      const user = state.users[email];

      if (!user || user.password !== body.password) {
        return respond({ msg: 'Invalid login credentials' }, 400);
      }

      return respond({
        access_token: `token-${user.id}`,
        refresh_token: 'refresh-token',
        expires_in: 3600,
        user: { id: user.id, email: user.email }
      });
    }

    if (route === '/auth/v1/recover' && method === 'POST') {
      state.recoveries.push(body.email);
      return respond({}, 200);
    }

    if (route === '/auth/v1/user' && method === 'GET') {
      const user = Object.values(state.users).find((candidate) => candidate.id === userId);
      return respond({ id: userId, email: user ? user.email : 'desconocido@test.com' });
    }

    if (route === '/auth/v1/user' && method === 'PUT') {
      state.passwordUpdates.push(body.password);
      return respond({}, 200);
    }

    if (route === '/auth/v1/logout') return respond(null, 204);

    if (route === '/rest/v1/profiles' && method === 'GET') {
      const id = String(url.searchParams.get('id') || '').replace(/^eq\./, '');
      const profile = state.profiles[id];
      return respond(profile ? [profile] : []);
    }

    if (route === '/rest/v1/products' && method === 'GET') {
      const activeOnly = url.searchParams.get('active') === 'eq.true';
      const select = url.searchParams.get('select') || '';
      if (mockOptions.fashionSchemaMissing && select.includes('fashion_type')) {
        return respond({ message: 'column products.fashion_type does not exist' }, 400);
      }
      const withLocations = select.includes('product_locations(');
      const isAdmin = userId === USERS['admin@test.com'].id;
      const rows = state.products
        .filter((product) => !activeOnly || product.active)
        .map((product) => {
          if (!withLocations) return product;

          const location = state.productLocations.find((item) => item.product_id === product.id);
          return {
            ...product,
            product_locations: isAdmin && location ? [location] : []
          };
        });
      return respond(rows);
    }

    if (route === '/rest/v1/store_promotions' && method === 'GET') {
      const isAdmin = userId === USERS['admin@test.com'].id;
      return respond(isAdmin || state.storePromotion.enabled ? [clone(state.storePromotion)] : []);
    }

    if (route === '/rest/v1/store_promotions' && method === 'PATCH') {
      if (userId !== USERS['admin@test.com'].id) return respond({ message: 'permission denied' }, 403);
      state.storePromotion = { ...state.storePromotion, ...body };
      return respond([]);
    }

    if (route === '/rest/v1/store_settings' && method === 'GET') {
      return respond([clone(state.storeSettings)]);
    }

    if (route === '/rest/v1/store_settings' && method === 'PATCH') {
      if (userId !== USERS['admin@test.com'].id) return respond({ message: 'permission denied' }, 403);
      state.storeSettings = { ...state.storeSettings, ...body };
      return respond([clone(state.storeSettings)]);
    }

    if (route === '/rest/v1/rpc/get_my_commerce_access' && method === 'POST') {
      const isOwner = userId === USERS['admin@test.com'].id;
      return respond({ is_owner: isOwner, can_view_financials: isOwner, can_view_statistics: isOwner });
    }

    if (route === '/rest/v1/rpc/get_admin_financial_permissions' && method === 'POST') {
      return userId === USERS['admin@test.com'].id ? respond([]) : respond({ message: 'permission denied' }, 403);
    }

    if (route === '/rest/v1/rpc/set_admin_financial_permission' && method === 'POST') {
      return userId === USERS['admin@test.com'].id ? respond(true) : respond({ message: 'permission denied' }, 403);
    }

    if (route === '/rest/v1/rpc/get_order_item_costs' && method === 'POST') {
      return userId === USERS['admin@test.com'].id ? respond([]) : respond({ message: 'permission denied' }, 403);
    }

    if (route === '/rest/v1/rpc/get_order_item_commissions' && method === 'POST') {
      return [USERS['admin@test.com'].id, USERS['ventas@test.com'].id].includes(userId)
        ? respond([]) : respond({ message: 'permission denied' }, 403);
    }

    if (route === '/rest/v1/rpc/reserve_cart' && method === 'POST') {
      const tokenValue = body.p_reservation_token;
      if (!state.reservationToken || state.reservationToken !== tokenValue) {
        state.reservationToken = tokenValue;
        state.reservationExpiresAt = new Date(Date.now() + 20 * 60 * 1000).toISOString();
      }
      return respond({ reservation_token: tokenValue, expires_at: state.reservationExpiresAt });
    }

    if (route === '/rest/v1/rpc/release_cart_reservation' && method === 'POST') {
      if (state.reservationToken === body.p_reservation_token) {
        state.reservationToken = null;
        state.reservationExpiresAt = null;
      }
      return respond(true);
    }

    if (route === '/rest/v1/categories' && method === 'GET') {
      const activeOnly = url.searchParams.get('active') === 'eq.true';
      return respond(state.categories.filter((category) => !activeOnly || category.active));
    }

    if (route === '/rest/v1/categories' && method === 'POST') {
      if (state.categories.some((category) => category.key === body.key)) {
        return respond({ message: 'duplicate key value violates unique constraint' }, 409);
      }
      const category = { ...body };
      state.categories.push(category);
      return respond([category], 201);
    }

    if (route.startsWith('/storage/v1/object/product-images/') && method === 'POST') {
      state.productImages.push({
        path: route.slice('/storage/v1/object/product-images/'.length),
        contentType: headers['Content-Type'] || headers['content-type']
      });
      return respond({ Key: route });
    }

    if (route === '/storage/v1/object/product-images' && method === 'DELETE') {
      state.productImages = state.productImages.filter((image) => !body.prefixes.includes(image.path));
      return respond({});
    }

    if (route === '/rest/v1/products' && method === 'POST') {
      if (mockOptions.failProductCreate) {
        return respond({ message: 'synthetic product insert failure' }, 500);
      }
      const wantsRepresentation = url.searchParams.get('select') !== null;
      const rows = Array.isArray(body) ? body : [body];
      const inserted = rows.map((row) => ({ ...row, id: randomUUID(), created_at: new Date().toISOString() }));
      state.products.unshift(...inserted);
      if (mockOptions.loseProductCreateResponse && !state.lostProductCreateResponse) {
        state.lostProductCreateResponse = true;
        if (mockOptions.persistAfterLostProductCreateResponse !== false) {
          throw new TypeError('synthetic network disconnect after insert');
        }
        state.products = state.products.filter((product) => !inserted.some((item) => item.id === product.id));
        throw new TypeError('synthetic network disconnect before insert');
      }
      return wantsRepresentation ? respond(inserted) : respond(null, 201);
    }

    if (route === '/rest/v1/product_locations' && method === 'POST') {
      if (mockOptions.failProductLocationOnce && !state.failedProductLocation) {
        state.failedProductLocation = true;
        return respond({ message: 'synthetic location failure' }, 500);
      }
      if (userId !== USERS['admin@test.com'].id) {
        return respond({ message: 'row-level security policy violation' }, 403);
      }
      const index = state.productLocations.findIndex((item) => item.product_id === body.product_id);
      if (index >= 0) state.productLocations[index] = { ...state.productLocations[index], ...body };
      else state.productLocations.push(body);
      return respond(null, 201);
    }

    if (route === '/rest/v1/products' && method === 'PATCH') {
      const id = String(url.searchParams.get('id') || '').replace(/^eq\./, '');
      const index = state.products.findIndex((product) => product.id === id);
      if (index > -1) state.products[index] = { ...state.products[index], ...body };
      if (url.searchParams.has('select')) {
        return respond(index > -1 ? [{ id }] : []);
      }
      return respond(null, 204);
    }

    if (route === '/rest/v1/products' && method === 'DELETE') {
      const id = String(url.searchParams.get('id') || '').replace(/^eq\./, '');
      state.products = state.products.filter((product) => product.id !== id);
      return respond(null, 204);
    }

    if (route === '/rest/v1/product_costs' && method === 'POST') {
      if (mockOptions.failProductCostOnce && !state.failedProductCost) {
        state.failedProductCost = true;
        return respond({ message: 'synthetic cost failure' }, 500);
      }
      const existing = state.productCosts.findIndex((cost) => cost.product_id === body.product_id);
      if (existing > -1) {
        state.productCosts[existing] = { ...state.productCosts[existing], ...body };
      } else {
        state.productCosts.unshift({ ...body, updated_at: new Date().toISOString() });
      }
      return respond(null, 201);
    }

    if (route === '/rest/v1/orders' && method === 'GET') {
      return respond(state.orders);
    }

    if (route === '/rest/v1/orders' && method === 'PATCH') {
      const id = String(url.searchParams.get('id') || '').replace(/^eq\./, '');
      state.lastOrderPatch = { id, body };
      const order = state.orders.find((candidate) => candidate.id === id);
      if (order) order.status = body.status;
      return respond(null, 204);
    }

    if (route === '/rest/v1/orders' && method === 'DELETE') {
      const id = String(url.searchParams.get('id') || '').replace(/^eq\./, '');
      state.orders = state.orders.filter((order) => order.id !== id);
      return respond(null, 204);
    }

    if (route === '/rest/v1/rpc/create_order_reserved' && method === 'POST') {
      state.lastOrderPayload = body;

      const totalCents = body.p_items.reduce((sum, item) => {
        const product = state.products.find((candidate) => candidate.id === item.product_id);
        return sum + (product ? product.price_cents : 0) * item.quantity;
      }, 0);
      const count = body.p_items.reduce((sum, item) => sum + item.quantity, 0);

      return respond(state.orderResponseOverride || {
        order_id: randomUUID(),
        order_code: 'RX-TEST-0001',
        total_cents: totalCents,
          count
      });
    }

    if (route === '/rest/v1/audit_logs' && method === 'GET') {
      return respond(state.audit);
    }

    if (route === '/rest/v1/audit_logs' && method === 'POST') {
      state.nextAuditId += 1;
      state.audit.unshift({
        id: state.nextAuditId,
        created_at: new Date().toISOString(),
        user_label: body.user_label,
        action: body.action
      });
      return respond(null, 201);
    }

    if (route === '/rest/v1/audit_logs' && method === 'DELETE') {
      state.audit = [];
      return respond(null, 204);
    }

    state.unhandledRequests.push({ route, method });
    return respond({ msg: `Ruta no simulada: ${method} ${route}` }, 404);
  }

  return { state, fetch: fetchMock };
}

async function loadPage(pageFile, mock, options = {}) {
  const pagePath = path.join(root, pageFile);
  const pageDir = path.dirname(pagePath);
  let html = fs.readFileSync(pagePath, 'utf8');

  html = html.replace(/<script src="([^"]+)"><\/script>/g, (match, src) => {
    const code = fs.readFileSync(path.join(pageDir, src), 'utf8');
    return `<script>${code}</script>`;
  });

  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error.message));
  virtualConsole.on('error', (message) => errors.push(String(message)));

  const dom = new JSDOM(html, {
    url: options.url || 'http://localhost/',
    runScripts: 'dangerously',
    virtualConsole,
    beforeParse(window) {
      window.fetch = mock.fetch;
      window.confirm = () => true;
      window.alert = (message) => mock.state.alerts.push(String(message));
    }
  });

  const win = dom.window;
  win.__lastOpened = null;
  win.HTMLAnchorElement.prototype.click = function click() {
    win.__lastOpened = this.href;
  };

  await tick(220);

  return { dom, win, doc: win.document, errors };
}

function click(element) {
  const win = element.ownerDocument.defaultView;
  element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function submit(form) {
  const win = form.ownerDocument.defaultView;
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
}

async function login(win, doc, email, password) {
  doc.getElementById('adminEmail').value = email;
  doc.getElementById('adminPassword').value = password;
  submit(doc.getElementById('loginForm'));
  await tick(260);
}

(async () => {
  /* ---------------------------------------------------------------- */
  console.log('\nTienda — catálogo remoto');
  /* ---------------------------------------------------------------- */

  const storeMock = createMock();
  const store = await loadPage('public/index.html', storeMock);
  const { win, doc } = store;

  await check('los metadatos de moda manual son reversibles y no contaminan la descripción pública', () => {
    const encodedDescription = win.encodeManualFashionDescription('Camiseta de algodón.', {
      fashionType: 'ropa',
      brand: 'Marca Éjemplo',
      condition: 'Nuevo con etiquetas'
    });
    const normalized = win.normalizeProduct({
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Camiseta manual',
      category: 'moda',
      price: 18.5,
      stock: 5,
      description: encodedDescription,
      images: [],
      variants: ['S', 'M', 'L'],
      active: true
    });

    assert.ok(encodedDescription.includes('rx-manual-fashion:v1:'));
    assert.strictEqual(normalized.manualFashion, true);
    assert.strictEqual(normalized.fashionType, 'ropa');
    assert.strictEqual(normalized.brand, 'Marca Éjemplo');
    assert.strictEqual(normalized.condition, 'Nuevo con etiquetas');
    assert.strictEqual(normalized.description, 'Camiseta de algodón.');
    assert.deepStrictEqual(Array.from(normalized.variants), ['S', 'M', 'L']);
    assert.strictEqual(normalized.inventoryVariants.length, 0);
  });

  await check('el filtro público de Moda usa la etiqueta cuando una variante no tiene talla explícita', () => {
    const sizes = win.fashionVariantSizes({
      manualFashion: false,
      inventoryVariants: [
        { size: null, label: 'Talla única' },
        { size: 'M', label: 'Mediana · azul' },
        { size: '', label: 'Accesorio estándar' }
      ]
    });
    assert.deepStrictEqual(Array.from(sizes), ['Talla única', 'M', 'Accesorio estándar']);
  });

  const legacySchemaMock = createMock({ fashionSchemaMissing: true });
  const legacySchemaStore = await loadPage('public/index.html', legacySchemaMock);
  await check('el catálogo mantiene compatibilidad cuando la migración de moda no está aplicada', () => {
    const productQueries = legacySchemaMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'GET');
    assert.strictEqual(productQueries.length, 2, 'debe intentar el esquema extendido y luego el esquema legacy');
    assert.ok(productQueries[0].query.get('select').includes('fashion_type'));
    assert.ok(!productQueries[1].query.get('select').includes('fashion_type'));
    click(legacySchemaStore.doc.querySelector('#categoriesPills [data-cat="all"]'));
    assert.strictEqual(legacySchemaStore.doc.querySelectorAll('.product-card').length, 3);
  });
  legacySchemaStore.dom.window.close();


  await check('carga sin errores y sin login local', () => {
    assert.deepStrictEqual(store.errors, []);
    assert.strictEqual(doc.getElementById('adminUser'), null);
    assert.strictEqual(doc.getElementById('adminEmail'), null);
  });

  await check('publica metadatos SEO y datos estructurados de la tienda', () => {
    assert.match(doc.title, /ramirox market.*moda, ropa y calzado de marca/i);
    assert.strictEqual(doc.querySelector('[data-config="brand-name"]').textContent, 'RamiroX Market');
    assert.strictEqual(doc.querySelector('link[rel="canonical"]').href, 'https://tiendaramiro.ramiroxavier07.workers.dev/');
    assert.ok(doc.querySelector('meta[name="description"]').content.includes('WhatsApp'));
    assert.strictEqual(doc.querySelector('meta[property="og:url"]').content, 'https://tiendaramiro.ramiroxavier07.workers.dev/');
    const structuredData = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
    assert.strictEqual(structuredData['@type'], 'OnlineStore');
    assert.strictEqual(structuredData.name, 'RamiroX Market');
  });

  await check('el enlace de salto enfoca el catálogo principal', () => {
    const skipLink = doc.querySelector('.skip-link');
    const main = doc.querySelector('main');
    assert.strictEqual(skipLink.getAttribute('href'), '#mainContent');
    assert.strictEqual(main.id, 'mainContent');
    assert.strictEqual(main.tabIndex, -1);
  });

  await check('renderiza los productos que llegan de Supabase', () => {
    click(doc.querySelector('#categoriesPills [data-cat="all"]'));
    assert.strictEqual(doc.querySelectorAll('.product-card').length, 3);
    assert.match(doc.getElementById('productsCount').textContent, /3 productos/);
    assert.ok(doc.body.textContent.includes('Auriculares Inalámbricos TWS Pro'));
  });

  await check('la consulta pública no solicita la ubicación privada de proveedores', () => {
    const request = storeMock.state.requests.find((item) =>
      item.route === '/rest/v1/products' && item.method === 'GET'
    );
    assert.ok(request);
    assert.ok(!request.query.get('select').includes('product_locations'));
    assert.ok(!request.query.get('select').includes('supplier_address'));
  });

  await check('sincroniza las categorías guardadas en Supabase', () => {
    assert.strictEqual(doc.querySelectorAll('#categoriesPills .cat-btn').length, 4);
    assert.ok(doc.querySelector('#categoriesPills [data-cat="moda"]'));
  });

  await check('mantiene el filtro activo al volver a renderizar las categorías', () => {
    click(doc.querySelector('#categoriesPills [data-cat="moda"]'));
    win.renderCategories();

    const activeCategory = doc.querySelector('#categoriesPills [data-cat="moda"]');
    assert.strictEqual(activeCategory.getAttribute('aria-pressed'), 'true');
    assert.ok(activeCategory.classList.contains('active'));
    assert.strictEqual(doc.querySelectorAll('.product-card').length, 1);

    click(doc.querySelector('#categoriesPills [data-cat="all"]'));
    assert.strictEqual(doc.querySelectorAll('.product-card').length, 3);
  });

  await check('el producto agotado no se puede añadir', () => {
    const card = doc.querySelector('.product-card[data-id="33333333-3333-4333-8333-333333333333"]');
    assert.ok(card.classList.contains('is-out'));
    assert.strictEqual(card.querySelector('.btn-add-quick').disabled, true);
  });

  await check('permite comprar productos disponibles con proveedor sin descontar stock local', async () => {
    storeMock.state.products[2].supplier_available = true;
    const refreshedRow = (await win.fetchProductsFromApi()).find((product) => product.id === '33333333-3333-4333-8333-333333333333');
    assert.strictEqual(refreshedRow.supplierAvailable, true);
    await win.refreshProductsFromServer();

    const card = doc.querySelector('.product-card[data-id="33333333-3333-4333-8333-333333333333"]');
    assert.ok(!card.classList.contains('is-out'));
    assert.ok(card.textContent.includes('Disponible con proveedor'));
    assert.strictEqual(card.querySelector('.btn-add-quick').disabled, false);

    click(card.querySelector('.btn-add-quick'));
    assert.strictEqual(win.getCartTotals().count, 1);
    click(card.querySelector('[data-open]'));
    win.changeModalQty(150);
    assert.strictEqual(doc.getElementById('modalQty').textContent, '100');
    click(doc.getElementById('modalAddBtn'));
    assert.strictEqual(win.getCartTotals().count, 100);

    const modalProduct = storeMock.state.products.find((product) => product.id === '33333333-3333-4333-8333-333333333333');
    assert.strictEqual(modalProduct.stock, 0);

    win.clearCart();
    storeMock.state.products[2].supplier_available = false;
    await win.refreshProductsFromServer();
  });

  await check('rellena la caché local para la próxima visita', () => {
    const cached = JSON.parse(win.localStorage.getItem('rx_store_products'));
    assert.strictEqual(cached.length, 3);
  });

  await check('añade al carrito y calcula en centavos', () => {
    const card = doc.querySelector('.product-card[data-id="11111111-1111-4111-8111-111111111111"]');
    click(card.querySelector('.btn-add-quick'));

    assert.strictEqual(win.getCartTotals().count, 1);
    assert.strictEqual(doc.getElementById('cartSubtotal').textContent, '$28 USD');
  });

  await check('respeta el stock del catálogo remoto', () => {
    const card = doc.querySelector('.product-card[data-id="11111111-1111-4111-8111-111111111111"]');
    for (let i = 0; i < 20; i += 1) click(card.querySelector('.btn-add-quick'));

    assert.strictEqual(win.getCartTotals().count, 12);
    assert.strictEqual(win.getCartTotals().totalCents, 33600);
  });

  await check('impide mezclar productos CUP y USD en el carrito', async () => {
    win.clearCart();
    storeMock.state.products[0].currency = 'USD';
    storeMock.state.products[1].currency = 'CUP';
    await win.refreshProductsFromServer();
    assert.strictEqual(win.addToCart('11111111-1111-4111-8111-111111111111'), true);
    assert.strictEqual(win.addToCart('22222222-2222-4222-8222-222222222222'), false);
    assert.strictEqual(win.getCartTotals().currency, 'USD');
    assert.strictEqual(win.getCartTotals().count, 1);
    win.clearCart();
    storeMock.state.products[1].currency = 'USD';
    await win.refreshProductsFromServer();
    assert.strictEqual(win.addToCart('11111111-1111-4111-8111-111111111111', 12), true);
  });

  await check('el modal añade la variante y el stock correctos', () => {
    click(doc.querySelector('[data-open="22222222-2222-4222-8222-222222222222"]'));
    assert.ok(doc.getElementById('productModalOverlay').classList.contains('active'));

    win.changeModalQty(1);
    win.changeModalQty(1);
    click(doc.querySelector('#modalVariantsList [data-variant="M"]'));
    click(doc.getElementById('modalAddBtn'));

    const cart = JSON.parse(win.localStorage.getItem('rx_store_cart'));
    const line = cart.find((item) => item.id === '22222222-2222-4222-8222-222222222222');
    assert.strictEqual(line.quantity, 3);
    assert.strictEqual(line.variant, 'M');
    assert.strictEqual(doc.getElementById('productModalOverlay').classList.contains('active'), false);
  });

  /* ---------------------------------------------------------------- */
  console.log('\nTienda — checkout con RPC');
  /* ---------------------------------------------------------------- */

  await check('valida los datos antes de llamar al servidor', async () => {
    submit(doc.getElementById('checkoutForm'));
    await tick(50);

    assert.strictEqual(storeMock.state.lastOrderPayload, null);
    assert.ok(doc.getElementById('clientName').classList.contains('invalid'));
  });

  await check('no calcula mensajería ni bloquea el checkout por una tarifa pendiente de acuerdo', async () => {
    doc.getElementById('clientName').value = 'María López';
    doc.getElementById('clientPhone').value = '+53 5838 2989';
    doc.getElementById('clientMunicipality').value = 'Playa';
    doc.getElementById('clientAddress').value = 'Calle 23, número 12';
    doc.getElementById('clientReference').value = 'Frente al parque';
    doc.getElementById('clientTimeRange').value = 'Tarde (15:00 — 19:00)';
    doc.getElementById('clientPaymentNote').value = '1';

    const validation = win.validateCheckout();
    assert.strictEqual(validation.ok, true);
    assert.strictEqual(validation.paysWith, 1);
    assert.strictEqual(doc.getElementById('clientPaymentNote').classList.contains('invalid'), false);
    assert.strictEqual(storeMock.state.lastOrderPayload, null);
    assert.strictEqual(win.eval('typeof STORE_CONFIG.deliveryPrice'), 'undefined');
  });

  await check('crea el pedido en Supabase, limpia el carrito y abre WhatsApp', async () => {
    doc.getElementById('clientName').value = 'María López';
    doc.getElementById('clientPhone').value = '+53 5838 2989';
    doc.getElementById('clientMunicipality').value = 'Playa';
    doc.getElementById('clientAddress').value = 'Calle 23, número 12';
    doc.getElementById('clientReference').value = 'Frente al parque';
    doc.getElementById('clientTimeRange').value = 'Tarde (15:00 — 19:00)';
    doc.getElementById('clientPaymentNote').value = '500';
    storeMock.state.orderResponseOverride = {
      order_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      order_code: 'RX-TEST-DELIVERY',
      total_cents: 39500,
      commission_cents: 0,
      count: 15
    };

    submit(doc.getElementById('checkoutForm'));
    await tick(260);

    const payload = storeMock.state.lastOrderPayload;
    assert.ok(payload, 'no se llamó a create_order_reserved');
    assert.strictEqual(payload.p_client_name, 'María López');
    assert.strictEqual(payload.p_client_phone, '5358382989');
    assert.strictEqual(payload.p_delivery_method, 'domicilio');
    assert.strictEqual(payload.p_client_address, 'Calle 23, número 12, Playa (ref: Frente al parque)');
    assert.strictEqual(payload.p_items.length, 2);
    assert.strictEqual(payload.p_items[0].quantity, 12);
    assert.strictEqual(payload.p_items[1].quantity, 3);
    assert.strictEqual(payload.p_items[1].variant, 'M');
    assert.deepStrictEqual(Object.keys(payload).sort(), [
      'p_client_address', 'p_client_name', 'p_client_notes', 'p_client_phone',
      'p_client_email', 'p_delivery_method', 'p_items', 'p_reservation_token', 'p_seller_code'
    ].sort());
    assert.strictEqual(payload.p_client_email, null);
    assert.match(payload.p_reservation_token, /^[0-9a-f-]{36}$/i);
    assert.deepStrictEqual(Object.keys(payload.p_items[0]).sort(), [
      'product_id', 'quantity', 'variant'
    ].sort());

    assert.strictEqual(win.getCartTotals().count, 0);
    assert.strictEqual(doc.getElementById('cartSubtotal').textContent, '$0 USD');
    assert.match(win.__lastOpened, /^https:\/\/wa\.me\/5358382989\?text=/);
    const voucher = new URL(win.__lastOpened).searchParams.get('text');
    assert.ok(voucher.includes('🔱 *VALE DE MENSAJERÍA* 🔱'));
    assert.ok(voucher.includes('Nº de vale: RX-TEST-DELIVERY'));
    assert.ok(voucher.includes('Dirección: Calle 23, número 12'));
    assert.ok(voucher.includes('Municipio: Playa'));
    assert.ok(voucher.includes('Punto de referencia: Frente al parque'));
    assert.ok(voucher.includes('Teléfono fijo en caso de tener: —'));
    assert.ok(voucher.includes('Subtotal de productos (confirmado por el servidor): $395 USD'));
    assert.ok(voucher.includes('Mensajería: pendiente de acuerdo directo con el comprador; no está incluida en el subtotal de productos.'));
    assert.ok(voucher.includes('El coste de mensajería y el importe final se confirmarán directamente con el comprador antes de la entrega.'));
    assert.ok(voucher.includes('Billete previsto por el cliente: $500 USD'));
    assert.ok(!voucher.includes('Total estimado (subtotal confirmado + mensajería estimada)'));
    assert.ok(!voucher.includes('Vuelto estimado:'));
    assert.ok(voucher.includes('Forma de pago: Efectivo'));
    assert.ok(!voucher.includes('Precio del producto:'));
    assert.ok(!voucher.includes('La mensajería es obligatoria pagarla aunque el cliente no se quede con el producto.'));
  });

  await check('genera el vale de recogida con sus campos y sin datos de mensajería', async () => {
    storeMock.state.storeSettings.allow_pickup = true;
    win.eval('STORE_CONFIG.checkout.allowPickup = true');
    assert.strictEqual(win.addToCart('11111111-1111-4111-8111-111111111111'), true);
    const method = doc.getElementById('deliveryMethod');
    method.value = 'recogida';
    method.dispatchEvent(new win.Event('change', { bubbles: true }));
    doc.getElementById('clientName').value = 'Carlos Pérez';
    doc.getElementById('clientPhone').value = '5358382989';
    doc.getElementById('clientTimeRange').value = 'Mañana (9:00 — 12:00)';
    doc.getElementById('clientPaymentNote').value = '';
    storeMock.state.orderResponseOverride = null;
    storeMock.state.lastOrderPayload = null;

    submit(doc.getElementById('checkoutForm'));
    await tick(260);

    assert.strictEqual(storeMock.state.lastOrderPayload.p_delivery_method, 'recogida');
    const voucher = new URL(win.__lastOpened).searchParams.get('text');
    assert.ok(voucher.includes('🔱 *VALE DE RECOGIDA* 🔱'));
    assert.ok(voucher.includes('Nombre del cliente: Carlos Pérez'));
    assert.ok(voucher.includes('Teléfono: 5358382989'));
    assert.ok(voucher.includes('Rango de horario de recogida: Mañana (9:00 — 12:00)'));
    assert.ok(voucher.includes('Producto:\n• 1x Auriculares Inalámbricos TWS Pro (Negro Mate)'));
    assert.ok(voucher.includes('Subtotal de productos (confirmado por el servidor): $28 USD'));
    assert.ok(voucher.includes('Total de recogida (confirmado por el servidor): $28 USD'));
    assert.ok(!voucher.includes('Precio del producto:'));
    assert.ok(voucher.includes('Forma de pago: Efectivo'));
    assert.ok(voucher.includes('Nombre y teléfono del gestor (se requiere para las dinámicas): Ramiro (5358382989)'));
    assert.ok(voucher.includes('Revisar bien el producto una vez el cliente se vaya no hay devolución de ningún tipo.'));
    assert.ok(!voucher.includes('Dirección:'));
    assert.ok(!voucher.includes('Precio de mensajería'));
    assert.ok(voucher.includes('Total de recogida (confirmado por el servidor): $28 USD'));
    storeMock.state.storeSettings.allow_pickup = false;
    win.eval('STORE_CONFIG.checkout.allowPickup = false');
  });

  await check('escapa un producto malicioso que llega de la API', async () => {
    storeMock.state.products[0].name = '<img src=x onerror="window.__xss=1">X';
    await win.refreshProductsFromServer();
    await tick(50);

    assert.strictEqual(win.__xss, undefined);
    assert.strictEqual(doc.querySelector('#productsGrid img[onerror]'), null);
    assert.ok(doc.getElementById('productsGrid').textContent.includes('<img'));
  });

  store.dom.window.close();

  /* ---------------------------------------------------------------- */
  console.log('\nPanel — autenticación Supabase');
  /* ---------------------------------------------------------------- */

  const adminMock = createMock({ productCreateDelayMs: 80 });
  const admin = await loadPage('public/admin.html', adminMock);
  const adminWin = admin.win;
  const adminDoc = admin.doc;

  const legacyAdminMock = createMock({ fashionSchemaMissing: true });
  const legacyAdmin = await loadPage('public/admin.html', legacyAdminMock);
  await login(legacyAdmin.win, legacyAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('crea tipos de Moda como opciones internas sin añadir secciones públicas', async () => {
    legacyAdmin.doc.getElementById('addFashionTypeBtn').click();
    legacyAdmin.doc.getElementById('newFashionTypeInput').value = 'Chaqueta deportiva';
    legacyAdmin.doc.getElementById('saveFashionTypeBtn').click();
    await tick(120);
    const savedType = legacyAdminMock.state.categories.find((category) => category.key === 'tipo-moda-chaqueta-deportiva');
    assert.ok(savedType, 'el tipo no se guardó en Supabase');
    assert.strictEqual(savedType.active, false);
    assert.strictEqual(legacyAdmin.doc.getElementById('pFashionType').value, 'chaqueta deportiva');
    assert.ok(!Array.from(legacyAdmin.doc.getElementById('pCategory').options).some((option) => option.value.startsWith('tipo-moda-')));
  });
  await check('el panel bloquea el editor de moda y explica la migración pendiente', () => {
    assert.strictEqual(legacyAdmin.doc.getElementById('fashionSchemaStatus').hidden, false);
    legacyAdmin.win.openCreateModal();
    legacyAdmin.doc.getElementById('pCategory').value = 'moda';
    legacyAdmin.doc.getElementById('pCategory').dispatchEvent(new legacyAdmin.win.Event('change', { bubbles: true }));
    assert.strictEqual(legacyAdmin.doc.getElementById('pFashionType').disabled, false);
    assert.strictEqual(legacyAdmin.doc.getElementById('pFashionMode').value, 'manual');
    assert.strictEqual(legacyAdmin.doc.getElementById('manualFashionFields').hidden, false);
    assert.strictEqual(legacyAdmin.doc.getElementById('advancedFashionFields').hidden, true);
    assert.strictEqual(legacyAdmin.doc.querySelectorAll('#adminTableBody tr').length, 3);
  });

  await check('publica moda manual con stock compartido, opciones y metadatos sobre el esquema base', async () => {
    legacyAdmin.doc.getElementById('pName').value = 'Camiseta manual de prueba';
    legacyAdmin.doc.getElementById('pFashionType').value = 'ropa';
    legacyAdmin.doc.getElementById('pBrand').value = 'Marca de prueba';
    legacyAdmin.doc.getElementById('pCondition').value = 'Nuevo con etiquetas';
    legacyAdmin.doc.getElementById('pPrice').value = '19.99';
    legacyAdmin.doc.getElementById('pStock').value = '6';
    legacyAdmin.doc.getElementById('pVariants').value = 'S, M, L';
    legacyAdmin.doc.getElementById('pDesc').value = 'Camiseta sintética para prueba.';
    legacyAdmin.win.eval('productLocalImages = ["data:image/webp;base64,AA=="]');
    legacyAdmin.win.eval('aiCandidateImages = ["data:image/webp;base64,AA=="]');
    legacyAdmin.doc.getElementById('aiProductPrivacyConsent').checked = true;
    await legacyAdmin.win.analyzeProductWithAI();
    assert.strictEqual(legacyAdminMock.state.aiRequests.length, 0);

    submit(legacyAdmin.doc.getElementById('productForm'));
    await tick(420);

    const created = legacyAdminMock.state.products.find((product) => product.name === 'Camiseta manual de prueba');
    assert.ok(created, 'la ficha manual no se creó');
    assert.strictEqual(created.category, 'moda');
    assert.strictEqual(created.price_cents, 1999);
    assert.strictEqual(created.stock, 6);
    assert.deepStrictEqual(created.variants, ['S', 'M', 'L']);
    assert.ok(created.description.includes('rx-manual-fashion:v1:'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'fashion_type'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'brand'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'condition'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'inventory_policy'));
    assert.ok(!legacyAdminMock.state.requests.some((request) => request.route === '/rest/v1/product_variants'));
    assert.strictEqual(created.images.length, 1);
    assert.strictEqual(legacyAdminMock.state.productImages.length, 1);

    const cached = legacyAdmin.win.eval(`productsCache.find((product) => product.id === "${created.id}")`);
    assert.strictEqual(cached.manualFashion, true);
    assert.strictEqual(cached.fashionType, 'ropa');
    assert.strictEqual(cached.brand, 'Marca de prueba');
    assert.strictEqual(cached.condition, 'Nuevo con etiquetas');
    assert.strictEqual(cached.description, 'Camiseta sintética para prueba.');
    assert.strictEqual(cached.inventoryVariants.length, 0);
    assert.strictEqual(legacyAdmin.doc.getElementById('productId').value, created.id);
  });

  await check('edita una ficha manual sin perder metadatos ni convertir opciones en inventario por talla', async () => {
    const created = legacyAdminMock.state.products.find((product) => product.name === 'Camiseta manual de prueba');
    legacyAdmin.win.openEditModal(created.id);
    assert.strictEqual(legacyAdmin.doc.getElementById('pFashionMode').value, 'manual');
    assert.strictEqual(legacyAdmin.doc.getElementById('pVariants').value, 'S, M, L');
    assert.strictEqual(legacyAdmin.doc.getElementById('pDesc').value, 'Camiseta sintética para prueba.');
    legacyAdmin.doc.getElementById('pDesc').value = 'Descripción editada en modo manual.';
    submit(legacyAdmin.doc.getElementById('productForm'));
    await tick(320);

    const saved = legacyAdminMock.state.products.find((product) => product.id === created.id);
    assert.ok(saved.description.includes('rx-manual-fashion:v1:'));
    assert.strictEqual(saved.variants.join(', '), 'S, M, L');
    assert.strictEqual(legacyAdminMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length, 1);
    assert.ok(!legacyAdminMock.state.requests.some((request) => request.route === '/rest/v1/product_variants'));
  });

  const legacyManualProduct = legacyAdminMock.state.products.find((item) => item.name === 'Camiseta manual de prueba');
  legacyManualProduct.badge = 'Nuevo'; // dato histórico: no debe confundirse con la condición real.

  const currentSchemaMock = createMock();
  const currentSchemaAdmin = await loadPage('public/admin.html', currentSchemaMock);
  await login(currentSchemaAdmin.win, currentSchemaAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('crea y edita moda usando columnas estructuradas de condición y tipo', async () => {
    currentSchemaAdmin.win.openCreateModal();
    currentSchemaAdmin.doc.getElementById('pCategory').value = 'moda';
    currentSchemaAdmin.doc.getElementById('pCategory').dispatchEvent(new currentSchemaAdmin.win.Event('change', { bubbles: true }));
    currentSchemaAdmin.doc.getElementById('pName').value = 'Chaqueta estructurada de prueba';
    currentSchemaAdmin.doc.getElementById('pFashionType').value = 'ropa';
    currentSchemaAdmin.doc.getElementById('pBrand').value = 'Marca estructurada';
    currentSchemaAdmin.doc.getElementById('pCondition').value = 'Nuevo con etiquetas';
    currentSchemaAdmin.doc.getElementById('pPrice').value = '29.99';
    currentSchemaAdmin.doc.getElementById('pStock').value = '3';
    currentSchemaAdmin.doc.getElementById('pDesc').value = 'Descripción inicial.';
    submit(currentSchemaAdmin.doc.getElementById('productForm'));
    await tick(420);

    const created = currentSchemaMock.state.products.find((product) => product.name === 'Chaqueta estructurada de prueba');
    assert.ok(created, 'la ficha estructurada no se creó');
    assert.strictEqual(created.fashion_type, 'ropa');
    assert.strictEqual(created.brand, 'Marca estructurada');
    assert.strictEqual(created.condition, 'Nuevo con etiquetas');
    assert.ok(!created.description.includes('rx-manual-fashion:v1:'));

    currentSchemaAdmin.win.openEditModal(created.id);
    currentSchemaAdmin.doc.getElementById('pDesc').value = 'Descripción corregida.';
    submit(currentSchemaAdmin.doc.getElementById('productForm'));
    await tick(360);
    const saved = currentSchemaMock.state.products.find((product) => product.id === created.id);
    assert.strictEqual(saved.description, 'Descripción corregida.');
    assert.strictEqual(saved.condition, 'Nuevo con etiquetas');
    assert.strictEqual(saved.fashion_type, 'ropa');
    assert.strictEqual(currentSchemaAdmin.doc.getElementById('productSaveStatus').textContent, '');
  });

  const manualStore = await loadPage('public/index.html', legacyAdminMock);
  await check('el catálogo Moda muestra datos, opciones, stock compartido e imagen y conserva compartir', () => {
    const product = legacyAdminMock.state.products.find((item) => item.name === 'Camiseta manual de prueba');
    const categoryButton = manualStore.doc.querySelector('[data-cat="moda"]');
    assert.ok(categoryButton, 'falta el filtro público de Moda');
    click(categoryButton);
    const card = manualStore.doc.querySelector(`.product-card[data-id="${product.id}"]`);
    assert.ok(card, 'el artículo no aparece en Moda');
    assert.match(card.textContent, /Ropa/);
    assert.match(card.textContent, /Marca de prueba/);
    assert.match(card.textContent, /Condición: Nuevo con etiquetas/);
    assert.strictEqual(card.querySelector('.badge-float')?.textContent, 'Recién añadido');
    assert.match(card.textContent, /Nuevo con etiquetas/);
    assert.match(card.textContent, /S, M, L/);
    assert.ok(card.querySelector('img[src*="product-images"]'));
    assert.ok(card.querySelector(`[data-share="${product.id}"]`));

    assert.strictEqual(manualStore.win.addToCart(product.id, 4, 'S'), true);
    assert.strictEqual(manualStore.win.addToCart(product.id, 2, 'M'), true);
    assert.strictEqual(manualStore.win.eval(`cart.filter((item) => item.id === "${product.id}").reduce((total, item) => total + item.quantity, 0)`), 6);
    assert.strictEqual(manualStore.win.addToCart(product.id, 1, 'L'), false, 'no debe superar el stock total compartido entre opciones');
    assert.strictEqual(manualStore.win.eval(`cart.filter((item) => item.id === "${product.id}").reduce((total, item) => total + item.quantity, 0)`), 6);

    manualStore.win.openProductModal(product.id);
    assert.strictEqual(manualStore.doc.getElementById('modalSharedStockNote').hidden, false);
    assert.match(manualStore.doc.getElementById('modalSharedStockNote').textContent, /stock compartido/i);
    assert.match(manualStore.doc.getElementById('modalFashionMeta').textContent, /Marca de prueba/);
    assert.match(manualStore.doc.getElementById('modalFashionMeta').textContent, /Condición: Nuevo con etiquetas/);
    assert.match(manualStore.doc.getElementById('modalDesc').textContent, /Descripción editada/);
    const options = Array.from(manualStore.doc.querySelectorAll('#modalVariantsList .variant-btn'));
    assert.deepStrictEqual(options.map((option) => option.textContent.trim()), ['S', 'M', 'L']);
    assert.ok(options.every((option) => !/disponible|agotada/i.test(option.textContent)));
    click(card.querySelector(`[data-share="${product.id}"]`));
    assert.strictEqual(manualStore.doc.getElementById('shareSheetOverlay').hidden, false);
    assert.deepStrictEqual(legacyAdminMock.state.unhandledRequests, []);
  });
  manualStore.dom.window.close();
  legacyAdmin.dom.window.close();

  const partialMock = createMock({ failProductCostOnce: true });
  const failedMock = createMock({ failProductCreate: true });
  const failedAdmin = await loadPage('public/admin.html', failedMock);
  await login(failedAdmin.win, failedAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('un fallo del registro principal se distingue y limpia la foto aún no referenciada', async () => {
    failedAdmin.win.openCreateModal();
    failedAdmin.doc.getElementById('pName').value = 'Producto no creado';
    failedAdmin.doc.getElementById('pCategory').value = 'tecnologia';
    failedAdmin.doc.getElementById('pPrice').value = '5.00';
    failedAdmin.doc.getElementById('pStock').value = '1';
    failedAdmin.win.eval('productLocalImages = ["data:image/webp;base64,AA=="]');

    submit(failedAdmin.doc.getElementById('productForm'));
    await tick(300);

    assert.strictEqual(failedMock.state.products.some((product) => product.name === 'Producto no creado'), false);
    assert.strictEqual(failedAdmin.doc.getElementById('productId').value, '');
    assert.ok(failedMock.state.requests.some((request) => request.route === '/storage/v1/object/product-images' && request.method === 'DELETE'));
    assert.strictEqual(failedMock.state.productImages.length, 0);
    assert.strictEqual(failedAdmin.doc.querySelector('#productForm button[type="submit"]').disabled, false);
    assert.deepStrictEqual(failedMock.state.unhandledRequests, []);
  });
  failedAdmin.dom.window.close();

  const partialAdmin = await loadPage('public/admin.html', partialMock);
  await login(partialAdmin.win, partialAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('un fallo auxiliar conserva el ID y evita borrar imágenes referenciadas', async () => {
    partialAdmin.win.openCreateModal();
    partialAdmin.doc.getElementById('pName').value = 'Producto parcial simulado';
    partialAdmin.doc.getElementById('pCategory').value = 'tecnologia';
    partialAdmin.doc.getElementById('pPrice').value = '8.00';
    partialAdmin.doc.getElementById('pStock').value = '2';
    partialAdmin.doc.getElementById('pCost').value = '4.00';
    partialAdmin.win.eval('productLocalImages = ["data:image/webp;base64,AA=="]');

    submit(partialAdmin.doc.getElementById('productForm'));
    await tick(360);

    const created = partialMock.state.products.find((product) => product.name === 'Producto parcial simulado');
    assert.ok(created, 'el producto principal debía quedar creado');
    assert.strictEqual(partialAdmin.doc.getElementById('productId').value, created.id);
    assert.strictEqual(partialAdmin.doc.getElementById('formModal').classList.contains('active'), true);
    assert.match(partialAdmin.doc.getElementById('productSaveStatus').textContent, /se creó/i);
    assert.strictEqual(partialAdmin.doc.querySelector('#productForm button[type="submit"]').disabled, false);
    assert.ok(partialMock.state.requests.some((request) => request.route.startsWith('/storage/v1/object/product-images/') && request.method === 'POST'));
    assert.ok(!partialMock.state.requests.some((request) => request.route === '/storage/v1/object/product-images' && request.method === 'DELETE'));

    submit(partialAdmin.doc.getElementById('productForm'));
    await tick(300);
    assert.strictEqual(partialMock.state.products.filter((product) => product.name === 'Producto parcial simulado').length, 1);
    assert.strictEqual(partialMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length, 1);
    assert.ok(partialMock.state.requests.some((request) => request.route === '/rest/v1/products' && request.method === 'PATCH'));
    assert.deepStrictEqual(partialMock.state.unhandledRequests, []);
  });
  partialAdmin.dom.window.close();

  const locationMock = createMock({ failProductLocationOnce: true });
  const locationAdmin = await loadPage('public/admin.html', locationMock);
  await login(locationAdmin.win, locationAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('un fallo de ubicación auxiliar conserva la ficha y el costo ya guardado', async () => {
    locationAdmin.win.openCreateModal();
    locationAdmin.doc.getElementById('pName').value = 'Producto ubicación parcial';
    locationAdmin.doc.getElementById('pCategory').value = 'tecnologia';
    locationAdmin.doc.getElementById('pPrice').value = '9.00';
    locationAdmin.doc.getElementById('pStock').value = '2';
    locationAdmin.doc.getElementById('pCost').value = '3.50';
    locationAdmin.doc.getElementById('pSupplierCity').value = 'Ciudad sintética';

    submit(locationAdmin.doc.getElementById('productForm'));
    await tick(300);

    const created = locationMock.state.products.find((product) => product.name === 'Producto ubicación parcial');
    assert.ok(created);
    assert.strictEqual(locationAdmin.doc.getElementById('productId').value, created.id);
    assert.strictEqual(locationMock.state.productCosts.find((cost) => cost.product_id === created.id).cost_cents, 350);
    assert.strictEqual(locationMock.state.productLocations.some((item) => item.product_id === created.id), false);
    assert.strictEqual(locationMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length, 1);
    assert.deepStrictEqual(locationMock.state.unhandledRequests, []);
  });
  locationAdmin.dom.window.close();

  const missingUpdateMock = createMock();
  const missingUpdateAdmin = await loadPage('public/admin.html', missingUpdateMock);
  await login(missingUpdateAdmin.win, missingUpdateAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('un PATCH que no encuentra filas no se anuncia como producto actualizado', async () => {
    const productId = '11111111-1111-4111-8111-111111111111';
    missingUpdateAdmin.win.openEditModal(productId);
    missingUpdateAdmin.doc.getElementById('pName').value = 'Auriculares editados de prueba';
    missingUpdateAdmin.win.eval('productLocalImages = ["data:image/webp;base64,AA=="]');
    missingUpdateMock.state.products = missingUpdateMock.state.products.filter((product) => product.id !== productId);

    submit(missingUpdateAdmin.doc.getElementById('productForm'));
    await tick(320);

    assert.match(missingUpdateAdmin.doc.getElementById('productSaveStatus').textContent, /No se encontró el producto/i);
    assert.ok(!missingUpdateAdmin.doc.getElementById('productSaveStatus').textContent.includes('se actualizó'));
    assert.ok(missingUpdateMock.state.requests.some((request) =>
      request.route === '/storage/v1/object/product-images' && request.method === 'DELETE'
    ));
    assert.strictEqual(missingUpdateMock.state.productImages.length, 0);
    assert.deepStrictEqual(missingUpdateMock.state.unhandledRequests, []);
  });
  missingUpdateAdmin.dom.window.close();

  const timeoutMock = createMock({ loseProductCreateResponse: true, persistAfterLostProductCreateResponse: true });
  const timeoutAdmin = await loadPage('public/admin.html', timeoutMock);
  await login(timeoutAdmin.win, timeoutAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('tras timeout se consulta el catálogo y la coincidencia no autoriza otra alta', async () => {
    timeoutAdmin.win.openCreateModal();
    timeoutAdmin.doc.getElementById('pName').value = 'Producto timeout confirmado';
    timeoutAdmin.doc.getElementById('pCategory').value = 'tecnologia';
    timeoutAdmin.doc.getElementById('pPrice').value = '11.50';
    timeoutAdmin.doc.getElementById('pStock').value = '4';
    timeoutAdmin.doc.getElementById('pDesc').value = 'Prueba de respuesta perdida.';

    submit(timeoutAdmin.doc.getElementById('productForm'));
    await tick(360);
    const created = timeoutMock.state.products.find((product) => product.name === 'Producto timeout confirmado');
    assert.ok(created, 'el mock debe haber aplicado el insert antes de perder la respuesta');
    assert.strictEqual(timeoutAdmin.doc.getElementById('productId').value, '');
    assert.match(timeoutAdmin.doc.getElementById('productSaveStatus').textContent, /posible coincidencia/i);
    assert.strictEqual(timeoutMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length, 1);

    submit(timeoutAdmin.doc.getElementById('productForm'));
    await tick(260);
    assert.strictEqual(timeoutAdmin.doc.getElementById('productId').value, '');
    assert.strictEqual(timeoutMock.state.products.filter((product) => product.name === 'Producto timeout confirmado').length, 1);
    assert.strictEqual(timeoutMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length, 1);
    assert.ok(!timeoutMock.state.requests.some((request) => request.route === '/rest/v1/products' && request.method === 'PATCH'));
    assert.deepStrictEqual(timeoutMock.state.unhandledRequests, []);
  });
  timeoutAdmin.dom.window.close();

  const unresolvedMock = createMock({ loseProductCreateResponse: true, persistAfterLostProductCreateResponse: false });
  const unresolvedAdmin = await loadPage('public/admin.html', unresolvedMock);
  await login(unresolvedAdmin.win, unresolvedAdmin.doc, 'admin@test.com', 'Admin12345');
  await check('si el timeout no puede reconciliarse, el formulario bloquea otra alta', async () => {
    unresolvedAdmin.win.openCreateModal();
    unresolvedAdmin.doc.getElementById('pName').value = 'Producto timeout incierto';
    unresolvedAdmin.doc.getElementById('pCategory').value = 'tecnologia';
    unresolvedAdmin.doc.getElementById('pPrice').value = '6.50';
    unresolvedAdmin.doc.getElementById('pStock').value = '1';

    submit(unresolvedAdmin.doc.getElementById('productForm'));
    await tick(320);
    assert.match(unresolvedAdmin.doc.getElementById('productSaveStatus').textContent, /verifica el catálogo/i);
    assert.strictEqual(unresolvedAdmin.doc.getElementById('productId').value, '');

    submit(unresolvedAdmin.doc.getElementById('productForm'));
    await tick(100);
    assert.strictEqual(unresolvedMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length, 1);
    assert.strictEqual(unresolvedMock.state.products.some((product) => product.name === 'Producto timeout incierto'), false);
    assert.deepStrictEqual(unresolvedMock.state.unhandledRequests, []);
  });
  unresolvedAdmin.dom.window.close();


  await check('muestra el login por correo, sin credenciales demo', () => {
    assert.deepStrictEqual(admin.errors, []);
    assert.ok(adminDoc.getElementById('adminEmail'));
    assert.strictEqual(adminDoc.getElementById('demoCredentials'), null);
    assert.strictEqual(adminDoc.getElementById('loginScreen').style.display, 'flex');
  });

  await check('sin botón de recuperación SMTP y con aviso de restablecimiento por el admin', async () => {
    assert.deepStrictEqual(admin.errors, []);
    assert.strictEqual(adminDoc.getElementById('forgotPasswordBtn'), null);
    assert.ok(/pestaña Usuarios/i.test(adminDoc.querySelector('.login-note').textContent));
  });

  await check('rechaza una contraseña incorrecta', async () => {
    await login(adminWin, adminDoc, 'admin@test.com', 'incorrecta');
    assert.match(adminDoc.getElementById('loginError').textContent, /incorrectos/);
    assert.strictEqual(adminDoc.getElementById('adminLayout').style.display, 'none');
  });

  await check('un usuario pendiente no puede entrar', async () => {
    await login(adminWin, adminDoc, 'pending@test.com', 'Pending12345');
    assert.match(adminDoc.getElementById('loginError').textContent, /pendiente/i);
    assert.strictEqual(adminWin.sessionStorage.getItem('rx_sb_session'), null);
  });

  await check('el administrador entra y ve el catálogo remoto', async () => {
    await login(adminWin, adminDoc, 'admin@test.com', 'Admin12345');
    assert.strictEqual(adminDoc.getElementById('adminLayout').style.display, 'block');
    assert.match(adminDoc.getElementById('adminUserBadge').textContent, /Administrador/);
    assert.strictEqual(adminDoc.querySelectorAll('#adminTableBody tr').length, 3);
    assert.strictEqual(adminDoc.getElementById('aiProductAssistant').hidden, false);
    assert.strictEqual(adminDoc.getElementById('aiProductPrivacyConsent').checked, false);
    assert.strictEqual(adminDoc.getElementById('aiAnalyzeProductBtn').disabled, true);
  });

  await check('Nuevo Producto abre el formulario y el panel muestra datos del catálogo', async () => {
    const button = adminDoc.querySelector('[data-action="create-product"]');
    assert.ok(button, 'falta el botón Nuevo Producto');
    click(button);
    assert.strictEqual(adminDoc.getElementById('formModal').classList.contains('active'), true);
    assert.strictEqual(adminDoc.getElementById('formModal').getAttribute('aria-hidden'), 'false');
    assert.ok(adminDoc.getElementById('pName'));
    assert.strictEqual(adminDoc.getElementById('adminKpiProducts').textContent, '3');
    assert.strictEqual(adminDoc.getElementById('adminKpiOrders').textContent, '1');
    click(adminDoc.querySelector('[data-action="close-form-modal"]'));
  });
  await check('el buscador filtra el catálogo y permite limpiar los filtros', async () => {
    const search = adminDoc.getElementById('adminProductSearch');
    search.value = 'Camiseta';
    search.dispatchEvent(new adminWin.Event('input', { bubbles: true }));
    assert.strictEqual(adminDoc.querySelectorAll('#adminTableBody tr').length, 1);
    assert.match(adminDoc.querySelector('#adminTableBody').textContent, /Camiseta/);
    search.value = 'no-existe';
    search.dispatchEvent(new adminWin.Event('input', { bubbles: true }));
    assert.match(adminDoc.querySelector('#adminTableBody').textContent, /No hay productos que coincidan/);
    adminDoc.getElementById('clearProductFilters').click();
    assert.strictEqual(adminDoc.querySelectorAll('#adminTableBody tr').length, 3);
  });
  await check('el asistente IA rellena solo el borrador y nunca modifica precio ni stock', async () => {
    adminWin.eval('aiCandidateImages = ["data:image/webp;base64,UklGRgAAAABXRUJQVlA4"]');
    await adminWin.analyzeProductWithAI();
    assert.strictEqual(adminMock.state.aiRequests.length, 0);
    adminDoc.getElementById('aiProductPrivacyConsent').checked = true;
    adminDoc.getElementById('aiProductPrivacyConsent').dispatchEvent(new adminWin.Event('change'));
    assert.strictEqual(adminDoc.getElementById('aiAnalyzeProductBtn').disabled, false);
    adminDoc.getElementById('aiProductPrivacyConsent').checked = false;
    adminDoc.getElementById('aiProductPrivacyConsent').dispatchEvent(new adminWin.Event('change'));
    assert.strictEqual(adminDoc.getElementById('aiAnalyzeProductBtn').disabled, true);
    adminDoc.getElementById('aiProductPrivacyConsent').checked = true;
    adminDoc.getElementById('aiProductPrivacyConsent').dispatchEvent(new adminWin.Event('change'));
    assert.strictEqual(adminDoc.getElementById('aiAnalyzeProductBtn').disabled, false);
    await adminWin.analyzeProductWithAI();
    assert.strictEqual(adminMock.state.aiRequests.length, 1);
    assert.strictEqual(adminMock.state.aiRequests[0].token, 'token-' + USERS['admin@test.com'].id);
    assert.strictEqual(adminDoc.getElementById('pName').value, 'Producto IA');
    assert.strictEqual(adminDoc.getElementById('pCategory').value, 'tecnologia');
    assert.strictEqual(adminDoc.getElementById('pBrand').value, 'Marca confirmada');
    assert.strictEqual(adminDoc.getElementById('pDesc').value, 'Descripción verificada');
    assert.strictEqual(adminDoc.getElementById('pPrice').value, '');
    assert.strictEqual(adminDoc.getElementById('pStock').value, '');
    assert.strictEqual(adminDoc.getElementById('pCost').value, '');
    assert.strictEqual(adminDoc.getElementById('pSupplier').value, '');
    assert.strictEqual(adminDoc.getElementById('aiProductEvidence').textContent.includes('Fabricante'), true);
    assert.strictEqual(adminWin.eval('productLocalImages.length'), 1);
  });

  await check('el selector IA permite cámara y galería y acumula fotos en varias tandas hasta cinco', async () => {
    adminWin.eval('aiCandidateImages = []; renderAIProductImagePreview();');
    const gallery = adminDoc.getElementById('aiProductGalleryInput');
    const camera = adminDoc.getElementById('aiProductCameraInput');
    assert.ok(adminDoc.getElementById('aiChooseGalleryBtn'));
    assert.ok(adminDoc.getElementById('aiTakePhotoBtn'));
    assert.strictEqual(gallery.multiple, true);
    assert.strictEqual(gallery.hasAttribute('capture'), false);
    assert.strictEqual(camera.multiple, false);
    assert.strictEqual(camera.getAttribute('capture'), 'environment');

    adminWin.eval('convertProductImageFile = async (file) => "data:image/webp;base64," + file.name');
    const firstBatch = { target: { files: [{ name: 'uno' }, { name: 'dos' }], value: 'selected' } };
    await adminWin.handleAIProductImageSelection(firstBatch);
    const secondBatch = { target: { files: [{ name: 'tres' }], value: 'selected' } };
    await adminWin.handleAIProductImageSelection(secondBatch);
    assert.strictEqual(adminWin.eval('aiCandidateImages.length'), 3);
    assert.strictEqual(adminDoc.querySelectorAll('#aiProductPreview .ai-product-photo').length, 3);
    assert.strictEqual(firstBatch.target.value, '');
    adminWin.removeAIProductImage(1);
    assert.strictEqual(adminWin.eval('aiCandidateImages.length'), 2);
    assert.strictEqual(adminDoc.querySelectorAll('#aiProductPreview .ai-product-photo').length, 2);

    await adminWin.handleAIProductImageSelection({ target: {
      files: [{ name: 'cuatro' }, { name: 'cinco' }, { name: 'seis' }, { name: 'siete' }], value: 'selected'
    } });
    assert.strictEqual(adminWin.eval('aiCandidateImages.length'), 5);
    assert.match(adminDoc.getElementById('aiProductStatus').textContent, /omitieron 1/i);
    await adminWin.handleAIProductImageSelection({ target: { files: [{ name: 'seis' }], value: 'selected' } });
    assert.strictEqual(adminWin.eval('aiCandidateImages.length'), 5);
  });

  await check('bloquea importaciones JSON de moda sin perder variantes ni escribir productos', async () => {
    const before = adminMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length;
    await assert.rejects(
      adminWin.importProductsToApi([{
        name: 'Camiseta', fashionType: 'ropa', inventoryPolicy: 'unique_lot',
        inventoryVariants: [{ id: 'aaaaaaaa-1111-4111-8111-111111111111', label: 'S', size: 'S', stock: 1, active: true }]
      }]),
      /inventario de moda por talla\/color/i
    );
    const after = adminMock.state.requests.filter((request) => request.route === '/rest/v1/products' && request.method === 'POST').length;
    assert.strictEqual(after, before);
  });

  await check('el modo manual mantiene opciones informativas y el editor avanzado separado', () => {
    const type = adminDoc.getElementById('pFashionType');
    const mode = adminDoc.getElementById('pFashionMode');
    assert.ok(type, 'falta el selector de tipo de moda');
    assert.strictEqual(type.disabled, false);
    type.value = 'ropa';
    type.dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    assert.strictEqual(adminDoc.getElementById('fashionSpecificFields').hidden, false);
    assert.strictEqual(mode.value, 'manual');
    assert.strictEqual(adminDoc.getElementById('manualFashionFields').hidden, false);
    assert.strictEqual(adminDoc.getElementById('advancedFashionFields').hidden, true);
    assert.strictEqual(adminDoc.getElementById('legacyVariantsField').hidden, false);
    assert.strictEqual(adminDoc.getElementById('pStock').disabled, false);
    assert.strictEqual(adminDoc.getElementById('pSupplierAvailable').disabled, true);
    mode.value = 'advanced';
    mode.dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    assert.strictEqual(adminDoc.getElementById('manualFashionFields').hidden, true);
    assert.strictEqual(adminDoc.getElementById('advancedFashionFields').hidden, false);
    assert.strictEqual(adminDoc.getElementById('legacyVariantsField').hidden, true);
    const stock = adminDoc.getElementById('pStock');
    const policy = adminDoc.getElementById('pInventoryPolicy');
    stock.value = '2';
    stock.dispatchEvent(new adminWin.Event('input', { bubbles: true }));
    assert.strictEqual(policy.value, 'unique_lot');
    assert.strictEqual(policy.disabled, true);
    stock.value = '3';
    stock.dispatchEvent(new adminWin.Event('input', { bubbles: true }));
    assert.strictEqual(policy.value, 'replenishable');
    mode.value = 'manual';
    mode.dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    type.value = '';
    type.dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    assert.strictEqual(adminDoc.getElementById('legacyVariantsField').hidden, false);
    adminDoc.getElementById('pCategory').value = 'tecnologia';
    adminDoc.getElementById('pCategory').dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    assert.strictEqual(adminDoc.getElementById('pSupplierAvailable').disabled, false);
  });

  await check('el campo para crear categorías tiene una etiqueta accesible', () => {
    const input = adminDoc.getElementById('newCategoryInput');
    assert.strictEqual(adminDoc.querySelector('label[for="newCategoryInput"]').textContent, 'Nombre de la categoría');
    assert.ok(input);
  });

  await check('las pestañas del panel se recorren con flechas, Inicio y Fin', () => {
    const productsTab = adminDoc.getElementById('tabBtnProducts');
    const dispatchKey = (key) => productsTab.ownerDocument.activeElement.dispatchEvent(
      new adminWin.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    );

    productsTab.focus();
    dispatchKey('ArrowRight');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnFashion');
    assert.strictEqual(adminDoc.getElementById('tabBtnFashion').getAttribute('aria-selected'), 'true');

    dispatchKey('ArrowRight');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnPromotions');
    assert.strictEqual(adminDoc.getElementById('tabBtnPromotions').getAttribute('aria-selected'), 'true');

    dispatchKey('ArrowRight');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnSettings');
    assert.strictEqual(adminDoc.getElementById('tabBtnSettings').getAttribute('aria-selected'), 'true');

    dispatchKey('ArrowRight');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnUsers');
    assert.strictEqual(adminDoc.getElementById('tabBtnUsers').getAttribute('aria-selected'), 'true');
    dispatchKey('ArrowRight');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnOrders');
    dispatchKey('ArrowLeft');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnUsers');
    dispatchKey('ArrowLeft');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnSettings');
    dispatchKey('ArrowLeft');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnPromotions');
    dispatchKey('ArrowLeft');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnFashion');
    dispatchKey('ArrowLeft');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnProducts');

    dispatchKey('End');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnAudit');

    dispatchKey('Home');
    assert.strictEqual(adminDoc.activeElement.id, 'tabBtnProducts');
  });

  await check('el administrador puede consultar y crear usuarios desde la pestaña Usuarios', async () => {
    adminWin.switchAdminTab('users');
    await tick(30);
    assert.strictEqual(adminDoc.getElementById('tabContentUsers').hidden, false);
    assert.strictEqual(adminDoc.querySelectorAll('#adminUsersTableBody tr').length, 3);
    assert.match(adminDoc.getElementById('adminUsersTableBody').textContent, /admin@test.com/);

    adminDoc.getElementById('adminUserName').value = 'Vendedor Nuevo';
    adminDoc.getElementById('adminUserEmail').value = 'nuevo@test.com';
    adminDoc.getElementById('adminUserPassword').value = 'ClaveSegura123';
    adminDoc.getElementById('adminUserRole').value = 'staff';
    submit(adminDoc.getElementById('adminUserCreateForm'));
    await tick(40);

    assert.strictEqual(adminMock.state.users['nuevo@test.com'].role, 'staff');
    assert.strictEqual(adminDoc.querySelectorAll('#adminUsersTableBody tr').length, 4);
    assert.match(adminDoc.getElementById('adminUsersStatus').textContent, /cuenta\(s\) registradas/);
  });

  await check('el administrador puede habilitar y deshabilitar la recogida desde Configuración de tienda', async () => {
    assert.ok(adminDoc.getElementById('tabBtnSettings'));
    adminWin.switchAdminTab('settings');
    await tick(40);
    const checkbox = adminDoc.getElementById('storeAllowPickup');
    assert.ok(checkbox);
    assert.strictEqual(checkbox.checked, false);
    checkbox.checked = true;
    submit(adminDoc.getElementById('storeSettingsForm'));
    await tick(60);
    assert.strictEqual(adminMock.state.storeSettings.allow_pickup, true);
    assert.match(adminDoc.getElementById('storeSettingsStatus').textContent, /recogida ya está disponible/i);
    checkbox.checked = false;
    submit(adminDoc.getElementById('storeSettingsForm'));
    await tick(60);
    assert.strictEqual(adminMock.state.storeSettings.allow_pickup, false);
    assert.match(adminDoc.getElementById('storeSettingsStatus').textContent, /solo podrán elegir mensajería/i);
  });

  await check('el espacio de trabajo Moda reutiliza el catálogo y permite revisar sus artículos', () => {
    assert.ok(adminDoc.getElementById('tabBtnFashion'));
    adminWin.switchAdminTab('fashion');
    assert.strictEqual(adminDoc.getElementById('fashionAdminKpiTotal').textContent, '1');
    assert.match(adminDoc.getElementById('fashionAdminTableBody').textContent, /Camiseta Oversize Algodón Premium/);
    adminWin.switchAdminTab('products');
  });

  await check('el administrador lee la ubicación del proveedor desde la tabla protegida', () => {
    const product = adminWin.eval('productsCache.find((item) => item.id === "11111111-1111-4111-8111-111111111111")');
    const request = adminMock.state.requests.find((item) =>
      item.route === '/rest/v1/products'
      && item.method === 'GET'
      && item.query.get('select').includes('product_locations')
    );
    assert.ok(request);
    assert.strictEqual(product.supplierCity, 'La Habana');
    assert.strictEqual(product.supplierMunicipality, 'Playa');
    assert.strictEqual(product.supplierAddress, 'Calle privada 10');
  });

  await check('crea una categoría compartida y la selecciona en el formulario', async () => {
    adminWin.openCreateModal();
    click(adminDoc.getElementById('addCategoryBtn'));
    adminDoc.getElementById('newCategoryInput').value = 'Accesorios';
    click(adminDoc.getElementById('saveCategoryBtn'));
    await tick(220);

    assert.ok(adminMock.state.categories.some((category) => category.key === 'accesorios'));
    assert.strictEqual(adminDoc.getElementById('pCategory').value, 'accesorios');
  });

  await check('sube las imágenes autenticadas a Supabase Storage', async () => {
    const uploaded = await adminWin.uploadProductImage('data:image/webp;base64,AA==');
    assert.match(uploaded.url, /\/storage\/v1\/object\/public\/product-images\/products\//);
    assert.strictEqual(adminMock.state.productImages.length, 1);
    assert.strictEqual(adminMock.state.productImages[0].contentType, 'image/webp');
  });

  await check('crea un producto con precio en centavos y descripción extendida', async () => {
    adminWin.openCreateModal();
    const longDescription = 'x'.repeat(3000);
    assert.strictEqual(adminDoc.getElementById('pDesc').maxLength, 3000);
    adminDoc.getElementById('pName').value = 'Producto de Prueba';
    adminDoc.getElementById('pCategory').value = 'accesorios';
    adminDoc.getElementById('pPrice').value = '12.50';
    adminDoc.getElementById('pStock').value = '';
    adminDoc.getElementById('pSupplierAvailable').checked = true;
    adminDoc.getElementById('pSupplierAvailable').dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    adminDoc.getElementById('pSupplierCity').value = 'La Habana';
    adminDoc.getElementById('pSupplierMunicipality').value = 'Playa';
    adminDoc.getElementById('pSupplierAddress').value = 'Calle 10 #123';
    adminDoc.getElementById('pImages').value = 'https://example.com/foto.jpg, javascript:alert(1)';
    adminDoc.getElementById('pVariants').value = 'Único';
    adminDoc.getElementById('pDesc').value = longDescription;
    adminWin.eval('productLocalImages = ["data:image/webp;base64,AA=="]');

    submit(adminDoc.getElementById('productForm'));
    await tick(300);

    const created = adminMock.state.products.find((product) => product.name === 'Producto de Prueba');
    assert.ok(created, 'no se creó el producto');
    assert.strictEqual(created.price_cents, 1250);
    assert.strictEqual(created.stock, 0);
    assert.strictEqual(created.supplier_available, true);
    assert.strictEqual(created.category, 'accesorios');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(created, 'supplier_city'), false);
    const createdLocation = adminMock.state.productLocations.find((item) => item.product_id === created.id);
    assert.strictEqual(createdLocation.supplier_city, 'La Habana');
    assert.strictEqual(createdLocation.supplier_municipality, 'Playa');
    assert.strictEqual(createdLocation.supplier_address, 'Calle 10 #123');
    assert.strictEqual(created.description, longDescription);
    assert.strictEqual(created.images.length, 2);
    assert.ok(created.images.some((url) => url.includes('/storage/v1/object/public/product-images/products/')));
    assert.ok(created.images.includes('https://example.com/foto.jpg'));
    assert.strictEqual(adminMock.state.productImages.length, 2);
    assert.strictEqual(adminDoc.querySelectorAll('#adminTableBody tr').length, 4);
  });

  await check('bloquea dos envíos simultáneos y restaura el botón al terminar', async () => {
    adminWin.openCreateModal();
    adminDoc.getElementById('pName').value = 'Producto doble envío simulado';
    adminDoc.getElementById('pCategory').value = 'accesorios';
    adminDoc.getElementById('pPrice').value = '7.25';
    adminDoc.getElementById('pStock').value = '3';
    adminDoc.getElementById('pDesc').value = 'Fixture de doble envío.';
    const form = adminDoc.getElementById('productForm');
    const button = form.querySelector('button[type="submit"]');
    const postsBefore = adminMock.state.requests.filter((request) =>
      request.route === '/rest/v1/products' && request.method === 'POST'
    ).length;

    submit(form);
    submit(form);
    assert.strictEqual(button.disabled, true);
    assert.match(button.textContent, /Guardando producto/);
    await tick(320);

    const postsAfter = adminMock.state.requests.filter((request) =>
      request.route === '/rest/v1/products' && request.method === 'POST'
    ).length;
    assert.strictEqual(postsAfter - postsBefore, 1);
    assert.strictEqual(adminMock.state.products.filter((product) => product.name === 'Producto doble envío simulado').length, 1);
    assert.strictEqual(button.disabled, false);
    assert.deepStrictEqual(adminMock.state.unhandledRequests, []);
  });

  await check('el modo manual omite las columnas y tabla avanzada aunque el esquema esté disponible', async () => {
    adminWin.openCreateModal();
    adminDoc.getElementById('pName').value = 'Calzado manual esquema extendido';
    adminDoc.getElementById('pCategory').value = 'moda';
    adminDoc.getElementById('pCategory').dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    adminDoc.getElementById('pFashionMode').value = 'manual';
    adminDoc.getElementById('pFashionType').value = 'calzado';
    adminDoc.getElementById('pBrand').value = 'Marca simulada';
    adminDoc.getElementById('pCondition').value = 'Nuevo';
    adminDoc.getElementById('pPrice').value = '22.00';
    adminDoc.getElementById('pStock').value = '2';
    adminDoc.getElementById('pVariants').value = '38, 39';
    adminDoc.getElementById('pDesc').value = 'Calzado manual de prueba.';

    submit(adminDoc.getElementById('productForm'));
    await tick(320);

    const created = adminMock.state.products.find((product) => product.name === 'Calzado manual esquema extendido');
    assert.ok(created);
    assert.strictEqual(created.stock, 2);
    assert.deepStrictEqual(created.variants, ['38', '39']);
    assert.ok(created.description.includes('rx-manual-fashion:v1:'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'fashion_type'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'brand'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'condition'));
    assert.ok(!Object.prototype.hasOwnProperty.call(created, 'inventory_policy'));
    assert.ok(!adminMock.state.requests.some((request) => request.route === '/rest/v1/product_variants'));
  });

  await check('los pedidos se leen de Supabase y se cambia el estado', async () => {
    adminWin.switchAdminTab('orders');
    assert.strictEqual(adminDoc.getElementById('ordersTotalAmount').textContent, '$56 USD · $0 CUP');

    const select = adminDoc.querySelector('[data-order-status]');
    assert.ok(select, 'no hay selector de estado');
    select.value = 'contactado';
    select.dispatchEvent(new adminWin.Event('change', { bubbles: true }));
    await tick(260);

    assert.strictEqual(adminMock.state.orders[0].status, 'contactado');
    assert.strictEqual(adminMock.state.lastOrderPatch.body.status, 'contactado');
  });

  await check('elimina un pedido y deja el historial vacío', async () => {
    await adminWin.deleteOrder(adminMock.state.orders[0].id);
    await tick(260);

    assert.strictEqual(adminMock.state.orders.length, 0);
    assert.match(adminDoc.getElementById('ordersListContainer').textContent, /Aún no se han generado pedidos/);
  });

  await check('cambia la contraseña desde Mi cuenta', async () => {
    adminWin.openAccountModal();
    adminDoc.getElementById('newPassword').value = 'NuevaClave123';
    adminDoc.getElementById('confirmPassword').value = 'NuevaClave123';
    submit(adminDoc.getElementById('accountForm'));
    await tick(220);

    assert.strictEqual(adminMock.state.passwordUpdates[0], 'NuevaClave123');
  });

  await check('limpia la auditoría y registra el evento', async () => {
    adminWin.switchAdminTab('audit');
    await adminWin.clearAuditLogs();
    await tick(260);

    assert.strictEqual(adminMock.state.audit.length, 1);
    assert.match(adminMock.state.audit[0].action, /Vació el historial/);
  });

  admin.dom.window.close();

  /* ---------------------------------------------------------------- */
  console.log('\nPanel — rol de ventas');
  /* ---------------------------------------------------------------- */

  const staffMock = createMock();
  const staff = await loadPage('public/admin.html', staffMock);
  const staffWin = staff.win;
  const staffDoc = staff.doc;

  await login(staffWin, staffDoc, 'ventas@test.com', 'Ventas12345');

  await check('el rol ventas no ve controles de administrador', () => {
    assert.strictEqual(staffDoc.getElementById('adminLayout').style.display, 'block');
    assert.strictEqual(staffDoc.querySelector('[data-action="create-product"]').hidden, true);
    assert.strictEqual(staffDoc.querySelectorAll('[data-action="delete-product"]').length, 0);
    assert.strictEqual(staffDoc.querySelector('[data-action="import-json"]').hidden, true);
    assert.strictEqual(staffDoc.querySelector('[data-action="clear-audit"]').hidden, true);
    assert.strictEqual(staffDoc.getElementById('tabBtnUsers').hidden, true);
    assert.strictEqual(staffDoc.getElementById('tabContentUsers').hidden, true);
    assert.strictEqual(staffDoc.getElementById('aiProductAssistant').hidden, true);
  });

  await check('las pestañas con flechas omiten reportes ocultos para ventas', () => {
    const productsTab = staffDoc.getElementById('tabBtnProducts');
    productsTab.focus();
    productsTab.dispatchEvent(new staffWin.KeyboardEvent('keydown', {
      key: 'End',
      bubbles: true,
      cancelable: true
    }));

    assert.strictEqual(staffDoc.activeElement.id, 'tabBtnAudit');
    assert.strictEqual(staffDoc.getElementById('tabBtnAudit').getAttribute('aria-selected'), 'true');
  });

  await check('el rol ventas no puede abrir el formulario de creación', () => {
    staffWin.openCreateModal();
    assert.strictEqual(staffDoc.getElementById('formModal').classList.contains('active'), false);
    assert.match(staffDoc.getElementById('toastMsg').textContent, /rol/i);
  });

  await check('el rol ventas no puede borrar aunque llame a la función', async () => {
    const productId = staffMock.state.products[0].id;
    await staffWin.deleteProduct(productId);
    await tick(100);

    assert.ok(staffMock.state.products.some((product) => product.id === productId));
    assert.match(staffDoc.getElementById('toastMsg').textContent, /rol/i);
  });

  staff.dom.window.close();

  /* ---------------------------------------------------------------- */
  console.log('\nRestablecer contraseña');
  /* ---------------------------------------------------------------- */

  const resetMock = createMock();
  const reset = await loadPage('public/reset-password.html', resetMock, {
    url: 'http://localhost/reset-password#access_token=token-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&refresh_token=refresh&type=recovery'
  });
  const resetDoc = reset.doc;

  await check('valida el enlace y muestra el formulario', () => {
    assert.strictEqual(resetDoc.getElementById('resetForm').hidden, false);
    assert.match(resetDoc.getElementById('resetEmail').textContent, /admin@test\.com/);
  });

  await check('actualiza la contraseña con el token del enlace', async () => {
    resetDoc.getElementById('resetPassword').value = 'OtraClave123';
    resetDoc.getElementById('resetConfirm').value = 'OtraClave123';
    submit(resetDoc.getElementById('resetForm'));
    await tick(220);

    assert.strictEqual(resetMock.state.passwordUpdates[0], 'OtraClave123');
    assert.strictEqual(resetDoc.getElementById('resetSuccess').hidden, false);
  });

  reset.dom.window.close();

  await check('la migración restringe ubicaciones, pedidos de vendedor y auditoría por rol', () => {
    const migration = fs.readFileSync(
      path.join(root, 'supabase/migrations/20261029120000_security_hardening.sql'),
      'utf8'
    );
    assert.match(migration, /alter table public\.product_locations enable row level security/i);
    assert.match(migration, /revoke all on table public\.product_locations from public, anon/i);
    assert.ok(
      migration.indexOf('insert into public.product_locations') < migration.indexOf('drop column if exists supplier_city'),
      'supplier locations must be copied before the public columns are removed'
    );
    assert.match(migration, /information_schema\.columns[\s\S]*?column_name in \('supplier_city', 'supplier_municipality', 'supplier_address'\)/i);
    assert.match(migration, /create policy "product_locations_admin_all"[\s\S]*?using \(public\.is_admin\(\)\)[\s\S]*?with check \(public\.is_admin\(\)\)/i);
    assert.match(migration, /create policy "orders_staff_read_own"[\s\S]*?public\.is_staff\(\) and seller_id = auth\.uid\(\)/i);
    assert.match(migration, /create policy "order_items_read"[\s\S]*?public\.is_staff\(\)[\s\S]*?o\.seller_id = auth\.uid\(\)/i);
    assert.match(migration, /create policy "audit_staff_insert"[\s\S]*?with check \(public\.is_staff\(\)\)/i);
  });

  await check('la migración de disponibilidad conserva referidos y el inventario físico', () => {
    const migration = fs.readFileSync(
      path.join(root, 'supabase/migrations/20261031120000_supplier_availability.sql'),
      'utf8'
    );
    const orderFunctions = migration.split(/create or replace function public\.create_order/i).slice(1);

    assert.match(migration, /add column if not exists supplier_available boolean not null default false/i);
    assert.strictEqual(orderFunctions.length, 2, 'deben actualizarse ambas firmas de create_order');

    orderFunctions.forEach((orderFunction) => {
      assert.match(orderFunction, /v_product\.stock = 0 and not v_product\.supplier_available/i);
      assert.match(orderFunction, /if v_product\.stock > 0 then\s+update public\.products[\s\S]*?set stock = stock - v_qty/i);
      assert.match(orderFunction, /v_supplier_order_quantity > 100/i);
    });

    assert.match(orderFunctions[0], /p_seller_code[\s\S]*?seller_id, seller_code/i);
    assert.match(orderFunctions[0], /role in \('admin', 'staff'\)/i);
  });

  /* ---------------------------------------------------------------- */
  console.log(`\n${passed} comprobaciones OK, ${failures.length} fallos\n`);
  if (failures.length > 0) process.exitCode = 1;
})().catch((error) => {
  console.error('\nError no controlado en la prueba:', error);
  process.exitCode = 1;
});
