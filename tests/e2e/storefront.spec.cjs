const { test, expect } = require('@playwright/test');

const SUPABASE_ORIGIN = 'https://zpttucawhdmhgqeuzaup.supabase.co';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';

const products = [
  {
    id: PRODUCT_ID,
    name: 'Auriculares de prueba',
    category: 'tecnologia',
    price_cents: 2800,
    stock: 4,
    supplier_available: false,
    badge: 'Prueba',
    description: 'Producto sintético para pruebas de navegador.',
    images: ['/img/placeholder-400.webp'],
    variants: ['Negro', 'Blanco'],
    active: true,
    created_at: '2026-01-01T10:00:00Z'
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Camiseta de prueba',
    category: 'moda',
    price_cents: 2000,
    stock: 2,
    supplier_available: false,
    badge: null,
    description: 'Segundo producto sintético.',
    images: ['/img/placeholder-400.webp'],
    variants: ['M'],
    active: true,
    created_at: '2026-01-02T10:00:00Z'
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Reebok Club C 85 de prueba',
    category: 'zapatos-de-mujer',
    price_cents: 4500,
    stock: 1,
    supplier_available: false,
    badge: null,
    description: 'Calzado de prueba con categoría de zapatos de mujer.',
    images: ['/img/placeholder-400.webp'],
    variants: [],
    active: true,
    created_at: '2026-01-03T10:00:00Z'
  }
];

const categories = [
  { key: 'tecnologia', label: 'Tecnología', emoji: '⚡', active: true },
  { key: 'moda', label: 'Moda', emoji: '👕', active: true },
  { key: 'zapatos-de-mujer', label: 'Zapatos de Mujer', emoji: '👟', active: true }
];

async function installSafeNetworkMocks(page) {
  const sideEffects = [];
  let reservationExpiresAt = null;

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.origin === SUPABASE_ORIGIN) {
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/reserve_cart') {
        const payload = request.postDataJSON();
        if (!reservationExpiresAt) reservationExpiresAt = new Date(Date.now() + 20 * 60 * 1000).toISOString();
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reservation_token: payload.p_reservation_token, expires_at: reservationExpiresAt }) });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/release_cart_reservation') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: 'true' });
        return;
      }
      if (request.method() === 'GET' && url.pathname === '/rest/v1/products') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(products)
        });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/store_settings') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: 1, allow_pickup: false, updated_at: '2026-12-14T00:00:00Z' }])
        });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/categories') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(categories)
        });
        return;
      }

      if (!['GET', 'HEAD'].includes(request.method())) {
        sideEffects.push({ method: request.method(), path: url.pathname });
      }

      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Blocked by safe Playwright test fixture' })
      });
      return;
    }

    if (url.origin === 'http://127.0.0.1:8080' || url.origin === 'http://localhost:8080') {
      await route.continue();
      return;
    }

    await route.abort();
  });

  return sideEffects;
}

test.beforeEach(async ({ page }) => {
  page.sideEffects = await installSafeNetworkMocks(page);
});

test('reserva el carrito durante un máximo de 20 minutos y muestra el contador', async ({ page }) => {
  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await expect(page.locator('#cartReservationCountdown')).toContainText('Reserva activa');
  const reservation = await page.evaluate(() => JSON.parse(sessionStorage.getItem('ramirox-market-cart-reservation-v1') || 'null'));
  expect(reservation).not.toBeNull();
  expect(reservation.token).toMatch(/^[0-9a-f-]{36}$/i);
  expect(reservation.expiresAt).toBeGreaterThan(Date.now());
  expect(reservation.expiresAt).toBeLessThanOrEqual(Date.now() + 20 * 60 * 1000 + 5000);
  expect(page.sideEffects).toEqual([]);
});

