// js/supabase.js — Cliente mínimo de Supabase (Auth + REST) sin SDK.
// Usa fetch y la clave publishable. Las sesiones viven en sessionStorage.
// Requiere: js/config.js, js/utils.js y js/data.js cargados antes de usar sus funciones.

const SUPABASE_SESSION_KEY = 'rx_sb_session';
const SUPABASE_PRODUCT_SELECT_LEGACY = 'id,name,category,price_cents,stock,supplier_available,badge,description,images,variants,active,created_at,sales_status';
const SUPABASE_PRODUCT_SELECT = `${SUPABASE_PRODUCT_SELECT_LEGACY},currency,discount_enabled,discount_percent,discount_mode,discount_starts_at,discount_ends_at`;
const SUPABASE_PRODUCT_SELECT_NO_CURRENCY = `${SUPABASE_PRODUCT_SELECT_LEGACY},discount_enabled,discount_percent,discount_mode,discount_starts_at,discount_ends_at`;
const SUPABASE_FASHION_PUBLIC_FIELDS = 'fashion_type,brand,condition,inventory_policy,product_variants(id,label,size,size_system,color,stock,active)';
const SUPABASE_FASHION_ADMIN_FIELDS = 'fashion_type,brand,condition,inventory_policy,initial_stock_total,retired_at,retirement_reason,product_variants(id,sku,label,size,size_system,color,initial_stock,stock,active)';
let fashionSchemaAvailable = false;
let promotionsSchemaAvailable = false;
let currencySchemaAvailable = false;
const SUPABASE_PRODUCT_COST_SELECT_LEGACY = 'product_costs!product_costs_product_id_fkey(cost_cents,commission_percent,commission_type,commission_fixed_cents,supplier)';
const SUPABASE_PRODUCT_COST_SELECT = 'product_costs!product_costs_product_currency_fkey(cost_cents,commission_percent,commission_type,commission_fixed_cents,supplier,currency)';
const SUPABASE_PRODUCT_LOCATION_SELECT = 'product_locations(supplier_city,supplier_municipality,supplier_address)';
const SUPABASE_ORDER_SELECT = [
  'id,created_at,status,client_name,client_phone,client_address,client_notes',
  'total_cents,commission_cents,currency,order_code,delivery_method,payment_method,seller_id,seller_code',
  'seller:profiles(name,referral_code)',
  'order_items(id,name,variant,unit_price_cents,list_unit_price_cents,discount_percent,discount_cents,quantity,cost_cents,commission_percent,commission_cents,supplier,currency)'
].join(',');

class SupabaseError extends Error {
  constructor(message, status, payload, cause) {
    super(message);
    this.name = 'SupabaseError';
    this.status = status || 0;
    this.payload = payload || null;
    this.cause = cause || null;
  }
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

async function supabaseRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    rawBody,
    contentType = 'application/json',
    token,
    prefer,
    headers = {}
  } = options;

  const requestHeaders = {
    apikey: SUPABASE_CONFIG.publishableKey,
    ...headers
  };

  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined || rawBody !== undefined) requestHeaders['Content-Type'] = contentType;
  if (prefer) requestHeaders.Prefer = prefer;

  let response;
  let raw;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1000, options.timeoutMs) : 12000;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timeoutId;
  const timeoutPromise = new Promise((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      if (controller) controller.abort();
      const error = new Error('La conexión está tardando demasiado. Comprueba tu conexión e inténtalo de nuevo.');
      error.name = 'TimeoutError';
      reject(error);
    }, timeoutMs);
  });

  try {
    response = await Promise.race([
      fetch(SUPABASE_CONFIG.url + path, {
        method,
        headers: requestHeaders,
        body: rawBody !== undefined ? rawBody : (body === undefined ? undefined : JSON.stringify(body)),
        ...(controller ? { signal: controller.signal } : {})
      }),
      timeoutPromise
    ]);
    raw = await Promise.race([response.text(), timeoutPromise]);
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new SupabaseError('La conexión está tardando demasiado. Comprueba tu conexión e inténtalo de nuevo.', 0, null, error);
    }
    throw new SupabaseError('No se pudo conectar con el servidor. Revisa tu conexión.', 0, null, error);
  } finally {
    clearTimeout(timeoutId);
  }

  let data = null;

  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      data = raw;
    }
  }

  if (!response.ok) {
    const message =
      (data && (data.msg || data.message || data.error_description || data.error)) ||
      `Error ${response.status}`;

    throw new SupabaseError(message, response.status, data);
  }

  return data;
}

/* ------------------------------------------------------------------ */
/* Sesión (Supabase Auth)                                              */
/* ------------------------------------------------------------------ */

