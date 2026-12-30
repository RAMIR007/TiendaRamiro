// js/data.js — Caché local del catálogo y normalización de productos.
// La fuente de verdad es Supabase. localStorage solo guarda la última copia
// válida para que la primera pintura sea instantánea y para poder mostrar el
// catálogo si el cliente vuelve sin conexión.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANUAL_FASHION_METADATA_PATTERN = /\n?\n?<!--rx-manual-fashion:v1:([\s\S]*?)(?:-->)?\s*$/;
const FASHION_TYPES = ['ropa', 'calzado', 'accesorio'];
const FASHION_CONDITIONS = ['Nuevo con etiquetas', 'Nuevo', 'Como nuevo'];
let activeStorePromotion = null;
let activeFashionPromotion = null;

function normalizeFashionType(value) {
  const type = String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es');
  return /^[\p{L}\p{N}][\p{L}\p{N} -]{1,39}$/u.test(type) ? type : null;
}

function formatFashionTypeLabel(value) {
  const type = normalizeFashionType(value);
  if (!type) return '';
  if (type === 'ropa') return 'Ropa';
  if (type === 'calzado') return 'Calzado';
  if (type === 'accesorio') return 'Accesorios';
  return type.split(' ').map((word) => word.charAt(0).toLocaleUpperCase('es') + word.slice(1)).join(' ');
}

function isPromotionInWindow(promotion, now = Date.now()) {
  if (!promotion || promotion.enabled !== true) return false;
  const starts = promotion.startsAt ? Date.parse(promotion.startsAt) : NaN;
  const ends = promotion.endsAt ? Date.parse(promotion.endsAt) : NaN;
  return (!Number.isFinite(starts) || starts <= now) && (!Number.isFinite(ends) || ends > now);
}

function isFashionProductForPromotion(product) {
  const category = String(product?.category || '').trim().toLocaleLowerCase('es');
  const fashionType = String(product?.fashionType ?? product?.fashion_type ?? '').trim();
  return Boolean(product && (
    fashionType
    || product.manualFashion === true
    || /^(moda|ropa(?:-|$)|zapatos?(?:-|$)|calzado(?:-|$)|zapatillas?(?:-|$)|accesorios?(?:-|$))/.test(category)
  ));
}

function getEffectiveDiscountPercent(product, now = Date.now()) {
  const promotion = isFashionProductForPromotion(product) ? activeFashionPromotion : activeStorePromotion;
  const globalPercent = isPromotionInWindow(promotion, now)
    ? Math.max(0, Math.min(100, Number(promotion.discountPercent) || 0)) : 0;
  const productActive = product?.discountEnabled === true && Number(product.discountPercent) > 0
    && (!product.discountStartsAt || Date.parse(product.discountStartsAt) <= now)
    && (!product.discountEndsAt || Date.parse(product.discountEndsAt) > now);
  if (!productActive) return globalPercent;
  const individual = Math.max(0, Math.min(100, Number(product.discountPercent) || 0));
  return product.discountMode === 'stack' ? Math.min(100, globalPercent + individual) : individual;
}

function getEffectiveProductPrice(product, now = Date.now()) {
  const baseCents = Math.max(0, Math.round((Number(product?.price) || 0) * 100));
  const discountPercent = getEffectiveDiscountPercent(product, now);
  const discountCents = Math.round(baseCents * discountPercent / 100);
  return (baseCents - discountCents) / 100;
}

function setActiveStorePromotion(promotion) {
  activeStorePromotion = promotion && typeof promotion === 'object' ? promotion : null;
}

function setActiveFashionPromotion(promotion) {
  activeFashionPromotion = promotion && typeof promotion === 'object' ? promotion : null;
}

function decodeManualFashionText(base64) {
  const bytes = atob(base64);
  const encoded = Array.from(bytes, (character) =>
    `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`
  ).join('');
  return decodeURIComponent(encoded);
}