test('checkout sigue funcionando durante el despliegue previo a la migración de reservas', async ({ page }) => {
  let legacyOrderPayload = null;
  await page.route(SUPABASE_ORIGIN + '/rest/v1/rpc/reserve_cart', async (route) => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({
      code: 'PGRST202',
      message: 'Could not find the function public.reserve_cart(p_items, p_reservation_token) in the schema cache'
    }) });
  });
  await page.route(SUPABASE_ORIGIN + '/rest/v1/rpc/create_order', async (route) => {
    legacyOrderPayload = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      order_id: 'abababab-abab-4bab-8bab-abababababab',
      order_code: 'E2E-LEGACY-CHECKOUT', total_cents: 2800, count: 1, currency: 'USD'
    }) });
  });
  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) { window.__testWhatsAppUrl = this.href; return; }
    };
  });
  await page.goto('/?categoria=all');
  await page.locator('.product-card[data-id="' + PRODUCT_ID + '"] .btn-add-quick').click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await page.locator('#deliveryMethod').selectOption('domicilio');
  await page.locator('#clientMunicipality').fill('Playa');
  await page.locator('#clientAddress').fill('Calle 23, número 12');
  await page.locator('#clientReference').fill('Frente al parque');
  await page.locator('#clientTimeRange').selectOption('Tarde (15:00 — 19:00)');
  await page.locator('#checkoutBtn').click();
  await expect.poll(() => legacyOrderPayload).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__testWhatsAppUrl)).not.toBeNull();
  expect(legacyOrderPayload.p_client_name).toBe('Cliente E2E');
  expect(legacyOrderPayload.p_items).toHaveLength(1);
  expect(legacyOrderPayload).not.toHaveProperty('p_reservation_token');
  expect(page.sideEffects).toEqual([]);
});

test('muestra catálogo, categorías y metadatos accesibles', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/RamiroX Market/i);
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('.product-card')).toContainText(['Camiseta de prueba', 'Reebok Club C 85 de prueba']);
  await expect(page.locator('#catalogHeading')).toHaveText('Moda disponible');
  await expect(page.locator('#fashionSpotlight')).toBeVisible();
  await expect(page.locator('#fashionFilters')).toBeVisible();
  await expect(page.locator('#categoriesPills [data-cat]').first()).toHaveAttribute('data-cat', 'moda');
  await expect(page.locator('#categoriesPills [data-cat="zapatos-de-mujer"]')).toHaveCount(0);
  await expect(page.locator('#categoriesPills [data-cat]').last()).toHaveAttribute('data-cat', 'all');
  await expect(page.locator('#categoriesPills')).toHaveAttribute('role', 'group');
  await expect(page.getByRole('searchbox', { name: /buscar productos/i })).toBeVisible();
  await expect(page.locator('.skip-link')).toHaveAttribute('href', '#mainContent');
});

test('reservados y vendidos se muestran sin permitir compra',async({page})=>{
 await page.route(`${SUPABASE_ORIGIN}/rest/v1/products*`,async route=>{const rows=products.map(p=>{const sales_status=p.id==='22222222-2222-4222-8222-222222222222'?'reservado':(p.id==='33333333-3333-4333-8333-333333333333'?'vendido':'disponible');return {...p,sales_status,...(sales_status!=='disponible'?{inventory_policy:'unique_lot',stock:0,active:false}:{})};});await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(rows)});});
 await page.goto('/?categoria=moda');const reserved=page.locator('.product-card[data-id="22222222-2222-4222-8222-222222222222"]');const sold=page.locator('.product-card[data-id="33333333-3333-4333-8333-333333333333"]');
 await expect(reserved).toHaveCount(1);await expect(page.locator('#reservedProductsSection')).toContainText('Productos reservados');await expect(reserved.locator('.stock-indicator')).toContainText('Reservado');await expect(reserved.locator('.btn-add-quick')).toBeDisabled();await expect(sold).toHaveCount(1);await expect(page.locator('#soldProductsSection')).toContainText('Productos vendidos');await expect(sold.locator('.stock-indicator')).toContainText('Vendido');await expect(sold.locator('.btn-add-quick')).toBeDisabled();
  const sectionOrder = await page.locator('.sold-products-section').evaluateAll((sections) => sections.map((section) => section.id));
  expect(sectionOrder).toEqual(['reservedProductsSection', 'soldProductsSection']);
  expect(page.sideEffects).toEqual([]);
});
test('filtra productos por texto y categoría', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(2);

  await page.getByRole('searchbox', { name: /buscar productos/i }).fill('Camiseta');
  await expect(page.locator('.product-card')).toHaveCount(1);
  await expect(page.locator('.product-card')).toContainText('Camiseta de prueba');

  await page.getByRole('searchbox', { name: /buscar productos/i }).fill('');
  await page.locator('#categoriesPills [data-cat="tecnologia"]').click();
  await expect(page.locator('.product-card')).toHaveCount(1);
  await expect(page.locator('.product-card')).toContainText('Auriculares de prueba');
});