function readSupabaseSession() {
  try {
    const raw = sessionStorage.getItem(SUPABASE_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function writeSupabaseSession(session) {
  try {
    sessionStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(session));
  } catch (error) {
    console.warn('[auth] No se pudo guardar la sesión:', error);
  }
}

function clearSupabaseSession() {
  try {
    sessionStorage.removeItem(SUPABASE_SESSION_KEY);
  } catch (error) {
    /* sin sesión que borrar */
  }
}

function buildSession(data, fallbackUser) {
  const expiresIn = Number(data.expires_in) || 3600;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + Math.max(60, expiresIn - 60) * 1000,
    user: {
      id: (data.user && data.user.id) || (fallbackUser && fallbackUser.id) || null,
      email: (data.user && data.user.email) || (fallbackUser && fallbackUser.email) || ''
    }
  };
}

async function signInWithPassword(email, password) {
  const data = await supabaseRequest('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email: String(email).trim(), password }
  });

  const session = buildSession(data, null);
  writeSupabaseSession(session);
  return session;
}

async function refreshSupabaseSession() {
  const session = readSupabaseSession();
  if (!session || !session.refresh_token) {
    throw new SupabaseError('Tu sesión expiró. Vuelve a iniciar sesión.', 401, null);
  }

  const data = await supabaseRequest('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: { refresh_token: session.refresh_token }
  });

  const next = buildSession(data, session.user);
  writeSupabaseSession(next);
  return next;
}

async function getAccessToken() {
  const session = readSupabaseSession();
  if (!session) return null;

  if (Date.now() >= Number(session.expires_at || 0)) {
    try {
      const refreshed = await refreshSupabaseSession();
      return refreshed.access_token;
    } catch (error) {
      clearSupabaseSession();
      return null;
    }
  }

  return session.access_token;
}

async function requireAccessToken() {
  const token = await getAccessToken();
  if (!token) {
    throw new SupabaseError('Tu sesión expiró. Vuelve a iniciar sesión.', 401, null);
  }
  return token;
}

async function getCurrentUser() {
  const token = await requireAccessToken();
  const user = await supabaseRequest('/auth/v1/user', { token });

  if (!user || !user.id) {
    throw new SupabaseError('No se pudo validar la sesión.', 401, null);
  }

  return { id: user.id, email: user.email || '' };
}

async function getProfile() {
  const token = await requireAccessToken();
  const user = await getCurrentUser();
  const rows = await supabaseRequest(
    `/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=id,name,role,referral_code`,
    { token }
  );

  if (!Array.isArray(rows) || rows.length === 0) return null;
  return {
    ...rows[0],
    referralCode: rows[0].referral_code || '',
    email: user.email
  };
}

async function signOut() {
  const session = readSupabaseSession();
  clearSupabaseSession();

  if (!session) return;

  try {
    await supabaseRequest('/auth/v1/logout', {
      method: 'POST',
      token: session.access_token
    });
  } catch (error) {
    // Cerrar sesión en el cliente es suficiente aunque falle el servidor.
    console.warn('[auth] Logout remoto falló:', error);
  }
}

async function changePassword(newPassword) {
  const token = await requireAccessToken();
  await supabaseRequest('/auth/v1/user', {
    method: 'PUT',
    token,
    body: { password: newPassword }
  });
}

// Envía el correo de recuperación. Supabase responde igual exista o no la
// cuenta, para no revelar qué correos están registrados.
async function requestPasswordReset(email, redirectTo) {
  const query = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
  await supabaseRequest(`/auth/v1/recover${query}`, {
    method: 'POST',
    body: { email: String(email).trim() }
  });
}

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

function mapProductRow(row, includeCosts) {
  if (!row) return null;

  const costRow = includeCosts && row.product_costs
    ? (Array.isArray(row.product_costs) ? row.product_costs[0] : row.product_costs)
    : null;
  const locationRow = includeCosts && row.product_locations
    ? (Array.isArray(row.product_locations) ? row.product_locations[0] : row.product_locations)
    : null;

  return normalizeProduct({
    id: row.id,
    name: row.name,
    category: row.category,
    sales_status: row.sales_status,
    currency: row.currency,
    price: (Number(row.price_cents) || 0) / 100,
    discount_enabled: row.discount_enabled,
    discount_percent: row.discount_percent,
    discount_mode: row.discount_mode,
    discount_starts_at: row.discount_starts_at,
    discount_ends_at: row.discount_ends_at,
    stock: Number(row.stock) || 0,
    supplier_available: row.supplier_available === true,
    badge: row.badge,
    description: row.description || '',
    images: Array.isArray(row.images) ? row.images : [],
    variants: Array.isArray(row.variants) ? row.variants : [],
    fashion_type: row.fashion_type,
    brand: row.brand,
    condition: row.condition,
    inventory_policy: row.inventory_policy,
    initial_stock_total: row.initial_stock_total,
    retired_at: row.retired_at,
    retirement_reason: row.retirement_reason,
    product_variants: Array.isArray(row.product_variants) ? row.product_variants : [],
    created_at: row.created_at,
    cost: costRow ? (Number(costRow.cost_cents) || 0) / 100 : null,
    commissionPercent: costRow ? Number(costRow.commission_percent) || 0 : 0,
    commissionType: costRow && costRow.commission_type === 'amount' ? 'amount' : 'percent',
    commissionFixed: costRow ? (Number(costRow.commission_fixed_cents) || 0) / 100 : 0,
    supplier: costRow ? costRow.supplier : null,
    supplier_city: locationRow ? locationRow.supplier_city : null,
    supplier_municipality: locationRow ? locationRow.supplier_municipality : null,
    supplier_address: locationRow ? locationRow.supplier_address : null
  });
}