function encodeManualFashionText(value) {
  const encoded = encodeURIComponent(value).replace(/%([0-9A-F]{2})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  return btoa(encoded);
}

function parseManualFashionDescription(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = text.match(MANUAL_FASHION_METADATA_PATTERN);
  if (!match) return { description: text, metadata: null };

  try {
    const metadata = JSON.parse(decodeManualFashionText(match[1]));
    if (!metadata || !normalizeFashionType(metadata.fashionType)
      || !FASHION_CONDITIONS.includes(metadata.condition)
      || (metadata.brand !== null && typeof metadata.brand !== 'string')) {
      console.warn('[product-description] Invalid manual fashion metadata marker.');
      return { description: text.slice(0, match.index).trim(), metadata: null };
    }

    return {
      description: text.slice(0, match.index).trim(),
      metadata: {
        fashionType: normalizeFashionType(metadata.fashionType),
        brand: typeof metadata.brand === 'string' && metadata.brand.trim() ? metadata.brand.trim() : null,
        condition: metadata.condition
      }
    };
  } catch (error) {
    console.warn('[product-description] Could not decode manual fashion metadata.', error);
    return { description: text.slice(0, match.index).trim(), metadata: null };
  }
}

function encodeManualFashionDescription(description, metadata) {
  const parsed = parseManualFashionDescription(description);
  const text = parsed.description;
  if (!metadata || !normalizeFashionType(metadata.fashionType)
    || !FASHION_CONDITIONS.includes(metadata.condition)
    || (metadata.brand !== null && typeof metadata.brand !== 'string')) {
    return text;
  }

  const payload = {
    fashionType: normalizeFashionType(metadata.fashionType),
    brand: typeof metadata.brand === 'string' && metadata.brand.trim() ? metadata.brand.trim() : null,
    condition: metadata.condition
  };
  return `${text}${text ? '\n\n' : ''}<!--rx-manual-fashion:v1:${encodeManualFashionText(JSON.stringify(payload))}-->`;
}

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
  const rawSalesStatus = String(raw.sales_status ?? raw.salesStatus ?? 'disponible').toLowerCase();
  const salesStatus = ['disponible','reservado','vendido'].includes(rawSalesStatus) ? rawSalesStatus : 'disponible';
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
  const parsedDescription = parseManualFashionDescription(raw.description);
  const fashionType = parsedDescription.metadata?.fashionType ?? raw.fashion_type ?? raw.fashionType;
  const brand = parsedDescription.metadata ? parsedDescription.metadata.brand : raw.brand;
  const condition = parsedDescription.metadata ? parsedDescription.metadata.condition : raw.condition;
  const inventoryPolicy = raw.inventory_policy ?? raw.inventoryPolicy;
  const manualFashion = Boolean(parsedDescription.metadata) || raw.manualFashion === true
    || (Boolean(fashionType) && !inventoryPolicy && inventoryVariants.length === 0);
  const subcategory = typeof raw.subcategory === 'string' && raw.subcategory.trim()
    ? raw.subcategory.trim()
    : null;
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
    subcategory,
    salesStatus,
    currency: normalizeCurrency(raw.currency),
    price: Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : 0,
    discountEnabled: raw.discount_enabled === true || raw.discountEnabled === true,
    discountPercent: Math.max(0, Math.min(100, Number(raw.discount_percent ?? raw.discountPercent) || 0)),
    discountMode: (raw.discount_mode ?? raw.discountMode) === 'stack' ? 'stack' : 'independent',
    discountStartsAt: typeof (raw.discount_starts_at ?? raw.discountStartsAt) === 'string' ? (raw.discount_starts_at ?? raw.discountStartsAt) : null,
    discountEndsAt: typeof (raw.discount_ends_at ?? raw.discountEndsAt) === 'string' ? (raw.discount_ends_at ?? raw.discountEndsAt) : null,
    stock: Number.isFinite(stock) && stock >= 0 ? Math.floor(stock) : 0,
    supplierAvailable,
    badge,
    description: parsedDescription.description,
    images: images.length > 0 ? images : [PRODUCT_PLACEHOLDER_IMAGE],
    variants,
    fashionType: normalizeFashionType(fashionType),
    brand: typeof brand === 'string' && brand.trim() ? brand.trim() : null,
    condition: FASHION_CONDITIONS.includes(condition) ? condition : null,
    manualFashion,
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

function productSalesStatusLabel(product) {
  const status = product && ['disponible','reservado','vendido'].includes(product.salesStatus) ? product.salesStatus : 'disponible';
  return status === 'reservado' ? 'Reservado' : (status === 'vendido' ? 'Vendido' : 'Disponible');
}

// El estado comercial bloquea la venta sin alterar stock, variantes ni publicación.
function productCanBeOrdered(product) {
  if (!product || product.active === false || product.salesStatus !== 'disponible') return false;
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
