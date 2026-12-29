const { test, expect } = require('@playwright/test');
const SUPABASE_ORIGIN = 'https://zpttucawhdmhgqeuzaup.supabase.co';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const REPLENISHABLE_ID = '22222222-2222-4222-8222-222222222222';
const SOLD_OUT_UNIQUE_ID = '33333333-3333-4333-8333-333333333333';

// El rol anon solo recibe variantes activas con stock > 0 por la política RLS;
// las variantes agotadas permanecen visibles para el panel autenticado.
const products = [
  {
    id: PRODUCT_ID, name: 'Camiseta de prueba', category: 'moda', price_cents: 2800, stock: 1,
    supplier_available: false, badge: 'Prueba', description: 'Producto sintético para probar variantes.',
    images: ['/img/placeholder-400.webp'], variants: [], fashion_type: 'ropa', brand: 'RamiroX',
    condition: 'Nuevo con etiquetas', inventory_policy: 'unique_lot', initial_stock_total: 2,
    product_variants: [
      { id: 'aaaaaaaa-1111-4111-8111-111111111111', label: 'S · Negro', size: 'S', size_system: 'EU', color: 'Negro', stock: 1, active: true }
    ],
    active: true, created_at: '2026-01-01T10:00:00Z'
  },
  {
    id: REPLENISHABLE_ID, name: 'Camiseta reponible', category: 'moda', price_cents: 1800, stock: 0,
    supplier_available: false, badge: null, description: 'Artículo que puede reponerse.',
    images: ['/img/placeholder-400.webp'], variants: [], fashion_type: 'ropa', brand: 'RX',
    condition: 'Nuevo', inventory_policy: 'replenishable', initial_stock_total: 4,
    product_variants: [],
    active: true, created_at: '2026-01-02T10:00:00Z'
  },
  {
    id: SOLD_OUT_UNIQUE_ID, name: 'Prenda única agotada', category: 'moda', price_cents: 900, stock: 0,
    supplier_available: false, badge: null, description: 'No debe aparecer.',
    images: ['/img/placeholder-400.webp'], variants: [], fashion_type: 'ropa', brand: 'RX',
    condition: 'Como nuevo', inventory_policy: 'unique_lot', initial_stock_total: 1,
    product_variants: [], active: false, created_at: '2026-01-03T10:00:00Z'
  }
];
const categories = [
  { key: 'tecnologia', label: 'Tecnología', emoji: '⚡', active: true },
  { key: 'moda', label: 'Moda & Calzado', emoji: '👟', active: true }
];
async function installSafeMocks(page) {
  const sideEffects = [];
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SUPABASE_ORIGIN) {
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/reserve_cart') {
        const payload = request.postDataJSON();
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          reservation_token: payload.p_reservation_token,
          expires_at: new Date(Date.now() + 20 * 60 * 1000).toISOString()
        }) });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/release_cart_reservation') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: 'true' });
        return;
      }
      if (request.method() === 'GET' && url.pathname === '/rest/v1/products') {
        const activeOnly = url.searchParams.get('active') === 'eq.true';
        const rows = products.filter((product) => !activeOnly || product.active);
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
        return;
      }
      if (request.method() === 'GET' && url.pathname === '/rest/v1/categories') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(categories) });
        return;
      }
      if (!['GET', 'HEAD'].includes(request.method())) sideEffects.push({ method: request.method(), path: url.pathname });
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Blocked by safe fixture' }) });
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
  page.sideEffects = await installSafeMocks(page);
  await page.addInitScript(() => {
    window.__openedShareUrls = [];
    window.open = (url) => { window.__openedShareUrls.push(String(url)); return null; };
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (payload) => { window.__nativeSharePayload = payload; }
    });
  });
});
test('comparte una ficha de moda por WhatsApp, Facebook y Telegram', async ({ page }) => {
  await page.goto('/');
  const shareButton = page.locator(`.product-card[data-id="${PRODUCT_ID}"] [data-share]`);
  for (const [target, expectedHost] of [['whatsapp', 'wa.me'], ['facebook', 'facebook.com/sharer/sharer.php'], ['telegram', 't.me/share/url']]) {
    await shareButton.click();
    await expect(page.locator('#shareSheetOverlay')).toBeVisible();
    const link = page.locator(`#shareSheetOverlay a[data-share-target="${target}"]`);
    const href = await link.getAttribute('href');
    expect(href).toContain(expectedHost);
    expect(decodeURIComponent(href)).toContain(`/share/${PRODUCT_ID}`);
    if (target === 'whatsapp') {
      const sharedText = new URL(href).searchParams.get('text');
      expect(sharedText.split('\n')[0]).toContain(`/share/${PRODUCT_ID}`);
    }
    await expect(link).toHaveAttribute('target', '_blank');
    await link.click();
    await expect(page.locator('#shareSheetOverlay')).toBeHidden();
  }
  expect(page.sideEffects).toEqual([]);
});
test('la sección de moda permite filtrar y seleccionar variantes en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('#categoriesPills [data-cat="moda"]').click();

  await expect(page.locator('#fashionFilters')).toBeVisible();
  await page.locator('#fashionBrandFilter').selectOption('RamiroX');

  const card = page.locator(`.product-card[data-id="${PRODUCT_ID}"]`);
  await expect(card).toBeVisible();
  await card.locator('[data-open]').click();
  await expect(page.locator('#productModalOverlay')).toHaveClass(/active/);
  await expect(page.locator('#modalVariantsList')).toBeVisible();
  await expect(page.locator('#modalVariantsList [data-variant-id]')).toHaveCount(1);
  await expect(page.locator('#modalVariantsList [data-variant-id]').first()).toBeVisible();
});