function productToRow(product) {
  const row = {
    name: product.name,
    category: product.category,
    price_cents: toCents(product.price),
    ...(currencySchemaAvailable ? { currency: normalizeCurrency(product.currency) } : {}),
    stock: Math.max(0, Math.floor(Number(product.stock) || 0)),
    supplier_available: product.supplierAvailable === true && Number(product.stock) === 0,
    badge: product.badge || null,
    description: product.description || '',
    images: product.images || [],
    variants: product.variants || [],
    active: product.active !== false
  };

  if (promotionsSchemaAvailable) {
    row.discount_enabled = product.discountEnabled === true;
    row.discount_percent = Math.max(0, Math.min(100, Number(product.discountPercent) || 0));
    row.discount_mode = product.discountMode === 'stack' ? 'stack' : 'independent';
    row.discount_starts_at = product.discountStartsAt || null;
    row.discount_ends_at = product.discountEndsAt || null;
  }

  if (fashionSchemaAvailable && product.manualFashion !== true) {
    row.fashion_type = product.fashionType || null;
    row.brand = product.brand || null;
    row.condition = product.condition || null;
    row.inventory_policy = product.inventoryPolicy || null;
    row.initial_stock_total = Number.isInteger(product.initialStockTotal)
      ? product.initialStockTotal
      : null;
    if (product.clearRetirement === true) {
      row.retired_at = null;
      row.retirement_reason = null;
    }
  }

  return row;
}

function productToLocationRow(productId, product) {
  if (!Object.prototype.hasOwnProperty.call(product, 'supplierCity')
    && !Object.prototype.hasOwnProperty.call(product, 'supplierMunicipality')
    && !Object.prototype.hasOwnProperty.call(product, 'supplierAddress')) {
    return null;
  }

  return {
    product_id: productId,
    supplier_city: product.supplierCity || null,
    supplier_municipality: product.supplierMunicipality || null,
    supplier_address: product.supplierAddress || null
  };
}

async function fetchCategoriesFromApi(options = {}) {
  const includeInactive = Boolean(options.includeInactive);
  const token = includeInactive ? await requireAccessToken() : null;
  const activeFilter = includeInactive ? '' : '&active=eq.true';
  const rows = await supabaseRequest(
    `/rest/v1/categories?select=key,label,emoji,active&order=label.asc${activeFilter}`,
    { token, timeoutMs: 8000 }
  );

  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row.key === 'string' && typeof row.label === 'string')
    .map((row) => ({
      key: row.key,
      label: row.label,
      emoji: row.emoji || '📦',
      active: row.active !== false
    }));
}

async function createCategoryInApi(category) {
  const token = await requireAccessToken();
  const rows = await supabaseRequest('/rest/v1/categories?select=key,label,emoji,active', {
    method: 'POST',
    token,
    body: {
      key: category.key,
      label: category.label,
      emoji: category.emoji || '📦',
      active: true
    },
    prefer: 'return=representation'
  });

  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row || row.key !== category.key) {
    throw new SupabaseError('Supabase no confirmó la categoría creada.', 500, rows);
  }

  return {
    key: row.key,
    label: row.label,
    emoji: row.emoji || '📦',
    active: row.active !== false
  };
}

async function uploadProductImage(dataUrl) {
  const match = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || ''));
  if (!match) {
    throw new SupabaseError('La imagen no tiene un formato compatible. Vuelve a seleccionarla.', 400, null);
  }

  const mimeType = match[1].toLowerCase();
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  if (bytes.byteLength > 8 * 1024 * 1024) {
    throw new SupabaseError('La imagen convertida supera el límite de 8 MB.', 413, null);
  }

  const token = await requireAccessToken();
  const suffix = mimeType === 'image/webp' ? 'webp' : (mimeType === 'image/png' ? 'png' : 'jpg');
  const nonce = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const objectPath = `products/${nonce}.${suffix}`;
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');

  await supabaseRequest(`/storage/v1/object/product-images/${encodedPath}`, {
    method: 'POST',
    token,
    rawBody: new Blob([bytes], { type: mimeType }),
    contentType: mimeType,
    headers: { 'x-upsert': 'false' }
  });

  return {
    path: objectPath,
    url: `${SUPABASE_CONFIG.url}/storage/v1/object/public/product-images/${encodedPath}`
  };
}

