// js/store.js — Catálogo, búsqueda, filtros y modal de producto.
// La fuente es Supabase; localStorage solo acelera la primera pintura.

let currentCategory = new URLSearchParams(window.location.search).get('categoria') || 'moda';

function isFashionCategoryKey(value) {
  const key = String(value || '').trim().toLocaleLowerCase('es');
  return /^(moda|ropa(?:-|$)|zapatos?(?:-|$)|calzado(?:-|$)|zapatillas?(?:-|$)|accesorios?(?:-|$))/.test(key);
}

function isFashionProduct(product) {
  return Boolean(product && (product.fashionType || product.manualFashion === true || isFashionCategoryKey(product.category)));
}

function fashionProductTypeLabel(product) {
  return product.fashionType ? fashionTypeLabel(product.fashionType) : getCategoryLabel(product.category);
}
let searchQuery = '';
let selectedVariant = null;
let selectedVariantId = null;
let currentModalProduct = null;
const fashionFilterState = { type: 'all', brand: 'all', size: 'all', condition: 'all', availability: 'all', currency: 'all', priceMin: '', priceMax: '' };
let shareProduct = null;
let shareLastFocused = null;
let shareOpenedFromProductModal = false;
let lastSharedProductId = null;
let currentModalQty = 1;
let modalLastFocused = null;
let catalogState = 'loading';
let catalogError = '';
let promotionBoundaryTimer = null;

document.addEventListener('DOMContentLoaded', () => {
  applyStoreConfig();
  renderCategories();
  setupCategoryEvents();
  setupCatalogEvents();
  setupSearchEvents();
  setupFashionFilterEvents();
  setupModalEvents();
  setupShareEvents();
  window.addEventListener('storage', handleStorageChange);

  catalogState = getCachedProducts().length > 0 ? 'ready' : 'loading';
  renderCatalog();
  refreshCategoriesFromServer();
  refreshStoreSettings();
  refreshStorePromotion();
  refreshProductsFromServer();
});

/* ------------------------------------------------------------------ */
/* Sincronización con Supabase                                         */
/* ------------------------------------------------------------------ */

async function refreshStoreSettings() {
  try {
    const settings = await fetchStoreSettingsFromApi();
    STORE_CONFIG.checkout.allowPickup = settings.allowPickup === true;
  } catch (error) {
    // Fallar cerrado: si no se puede verificar el ajuste, no ofrecer recogida.
    STORE_CONFIG.checkout.allowPickup = false;
    console.warn('[store-settings] No se pudo verificar la disponibilidad de recogida.', error);
  }
  if (typeof refreshCheckoutFields === 'function') refreshCheckoutFields();
}

async function refreshStorePromotion() {
  const [storeResult, fashionResult] = await Promise.allSettled([
    fetchStorePromotionFromApi({ scope: 'store' }),
    fetchStorePromotionFromApi({ scope: 'fashion' })
  ]);
  setActiveStorePromotion(storeResult.status === 'fulfilled' ? storeResult.value : null);
  setActiveFashionPromotion(fashionResult.status === 'fulfilled' ? fashionResult.value : null);
  if (storeResult.status === 'rejected') console.warn('[promotion] No se pudo actualizar la promoción general.', storeResult.reason);
  if (fashionResult.status === 'rejected') console.warn('[promotion] No se pudo actualizar la promoción de Moda.', fashionResult.reason);
  schedulePromotionBoundaryRefresh();
  renderCatalog();
  if (currentModalProduct) openProductModal(currentModalProduct.id);
  if (typeof syncCartWithCatalog === 'function') syncCartWithCatalog();
}

function schedulePromotionBoundaryRefresh() {
  if (promotionBoundaryTimer) clearTimeout(promotionBoundaryTimer);
  promotionBoundaryTimer = null;
  const now = Date.now();
  const boundaries = [];
  const addBoundary = (value) => {
    const time = value ? Date.parse(value) : NaN;
    if (Number.isFinite(time) && time > now) boundaries.push(time);
  };
  addBoundary(activeStorePromotion?.startsAt);
  addBoundary(activeStorePromotion?.endsAt);
  addBoundary(activeFashionPromotion?.startsAt);
  addBoundary(activeFashionPromotion?.endsAt);
  getCachedProducts().forEach((product) => {
    if (product.discountEnabled) {
      addBoundary(product.discountStartsAt);
      addBoundary(product.discountEndsAt);
    }
  });
  if (!boundaries.length) return;
  const delay = Math.max(50, Math.min(2147483000, Math.min(...boundaries) - now + 100));
  promotionBoundaryTimer = setTimeout(() => {
    renderCatalog();
    if (currentModalProduct) openProductModal(currentModalProduct.id);
    if (typeof syncCartWithCatalog === 'function') syncCartWithCatalog();
    schedulePromotionBoundaryRefresh();
  }, delay);
}