test('muestra filtros y excluye lotes únicos retirados del catálogo', async ({ page }) => {
  await page.goto('/');
  await page.locator('#categoriesPills [data-cat="moda"]').click();
  await expect(page.locator('#fashionFilters')).toBeVisible();
  await expect(page.locator(`.product-card[data-id="${PRODUCT_ID}"]`)).toBeVisible();
  await expect(page.locator(`.product-card[data-id="${PRODUCT_ID}"] .fashion-scarcity-badge`)).toContainText('Pieza única');
  await expect(page.locator(`.product-card[data-id="${REPLENISHABLE_ID}"]`)).toBeVisible();
  await expect(page.locator(`.product-card[data-id="${SOLD_OUT_UNIQUE_ID}"]`)).toHaveCount(0);
  await page.locator('#fashionBrandFilter').selectOption('RamiroX');
  await expect(page.locator(`.product-card[data-id="${PRODUCT_ID}"]`)).toBeVisible();
  await expect(page.locator(`.product-card[data-id="${REPLENISHABLE_ID}"]`)).toHaveCount(0);
  expect(page.sideEffects).toEqual([]);
});
test('selecciona una variante disponible y conserva su id en el carrito local', async ({ page }) => {
  await page.goto('/');
  await page.locator(`.product-card[data-id="${PRODUCT_ID}"] [data-open]`).click();
  await expect(page.locator('#productModalOverlay')).toHaveClass(/active/);
  const available = page.locator('#modalVariantsList [data-variant-id="aaaaaaaa-1111-4111-8111-111111111111"]');
  await expect(page.locator('#modalVariantsList [data-variant-id]')).toHaveCount(1);
  await expect(available).toBeEnabled();
  await available.click();
  await page.locator('#modalAddBtn').click();
  const cart = await page.evaluate(() => JSON.parse(localStorage.getItem('rx_store_cart') || '[]'));
  expect(cart).toHaveLength(1);
  expect(cart[0].variantId).toBe('aaaaaaaa-1111-4111-8111-111111111111');
  expect(cart[0].variant).toBe('S · Negro');
  expect(page.sideEffects).toEqual([]);
});
test('los artículos reponibles agotados siguen visibles y marcados como agotados', async ({ page }) => {
  await page.goto('/');
  const card = page.locator(`.product-card[data-id="${REPLENISHABLE_ID}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator('.stock-indicator')).toContainText('Agotado');
  await expect(card.locator('[data-add]')).toBeDisabled();
  expect(page.sideEffects).toEqual([]);
});