async function deleteProductImagesInApi(paths) {
  const objectPaths = Array.isArray(paths) ? paths.filter(Boolean) : [];
  if (objectPaths.length === 0) return;

  const token = await requireAccessToken();
  await supabaseRequest('/storage/v1/object/product-images', {
    method: 'DELETE',
    token,
    body: { prefixes: objectPaths }
  });
}

function isMissingPromotionSchemaError(error) {
  if (!error || ![400, 404].includes(Number(error.status))) return false;
  const details = `${error.message || ''} ${JSON.stringify(error.payload || {})}`.toLowerCase();
  return /discount_enabled|discount_percent|discount_mode|discount_starts_at|discount_ends_at|store_promotions/.test(details)
    && !/permission denied|not allowed|insufficient privilege/.test(details);
}

function isMissingCurrencySchemaError(error) {
  if (!error || ![400, 404].includes(Number(error.status))) return false;
  const details = `${error.message || ''} ${JSON.stringify(error.payload || {})}`.toLowerCase();
  return /currency|column [^\n]*currency[^\n]* does not exist|could not find the 'currency' column/.test(details)
    && !/permission denied|not allowed|insufficient privilege/.test(details);
}

function isMissingFashionSchemaError(error) {
  if (!error || ![400, 404].includes(Number(error.status))) return false;
  const details = `${error.message || ''} ${JSON.stringify(error.payload || {})}`.toLowerCase();
  return /fashion_type|product_variants|column .* does not exist|could not find a relationship|relation .* does not exist/.test(details)
    && !/permission denied|not allowed|insufficient privilege/.test(details);
}

async function fetchProductsFromApi(options = {}) {
  const includeInactive = Boolean(options.includeInactive);
  const includeCosts = Boolean(options.includeCosts);
  const token = (includeInactive || includeCosts) ? await requireAccessToken() : null;
  const filter = includeInactive ? '' : '&active=eq.true';
  const baseSelect = includeCosts
    ? `${SUPABASE_PRODUCT_SELECT},${SUPABASE_PRODUCT_COST_SELECT},${SUPABASE_PRODUCT_LOCATION_SELECT}`
    : SUPABASE_PRODUCT_SELECT;
  const legacyBaseSelect = includeCosts
    ? `${SUPABASE_PRODUCT_SELECT_LEGACY},currency,${SUPABASE_PRODUCT_COST_SELECT},${SUPABASE_PRODUCT_LOCATION_SELECT}`
    : `${SUPABASE_PRODUCT_SELECT_LEGACY},currency`;
  const fashionFields = includeInactive ? SUPABASE_FASHION_ADMIN_FIELDS : SUPABASE_FASHION_PUBLIC_FIELDS;
  const extendedSelect = `${baseSelect},${fashionFields}`;
  let rows;

  try {
    rows = await supabaseRequest(
      `/rest/v1/products?select=${extendedSelect}&order=created_at.desc${filter}`,
      { token, timeoutMs: 8000 }
    );
    fashionSchemaAvailable = true;
    promotionsSchemaAvailable = true;
    currencySchemaAvailable = true;
  } catch (error) {
    if (isMissingCurrencySchemaError(error)) {
      currencySchemaAvailable = false;
      const noCurrencyBase = includeCosts
        ? `${SUPABASE_PRODUCT_SELECT_NO_CURRENCY},${SUPABASE_PRODUCT_COST_SELECT_LEGACY},${SUPABASE_PRODUCT_LOCATION_SELECT}`
        : SUPABASE_PRODUCT_SELECT_NO_CURRENCY;
      rows = await supabaseRequest(
        `/rest/v1/products?select=${noCurrencyBase},${fashionFields}&order=created_at.desc${filter}`,
        { token, timeoutMs: 8000 }
      );
      fashionSchemaAvailable = true;
      promotionsSchemaAvailable = true;
    } else if (isMissingPromotionSchemaError(error)) {
      promotionsSchemaAvailable = false;
      rows = await supabaseRequest(
        `/rest/v1/products?select=${legacyBaseSelect},${fashionFields}&order=created_at.desc${filter}`,
        { token, timeoutMs: 8000 }
      );
      fashionSchemaAvailable = true;
      currencySchemaAvailable = true;
    } else if (isMissingFashionSchemaError(error)) {
      fashionSchemaAvailable = false;
      promotionsSchemaAvailable = true;
      currencySchemaAvailable = true;
      rows = await supabaseRequest(
        `/rest/v1/products?select=${includeCosts ? `${SUPABASE_PRODUCT_SELECT},${SUPABASE_PRODUCT_COST_SELECT},${SUPABASE_PRODUCT_LOCATION_SELECT}` : SUPABASE_PRODUCT_SELECT}&order=created_at.desc${filter}`,
        { token, timeoutMs: 8000 }
      );
    } else {
      throw error;
    }
  }

  return (Array.isArray(rows) ? rows : [])
    .map((row) => mapProductRow(row, includeCosts))
    .filter((product) => product && (includeInactive
      || !(product.inventoryPolicy === 'unique_lot' && product.stock <= 0 && !product.supplierAvailable)));
}

