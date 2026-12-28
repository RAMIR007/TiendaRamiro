(function () {
  'use strict';

  const RESERVATION_STORAGE_KEY = 'ramirox-market-cart-reservation-v1';
  const RESERVATION_TTL_MS = 20 * 60 * 1000;
  let reservationToken = null;
  let reservationExpiresAt = 0;
  let reservationBusy = false;
  let reservationQueue = Promise.resolve();
  let reservationTimer = null;
  let commerceAccess = { is_owner: false, can_view_financials: false, can_view_statistics: false };
  let commerceAccessPromise = null;

  const baseAddToCart = window.addToCart;
  const baseUpdateCartItemQty = window.updateCartItemQty;
  const baseRemoveFromCart = window.removeFromCart;
  const baseClearCart = window.clearCart;
  const baseFetchProductsFromApi = window.fetchProductsFromApi;
  const baseRenderCatalog = window.renderCatalog;
  const baseGetCachedProducts = window.getCachedProducts;
  const baseCreateProductInApi = window.createProductInApi;
  const baseUpdateProductInApi = window.updateProductInApi;
  const baseRenderAdminTable = window.renderAdminTable;
  const baseRenderOrdersHistory = window.renderOrdersHistory;
  const baseRenderAdminOverview = window.renderAdminOverview;
  const baseRenderReports = window.renderReports;
  const baseApplyRolePermissions = window.applyRolePermissions;
  const baseLoadStoreSettings = window.loadStoreSettings;
  const baseLoadOrders = window.loadOrders;

  function makeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
      .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  }

  function readReservationState() {
    try {
      const value = JSON.parse(sessionStorage.getItem(RESERVATION_STORAGE_KEY) || 'null');
      if (value && typeof value.token === 'string' && Number.isFinite(Number(value.expiresAt))) {
        reservationToken = value.token;
        reservationExpiresAt = Number(value.expiresAt);
      }
    } catch (_) {
      reservationToken = null;
      reservationExpiresAt = 0;
    }
  }

  function persistReservationState() {
    try {
      if (!reservationToken || !reservationExpiresAt) {
        sessionStorage.removeItem(RESERVATION_STORAGE_KEY);
      } else {
        sessionStorage.setItem(RESERVATION_STORAGE_KEY, JSON.stringify({
          token: reservationToken,
          expiresAt: reservationExpiresAt
        }));
      }
    } catch (_) {
      // The in-memory reservation remains valid for the current tab.
    }
  }

  function hasCartContext() {
    return typeof cart !== 'undefined' && Array.isArray(cart);
  }

  function cartReservationPayload() {
    return cart.map((item) => {
      const line = { product_id: item.id, quantity: item.quantity };
      if (item.variantId) line.variant_id = item.variantId;
      return line;
    });
  }

  async function callPublicRpc(name, body) {
    return supabaseRequest('/rest/v1/rpc/' + name, {
      method: 'POST',
      body: body || {},
      timeoutMs: 10000
    });
  }

  async function releaseReservation(token) {
    if (!token) return;
    try {
      await callPublicRpc('release_cart_reservation', { p_reservation_token: token });
    } catch (error) {
      console.warn('[cart-reservation] No se pudo liberar inmediatamente; la reserva caducará en el servidor.', error);
    }
  }

  function clearReservationState() {
    reservationToken = null;
    reservationExpiresAt = 0;
    persistReservationState();
    renderReservationCountdown();
  }

  async function syncCartReservation() {
    if (!hasCartContext() || cart.length === 0) {
      const oldToken = reservationToken;
      clearReservationState();
      await releaseReservation(oldToken);
      return null;
    }

    if (reservationToken && reservationExpiresAt <= Date.now()) {
      throw new Error('La reserva de 20 minutos venció. El carrito se ha liberado; vuelve a añadir los productos.');
    }

    if (!reservationToken) reservationToken = makeUuid();

    const result = await callPublicRpc('reserve_cart', {
      p_reservation_token: reservationToken,
      p_items: cartReservationPayload()
    });
    const expiry = result && Date.parse(result.expires_at);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) {
      throw new Error('El servidor no confirmó una reserva vigente. Inténtalo de nuevo.');
    }
    reservationExpiresAt = expiry;
    persistReservationState();
    renderReservationCountdown();
    return result;
  }

  function renderReservationCountdown() {
    let node = document.getElementById('cartReservationCountdown');
    const footer = document.querySelector('.cart-drawer-footer');
    if (!node && footer) {
      node = document.createElement('p');
      node.id = 'cartReservationCountdown';
      node.className = 'cart-reservation-countdown';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      const checkout = document.getElementById('checkoutBtn');
      footer.insertBefore(node, checkout || footer.firstChild);
    }
    if (!node) return;
    if (!hasCartContext() || !reservationToken || !reservationExpiresAt || !cart.length) {
      node.hidden = true;
      node.textContent = '';
      return;
    }
    const remaining = Math.max(0, reservationExpiresAt - Date.now());
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    node.hidden = false;
    node.textContent = remaining > 0
      ? 'Reserva activa: ' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0') + ' restantes. Al completar el pedido, se mantiene mientras coordinamos la entrega.'
      : 'La reserva venció. Estamos liberando los artículos.';
  }

  async function expireCartReservation() {
    if (!reservationToken && (!hasCartContext() || !cart.length)) return;
    const oldToken = reservationToken;
    clearReservationState();
    if (typeof baseClearCart === 'function') baseClearCart();
    await releaseReservation(oldToken);
    if (typeof showToast === 'function') {
      showToast('La reserva de 20 minutos venció. Los artículos se liberaron; puedes volver a reservarlos.');
    }
  }

  function queueReservationMutation(before) {
    reservationBusy = true;
    reservationQueue = reservationQueue
      .then(() => syncCartReservation())
      .then(() => {
        if (typeof showToast === 'function' && cart.length) showToast('Reserva confirmada durante 20 minutos.');
      })
      .catch((error) => {
        cart = before;
        if (typeof saveCart === 'function') saveCart();
        if (typeof showToast === 'function') showToast(error.message || 'No se pudo reservar el carrito.');
      })
      .finally(() => {
        reservationBusy = false;
        renderReservationCountdown();
      });
    return reservationQueue;
  }

  function snapshotCart() {
    return Array.isArray(cart) ? cart.map((item) => ({ ...item })) : [];
  }

  if (typeof baseAddToCart === 'function') {
    window.addToCart = function () {
      if (reservationBusy) {
        showToast('Estamos confirmando tu reserva. Espera un momento.');
        return false;
      }
      const before = snapshotCart();
      const originalToast = window.showToast;
      if (typeof originalToast === 'function') {
        window.showToast = function (message) {
          if (String(message || '').startsWith('Añadido al carrito:')) return;
          return originalToast.apply(this, arguments);
        };
      }
      let result;
      try {
        result = baseAddToCart.apply(this, arguments);
      } finally {
        if (typeof originalToast === 'function') window.showToast = originalToast;
      }
      if (result) queueReservationMutation(before);
      return result;
    };
  }

  if (typeof baseUpdateCartItemQty === 'function') {
    window.updateCartItemQty = function () {
      if (reservationBusy) return;
      const before = snapshotCart();
      const currentRemove = window.removeFromCart;
      window.removeFromCart = baseRemoveFromCart;
      try {
        baseUpdateCartItemQty.apply(this, arguments);
      } finally {
        window.removeFromCart = currentRemove;
      }
      if (JSON.stringify(before) !== JSON.stringify(cart)) queueReservationMutation(before);
    };
  }

  if (typeof baseRemoveFromCart === 'function') {
    window.removeFromCart = function () {
      if (reservationBusy) return;
      const before = snapshotCart();
      baseRemoveFromCart.apply(this, arguments);
      if (JSON.stringify(before) !== JSON.stringify(cart)) queueReservationMutation(before);
    };
  }

  if (typeof baseClearCart === 'function') {
    window.clearCart = function () {
      const oldToken = reservationToken;
      clearReservationState();
      baseClearCart.apply(this, arguments);
      releaseReservation(oldToken);
    };
  }

  // El checkout solo puede crear pedidos con una reserva de servidor vigente.
  window.createOrderInApi = async function (order) {
    await reservationQueue;
    if (!reservationToken || reservationExpiresAt <= Date.now()) {
      await expireCartReservation();
      throw new Error('La reserva venció. Vuelve a añadir los artículos para iniciar una nueva reserva de 20 minutos.');
    }
    const token = reservationToken;
    try {
      const data = await callPublicRpc('create_order_reserved', {
        p_client_name: order.name,
        p_client_phone: order.phone,
        p_client_address: order.deliveryMethod === 'recogida' ? null : (order.address || null),
        p_client_notes: order.notes || null,
        p_delivery_method: order.deliveryMethod || 'domicilio',
        p_seller_code: order.sellerCode || null,
        p_items: order.items,
        p_reservation_token: token,
        p_client_email: order.email || null
      });
      const orderId = data && typeof data.order_id === 'string' ? data.order_id.trim() : '';
      const totalCents = Number(data && data.total_cents);
      if (!orderId || !Number.isSafeInteger(totalCents) || totalCents < 0) {
        throw new Error('El servidor no confirmó el pedido con datos válidos.');
      }
      clearReservationState();
      return {
        orderId,
        orderCode: data.order_code || '',
        totalCents,
        commissionCents: Number(data.commission_cents) || 0,
        count: Number(data.count) || 0,
        currency: normalizeCurrency(data.currency)
      };
    } catch (error) {
      if (/venci[oó]|reserva.*activa/i.test(String(error && error.message || ''))) {
        await expireCartReservation();
      }
      throw error;
    }
  };

  // Los productos vendidos se consultan públicamente aunque ya no estén activos.
  window.fetchProductsFromApi = async function (options) {
    const settings = options || {};
    if (settings.includeInactive) return baseFetchProductsFromApi(settings);
    const rows = await supabaseRequest(
      '/rest/v1/products?select=' + SUPABASE_PRODUCT_SELECT + ',' + SUPABASE_FASHION_PUBLIC_FIELDS
        + '&order=created_at.desc&or=(active.eq.true,sales_status.eq.reservado,sales_status.eq.vendido)',
      { timeoutMs: 8000 }
    );
    return (Array.isArray(rows) ? rows : [])
      .map((row) => mapProductRow(row, false))
      .filter((product) => product && (product.salesStatus === 'vendido'
        || !(product.inventoryPolicy === 'unique_lot' && product.stock <= 0)));
  };

  function matchesSoldCatalogFilters(product) {
    if (currentCategory === 'moda' && !isFashionProduct(product)) return false;
    if (currentCategory !== 'all' && currentCategory !== 'moda' && product.category !== currentCategory) return false;
    if (typeof productMatchesFashionFilters === 'function' && !productMatchesFashionFilters(product)) return false;
    const query = String(searchQuery || '').toLowerCase();
    if (!query) return true;
    const attrs = [product.brand || '', product.condition || '', product.fashionType || '',
      ...(product.variants || []), ...(product.inventoryVariants || []).map((item) => item.label || item.color || '')];
    return [product.name, product.description, getCategoryLabel(product.category), ...attrs]
      .join(' ').toLowerCase().includes(query);
  }

  function renderReservedCatalog() {
    const productGrid = document.getElementById('productsGrid');
    if (!productGrid) return;
    let section = document.getElementById('reservedProductsSection');
    if (!section) {
      section = document.createElement('section');
      section.id = 'reservedProductsSection';
      section.className = 'sold-products-section reserved-products-section';
      section.innerHTML = '<div class="sold-products-heading"><div><h2>Productos reservados</h2><p>Artículos comprometidos en pedidos pendientes de entrega o reservados por administración. No admiten nuevos pedidos.</p></div></div><div id="reservedProductsGrid" class="products-grid"></div>';
      productGrid.insertAdjacentElement('afterend', section);
    }
    const grid = document.getElementById('reservedProductsGrid');
    const reserved = getCachedProducts().filter((product) => product.salesStatus === 'reservado' && matchesSoldCatalogFilters(product));
    section.hidden = reserved.length === 0;
    if (grid) grid.innerHTML = reserved.map(renderProductCard).join('');
  }