async function refreshProductsFromServer(options = {}) {
  const silent = Boolean(options.silent);
  const cached = getCachedProducts();

  if (!silent && cached.length === 0) {
    catalogState = 'loading';
    catalogError = '';
    renderCatalog();
  }

  try {
    const products = await fetchProductsFromApi();
    setCachedProducts(products);
    schedulePromotionBoundaryRefresh();
    catalogState = 'ready';
    catalogError = '';

    if (typeof syncCartWithCatalog === 'function') syncCartWithCatalog();
    renderCatalog();

    if (currentModalProduct) {
      const stillExists = products.find((product) => product.id === currentModalProduct.id);
      if (stillExists) {
        openProductModal(stillExists.id);
      } else {
        closeProductModal();
        showToast('El producto que estabas viendo ya no está disponible');
      }
    }

    openSharedProductFromUrl(products);
    return products;
  } catch (error) {
    console.error('[catalog]', error);
    catalogError = error.message || 'No se pudo cargar el catálogo';
    catalogState = getCachedProducts().length > 0 ? 'ready' : 'error';
    renderCatalog();

    if (catalogState === 'ready') {
      showToast('Sin conexión: mostrando el catálogo guardado');
    }

    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Categorías                                                          */
/* ------------------------------------------------------------------ */

async function refreshCategoriesFromServer() {
  try {
    const categories = await fetchCategoriesFromApi();
    STORE_CONFIG.categories = categories;
    renderCategories();
    renderCatalog();
  } catch (error) {
    console.error('[categories]', error);
    showToast('No se pudieron sincronizar las categorías; se muestran las predeterminadas.');
  }
}

function renderCategories() {
  const container = document.getElementById('categoriesPills');
  if (!container) return;

  const primaryFashionCategory = STORE_CONFIG.categories.filter((category) => category.key === 'moda');
  const secondaryCategories = STORE_CONFIG.categories
    .filter((category) => !isFashionCategoryKey(category.key))
    .sort((left, right) => String(left.label).localeCompare(String(right.label), 'es'));
  const orderedCategories = [...primaryFashionCategory, ...secondaryCategories];
  const options = orderedCategories.map((category) => ({
    key: category.key,
    label: `${category.emoji} ${category.label}`
  })).concat([{ key: 'all', label: 'Todo el catálogo' }]);

  if (!options.some((option) => option.key === currentCategory)) {
    currentCategory = 'all';
  }

  container.innerHTML = options
    .map((option) => {
      const isActive = option.key === currentCategory;
      return `<button type="button" class="cat-btn${isActive ? ' active' : ''}" data-cat="${escapeHtml(option.key)}" aria-pressed="${isActive}">${escapeHtml(option.label)}</button>`;
    })
    .join('');
}

function setupCategoryEvents() {
  const container = document.getElementById('categoriesPills');
  if (!container) return;

  container.addEventListener('click', (event) => {
    const button = event.target.closest('.cat-btn');
    if (!button) return;

    currentCategory = button.getAttribute('data-cat') || 'all';
    const categoryUrl = new URL(window.location.href);
    if (currentCategory === 'all') categoryUrl.searchParams.delete('categoria');
    else categoryUrl.searchParams.set('categoria', currentCategory);
    window.history.replaceState({}, '', `${categoryUrl.pathname}${categoryUrl.search}${categoryUrl.hash}`);

    container.querySelectorAll('.cat-btn').forEach((item) => {
      const isActive = item === button;
      item.classList.toggle('active', isActive);
      item.setAttribute('aria-pressed', String(isActive));
    });

    renderCatalog();
  });
}

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

function buildSrcset(url) {
  if (typeof url !== 'string') return '';

  // Imágenes locales: pN-M-800.webp + pN-M-400.webp
  if (/^\/img\/.+-800\.webp$/.test(url)) {
    return `${url.replace(/-800\.webp$/, '-400.webp')} 400w, ${url} 800w`;
  }

  // Compatibilidad con imágenes externas de Unsplash.
  if (!/^https:\/\/images\.unsplash\.com\//i.test(url)) return '';
  if (!/[?&]w=\d+/.test(url)) return '';
  return [320, 640, 800]
    .map((width) => `${url.replace(/([?&])w=\d+/, `$1w=${width}`)} ${width}w`)
    .join(', ');
}

function renderProductCard(product) {
  const canBeOrdered = productCanBeOrdered(product);
  const supplierAvailable = product.stock <= 0 && product.supplierAvailable;
  const availabilityLabel = product.salesStatus !== 'disponible' ? productSalesStatusLabel(product) : (supplierAvailable ? 'Disponible con proveedor' : (canBeOrdered ? `${product.stock} en stock` : 'Agotado'));
  const srcset = buildSrcset(product.images[0]);
  const badgeLabel = product.badge === 'Nuevo' ? 'Recién añadido' : product.badge;

  return `
    <article class="product-card${canBeOrdered ? '' : ' is-out'}" data-id="${escapeHtml(product.id)}">
      <div class="product-thumb-wrap">
        <img
          src="${escapeHtml(product.images[0])}"
          ${srcset ? `srcset="${escapeHtml(srcset)}" sizes="(max-width: 700px) 92vw, 300px"` : ''}
          alt="${escapeHtml(product.name)}"
          width="600" height="600" loading="lazy" decoding="async">
        ${badgeLabel ? `<span class="badge-float">${escapeHtml(badgeLabel)}</span>` : ''}
        <span class="stock-indicator${canBeOrdered ? '' : ' out'}">
          <span class="stock-dot" aria-hidden="true"></span>
          ${availabilityLabel}
        </span>
      </div>
      <div class="product-info">
        <span class="product-category">${escapeHtml(getCategoryLabel(product.category))}</span>
        ${product.subcategory && product.category !== 'moda' ? `<span class="product-subcategory">${escapeHtml(product.subcategory)}</span>` : ''}
        ${product.fashionType || product.manualFashion === true ? `<div class="product-fashion-meta">${product.fashionType ? `<span>${escapeHtml(fashionTypeLabel(product.fashionType))}</span>` : ''}${product.inventoryPolicy === 'unique_lot' ? '<span class="fashion-scarcity-badge">Pieza única</span>' : (product.inventoryPolicy === 'replenishable' ? '<span>Artículo reponible</span>' : '')}${product.brand ? `<span>${escapeHtml(product.brand)}</span>` : ''}${fashionVariantSizes(product).length ? `<span>Tallas / opciones: ${escapeHtml(fashionVariantSizes(product).join(', '))}</span>` : ''}${product.condition ? `<span class="product-condition-label">Condición: ${escapeHtml(product.condition)}</span>` : ''}${product.manualFashion === true ? '<span class="shared-stock-card-note">Stock compartido</span>' : ''}</div>` : ''}
        <h3 class="product-title">
          <button type="button" class="product-title-btn" data-open="${escapeHtml(product.id)}">${escapeHtml(product.name)}</button>
        </h3>
        <p class="product-desc-snippet">${escapeHtml(product.description)}</p>
        <div class="product-bottom-row">
          <div class="product-price">${getEffectiveDiscountPercent(product) > 0 ? `<del>${escapeHtml(formatMoney(product.price, product.currency))}</del> <strong>${escapeHtml(formatMoney(getEffectiveProductPrice(product), product.currency))}</strong> <span class="discount-badge">-${escapeHtml(getEffectiveDiscountPercent(product))}%</span>` : escapeHtml(formatMoney(product.price, product.currency))}</div>
          <div class="product-actions">
            <button type="button" class="btn-share-quick" data-share="${escapeHtml(product.id)}"
              aria-label="Compartir ${escapeHtml(product.name)}" title="Compartir producto">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle>
                <path d="m8.6 10.7 6.8-4.4M8.6 13.3l6.8 4.4"></path>
              </svg>
            </button>
            <button type="button" class="btn-add-quick" data-add="${escapeHtml(product.id)}"
              ${canBeOrdered ? '' : 'disabled'}
              aria-label="Añadir ${escapeHtml(product.name)} al carrito">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderCatalogStatus(html) {
  const container = document.getElementById('productsGrid');
  const countEl = document.getElementById('productsCount');
  if (countEl) countEl.textContent = '';
  if (container) container.innerHTML = `<div class="catalog-status">${html}</div>`;
}

function fashionTypeLabel(type) {
  return formatFashionTypeLabel(type);
}

function fashionVariantSizes(product) {
  if (product.manualFashion === true) {
    return Array.isArray(product.variants) ? product.variants : [];
  }
  if (Array.isArray(product.inventoryVariants) && product.inventoryVariants.length) {
    return product.inventoryVariants.map((variant) => variant?.size || variant?.label).filter(Boolean);
  }
  return product.variants || [];
}

function fillFashionFilter(select, values, firstLabel) {
  if (!select) return;
  const current = select.value || 'all';
  const unique = Array.from(new Set(values.filter(Boolean))).sort((a, b) => String(a).localeCompare(String(b), 'es'));
  select.innerHTML = `<option value='all'>${escapeHtml(firstLabel)}</option>` + unique.map((value) => `<option value='${escapeHtml(value)}'>${escapeHtml(value)}</option>`).join('');
  select.value = unique.includes(current) ? current : 'all';
}

function renderFashionFilters(products) {
  const section = document.getElementById('fashionFilters');
  if (!section) return;
  const fashionProducts = products.filter(isFashionProduct);
  const shouldShow = currentCategory === 'moda' || (currentCategory === 'all' && fashionProducts.length > 0);
  section.hidden = !shouldShow;
  const spotlight = document.getElementById('fashionSpotlight');
  if (spotlight) spotlight.hidden = !shouldShow;
  const heading = document.getElementById('catalogHeading');
  if (heading) heading.textContent = currentCategory === 'moda' ? 'Moda disponible' : 'Catálogo disponible';
  if (!shouldShow) return;
  fillFashionFilter(document.getElementById('fashionTypeFilter'), fashionProducts.map(fashionProductTypeLabel), 'Todos');
  fillFashionFilter(document.getElementById('fashionBrandFilter'), fashionProducts.map((product) => product.brand), 'Todas');
  fillFashionFilter(document.getElementById('fashionSizeFilter'), fashionProducts.flatMap(fashionVariantSizes), 'Todas');
  fillFashionFilter(document.getElementById('fashionConditionFilter'), fashionProducts.map((product) => product.condition), 'Todas');
  Object.entries({ type: 'fashionTypeFilter', brand: 'fashionBrandFilter', size: 'fashionSizeFilter', condition: 'fashionConditionFilter', availability: 'fashionAvailabilityFilter', currency: 'fashionCurrencyFilter', priceMin: 'fashionPriceMin', priceMax: 'fashionPriceMax' }).forEach(([key, id]) => {
    const input = document.getElementById(id);
    if (input && input.value !== fashionFilterState[key]) input.value = fashionFilterState[key];
  });
}

function setupFashionFilterEvents() {
  const section = document.getElementById('fashionFilters');
  if (!section) return;
  section.addEventListener('change', (event) => {
    const input = event.target.closest('[data-fashion-filter]');
    if (!input) return;
    const key = input.getAttribute('data-fashion-filter');
    const stateKey = key === 'price-min' ? 'priceMin' : (key === 'price-max' ? 'priceMax' : key);
    fashionFilterState[stateKey] = input.value.trim();
    renderCatalog();
  });
  section.addEventListener('input', (event) => {
    const input = event.target.closest('[data-fashion-filter="price-min"], [data-fashion-filter="price-max"]');
    if (!input) return;
    const key = input.getAttribute('data-fashion-filter') === 'price-min' ? 'priceMin' : 'priceMax';
    fashionFilterState[key] = input.value.trim();
    renderCatalog();
  });
  document.getElementById('clearFashionFilters')?.addEventListener('click', () => {
    Object.keys(fashionFilterState).forEach((key) => { fashionFilterState[key] = ['priceMin', 'priceMax'].includes(key) ? '' : 'all'; });
    renderCatalog();
  });
}

function productMatchesFashionFilters(product) {
  if (currentCategory !== 'moda' && currentCategory !== 'all') return true;
  if (!isFashionProduct(product)) {
    if (fashionFilterState.currency !== 'all' && normalizeCurrency(product.currency) !== fashionFilterState.currency) return false;
    if (fashionFilterState.currency === 'all' && (fashionFilterState.priceMin !== '' || fashionFilterState.priceMax !== '')) return false;
    if (fashionFilterState.priceMin !== '' && product.price < Number(fashionFilterState.priceMin)) return false;
    if (fashionFilterState.priceMax !== '' && product.price > Number(fashionFilterState.priceMax)) return false;
    return true;
  }
  if (fashionFilterState.type !== 'all' && fashionProductTypeLabel(product) !== fashionFilterState.type) return false;
  if (fashionFilterState.brand !== 'all' && product.brand !== fashionFilterState.brand) return false;
  if (fashionFilterState.condition !== 'all' && product.condition !== fashionFilterState.condition) return false;
  if (fashionFilterState.size !== 'all' && !fashionVariantSizes(product).includes(fashionFilterState.size)) return false;
  if (fashionFilterState.availability === 'available' && !productCanBeOrdered(product)) return false;
  if (fashionFilterState.availability === 'reserved' && product.salesStatus !== 'reservado') return false;
  if (fashionFilterState.availability === 'sold' && product.salesStatus !== 'vendido') return false;
  if (fashionFilterState.availability === 'out' && (product.salesStatus !== 'disponible' || productCanBeOrdered(product))) return false;
  if (fashionFilterState.currency !== 'all' && normalizeCurrency(product.currency) !== fashionFilterState.currency) return false;
  if (fashionFilterState.currency === 'all' && (fashionFilterState.priceMin !== '' || fashionFilterState.priceMax !== '')) return false;
  if (fashionFilterState.priceMin !== '' && product.price < Number(fashionFilterState.priceMin)) return false;
  if (fashionFilterState.priceMax !== '' && product.price > Number(fashionFilterState.priceMax)) return false;
  return true;
}

function renderCatalog() {
  const container = document.getElementById('productsGrid');
  const countEl = document.getElementById('productsCount');
  if (!container) return;

  const products = getCachedProducts().filter((product) => product.active !== false);

  renderFashionFilters(products);

  if (products.length === 0 && catalogState === 'loading') {
    renderCatalogStatus(`
      <div class="catalog-spinner" aria-hidden="true"></div>
      <h3>Cargando catálogo…</h3>
      <p>Estamos consultando los productos disponibles.</p>
    `);
    return;
  }

  if (products.length === 0 && catalogState === 'error') {
    renderCatalogStatus(`
      <h3>No se pudo cargar el catálogo</h3>
      <p>${escapeHtml(catalogError || 'Revisa tu conexión e inténtalo de nuevo.')}</p>
      <button type="button" class="btn-retry" data-action="retry-products">Reintentar</button>
    `);
    return;
  }

  if (products.length === 0) {
    renderCatalogStatus(`
      <h3>Catálogo vacío</h3>
      <p>Todavía no hay productos publicados.</p>
      <button type="button" class="btn-retry" data-action="retry-products">Actualizar</button>
    `);
    return;
  }

  const query = searchQuery.toLowerCase();

  const filtered = products.filter((product) => {
    if (currentCategory === 'moda') {
      if (!isFashionProduct(product)) return false;
    } else if (currentCategory !== 'all' && product.category !== currentCategory) return false;
    if (!productMatchesFashionFilters(product)) return false;
    if (!query) return true;
    const fashionAttributes = [product.brand || '', product.condition || '', fashionTypeLabel(product.fashionType), ...fashionVariantSizes(product), ...(product.inventoryVariants || []).map((variant) => variant.color || '')];
    const haystack = [product.name, product.description, getCategoryLabel(product.category), product.variants.join(' '), product.badge || '', ...fashionAttributes].join(' ').toLowerCase();
    return haystack.includes(query);
  });

  if (countEl) {
    countEl.textContent = `${filtered.length} producto${filtered.length === 1 ? '' : 's'} disponible${filtered.length === 1 ? '' : 's'}`;
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-catalog">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <h3>No encontramos coincidencias</h3>
        <p>Intenta con otra palabra clave o explora otra categoría.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(renderProductCard).join('');

  // Respaldo visual si una URL de imagen está rota o ya no existe.
  container.querySelectorAll('.product-thumb-wrap img').forEach((image) => {
    image.addEventListener('error', () => {
      image.removeAttribute('srcset');
      image.src = PRODUCT_PLACEHOLDER_IMAGE;
    }, { once: true });
  });
}

function handleStorageChange(event) {
  if (event.key !== STORAGE_KEYS.products) return;

  renderCatalog();

  if (currentModalProduct) {
    const stillExists = getCachedProducts().find((product) => product.id === currentModalProduct.id);
    if (stillExists) {
      openProductModal(stillExists.id);
    } else {
      closeProductModal();
    }
  }
}

function setupCatalogEvents() {
  const container = document.getElementById('productsGrid');
  if (!container) return;

  container.addEventListener('click', (event) => {
    const retryButton = event.target.closest('[data-action="retry-products"]');
    if (retryButton) {
      refreshProductsFromServer();
      return;
    }

    const addButton = event.target.closest('[data-add]');
    if (addButton) {
      event.stopPropagation();
      if (addButton.disabled) return;
      const product = findProduct(addButton.getAttribute('data-add'));
      if (product && product.inventoryVariants && product.inventoryVariants.length > 0) openProductModal(product.id);
      else addToCart(addButton.getAttribute('data-add'), 1);
      return;
    }

    const shareButton = event.target.closest('[data-share]');
    if (shareButton) {
      event.stopPropagation();
      openProductShare(shareButton.getAttribute('data-share'));
      return;
    }

    const openButton = event.target.closest('[data-open]');
    if (openButton) {
      openProductModal(openButton.getAttribute('data-open'));
      return;
    }

    const card = event.target.closest('.product-card');
    if (card) openProductModal(card.getAttribute('data-id'));
  });
}

/* ------------------------------------------------------------------ */
/* Búsqueda                                                            */
/* ------------------------------------------------------------------ */

function setupSearchEvents() {
  const input = document.getElementById('searchInput');
  if (!input) return;

  input.addEventListener('input', debounce((event) => {
    searchQuery = event.target.value.trim();
    renderCatalog();
  }, 120));
}

/* ------------------------------------------------------------------ */
/* Modal de producto                                                   */
/* ------------------------------------------------------------------ */

function setModalGallery(product) {
  const mainImage = document.getElementById('modalMainImg');
  const thumbsContainer = document.getElementById('modalThumbs');
  if (!mainImage || !thumbsContainer) return;

  mainImage.src = product.images[0];
  mainImage.alt = product.name;

  if (product.images.length > 1) {
    thumbsContainer.hidden = false;
    thumbsContainer.innerHTML = product.images
      .map((url, index) => `
        <button type="button" class="thumb-item${index === 0 ? ' active' : ''}"
          data-thumb="${escapeHtml(url)}" aria-pressed="${index === 0}"
          aria-label="Ver imagen ${index + 1} de ${product.images.length}">
          <img src="${escapeHtml(smallImageUrl(url))}" alt="" width="65" height="65" loading="lazy" decoding="async">
        </button>
      `)
      .join('');
  } else {
    thumbsContainer.hidden = true;
    thumbsContainer.innerHTML = '';
  }
}

function setModalVariants(product) {
  const section = document.getElementById('modalVariantsSection');
  const list = document.getElementById('modalVariantsList');
  if (!section || !list) return;
  const title = document.getElementById('modalVariantsTitle');
  if (product.manualFashion === true) {
    const options = Array.isArray(product.variants) ? product.variants : [];
    if (title) title.textContent = 'Tallas / opciones informativas:';
    section.hidden = options.length === 0;
    list.innerHTML = options.map((option, index) => {
      const selectedNow = option === selectedVariant || (!selectedVariant && index === 0);
      return `<button type='button' class='variant-btn${selectedNow ? ' selected' : ''}' data-variant='${escapeHtml(option)}' aria-pressed='${selectedNow}'>${escapeHtml(option)}</button>`;
    }).join('');
  } else if (Array.isArray(product.inventoryVariants) && product.inventoryVariants.length > 0) {
    if (title) title.textContent = 'Opciones / Variantes disponibles:';
    const available = product.inventoryVariants.filter((variant) => variant.active && variant.stock > 0);
    if (!selectedVariantId || !available.some((variant) => variant.id === selectedVariantId)) selectedVariantId = available[0]?.id || null;
    const selected = available.find((variant) => variant.id === selectedVariantId);
    selectedVariant = selected ? selected.label : null;
    const stockEl = document.getElementById('modalStock');
    if (stockEl) stockEl.textContent = selected ? `${selected.stock} disponibles en esta variante` : 'Todas las variantes están agotadas';
    section.hidden = false;
    list.innerHTML = product.inventoryVariants.map((variant) => {
      const inStock = variant.active && variant.stock > 0;
      const selectedNow = variant.id === selectedVariantId;
      const detail = [variant.size, variant.sizeSystem, variant.color].filter(Boolean).join(' · ');
      return `<button type='button' class='variant-btn${selectedNow ? ' selected' : ''}${inStock ? '' : ' is-unavailable'}' data-variant='${escapeHtml(variant.label)}' data-variant-id='${escapeHtml(variant.id)}' aria-pressed='${selectedNow}' ${inStock ? '' : 'disabled'}><span>${escapeHtml(variant.label)}</span>${detail ? `<small>${escapeHtml(detail)}</small>` : ''}<small>${inStock ? `${variant.stock} disponible(s)` : 'Agotada'}</small></button>`;
    }).join('');
  } else if (product.variants.length > 0) {
    if (title) title.textContent = 'Opciones / Variantes disponibles:';
    section.hidden = false;
    list.innerHTML = product.variants.map((variant, index) => `<button type='button' class='variant-btn${index === 0 ? ' selected' : ''}' data-variant='${escapeHtml(variant)}' aria-pressed='${index === 0}'>${escapeHtml(variant)}</button>`).join('');
  } else {
    if (title) title.textContent = 'Opciones / Variantes disponibles:';
    selectedVariantId = null;
    selectedVariant = null;
    section.hidden = true;
    list.innerHTML = '';
  }
}

function openProductModal(productId) {
  const product = getCachedProducts().find((item) => item.id === productId);
  if (!product) {
    showToast('Ese producto ya no está disponible');
    return;
  }

  currentModalProduct = product;
  selectedVariantId = null;
  selectedVariant = product.variants.length > 0 ? product.variants[0] : null;
  currentModalQty = 1;

  document.getElementById('modalCat').textContent = getCategoryLabel(product.category);
  document.getElementById('modalTitle').textContent = product.name;
  const modalDiscount = getEffectiveDiscountPercent(product);
  document.getElementById('modalPrice').innerHTML = modalDiscount > 0
    ? `<del>${escapeHtml(formatMoney(product.price, product.currency))}</del> <strong>${escapeHtml(formatMoney(getEffectiveProductPrice(product), product.currency))}</strong> <span class="discount-badge">-${escapeHtml(modalDiscount)}%</span>`
    : escapeHtml(formatMoney(product.price, product.currency));
  document.getElementById('modalDesc').textContent = product.description;
  document.getElementById('modalQty').textContent = '1';
  const fashionMeta = document.getElementById('modalFashionMeta');
  if (fashionMeta) {
    const policyLabel = product.inventoryPolicy === 'unique_lot' ? 'Pieza única' : (product.inventoryPolicy === 'replenishable' ? 'Artículo reponible' : '');
    const details = [product.fashionType ? fashionTypeLabel(product.fashionType) : '', policyLabel, product.brand || '', product.condition ? `Condición: ${product.condition}` : ''].filter(Boolean);
    fashionMeta.hidden = details.length === 0;
    fashionMeta.textContent = details.join(' · ');
  }

  const stockEl = document.getElementById('modalStock');
  if (stockEl) {
    const canBeOrdered = productCanBeOrdered(product);
    stockEl.textContent = product.salesStatus !== 'disponible' ? productSalesStatusLabel(product) : (product.stock > 0 ? `${product.stock} unidades disponibles` : (product.supplierAvailable ? 'Disponible con proveedor' : 'Producto agotado'));
    stockEl.className = `modal-stock${canBeOrdered ? '' : ' out'}`;
  }
  const sharedStockNote = document.getElementById('modalSharedStockNote');
  if (sharedStockNote) sharedStockNote.hidden = product.manualFashion !== true;

  const addButton = document.getElementById('modalAddBtn');
  if (addButton) {
    const canBeOrdered = productCanBeOrdered(product);
    addButton.disabled = !canBeOrdered;
    addButton.querySelector('span').textContent = canBeOrdered ? 'Añadir al Carrito' : (product.salesStatus !== 'disponible' ? productSalesStatusLabel(product) : 'Agotado');
  }

  setModalGallery(product);
  setModalVariants(product);

  const overlay = document.getElementById('productModalOverlay');
  if (overlay) {
    modalLastFocused = document.activeElement;
    overlay.classList.add('active');
    overlay.setAttribute('aria-hidden', 'false');
    lockPageScroll();
    focusFirst(overlay);
  }
}

function closeProductModal() {
  const overlay = document.getElementById('productModalOverlay');
  if (!overlay || !overlay.classList.contains('active')) return;

  overlay.classList.remove('active');
  overlay.setAttribute('aria-hidden', 'true');
  currentModalProduct = null;
  selectedVariant = null;
  selectedVariantId = null;
  unlockPageScroll();

  if (modalLastFocused && typeof modalLastFocused.focus === 'function') {
    modalLastFocused.focus();
  }
  modalLastFocused = null;
}

function switchModalGalleryImage(url, button) {
  const mainImage = document.getElementById('modalMainImg');
  if (mainImage) mainImage.src = url;

  const thumbs = document.querySelectorAll('#modalThumbs .thumb-item');
  thumbs.forEach((thumb) => {
    const isActive = thumb === button;
    thumb.classList.toggle('active', isActive);
    thumb.setAttribute('aria-pressed', String(isActive));
  });
}

function selectVariant(variantName, button) {
  selectedVariant = variantName;
  selectedVariantId = button?.getAttribute('data-variant-id') || null;
  if (selectedVariantId && currentModalProduct) {
    currentModalQty = Math.min(currentModalQty, Math.max(1, productCartLimit(currentModalProduct, selectedVariantId)));
  }
  const qtyEl = document.getElementById('modalQty');
  if (qtyEl) qtyEl.textContent = String(currentModalQty);
  const stockEl = document.getElementById('modalStock');
  if (stockEl && currentModalProduct && selectedVariantId) {
    const variant = currentModalProduct.inventoryVariants.find((item) => item.id === selectedVariantId);
    stockEl.textContent = variant ? `${variant.stock} disponibles en esta variante` : 'Variante no disponible';
  }

  const buttons = document.querySelectorAll('#modalVariantsList .variant-btn');
  buttons.forEach((item) => {
    const isActive = item === button;
    item.classList.toggle('selected', isActive);
    item.setAttribute('aria-pressed', String(isActive));
  });
}

function changeModalQty(delta) {
  const max = currentModalProduct ? Math.max(1, productCartLimit(currentModalProduct, selectedVariantId)) : 1;
  currentModalQty = Math.min(max, Math.max(1, currentModalQty + delta));

  const qtyEl = document.getElementById('modalQty');
  if (qtyEl) qtyEl.textContent = String(currentModalQty);
}

function getProductShareUrl(product) {
  return new URL(`/share/${encodeURIComponent(product.id)}`, window.location.origin).toString();
}

function getProductShareMessage(product, productUrl) {
  const description = String(product.description || '').trim();
  // Colocar la URL como primer elemento ayuda a que WhatsApp detecte el enlace
  // principal y genere la tarjeta Open Graph del producto.
  return [
    productUrl,
    `🛍️ ${product.name}`,
    description
  ].filter(Boolean).join('\n\n');
}

async function getStoreShareUrl() {
  const url = new URL('/share-store', window.location.origin);
  const session = typeof readSupabaseSession === 'function' ? readSupabaseSession() : null;
  if (session?.access_token && typeof getProfile === 'function') {
    try {
      const profile = await getProfile();
      if (profile?.referralCode) url.searchParams.set('ref', profile.referralCode);
    } catch (error) { console.warn('[share] could not load personal referral code', error); }
  }
  return url.toString();
}
async function openStoreShare() {
  shareProduct = null;
  shareLastFocused = document.activeElement;
  shareOpenedFromProductModal = false;
  const overlay = document.getElementById('shareSheetOverlay');
  if (!overlay) return;
  const title = document.getElementById('shareSheetTitle');
  const name = document.getElementById('shareSheetProductName');
  if (title) title.textContent = 'Compartir RamiroX Market';
  if (name) name.textContent = 'Preparando tu enlace personal…';
  const storeUrl = await getStoreShareUrl();
  const hasReferral = new URL(storeUrl).searchParams.has('ref');
  if (name) name.textContent = hasReferral ? 'Tu enlace personal de referencia · Catálogo completo' : 'Catálogo completo · Moda, tecnología y hogar';
  const message = ['🛍️ RamiroX Market', 'Explora el catálogo y coordina tu pedido por WhatsApp.', storeUrl].join('\n\n');
  const encodedUrl = encodeURIComponent(storeUrl), encodedMessage = encodeURIComponent(message);
  const links = {
    whatsapp: `https://wa.me/?text=${encodedMessage}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
    telegram: `https://t.me/share/url?url=${encodedUrl}&text=${encodedMessage}`
  };
  Object.entries(links).forEach(([target, href]) => {
    const link = overlay.querySelector(`[data-share-target="${target}"]`);
    if (link) link.href = href;
  });
  overlay.hidden = false;
  overlay.classList.add('active');
  overlay.setAttribute('aria-hidden', 'false');
  overlay.querySelector('[data-share-target="close"]')?.focus();
}
async function shareStoreTo(target) {
  const storeUrl = await getStoreShareUrl();
  const message = ['🛍️ RamiroX Market', 'Explora el catálogo y coordina tu pedido por WhatsApp.', storeUrl].join('\n\n');
  if (target === 'system') {
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: 'RamiroX Market', text: message, url: storeUrl }); closeProductShare(); }
      catch (error) { if (error?.name !== 'AbortError') { console.error('[share] native store share failed', error); showToast('No se pudo abrir el menú de compartir'); } }
    } else { closeProductShare(); await copyProductShareLink(storeUrl); }
    return;
  }
  if (target === 'copy') { closeProductShare(); await copyProductShareLink(storeUrl); }
}

