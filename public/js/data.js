// js/data.js — Caché local del catálogo y normalización de productos.
// La fuente de verdad es Supabase. localStorage solo guarda la última copia
// válida para que la primera pintura sea instantánea y para poder mostrar el
// catálogo si el cliente vuelve sin conexión.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Normaliza cualquier producto recibido de la API o del caché. Evita que un
// dato corrupto, vacío o manipulado rompa el renderizado.
function normalizeProduct(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const id = String(raw.id || '').trim();
  const name = String(raw.name || '').trim();

  // Solo aceptamos UUID de Supabase: descarta cachés viejas con ids "prod-1",
  // que no podrían usarse al crear un pedido.
  if (!UUID_PATTERN.test(id) || !name) return null;

  const price = Number(raw.price);
  const inventoryVariants = (Array.isArray(raw.product_variants) ? raw.product_variants : [])
    .map((variant) => ({
      id: String(variant.id || ''),
      sku: typeof variant.sku === 'string' ? variant.sku : null,
      label: String(variant.label || '').trim(),
      size: typeof variant.size === 'string' ? variant.size.trim() : null,
      sizeSystem: typeof variant.size_system === 'string' ? variant.size_system.trim() : null,
      color: typeof variant.color === 'string' ? variant.color.trim() : null,
      initialStock: Math.max(0, Math.floor(Number(variant.initial_stock) || 0)),
      stock: Math.max(0, Math.floor(Number(variant.stock) || 0)),
      active: variant.active !== false
    }))
    .filter((variant) => UUID_PATTERN.test(variant.id) && variant.label);
  const stock = inventoryVariants.length
    ? inventoryVariants.reduce((total, variant) => total + (variant.active ? variant.stock : 0), 0)
    : Number(raw.stock);
  const supplierAvailable = (raw.supplier_available === true || raw.supplierAvailable === true)
    && Number.isFinite(stock)
    && stock === 0;
  const category = typeof raw.category === 'string' && raw.category.trim()
    ? raw.category.trim()
    : (STORE_CONFIG.categories[0] ? STORE_CONFIG.categories[0].key : 'general');

  const images = (Array.isArray(raw.images) ? raw.images : [])
    .filter(isSafeImageUrl)
    .map((url) => url.trim());

  const variants = (Array.isArray(raw.variants) ? raw.variants : [])
    .map((variant) => String(variant).trim())
    .filter(Boolean);

  const badge = typeof raw.badge === 'string' && raw.badge.trim()
    ? raw.badge.trim()
    : null;

  const cost = Number(raw.cost);
  const commission = Number(raw.commissionPercent);
  const commissionFixed = Number(raw.commissionFixed);
  const commissionType = raw.commissionType === 'amount' ? 'amount' : 'percent';
  const createdAt = typeof raw.created_at === 'string' ? raw.created_at : null;

  return {
    id,
    name,
    category,
    price: Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : 0,
    stock: Number.isFinite(stock) && stock >= 0 ? Math.floor(stock) : 0,
    supplierAvailable,
    badge,
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    images: images.length > 0 ? images : [PRODUCT_PLACEHOLDER_IMAGE],
    variants,
    fashionType: ['ropa', 'calzado', 'accesorio'].includes(raw.fashion_type) ? raw.fashion_type : null,
    brand: typeof raw.brand === 'string' && raw.brand.trim() ? raw.brand.trim() : null,
    condition: ['Nuevo con etiquetas', 'Nuevo', 'Como nuevo'].includes(raw.condition) ? raw.condition : null,
    inventoryPolicy: ['unique_lot', 'replenishable'].includes(raw.inventory_policy) ? raw.inventory_policy : null,
    initialStockTotal: raw.initial_stock_total !== null && raw.initial_stock_total !== undefined
      && Number.isInteger(Number(raw.initial_stock_total)) && Number(raw.initial_stock_total) >= 0
      ? Number(raw.initial_stock_total)
      : null,
    retiredAt: typeof raw.retired_at === 'string' ? raw.retired_at : null,
    retirementReason: typeof raw.retirement_reason === 'string' ? raw.retirement_reason : null,
    inventoryVariants,
    active: raw.active !== false,
    createdAt,
    // Datos internos: solo llegan al panel del administrador.
    cost: Number.isFinite(cost) && cost >= 0 ? Math.round(cost * 100) / 100 : null,
    commissionPercent: Number.isFinite(commission)
      ? Math.min(100, Math.max(0, commission))
      : 0,
    commissionType,
    commissionFixed: Number.isFinite(commissionFixed) && commissionFixed >= 0
      ? Math.round(commissionFixed * 100) / 100
      : 0,
    supplier: typeof raw.supplier === 'string' && raw.supplier.trim()
      ? raw.supplier.trim()
      : null,
    supplierCity: typeof raw.supplier_city === 'string' && raw.supplier_city.trim()
      ? raw.supplier_city.trim()
      : null,
    supplierMunicipality: typeof raw.supplier_municipality === 'string' && raw.supplier_municipality.trim()
      ? raw.supplier_municipality.trim()
      : null,
    supplierAddress: typeof raw.supplier_address === 'string' && raw.supplier_address.trim()
      ? raw.supplier_address.trim()
      : null
  };
}

function productCanBeOrdered(product) {
  if (!product || product.active === false) return false;
  if (Array.isArray(product.inventoryVariants) && product.inventoryVariants.length > 0) {
    return product.inventoryVariants.some((variant) => variant.active && variant.stock > 0);
  }
  return product.stock > 0 || product.supplierAvailable;
}

function productCartLimit(product, variantId = null) {
  if (!product) return 0;
  if (variantId && Array.isArray(product.inventoryVariants)) {
    const variant = product.inventoryVariants.find((item) => item.id === variantId);
    return variant && variant.active ? variant.stock : 0;
  }
  if (Array.isArray(product.inventoryVariants) && product.inventoryVariants.length > 0) {
    return product.inventoryVariants.reduce((total, variant) => total + (variant.active ? variant.stock : 0), 0);
  }
  if (product.stock > 0) return product.stock;
  return product.supplierAvailable ? 100 : 0;
}

function normalizeProducts(list) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizeProduct).filter(Boolean);
}

// Última copia válida del catálogo (puede estar vacía en la primera visita).
function getCachedProducts() {
  return normalizeProducts(storeRead(STORAGE_KEYS.products, []));
}

// Guarda el catálogo normalizado y devuelve la lista resultante.
function setCachedProducts(products) {
  const clean = normalizeProducts(products);
  storeWrite(STORAGE_KEYS.products, clean);
  return clean;
}

function clearCachedProducts() {
  storeRemove(STORAGE_KEYS.products);
}