function productToCostRow(productId, product) {
  return {
    product_id: productId,
    ...(currencySchemaAvailable ? { currency: normalizeCurrency(product.currency) } : {}),
    cost_cents: toCents(product.cost),
    commission_type: product.commissionType === 'amount' ? 'amount' : 'percent',
    commission_percent: product.commissionType === 'amount' ? 0 : (Number(product.commissionPercent) || 0),
    commission_fixed_cents: product.commissionType === 'amount' ? toCents(product.commissionFixed) : 0,
    supplier: product.supplier || null
  };
}

async function upsertProductCost(productId, product) {
  const token = await requireAccessToken();
  await supabaseRequest('/rest/v1/product_costs', {
    method: 'POST',
    token,
    body: productToCostRow(productId, product),
    prefer: 'resolution=merge-duplicates,return=minimal'
  });
}

async function upsertProductLocation(productId, product, token) {
  const row = productToLocationRow(productId, product);
  if (!row) return;

  await supabaseRequest('/rest/v1/product_locations?on_conflict=product_id', {
    method: 'POST',
    token,
    body: row,
    prefer: 'resolution=merge-duplicates,return=minimal'
  });
}

async function writeFashionVariants(productId, variants, token) {
  const rows = (Array.isArray(variants) ? variants : []).filter((variant) => variant && variant.label);
  for (const variant of rows) {
    const body = {
      product_id: productId,
      sku: variant.sku || null,
      label: variant.label,
      size: variant.size || null,
      size_system: variant.sizeSystem || null,
      color: variant.color || null,
      initial_stock: variant.initialStock,
      stock: variant.stock,
      active: Number(variant.stock) > 0
    };

    if (variant.id) {
      await supabaseRequest(`/rest/v1/product_variants?id=eq.${encodeURIComponent(variant.id)}`, {
        method: 'PATCH',
        token,
        body: { stock: body.stock, active: body.active },
        prefer: 'return=minimal'
      });
    } else {
      await supabaseRequest('/rest/v1/product_variants', {
        method: 'POST',
        token,
        body,
        prefer: 'return=minimal'
      });
    }
  }
}

function isUncertainProductWriteError(error) {
  if (!error) return false;
  if (Number(error.status) === 0) return true;

  const causeName = error.cause && error.cause.name;
  return ['AbortError', 'TimeoutError'].includes(error.name)
    || ['AbortError', 'TimeoutError'].includes(causeName);
}

function productPersistenceError(error, details) {
  const message = error && error.message
    ? error.message
    : 'No se pudo completar la persistencia del producto.';
  const wrapped = new SupabaseError(
    message,
    error && error.status,
    error && error.payload,
    error
  );
  wrapped.name = 'ProductPersistenceError';
  wrapped.productId = details.productId || null;
  wrapped.productCreated = details.productCreated === true;
  wrapped.productUpdated = details.productUpdated === true;
  wrapped.outcomeUnknown = details.outcomeUnknown === true;
  wrapped.failedStage = details.failedStage;
  return wrapped;
}

async function createProductInApi(product) {
  let token;
  let productId = null;
  let productCreated = false;
  let productInsertStarted = false;
  let failedStage = 'access_token';

  try {
    token = await requireAccessToken();
    const manualFashion = product.manualFashion === true;
    const isFashion = !manualFashion && Boolean(product.fashionType);
    if (isFashion && !fashionSchemaAvailable) {
      failedStage = 'fashion_schema_guard';
      throw new SupabaseError('La sección de moda necesita que el modelo de inventario esté habilitado en Supabase.', 409, null);
    }

    const initialProduct = isFashion
      ? { ...product, active: false, inventoryPolicy: null }
      : product;
    failedStage = 'product_insert';
    productInsertStarted = true;
    const rows = await supabaseRequest('/rest/v1/products?select=id', {
      method: 'POST',
      token,
      body: productToRow(initialProduct),
      prefer: 'return=representation'
    });

    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row || !row.id) {
      failedStage = 'product_insert_response';
      throw new SupabaseError('El servidor no devolvió el producto creado.', 500, rows);
    }
    productId = row.id;
    productCreated = true;

    if (product.cost !== undefined && product.cost !== null) {
      failedStage = 'product_costs_upsert';
      await upsertProductCost(productId, product);
    }
    failedStage = 'product_locations_upsert';
    await upsertProductLocation(productId, product, token);

    if (isFashion) {
      failedStage = 'product_variants_write';
      await writeFashionVariants(productId, product.inventoryVariants, token);
      failedStage = 'product_fashion_finalize';
      await supabaseRequest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        token,
        body: productToRow(product),
        prefer: 'return=minimal'
      });
    }

    return productId;
  } catch (error) {
    throw productPersistenceError(error, {
      productId,
      productCreated,
      productUpdated: false,
      outcomeUnknown: productInsertStarted
        && (isUncertainProductWriteError(error) || failedStage === 'product_insert_response'),
      failedStage
    });
  }
}

