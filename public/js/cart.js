// js/cart.js — Carrito, validación de stock y cierre de pedido por WhatsApp.
// El pedido se crea en Supabase con create_order(): el servidor valida precio
// y stock. localStorage solo guarda el carrito del visitante.

let cart = [];
let checkoutInProgress = false;
const PENDING_CHECKOUT_STORAGE_KEY = 'rx_store_checkout_pending_verification_v1';
let pendingCheckoutAttemptInMemory = false;
let referralResolutionPromise = null;
let drawerLastFocused = null;

document.addEventListener('DOMContentLoaded', () => {
  initCart();
  setupCartEvents();
  setCheckoutBusy(false);
});

/* ------------------------------------------------------------------ */
/* Estado                                                              */
/* ------------------------------------------------------------------ */

function normalizeCart(raw) {
  if (!Array.isArray(raw)) return [];

  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;

      const id = String(item.id || '').trim();
      const quantity = Math.floor(Number(item.quantity));

      // Descarta carritos viejos con ids locales ("prod-1").
      if (!UUID_PATTERN.test(id) || !Number.isFinite(quantity) || quantity <= 0) return null;

      const variant = item.variant ? String(item.variant) : null;
      const variantId = UUID_PATTERN.test(String(item.variantId || '')) ? String(item.variantId) : null;
      return {
        key: String(item.key || `${id}__${variantId || variant || 'default'}`),
        id,
        name: String(item.name || ''),
        price: Number(item.price) || 0,
        currency: normalizeCurrency(item.currency),
        image: typeof item.image === 'string' ? item.image : '',
        variant,
        variantId,
        quantity
      };
    })
    .filter(Boolean)
    .filter((item, index, items) => item.currency === items[0]?.currency);
}

// Sincroniza el carrito con el catálogo real: elimina productos borrados,
// refresca precios/nombres/imágenes y limita cantidades según el tipo de producto.
function reconcileWithCatalog() {
  const products = getCachedProducts();

  // Si el catálogo todavía no cargó, no tocamos el carrito.
  if (products.length === 0) return;

  const byId = new Map(products.map((product) => [product.id, product]));
  const used = new Map();

  const reconciled = cart
    .map((item) => {
      const product = byId.get(item.id);
      if (!productCanBeOrdered(product)) return null;

      const hasInventoryVariants = Array.isArray(product.inventoryVariants)
        && product.inventoryVariants.length > 0;
      let variant = item.variant;
      let variantId = null;
      let limitKey = product.id;
      let availableStock = productCartLimit(product);

      if (hasInventoryVariants) {
        const selected = product.inventoryVariants.find((candidate) =>
          candidate.id === item.variantId && candidate.active && candidate.stock > 0
        );
        if (!selected) return null;
        variant = selected.label;
        variantId = selected.id;
        limitKey = `${product.id}__${selected.id}`;
        availableStock = selected.stock;
      } else {
        variant = product.variants.includes(item.variant)
          ? item.variant
          : (product.variants[0] || null);
      }

      const available = availableStock - (used.get(limitKey) || 0);
      if (available <= 0) return null;

      const quantity = Math.min(item.quantity, available);
      used.set(limitKey, (used.get(limitKey) || 0) + quantity);

      return {
        key: `${product.id}__${variantId || variant || 'default'}`,
        id: product.id,
        name: product.name,
        price: getEffectiveProductPrice(product),
        currency: normalizeCurrency(product.currency),
        image: product.images[0],
        variant,
        variantId,
        quantity
      };
    })
    .filter(Boolean);

  // Si varias entradas antiguas convergen en la misma variante, se agrupan.
  const merged = [];
  reconciled.forEach((item) => {
    const existing = merged.find((candidate) => candidate.key === item.key);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      merged.push(item);
    }
  });

  const cartCurrency = merged[0]?.currency;
  cart = cartCurrency ? merged.filter((item) => item.currency === cartCurrency) : merged;
}

// Se llama desde store.js después de refrescar el catálogo.
function syncCartWithCatalog() {
  reconcileWithCatalog();
  persistCart();
  updateCartUI();
}

