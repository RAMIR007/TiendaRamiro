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
  const rawInventoryVariants = Array.isArray(raw.product_variants)
    ? raw.product_variants
    : (Array.isArray(raw.inventoryVariants) ? raw.inventoryVariants : []);
  const inventoryVariants = rawInventoryVariants
    .map((variant) => ({
      id: String(variant.id || ''),
      sku: typeof variant.sku === 'string' ? variant.sku : null,
      label: String(variant.label || '').trim(),
      size: typeof variant.size === 'string' ? variant.size.trim() : null,
      sizeSystem: typeof (variant.size_system ?? variant.sizeSystem) === 'string'
        ? String(variant.size_system ?? variant.sizeSystem).trim() : null,
      color: typeof variant.color === 'string' ? variant.color.trim() : null,
      initialStock: Math.max(0, Math.floor(Number(variant.initial_stock ?? variant.initialStock) || 0)),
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
  const createdAt = typeof (raw.created_at ?? raw.createdAt) === 'string' ? (raw.created_at ?? raw.createdAt) : null;
  const fashionType = raw.fashion_type ?? raw.fashionType;
  const inventoryPolicy = raw.inventory_policy ?? raw.inventoryPolicy;
  const initialStockTotalRaw = raw.initial_stock_total ?? raw.initialStockTotal;
  const retiredAt = raw.retired_at ?? raw.retiredAt;
  const retirementReason = raw.retirement_reason ?? raw.retirementReason;
  const supplierCity = raw.supplier_city ?? raw.supplierCity;
  const supplierMunicipality = raw.supplier_municipality ?? raw.supplierMunicipality;
  const supplierAddress = raw.supplier_address ?? raw.supplierAddress;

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
    fashionType: ['ropa', 'calzado', 'accesorio'].includes(fashionType) ? fashionType : null,
    brand: typeof raw.brand === 'string' && raw.brand.trim() ? raw.brand.trim() : null,
    condition: ['Nuevo con etiquetas', 'Nuevo', 'Como nuevo'].includes(raw.condition) ? raw.condition : null,
    inventoryPolicy: ['unique_lot', 'replenishable'].includes(inventoryPolicy) ? inventoryPolicy : null,
    initialStockTotal: initialStockTotalRaw !== null && initialStockTotalRaw !== undefined
      && Number.isInteger(Number(initialStockTotalRaw)) && Number(initialStockTotalRaw) >= 0
      ? Number(initialStockTotalRaw)
      : null,
    retiredAt: typeof retiredAt === 'string' ? retiredAt : null,
    retirementReason: typeof retirementReason === 'string' ? retirementReason : null,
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
    supplierCity: typeof supplierCity === 'string' && supplierCity.trim()
      ? supplierCity.trim()
      : null,
    supplierMunicipality: typeof supplierMunicipality === 'string' && supplierMunicipality.trim()
      ? supplierMunicipality.trim()
      : null,
    supplierAddress: typeof supplierAddress === 'string' && supplierAddress.trim()
      ? supplierAddress.trim()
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

// Detecta exportaciones de moda que el importador JSON legacy todavía no puede
// reconstruir sin perder variantes, política e inventario por talla/color.
function containsFashionInventoryData(list) {
  if (!Array.isArray(list)) return false;
  return list.some((product) => {
    if (!product || typeof product !== 'object') return false;
    const fashionType = product.fashion_type ?? product.fashionType;
    const inventoryPolicy = product.inventory_policy ?? product.inventoryPolicy;
    const variants = product.product_variants ?? product.inventoryVariants;
    return Boolean(fashionType || inventoryPolicy || (Array.isArray(variants) && variants.length > 0));
  });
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