test('abre directamente la categoría Moda y mantiene el filtro en el enlace', async ({ page }) => {
  await page.goto('/?categoria=moda');
  await expect(page.locator('#categoriesPills [data-cat="moda"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('.product-card')).toContainText(['Camiseta de prueba', 'Reebok Club C 85 de prueba']);

  await page.locator('#categoriesPills [data-cat="tecnologia"]').click();
  await expect(page).toHaveURL(/categoria=tecnologia/);
  await expect(page.locator('.product-card')).toContainText('Auriculares de prueba');
  expect(page.sideEffects).toEqual([]);
});

test('añade un artículo, actualiza el total y abre el carrito', async ({ page }) => {
  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();

  await expect(page.locator('.cart-count').first()).toHaveText('1');
  await page.getByRole('button', { name: 'Abrir carrito' }).click();
  await expect(page.locator('#cartDrawerOverlay')).toHaveClass(/open/);
  await expect(page.locator('#cartItemsList')).toContainText('Auriculares de prueba');
  await expect(page.locator('#cartSubtotal')).toHaveText('$28 USD');
  await expect(page.locator('#cartReservationCountdown')).toContainText('Reserva activa');

  await page.getByRole('button', { name: /añadir una unidad de Auriculares de prueba/i }).click();
  await expect(page.locator('.cart-count').first()).toHaveText('2');
  await expect(page.locator('#cartSubtotal')).toHaveText('$56 USD');
});

test('checkout vacío muestra validaciones y nunca crea un pedido', async ({ page }) => {
  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.getByRole('button', { name: 'Abrir carrito' }).click();

  await page.locator('#checkoutForm').evaluate((form) => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

  await expect(page.locator('#clientName')).toHaveClass(/invalid/);
  expect(page.sideEffects).toEqual([]);
});


test('checkout de mensajería usa el subtotal del servidor y no envía precios del navegador', async ({ page }) => {
  let orderPayload = null;
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/create_order_reserved`, async (route) => {
    orderPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        order_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        order_code: 'E2E-DELIVERY-001',
        total_cents: 39500,
        count: 1
      })
    });
  });
  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) {
        window.__testWhatsAppUrl = this.href;
        return;
      }
      return nativeClick.call(this);
    };
  });

  await page.goto('/?categoria=all');
  expect(await page.evaluate(() => typeof STORE_CONFIG.deliveryPrice)).toBe('undefined');
  await expect(page.locator('.checkout-payment-note')).toContainText('su coste se acuerda directamente contigo');
  await expect(page.locator('#clientPaymentNote')).toHaveAttribute('placeholder', 'Billete con el que piensas pagar (opcional)');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await page.locator('#deliveryMethod').selectOption('domicilio');
  await page.locator('#clientMunicipality').fill('Playa');
  await page.locator('#clientAddress').fill('Calle 23, número 12');
  await page.locator('#clientReference').fill('Frente al parque');
  await page.locator('#clientTimeRange').selectOption('Tarde (15:00 — 19:00)');
  await page.locator('#clientPaymentNote').fill('500');

  await page.locator('#checkoutBtn').click();
  await expect.poll(() => orderPayload).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__testWhatsAppUrl)).not.toBeNull();

  expect(orderPayload.p_client_name).toBe('Cliente E2E');
  expect(orderPayload.p_delivery_method).toBe('domicilio');
  expect(orderPayload.p_reservation_token).toMatch(/^[0-9a-f-]{36}$/i);
  expect(orderPayload.p_items).toHaveLength(1);
  expect(orderPayload.p_items[0]).toMatchObject({ product_id: PRODUCT_ID, quantity: 1 });
  expect(orderPayload.p_items[0]).not.toHaveProperty('price_cents');
  expect(orderPayload.p_items[0]).not.toHaveProperty('stock');
  expect(orderPayload).not.toHaveProperty('p_total_cents');
  // Messenger is negotiated separately; the RPC receives product items, never a delivery charge.
  expect(orderPayload).not.toHaveProperty('p_delivery_fee_cents');
  expect(orderPayload).not.toHaveProperty('p_delivery_cost_cents');
  expect(orderPayload).not.toHaveProperty('p_shipping_fee_cents');

  const whatsappUrl = await page.evaluate(() => window.__testWhatsAppUrl);
  const voucher = new URL(whatsappUrl).searchParams.get('text');
  expect(voucher).toContain('Nº de vale: E2E-DELIVERY-001');
  expect(voucher).toContain('Subtotal de productos (confirmado por el servidor): $395 USD');
  expect(voucher).toContain('Mensajería: pendiente de acuerdo directo con el comprador; no está incluida en el subtotal de productos.');
  expect(voucher).not.toContain('Mensajería (estimación local');
  expect(voucher).toContain('El coste de mensajería y el importe final se confirmarán directamente con el comprador antes de la entrega.');
  expect(voucher).toContain('Billete previsto por el cliente: $500 USD');
  expect(voucher).not.toContain('Total estimado (subtotal confirmado + mensajería estimada)');
  expect(voucher).not.toContain('Vuelto estimado:');
  expect(voucher).not.toContain('Precio del producto:');
  await expect(page.locator('#cartSubtotal')).toHaveText('$0 USD');
  expect(page.sideEffects).toEqual([]);
});


test('mensajería queda pendiente de acuerdo y no bloquea por un importe no confirmado', async ({ page }) => {
  let orderPayload = null;
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/create_order_reserved`, async (route) => {
    orderPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        order_id: '22222222-2222-4222-8222-222222222222',
        order_code: 'E2E-DELIVERY-ESTIMATE-001',
        total_cents: 39500,
        count: 1
      })
    });
  });
  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) {
        window.__testWhatsAppUrl = this.href;
        return;
      }
      return nativeClick.call(this);
    };
  });

  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await page.locator('#deliveryMethod').selectOption('domicilio');
  await page.locator('#clientMunicipality').fill('Playa');
  await page.locator('#clientAddress').fill('Calle 23, número 12');
  await page.locator('#clientReference').fill('Frente al parque');
  await page.locator('#clientTimeRange').selectOption('Tarde (15:00 — 19:00)');
  await page.locator('#clientPaymentNote').fill('396');

  await page.locator('#checkoutBtn').click();
  await expect.poll(() => orderPayload).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__testWhatsAppUrl)).not.toBeNull();

  const whatsappUrl = await page.evaluate(() => window.__testWhatsAppUrl);
  const voucher = new URL(whatsappUrl).searchParams.get('text');
  expect(voucher).toContain('Mensajería: pendiente de acuerdo directo con el comprador; no está incluida en el subtotal de productos.');
  expect(voucher).toContain('El coste de mensajería y el importe final se confirmarán directamente con el comprador antes de la entrega.');
  expect(voucher).toContain('Billete previsto por el cliente: $396 USD');
  expect(voucher).not.toContain('Total estimado (subtotal confirmado + mensajería estimada)');
  expect(voucher).not.toContain('Vuelto estimado:');
  expect(voucher).not.toContain('no cubre el total estimado');
  expect(voucher).not.toContain('Total a pagar:');
  expect(orderPayload).not.toHaveProperty('p_delivery_fee_cents');
  expect(orderPayload).not.toHaveProperty('p_delivery_cost_cents');
  expect(orderPayload).not.toHaveProperty('p_shipping_fee_cents');
  expect(page.sideEffects).toEqual([]);
});