(function () {
  'use strict';

  const RESERVATION_STORAGE_KEY = 'ramirox-market-cart-reservation-v1';
  const RESERVATION_TTL_MS = 20 * 60 * 1000;
  let reservationToken = null;
  let reservationExpiresAt = 0;
  let reservationBusy = false;
  let reservationQueue = Promise.resolve();
  let reservationTimer = null;
  let commerceAccess = { is_owner: false, can_view_financials: false, can_view_statistics: false };
  let commerceAccessPromise = null;

  const baseAddToCart = window.addToCart;
  const baseUpdateCartItemQty = window.updateCartItemQty;
  const baseRemoveFromCart = window.removeFromCart;
  const baseClearCart = window.clearCart;
  const baseFetchProductsFromApi = window.fetchProductsFromApi;
  const baseRenderCatalog = window.renderCatalog;
  const baseGetCachedProducts = window.getCachedProducts;
  const baseCreateProductInApi = window.createProductInApi;
  const baseUpdateProductInApi = window.updateProductInApi;
  const baseRenderAdminTable = window.renderAdminTable;
  const baseRenderOrdersHistory = window.renderOrdersHistory;
  const baseRenderAdminOverview = window.renderAdminOverview;
  const baseRenderReports = window.renderReports;
  const baseApplyRolePermissions = window.applyRolePermissions;
  const baseLoadStoreSettings = window.loadStoreSettings;
  const baseLoadOrders = window.loadOrders;

  function makeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
      .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  }

  function readReservationState() {
    try {
      const value = JSON.parse(sessionStorage.getItem(RESERVATION_STORAGE_KEY) || 'null');
      if (value && typeof value.token === 'string' && Number.isFinite(Number(value.expiresAt))) {
        reservationToken = value.token;
        reservationExpiresAt = Number(value.expiresAt);
      }
    } catch (_) {
      reservationToken = null;
      reservationExpiresAt = 0;
    }
  }

  function persistReservationState() {
    try {
      if (!reservationToken || !reservationExpiresAt) {
        sessionStorage.removeItem(RESERVATION_STORAGE_KEY);
      } else {
        sessionStorage.setItem(RESERVATION_STORAGE_KEY, JSON.stringify({
          token: reservationToken,
          expiresAt: reservationExpiresAt
        }));
      }
    } catch (_) {
      // The in-memory reservation remains valid for the current tab.
    }
  }

  function hasCartContext() {
    return typeof cart !== 'undefined' && Array.isArray(cart);
  }

  function cartReservationPayload() {
    return cart.map((item) => {
      const line = { product_id: item.id, quantity: item.quantity };
      if (item.variantId) line.variant_id = item.variantId;
      return line;
    });
  }

  async function callPublicRpc(name, body) {
    return supabaseRequest('/rest/v1/rpc/' + name, {
      method: 'POST',
      body: body || {},
      timeoutMs: 10000
    });
  }

  async function releaseReservation(token) {
    if (!token) return;
    try {
      await callPublicRpc('release_cart_reservation', { p_reservation_token: token });
    } catch (error) {
      console.warn('[cart-reservation] No se pudo liberar inmediatamente; la reserva caducará en el servidor.', error);
    }
  }

  function clearReservationState() {
    reservationToken = null;
    reservationExpiresAt = 0;
    persistReservationState();
    renderReservationCountdown();
  }

  async function syncCartReservation() {
    if (!hasCartContext() || cart.length === 0) {
      const oldToken = reservationToken;
      clearReservationState();
      await releaseReservation(oldToken);
      return null;
    }

    if (reservationToken && reservationExpiresAt <= Date.now()) {
      throw new Error('La reserva de 20 minutos venció. El carrito se ha liberado; vuelve a añadir los productos.');
    }

    if (!reservationToken) reservationToken = makeUuid();

    const result = await callPublicRpc('reserve_cart', {
      p_reservation_token: reservationToken,
      p_items: cartReservationPayload()
    });
    const expiry = result && Date.parse(result.expires_at);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) {
      throw new Error('El servidor no confirmó una reserva vigente. Inténtalo de nuevo.');
    }
    reservationExpiresAt = expiry;
    persistReservationState();
    renderReservationCountdown();
    return result;
  }

  function renderReservationCountdown() {
    let node = document.getElementById('cartReservationCountdown');
    const footer = document.querySelector('.cart-drawer-footer');
    if (!node && footer) {
      node = document.createElement('p');
      node.id = 'cartReservationCountdown';
      node.className = 'cart-reservation-countdown';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      const checkout = document.getElementById('checkoutBtn');
      footer.insertBefore(node, checkout || footer.firstChild);
    }
    if (!node) return;
    if (!hasCartContext() || !reservationToken || !reservationExpiresAt || !cart.length) {
      node.hidden = true;
      node.textContent = '';
      return;
    }
    const remaining = Math.max(0, reservationExpiresAt - Date.now());
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    node.hidden = false;
    node.textContent = remaining > 0
      ? 'Reserva activa: ' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0') + ' restantes. Al completar el pedido, se mantiene mientras coordinamos la entrega.'
      : 'La reserva venció. Estamos liberando los artículos.';
  }

  async function expireCartReservation() {
    if (!reservationToken && (!hasCartContext() || !cart.length)) return;
    const oldToken = reservationToken;
    clearReservationState();
    if (typeof baseClearCart === 'function') baseClearCart();
    await releaseReservation(oldToken);
    if (typeof showToast === 'function') {
      showToast('La reserva de 20 minutos venció. Los artículos se liberaron; puedes volver a reservarlos.');
    }
  }

  function queueReservationMutation(before) {
    reservationBusy = true;
    reservationQueue = reservationQueue
      .then(() => syncCartReservation())
      .then(() => {
        if (typeof showToast === 'function' && cart.length) showToast('Reserva confirmada durante 20 minutos.');
      })
      .catch((error) => {
        cart = before;
        if (typeof saveCart === 'function') saveCart();
        if (typeof showToast === 'function') showToast(error.message || 'No se pudo reservar el carrito.');
      })
      .finally(() => {
        reservationBusy = false;
        renderReservationCountdown();
      });
    return reservationQueue;
  }

  function snapshotCart() {
    return Array.isArray(cart) ? cart.map((item) => ({ ...item })) : [];
  }

  if (typeof baseAddToCart === 'function') {
    window.addToCart = function () {
      if (reservationBusy) {
        showToast('Estamos confirmando tu reserva. Espera un momento.');
        return false;
      }
      const before = snapshotCart();
      const originalToast = window.showToast;
      if (typeof originalToast === 'function') {
        window.showToast = function (message) {
          if (String(message || '').startsWith('Añadido al carrito:')) return;
          return originalToast.apply(this, arguments);
        };
      }
      let result;
      try {
        result = baseAddToCart.apply(this, arguments);
      } finally {
        if (typeof originalToast === 'function') window.showToast = originalToast;
      }
      if (result) queueReservationMutation(before);
      return result;
    };
  }

  if (typeof baseUpdateCartItemQty === 'function') {
    window.updateCartItemQty = function () {
      if (reservationBusy) return;
      const before = snapshotCart();
      const currentRemove = window.removeFromCart;
      window.removeFromCart = baseRemoveFromCart;
      try {
        baseUpdateCartItemQty.apply(this, arguments);
      } finally {
        window.removeFromCart = currentRemove;
      }
      if (JSON.stringify(before) !== JSON.stringify(cart)) queueReservationMutation(before);
    };
  }

  if (typeof baseRemoveFromCart === 'function') {
    window.removeFromCart = function () {
      if (reservationBusy) return;
      const before = snapshotCart();
      baseRemoveFromCart.apply(this, arguments);
      if (JSON.stringify(before) !== JSON.stringify(cart)) queueReservationMutation(before);
    };
  }

  if (typeof baseClearCart === 'function') {
    window.clearCart = function () {
      const oldToken = reservationToken;
      clearReservationState();
      baseClearCart.apply(this, arguments);
      releaseReservation(oldToken);
    };
  }

  // El checkout solo puede crear pedidos con una reserva de servidor vigente.
  window.createOrderInApi = async function (order) {
    await reservationQueue;
    if (!reservationToken || reservationExpiresAt <= Date.now()) {
      await expireCartReservation();
      throw new Error('La reserva venció. Vuelve a añadir los artículos para iniciar una nueva reserva de 20 minutos.');
    }
    const token = reservationToken;
    try {
      const data = await callPublicRpc('create_order_reserved', {
        p_client_name: order.name,
        p_client_phone: order.phone,
        p_client_address: order.deliveryMethod === 'recogida' ? null : (order.address || null),
        p_client_notes: order.notes || null,
        p_delivery_method: order.deliveryMethod || 'domicilio',
        p_seller_code: order.sellerCode || null,
        p_items: order.items,
        p_reservation_token: token,
        p_client_email: null
      });
      const orderId = data && typeof data.order_id === 'string' ? data.order_id.trim() : '';
      const totalCents = Number(data && data.total_cents);
      if (!orderId || !Number.isSafeInteger(totalCents) || totalCents < 0) {
        throw new Error('El servidor no confirmó el pedido con datos válidos.');
      }
      clearReservationState();
      return {
        orderId,
        orderCode: data.order_code || '',
        totalCents,
        commissionCents: Number(data.commission_cents) || 0,
        count: Number(data.count) || 0,
        currency: normalizeCurrency(data.currency)
      };
    } catch (error) {
      if (/venci[oó]|reserva.*activa/i.test(String(error && error.message || ''))) {
        await expireCartReservation();
      }
      throw error;
    }
  };

  // Los productos vendidos se consultan públicamente aunque ya no estén activos.
  window.fetchProductsFromApi = async function (options) {
    const settings = options || {};
    if (settings.includeInactive) return baseFetchProductsFromApi(settings);
    const rows = await supabaseRequest(
      '/rest/v1/products?select=' + SUPABASE_PRODUCT_SELECT + ',' + SUPABASE_FASHION_PUBLIC_FIELDS
        + '&order=created_at.desc&or=(active.eq.true,sales_status.eq.reservado,sales_status.eq.vendido)',
      { timeoutMs: 8000 }
    );
    return (Array.isArray(rows) ? rows : [])
      .map((row) => mapProductRow(row, false))
      .filter((product) => product && (product.salesStatus === 'vendido'
        || !(product.inventoryPolicy === 'unique_lot' && product.stock <= 0)));
  };

  function matchesSoldCatalogFilters(product) {
    if (currentCategory === 'moda' && !isFashionProduct(product)) return false;
    if (currentCategory !== 'all' && currentCategory !== 'moda' && product.category !== currentCategory) return false;
    if (typeof productMatchesFashionFilters === 'function' && !productMatchesFashionFilters(product)) return false;
    const query = String(searchQuery || '').toLowerCase();
    if (!query) return true;
    const attrs = [product.brand || '', product.condition || '', product.fashionType || '',
      ...(product.variants || []), ...(product.inventoryVariants || []).map((item) => item.label || item.color || '')];
    return [product.name, product.description, getCategoryLabel(product.category), ...attrs]
      .join(' ').toLowerCase().includes(query);
  }

  function renderReservedCatalog() {
    const productGrid = document.getElementById('productsGrid');
    if (!productGrid) return;
    let section = document.getElementById('reservedProductsSection');
    if (!section) {
      section = document.createElement('section');
      section.id = 'reservedProductsSection';
      section.className = 'sold-products-section reserved-products-section';
      section.innerHTML = '<div class="sold-products-heading"><div><h2>Productos reservados</h2><p>Artículos comprometidos en pedidos pendientes de entrega o reservados por administración. No admiten nuevos pedidos.</p></div></div><div id="reservedProductsGrid" class="products-grid"></div>';
      const anchor = document.getElementById('reservedProductsSection') || productGrid;
      anchor.insertAdjacentElement('afterend', section);
    }
    const grid = document.getElementById('reservedProductsGrid');
    const reserved = getCachedProducts().filter((product) => product.salesStatus === 'reservado' && matchesSoldCatalogFilters(product));
    section.hidden = reserved.length === 0;
    if (grid) grid.innerHTML = reserved.map(renderProductCard).join('');
  }

  function renderSoldCatalog() {
    const productGrid = document.getElementById('productsGrid');
    if (!productGrid) return;
    let section = document.getElementById('soldProductsSection');
    if (!section) {
      section = document.createElement('section');
      section.id = 'soldProductsSection';
      section.className = 'sold-products-section';
      section.innerHTML = '<div class="sold-products-heading"><div><h2>Productos vendidos</h2><p>Artículos que ya encontraron comprador. Se muestran como referencia y no admiten pedidos.</p></div></div><div id="soldProductsGrid" class="products-grid"></div>';
      productGrid.insertAdjacentElement('afterend', section);
    }
    const grid = document.getElementById('soldProductsGrid');
    const sold = getCachedProducts().filter((product) => product.salesStatus === 'vendido' && matchesSoldCatalogFilters(product));
    section.hidden = sold.length === 0;
    if (grid) grid.innerHTML = sold.map(renderProductCard).join('');
  }

  if (typeof baseRenderCatalog === 'function') {
    window.renderCatalog = function () {
      const originalGetter = window.getCachedProducts;
      if (typeof baseGetCachedProducts === 'function') {
        window.getCachedProducts = function () {
          return baseGetCachedProducts().filter((product) => product.salesStatus !== 'vendido' && product.salesStatus !== 'reservado');
        };
      }
      try {
        baseRenderCatalog.apply(this, arguments);
      } finally {
        if (originalGetter) window.getCachedProducts = originalGetter;
      }
      renderReservedCatalog();
      renderSoldCatalog();
    };
  }

  function injectCommerceStyles() {
    if (document.getElementById('commerceEnhancementsStyles')) return;
    const style = document.createElement('style');
    style.id = 'commerceEnhancementsStyles';
    style.textContent = [
      '.cart-reservation-countdown{margin:0 0 10px;padding:10px 12px;border-radius:10px;background:#f1f5f9;color:#172033;font-size:.88rem;line-height:1.45}',
      '.sold-products-section{margin:42px 0 10px;padding-top:28px;border-top:1px solid #d8dee8}',
      '.reserved-products-section{margin-top:32px}',
      '.sold-products-heading{margin-bottom:16px}',
      '.sold-products-heading h2{margin:0 0 6px;font-size:1.35rem}',
      '.sold-products-heading p{margin:0;color:#667085;font-size:.92rem}',
      '.sold-products-section .product-card{opacity:.9}',
      '.admin-financial-access{margin-top:24px;padding:20px;border:1px solid #d8dee8;border-radius:14px;background:#fff}',
      '.admin-financial-access h3{margin-top:0}',
      '.admin-financial-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 0;border-top:1px solid #edf0f4}',
      '.admin-financial-row label{display:flex;align-items:center;gap:10px;font-weight:600}',
      '.order-financial-summary{display:flex;flex-wrap:wrap;gap:10px 18px;margin-top:12px;padding:12px;border-radius:10px;background:#f5f7fa;font-size:.9rem}',
      '.order-financial-summary strong{font-variant-numeric:tabular-nums}'
    ].join('\n');
    document.head.appendChild(style);
  }

  // Acceso financiero del administrador adicional. Los permisos se comprueban
  // en Supabase; ocultar campos solo mejora la interfaz, no sustituye RLS.
  async function loadCommerceAccess(force) {
    if (typeof currentUser === 'undefined' || !currentUser || currentUser.role !== 'admin') {
      commerceAccess = { is_owner: false, can_view_financials: false, can_view_statistics: false };
      return commerceAccess;
    }
    if (commerceAccessPromise && !force) return commerceAccessPromise;
    commerceAccessPromise = (async function () {
      const token = await requireAccessToken();
      const result = await supabaseRequest('/rest/v1/rpc/get_my_commerce_access', {
        method: 'POST', token, body: {}, timeoutMs: 8000
      });
      commerceAccess = {
        is_owner: result && result.is_owner === true,
        can_view_financials: result && result.can_view_financials === true,
        can_view_statistics: result && result.can_view_statistics === true
      };
      return commerceAccess;
    })().catch((error) => {
      console.error('[commerce-access]', error);
      commerceAccess = { is_owner: false, can_view_financials: false, can_view_statistics: false };
      return commerceAccess;
    }).finally(() => {
      commerceAccessPromise = null;
      applyCommerceVisibility();
    });
    return commerceAccessPromise;
  }

  function applyCommerceVisibility() {
    const hasFinancials = commerceAccess.can_view_financials === true;
    const isOwner = commerceAccess.is_owner === true;

    const costSection = document.getElementById('pCost')?.closest('.form-section');
    if (costSection) {
      costSection.hidden = !hasFinancials;
      costSection.querySelectorAll('input,select,textarea').forEach((field) => { field.disabled = hasFinancials && !isOwner; });
    }

    document.querySelectorAll('#adminTableBody td[data-label="Proveedor"], #adminTableBody td[data-label="Costo"], #adminTableBody td[data-label="Margen"]').forEach((cell) => {
      cell.hidden = !hasFinancials;
    });
    document.querySelectorAll('table thead th').forEach((cell) => {
      const label = String(cell.textContent || '').trim().toLowerCase();
      if (label === 'proveedor' || label === 'costo' || label === 'margen') cell.hidden = !hasFinancials;
    });

    const overview = document.querySelector('.admin-overview');
    if (overview) overview.hidden = !commerceAccess.can_view_statistics;
    const adminAdditional = typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'admin' && !isOwner;
    ['ordersTotalAmount', 'ordersCommissionAmount'].forEach((id) => {
      const summary = document.getElementById(id)?.closest('.panel-total');
      if (summary) summary.hidden = adminAdditional;
    });
    const reportsButton = document.getElementById('tabBtnReports');
    const reportsPanel = document.getElementById('tabContentReports');
    if (reportsButton) reportsButton.hidden = !commerceAccess.can_view_statistics;
    if (reportsPanel && !commerceAccess.can_view_statistics) reportsPanel.hidden = true;

    renderAdminFinancialAccessPanel();
  }

  async function renderAdminFinancialAccessPanel() {
    const settings = document.getElementById('tabContentSettings');
    if (!settings) return;
    let panel = document.getElementById('adminFinancialAccessPanel');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'adminFinancialAccessPanel';
      panel.className = 'admin-financial-access';
      panel.innerHTML = '<h3>Permisos de administradores</h3><p class="form-hint">Los administradores nuevos comienzan sin acceso a costos ni ganancias. Solo el administrador general puede habilitar este permiso.</p><div id="adminFinancialAccessRows">Cargando administradores…</div>';
      settings.appendChild(panel);
    }
    panel.hidden = !commerceAccess.is_owner;
    if (!commerceAccess.is_owner) return;
    const target = document.getElementById('adminFinancialAccessRows');
    if (!target || panel.dataset.loaded === 'true') return;
    target.textContent = 'Consultando administradores…';
    try {
      const token = await requireAccessToken();
      const rows = await supabaseRequest('/rest/v1/rpc/get_admin_financial_permissions', {
        method: 'POST', token, body: {}, timeoutMs: 8000
      });
      const admins = Array.isArray(rows) ? rows : [];
      target.innerHTML = admins.length ? admins.map((admin) => {
        const userId = escapeHtml(admin.user_id);
        const name = escapeHtml(admin.name || 'Administrador');
        return '<div class="admin-financial-row"><span>' + name + '</span><label><input type="checkbox" data-financial-user="' + userId + '"' + (admin.can_view_financials ? ' checked' : '') + '> Ver costos y ganancias</label></div>';
      }).join('') : '<p>No hay otros administradores registrados. Los futuros administradores aparecerán aquí con el permiso desactivado.</p>';
      panel.dataset.loaded = 'true';
    } catch (error) {
      target.textContent = error.message || 'No se pudieron cargar los permisos.';
    }
  }

  async function saveAdminFinancialPermission(userId, enabled, checkbox) {
    const before = !enabled;
    checkbox.disabled = true;
    try {
      const token = await requireAccessToken();
      await supabaseRequest('/rest/v1/rpc/set_admin_financial_permission', {
        method: 'POST',
        token,
        body: { p_user_id: userId, p_can_view_financials: enabled },
        timeoutMs: 8000
      });
      const panel = document.getElementById('adminFinancialAccessPanel');
      if (panel) panel.dataset.loaded = 'false';
      await renderAdminFinancialAccessPanel();
      showToast(enabled ? 'Acceso financiero habilitado.' : 'Acceso financiero deshabilitado.');
      if (typeof logAudit === 'function') await logAudit('Actualizó permisos financieros de un administrador');
    } catch (error) {
      checkbox.checked = before;
      showToast(error.message || 'No se pudo guardar el permiso.');
    } finally {
      checkbox.disabled = false;
    }
  }

  document.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-financial-user]');
    if (!checkbox) return;
    if (!commerceAccess.is_owner) {
      checkbox.checked = false;
      showToast('Solo el administrador general puede modificar estos permisos.');
      return;
    }
    saveAdminFinancialPermission(checkbox.dataset.financialUser, checkbox.checked, checkbox);
  });

  if (typeof baseFetchProductsFromApi === 'function') {
    window.fetchProductsFromApi = async function (options) {
      const settings = options || {};
      if (settings.includeInactive) return baseFetchProductsFromApi(settings);
      const rows = await supabaseRequest(
        '/rest/v1/products?select=' + SUPABASE_PRODUCT_SELECT + ',' + SUPABASE_FASHION_PUBLIC_FIELDS
          + '&order=created_at.desc&or=(active.eq.true,sales_status.eq.reservado,sales_status.eq.vendido)',
        { timeoutMs: 8000 }
      );
      return (Array.isArray(rows) ? rows : [])
        .map((row) => mapProductRow(row, false))
        .filter((product) => product && (product.salesStatus === 'vendido'
          || !(product.inventoryPolicy === 'unique_lot' && product.stock <= 0)));
    };
  }

  if (typeof baseCreateProductInApi === 'function') {
    window.createProductInApi = function (product) {
      if (commerceAccess.is_owner) return baseCreateProductInApi(product);
      const safe = { ...product };
      delete safe.cost;
      delete safe.commissionType;
      delete safe.commissionPercent;
      delete safe.commissionFixed;
      return baseCreateProductInApi(safe);
    };
  }

  if (typeof baseUpdateProductInApi === 'function') {
    window.updateProductInApi = function (productId, product) {
      if (commerceAccess.is_owner) return baseUpdateProductInApi(productId, product);
      const safe = { ...product };
      delete safe.cost;
      delete safe.commissionType;
      delete safe.commissionPercent;
      delete safe.commissionFixed;
      return baseUpdateProductInApi(productId, safe);
    };
  }

  if (typeof baseRenderAdminTable === 'function') {
    window.renderAdminTable = function () {
      baseRenderAdminTable.apply(this, arguments);
      applyCommerceVisibility();
    };
  }

  if (typeof baseRenderOrdersHistory === 'function') {
    window.renderOrdersHistory = function () {
      baseRenderOrdersHistory.apply(this, arguments);
      const cards = document.querySelectorAll('#ordersListContainer .order-card');
      cards.forEach((card, index) => {
        const order = Array.isArray(ordersCache) ? ordersCache[index] : null;
        const deleteButton = card.querySelector('[data-action="delete-order"]');
        if (deleteButton && (!order || order.status !== 'cancelado')) deleteButton.hidden = true;
        const statusSelect = card.querySelector('.order-status-select');
        if (statusSelect && order && ['entregado', 'cancelado'].includes(order.status)) statusSelect.disabled = true;
      });
      if (typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'staff') {
        cards.forEach((card) => {
          const commission = card.querySelector('.order-commission');
          if (commission) commission.textContent = commission.textContent.replace(/^Comisión:/, 'Tu comisión:');
        });
      }
      if (!commerceAccess.can_view_financials) return;
      cards.forEach((card, index) => {
        const order = Array.isArray(ordersCache) ? ordersCache[index] : null;
        if (!order || card.querySelector('.order-financial-summary')) return;
        const costCents = order.items.reduce((sum, item) => sum + (Number(item.costCents) || 0) * item.quantity, 0);
        const profitCents = order.totalCents - costCents - order.commissionCents;
        const summary = document.createElement('div');
        summary.className = 'order-financial-summary';
        summary.innerHTML = '<span>Costo: <strong>' + escapeHtml(formatCents(costCents, order.currency)) + '</strong></span>'
          + '<span>Comisiones: <strong>' + escapeHtml(formatCents(order.commissionCents, order.currency)) + '</strong></span>'
          + '<span>Ganancia estimada: <strong>' + escapeHtml(formatCents(profitCents, order.currency)) + '</strong></span>';
        card.appendChild(summary);
      });
    };
  }

  if (typeof baseRenderAdminOverview === 'function') {
    window.renderAdminOverview = function () {
      baseRenderAdminOverview.apply(this, arguments);
      applyCommerceVisibility();
    };
  }

  if (typeof baseRenderReports === 'function') {
    window.renderReports = function () {
      if (!commerceAccess.can_view_statistics) return;
      return baseRenderReports.apply(this, arguments);
    };
  }

  if (typeof baseApplyRolePermissions === 'function') {
    window.applyRolePermissions = function () {
      baseApplyRolePermissions.apply(this, arguments);
      applyCommerceVisibility();
    };
  }

  if (typeof baseLoadStoreSettings === 'function') {
    window.loadStoreSettings = async function () {
      const result = await baseLoadStoreSettings.apply(this, arguments);
      await loadCommerceAccess();
      applyCommerceVisibility();
      return result;
    };
  }

  if (typeof baseLoadOrders === 'function') {
    window.loadOrders = async function () {
      await loadCommerceAccess();
      return baseLoadOrders.apply(this, arguments);
    };
  }

  if (typeof window.loadProducts === 'function') {
    const baseLoadProducts = window.loadProducts;
    window.loadProducts = async function () {
      await loadCommerceAccess();
      try {
        productsCache = await fetchProductsFromApi({
          includeInactive: true,
          includeCosts: commerceAccess.can_view_financials === true
        });
        productsError = '';
      } catch (error) {
        console.error('[products]', error);
        productsError = error.message || 'No se pudo cargar el catálogo';
        if (error.status === 401 && typeof handleSessionExpired === 'function') {
          await handleSessionExpired();
          return;
        }
      }
      renderSuppliersDatalist();
      renderFashionSchemaStatus();
      renderAdminTable();
      renderFashionAdminWorkspace();
      renderAdminOverview();
      applyCommerceVisibility();
    };
  }

  if (typeof window.fetchOrdersFromApi === 'function') {
    window.fetchOrdersFromApi = async function (limit) {
      const token = await requireAccessToken();
      const select = [
        'id,created_at,status,client_name,client_phone,client_address,client_notes',
        'total_cents,commission_cents,order_code,delivery_method,payment_method,seller_id,seller_code,currency',
        'seller:profiles(name,referral_code)',
        'order_items(id,name,variant,unit_price_cents,list_unit_price_cents,discount_percent,discount_cents,quantity,commission_percent,commission_type,commission_fixed_cents,commission_cents,supplier,currency)'
      ].join(',');
      const rows = await supabaseRequest(
        '/rest/v1/orders?select=' + select + '&order=created_at.desc&limit=' + (Number(limit) || 100),
        { token, timeoutMs: 10000 }
      );
      const orders = (Array.isArray(rows) ? rows : []).map((row) => {
        const mapped = mapOrderRow(row);
        mapped.items.forEach((item, index) => {
          item.orderItemId = row.order_items && row.order_items[index] ? row.order_items[index].id : null;
        });
        return mapped;
      });
      if (commerceAccess.can_view_financials && orders.length) {
        const costs = await supabaseRequest('/rest/v1/rpc/get_order_item_costs', {
          method: 'POST',
          token,
          body: { p_order_ids: orders.map((order) => order.id) },
          timeoutMs: 10000
        });
        const byId = new Map((Array.isArray(costs) ? costs : []).map((item) => [String(item.order_item_id), Number(item.cost_cents) || 0]));
        orders.forEach((order) => order.items.forEach((item) => {
          item.costCents = byId.get(String(item.orderItemId)) || 0;
        }));
      }
      return orders;
    };
  }

  function installCartTimer() {
    if (typeof baseAddToCart !== 'function') return;
    if (reservationTimer) window.clearInterval(reservationTimer);
    reservationTimer = window.setInterval(() => {
      if (reservationToken && reservationExpiresAt <= Date.now()) {
        expireCartReservation();
      } else {
        renderReservationCountdown();
      }
    }, 1000);
    document.addEventListener('visibilitychange', () => {
      if (reservationToken && reservationExpiresAt <= Date.now()) expireCartReservation();
      else renderReservationCountdown();
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    injectCommerceStyles();
    if (typeof baseAddToCart === 'function') {
      readReservationState();
      installCartTimer();
    }
    if (hasCartContext() && cart.length) {
      if (reservationToken && reservationExpiresAt <= Date.now()) {
        await expireCartReservation();
      } else if (!reservationToken) {
        reservationBusy = true;
        try {
          await syncCartReservation();
        } catch (error) {
          if (typeof baseClearCart === 'function') baseClearCart();
          showToast(error.message || 'No se pudo restaurar la reserva; el carrito se ha vaciado.');
        } finally {
          reservationBusy = false;
        }
      } else {
        renderReservationCountdown();
      }
    }
    await loadCommerceAccess();
    renderAdminFinancialAccessPanel();
    applyCommerceVisibility();
  });
})();
  if (typeof baseRenderCatalog === 'function') {
    window.renderCatalog = function () {
      const originalGetter = window.getCachedProducts;
      if (typeof baseGetCachedProducts === 'function') {
        window.getCachedProducts = function () {
          return baseGetCachedProducts().filter((product) => product.salesStatus !== 'vendido' && product.salesStatus !== 'reservado');
        };
      }
      try {
        baseRenderCatalog.apply(this, arguments);
      } finally {
        if (originalGetter) window.getCachedProducts = originalGetter;
      }
      renderReservedCatalog();
      renderSoldCatalog();
    };
  }

  function injectCommerceStyles() {
    if (document.getElementById('commerceEnhancementsStyles')) return;
    const style = document.createElement('style');
    style.id = 'commerceEnhancementsStyles';
    style.textContent = [
      '.cart-reservation-countdown{margin:0 0 10px;padding:10px 12px;border-radius:10px;background:#f1f5f9;color:#172033;font-size:.88rem;line-height:1.45}',
      '.sold-products-section{margin:42px 0 10px;padding-top:28px;border-top:1px solid #d8dee8}',
      '.reserved-products-section{margin-top:32px}',
      '.sold-products-heading{margin-bottom:16px}',
      '.sold-products-heading h2{margin:0 0 6px;font-size:1.35rem}',
      '.sold-products-heading p{margin:0;color:#667085;font-size:.92rem}',
      '.sold-products-section .product-card{opacity:.9}',
      '.admin-financial-access{margin-top:24px;padding:20px;border:1px solid #d8dee8;border-radius:14px;background:#fff}',
      '.admin-financial-access h3{margin-top:0}',
      '.admin-financial-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 0;border-top:1px solid #edf0f4}',
      '.admin-financial-row label{display:flex;align-items:center;gap:10px;font-weight:600}',
      '.order-financial-summary{display:flex;flex-wrap:wrap;gap:10px 18px;margin-top:12px;padding:12px;border-radius:10px;background:#f5f7fa;font-size:.9rem}',
      '.order-financial-summary strong{font-variant-numeric:tabular-nums}'
    ].join('\n');
    document.head.appendChild(style);
  }

  // Acceso financiero del administrador adicional. Los permisos se comprueban
  // en Supabase; ocultar campos solo mejora la interfaz, no sustituye RLS.
  async function loadCommerceAccess(force) {
    if (typeof currentUser === 'undefined' || !currentUser || currentUser.role !== 'admin') {
      commerceAccess = { is_owner: false, can_view_financials: false, can_view_statistics: false };
      return commerceAccess;
    }
    if (commerceAccessPromise && !force) return commerceAccessPromise;
    commerceAccessPromise = (async function () {
      const token = await requireAccessToken();
      const result = await supabaseRequest('/rest/v1/rpc/get_my_commerce_access', {
        method: 'POST', token, body: {}, timeoutMs: 8000
      });
      commerceAccess = {
        is_owner: result && result.is_owner === true,
        can_view_financials: result && result.can_view_financials === true,
        can_view_statistics: result && result.can_view_statistics === true
      };
      return commerceAccess;
    })().catch((error) => {
      console.error('[commerce-access]', error);
      commerceAccess = { is_owner: false, can_view_financials: false, can_view_statistics: false };
      return commerceAccess;
    }).finally(() => {
      commerceAccessPromise = null;
      applyCommerceVisibility();
    });
    return commerceAccessPromise;
  }

  function applyCommerceVisibility() {
    const hasFinancials = commerceAccess.can_view_financials === true;
    const isOwner = commerceAccess.is_owner === true;

    const costDetails = document.getElementById('pCost')?.closest('details');
    if (costDetails) {
      costDetails.hidden = !hasFinancials;
      costDetails.querySelectorAll('input,select,textarea').forEach((field) => { field.disabled = hasFinancials && !isOwner; });
    }

    document.querySelectorAll('#adminTableBody td[data-label="Costo"], #adminTableBody td[data-label="Margen"]').forEach((cell) => {
      cell.hidden = !hasFinancials;
    });
    document.querySelectorAll('table thead th').forEach((cell) => {
      const label = String(cell.textContent || '').trim().toLowerCase();
      if (label === 'costo' || label === 'margen') cell.hidden = !hasFinancials;
    });

    const overview = document.querySelector('.admin-overview');
    if (overview) overview.hidden = !commerceAccess.can_view_statistics;
    const adminAdditional = typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'admin' && !isOwner;
    ['ordersTotalAmount', 'ordersCommissionAmount'].forEach((id) => {
      const summary = document.getElementById(id)?.closest('.panel-total');
      if (summary) summary.hidden = adminAdditional;
    });
    const reportsButton = document.getElementById('tabBtnReports');
    const reportsPanel = document.getElementById('tabContentReports');
    if (reportsButton) reportsButton.hidden = !commerceAccess.can_view_statistics;
    if (reportsPanel && !commerceAccess.can_view_statistics) reportsPanel.hidden = true;

    renderAdminFinancialAccessPanel();
  }

  async function renderAdminFinancialAccessPanel() {
    const settings = document.getElementById('tabContentSettings');
    if (!settings) return;
    let panel = document.getElementById('adminFinancialAccessPanel');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'adminFinancialAccessPanel';
      panel.className = 'admin-financial-access';
      panel.innerHTML = '<h3>Permisos de administradores</h3><p class="form-hint">Los administradores nuevos comienzan sin acceso a costos ni ganancias. Solo el administrador general puede habilitar este permiso.</p><div id="adminFinancialAccessRows">Cargando administradores…</div>';
      settings.appendChild(panel);
    }
    panel.hidden = !commerceAccess.is_owner;
    if (!commerceAccess.is_owner) return;
    const target = document.getElementById('adminFinancialAccessRows');
    if (!target || panel.dataset.loaded === 'true') return;
    target.textContent = 'Consultando administradores…';
    try {
      const token = await requireAccessToken();
      const rows = await supabaseRequest('/rest/v1/rpc/get_admin_financial_permissions', {
        method: 'POST', token, body: {}, timeoutMs: 8000
      });
      const admins = Array.isArray(rows) ? rows : [];
      target.innerHTML = admins.length ? admins.map((admin) => {
        const userId = escapeHtml(admin.user_id);
        const name = escapeHtml(admin.name || 'Administrador');
        return '<div class="admin-financial-row"><span>' + name + '</span><label><input type="checkbox" data-financial-user="' + userId + '"' + (admin.can_view_financials ? ' checked' : '') + '> Ver costos y ganancias</label></div>';
      }).join('') : '<p>No hay otros administradores registrados. Los futuros administradores aparecerán aquí con el permiso desactivado.</p>';
      panel.dataset.loaded = 'true';
    } catch (error) {
      target.textContent = error.message || 'No se pudieron cargar los permisos.';
    }
  }

  async function saveAdminFinancialPermission(userId, enabled, checkbox) {
    const before = !enabled;
    checkbox.disabled = true;
    try {
      const token = await requireAccessToken();
      await supabaseRequest('/rest/v1/rpc/set_admin_financial_permission', {
        method: 'POST',
        token,
        body: { p_user_id: userId, p_can_view_financials: enabled },
        timeoutMs: 8000
      });
      const panel = document.getElementById('adminFinancialAccessPanel');
      if (panel) panel.dataset.loaded = 'false';
      await renderAdminFinancialAccessPanel();
      showToast(enabled ? 'Acceso financiero habilitado.' : 'Acceso financiero deshabilitado.');
      if (typeof logAudit === 'function') await logAudit('Actualizó permisos financieros de un administrador');
    } catch (error) {
      checkbox.checked = before;
      showToast(error.message || 'No se pudo guardar el permiso.');
    } finally {
      checkbox.disabled = false;
    }
  }

  document.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-financial-user]');
    if (!checkbox) return;
    if (!commerceAccess.is_owner) {
      checkbox.checked = false;
      showToast('Solo el administrador general puede modificar estos permisos.');
      return;
    }
    saveAdminFinancialPermission(checkbox.dataset.financialUser, checkbox.checked, checkbox);
  });

  if (typeof baseFetchProductsFromApi === 'function') {
    window.fetchProductsFromApi = async function (options) {
      const settings = options || {};
      if (settings.includeInactive) return baseFetchProductsFromApi(settings);
      const rows = await supabaseRequest(
        '/rest/v1/products?select=' + SUPABASE_PRODUCT_SELECT + ',' + SUPABASE_FASHION_PUBLIC_FIELDS
          + '&order=created_at.desc&or=(active.eq.true,sales_status.eq.reservado,sales_status.eq.vendido)',
        { timeoutMs: 8000 }
      );
      return (Array.isArray(rows) ? rows : [])
        .map((row) => mapProductRow(row, false))
        .filter((product) => product && (product.salesStatus === 'vendido'
          || !(product.inventoryPolicy === 'unique_lot' && product.stock <= 0)));
    };
  }

  if (typeof baseCreateProductInApi === 'function') {
    window.createProductInApi = function (product) {
      if (commerceAccess.is_owner) return baseCreateProductInApi(product);
      const safe = { ...product };
      delete safe.cost;
      delete safe.commissionType;
      delete safe.commissionPercent;
      delete safe.commissionFixed;
      return baseCreateProductInApi(safe);
    };
  }

  if (typeof baseUpdateProductInApi === 'function') {
    window.updateProductInApi = function (productId, product) {
      if (commerceAccess.is_owner) return baseUpdateProductInApi(productId, product);
      const safe = { ...product };
      delete safe.cost;
      delete safe.commissionType;
      delete safe.commissionPercent;
      delete safe.commissionFixed;
      return baseUpdateProductInApi(productId, safe);
    };
  }

  if (typeof baseRenderAdminTable === 'function') {
    window.renderAdminTable = function () {
      baseRenderAdminTable.apply(this, arguments);
      applyCommerceVisibility();
    };
  }

  if (typeof baseRenderOrdersHistory === 'function') {
    window.renderOrdersHistory = function () {
      baseRenderOrdersHistory.apply(this, arguments);
      if (!commerceAccess.can_view_financials) return;
      const cards = document.querySelectorAll('#ordersListContainer .order-card');
      cards.forEach((card, index) => {
        const order = Array.isArray(ordersCache) ? ordersCache[index] : null;
        if (!order || card.querySelector('.order-financial-summary')) return;
        const costCents = order.items.reduce((sum, item) => sum + (Number(item.costCents) || 0) * item.quantity, 0);
        const profitCents = order.totalCents - costCents - order.commissionCents;
        const summary = document.createElement('div');
        summary.className = 'order-financial-summary';
        summary.innerHTML = '<span>Costo: <strong>' + escapeHtml(formatCents(costCents, order.currency)) + '</strong></span>'
          + '<span>Comisiones: <strong>' + escapeHtml(formatCents(order.commissionCents, order.currency)) + '</strong></span>'
          + '<span>Ganancia estimada: <strong>' + escapeHtml(formatCents(profitCents, order.currency)) + '</strong></span>';
        card.appendChild(summary);
      });
    };
  }

  if (typeof baseRenderAdminOverview === 'function') {
    window.renderAdminOverview = function () {
      baseRenderAdminOverview.apply(this, arguments);
      applyCommerceVisibility();
    };
  }

  if (typeof baseRenderReports === 'function') {
    window.renderReports = function () {
      if (!commerceAccess.can_view_statistics) return;
      return baseRenderReports.apply(this, arguments);
    };
  }

  if (typeof baseApplyRolePermissions === 'function') {
    window.applyRolePermissions = function () {
      baseApplyRolePermissions.apply(this, arguments);
      applyCommerceVisibility();
    };
  }

  if (typeof baseLoadStoreSettings === 'function') {
    window.loadStoreSettings = async function () {
      const result = await baseLoadStoreSettings.apply(this, arguments);
      await loadCommerceAccess();
      applyCommerceVisibility();
      return result;
    };
  }

  if (typeof baseLoadOrders === 'function') {
    window.loadOrders = async function () {
      await loadCommerceAccess();
      return baseLoadOrders.apply(this, arguments);
    };
  }

  if (typeof window.loadProducts === 'function') {
    const baseLoadProducts = window.loadProducts;
    window.loadProducts = async function () {
      await loadCommerceAccess();
      try {
        productsCache = await fetchProductsFromApi({
          includeInactive: true,
          includeCosts: commerceAccess.can_view_financials === true
        });
        productsError = '';
      } catch (error) {
        console.error('[products]', error);
        productsError = error.message || 'No se pudo cargar el catálogo';
        if (error.status === 401 && typeof handleSessionExpired === 'function') {
          await handleSessionExpired();
          return;
        }
      }
      renderSuppliersDatalist();
      renderFashionSchemaStatus();
      renderAdminTable();
      renderFashionAdminWorkspace();
      renderAdminOverview();
      applyCommerceVisibility();
    };
  }

  if (typeof window.fetchOrdersFromApi === 'function') {
    window.fetchOrdersFromApi = async function (limit) {
      const token = await requireAccessToken();
      const select = [
        'id,created_at,status,client_name,client_phone,client_address,client_notes',
        'total_cents,commission_cents,order_code,delivery_method,payment_method,seller_id,seller_code,currency',
        'seller:profiles(name,referral_code)',
        'order_items(id,name,variant,unit_price_cents,list_unit_price_cents,discount_percent,discount_cents,quantity,commission_percent,commission_type,commission_fixed_cents,commission_cents,supplier,currency)'
      ].join(',');
      const rows = await supabaseRequest(
        '/rest/v1/orders?select=' + select + '&order=created_at.desc&limit=' + (Number(limit) || 100),
        { token, timeoutMs: 10000 }
      );
      const orders = (Array.isArray(rows) ? rows : []).map((row) => {
        const mapped = mapOrderRow(row);
        mapped.items.forEach((item, index) => {
          item.orderItemId = row.order_items && row.order_items[index] ? row.order_items[index].id : null;
        });
        return mapped;
      });
      if (commerceAccess.can_view_financials && orders.length) {
        const costs = await supabaseRequest('/rest/v1/rpc/get_order_item_costs', {
          method: 'POST',
          token,
          body: { p_order_ids: orders.map((order) => order.id) },
          timeoutMs: 10000
        });
        const byId = new Map((Array.isArray(costs) ? costs : []).map((item) => [String(item.order_item_id), Number(item.cost_cents) || 0]));
        orders.forEach((order) => order.items.forEach((item) => {
          item.costCents = byId.get(String(item.orderItemId)) || 0;
        }));
      }
      return orders;
    };
  }

  function installCartTimer() {
    if (typeof baseAddToCart !== 'function') return;
    if (reservationTimer) window.clearInterval(reservationTimer);
    reservationTimer = window.setInterval(() => {
      if (reservationToken && reservationExpiresAt <= Date.now()) {
        expireCartReservation();
      } else {
        renderReservationCountdown();
      }
    }, 1000);
    document.addEventListener('visibilitychange', () => {
      if (reservationToken && reservationExpiresAt <= Date.now()) expireCartReservation();
      else renderReservationCountdown();
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    injectCommerceStyles();
    if (typeof baseAddToCart === 'function') {
      readReservationState();
      installCartTimer();
    }
    if (hasCartContext() && cart.length) {
      if (reservationToken && reservationExpiresAt <= Date.now()) {
        await expireCartReservation();
      } else if (!reservationToken) {
        reservationBusy = true;
        try {
          await syncCartReservation();
        } catch (error) {
          if (typeof baseClearCart === 'function') baseClearCart();
          showToast(error.message || 'No se pudo restaurar la reserva; el carrito se ha vaciado.');
        } finally {
          reservationBusy = false;
        }
      } else {
        renderReservationCountdown();
      }
    }
    await loadCommerceAccess();
    renderAdminFinancialAccessPanel();
    applyCommerceVisibility();
  });
})();