async function updateProductInApi(productId, product) {
  let productUpdated = false;
  let productMutationStarted = false;
  let failedStage = 'access_token';

  try {
    const token = await requireAccessToken();
    const manualFashion = product.manualFashion === true;
    const isFashion = !manualFashion && Boolean(product.fashionType);
    if (isFashion && !fashionSchemaAvailable) {
      failedStage = 'fashion_schema_guard';
      throw new SupabaseError('La sección de moda necesita que el modelo de inventario esté habilitado en Supabase.', 409, null);
    }

    if (isFashion && product.stageFashionPublication) {
      // Hide a legacy product before adding relational variants. If a later request
      // fails, it cannot continue selling against a half-published inventory model.
      failedStage = 'product_fashion_stage_deactivate';
      productMutationStarted = true;
      await supabaseRequest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        token,
        body: { active: false },
        prefer: 'return=minimal'
      });
    }

    if (isFashion && product.manageFashionVariants !== false) {
      failedStage = 'product_variants_write';
      productMutationStarted = true;
      await writeFashionVariants(productId, product.inventoryVariants, token);
    }

    failedStage = 'product_update';
    productMutationStarted = true;
    const updatedRows = await supabaseRequest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}&select=id`, {
      method: 'PATCH',
      token,
      body: productToRow(product),
      prefer: 'return=representation'
    });
    const updatedRow = Array.isArray(updatedRows)
      ? updatedRows.find((row) => row.id === productId)
      : (updatedRows && updatedRows.id === productId ? updatedRows : null);
    if (!updatedRow) {
      throw new SupabaseError('No se encontró el producto que intentabas actualizar.', 404, updatedRows);
    }
    productUpdated = true;

    if (product.cost !== undefined && product.cost !== null) {
      failedStage = 'product_costs_upsert';
      await upsertProductCost(productId, product);
    }
    failedStage = 'product_locations_upsert';
    await upsertProductLocation(productId, product, token);
  } catch (error) {
    throw productPersistenceError(error, {
      productId,
      productCreated: false,
      productUpdated,
      outcomeUnknown: productMutationStarted && isUncertainProductWriteError(error),
      failedStage
    });
  }
}

async function updateProductSalesStatusInApi(productId, salesStatus) {
  if (!['disponible','reservado','vendido'].includes(salesStatus)) throw new SupabaseError('Estado comercial no válido.',400,null);
  const token = await requireAccessToken();
  const rows = await supabaseRequest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}&select=id,sales_status`,{method:'PATCH',token,body:{sales_status:salesStatus},prefer:'return=representation'});
  const updated = Array.isArray(rows) ? rows.find((row)=>row.id===productId) : null;
  if (!updated || updated.sales_status!==salesStatus) throw new SupabaseError('Supabase no confirmó el cambio de estado del producto.',409,rows);
  return updated.sales_status;
}

async function deleteProductInApi(productId) {
  const token = await requireAccessToken();
  await supabaseRequest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}`, {
    method: 'DELETE',
    token,
    prefer: 'return=minimal'
  });
}

async function retireFashionProductInApi(productId, reason = 'manual_retirement', existing = null) {
  if (!fashionSchemaAvailable) {
    throw new SupabaseError('No se puede retirar una ficha de moda hasta que el esquema esté disponible.', 409, null);
  }
  const token = await requireAccessToken();
  await supabaseRequest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}`, {
    method: 'PATCH',
    token,
    body: {
      active: false,
      retired_at: existing?.retiredAt || new Date().toISOString(),
      retirement_reason: existing?.retirementReason || reason
    },
    prefer: 'return=minimal'
  });
}

async function importProductsToApi(products) {
  if (containsFashionInventoryData(products)) {
    throw new SupabaseError('La importación JSON actual no puede reconstruir el inventario de moda por talla/color. No se importó ningún producto; usa el editor de moda para conservar sus variantes.', 400, null);
  }
  const token = await requireAccessToken();
  await supabaseRequest('/rest/v1/products', {
    method: 'POST',
    token,
    body: products.map(productToRow),
    prefer: 'return=minimal'
  });
}