function persistCart() {
  return storeWrite(STORAGE_KEYS.cart, cart);
}

function saveCart() {
  persistCart();
  updateCartUI();
}

function initCart() {
  cart = normalizeCart(storeRead(STORAGE_KEYS.cart, []));

  if (getCachedProducts().length > 0) {
    reconcileWithCatalog();
  }

  persistCart();
  updateCartUI();
  referralResolutionPromise = restoreSellerCode();
  refreshCheckoutFields();

  window.addEventListener('storage', (event) => {
    if (event.key === PENDING_CHECKOUT_STORAGE_KEY) {
      // Un intento incierto en otra pestaña también bloquea este checkout.
      // La retirada del marcador solo se propaga tras la verificación manual.
      pendingCheckoutAttemptInMemory = Boolean(event.newValue);
      renderPendingCheckoutState();
      setCheckoutBusy(false);
      return;
    }

    if (event.key === STORAGE_KEYS.cart) {
      cart = normalizeCart(storeRead(STORAGE_KEYS.cart, []));
      updateCartUI();
      return;
    }

    if (event.key === STORAGE_KEYS.products) {
      syncCartWithCatalog();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Operaciones                                                         */
/* ------------------------------------------------------------------ */

function findProduct(productId) {
  return getCachedProducts().find((product) => product.id === productId) || null;
}

function addToCart(productId, quantity = 1, variant = null, variantId = null) {
  const product = findProduct(productId);

  if (!product) {
    showToast('El catálogo está cargando o el producto ya no existe');
    return false;
  }

  if (!productCanBeOrdered(product)) {
    showToast(product.salesStatus !== 'disponible' ? `Producto ${productSalesStatusLabel(product).toLowerCase()}. No admite pedidos.` : 'Producto agotado');
    return false;
  }

  const productCurrency = normalizeCurrency(product.currency);
  if (cart.length && cart.some((item) => normalizeCurrency(item.currency) !== productCurrency)) {
    showToast(`Tu carrito está en ${normalizeCurrency(cart[0].currency)}. Vacíalo antes de añadir productos en ${productCurrency}.`);
    return false;
  }

  const wanted = Math.max(1, Math.floor(Number(quantity) || 1));
  const hasInventoryVariants = Array.isArray(product.inventoryVariants)
    && product.inventoryVariants.length > 0;
  const selectedInventoryVariant = hasInventoryVariants
    ? product.inventoryVariants.find((candidate) =>
      candidate.id === variantId && candidate.active && candidate.stock > 0
    )
    : null;

  if (hasInventoryVariants && !selectedInventoryVariant) {
    showToast('Selecciona una talla o variante disponible');
    return false;
  }

  const chosenVariant = selectedInventoryVariant
    ? selectedInventoryVariant.label
    : (product.variants.includes(variant) ? variant : (product.variants[0] || null));
  const chosenVariantId = selectedInventoryVariant ? selectedInventoryVariant.id : null;
  const key = `${product.id}__${chosenVariantId || chosenVariant || 'default'}`;
  const inCart = cart
    .filter((item) => item.id === productId && (hasInventoryVariants ? item.variantId === chosenVariantId : true))
    .reduce((total, item) => total + item.quantity, 0);
  const available = productCartLimit(product, chosenVariantId) - inCart;

  if (available <= 0) {
    showToast(`Ya tienes todo el stock disponible de "${product.name}" en esa variante`);
    return false;
  }

  const added = Math.min(wanted, available);
  const existing = cart.find((item) => item.key === key);

  if (existing) {
    existing.quantity += added;
  } else {
    cart.push({
      key,
      id: product.id,
      name: product.name,
      price: getEffectiveProductPrice(product),
      currency: productCurrency,
      image: product.images[0],
      variant: chosenVariant,
      variantId: chosenVariantId,
      quantity: added
    });
  }

  saveCart();

  if (added < wanted) {
    showToast(`Añadidas ${added}: solo quedan ${available} unidades`);
  } else {
    showToast(`Añadido al carrito: ${product.name}`);
  }

  return true;
}

function updateCartItemQty(cartKey, delta) {
  const item = cart.find((candidate) => candidate.key === cartKey);
  if (!item) return;

  const product = findProduct(item.id);
  if (!product) {
    removeFromCart(cartKey);
    return;
  }

  const otherLines = cart
    .filter((candidate) => candidate.id === item.id
      && candidate.key !== cartKey
      && (item.variantId ? candidate.variantId === item.variantId : true))
    .reduce((total, candidate) => total + candidate.quantity, 0);
  const maxForLine = Math.max(0, productCartLimit(product, item.variantId) - otherLines);
  const nextQuantity = Math.max(0, Math.min(maxForLine, item.quantity + delta));

  if (nextQuantity === 0) {
    removeFromCart(cartKey);
    return;
  }

  if (delta > 0 && nextQuantity === maxForLine && item.quantity === maxForLine) {
    showToast(`Solo quedan ${maxForLine} unidades disponibles`);
    return;
  }

  item.quantity = nextQuantity;
  saveCart();
}

function removeFromCart(cartKey) {
  cart = cart.filter((item) => item.key !== cartKey);
  saveCart();
}

function clearCart() {
  cart = [];
  saveCart();
}

function getCartTotals() {
  let count = 0;
  let totalCents = 0;

  cart.forEach((item) => {
    count += item.quantity;
    totalCents += toCents(item.price) * item.quantity;
  });

  return { count, totalCents, currency: normalizeCurrency(cart[0]?.currency) };
}

/* ------------------------------------------------------------------ */
/* Interfaz                                                            */
/* ------------------------------------------------------------------ */

function renderCartItem(item) {
  const name = escapeHtml(item.name);
  const key = escapeHtml(item.key);

  return `
    <div class="cart-item" role="listitem">
      <img class="cart-item-thumb" src="${escapeHtml(smallImageUrl(item.image))}" alt="" loading="lazy" decoding="async">
      <div class="cart-item-details">
        <div class="cart-item-title" title="${name}">${name}</div>
        ${item.variant ? `<div class="cart-item-variant">Opción: ${escapeHtml(item.variant)}</div>` : ''}
        <div class="cart-item-price">${escapeHtml(formatMoney(item.price, item.currency))} <span class="cart-item-unit">c/u</span></div>
      </div>
      <div class="cart-item-controls">
        <button type="button" class="cart-qty-btn" data-cart-key="${key}" data-qty="-1"
          aria-label="Quitar una unidad de ${name}">-</button>
        <span class="cart-qty-val" aria-label="Cantidad seleccionada">${item.quantity}</span>
        <button type="button" class="cart-qty-btn" data-cart-key="${key}" data-qty="1"
          aria-label="Añadir una unidad de ${name}">+</button>
        <button type="button" class="btn-remove-item" data-remove="${key}"
          title="Eliminar del carrito" aria-label="Eliminar ${name} del carrito">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      </div>
    </div>
  `;
}

function updateCartUI() {
  const { count, totalCents, currency } = getCartTotals();

  document.querySelectorAll('.cart-count').forEach((badge) => {
    badge.textContent = String(count);
  });

  const subtotalEl = document.getElementById('cartSubtotal');
  if (subtotalEl) subtotalEl.textContent = formatCents(totalCents, currency);

  const listContainer = document.getElementById('cartItemsList');
  if (!listContainer) return;

  const footer = document.querySelector('.cart-drawer-footer');
  const checkoutButton = document.getElementById('checkoutBtn');

  if (cart.length === 0) {
    listContainer.innerHTML = `
      <div class="cart-empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <circle cx="9" cy="21" r="1"></circle>
          <circle cx="20" cy="21" r="1"></circle>
          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
        </svg>
        <p>Tu carrito está vacío</p>
        <small>Explora el catálogo y añade los artículos que desees.</small>
      </div>
    `;
    if (footer) footer.hidden = true;
    if (checkoutButton) setCheckoutBusy(false);
    return;
  }

  if (footer) footer.hidden = false;
  if (checkoutButton) setCheckoutBusy(false);

  listContainer.innerHTML = cart.map(renderCartItem).join('');
}

function openCartDrawer() {
  const overlay = document.getElementById('cartDrawerOverlay');
  if (!overlay) return;

  drawerLastFocused = document.activeElement;
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  lockPageScroll();
  focusFirst(overlay);
}

function closeCartDrawer() {
  const overlay = document.getElementById('cartDrawerOverlay');
  if (!overlay || !overlay.classList.contains('open')) return;

  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');

  if (!document.querySelector('.modal-overlay.active')) {
    unlockPageScroll();
  }

  if (drawerLastFocused && typeof drawerLastFocused.focus === 'function') {
    drawerLastFocused.focus();
  }
  drawerLastFocused = null;
}

// Los enlaces de referencia se validan en servidor y caducan a los 30 días.
async function resolveReferralCode(code) {
  return supabaseRequest('/functions/v1/referral-attribution', { method: 'POST', body: { action: 'resolve', code }, timeoutMs: 8000 });
}
async function restoreSellerCode() {
  const input = document.getElementById('sellerCodeInput');
  const params = new URLSearchParams(window.location.search);
  const refCode = (params.get('ref') || '').trim().toUpperCase();
  if (refCode) {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('ref');
    history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
    try {
      const resolved = await resolveReferralCode(refCode);
      const referral = { code: resolved.code, role: resolved.role, token: resolved.token, expiresAt: Number(resolved.expiresAt) };
      storeWrite(STORAGE_KEYS.referral, referral);
      if (resolved.role === 'staff') {
        storeWrite(STORAGE_KEYS.sellerCode, resolved.code);
        if (input) input.value = resolved.code;
      } else {
        storeWrite(STORAGE_KEYS.sellerCode, '');
        if (input) input.value = '';
      }
    } catch (error) {
      console.warn('[referral] invalid or unavailable referral code', error);
      showToast('No pudimos validar el enlace de referencia. Puedes continuar comprando normalmente.');
    }
  }
  const savedReferral = storeRead(STORAGE_KEYS.referral, null);
  if (savedReferral && Number(savedReferral.expiresAt) <= Date.now()) storeWrite(STORAGE_KEYS.referral, null);
  else if (savedReferral?.role === 'staff' && input && !input.value) input.value = savedReferral.code;
  const savedSeller = String(storeRead(STORAGE_KEYS.sellerCode, '') || '').trim();
  if (!refCode && savedSeller && input && !input.value && !savedReferral) input.value = savedSeller;
}
async function recordReferralOrder(order, phone) {
  const referral = storeRead(STORAGE_KEYS.referral, null);
  if (!referral?.token || Number(referral.expiresAt) <= Date.now() || referral.role === 'staff') return;
  await supabaseRequest('/functions/v1/referral-attribution', {
    method: 'POST',
    body: { action: 'attribute-order', code: referral.code, token: referral.token, orderId: order.orderId, orderCode: order.orderCode, phone },
    timeoutMs: 10000
  });
}
function rememberSellerCode(code) {
  if (code) storeWrite(STORAGE_KEYS.sellerCode, code);
}

/* ------------------------------------------------------------------ */
/* Checkout                                                            */
/* ------------------------------------------------------------------ */

function setFieldError(input, message) {
  if (!input) return;
  const errorEl = document.getElementById(`${input.id}Error`);
  if (errorEl) errorEl.textContent = message || '';
  input.classList.toggle('invalid', Boolean(message));
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
}

function getDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

// Muestra u oculta los campos propios de mensajería según el método elegido.
function refreshCheckoutFields() {
  const methodInput = document.getElementById('deliveryMethod');
  if (!methodInput) return;

  const pickupOption = methodInput.querySelector('option[value="recogida"]');
  const pickupEnabled = STORE_CONFIG.checkout.allowPickup === true;
  if (pickupOption) {
    pickupOption.hidden = !pickupEnabled;
    pickupOption.disabled = !pickupEnabled;
  }
  if (!pickupEnabled && methodInput.value === 'recogida') methodInput.value = 'domicilio';

  const method = pickupEnabled && methodInput.value === 'recogida' ? 'recogida' : 'domicilio';
  document.querySelectorAll('[data-field]').forEach((el) => {
    el.hidden = method !== 'domicilio';
  });

  const timeLabel = document.querySelector('[for="clientTimeRange"]');
  if (timeLabel && timeLabel.classList.contains('sr-only') === false) {
    timeLabel.textContent = method === 'recogida' ? 'Rango de horario de recogida' : 'Rango de horario de mensajería';
  }
}

function validateCheckout() {
  const nameInput = document.getElementById('clientName');
  const phoneInput = document.getElementById('clientPhone');
  const landlineInput = document.getElementById('clientPhoneLandline');
  const methodInput = document.getElementById('deliveryMethod');
  const municipalityInput = document.getElementById('clientMunicipality');
  const addressInput = document.getElementById('clientAddress');
  const referenceInput = document.getElementById('clientReference');
  const timeInput = document.getElementById('clientTimeRange');
  const sellerInput = document.getElementById('sellerCodeInput');
  const notesInput = document.getElementById('clientNotes');
  const paymentInput = document.getElementById('clientPaymentNote');

  const name = nameInput ? nameInput.value.trim() : '';
  const phone = getDigits(phoneInput ? phoneInput.value : '');
  const phoneLandline = getDigits(landlineInput ? landlineInput.value : '');
  const deliveryMethod = STORE_CONFIG.checkout.allowPickup === true && methodInput && methodInput.value === 'recogida'
    ? 'recogida'
    : 'domicilio';
  const municipality = municipalityInput ? municipalityInput.value.trim() : '';
  const address = addressInput ? addressInput.value.trim() : '';
  const reference = referenceInput ? referenceInput.value.trim() : '';
  const timeRange = timeInput ? timeInput.value : '';
  const sellerCode = sellerInput ? sellerInput.value.trim().toUpperCase() : '';
  const notes = notesInput ? notesInput.value.trim() : '';
  const paysWith = paymentInput ? Number(paymentInput.value) || 0 : 0;

  let ok = true;
  let firstInvalid = null;

  const markInvalid = (input, message) => {
    setFieldError(input, message);
    ok = false;
    firstInvalid = firstInvalid || input;
  };

  if (name.length >= STORE_CONFIG.checkout.minNameLength) {
    setFieldError(nameInput, '');
  } else {
    markInvalid(nameInput, 'Escribe tu nombre completo (mínimo 3 letras).');
  }

  const { minPhoneDigits, maxPhoneDigits } = STORE_CONFIG.checkout;
  if (phone.length >= minPhoneDigits && phone.length <= maxPhoneDigits) {
    setFieldError(phoneInput, '');
  } else {
    markInvalid(phoneInput, `Teléfono necesario para confirmar el pedido (${minPhoneDigits}–${maxPhoneDigits} dígitos).`);
  }

  if (phoneLandline && phoneLandline.length < minPhoneDigits) {
    markInvalid(landlineInput, `El teléfono fijo necesita ${minPhoneDigits}+ dígitos.`);
  }

  if (deliveryMethod === 'domicilio') {
    if (municipality.length >= 3) {
      setFieldError(municipalityInput, '');
    } else {
      markInvalid(municipalityInput, 'Indica el municipio para el mensajero.');
    }

    if (address.length >= STORE_CONFIG.checkout.minAddressLength) {
      setFieldError(addressInput, '');
    } else {
      markInvalid(addressInput, 'Indica calle, número y apto. para el mensajero.');
    }

    if (reference.length >= 3) {
      setFieldError(referenceInput, '');
    } else {
      markInvalid(referenceInput, 'Un punto de referencia ayuda al mensajero a llegar.');
    }

  }

  // El coste de mensajería se acuerda directamente con el comprador.
  // El billete indicado es solo informativo; no se calcula total ni vuelto de entrega.
  setFieldError(paymentInput, '');

  if (timeRange) {
    setFieldError(timeInput, '');
  } else {
    markInvalid(timeInput, 'Elige el rango de horario para la entrega / recogida.');
  }

  if (notes.length > 200) {
    markInvalid(notesInput, 'Máximo 200 caracteres.');
  }

  const fullAddress = deliveryMethod === 'domicilio'
    ? `${address}, ${municipality}${reference ? ` (ref: ${reference})` : ''}`
    : '';

  return {
    ok, firstInvalid, name, phone, phoneLandline, deliveryMethod,
    municipality, address, reference, timeRange, sellerCode, notes, paysWith, fullAddress
  };
}

function totalOrderValue() {
  return getCartTotals().totalCents;
}

function productLines() {
  return cart.map((item) => {
    const variant = item.variant ? ` (${item.variant})` : '';
    return {
      name: `${item.quantity}x ${item.name}${variant}`
    };
  });
}

function productNamesText(lines) {
  return lines.map((line) => `• ${line.name}`).join('\n');
}

function valeGestorLine() {
  const gestor = STORE_CONFIG.gestor || {};
  return `Nombre y teléfono del gestor (se requiere para las dinámicas): ${gestor.name || '—'} (${gestor.phone || '—'})`;
}

function buildWhatsAppMessage(data, totalCents, orderCode, currency = 'USD') {
  const lines = productLines();
  const productsText = productNamesText(lines);
  const subtotalLabel = 'Subtotal de productos (confirmado por el servidor)';
  const pickupTotalLabel = 'Total de recogida (confirmado por el servidor)';

  const disclaimer = 'Revisar bien el producto una vez el cliente se vaya no hay devolución de ningún tipo.';
  const paymentMethod = 'Efectivo';

  if (data.deliveryMethod === 'recogida') {
    let vale = '🔱 *VALE DE RECOGIDA* 🔱';
    if (orderCode) vale += `\nNº de vale: ${orderCode}`;
    vale += '\n\n';
    vale += `Nombre del cliente: ${data.name}\n`;
    vale += `Teléfono: ${data.phone}\n`;
    vale += `Rango de horario de recogida: ${data.timeRange}\n`;
    vale += `Producto:\n${productsText}\n`;
    vale += `${subtotalLabel}: ${formatCents(totalCents, currency)}\n`;
    vale += `${pickupTotalLabel}: ${formatCents(totalCents, currency)}\n`;
    vale += `Forma de pago: ${paymentMethod}\n`;
    vale += `\n${valeGestorLine()}\n\n`;
    vale += disclaimer;
    return vale;
  }



  let vale = '🔱 *VALE DE MENSAJERÍA* 🔱';
  if (orderCode) vale += `\nNº de vale: ${orderCode}`;
  vale += '\n\n';
  vale += `Nombre del cliente: ${data.name}\n`;
  vale += `Dirección: ${data.address}\n`;
  vale += `Municipio: ${data.municipality}\n`;
  vale += `Punto de referencia: ${data.reference}\n`;
  vale += `Teléfono: ${data.phone}\n`;
  vale += `Teléfono fijo en caso de tener: ${data.phoneLandline || '—'}\n`;
  vale += `Rango de horario de mensajería: ${data.timeRange}\n`;
  vale += `Producto:\n${productsText}\n`;
  vale += `${subtotalLabel}: ${formatCents(totalCents, currency)}\n`;
  // Business rule: messenger cost is negotiated with the buyer, never calculated or added here.
  vale += 'Mensajería: pendiente de acuerdo directo con el comprador; no está incluida en el subtotal de productos.\n';
  vale += 'El coste de mensajería y el importe final se confirmarán directamente con el comprador antes de la entrega.\n';
  if (data.paysWith > 0) {
    vale += `Billete previsto por el cliente: ${formatCents(toCents(data.paysWith), currency)}\n`;
  }
  vale += `Forma de pago: ${paymentMethod}\n`;
  if (data.sellerCode) vale += `Código de vendedor: ${data.sellerCode}\n`;
  if (data.notes) vale += `Nota: ${data.notes}\n`;
  vale += `\n${valeGestorLine()}\n\n`;
  vale += `${disclaimer}\n`;

  return vale;
}
function buildWhatsAppUrl(message) {
  const phone = String(STORE_CONFIG.whatsappPhone || '').replace(/\D/g, '');
  if (phone.length < 8) {
    console.warn('[checkout] Configura un número de WhatsApp válido en js/config.js');
  }
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

// Enlace real en vez de window.open: funciona mejor en navegadores in-app
// (Instagram/Facebook) y con bloqueadores de popups.
function openWhatsApp(url) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}


function getPendingCheckoutAttempt() {
  if (pendingCheckoutAttemptInMemory) return { createdAt: Date.now() };
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_CHECKOUT_STORAGE_KEY) || 'null');
    return value && Number.isFinite(Number(value.createdAt)) ? value : null;
  } catch (_) {
    return null;
  }
}

function setPendingCheckoutAttempt() {
  pendingCheckoutAttemptInMemory = true;
  try {
    localStorage.setItem(PENDING_CHECKOUT_STORAGE_KEY, JSON.stringify({ createdAt: Date.now() }));
  } catch (error) {
    console.warn('[checkout] No se pudo conservar el bloqueo de verificación en este navegador.', error);
  }
}

function clearPendingCheckoutAttempt() {
  pendingCheckoutAttemptInMemory = false;
  try {
    localStorage.removeItem(PENDING_CHECKOUT_STORAGE_KEY);
  } catch (error) {
    console.warn('[checkout] No se pudo borrar el bloqueo local de verificación.', error);
  }
  renderPendingCheckoutState();
  setCheckoutBusy(false);
}

function renderPendingCheckoutState() {
  const form = document.getElementById('checkoutForm');
  const button = document.getElementById('checkoutBtn');
  if (!form || !button) return;

  let notice = document.getElementById('checkoutPendingNotice');
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'checkoutPendingNotice';
    notice.className = 'checkout-pending-notice';
    notice.setAttribute('role', 'alert');
    notice.setAttribute('aria-live', 'polite');

    const message = document.createElement('p');
    message.textContent = 'El último intento no pudo confirmarse por un problema de conexión. El pedido podría haberse registrado. No vuelvas a enviarlo hasta consultar con la tienda.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'checkout-pending-clear';
    retry.dataset.action = 'clear-pending-checkout';
    retry.textContent = 'Ya confirmé con la tienda que no existe el pedido';
    notice.append(message, retry);
    button.insertAdjacentElement('beforebegin', notice);
  }

  notice.hidden = !getPendingCheckoutAttempt();
}