function openProductShare(productId) {
  const product = findProduct(productId);
  if (!product) return;

  shareProduct = product;
  shareLastFocused = document.activeElement;
  const productOverlay = document.getElementById('productModalOverlay');
  shareOpenedFromProductModal = Boolean(currentModalProduct && productOverlay && productOverlay.classList.contains('active'));
  if (shareOpenedFromProductModal) {
    productOverlay.setAttribute('aria-hidden', 'true');
    productOverlay.setAttribute('aria-modal', 'false');
  }
  const overlay = document.getElementById('shareSheetOverlay');
  const title = document.getElementById('shareSheetProductName');
  if (!overlay) return;

  const sheetTitle = document.getElementById('shareSheetTitle');
  if (sheetTitle) sheetTitle.textContent = 'Compartir producto';
  if (title) title.textContent = product.name;
  const productUrl = getProductShareUrl(product);
  const encodedUrl = encodeURIComponent(productUrl);
  const encodedMessage = encodeURIComponent(getProductShareMessage(product, productUrl));
  const shareLinks = {
    whatsapp: `https://wa.me/?text=${encodedMessage}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
    telegram: `https://t.me/share/url?url=${encodedUrl}&text=${encodedMessage}`
  };
  Object.entries(shareLinks).forEach(([target, href]) => {
    const link = overlay.querySelector(`[data-share-target="${target}"]`);
    if (link) link.href = href;
  });
  overlay.hidden = false;
  overlay.classList.add('active');
  overlay.setAttribute('aria-hidden', 'false');

  const closeButton = overlay.querySelector('[data-share-target="close"]');
  if (closeButton) closeButton.focus();
}