/* ------------------------------------------------------------------ */
/* Pedidos                                                             */
/* ------------------------------------------------------------------ */

function mapOrderRow(row) {
  const items = Array.isArray(row.order_items) ? row.order_items : [];
  const seller = row.seller
    ? (Array.isArray(row.seller) ? row.seller[0] : row.seller)
    : null;

  return {
    id: row.id,
    createdAt: row.created_at,
    date: formatDateShort(new Date(row.created_at)),
    status: row.status || 'pendiente',
    orderCode: row.order_code || '',
    clientName: row.client_name || '',
    clientPhone: row.client_phone || '',
    clientAddress: row.client_address || '',
    clientNotes: row.client_notes || '',
    deliveryMethod: row.delivery_method || 'domicilio',
    paymentMethod: row.payment_method || 'efectivo',
    currency: row.currency,
    totalCents: Number(row.total_cents) || 0,
    commissionCents: Number(row.commission_cents) || 0,
    sellerId: row.seller_id || (seller ? seller.id : null),
    sellerCode: row.seller_code || (seller ? seller.referral_code : ''),
    sellerName: seller ? seller.name : '',
    items: items.map((item) => ({
      name: item.name,
      currency: item.currency || row.currency,
      variant: item.variant || null,
      unitPriceCents: Number(item.unit_price_cents) || 0,
      listUnitPriceCents: Number(item.list_unit_price_cents ?? item.unit_price_cents) || 0,
      discountPercent: Number(item.discount_percent) || 0,
      discountCents: Number(item.discount_cents) || 0,
      quantity: Number(item.quantity) || 0,
      costCents: Number(item.cost_cents) || 0,
      commissionPercent: Number(item.commission_percent) || 0,
      commissionType: item.commission_type === 'amount' ? 'amount' : 'percent',
      commissionFixed: (Number(item.commission_fixed_cents) || 0) / 100,
      commissionCents: Number(item.commission_cents) || 0,
      supplier: item.supplier || ''
    }))
  };
}

async function fetchOrdersFromApi(limit = 100) {
  const token = await requireAccessToken();
  let rows;
  try {
    rows = await supabaseRequest(
      `/rest/v1/orders?select=${SUPABASE_ORDER_SELECT}&order=created_at.desc&limit=${Number(limit) || 100}`,
      { token }
    );
  } catch (error) {
    const details = `${error.message || ''} ${JSON.stringify(error.payload || {})}`.toLowerCase();
    if (!/list_unit_price_cents|discount_percent|discount_cents|currency|column .* does not exist/.test(details)
      || /permission denied|not allowed/.test(details)) throw error;
    const legacySelect = [
      'id,created_at,status,client_name,client_phone,client_address,client_notes',
      'total_cents,commission_cents,order_code,delivery_method,payment_method,seller_id,seller_code',
      'seller:profiles(name,referral_code)',
      'order_items(id,name,variant,unit_price_cents,quantity,cost_cents,commission_percent,commission_cents,supplier)'
    ].join(',');
    rows = await supabaseRequest(
      `/rest/v1/orders?select=${legacySelect}&order=created_at.desc&limit=${Number(limit) || 100}`,
      { token }
    );
  }

  return (Array.isArray(rows) ? rows : []).map(mapOrderRow);
}

async function fetchStorePromotionFromApi(options = {}) {
  const includeDisabled = options.includeDisabled === true;
  const scope = options.scope === 'fashion' ? 'fashion' : 'store';
  const promotionId = scope === 'fashion' ? 2 : 1;
  const token = includeDisabled ? await requireAccessToken() : null;
  const rows = await supabaseRequest(`/rest/v1/store_promotions?select=id,enabled,discount_percent,starts_at,ends_at,updated_at&id=eq.${promotionId}&limit=1`, { token });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  return {
    enabled: row.enabled === true,
    discountPercent: Number(row.discount_percent) || 0,
    startsAt: row.starts_at || null,
    endsAt: row.ends_at || null,
    updatedAt: row.updated_at || null
  };
}

async function saveStorePromotionInApi(promotion, scope = 'store') {
  const token = await requireAccessToken();
  const promotionId = scope === 'fashion' ? 2 : 1;
  const rows = await supabaseRequest(`/rest/v1/store_promotions?id=eq.${promotionId}`, {
    method: 'PATCH',
    token,
    body: {
      enabled: promotion.enabled === true,
      discount_percent: Math.max(0, Math.min(100, Number(promotion.discountPercent) || 0)),
      starts_at: promotion.startsAt || null,
      ends_at: promotion.endsAt || null,
      updated_at: new Date().toISOString()
    },
    prefer: 'return=representation'
  });
  const updated = Array.isArray(rows)
    ? rows.find((row) => Number(row.id) === promotionId)
    : (rows && Number(rows.id) === promotionId ? rows : null);
  if (!updated) {
    const section = scope === 'fashion' ? 'Moda' : 'la tienda';
    throw new SupabaseError(
      `No se pudo guardar la promoción de ${section}: la configuración correspondiente no existe en Supabase. No se aplicó ningún cambio.`,
      409,
      rows
    );
  }
  return {
    enabled: updated.enabled === true,
    discountPercent: Number(updated.discount_percent) || 0,
    startsAt: updated.starts_at || null,
    endsAt: updated.ends_at || null,
    updatedAt: updated.updated_at || null
  };
}