function setCheckoutBusy(busy) {
  const button = document.getElementById('checkoutBtn');
  if (!button) return;

  const pending = Boolean(getPendingCheckoutAttempt());
  button.disabled = Boolean(busy) || pending || cart.length === 0;
  const label = button.querySelector('span');
  if (label) {
    label.textContent = busy ? 'Procesando…' : (pending ? 'Pedido pendiente de verificación' : 'Completar Pedido en WhatsApp');
  }
  renderPendingCheckoutState();
}

async function checkoutWhatsApp() {
  if (checkoutInProgress) return;
  if (getPendingCheckoutAttempt()) {
    renderPendingCheckoutState();
    showToast('Antes de reintentar, confirma con la tienda si el pedido anterior llegó a registrarse.');
    return;
  }
  if (referralResolutionPromise) await referralResolutionPromise;

  if (cart.length === 0) {
    showToast('Tu carrito está vacío');
    return;
  }

  // Revalidar el ajuste del servidor justo antes de registrar el pedido.
  // Si la recogida fue desactivada desde el panel, el checkout vuelve a mensajería.
  if (typeof refreshStoreSettings === 'function') await refreshStoreSettings();

  const data = validateCheckout();
  if (!data.ok) {
    if (data.firstInvalid) data.firstInvalid.focus();
    showToast('Revisa los datos de entrega');
    return;
  }

  checkoutInProgress = true;
  setCheckoutBusy(true);

  try {
    let totalCents;
    let orderCode = '';
    let currency = normalizeCurrency(cart[0]?.currency);

    try {
      const result = await createOrderInApi({
        name: data.name,
        phone: data.phone,
        address: data.fullAddress,
        notes: data.notes,
        deliveryMethod: data.deliveryMethod,
        sellerCode: data.sellerCode,
        items: cart.map((item) => {
          const payload = {
            product_id: item.id,
            variant: item.variant,
            quantity: item.quantity
          };
          if (item.variantId) payload.variant_id = item.variantId;
          return payload;
        })
      });

      totalCents = result.totalCents;
      currency = normalizeCurrency(result.currency);
      if (currency !== normalizeCurrency(cart[0]?.currency)) throw new Error('La moneda del pedido no coincide con el carrito. Actualiza los productos antes de reintentar.');
      orderCode = result.orderCode;
      rememberSellerCode(data.sellerCode);
      try {
        await recordReferralOrder(result, data.phone);
      } catch (referralError) {
        console.error('[referral] order attribution failed', referralError);
        showToast('Pedido registrado. La referencia no pudo guardarse; contacta con la tienda antes de cerrar esta página.');
      }
    } catch (error) {
      console.error('[checkout]', error);

      if (error && error.status === 0) {
        setPendingCheckoutAttempt();
        renderPendingCheckoutState();
        showToast('No se pudo confirmar el registro por falta de conexión. No se envió a WhatsApp y tu carrito se conserva. Contacta con la tienda antes de reintentar para evitar pedidos duplicados.');
        return;
      }

      showToast(error.message || 'No se pudo registrar el pedido');
      if (typeof refreshProductsFromServer === 'function') {
        await refreshProductsFromServer({ silent: true });
      }
      syncCartWithCatalog();
      return;
    }

    const message = buildWhatsAppMessage(data, totalCents, orderCode, currency);
    openWhatsApp(buildWhatsAppUrl(message));

    clearCart();
    closeCartDrawer();

    ['clientName', 'clientPhone', 'clientPhoneLandline', 'clientMunicipality', 'clientAddress',
      'clientReference', 'sellerCodeInput', 'clientNotes', 'clientPaymentNote'].forEach((id) => {
      const input = document.getElementById(id);
      if (input) input.value = '';
    });
    const timeInput = document.getElementById('clientTimeRange');
    if (timeInput) timeInput.value = '';

    showToast('Pedido registrado. Envía el mensaje en WhatsApp para confirmarlo.');
  } finally {
    checkoutInProgress = false;
    setCheckoutBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function setupCartEvents() {
  const overlay = document.getElementById('cartDrawerOverlay');

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;

    const action = trigger.getAttribute('data-action');
    if (action === 'open-cart') openCartDrawer();
    if (action === 'close-cart') closeCartDrawer();
    if (action === 'clear-pending-checkout') {
      clearPendingCheckoutAttempt();
      showToast('Bloqueo local retirado. Reintenta solo después de confirmar con la tienda que el pedido anterior no existe.');
    }
  });

  const checkoutForm = document.getElementById('checkoutForm');
  if (checkoutForm) {
    checkoutForm.addEventListener('submit', (event) => {
      event.preventDefault();
      checkoutWhatsApp();
    });
  }

  if (overlay) {
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeCartDrawer();
    });
  }

  const list = document.getElementById('cartItemsList');
  if (list) {
    list.addEventListener('click', (event) => {
      const qtyButton = event.target.closest('[data-qty]');
      if (qtyButton) {
        updateCartItemQty(
          qtyButton.getAttribute('data-cart-key'),
          Number(qtyButton.getAttribute('data-qty'))
        );
        return;
      }

      const removeButton = event.target.closest('[data-remove]');
      if (removeButton) removeFromCart(removeButton.getAttribute('data-remove'));
    });
  }

  ['clientName', 'clientPhone', 'clientPhoneLandline', 'clientMunicipality', 'clientAddress',
    'clientReference', 'sellerCodeInput', 'clientNotes', 'clientPaymentNote'].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('input', () => setFieldError(input, ''));
  });

  const methodInput = document.getElementById('deliveryMethod');
  if (methodInput) {
    methodInput.addEventListener('change', () => {
      setFieldError(methodInput, '');
      refreshCheckoutFields();
    });
    refreshCheckoutFields();
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeCartDrawer();
      return;
    }

    if (event.key === 'Tab' && overlay && overlay.classList.contains('open')) {
      trapTab(event, overlay.querySelector('.cart-drawer'));
    }
  });
}