test('la recogida permanece oculta y no puede seleccionarse cuando está desactivada', async ({ page }) => {
  await page.goto('/');
  const option = page.locator('#deliveryMethod option[value="recogida"]');
  await expect(option).toBeDisabled();
  await expect(option).toHaveAttribute('hidden', '');
  await expect(page.locator('#deliveryMethod')).toHaveValue('domicilio');
  await page.locator('#deliveryMethod').evaluate((select) => {
    select.value = 'recogida';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('#deliveryMethod')).toHaveValue('domicilio');
  expect(page.sideEffects).toEqual([]);
});

test('checkout de recogida usa el subtotal del servidor y omite mensajería cuando el administrador lo habilita', async ({ page }) => {
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/store_settings**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 1, allow_pickup: true, updated_at: '2026-12-14T00:00:00Z' }])
    });
  });
  let orderPayload = null;
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/create_order_reserved`, async (route) => {
    orderPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        order_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        order_code: 'E2E-PICKUP-001',
        total_cents: 2700,
        count: 1
      })
    });
  });
  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) {
        window.__testWhatsAppUrl = this.href;
        return;
      }
      return nativeClick.call(this);
    };
  });

  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await expect(page.locator('#deliveryMethod option[value="recogida"]')).toBeEnabled();
  await page.locator('#deliveryMethod').selectOption('recogida');
  await page.locator('#clientTimeRange').selectOption('Mañana (9:00 — 12:00)');

  await page.locator('#checkoutBtn').click();
  await expect.poll(() => orderPayload).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__testWhatsAppUrl)).not.toBeNull();

  expect(orderPayload.p_delivery_method).toBe('recogida');
  expect(orderPayload.p_client_address).toBeNull();
  const whatsappUrl = await page.evaluate(() => window.__testWhatsAppUrl);
  const voucher = new URL(whatsappUrl).searchParams.get('text');
  expect(voucher).toContain('Nº de vale: E2E-PICKUP-001');
  expect(voucher).toContain('Subtotal de productos (confirmado por el servidor): $27 USD');
  expect(voucher).toContain('Total de recogida (confirmado por el servidor): $27 USD');
  expect(voucher).not.toContain('Precio de mensajería');
  expect(voucher).not.toContain('Precio del producto:');
  expect(voucher).not.toContain('Dirección:');
  expect(page.sideEffects).toEqual([]);
});

test('no abre WhatsApp ni vacía el carrito si la RPC devuelve un total inválido', async ({ page }) => {
  let orderPayload = null;
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/create_order_reserved`, async (route) => {
    orderPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        order_id: '11111111-1111-4111-8111-111111111111',
        order_code: 'E2E-INVALID-001',
        count: 1
      })
    });
  });
  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) {
        window.__testWhatsAppUrl = this.href;
        return;
      }
      return nativeClick.call(this);
    };
  });

  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await page.locator('#clientMunicipality').fill('Playa');
  await page.locator('#clientAddress').fill('Calle 23, número 12');
  await page.locator('#clientReference').fill('Frente al parque');
  await page.locator('#clientTimeRange').selectOption('Tarde (15:00 — 19:00)');
  await page.locator('#clientPaymentNote').fill('500');

  await page.locator('#checkoutBtn').click();
  await expect.poll(() => orderPayload).not.toBeNull();
  await expect(page.locator('#checkoutBtn')).toContainText('Completar Pedido en WhatsApp');
  await expect(page.locator('#cartSubtotal')).toHaveText('$28 USD');
  expect(await page.evaluate(() => window.__testWhatsAppUrl)).toBeNull();
  expect(page.sideEffects).toEqual([]);
});