async function fetchStoreSettingsFromApi(options = {}) {
  const requireAdminSession = options.requireAdmin === true;
  const token = requireAdminSession ? await requireAccessToken() : null;
  const rows = await supabaseRequest('/rest/v1/store_settings?select=id,allow_pickup,updated_at&id=eq.1&limit=1', { token });
  const row = Array.isArray(rows) ? rows[0] : null;
  return {
    allowPickup: row?.allow_pickup === true,
    updatedAt: row?.updated_at || null
  };
}

async function saveStoreSettingsInApi(settings) {
  const token = await requireAccessToken();
  const rows = await supabaseRequest('/rest/v1/store_settings?id=eq.1', {
    method: 'PATCH',
    token,
    body: {
      allow_pickup: settings.allowPickup === true,
      updated_at: new Date().toISOString()
    },
    prefer: 'return=representation'
  });
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new SupabaseError('No se pudo guardar la configuración. Verifica que tu cuenta tenga permisos de administrador.', 403, rows);
  }
  return {
    allowPickup: rows[0].allow_pickup === true,
    updatedAt: rows[0].updated_at || null
  };
}

async function createOrderInApi(order) {
  const data = await supabaseRequest('/rest/v1/rpc/create_order', {
    method: 'POST',
    body: {
      p_client_name: order.name,
      p_client_phone: order.phone,
      p_client_address: order.deliveryMethod === 'recogida' ? null : (order.address || null),
      p_client_notes: order.notes || null,
      p_delivery_method: order.deliveryMethod || 'domicilio',
      p_seller_code: order.sellerCode || null,
      p_items: order.items
    }
  });

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new SupabaseError('El servidor no devolvió el pedido creado.', 500, data);
  }

  const orderId = typeof data.order_id === 'string' ? data.order_id.trim() : '';
  const hasTotalCents = data.total_cents !== null
    && data.total_cents !== undefined
    && data.total_cents !== '';
  const totalCents = Number(data.total_cents);

  if (!orderId || !hasTotalCents || !Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new SupabaseError(
      'El servidor no devolvió un identificador y un total válidos para el pedido.',
      500,
      data
    );
  }

  return {
    orderId,
    orderCode: data.order_code || '',
    totalCents,
    commissionCents: Number(data.commission_cents) || 0,
    count: Number(data.count) || 0,
    currency: normalizeCurrency(data.currency)
  };
}

async function updateOrderStatusInApi(orderId, status) {
  const token = await requireAccessToken();
  await supabaseRequest(`/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
    method: 'PATCH',
    token,
    body: { status },
    prefer: 'return=minimal'
  });
}

async function deleteOrderInApi(orderId) {
  const token = await requireAccessToken();
  await supabaseRequest(`/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    token,
    prefer: 'return=minimal'
  });
}

/* ------------------------------------------------------------------ */
/* Auditoría                                                           */
/* ------------------------------------------------------------------ */

async function fetchAuditFromApi(limit = 150) {
  const token = await requireAccessToken();
  const rows = await supabaseRequest(
    `/rest/v1/audit_logs?select=id,created_at,user_label,action&order=created_at.desc&limit=${Number(limit) || 150}`,
    { token }
  );

  return (Array.isArray(rows) ? rows : []).map((row) => ({
    id: row.id,
    date: formatDateShort(new Date(row.created_at)),
    user: row.user_label || 'Sistema',
    action: row.action || ''
  }));
}

async function logAudit(action) {
  try {
    const token = await getAccessToken();
    if (!token) return;

    const session = readSupabaseSession();
    const label = (session && session.user && session.user.email) || 'Staff';

    await supabaseRequest('/rest/v1/audit_logs', {
      method: 'POST',
      token,
      body: { user_label: label, action: String(action) },
      prefer: 'return=minimal'
    });
  } catch (error) {
    console.warn('[audit] No se pudo registrar el evento:', error);
  }
}

async function deleteAuditFromApi() {
  const token = await requireAccessToken();
  await supabaseRequest('/rest/v1/audit_logs?id=gt.0', {
    method: 'DELETE',
    token,
    prefer: 'return=minimal'
  });
}