function closeProductShare() {
  const overlay = document.getElementById('shareSheetOverlay');
  if (!overlay) return;
  overlay.classList.remove('active');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.hidden = true;
  shareProduct = null;
  if (shareOpenedFromProductModal) {
    const productOverlay = document.getElementById('productModalOverlay');
    if (productOverlay) {
      productOverlay.setAttribute('aria-hidden', 'false');
      productOverlay.setAttribute('aria-modal', 'true');
    }
  }
  shareOpenedFromProductModal = false;
  if (shareLastFocused && typeof shareLastFocused.focus === 'function') shareLastFocused.focus();
  shareLastFocused = null;
}

function openShareDestination(url) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

async function copyProductShareLink(productUrl) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(productUrl);
    } else {
      const field = document.createElement('textarea');
      field.value = productUrl;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (!copied) throw new Error('No se pudo copiar el enlace');
    }
    showToast('Enlace del producto copiado');
  } catch (error) {
    console.error('[share] copy failed', error);
    showToast('No se pudo copiar automáticamente. Mantén pulsado el enlace para copiarlo.');
  }
}

async function shareProductTo(target) {
  if (!shareProduct) return;

  const product = shareProduct;
  const productUrl = getProductShareUrl(product);
  const message = getProductShareMessage(product, productUrl);
  const encodedUrl = encodeURIComponent(productUrl);
  const encodedMessage = encodeURIComponent(message);

  if (target === 'whatsapp') {
    closeProductShare();
    openShareDestination(`https://wa.me/?text=${encodedMessage}`);
    return;
  }

  if (target === 'facebook') {
    closeProductShare();
    openShareDestination(`https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`);
    return;
  }

  if (target === 'telegram') {
    closeProductShare();
    openShareDestination(`https://t.me/share/url?url=${encodedUrl}&text=${encodedMessage}`);
    return;
  }

  if (target === 'system') {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: product.name, text: message, url: productUrl });
        closeProductShare();
      } catch (error) {
        if (error && error.name !== 'AbortError') {
          console.error('[share] native share failed', error);
          showToast('No se pudo abrir el menú de compartir');
        }
      }
    } else {
      closeProductShare();
      await copyProductShareLink(productUrl);
    }
    return;
  }

  if (target === 'copy') {
    closeProductShare();
    await copyProductShareLink(productUrl);
  }
}