test('no envía a WhatsApp ni vacía el carrito si se pierde la conexión al registrar', async ({ page }) => {
  let orderAttempted = false;
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/create_order_reserved`, async (route) => {
    orderAttempted = true;
    await route.abort('failed');
  });

  let confirmShown = false;
  page.on('dialog', async (dialog) => {
    confirmShown = true;
    await dialog.accept();
  });

  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) {
        window.__testWhatsAppUrl = this.href;
        return;
      }
      return nativeClick.call(this);
    };
  });

  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await page.locator('#deliveryMethod').selectOption('domicilio');
  await page.locator('#clientMunicipality').fill('Playa');
  await page.locator('#clientAddress').fill('Calle 23, número 12');
  await page.locator('#clientReference').fill('Frente al parque');
  await page.locator('#clientTimeRange').selectOption('Tarde (15:00 — 19:00)');
  await page.locator('#clientPaymentNote').fill('500');

  await page.locator('#checkoutBtn').click();
  await expect.poll(() => orderAttempted).toBe(true);
  await expect(page.locator('#checkoutBtn')).toContainText('Pedido pendiente de verificación');
  await expect(page.locator('#checkoutBtn')).toBeDisabled();
  await expect(page.locator('#cartSubtotal')).toHaveText('$28 USD');

  expect(confirmShown).toBe(false);
  expect(await page.evaluate(() => window.__testWhatsAppUrl)).toBeNull();
  expect(page.sideEffects).toEqual([]);
});

test('sincroniza el bloqueo de checkout pendiente entre pestañas', async ({ page, context }) => {
  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();

  const otherPage = await context.newPage();
  otherPage.sideEffects = await installSafeNetworkMocks(otherPage);
  await otherPage.goto('/?categoria=all');
  await otherPage.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await expect(otherPage.locator('#checkoutBtn')).toBeEnabled();

  await page.evaluate(() => {
    localStorage.setItem('rx_store_checkout_pending_verification_v1', JSON.stringify({ createdAt: Date.now() }));
  });
  await expect(otherPage.locator('#checkoutPendingNotice')).toBeVisible();
  await expect(otherPage.locator('#checkoutBtn')).toBeDisabled();

  await page.evaluate(() => localStorage.removeItem('rx_store_checkout_pending_verification_v1'));
  await expect(otherPage.locator('#checkoutPendingNotice')).toBeHidden();
  await expect(otherPage.locator('#checkoutBtn')).toBeEnabled();
  expect(otherPage.sideEffects).toEqual([]);
});

test('la vista móvil permite navegar por el catálogo y abrir el carrito', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(2);
  await page.locator('#categoriesPills [data-cat="all"]').click();
  await expect(page.locator('.product-card')).toHaveCount(3);
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  // Desktop and mobile expose different accessible labels for the same cart action.
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await expect(page.locator('#cartDrawerOverlay')).toHaveClass(/open/);
  await expect(page.locator('#cartItemsList')).toContainText('Auriculares de prueba');
});

test('la búsqueda sin coincidencias no rompe el catálogo y permite recuperarlo', async ({ page }) => {
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: /buscar productos/i });

  await search.fill('producto que no existe');
  await expect(page.locator('.product-card')).toHaveCount(0);

  await search.fill('');
  await expect(page.locator('.product-card')).toHaveCount(2);
});

test('el carrito se puede cerrar y volver a abrir sin perder sus artículos', async ({ page }) => {
  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();

  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await expect(page.locator('#cartDrawerOverlay')).toHaveClass(/open/);

  await page.getByRole('button', { name: 'Cerrar carrito' }).click();
  await expect(page.locator('#cartDrawerOverlay')).not.toHaveClass(/open/);

  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await expect(page.locator('#cartItemsList')).toContainText('Auriculares de prueba');
  await expect(page.locator('.cart-count').first()).toHaveText('1');
});


test('la primera visita informa del fallo del catálogo y permite reintentar', async ({ page }) => {
  let productRequests = 0;

  await page.route(`${SUPABASE_ORIGIN}/rest/v1/products**`, async (route) => {
    productRequests += 1;
    if (productRequests === 1) {
      await route.abort('failed');
      return;
    }
    await route.fallback();
  });

  await page.goto('/');
  await expect(page.locator('.catalog-status')).toContainText('No se pudo cargar el catálogo');
  await expect(page.locator('[data-action="retry-products"]')).toBeVisible();

  await page.locator('[data-action="retry-products"]').click();
  await expect(page.locator('.product-card')).toHaveCount(2);
  expect(productRequests).toBe(2);
  expect(page.sideEffects).toEqual([]);
});


test('un checkout con respuesta de red incierta bloquea reintentos hasta verificar el pedido', async ({ page }) => {
  let orderAttempts = 0;
  await page.route(`${SUPABASE_ORIGIN}/rest/v1/rpc/create_order_reserved`, async (route) => {
    orderAttempts += 1;
    await route.abort('failed');
  });
  await page.addInitScript(() => {
    window.__testWhatsAppUrl = null;
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith('https://wa.me/')) {
        window.__testWhatsAppUrl = this.href;
        return;
      }
      return nativeClick.call(this);
    };
  });

  await page.goto('/?categoria=all');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] .btn-add-quick`).click();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await page.locator('#clientName').fill('Cliente E2E');
  await page.locator('#clientPhone').fill('5355555555');
  await page.locator('#deliveryMethod').selectOption('domicilio');
  await page.locator('#clientMunicipality').fill('Playa');
  await page.locator('#clientAddress').fill('Calle 23, número 12');
  await page.locator('#clientReference').fill('Frente al parque');
  await page.locator('#clientTimeRange').selectOption('Tarde (15:00 — 19:00)');

  await page.locator('#checkoutBtn').click();
  await expect(page.locator('#checkoutPendingNotice')).toBeVisible();
  await expect(page.locator('#checkoutBtn')).toBeDisabled();
  expect(orderAttempts).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('rx_store_checkout_pending_verification_v1'))).not.toBeNull();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rx_store_cart') || '[]'))).toHaveLength(1);
  expect(await page.evaluate(() => window.__testWhatsAppUrl)).toBeNull();

  await page.reload();
  await page.locator('.cart-floating-fab:visible, .btn-cart-nav:visible').first().click();
  await expect(page.locator('#checkoutPendingNotice')).toBeVisible();
  await expect(page.locator('#checkoutBtn')).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rx_store_cart') || '[]'))).toHaveLength(1);
  expect(orderAttempts).toBe(1);

  await page.locator('[data-action="clear-pending-checkout"]').click();
  await expect(page.locator('#checkoutPendingNotice')).toBeHidden();
  await expect(page.locator('#checkoutBtn')).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('rx_store_checkout_pending_verification_v1'))).toBeNull();
  expect(orderAttempts).toBe(1);
  expect(page.sideEffects).toEqual([]);
});
