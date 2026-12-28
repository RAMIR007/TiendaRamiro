// tests/utils.test.js — Pruebas sin dependencias: `node tests/utils.test.js`
// Verifica escape de HTML, dinero, almacenamiento y normalización del catálogo.

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const source = ['public/js/config.js', 'public/js/utils.js', 'public/js/data.js']
  .map((file) => fs.readFileSync(path.join(root, file), 'utf8'))
  .join('\n');

// localStorage mínimo para probar la capa de almacenamiento.
const memory = new Map();
global.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear()
};

const api = new Function(
  `${source}
  return {
    escapeHtml, isSafeImageUrl, smallImageUrl,
    toCents, roundMoney, formatMoney, formatCents, normalizeCurrency,
    storeRead, storeWrite, storeRemove,
    normalizeProduct, normalizeProducts, containsFashionInventoryData,
    normalizeFashionType, formatFashionTypeLabel,
    setActiveStorePromotion, setActiveFashionPromotion, getEffectiveDiscountPercent, getEffectiveProductPrice,
    getCachedProducts, setCachedProducts, clearCachedProducts,
    STORAGE_KEYS, PRODUCT_PLACEHOLDER_IMAGE, UUID_PATTERN
  };`
)();

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL ${name}\n       ${error.message}`);
    process.exitCode = 1;
  }
}

const VALID_ID = '11111111-1111-4111-8111-111111111111';

function validProduct(overrides = {}) {
  return {
    id: VALID_ID,
    name: 'Producto de prueba',
    category: 'tecnologia',
    price: 12.5,
    stock: 4,
    badge: 'Nuevo',
    description: 'Descripción',
    images: ['https://example.com/foto.jpg'],
    variants: ['Negro'],
    active: true,
    ...overrides
  };
}

console.log('\nEscape de HTML');
check('neutraliza etiquetas y comillas', () => {
  const output = api.escapeHtml(`<img src=x onerror="alert('xss')">&`);
  assert.ok(!output.includes('<'));
  assert.ok(output.includes('&lt;img'));
  assert.ok(output.includes('&#39;xss&#39;'));
});
check('conserva acentos y emoji', () => {
  assert.strictEqual(api.escapeHtml('Auricular ñandú 🔊'), 'Auricular ñandú 🔊');
});
check('null y undefined producen cadena vacía', () => {
  assert.strictEqual(api.escapeHtml(null), '');
  assert.strictEqual(api.escapeHtml(undefined), '');
});
check('solo acepta URLs http(s) y data:image', () => {
  assert.strictEqual(api.isSafeImageUrl('https://cdn.com/a.jpg'), true);
  assert.strictEqual(api.isSafeImageUrl('data:image/png;base64,AAA'), true);
  assert.strictEqual(api.isSafeImageUrl('javascript:alert(1)'), false);
  assert.strictEqual(api.isSafeImageUrl(''), false);
});
check('acepta rutas locales /img y rechaza traversal', () => {
  assert.strictEqual(api.isSafeImageUrl('/img/products/p1-1-800.webp'), true);
  assert.strictEqual(api.isSafeImageUrl('/img/../secret.webp'), false);
  assert.strictEqual(api.isSafeImageUrl('//evil.com/foto.jpg'), false);
});
check('smallImageUrl usa la versión de 400 px', () => {
  assert.strictEqual(api.smallImageUrl('/img/products/p1-1-800.webp'), '/img/products/p1-1-400.webp');
  assert.strictEqual(api.smallImageUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg');
});

console.log('\nDinero');
check('toCents redondea sin errores de coma flotante', () => {
  assert.strictEqual(api.toCents(0.1 + 0.2), 30);
  assert.strictEqual(api.toCents(28.999), 2900);
  assert.strictEqual(api.toCents('45'), 4500);
  assert.strictEqual(api.toCents('basura'), 0);
  assert.strictEqual(api.toCents(Infinity), 0);
});
check('formatCents no muestra colas flotantes', () => {
  assert.strictEqual(api.formatCents(3219999), '$32,199.99 USD');
  assert.strictEqual(api.formatCents(2800), '$28 USD');
  assert.strictEqual(api.formatCents(2850), '$28.50 USD');
  assert.strictEqual(api.formatCents(2850, 'CUP'), '$28.50 CUP');
});
check('formatMoney acepta unidades', () => {
  assert.strictEqual(api.formatMoney(28.5), '$28.50 USD');
  assert.strictEqual(api.formatMoney(28.5, 'CUP'), '$28.50 CUP');
  assert.strictEqual(api.normalizeCurrency('cup'), 'CUP');
  assert.strictEqual(api.normalizeCurrency('EUR'), 'USD');
});

console.log('\nStorage');
check('lee valores y aplica fallback', () => {
  api.storeWrite('test_key', { a: 1 });
  assert.deepStrictEqual(api.storeRead('test_key', null), { a: 1 });
  assert.strictEqual(api.storeRead('no_existe', 'defecto'), 'defecto');
});
check('sobrevive a JSON corrupto', () => {
  localStorage.setItem('test_broken', '{no-json');
  assert.deepStrictEqual(api.storeRead('test_broken', []), []);
});
check('storeWrite informa fallo de cuota', () => {
  const original = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.strictEqual(api.storeWrite('test_quota', 'x'), false);
  localStorage.setItem = original;
});

console.log('\nClasificación de Moda y promociones');
check('normaliza la moneda del producto y mantiene USD por defecto', () => {
  assert.strictEqual(api.normalizeProduct(validProduct()).currency, 'USD');
  assert.strictEqual(api.normalizeProduct(validProduct({ currency: 'CUP' })).currency, 'CUP');
});
check('normaliza tipos personalizados y conserva acentos', () => {
  assert.strictEqual(api.normalizeFashionType('  CHAQUETA   deportiva '), 'chaqueta deportiva');
  assert.strictEqual(api.normalizeFashionType('Ropa'), 'ropa');
  assert.strictEqual(api.normalizeFashionType(''), null);
  assert.strictEqual(api.normalizeFashionType('<script>'), null);
  assert.strictEqual(api.formatFashionTypeLabel('chaqueta deportiva'), 'Chaqueta Deportiva');
});
check('las promociones globales se separan por sección', () => {
  api.setActiveStorePromotion({ enabled: true, discountPercent: 10 });
  api.setActiveFashionPromotion({ enabled: true, discountPercent: 25 });
  assert.strictEqual(api.getEffectiveDiscountPercent({ category: 'tecnologia' }), 10);
  assert.strictEqual(api.getEffectiveDiscountPercent({ category: 'moda' }), 25);
  assert.strictEqual(api.getEffectiveProductPrice({ category: 'moda', price: 100 }), 75);
  api.setActiveStorePromotion(null);
  api.setActiveFashionPromotion(null);
});

console.log('\nProductos');
check('normaliza un producto válido', () => {
  const product = api.normalizeProduct(validProduct());
  assert.strictEqual(product.id, VALID_ID);
  assert.strictEqual(product.price, 12.5);
  assert.strictEqual(product.stock, 4);
  assert.strictEqual(product.active, true);
  assert.deepStrictEqual(product.variants, ['Negro']);
});
check('rechaza ids que no son UUID (catálogos viejos)', () => {
  assert.strictEqual(api.normalizeProduct(validProduct({ id: 'prod-1' })), null);
  assert.strictEqual(api.normalizeProduct(validProduct({ id: '' })), null);
  assert.strictEqual(api.normalizeProduct(validProduct({ name: '' })), null);
});
check('filtra imágenes inseguras y usa el placeholder', () => {
  const product = api.normalizeProduct(validProduct({
    images: ['javascript:alert(1)', 'https://example.com/ok.jpg']
  }));
  assert.deepStrictEqual(product.images, ['https://example.com/ok.jpg']);

  const local = api.normalizeProduct(validProduct({
    images: ['/img/products/p1-1-800.webp']
  }));
  assert.deepStrictEqual(local.images, ['/img/products/p1-1-800.webp']);

  const empty = api.normalizeProduct(validProduct({ images: [] }));
  assert.deepStrictEqual(empty.images, [api.PRODUCT_PLACEHOLDER_IMAGE]);
});
check('conserva metadatos y variantes de moda ya mapeados por la API', () => {
  const product = api.normalizeProduct(validProduct({
    fashionType: 'ropa',
    brand: 'RamiroX',
    condition: 'Nuevo con etiquetas',
    inventoryPolicy: 'unique_lot',
    initialStockTotal: 2,
    inventoryVariants: [{
      id: 'aaaaaaaa-1111-4111-8111-111111111111',
      label: 'S · Negro',
      size: 'S',
      sizeSystem: 'EU',
      color: 'Negro',
      initialStock: 1,
      stock: 1,
      active: true
    }],
    supplierCity: 'La Habana',
    supplierMunicipality: 'Playa',
    supplierAddress: 'Calle 10',
    createdAt: '2026-01-01T10:00:00Z'
  }));
  assert.strictEqual(product.fashionType, 'ropa');
  assert.strictEqual(product.inventoryPolicy, 'unique_lot');
  assert.strictEqual(product.initialStockTotal, 2);
  assert.strictEqual(product.inventoryVariants.length, 1);
  assert.strictEqual(product.inventoryVariants[0].sizeSystem, 'EU');
  assert.strictEqual(product.stock, 1);
  assert.strictEqual(product.supplierCity, 'La Habana');
  assert.strictEqual(product.supplierMunicipality, 'Playa');
  assert.strictEqual(product.supplierAddress, 'Calle 10');
  assert.strictEqual(product.createdAt, '2026-01-01T10:00:00Z');
});
check('mantiene la clasificación manual de moda al normalizar una ficha ya almacenada en caché', () => {
  const metadata = Buffer.from(JSON.stringify({
    fashionType: 'ropa',
    brand: 'Marca manual',
    condition: 'Nuevo'
  })).toString('base64');
  const product = api.normalizeProduct(validProduct({
    category: 'moda',
    description: `Camiseta de prueba.\n\n<!--rx-manual-fashion:v1:${metadata}-->`
  }));
  api.setCachedProducts([product]);

  const cached = api.getCachedProducts()[0];
  assert.strictEqual(cached.manualFashion, true);
  assert.strictEqual(cached.fashionType, 'ropa');
  assert.strictEqual(cached.brand, 'Marca manual');
  assert.strictEqual(cached.condition, 'Nuevo');
});
check('oculta metadatos manuales de moda corruptos o incompletos sin perder la descripción', () => {
  const invalidBase64 = api.normalizeProduct(validProduct({
    category: 'moda',
    description: 'Descripción conservada.\n\n<!--rx-manual-fashion:v1:%%% '
  }));
  assert.strictEqual(invalidBase64.description, 'Descripción conservada.');
  assert.strictEqual(invalidBase64.manualFashion, false);

  const invalidJson = Buffer.from('not-json').toString('base64');
  const incompleteMarker = api.normalizeProduct(validProduct({
    category: 'moda',
    description: 'Otra descripción.\n\n<!--rx-manual-fashion:v1:' + invalidJson
  }));
  assert.strictEqual(incompleteMarker.description, 'Otra descripción.');
  assert.strictEqual(incompleteMarker.manualFashion, false);
});

check('detecta exportaciones de moda sin bloquear catálogos legacy', () => {
  assert.strictEqual(api.containsFashionInventoryData([{ fashionType: 'ropa', inventoryPolicy: 'unique_lot' }]), true);
  assert.strictEqual(api.containsFashionInventoryData([{ fashion_type: 'calzado', product_variants: [{ id: 'a' }] }]), true);
  assert.strictEqual(api.containsFashionInventoryData([{ name: 'Auriculares', stock: 3, variants: ['Negro'] }]), false);
});
check('respeta productos inactivos', () => {
  assert.strictEqual(api.normalizeProduct(validProduct({ active: false })).active, false);
});

console.log('\nCaché del catálogo');
check('guarda, lee y limpia el catálogo', () => {
  const saved = api.setCachedProducts([validProduct(), validProduct({
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Segundo'
  })]);

  assert.strictEqual(saved.length, 2);
  assert.strictEqual(api.getCachedProducts().length, 2);

  api.clearCachedProducts();
  assert.deepStrictEqual(api.getCachedProducts(), []);
});
check('ignora caché corrupta o con ids inválidos', () => {
  localStorage.setItem(api.STORAGE_KEYS.products, '{no-json');
  assert.deepStrictEqual(api.getCachedProducts(), []);

  api.setCachedProducts([validProduct({ id: 'prod-1' })]);
  assert.deepStrictEqual(api.getCachedProducts(), []);
});

console.log(`\n${passed} comprobaciones OK${failures.length ? `, ${failures.length} fallos` : ''}\n`);