function openSharedProductFromUrl(products) {
  const productId = new URLSearchParams(window.location.search).get('product');
  if (!productId || productId === lastSharedProductId) return;

  const product = products.find((item) => item.id === productId);
  if (!product) {
    if (lastSharedProductId !== productId) showToast('Este artículo ya no está disponible en la tienda');
    lastSharedProductId = productId;
    return;
  }

  lastSharedProductId = productId;
  openProductModal(productId);
}

function addCurrentModalToCart() {
  if (!currentModalProduct) return;
  if (!productCanBeOrdered(currentModalProduct)) {
    showToast(currentModalProduct.salesStatus !== 'disponible' ? `Producto ${productSalesStatusLabel(currentModalProduct).toLowerCase()}. No admite pedidos.` : 'Producto agotado');
    return;
  }

  const added = addToCart(currentModalProduct.id, currentModalQty, selectedVariant, selectedVariantId);
  if (added) closeProductModal();
}

function setupModalEvents() {
  const overlay = document.getElementById('productModalOverlay');

  if (overlay) {
    overlay.addEventListener('click', (event) => {
      const actionElement = event.target.closest('[data-action]');
      if (actionElement) {
        const action = actionElement.getAttribute('data-action');
        if (action === 'close-product-modal') closeProductModal();
        if (action === 'qty-minus') changeModalQty(-1);
        if (action === 'qty-plus') changeModalQty(1);
        if (action === 'add-modal-to-cart') addCurrentModalToCart();
        if (action === 'share-modal' && currentModalProduct) openProductShare(currentModalProduct.id);
        return;
      }

      if (event.target === overlay) closeProductModal();
    });

    const thumbs = document.getElementById('modalThumbs');
    if (thumbs) {
      thumbs.addEventListener('click', (event) => {
        const thumb = event.target.closest('[data-thumb]');
        if (thumb) switchModalGalleryImage(thumb.getAttribute('data-thumb'), thumb);
      });
    }

    const variantsList = document.getElementById('modalVariantsList');
    if (variantsList) {
      variantsList.addEventListener('click', (event) => {
        const button = event.target.closest('[data-variant]');
        if (button && !button.disabled) selectVariant(button.getAttribute('data-variant'), button);
      });
    }
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const shareOverlay = document.getElementById('shareSheetOverlay');
      if (shareOverlay && !shareOverlay.hidden) {
        closeProductShare();
        return;
      }
      closeProductModal();
      return;
    }

    if (event.key === 'Tab') {
      const shareOverlay = document.getElementById('shareSheetOverlay');
      if (shareOverlay && !shareOverlay.hidden) {
        trapTab(event, shareOverlay.querySelector('.share-sheet'));
        return;
      }
      if (overlay && overlay.classList.contains('active')) {
        trapTab(event, overlay.querySelector('.modal-content'));
      }
    }
  });
}

function setupShareEvents() {
  const overlay = document.getElementById('shareSheetOverlay');
  const storeShareButton = document.querySelector('[data-action="share-store"]');
  storeShareButton?.addEventListener('click', openStoreShare);
  if (!overlay) return;

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      closeProductShare();
      return;
    }

    const control = event.target.closest('[data-share-target]');
    if (!control) return;
    const target = control.getAttribute('data-share-target');
    if (target === 'close') {
      closeProductShare();
      return;
    }
    if (control.tagName === 'A') {
      // El navegador abre el destino desde el gesto original del usuario.
      // Evita bloqueos de window.open en navegadores móviles.
      closeProductShare();
      return;
    }
    if (shareProduct) shareProductTo(target);
    else shareStoreTo(target);
  });
}
