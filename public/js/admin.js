// js/admin.js — Panel de administración con Supabase Auth y datos compartidos.
// La sesión real la gestiona Supabase; los permisos se aplican en el servidor
// con RLS y en la interfaz con el rol del perfil.

let currentUser = null;
let productsCache = [];
let ordersCache = [];
let auditCache = [];
let productsError = '';
let categoriesError = '';
let ordersError = '';
let auditError = '';
let adminLastUpdated = null;
let adminModalLastFocused = null;
let productLocalImages = [];
let aiCandidateImages = [];
let aiLastDraft = null;
let productSaveInProgress = false;
let storePromotionCache = null;
let fashionPromotionCache = null;
let storeSettingsCache = null;
let uncertainProductSave = null;

document.addEventListener('DOMContentLoaded', () => {
  renderCategoryOptions();
  setupAdminEvents();
  restoreSession();
});

function createCategoryKey(rawName) {
  return String(rawName || '')
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || `categoria-${Date.now()}`;
}

/* ------------------------------------------------------------------ */
/* Sesión                                                              */
/* ------------------------------------------------------------------ */

async function restoreSession() {
  if (!readSupabaseSession()) {
    showLoginScreen();
    return;
  }

  try {
    const profile = await getProfile();

    if (!profile) {
      await signOut();
      showLoginScreen('Tu cuenta no tiene un perfil asociado. Contacta al administrador.');
      return;
    }

    if (profile.role === 'pending') {
      await signOut();
      showLoginScreen('Tu cuenta está pendiente de aprobación.');
      return;
    }

    currentUser = profile;
    showAdminPanel();
  } catch (error) {
    console.error('[session]', error);
    await signOut();
    showLoginScreen(
      error.status === 401
        ? 'Tu sesión expiró. Vuelve a iniciar sesión.'
        : 'No se pudo verificar la sesión. Revisa tu conexión.'
    );
  }
}

function setLoginError(message) {
  const errorEl = document.getElementById('loginError');
  if (errorEl) errorEl.textContent = message || '';
}

function showLoginScreen(message) {
  const loginScreen = document.getElementById('loginScreen');
  const layout = document.getElementById('adminLayout');

  if (loginScreen) loginScreen.style.display = 'flex';
  if (layout) layout.style.display = 'none';

  currentUser = null;
  setLoginError(message || '');
}

function showAdminPanel() {
  const loginScreen = document.getElementById('loginScreen');
  const layout = document.getElementById('adminLayout');

  if (loginScreen) loginScreen.style.display = 'none';
  if (layout) layout.style.display = 'block';

  setLoginError('');
  applyRolePermissions();
  switchAdminTab('products');
  refreshAll();
}

async function refreshAll() {
  await Promise.allSettled([loadCategories(), loadProducts(), loadOrders(), loadAudit(), loadStorePromotion(), loadStoreSettings()]);
  adminLastUpdated = new Date();
  renderAdminOverview();
}

function refreshAdminData() {
  const button = document.getElementById('refreshAdminBtn');
  if (button) { button.disabled = true; button.textContent = 'Actualizando…'; }
  return refreshAll().then(() => showToast('Información del panel actualizada')).finally(() => {
    if (button) { button.disabled = false; button.textContent = '↻ Actualizar'; }
  });
}

function renderAdminOverview() {
  const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = String(value); };
  const active = productsCache.filter((p) => p.active !== false);
  const low = active.filter((p) => !p.supplierAvailable && p.stock > 0 && p.stock <= 3);
  setText('adminKpiProducts', productsCache.length);
  setText('adminKpiActive', `Activos: ${active.length}`);
  setText('adminKpiLowStock', low.length);
  setText('adminKpiCategories', STORE_CONFIG.categories.filter((category) => category.active !== false && !String(category.key || '').startsWith('tipo-moda-')).length);
  setText('adminKpiOrders', ordersCache.length);
  setText('adminKpiOrdersHint', ordersError ? 'No se pudo consultar el historial' : 'Pedidos guardados');
  const status = document.getElementById('adminDataStatus');
  if (!status) return;
  const problems = [];
  if (categoriesError) problems.push('categorías');
  if (productsError) problems.push('catálogo');
  if (ordersError) problems.push('pedidos');
  if (auditError) problems.push('auditoría');
  const updated = adminLastUpdated ? `Última actualización: ${adminLastUpdated.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}.` : 'Actualizando datos…';
  status.textContent = problems.length ? `${updated} No se pudieron cargar: ${problems.join(', ')}. Comprueba la conexión y pulsa Actualizar.` : `${updated} Datos recibidos desde Supabase.`;
}

function renderCategoryFilterOptions() {
  const select = document.getElementById('adminCategoryFilter');
  if (!select) return;
  const selected = select.value;
  const sections = STORE_CONFIG.categories.filter((category) =>
    category.active !== false && !String(category.key || '').startsWith('tipo-moda-'));
  select.innerHTML = '<option value="">Todas las secciones</option>' + sections.map((category) =>
    `<option value="${escapeHtml(category.key)}">${escapeHtml(category.label)}</option>`).join('');
  if (sections.some((category) => category.key === selected)) select.value = selected;
}

function getFilteredAdminProducts() {
  const query = (document.getElementById('adminProductSearch')?.value || '').trim().toLocaleLowerCase();
  const category = document.getElementById('adminCategoryFilter')?.value || '';
  const status = document.getElementById('adminProductStatusFilter')?.value || 'all';
  return productsCache.filter((p) => {
    if (category && p.category !== category) return false;
    const haystack = [p.name,p.brand,p.supplier,p.id,getCategoryLabel(p.category)].filter(Boolean).join(' ').toLocaleLowerCase();
    if (query && !haystack.includes(query)) return false;
    const active = p.active !== false;
    const salesStatus = p.salesStatus || 'disponible';
    const low = active && !p.supplierAvailable && p.stock > 0 && p.stock <= 3;
    const out = !p.supplierAvailable && p.stock <= 0;
    if (status === 'active' && !active) return false;
    if (status === 'inactive' && active) return false;
    if (status === 'low' && !low) return false;
    if (status === 'out' && !out) return false;
    if (status === 'reserved' && salesStatus !== 'reservado') return false;
    if (status === 'sold' && salesStatus !== 'vendido') return false;
    return true;
  });
}

async function handleLogin(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const email = document.getElementById('adminEmail').value.trim();
  const password = document.getElementById('adminPassword').value;
  const submitButton = document.getElementById('loginSubmit');

  setLoginError('');

  if (!email || !password) {
    setLoginError('Completa correo y contraseña.');
    return;
  }

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'Verificando…';
  }

  try {
    await signInWithPassword(email, password);

    const profile = await getProfile();

    if (!profile) {
      await signOut();
      setLoginError('Tu cuenta no tiene un perfil asociado. Contacta al administrador.');
      return;
    }

    if (profile.role === 'pending') {
      await signOut();
      setLoginError('Tu cuenta está pendiente de aprobación.');
      return;
    }

    currentUser = profile;
    form.reset();
    showAdminPanel();
  } catch (error) {
    console.error('[login]', error);

    const errorCode = error.payload && (error.payload.error_code || error.payload.code);

    if (errorCode === 'email_not_confirmed') {
      setLoginError('Tu correo aún no está confirmado. Confírmalo en Supabase o crea el usuario con Auto Confirm.');
    } else if (error.status === 400 || error.status === 401) {
      setLoginError('Correo o contraseña incorrectos.');
    } else {
      setLoginError(error.message || 'No se pudo iniciar sesión.');
    }
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = 'Ingresar al Panel';
    }
  }
}

async function handleLogout() {
  await signOut();
  currentUser = null;
  productsCache = [];
  ordersCache = [];
  auditCache = [];
  showLoginScreen();
}

async function handleSessionExpired() {
  await signOut();
  showLoginScreen('Tu sesión expiró. Vuelve a iniciar sesión.');
}

/* ------------------------------------------------------------------ */
/* Permisos de interfaz                                                */
/* ------------------------------------------------------------------ */

function isAdmin() {
  return Boolean(currentUser && currentUser.role === 'admin');
}

function roleLabel() {
  if (!currentUser) return '';
  return currentUser.role === 'admin' ? '👑 Administrador' : '📦 Ventas & stock';
}

function requireAdmin(actionLabel) {
  if (isAdmin()) return true;

  showToast('Tu rol no permite esta acción');
  logAudit(`Intento bloqueado: ${actionLabel}`);
  return false;
}

function applyRolePermissions() {
  if (!currentUser) return;

  const badge = document.getElementById('adminUserBadge');
  if (badge) {
    badge.textContent = `${currentUser.name || currentUser.email} (${roleLabel()})`;
  }

  document.querySelectorAll('[data-admin-only]').forEach((element) => {
    element.hidden = !isAdmin();
  });
}

function renderFashionTypeOptions(selectedValue) {
  const select = document.getElementById('pFashionType');
  if (!select) return;
  const current = selectedValue !== undefined ? selectedValue : select.value;
  const savedTypes = STORE_CONFIG.categories
    .filter((category) => String(category.key || '').startsWith('tipo-moda-'))
    .map((category) => category.label);
  const productTypes = productsCache.map((product) => product.fashionType);
  const defaults = [
    'ropa', 'calzado', 'accesorio', 'calzado de hombre', 'calzado de mujer',
    'ropa de hombre', 'ropa de mujer', 'calzado deportivo', 'ropa deportiva'
  ];
  const types = Array.from(new Set([...defaults, ...savedTypes, ...productTypes]
    .map(normalizeFashionType).filter(Boolean)))
    .sort((left, right) => left.localeCompare(right, 'es'));
  select.innerHTML = '<option value="">Selecciona un tipo de artículo</option>' +
    types.map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(formatFashionTypeLabel(type))}</option>`).join('');
  const normalized = normalizeFashionType(current);
  select.value = normalized && types.includes(normalized) ? normalized : '';
}

function renderCategoryOptions() {
  const select = document.getElementById('pCategory');
  if (!select) return;
  const categories = (Array.isArray(STORE_CONFIG.categories) ? STORE_CONFIG.categories : [])
    .filter((category) => category.active !== false && !String(category.key || '').startsWith('tipo-moda-'));
  const options = categories.length > 0
    ? categories
    : [{ key: 'general', label: 'General', emoji: '📦', active: true }];
  select.innerHTML = options
    .map((category) => `<option value="${escapeHtml(category.key)}">${escapeHtml(category.label)}</option>`)
    .join('');
  const currentValue = select.value || options[0].key;
  select.value = options.some((category) => category.key === currentValue) ? currentValue : options[0].key;
}

async function loadCategories() {
  try {
    const categories = await fetchCategoriesFromApi({ includeInactive: isAdmin() });
    if (categories.length > 0) STORE_CONFIG.categories = categories;
    categoriesError = '';
    renderCategoryOptions();
    renderCategoryFilterOptions();
    renderFashionTypeOptions();
    renderAdminOverview();
  } catch (error) {
    console.error('[categories]', error);
    categoriesError = error.message || 'No se pudieron cargar las categorías de Supabase';
    renderCategoryFilterOptions();
    renderAdminOverview();
  }
}

/* ------------------------------------------------------------------ */
/* Pestañas                                                            */
/* ------------------------------------------------------------------ */

function switchAdminTab(tabKey) {
  if (['fashion', 'promotions', 'settings', 'users'].includes(tabKey) && !isAdmin()) return;
  const tabs = ['products', 'fashion', 'promotions', 'settings', 'users', 'orders', 'reports', 'audit'];

  tabs.forEach((tab) => {
    const capitalized = tab.charAt(0).toUpperCase() + tab.slice(1);
    const button = document.getElementById(`tabBtn${capitalized}`);
    const panel = document.getElementById(`tabContent${capitalized}`);
    const isActive = tab === tabKey;

    if (button) {
      button.classList.toggle('btn-primary', isActive);
      button.classList.toggle('btn-secondary', !isActive);
      button.setAttribute('aria-selected', String(isActive));
      button.tabIndex = isActive ? 0 : -1;
    }

    if (panel) panel.hidden = !isActive;
  });

  if (tabKey === 'fashion') renderFashionAdminWorkspace();
  if (tabKey === 'promotions') loadStorePromotion();
  if (tabKey === 'settings') loadStoreSettings();
  if (tabKey === 'users') loadAdminUsers();
  if (tabKey === 'orders') renderOrdersHistory();
  if (tabKey === 'reports') renderReports();
  if (tabKey === 'audit') renderAuditLogs();
}

/* ------------------------------------------------------------------ */
/* Reportes de ventas (solo admin)                                     */
/* ------------------------------------------------------------------ */

function filterOrdersByPeriod(orders, periodKey) {
  if (periodKey === 'all') return [...orders];

  const days = Number(periodKey) || 30;
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  return orders.filter((order) => new Date(order.createdAt).getTime() >= since);
}

function renderReports() {
  const periodEl = document.getElementById('reportsPeriod');
  const period = periodEl ? periodEl.value : '30';
  const orders = filterOrdersByPeriod(ordersCache.filter((order) => order.status !== 'cancelado'), period);
  const kpis = document.getElementById('reportsKpis');
  const chart = document.getElementById('reportsDailyChart');
  const sellers = document.getElementById('reportsSellers');
  const topProducts = document.getElementById('reportsTopProducts');
  if (!kpis || !chart || !sellers || !topProducts) return;
  if (!orders.length) {
    const message = ordersError
      ? 'No se pudieron cargar los pedidos. Comprueba la conexión y pulsa Actualizar.'
      : 'No hay ventas en el período seleccionado.';
    kpis.innerHTML = `<p class="reports-empty">${escapeHtml(message)}</p>`;
    chart.innerHTML = '';
    sellers.innerHTML = '';
    topProducts.innerHTML = '';
    return;
  }

  const totals = {
    USD: { total: 0, commission: 0, cost: 0, profit: 0 },
    CUP: { total: 0, commission: 0, cost: 0, profit: 0 }
  };
  const itemCount = orders.reduce((sum, order) => sum + order.items.reduce((acc, item) => acc + item.quantity, 0), 0);
  const costsComplete = orders.every((order) => order.items.every((item) => item.costVisible === true));
  orders.forEach((order) => {
    const currency = normalizeCurrency(order.currency);
    totals[currency].total += order.totalCents;
    totals[currency].commission += order.commissionCents;
    order.items.forEach((item) => {
      if (item.costVisible !== true) return;
      const revenue = item.unitPriceCents * item.quantity;
      const cost = item.costCents * item.quantity;
      totals[currency].cost += cost;
      totals[currency].profit += revenue - cost - (item.commissionCents || 0);
    });
  });
  const tandems = [
    ['Facturación USD', formatCents(totals.USD.total, 'USD')],
    ['Facturación CUP', formatCents(totals.CUP.total, 'CUP')],
    ['Pedidos', String(orders.length)],
    ['Artículos', String(itemCount)],
    ['Comisiones USD', formatCents(totals.USD.commission, 'USD')],
    ['Comisiones CUP', formatCents(totals.CUP.commission, 'CUP')]
  ];
  if (costsComplete) {
    tandems.push(
      ['Costos USD', formatCents(totals.USD.cost, 'USD')],
      ['Costos CUP', formatCents(totals.CUP.cost, 'CUP')],
      ['Ganancia estimada USD', formatCents(totals.USD.profit, 'USD')],
      ['Ganancia estimada CUP', formatCents(totals.CUP.profit, 'CUP')]
    );
  }
  kpis.innerHTML = tandems.map(([label, value]) => `
    <div class="reports-kpi"><span class="reports-kpi-label">${label}</span><strong class="reports-kpi-value">${value}</strong></div>
  `).join('');

  const byDay = new Map();
  orders.forEach((order) => {
    const currency = normalizeCurrency(order.currency);
    const date = new Date(order.createdAt);
    const label = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
    const key = `${currency}|${label}`;
    const current = byDay.get(key) || { currency, label, cents: 0 };
    current.cents += order.totalCents;
    byDay.set(key, current);
  });
  const entries = Array.from(byDay.values()).slice(-28);
  const maxByCurrency = {
    USD: Math.max(...entries.filter((entry) => entry.currency === 'USD').map((entry) => entry.cents), 1),
    CUP: Math.max(...entries.filter((entry) => entry.currency === 'CUP').map((entry) => entry.cents), 1)
  };
  chart.innerHTML = entries.map(({ currency, label, cents }) => `
    <div class="reports-bar-wrap" title="${currency} ${label}: ${formatCents(cents, currency)}">
      <div class="reports-bar" style="height:${Math.max(6, Math.round(cents / maxByCurrency[currency] * 100))}%"></div>
      <span class="reports-bar-label">${currency} ${label}</span>
    </div>
  `).join('');

  const bySeller = new Map();
  orders.forEach((order) => {
    const currency = normalizeCurrency(order.currency);
    const name = order.sellerName || order.sellerCode || 'Venta directa (web)';
    const key = `${currency}|${name}`;
    const current = bySeller.get(key) || { currency, name, cents: 0, commission: 0, count: 0 };
    current.cents += order.totalCents;
    current.commission += order.commissionCents;
    current.count += 1;
    bySeller.set(key, current);
  });
  sellers.innerHTML = Array.from(bySeller.values())
    .sort((a, b) => a.currency.localeCompare(b.currency) || b.cents - a.cents)
    .map(({ currency, name, cents, commission, count }) => `
      <div class="reports-row"><span>${escapeHtml(name)} <small class="table-muted">(${count} · ${currency})</small></span>
      <strong>${formatCents(cents, currency)} <small class="table-muted">· com. ${formatCents(commission, currency)}</small></strong></div>
    `).join('');

  const byProduct = new Map();
  orders.forEach((order) => {
    const currency = normalizeCurrency(order.currency);
    order.items.forEach((item) => {
      const key = `${currency}|${item.name}`;
      const current = byProduct.get(key) || { currency, name: item.name, qty: 0, cents: 0 };
      current.qty += item.quantity;
      current.cents += item.unitPriceCents * item.quantity;
      byProduct.set(key, current);
    });
  });
  topProducts.innerHTML = Array.from(byProduct.values()).sort((a, b) => b.qty - a.qty).slice(0, 10)
    .map(({ currency, name, qty, cents }) => `
      <div class="reports-row"><span>${escapeHtml(name)} <small class="table-muted">×${qty} · ${currency}</small></span>
      <strong>${formatCents(cents, currency)}</strong></div>
    `).join('');
}
/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

async function loadProducts() {
  try {
    productsCache = await fetchProductsFromApi({
      includeInactive: true,
      includeCosts: isAdmin()
    });
    productsError = '';
  } catch (error) {
    console.error('[products]', error);
    productsError = error.message || 'No se pudo cargar el catálogo';

    if (error.status === 401) {
      await handleSessionExpired();
      return;
    }
  }

  renderSuppliersDatalist();
  renderFashionSchemaStatus();
  renderFashionTypeOptions();
  renderAdminTable();
  renderFashionAdminWorkspace();
  renderAdminOverview();
}

function renderSuppliersDatalist() {
  const list = document.getElementById('suppliersList');
  if (!list) return;

  const suppliers = Array.from(new Set(
    productsCache.map((product) => product.supplier).filter(Boolean)
  ));

  list.innerHTML = suppliers
    .map((supplier) => `<option value="${escapeHtml(supplier)}"></option>`)
    .join('');
}

function imageThumb(product) {
  const first = product.images && product.images[0];
  return first ? smallImageUrl(first) : PRODUCT_PLACEHOLDER_IMAGE;
}

function marginLabel(product) {
  if (product.cost === null || product.cost === undefined) return { text: '—', negative: false };

  const margin = product.price - product.cost;
  const percent = product.price > 0 ? Math.round((margin / product.price) * 100) : 0;
  return {
    text: `${formatMoney(margin, product.currency)} (${percent}%)`,
    negative: margin < 0
  };
}

function renderAdminTable() {
  const tbody = document.getElementById('adminTableBody');
  const countEl = document.getElementById('adminProdCount');
  const resultsEl = document.getElementById('adminProductResults');
  if (!tbody) return;
  const adminView = isAdmin();
  const columnCount = adminView ? 8 : 4;
  const visibleProducts = getFilteredAdminProducts();
  if (countEl) countEl.textContent = `${productsCache.length} producto${productsCache.length === 1 ? '' : 's'} en catálogo`;
  if (resultsEl) resultsEl.textContent = `Mostrando ${visibleProducts.length} de ${productsCache.length}`;
  if (productsError && productsCache.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${columnCount}" class="table-empty">${escapeHtml(productsError)}</td>
      </tr>
    `;
    return;
  }

  if (productsCache.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${columnCount}" class="table-empty">El catálogo todavía no tiene productos. Cuando registres el primero, aparecerá aquí.</td></tr>`;
    return;
  }
  if (visibleProducts.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${columnCount}" class="table-empty">No hay productos que coincidan con los filtros. Prueba otra búsqueda o pulsa Limpiar.</td></tr>`;
    return;
  }
  tbody.innerHTML = visibleProducts.map((product) => {
    const outOfStock = !productCanBeOrdered(product);
    const supplierAvailable = product.stock <= 0 && product.supplierAvailable;
    const lowStock = !outOfStock && product.stock > 0 && product.stock <= 3;
    const stockClass = outOfStock ? 'out' : (lowStock ? 'low' : '');
    const inactive = product.active === false;
    const retired = Boolean(product.retiredAt);
    const badgeText = inferAutomaticBadge(product) || product.badge || '';
    const salesStatus = product.salesStatus || 'disponible';
    const salesStatusLabel = productSalesStatusLabel(product);
    const name = escapeHtml(product.name);
    const id = escapeHtml(product.id);
    const margin = marginLabel(product);
    const commissionUnit = commissionUnitOf(product, product.price);
    const commissionCellText = commissionUnit.amount > 0
      ? `${escapeHtml(formatMoney(commissionUnit.amount, product.currency))} <span class="table-muted">${commissionUnit.type === 'amount' ? 'fijo' : 'del precio'}</span>`
      : '—';

    const adminCells = adminView ? `
      <td data-label="Proveedor"><span class="table-category">${escapeHtml(product.supplier || '—')}</span></td>
      <td data-label="Costo">${product.cost === null || product.cost === undefined ? '—' : escapeHtml(formatMoney(product.cost, product.currency))}</td>
      <td data-label="Precio"><strong>${escapeHtml(formatMoney(product.price, product.currency))}</strong></td>
      <td data-label="Margen" class="${margin.negative ? 'margin-negative' : 'margin-positive'}">${escapeHtml(margin.text)}</td>
      <td data-label="Comisión">${commissionCellText}</td>
    ` : `
      <td data-label="Precio"><strong>${escapeHtml(formatMoney(product.price, product.currency))}</strong></td>
    `;

    return `
      <tr class="${inactive ? 'is-inactive' : ''}">
        <td data-label="Producto">
          <div class="prod-table-info">
            <img class="table-thumb" src="${escapeHtml(imageThumb(product))}" alt="" loading="lazy" decoding="async" width="48" height="48">
            <div>
              <strong>${name}</strong>
              <div class="table-id">${escapeHtml(getCategoryLabel(product.category))} · ${id.slice(0, 8)}</div>
              ${badgeText ? `<span class="state-pill">${escapeHtml(badgeText)}</span>` : ''}
              <span class="state-pill sales-status-pill">${escapeHtml(salesStatusLabel)}</span>
              ${retired ? `<span class="state-pill" title="${escapeHtml(product.retirementReason || 'Retirada del catálogo')}">Retirado</span>` : (inactive ? '<span class="state-pill">Inactivo</span>' : '')}
            </div>
          </div>
        </td>
        ${adminCells}
        <td data-label="Stock"><span class="stock-cell ${stockClass}">${supplierAvailable ? 'Disponible · proveedor' : `${product.stock} unid.`}</span></td>
        <td data-label="Acciones">
          <label class="sales-status-field"><span class="sr-only">Estado comercial de ${name}</span>
            <select class="form-control sales-status-select" data-sales-status="${id}" aria-label="Estado de venta de ${name}">
              <option value="disponible" ${salesStatus==='disponible'?'selected':''}>Disponible</option>
              <option value="reservado" ${salesStatus==='reservado'?'selected':''}>Reservado</option>
              <option value="vendido" ${salesStatus==='vendido'?'selected':''}>Vendido</option>
            </select>
          </label>
          <div class="action-btns">
            <button type="button" class="btn-icon" data-action="edit-product" data-id="${id}"
              title="Editar" aria-label="Editar ${name}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
            </button>
            ${adminView ? `
              <button type="button" class="btn-icon del" data-action="delete-product" data-id="${id}"
                title="Eliminar" aria-label="Eliminar ${name}">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
              </button>
            ` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}


async function changeProductSalesStatus(productId,nextStatus,select) {
  const product=productsCache.find((item)=>item.id===productId);
  const previousStatus=product?.salesStatus||'disponible';
  if(!product||!['admin','staff'].includes(currentUser?.role)){if(select)select.value=previousStatus;showToast('Tu cuenta no tiene permiso para cambiar este estado.');return;}
  if(!['disponible','reservado','vendido'].includes(nextStatus)||nextStatus===previousStatus)return;
  if(select)select.disabled=true;
  try{const confirmed=await updateProductSalesStatusInApi(productId,nextStatus);product.salesStatus=confirmed;showToast(`Estado de ${product.name}: ${productSalesStatusLabel(product)}.`);renderAdminTable();renderFashionAdminWorkspace();renderAdminOverview();}
  catch(error){if(select)select.value=previousStatus;showToast(error.message||'No se pudo actualizar el estado comercial.');}
  finally{if(select&&select.isConnected)select.disabled=false;}
}

function fashionAdminProductSizes(product) {
  if (Array.isArray(product.inventoryVariants) && product.inventoryVariants.length) {
    return product.inventoryVariants.map((variant) => variant.size || variant.label).filter(Boolean);
  }
  return Array.isArray(product.variants) ? product.variants.filter(Boolean) : [];
}

function fillFashionAdminFilter(id, values, firstLabel) {
  const select = document.getElementById(id);
  if (!select) return;
  const current = select.value || 'all';
  const unique = Array.from(new Set(values.filter(Boolean)))
    .sort((a, b) => String(a).localeCompare(String(b), 'es'));
  select.innerHTML = `<option value="all">${escapeHtml(firstLabel)}</option>` +
    unique.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
  select.value = unique.includes(current) ? current : 'all';
}

function fillFashionAdminTypeFilter(values) {
  const select = document.getElementById('fashionAdminTypeFilter');
  if (!select) return;
  const current = select.value || 'all';
  const unique = Array.from(new Set(values.map(normalizeFashionType).filter(Boolean)))
    .sort((left, right) => left.localeCompare(right, 'es'));
  select.innerHTML = '<option value="all">Todos los tipos</option>' +
    unique.map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(formatFashionTypeLabel(type))}</option>`).join('') +
    '<option value="unclassified">Sin clasificar</option>';
  const selected = current === 'unclassified' ? current : normalizeFashionType(current);
  select.value = current === 'unclassified' || unique.includes(selected) ? current : 'all';
}

function renderFashionAdminWorkspace() {
  const tbody = document.getElementById('fashionAdminTableBody');
  if (!tbody || !isAdmin()) return;

  const allFashion = productsCache.filter((product) =>
    product.category === 'moda' || Boolean(product.fashionType) || product.manualFashion === true
  );
  const active = allFashion.filter((product) => product.active !== false && !product.retiredAt);
  const low = active.filter((product) => !product.supplierAvailable && product.stock > 0 && product.stock <= 3);
  const out = allFashion.filter((product) => !product.supplierAvailable && product.stock <= 0);
  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value);
  };
  setText('fashionAdminKpiTotal', allFashion.length);
  setText('fashionAdminKpiActive', active.length);
  setText('fashionAdminKpiLow', low.length);
  setText('fashionAdminKpiOut', out.length);

  fillFashionAdminTypeFilter(allFashion.map((product) => product.fashionType));
  fillFashionAdminFilter('fashionAdminBrandFilter', allFashion.map((product) => product.brand), 'Todas las marcas');
  fillFashionAdminFilter('fashionAdminSizeFilter', allFashion.flatMap(fashionAdminProductSizes), 'Todas las tallas/opciones');

  if (productsError && productsCache.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="table-empty">${escapeHtml(productsError)}</td></tr>`;
    setText('fashionAdminResults', 'No se pudo cargar el catálogo de moda.');
    return;
  }
  if (allFashion.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Todavía no hay artículos de moda. Puedes crear el primero desde aquí.</td></tr>';
    setText('fashionAdminResults', '0 artículos de moda');
    return;
  }

  const query = (document.getElementById('fashionAdminSearch')?.value || '').trim().toLocaleLowerCase();
  const type = document.getElementById('fashionAdminTypeFilter')?.value || 'all';
  const brand = document.getElementById('fashionAdminBrandFilter')?.value || 'all';
  const size = document.getElementById('fashionAdminSizeFilter')?.value || 'all';
  const condition = document.getElementById('fashionAdminConditionFilter')?.value || 'all';
  const status = document.getElementById('fashionAdminStatusFilter')?.value || 'all';

  const visible = allFashion.filter((product) => {
    const haystack = [product.name, product.brand].filter(Boolean).join(' ').toLocaleLowerCase();
    if (query && !haystack.includes(query)) return false;
    if (type === 'unclassified' && product.fashionType) return false;
    if (type !== 'all' && type !== 'unclassified' && normalizeFashionType(product.fashionType) !== normalizeFashionType(type)) return false;
    if (brand !== 'all' && product.brand !== brand) return false;
    if (size !== 'all' && !fashionAdminProductSizes(product).includes(size)) return false;
    if (condition === 'unconfirmed' && product.condition) return false;
    if (condition !== 'all' && condition !== 'unconfirmed' && product.condition !== condition) return false;
    const isActive = product.active !== false && !product.retiredAt;
    const isLow = isActive && !product.supplierAvailable && product.stock > 0 && product.stock <= 3;
    const isOut = !product.supplierAvailable && product.stock <= 0;
    if (status === 'active' && !isActive) return false;
    if (status === 'inactive' && isActive) return false;
    if (status === 'low' && !isLow) return false;
    if (status === 'out' && !isOut) return false;
    return true;
  });

  setText('fashionAdminResults', `Mostrando ${visible.length} de ${allFashion.length} artículos de moda`);
  if (visible.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No hay artículos que coincidan con estos filtros.</td></tr>';
    return;
  }

  tbody.innerHTML = visible.map((product) => {
    const id = escapeHtml(product.id);
    const name = escapeHtml(product.name || 'Artículo sin nombre');
    const sizes = fashionAdminProductSizes(product);
    const isActive = product.active !== false && !product.retiredAt;
    const isOut = !product.supplierAvailable && product.stock <= 0;
    const statusLabel = product.retiredAt ? 'Retirado' : (product.active === false ? 'Inactivo' : (isOut ? 'Agotado' : 'Publicado'));
    const stockLabel = product.supplierAvailable ? 'Con proveedor' :
      (product.manualFashion === true ? `${Number(product.stock) || 0} · compartido` : `${Number(product.stock) || 0} unidades`);
    const typeLabel = product.fashionType ? formatFashionTypeLabel(product.fashionType) : 'Pendiente de clasificar';
    const conditionLabel = product.condition || 'Sin condición';
    const variantLabel = sizes.length ? sizes.map((item) => escapeHtml(item)).join(', ') : '—';
    return `
      <tr class="${isActive ? '' : 'is-inactive'}">
        <td data-label="Artículo"><div class="prod-table-info"><img class="table-thumb" src="${escapeHtml(imageThumb(product))}" alt="" loading="lazy" decoding="async" width="48" height="48"><div><strong>${name}</strong><div class="table-id">${escapeHtml(getCategoryLabel(product.category))} · ${id.slice(0, 8)}</div></div></div></td>
        <td data-label="Tipo">${escapeHtml(typeLabel)}</td>
        <td data-label="Marca / condición"><strong>${escapeHtml(product.brand || 'Sin marca')}</strong><span class="fashion-admin-condition">${escapeHtml(conditionLabel)}</span></td>
        <td data-label="Tallas / opciones">${variantLabel}</td>
        <td data-label="Stock"><span class="stock-cell ${isOut ? 'out' : (Number(product.stock) > 0 && Number(product.stock) <= 3 ? 'low' : '')}">${escapeHtml(stockLabel)}</span></td>
        <td data-label="Precio"><strong>${escapeHtml(formatMoney(product.price, product.currency))}</strong></td>
        <td data-label="Estado"><span class="state-pill">${escapeHtml(statusLabel)}</span></td>
        <td data-label="Acciones"><div class="action-btns"><button type="button" class="btn-icon" data-action="edit-product" data-id="${id}" title="Editar artículo" aria-label="Editar ${name}"><span aria-hidden="true">✎</span></button></div></td>
      </tr>
    `;
  }).join('');
}

function commissionUnitOf(product, price) {
  if (!product || typeof product !== 'object') return { type: 'percent', amount: 0 };

  const type = product.commissionType === 'amount' ? 'amount' : 'percent';
  if (type === 'amount') {
    return { type, amount: Math.max(0, Number(product.commissionFixed) || 0) };
  }

  const percent = Math.min(100, Math.max(0, Number(product.commissionPercent) || 0));
  return { type, amount: (Number(price) || 0) * percent / 100 };
}

function inferAutomaticBadge(product) {
  if (!product || typeof product !== 'object') return null;

  if (product.badge && String(product.badge).trim()) return String(product.badge).trim();

  const soldQty = ordersCache.reduce((sum, order) => {
    const matching = order.items.filter((item) => item.name === product.name);
    return sum + matching.reduce((count, item) => count + (Number(item.quantity) || 0), 0);
  }, 0);

  if (soldQty >= 3) return 'Más vendido';

  const createdAt = product.createdAt ? new Date(product.createdAt).getTime() : Date.now();
  const isRecent = Date.now() - createdAt <= 14 * 24 * 60 * 60 * 1000;
  return isRecent ? 'Recién añadido' : null;
}

function syncCommissionPreview() {
  const priceInput = document.getElementById('pPrice');
  const typeInput = document.getElementById('pCommissionType');
  const commissionInput = document.getElementById('pCommission');
  const preview = document.getElementById('pCommissionEquivalent');
  if (!typeInput || !commissionInput || !preview || !priceInput) return;

  const price = Number(priceInput.value) || 0;
  const type = typeInput.value === 'amount' ? 'amount' : 'percent';
  const value = Number(commissionInput.value) || 0;

  if (type === 'percent') {
    const equivalent = price > 0 ? (value / 100) * price : 0;
    preview.textContent = `${formatMoney(equivalent, normalizeCurrency(document.getElementById('pCurrency')?.value))} equivalente (${Number(value || 0).toFixed(1)}%)`;
  } else {
    const equivalent = price > 0 ? (value / price) * 100 : 0;
    preview.textContent = `${Number(equivalent || 0).toFixed(2)}% del precio (${formatMoney(value, normalizeCurrency(document.getElementById('pCurrency')?.value))} fijo)`;
  }
}

function updateMarginPreview() {
  const preview = document.getElementById('marginPreview');
  if (!preview) return;

  const price = Number(document.getElementById('pPrice').value);
  const costRaw = document.getElementById('pCost').value.trim();
  const typeInput = document.getElementById('pCommissionType');
  const type = typeInput && typeInput.value === 'amount' ? 'amount' : 'percent';
  const commission = Number(document.getElementById('pCommission').value) || 0;
  const label = document.getElementById('pCommissionLabel');
  const hint = document.getElementById('pCommissionHint');

  const currency = normalizeCurrency(document.getElementById('pCurrency')?.value);
  if (label) label.textContent = type === 'amount' ? `Comisión (${currency} por unidad)` : 'Comisión (% del precio)';
  if (hint) {
    hint.textContent = type === 'amount'
      ? 'Ej.: $5 por cada unidad vendida, sin importar el precio.'
      : '10% de un producto de $25 = $2.50 por unidad.';
  }

  if (document.getElementById('pCommission') instanceof HTMLInputElement) {
    document.getElementById('pCommission').step = type === 'amount' ? '0.01' : '0.5';
  }

  if (!Number.isFinite(price) || price <= 0 || costRaw === '') {
    preview.textContent = '—';
    preview.classList.remove('negative');
    return;
  }

  const cost = Number(costRaw);
  if (!Number.isFinite(cost) || cost < 0) {
    preview.textContent = 'Costo inválido';
    preview.classList.add('negative');
    return;
  }

  const commissionAmount = type === 'amount' ? commission : price * commission / 100;
  const margin = price - cost;
  const netMargin = margin - commissionAmount;
  const marginPercent = Math.round((margin / price) * 100);

  preview.textContent =
    `${formatMoney(margin, normalizeCurrency(document.getElementById('pCurrency')?.value))} (${marginPercent}%) · comisión ${formatMoney(commissionAmount, normalizeCurrency(document.getElementById('pCurrency')?.value))} · neto ${formatMoney(netMargin, normalizeCurrency(document.getElementById('pCurrency')?.value))}`;
  preview.classList.toggle('negative', netMargin < 0);
  syncCommissionPreview();
}

function syncSupplierAvailabilityInput() {
  const availableInput = document.getElementById('pSupplierAvailable');
  const stockInput = document.getElementById('pStock');
  if (!availableInput || !stockInput) return;

  const advancedMode = document.getElementById('pFashionMode')?.value === 'advanced';
  stockInput.disabled = availableInput.checked || (advancedMode && fashionVariantDrafts.length > 0);
  if (availableInput.checked) stockInput.value = '0';
}

let fashionVariantDrafts = [];

function currentEditingProduct() {
  const id = document.getElementById('productId')?.value.trim();
  return id ? productsCache.find((product) => product.id === id) || null : null;
}

function renderFashionSchemaStatus() {
  const status = document.getElementById('fashionSchemaStatus');
  if (!status) return;
  status.hidden = Boolean(fashionSchemaAvailable);
  status.textContent = fashionSchemaAvailable
    ? ''
    : 'El inventario avanzado por talla/color aún no está disponible. La publicación manual usa el stock total y sigue disponible.';
}

function updateFashionInventoryTotals() {
  if (document.getElementById('pFashionMode')?.value !== 'advanced') return;
  const fashionType = normalizeFashionType(document.getElementById('pFashionType')?.value || '');
  if (!fashionType) return;
  const existing = currentEditingProduct();
  const published = Boolean(existing && existing.inventoryPolicy);
  const initialTotalInput = document.getElementById('pInitialStockTotal');
  const stockInput = document.getElementById('pStock');
  const hasVariants = fashionVariantDrafts.length > 0;
  const initialTotal = hasVariants
    ? fashionVariantDrafts.reduce((total, variant) => total + Math.max(0, Number(variant.initialStock) || 0), 0)
    : Math.max(0, Math.floor(Number(stockInput?.value) || 0));
  const currentTotal = hasVariants
    ? fashionVariantDrafts.reduce((total, variant) => total + Math.max(0, Number(variant.stock) || 0), 0)
    : Math.max(0, Math.floor(Number(stockInput?.value) || 0));
  if (initialTotalInput) initialTotalInput.value = published ? String(existing.initialStockTotal ?? initialTotal) : String(initialTotal || '');
  if (stockInput && hasVariants) stockInput.value = String(currentTotal);
  if (stockInput) stockInput.disabled = hasVariants || (published && existing.inventoryPolicy === 'unique_lot')
    || (Boolean(document.getElementById('pSupplierAvailable')?.checked) && !fashionType);
  const policy = document.getElementById('pInventoryPolicy');
  if (policy && published) {
    policy.value = existing.inventoryPolicy;
    policy.disabled = true;
  } else if (policy) {
    policy.value = initialTotal >= 1 && initialTotal <= 2
      ? 'unique_lot'
      : (initialTotal > 2 ? 'replenishable' : '');
    policy.disabled = true;
  }
  const addButton = document.getElementById('addFashionVariantBtn');
  if (addButton) addButton.hidden = published;
  const activeRow = document.getElementById('fashionActiveRow');
  if (activeRow) activeRow.hidden = !(published && existing.inventoryPolicy === 'replenishable' && existing.active === false);
  const hint = document.getElementById('fashionVariantHint');
  if (hint) hint.textContent = published && existing.inventoryPolicy === 'unique_lot'
    ? 'Lote único: no se puede reponer ni editar el stock manualmente. Las unidades se descuentan al confirmar pedidos.'
    : (published ? 'Artículo publicado: las etiquetas y cantidades iniciales son inmutables. Puedes actualizar el stock de un artículo reponible.' : 'Al publicar, la clasificación y las cantidades iniciales quedarán fijadas.');
}

function renderFashionVariantRows() {
  const list = document.getElementById('fashionVariantsList');
  if (!list) return;
  const existing = currentEditingProduct();
  const published = Boolean(existing && existing.inventoryPolicy);
  const uniqueLot = published && existing.inventoryPolicy === 'unique_lot';
  list.innerHTML = fashionVariantDrafts.map((variant, index) => {
    const lockDetails = published;
    const stockLocked = !published || uniqueLot || !isAdmin();
    return `<div class='fashion-variant-row' data-variant-index='${index}'>
      <label><span>Etiqueta *</span><input class='form-control' data-variant-field='label' value='${escapeHtml(variant.label || '')}' maxlength='120' ${lockDetails ? 'disabled' : ''}></label>
      <label><span>Talla</span><input class='form-control' data-variant-field='size' value='${escapeHtml(variant.size || '')}' maxlength='40' ${lockDetails ? 'disabled' : ''}></label>
      <label><span>Sistema</span><input class='form-control' data-variant-field='sizeSystem' value='${escapeHtml(variant.sizeSystem || '')}' maxlength='40' placeholder='EU, US…' ${lockDetails ? 'disabled' : ''}></label>
      <label><span>Color</span><input class='form-control' data-variant-field='color' value='${escapeHtml(variant.color || '')}' maxlength='50' ${lockDetails ? 'disabled' : ''}></label>
      <label><span>Stock inicial</span><input class='form-control' data-variant-field='initialStock' type='number' min='1' step='1' value='${Number(variant.initialStock) || 1}' ${lockDetails ? 'disabled' : ''}></label>
      <label><span>Stock actual</span><input class='form-control' data-variant-field='stock' type='number' min='0' step='1' value='${Number(variant.stock) || 0}' ${stockLocked ? 'disabled' : ''}></label>
      ${published ? '' : `<button type='button' class='btn btn-secondary btn-sm' data-remove-fashion-variant='${index}' aria-label='Eliminar variante ${index + 1}'>Quitar</button>`}
    </div>`;
  }).join('');
  updateFashionInventoryTotals();
}

function addFashionVariantRow() {
  if (!isAdmin()) { showToast('Solo un administrador puede configurar variantes.'); return; }
  if (!fashionSchemaAvailable) { showToast('La migración de inventario de moda aún no está activa.'); return; }
  const existing = currentEditingProduct();
  if (existing && existing.inventoryPolicy) return;
  fashionVariantDrafts.push({ id: null, sku: null, label: '', size: '', sizeSystem: '', color: '', initialStock: 1, stock: 1 });
  renderFashionVariantRows();
  const last = document.querySelector('#fashionVariantsList [data-variant-field="label"]:last-of-type');
  last?.focus();
}

function syncFashionEditorVisibility() {
  const type = document.getElementById('pFashionType');
  const fields = document.getElementById('fashionSpecificFields');
  const brandRow = document.getElementById('fashionBrandRow');
  const section = document.getElementById('fashionEditorSection');
  const legacy = document.getElementById('legacyVariantsField');
  const notice = document.getElementById('fashionEditorNotice');
  if (!type) return;
  const category = document.getElementById('pCategory')?.value || '';
  const existing = currentEditingProduct();
  const existingAdvanced = Boolean(existing && (existing.inventoryPolicy || existing.inventoryVariants?.length));
  const selected = category === 'moda' || Boolean(type.value) || Boolean(existing?.manualFashion);
  const mode = document.getElementById('pFashionMode');
  const condition = document.getElementById('pCondition');
  const advancedOption = mode?.querySelector('option[value="advanced"]');
  if (advancedOption) advancedOption.disabled = !fashionSchemaAvailable && !existingAdvanced;
  if (type) type.required = selected;
  if (condition) condition.required = selected;
  if (selected && type.value && category !== 'moda') {
    const categorySelect = document.getElementById('pCategory');
    if (categorySelect && Array.from(categorySelect.options).some((option) => option.value === 'moda')) {
      categorySelect.value = 'moda';
    }
  }
  if (existingAdvanced && mode) mode.value = 'advanced';
  if (mode && mode.value !== 'advanced') mode.value = 'manual';
  if (mode && mode.value === 'advanced' && !fashionSchemaAvailable && !existingAdvanced) {
    mode.value = 'manual';
  }
  const manualMode = !mode || mode.value !== 'advanced';
  const manualFields = document.getElementById('manualFashionFields');
  const advancedFields = document.getElementById('advancedFashionFields');
  const sharedStockNote = document.getElementById('manualFashionStockNote');
  if (section) section.hidden = !selected;
  if (fields) fields.hidden = !selected;
  if (brandRow) brandRow.hidden = !selected;
  if (manualFields) manualFields.hidden = selected && !manualMode;
  if (advancedFields) advancedFields.hidden = !selected || manualMode;
  if (legacy) legacy.hidden = selected && !manualMode;
  if (sharedStockNote) sharedStockNote.hidden = !selected || !manualMode;
  if (type) type.disabled = selected && !manualMode && !fashionSchemaAvailable && !existingAdvanced;
  if (notice) {
    notice.hidden = fashionSchemaAvailable || !selected || manualMode;
    notice.textContent = 'El inventario avanzado requiere que el esquema correspondiente esté disponible. La publicación manual permanece habilitada.';
  }
  const supplier = document.getElementById('pSupplierAvailable');
  if (supplier) {
    supplier.disabled = selected;
    if (selected) supplier.checked = false;
  }
  const stockInput = document.getElementById('pStock');
  if (stockInput && manualMode) stockInput.disabled = Boolean(supplier?.checked);
  if (!selected) {
    if (stockInput) stockInput.disabled = Boolean(supplier?.checked);
    const policy = document.getElementById('pInventoryPolicy');
    if (policy) policy.disabled = false;
    const activeRow = document.getElementById('fashionActiveRow');
    if (activeRow) activeRow.hidden = true;
  }
  updateFashionInventoryTotals();
  renderFashionVariantRows();
  renderAIProductImagePreview();
}

function handleFashionVariantInput(event) {
  const row = event.target.closest('[data-variant-index]');
  const field = event.target.getAttribute('data-variant-field');
  if (!row || !field) return;
  const index = Number(row.getAttribute('data-variant-index'));
  const variant = fashionVariantDrafts[index];
  if (!variant) return;
  if (field === 'initialStock' || field === 'stock') {
    const value = Number(event.target.value);
    variant[field] = Number.isInteger(value) && value >= (field === 'initialStock' ? 1 : 0) ? value : 0;
    if (field === 'initialStock' && !currentEditingProduct()?.inventoryPolicy) {
      variant.stock = variant.initialStock;
      const stockInput = row.querySelector('[data-variant-field="stock"]');
      if (stockInput) stockInput.value = String(variant.stock);
    }
  } else {
    variant[field] = event.target.value.trim();
  }
  updateFashionInventoryTotals();
}

function setupFashionAdminEvents() {
  document.getElementById('pFashionType')?.addEventListener('change', syncFashionEditorVisibility);
  document.getElementById('addFashionTypeBtn')?.addEventListener('click', () => {
    if (!requireAdmin('crear tipos de artículo de Moda')) return;
    const row = document.getElementById('newFashionTypeRow');
    if (row) row.hidden = !row.hidden;
    const input = document.getElementById('newFashionTypeInput');
    if (input) { input.focus(); input.select(); }
  });
  document.getElementById('saveFashionTypeBtn')?.addEventListener('click', handleCreateFashionType);
  document.getElementById('pFashionMode')?.addEventListener('change', syncFashionEditorVisibility);
  document.getElementById('pCategory')?.addEventListener('change', syncFashionEditorVisibility);
  document.getElementById('pInventoryPolicy')?.addEventListener('change', updateFashionInventoryTotals);
  document.getElementById('pStock')?.addEventListener('input', updateFashionInventoryTotals);
  document.getElementById('addFashionVariantBtn')?.addEventListener('click', addFashionVariantRow);
  const list = document.getElementById('fashionVariantsList');
  list?.addEventListener('input', handleFashionVariantInput);
  list?.addEventListener('change', handleFashionVariantInput);
  list?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-fashion-variant]');
    if (!button) return;
    fashionVariantDrafts.splice(Number(button.getAttribute('data-remove-fashion-variant')), 1);
    renderFashionVariantRows();
  });
}

function openCreateModal() {
  if (!requireAdmin('crear productos')) return;
  const requiredFields = ['productForm','formModal','pCurrency','pFashionType','pBrand','pCondition','pInventoryPolicy','pInitialStockTotal','pActive','productImageInput','formModalTitle','productId','pSupplier','pSupplierCity','pSupplierMunicipality','pSupplierAddress','pCost','pCommission','pCommissionType'];
  const missingFields = requiredFields.filter((id) => !document.getElementById(id));
  if (missingFields.length) { console.error('[product-modal-open] Missing fields:', missingFields); showToast('El formulario de producto está incompleto. Recarga el panel e inténtalo de nuevo.'); return; }
  try {

  const form = document.getElementById('productForm');
  if (form) form.reset();
  fashionVariantDrafts = [];
  renderFashionTypeOptions('');
  document.getElementById('pFashionType').value = '';
  if (document.getElementById('pFashionMode')) document.getElementById('pFashionMode').value = 'manual';
  document.getElementById('pBrand').value = '';
  document.getElementById('pCondition').value = '';
  document.getElementById('pInventoryPolicy').value = '';
  document.getElementById('pInitialStockTotal').value = '';
  document.getElementById('pActive').checked = true;
  document.getElementById('fashionActiveRow').hidden = true;
  document.getElementById('pInventoryPolicy').disabled = false;
  syncSupplierAvailabilityInput();
  syncFashionEditorVisibility();

  productLocalImages = [];
  resetAIProductAssistant();
  document.getElementById('aiProductDetails').open = false;
  document.getElementById('productAdvancedOptions').open = false;
  const preview = document.getElementById('productImagePreview');
  if (preview) preview.innerHTML = '';
  document.getElementById('productImageInput').value = '';

  document.getElementById('formModalTitle').textContent = 'Añadir Nuevo Producto';
  document.getElementById('productId').value = '';
  setProductSubmitLabel('Publicar producto');
  syncFashionEditorVisibility();
  document.getElementById('pSupplier').value = '';
  document.getElementById('pSupplierCity').value = '';
  document.getElementById('pSupplierMunicipality').value = '';
  document.getElementById('pSupplierAddress').value = '';
  document.getElementById('pCost').value = '';
  document.getElementById('pCommission').value = '';
  document.getElementById('pCommissionType').value = 'percent';
  document.getElementById('pCurrency').value = 'USD';
  document.getElementById('pDiscountEnabled').checked = false;
  document.getElementById('pDiscountPercent').value = '0';
  document.getElementById('pDiscountMode').value = 'independent';
  document.getElementById('pDiscountStartsAt').value = '';
  document.getElementById('pDiscountEndsAt').value = '';
  updateMarginPreview();
  openModal(document.getElementById('formModal'));
  } catch (error) {
    console.error('[product-modal-open]', error);
    showToast('No se pudo preparar el formulario. Tus datos no fueron modificados.');
  }
}

function openEditModal(productId) {
  const product = productsCache.find((item) => item.id === productId);
  if (!product) {
    showToast('Producto no encontrado');
    return;
  }

  productLocalImages = [];
  resetAIProductAssistant();
  document.getElementById('aiProductDetails').open = false;
  document.getElementById('productAdvancedOptions').open = false;

  document.getElementById('formModalTitle').textContent = 'Editar Producto';
  document.getElementById('productId').value = product.id;
  fashionVariantDrafts = (product.inventoryVariants || []).map((variant) => ({ ...variant }));
  const fashionMode = document.getElementById('pFashionMode');
  if (fashionMode) fashionMode.value = product.manualFashion ? 'manual' : (product.inventoryPolicy || product.inventoryVariants?.length ? 'advanced' : 'manual');
  renderFashionTypeOptions(product.fashionType || '');
  document.getElementById('pFashionType').value = product.fashionType || '';
  document.getElementById('pBrand').value = product.brand || '';
  document.getElementById('pCondition').value = product.condition || '';
  document.getElementById('pInventoryPolicy').value = product.inventoryPolicy || '';
  document.getElementById('pInventoryPolicy').disabled = Boolean(product.inventoryPolicy);
  document.getElementById('pInitialStockTotal').value = product.initialStockTotal ?? '';
  document.getElementById('pActive').checked = product.active !== false;
  document.getElementById('pName').value = product.name;
  document.getElementById('pCategory').value = product.category;
  setProductSubmitLabel('Guardar cambios');
  document.getElementById('pPrice').value = product.price;
  document.getElementById('pCurrency').value = normalizeCurrency(product.currency);
  document.getElementById('pDiscountEnabled').checked = product.discountEnabled === true;
  document.getElementById('pDiscountPercent').value = String(product.discountPercent || 0);
  document.getElementById('pDiscountMode').value = product.discountMode === 'stack' ? 'stack' : 'independent';
  document.getElementById('pDiscountStartsAt').value = toDateTimeLocalInput(product.discountStartsAt);
  document.getElementById('pDiscountEndsAt').value = toDateTimeLocalInput(product.discountEndsAt);
  document.getElementById('pStock').value = product.stock;
  document.getElementById('pSupplierAvailable').checked = product.supplierAvailable;
  syncSupplierAvailabilityInput();
  document.getElementById('pBadge').value = product.badge || '';
  document.getElementById('pImages').value = product.images.join(', ');
  document.getElementById('pVariants').value = product.variants.join(', ');
  document.getElementById('pDesc').value = product.description;
  document.getElementById('pSupplier').value = product.supplier || '';
  document.getElementById('pSupplierCity').value = product.supplierCity || '';
  document.getElementById('pSupplierMunicipality').value = product.supplierMunicipality || '';
  document.getElementById('pSupplierAddress').value = product.supplierAddress || '';
  document.getElementById('pCost').value = product.cost === null || product.cost === undefined ? '' : product.cost;
  document.getElementById('pCommissionType').value = product.commissionType === 'amount' ? 'amount' : 'percent';
  document.getElementById('pCommission').value =
    product.commissionType === 'amount' ? (product.commissionFixed || 0) : (product.commissionPercent || 0);
  renderProductImagePreview();
  updateMarginPreview();
  syncFashionEditorVisibility();

  openModal(document.getElementById('formModal'));
}


function resetAIProductAssistant() {
  aiCandidateImages = [];
  aiLastDraft = null;
  const galleryInput = document.getElementById("aiProductGalleryInput");
  const cameraInput = document.getElementById("aiProductCameraInput");
  const hint = document.getElementById("aiProductHint");
  const status = document.getElementById("aiProductStatus");
  const preview = document.getElementById("aiProductPreview");
  const evidence = document.getElementById("aiProductEvidence");
  const button = document.getElementById("aiAnalyzeProductBtn");
  const consent = document.getElementById("aiProductPrivacyConsent");
  if (galleryInput) galleryInput.value = "";
  if (cameraInput) cameraInput.value = "";
  if (hint) hint.value = "";
  if (status) status.textContent = "Selecciona hasta cinco fotografías para empezar.";
  if (preview) preview.innerHTML = "";
  if (evidence) evidence.innerHTML = "";
  if (button) button.disabled = true;
  if (consent) consent.checked = false;
}

async function convertProductImageFile(file, options = {}) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new Error("Selecciona un archivo de imagen válido.");
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error("Cada fotografía debe pesar menos de 12 MB antes de optimizarla.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        if (!image.width || !image.height) {
          reject(new Error("La imagen no tiene dimensiones válidas."));
          return;
        }
        const render = (maxSide, quality) => {
          const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("El navegador no pudo procesar la imagen.");
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          // JPEG es el formato de salida más interoperable para vistas previas sociales.
          return canvas.toDataURL("image/jpeg", quality);
        };
        try {
          let dataUrl = render(Math.min(Number(options.maxSide) || 1200, 1200), Number(options.quality) || 0.78);
          // Base64 ocupa ~4/3 del archivo: 780k caracteres mantiene el binario por debajo de 600 KB.
          const maxChars = Number(options.maxChars) || 780000;
          if (dataUrl.length > maxChars) dataUrl = render(1000, 0.68);
          if (dataUrl.length > maxChars) {
            reject(new Error("La fotografía sigue siendo demasiado pesada. Usa una imagen más pequeña."));
            return;
          }
          resolve(dataUrl);
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = () => reject(new Error("No se pudo abrir la fotografía seleccionada."));
      image.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error("No se pudo leer la fotografía seleccionada."));
    reader.readAsDataURL(file);
  });
}

function renderAIProductImagePreview() {
  const preview = document.getElementById("aiProductPreview");
  const button = document.getElementById("aiAnalyzeProductBtn");
  if (!preview) return;
  preview.innerHTML = aiCandidateImages.map((image, index) =>
    "<figure class=\"ai-product-photo\"><img src=\"" + escapeHtml(image) +
    "\" alt=\"Fotografía candidata " + (index + 1) + "\" loading=\"lazy\"><figcaption>Foto " + (index + 1) +
    (index === 0 ? " · principal sugerida" : "") +
    " <button type=\"button\" class=\"btn btn-secondary btn-sm ai-photo-remove\" data-ai-remove-photo=\"" + index +
    "\" aria-label=\"Eliminar fotografía " + (index + 1) + "\">Quitar</button></figcaption></figure>"
  ).join("");
  const manualFashionMode = document.getElementById('pCategory')?.value === 'moda'
    && document.getElementById('pFashionMode')?.value !== 'advanced';
  if (button) button.disabled = manualFashionMode
    || aiCandidateImages.length === 0
    || !document.getElementById("aiProductPrivacyConsent")?.checked;
  const status = document.getElementById('aiProductStatus');
  if (status && manualFashionMode) status.textContent = 'El modo manual de moda no envía fotos a DeepSeek.';
  else if (status && status.textContent.includes('El modo manual de moda')) {
    status.textContent = 'Selecciona hasta cinco fotografías para empezar.';
  }
}

async function handleAIProductImageSelection(event) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;
  const status = document.getElementById("aiProductStatus");
  const remaining = Math.max(0, 5 - aiCandidateImages.length);
  if (remaining === 0) {
    if (status) status.textContent = "Ya tienes cinco fotografías. Quita alguna para añadir otra.";
    showToast("El máximo es de cinco fotografías. Quita una antes de añadir más.");
    event.target.value = "";
    return;
  }
  const selected = files.slice(0, remaining);
  const omitted = files.length - selected.length;
  if (status) status.textContent = "Optimizando " + selected.length + " fotografía(s) en este dispositivo…";
  try {
    const converted = [];
    for (const file of selected) converted.push(await convertProductImageFile(file));
    const combined = [...aiCandidateImages];
    for (const image of converted) {
      if (!combined.includes(image)) combined.push(image);
    }
    const totalChars = combined.reduce((sum, image) => sum + image.length, 0);
    if (totalChars > 10000000) {
      throw new Error("El conjunto de fotografías supera el límite de tamaño. Quita alguna foto o selecciona imágenes más pequeñas.");
    }
    const added = combined.length - aiCandidateImages.length;
    aiCandidateImages = combined;
    renderAIProductImagePreview();
    const message = added + " fotografía(s) añadida(s). Total: " + aiCandidateImages.length + "/5.";
    if (status) status.textContent = omitted
      ? message + " Se omitieron " + omitted + " porque superarían el máximo de cinco."
      : message + " Puedes seguir añadiendo desde cámara o galería.";
    if (omitted) showToast("Se añadieron " + added + ". Se omitieron " + omitted + " por el límite de cinco.");
  } catch (error) {
    renderAIProductImagePreview();
    if (status) status.textContent = error.message || "No se pudieron preparar las fotografías. Las anteriores se conservaron.";
    showToast(error.message || "No se pudieron preparar las fotografías.");
  } finally {
    event.target.value = "";
  }
}

function removeAIProductImage(index) {
  if (!Number.isInteger(index) || index < 0 || index >= aiCandidateImages.length) return;
  aiCandidateImages.splice(index, 1);
  renderAIProductImagePreview();
  const status = document.getElementById("aiProductStatus");
  if (status) status.textContent = "Fotografía eliminada. Quedan " + aiCandidateImages.length + "/5.";
}

function renderAIProductEvidence(payload) {
  const container = document.getElementById("aiProductEvidence");
  if (!container) return;
  container.innerHTML = "";
  const draft = payload && payload.draft ? payload.draft : {};
  const evidence = Array.isArray(draft.fieldEvidence) ? draft.fieldEvidence : [];
  const sources = Array.isArray(payload.sources) ? payload.sources : [];
  const heading = document.createElement("strong");
  heading.textContent = "Evidencia y revisión";
  container.appendChild(heading);
  const list = document.createElement("ul");
  list.className = "ai-evidence-list";
  evidence.forEach((item) => {
    const row = document.createElement("li");
    const field = document.createElement("b");
    field.textContent = String(item.field || "Campo") + ": ";
    const detail = document.createElement("span");
    detail.textContent = String(item.basis || "not_confirmed") + " · " +
      String(item.confidence || "unknown") + " · " + String(item.note || "");
    row.append(field, detail);
    list.appendChild(row);
  });
  container.appendChild(list);
  if (sources.length) {
    const sourceHeading = document.createElement("p");
    sourceHeading.textContent = "Fuentes consultadas:";
    container.appendChild(sourceHeading);
    const sourceList = document.createElement("ul");
    sourceList.className = "ai-source-list";
    sources.forEach((source) => {
      try {
        const url = new URL(String(source.url || ""));
        if (url.protocol !== "https:") return;
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = url.toString();
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = String(source.title || source.siteName || url.hostname);
        row.appendChild(link);
        if (source.publishedAt) {
          const date = document.createElement("small");
          date.textContent = " · " + String(source.publishedAt);
          row.appendChild(date);
        }
        sourceList.appendChild(row);
      } catch {
        // Se omite cualquier URL de fuente que no sea válida.
      }
    });
    container.appendChild(sourceList);
  }
  const usage = payload.usage || {};
  const usageNote = document.createElement("small");
  usageNote.className = "ai-usage-note";
  usageNote.textContent = "Modelo: " + String(payload.model || "deepseek-flash") +
    " · Tokens: " + String(Number(usage.totalTokens) || 0) +
    " (entrada " + String(Number(usage.inputTokens) || 0) +
    ", salida " + String(Number(usage.outputTokens) || 0) + ").";
  container.appendChild(usageNote);
}

async function analyzeProductWithAI() {
  if (!requireAdmin("usar el asistente de productos con IA")) return;
  if (document.getElementById('pCategory')?.value === 'moda'
    && document.getElementById('pFashionMode')?.value !== 'advanced') {
    showToast('El modo manual de moda no envía fotos a DeepSeek. Cambia de modo solo si realmente deseas usar el asistente.');
    return;
  }
  if (!aiCandidateImages.length) {
    showToast("Selecciona al menos una fotografía del producto.");
    return;
  }
  if (!document.getElementById("aiProductPrivacyConsent")?.checked) {
    showToast("Confirma que entiendes el envío de las imágenes optimizadas a DeepSeek.");
    return;
  }
  const button = document.getElementById("aiAnalyzeProductBtn");
  const status = document.getElementById("aiProductStatus");
  if (button) {
    button.disabled = true;
    button.textContent = "Analizando…";
  }
  if (status) status.textContent = "La IA está leyendo etiquetas y buscando coincidencias verificables…";
  try {
    const token = await getAccessToken();
    if (!token) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
    const response = await fetch("/api/admin/ai-product", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token
      },
      body: JSON.stringify({
        images: aiCandidateImages,
        hint: document.getElementById("aiProductHint")?.value || "",
        categories: (Array.isArray(STORE_CONFIG.categories) ? STORE_CONFIG.categories : [])
          .map((category) => ({ key: category.key, label: category.label }))
      })
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("El servidor devolvió una respuesta que no se pudo leer.");
    }
    if (!response.ok) {
      const reference = payload.reference ? " Referencia: " + String(payload.reference) + "." : "";
      throw new Error((payload.error || "No se pudo analizar el producto.") + reference);
    }
    if (!payload.draft || typeof payload.draft !== "object") throw new Error("La respuesta no contiene un borrador válido.");

    const order = Array.isArray(payload.draft.recommendedPhotoOrder)
      ? payload.draft.recommendedPhotoOrder.filter((index, position, list) =>
        Number.isInteger(index) && index >= 0 && index < aiCandidateImages.length && list.indexOf(index) === position)
      : [];
    const reordered = [...order.map((index) => aiCandidateImages[index])];
    aiCandidateImages.forEach((image) => { if (!reordered.includes(image)) reordered.push(image); });
    aiCandidateImages = reordered.slice(0, 5);
    productLocalImages = [...aiCandidateImages];

    const draft = payload.draft;
    if (draft.name) document.getElementById("pName").value = String(draft.name).slice(0, 120);
    if (draft.categoryKey && Array.from(document.getElementById("pCategory").options)
      .some((option) => option.value === draft.categoryKey)) {
      document.getElementById("pCategory").value = draft.categoryKey;
    }
    if (document.getElementById("pBrand") && draft.brand) {
      document.getElementById("pBrand").value = String(draft.brand).slice(0, 80);
    }
    if (draft.description) document.getElementById("pDesc").value = String(draft.description).slice(0, 3000);
    if (draft.badge) document.getElementById("pBadge").value = String(draft.badge).slice(0, 40);
    if (draft.variants && draft.variants.length && !draft.fashionType) {
      document.getElementById("pVariants").value = draft.variants.slice(0, 20).join(", ");
    }
    if (draft.fashionType && fashionSchemaAvailable) {
      document.getElementById("pFashionType").value = draft.fashionType;
      if (draft.condition) document.getElementById("pCondition").value = draft.condition;
      syncFashionEditorVisibility();
    }
    aiLastDraft = draft;
    renderAIProductImagePreview();
    renderProductImagePreview();
    renderAIProductEvidence(payload);
    if (status) status.textContent = "Borrador preparado. Revisa cada dato y completa manualmente precio, costo, stock, proveedor, comisión y ubicación.";
    showToast("Borrador IA listo para revisión. No se ha publicado ningún producto.");
  } catch (error) {
    console.error("[admin-ai-product]", error);
    if (status) status.textContent = error.message || "No se pudo completar el análisis.";
    showToast(error.message || "No se pudo completar el análisis.");
  } finally {
    if (button) {
      button.disabled = aiCandidateImages.length === 0 || !document.getElementById("aiProductPrivacyConsent")?.checked;
      button.textContent = "Analizar con IA";
    }
  }
}

async function handleProductImageUpload(event) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;
  const remaining = Math.max(0, 5 - productLocalImages.length);
  if (remaining === 0) {
    showToast("La ficha admite un máximo de cinco fotografías.");
    event.target.value = "";
    return;
  }
  if (files.length > remaining) showToast("Solo se añadirán " + remaining + " fotografía(s) para respetar el máximo de cinco.");
  try {
    const converted = [];
    for (const file of files.slice(0, remaining)) {
      converted.push(await convertProductImageFile(file));
    }
    productLocalImages = [...productLocalImages, ...converted].slice(0, 5);
    renderProductImagePreview();
    if (converted.length) showToast(converted.length + " fotografía(s) optimizada(s) y lista(s) para subir.");
  } catch (error) {
    console.error("[product-image-convert]", error);
    showToast(error.message || "No se pudieron convertir las imágenes.");
  } finally {
    event.target.value = "";
  }
}

function renderProductImagePreview() {
  const preview = document.getElementById('productImagePreview');
  if (!preview) return;

  const remoteImages = document.getElementById('pImages').value
    .split(',')
    .map((url) => url.trim())
    .filter(isSafeImageUrl);
  const images = [...remoteImages, ...productLocalImages].slice(0, 5);
  preview.innerHTML = images
    .map((url) => `<img src="${escapeHtml(url)}" alt="Vista previa del producto" width="64" height="64" loading="lazy">`)
    .join('');
}

function reportProductValidationError(fieldId, message) {
  const field = document.getElementById(fieldId);
  const status = document.getElementById('productSaveStatus');
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
    field.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }
  if (status) {
    status.hidden = false;
    status.dataset.state = 'error';
    status.textContent = `No se pudo guardar el producto. Revisa este dato: ${message}`;
  }
  showToast(message);
}

function collectProductFormRequirementErrors() {
  const form = document.getElementById('productForm');
  if (!form) return { errors: [], firstInvalid: null };
  const errors = [];
  const invalidFields = [];
  let firstInvalid = null;
  const visible = (field) => !field.disabled && field.getClientRects().length > 0;
  const labelFor = (field) => {
    if (field.id === 'pPrice') return `Precio en ${normalizeCurrency(document.getElementById('pCurrency')?.value)}`;
    const label = form.querySelector(`label[for="${field.id}"]`);
    return (label?.textContent || field.id).replace(/\s*\*\s*$/, '').trim();
  };

  for (const field of form.querySelectorAll('[required]')) {
    if (!visible(field) || field.validity.valid) continue;
    firstInvalid ||= field;
    invalidFields.push(field);
    errors.push(field.validity.valueMissing
      ? `${labelFor(field)}: este campo es obligatorio.`
      : `${labelFor(field)}: ${field.validationMessage}`);
  }

  const category = document.getElementById('pCategory')?.value;
  if (category === 'moda') {
    const fashionType = document.getElementById('pFashionType');
    const condition = document.getElementById('pCondition');
    const mode = document.getElementById('pFashionMode')?.value || 'manual';
    if (!fashionType?.value.trim()) {
      firstInvalid ||= fashionType;
      if (fashionType) invalidFields.push(fashionType);
      errors.push('Tipo de artículo: selecciona una opción del desplegable o crea un tipo nuevo.');
    }
    if (!condition?.value) {
      firstInvalid ||= condition;
      if (condition) invalidFields.push(condition);
      errors.push('Condición: selecciona Nuevo con etiquetas, Nuevo o Como nuevo.');
    }
    if (mode === 'advanced' && !document.getElementById('pInventoryPolicy')?.value) {
      const policy = document.getElementById('pInventoryPolicy');
      firstInvalid ||= policy;
      if (policy) invalidFields.push(policy);
      errors.push('Política de inventario: selecciona Lote único o Reponible.');
    }
  }

  return { errors: [...new Set(errors)], firstInvalid, invalidFields };
}

function productSaveStageLabel(stage) {
  const value = String(stage || '').toLowerCase();
  if (value.includes('cost')) return 'el costo interno';
  if (value.includes('location')) return 'la ubicación del proveedor';
  if (value.includes('variant') || value.includes('fashion')) return 'el inventario avanzado';
  return 'un dato complementario';
}

function getProductSubmitButton() {
  return document.querySelector('#productForm button[type="submit"], #productForm input[type="submit"]');
}

function setProductSubmitLabel(label) {
  const button = getProductSubmitButton();
  if (!button) return;
  if (button instanceof HTMLInputElement) button.value = label;
  else button.textContent = label;
}

function sameProductOptions(left, right) {
  const a = Array.isArray(left) ? [...left].sort() : [];
  const b = Array.isArray(right) ? [...right].sort() : [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function matchesProductSaveAttempt(candidate, draft, plainDescription) {
  return candidate.name === draft.name
    && candidate.category === draft.category
    && Math.round(candidate.price * 100) === Math.round(draft.price * 100)
    && candidate.stock === draft.stock
    && candidate.description === plainDescription
    && sameProductOptions(candidate.variants, draft.variants)
    && candidate.fashionType === draft.fashionType
    && candidate.brand === draft.brand
    && candidate.condition === draft.condition
    && candidate.manualFashion === Boolean(draft.manualFashion)
    && (!draft.images.length || draft.images.every((url) => candidate.images.includes(url)));
}

async function reconcileUncertainProductCreate(draft, baselineIds, plainDescription) {
  try {
    const products = await fetchProductsFromApi({ includeInactive: true, includeCosts: false });
    productsCache = products;
    productsError = '';
    renderSuppliersDatalist();
    renderFashionSchemaStatus();
    renderAdminTable();
    renderAdminOverview();
    const matches = products.filter((product) =>
      !baselineIds.has(product.id) && matchesProductSaveAttempt(product, draft, plainDescription)
    );
    return { matches, refreshed: true };
  } catch (error) {
    console.error('[product-create-reconciliation]', error);
    return { matches: [], refreshed: false, error };
  }
}

async function handleSaveProduct(event) {
  event.preventDefault();
  if (productSaveInProgress) return;
  productSaveInProgress = true;

  const submitButton = getProductSubmitButton();
  const originalLabel = submitButton
    ? (submitButton instanceof HTMLInputElement ? submitButton.value : submitButton.textContent)
    : '';
  let restoredLabel = originalLabel;
  const wasDisabled = Boolean(submitButton?.disabled);
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
  }
  setProductSubmitLabel('Guardando producto…');
  const saveStatus = document.getElementById('productSaveStatus');
  let persistentSaveMessage = '';
  const setPersistentSaveMessage = (message) => {
    persistentSaveMessage = message;
    if (saveStatus) {
      saveStatus.hidden = !message;
      saveStatus.dataset.state = message ? 'error' : '';
      saveStatus.textContent = message;
    }
  };
  const reportProductSaveIssue = (message, fieldId) => {
    const text = String(message || 'No se pudo guardar el producto. Revisa los datos e inténtalo de nuevo.');
    if (fieldId) {
      const field = document.getElementById(fieldId);
      if (field) {
        field.setAttribute('aria-invalid', 'true');
        field.focus();
        field.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      }
    }
    setPersistentSaveMessage(`No se pudo guardar el producto. ${text}`);
    showToast(text);
  };
  const productForm = document.getElementById('productForm');
  if (productForm && !productForm.dataset.validationFeedbackBound) {
    const clearFieldError = (event) => {
      if (event.target?.matches?.('input, select, textarea')) {
        event.target.removeAttribute('aria-invalid');
        if (saveStatus && saveStatus.dataset.state === 'error') {
          saveStatus.hidden = true;
          saveStatus.textContent = '';
          saveStatus.dataset.state = '';
          persistentSaveMessage = '';
        }
      }
    };
    productForm.addEventListener('input', clearFieldError);
    productForm.addEventListener('change', clearFieldError);
    productForm.dataset.validationFeedbackBound = 'true';
  }
  if (saveStatus) {
    saveStatus.hidden = false;
    saveStatus.textContent = 'Guardando producto…';
  }

  const uploadedImages = [];
  let existing = null;
  let product = null;
  let plainDescription = '';
  let knownProductId = '';
  let mainWriteConfirmed = false;
  let safeToDeleteUploadedImages = true;
  let baselineIds = new Set(productsCache.map((item) => item.id));

  try {
    const requiredCheck = collectProductFormRequirementErrors();
    if (requiredCheck.errors.length) {
      const message = `Faltan datos o hay valores inválidos:\n• ${requiredCheck.errors.join('\n• ')}\nCompleta o corrige estos campos y vuelve a publicar.`;
      setPersistentSaveMessage(message);
      for (const field of requiredCheck.invalidFields) {
        field.setAttribute('aria-invalid', 'true');
      }
      if (requiredCheck.firstInvalid) {
        requiredCheck.firstInvalid.focus();
        requiredCheck.firstInvalid.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      }
      showToast('Revisa los campos indicados antes de publicar.'); return;
    }
    const id = document.getElementById('productId').value.trim();
    knownProductId = id;
    existing = id ? productsCache.find((item) => item.id === id) || null : null;
    if (id && !existing) {
      reportProductSaveIssue('No se pudo confirmar este producto en el catálogo. Actualiza la lista y verifica el registro antes de guardar de nuevo.'); return;
    }
    if (uncertainProductSave && !id) {
      reportProductSaveIssue('Hay un guardado anterior sin confirmar. Actualiza el catálogo y comprueba manualmente antes de intentar otra alta.'); return;
    }
    if (!existing && !isAdmin()) {
      reportProductSaveIssue('Tu rol no permite crear productos'); return;
    }
    if (!existing && productsError) {
      reportProductSaveIssue('No se puede confirmar el catálogo actual. Actualiza la lista antes de crear un producto.'); return;
    }

    const name = document.getElementById('pName').value.trim();
    const category = document.getElementById('pCategory').value;
    const priceRaw = document.getElementById('pPrice').value.trim();
    const stockRaw = document.getElementById('pStock').value.trim();
    const fashionType = normalizeFashionType(document.getElementById('pFashionType')?.value || '');
    const fashionMode = document.getElementById('pFashionMode')?.value
      || (existing && (existing.inventoryPolicy || existing.inventoryVariants?.length) ? 'advanced' : 'manual');
    const isFashionCategory = category === 'moda';
    const manualFashion = isFashionCategory && fashionMode !== 'advanced';
    const advancedFashion = isFashionCategory && fashionMode === 'advanced';
    const supplierAvailable = manualFashion || advancedFashion
      ? false
      : document.getElementById('pSupplierAvailable').checked;
    const price = Number(priceRaw);
    const currency = isAdmin()
      ? normalizeCurrency(document.getElementById('pCurrency').value)
      : normalizeCurrency(existing?.currency);
    const stock = supplierAvailable ? 0 : (stockRaw === '' ? 0 : Number(stockRaw));
    const badge = document.getElementById('pBadge').value.trim() || null;
    plainDescription = document.getElementById('pDesc').value.trim();
    const autoBadge = badge || inferAutomaticBadge({
      name,
      createdAt: new Date().toISOString(),
      badge
    });

    if (!name) {
      reportProductSaveIssue('El nombre del producto es obligatorio.', 'pName');
      return;
    }

    if (existing && normalizeCurrency(existing.currency) !== currency
      && !confirm(`Vas a cambiar la moneda de ${normalizeCurrency(existing.currency)} a ${currency}. El precio, costo y comisión actuales conservarán su valor numérico y se interpretarán en la nueva moneda; no habrá conversión automática. ¿Continuar?`)) {
      setPersistentSaveMessage('Guardado cancelado. No se modificó el producto.');
      return;
    }

    if (currency === 'CUP' && !currencySchemaAvailable) {
      reportProductSaveIssue('La moneda CUP requiere que la migración CUP/USD esté aplicada en Supabase. No se guardó el producto.', 'pCurrency');
      return;
    }

    if (!priceRaw || !Number.isFinite(price) || price < 0) {
      reportProductSaveIssue('El precio debe ser un número mayor o igual a 0.', 'pPrice');
      return;
    }

    if (!supplierAvailable && stockRaw !== '' && (!Number.isInteger(stock) || stock < 0)) {
      reportProductSaveIssue('El stock debe ser un número entero mayor o igual a 0.', 'pStock');
      return;
    }

    if (fashionType && !isFashionCategory) {
      reportProductSaveIssue('Selecciona la categoría Moda para publicar un artículo de ropa, calzado o accesorios.', 'pCategory');
      return;
    }
    if (isFashionCategory && !fashionType) {
      reportProductSaveIssue('Selecciona si el producto es ropa, calzado o accesorio.', 'pFashionType');
      return;
    }
    if (existing?.manualFashion && !manualFashion) {
      reportProductSaveIssue('Este producto usa publicación manual de moda. Mantén ese modo para conservar su clasificación.'); return;
    }
    if (existing && existing.inventoryPolicy && !advancedFashion) {
      reportProductSaveIssue('Este artículo ya usa inventario avanzado y no puede perder su clasificación.'); return;
    }
    if (advancedFashion && !fashionSchemaAvailable) {
      reportProductSaveIssue('El inventario avanzado por talla/color aún no está disponible. Puedes cambiar al modo manual con stock compartido.'); return;
    }
    if (advancedFashion && existing && !isAdmin() && !existing.inventoryPolicy) {
      reportProductSaveIssue('Solo un administrador puede publicar un artículo con inventario avanzado.'); return;
    }

    const providedImages = document.getElementById('pImages').value
      .split(',')
      .map((url) => url.trim())
      .filter(isSafeImageUrl);
    const dataImages = [...new Set([
      ...productLocalImages,
      ...providedImages.filter((url) => url.startsWith('data:image/'))
    ])].slice(0, 5);
    const remoteImages = providedImages.filter((url) => !url.startsWith('data:image/'))
      .slice(0, Math.max(0, 5 - dataImages.length));
    const enteredOptions = document.getElementById('pVariants').value
      .split(',')
      .map((variant) => variant.trim())
      .filter(Boolean);
    if (manualFashion) {
      const optionKeys = enteredOptions.map((option) => option.toLocaleLowerCase());
      if (new Set(optionKeys).size !== optionKeys.length) {
        reportProductSaveIssue('No repitas la misma talla u opción.'); return;
      }
    }

    const validSections = STORE_CONFIG.categories.filter((option) =>
      option.active !== false && !String(option.key || '').startsWith('tipo-moda-'));
    const validCategory = validSections.some((option) => option.key === category)
      ? category
      : (validSections[0]?.key || 'general');
    let fashionCondition = null;
    let fashionBrand = null;
    let inventoryPolicy = null;
    let initialStockTotal = null;
    let inventoryVariants = [];
    let finalStock = Math.max(0, Math.floor(Number(stock || 0)));
    let variants = enteredOptions;

    if (manualFashion) {
      fashionCondition = document.getElementById('pCondition').value;
      fashionBrand = document.getElementById('pBrand').value.trim() || null;
      if (!['Nuevo con etiquetas', 'Nuevo', 'Como nuevo'].includes(fashionCondition)) {
        reportProductSaveIssue('Selecciona la condición del artículo.', 'pCondition');
        return;
      }
      if (existing && !existing.manualFashion) {
        reportProductSaveIssue('Para convertir un producto existente a moda manual, crea una ficha nueva y revisa el catálogo antes de eliminar la anterior.'); return;
      }
    }

    if (advancedFashion) {
      fashionCondition = document.getElementById('pCondition').value;
      fashionBrand = document.getElementById('pBrand').value.trim() || null;
      const selectedPolicy = document.getElementById('pInventoryPolicy').value;
      const published = Boolean(existing && existing.inventoryPolicy);
      inventoryPolicy = published ? existing.inventoryPolicy : selectedPolicy;
      if (!['Nuevo con etiquetas', 'Nuevo', 'Como nuevo'].includes(fashionCondition)) { reportProductSaveIssue('Selecciona la condición del artículo.', 'pCondition'); return; }
      if (!inventoryPolicy) { reportProductSaveIssue('Selecciona la política de inventario.'); return; }

      inventoryVariants = fashionVariantDrafts.map((variant) => ({
        id: variant.id || null, sku: variant.sku || null, label: String(variant.label || '').trim(),
        size: String(variant.size || '').trim() || null, sizeSystem: String(variant.sizeSystem || '').trim() || null,
        color: String(variant.color || '').trim() || null,
        initialStock: Math.floor(Number(variant.initialStock) || 0), stock: Math.floor(Number(variant.stock) || 0)
      }));
      if (inventoryVariants.some((variant) => !variant.label || !Number.isInteger(variant.initialStock) || variant.initialStock <= 0 || !Number.isInteger(variant.stock) || variant.stock < 0)) {
        reportProductSaveIssue('Cada variante necesita una etiqueta y stock inicial positivo; el stock actual no puede ser negativo.'); return;
      }
      if (!published && inventoryVariants.some((variant) => variant.stock !== variant.initialStock)) {
        reportProductSaveIssue('Antes de publicar, el stock actual de cada variante debe coincidir con su cantidad inicial.'); return;
      }
      const labels = inventoryVariants.map((variant) => variant.label.toLocaleLowerCase());
      if (new Set(labels).size !== labels.length) { reportProductSaveIssue('No puede haber dos variantes con la misma etiqueta.'); return; }
      if (published && (inventoryVariants.length !== (existing.inventoryVariants || []).length
        || inventoryVariants.some((variant) => !existing.inventoryVariants.some((saved) => saved.id === variant.id)))) {
        reportProductSaveIssue('No se pueden añadir ni eliminar variantes después de publicar el artículo.'); return;
      }
      if (published && inventoryPolicy === 'unique_lot' && inventoryVariants.some((variant) => {
        const saved = existing.inventoryVariants.find((item) => item.id === variant.id);
        return saved && variant.stock > saved.stock;
      })) {
        reportProductSaveIssue('Un lote único no admite reposición ni aumento manual de stock.'); return;
      }

      if (existing && existing.variants.length > 0 && inventoryVariants.length === 0) {
        reportProductSaveIssue('Este producto tiene opciones de texto. Crea una variante de inventario por cada talla/color antes de convertirlo a moda.'); return;
      }
      if (inventoryVariants.length > 0) {
        variants = [];
        finalStock = inventoryVariants.reduce((total, variant) => total + variant.stock, 0);
        initialStockTotal = published ? existing.initialStockTotal : inventoryVariants.reduce((total, variant) => total + variant.initialStock, 0);
      } else {
        initialStockTotal = published ? existing.initialStockTotal : finalStock;
      }
      if (existing && !published && initialStockTotal !== existing.stock) {
        reportProductSaveIssue('La suma inicial de las variantes debe coincidir con el stock actual del producto antes de convertirlo a moda. Revisa el inventario antes de publicar.'); return;
      }
      if (inventoryPolicy === 'unique_lot' && !published && (initialStockTotal < 1 || initialStockTotal > 2)) {
        reportProductSaveIssue('Un lote único debe comenzar con 1 o 2 unidades.'); return;
      }
      if (inventoryPolicy === 'replenishable' && !published && initialStockTotal <= 2) {
        reportProductSaveIssue('Un artículo reponible debe comenzar con más de 2 unidades.'); return;
      }
      if (published && inventoryPolicy === 'unique_lot' && inventoryVariants.length === 0 && finalStock > existing.stock) {
        reportProductSaveIssue('Un lote único no admite reposición ni aumento manual de stock.'); return;
      }
    }

    if (existing && existing.inventoryPolicy && !advancedFashion) return;
    if (advancedFashion && supplierAvailable) { reportProductSaveIssue('La moda no utiliza disponibilidad de proveedor.'); return; }

    let cost = null;
    let commissionPercent = 0;
    let commissionFixed = 0;
    let commissionTypeFinal = 'percent';
    let supplier = null;
    let supplierCity = null;
    let supplierMunicipality = null;
    let supplierAddress = null;

    if (isAdmin()) {
      const costRaw = document.getElementById('pCost').value.trim();
      const commissionRaw = document.getElementById('pCommission').value.trim();
      const supplierRaw = document.getElementById('pSupplier').value.trim();
      const commissionType = document.getElementById('pCommissionType').value === 'amount' ? 'amount' : 'percent';
      supplierCity = document.getElementById('pSupplierCity').value.trim() || null;
      supplierMunicipality = document.getElementById('pSupplierMunicipality').value.trim() || null;
      supplierAddress = document.getElementById('pSupplierAddress').value.trim() || null;

      cost = costRaw === ''
        ? (existing ? existing.cost : null)
        : Number(costRaw);

      if (cost !== null && (!Number.isFinite(cost) || cost < 0)) {
        reportProductSaveIssue('El costo del proveedor debe ser un número mayor o igual a 0'); return;
      }

      let commissionValue = commissionRaw === ''
        ? (commissionType === 'amount'
          ? (existing ? existing.commissionFixed || 0 : 0)
          : (existing ? existing.commissionPercent || 0 : 0))
        : Number(commissionRaw);

      if (!Number.isFinite(commissionValue) || commissionValue < 0) {
        reportProductSaveIssue('La comisión debe ser un número mayor o igual a 0'); return;
      }

      if (commissionType === 'percent' && commissionValue > 100) {
        reportProductSaveIssue('La comisión porcentual debe estar entre 0 y 100'); return;
      }

      commissionPercent = commissionType === 'amount' ? 0 : commissionValue;
      commissionFixed = commissionType === 'amount' ? commissionValue : 0;
      commissionTypeFinal = commissionType;
      supplier = supplierRaw || (existing ? existing.supplier : null);
    }

    const discountEnabled = isAdmin()
      ? document.getElementById('pDiscountEnabled').checked
      : existing?.discountEnabled === true;
    const discountPercent = isAdmin()
      ? (Number(document.getElementById('pDiscountPercent').value) || 0)
      : (Number(existing?.discountPercent) || 0);
    const discountMode = isAdmin()
      ? (document.getElementById('pDiscountMode').value === 'stack' ? 'stack' : 'independent')
      : (existing?.discountMode === 'stack' ? 'stack' : 'independent');
    const discountStartsAt = isAdmin()
      ? parseDateTimeLocalInput('pDiscountStartsAt')
      : (existing?.discountStartsAt || null);
    const discountEndsAt = isAdmin()
      ? parseDateTimeLocalInput('pDiscountEndsAt')
      : (existing?.discountEndsAt || null);
    if (discountEnabled && !promotionsSchemaAvailable) {
      reportProductSaveIssue('Los descuentos necesitan que la migración de promociones esté aplicada y verificada en Supabase. No se guardó el producto.'); return;
    }
    if (discountEnabled && (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100)) {
      reportProductSaveIssue('El descuento individual debe estar entre 0.5 y 100%.', 'pDiscountPercent');
      return;
    }
    if (discountStartsAt && discountEndsAt && Date.parse(discountEndsAt) <= Date.parse(discountStartsAt)) {
      reportProductSaveIssue('La fecha límite debe ser posterior al inicio.', 'pDiscountEndsAt');
      return;
    }

    product = {
      name,
      category: validCategory,
      currency,
      discountEnabled,
      discountPercent: discountEnabled ? discountPercent : 0,
      discountMode,
      discountStartsAt: discountEnabled ? discountStartsAt : null,
      discountEndsAt: discountEnabled ? discountEndsAt : null,
      price,
      stock: finalStock,
      supplierAvailable,
      badge: autoBadge,
      description: manualFashion && !fashionSchemaAvailable
        ? encodeManualFashionDescription(plainDescription, {
          fashionType,
          brand: fashionBrand,
          condition: fashionCondition
        })
        : plainDescription,
      subcategory: existing?.subcategory || null,
      images: remoteImages.length > 0 ? [...new Set(remoteImages)] : (existing ? existing.images : []),
      variants,
      fashionType: fashionType || null,
      brand: fashionBrand,
      condition: fashionCondition,
      manualFashion,
      inventoryPolicy: inventoryPolicy || null,
      initialStockTotal,
      inventoryVariants,
      manageFashionVariants: Boolean(advancedFashion && isAdmin()),
      stageFashionPublication: Boolean(existing && advancedFashion && !existing.inventoryPolicy),
      active: existing
        ? (existing.inventoryPolicy === 'replenishable' ? document.getElementById('pActive').checked : (advancedFashion && !existing.inventoryPolicy ? true : existing.active))
        : true,
      clearRetirement: Boolean(existing && existing.inventoryPolicy === 'replenishable' && existing.active === false && document.getElementById('pActive').checked)
    };

    if (isAdmin()) {
      product.cost = cost;
      product.commissionPercent = commissionPercent;
      product.commissionFixed = commissionFixed;
      product.commissionType = commissionTypeFinal;
      product.supplier = supplier;
      product.supplierCity = supplierCity;
      product.supplierMunicipality = supplierMunicipality;
      product.supplierAddress = supplierAddress;
    }

    if (!existing) {
      const currentProducts = await fetchProductsFromApi({ includeInactive: true, includeCosts: false });
      productsCache = currentProducts;
      productsError = '';
      baselineIds = new Set(currentProducts.map((item) => item.id));
      renderSuppliersDatalist();
      renderFashionSchemaStatus();
      renderAdminTable();
      renderAdminOverview();
    }

    for (const dataUrl of dataImages) {
      uploadedImages.push(await uploadProductImage(dataUrl));
    }

    product.images = [...new Set([
      ...remoteImages,
      ...uploadedImages.map((image) => image.url)
    ])];
    if (product.images.length === 0 && existing) {
      product.images = existing.images;
    }

    if (existing) {
      await updateProductInApi(existing.id, product);
      knownProductId = existing.id;
      mainWriteConfirmed = true;
      safeToDeleteUploadedImages = false;
      await logAudit(`Editó el producto "${name}"`);
    } else {
      const createdId = await createProductInApi(product);
      if (!createdId) {
        const error = new Error('El servidor no confirmó el identificador del producto creado.');
        error.outcomeUnknown = true;
        throw error;
      }
      knownProductId = createdId;
      mainWriteConfirmed = true;
      safeToDeleteUploadedImages = false;
      document.getElementById('productId').value = createdId;
      restoredLabel = 'Guardar cambios';
      await logAudit(`Creó el producto "${name}"`);
    }

    closeModal(document.getElementById('formModal'));
    await loadProducts();
    showToast(productsError
      ? `${existing ? 'Producto actualizado' : 'Producto creado'}; no se pudo actualizar la lista. Revisa el catálogo antes de volver a guardar.`
      : (existing ? 'Producto actualizado' : 'Producto creado'));
  } catch (error) {
    console.error('[product]', error);
    const confirmedId = (error.productCreated || error.productUpdated || mainWriteConfirmed)
      ? (error.productId || knownProductId || existing?.id || '')
      : '';
    if (confirmedId) {
      knownProductId = confirmedId;
      safeToDeleteUploadedImages = false;
      document.getElementById('productId').value = confirmedId;
      restoredLabel = 'Guardar cambios';
      const title = document.getElementById('formModalTitle');
      if (title) title.textContent = 'Completar datos del producto';
      await loadProducts();
      const auxiliaryMessage = error.failedStage
        ? ` No se pudo guardar ${productSaveStageLabel(error.failedStage)}.`
        : ' Quedan datos auxiliares pendientes.';
      const createdRecord = error.productCreated || (!existing && mainWriteConfirmed);
      persistentSaveMessage = `El producto ${createdRecord ? 'se creó' : 'se actualizó'} y existe con el identificador ${confirmedId}.${auxiliaryMessage} El formulario quedó vinculado a ese registro; no lo vuelvas a crear.`;
      if (productsError) persistentSaveMessage = `El producto existe con el identificador ${confirmedId}.${auxiliaryMessage} No se pudo actualizar el catálogo; actualiza el panel antes de guardar cambios.`;
      setPersistentSaveMessage(persistentSaveMessage);
      showToast(persistentSaveMessage);
    } else if (error.outcomeUnknown) {
      safeToDeleteUploadedImages = false;
      if (existing) {
        const refreshed = await reconcileUncertainProductCreate(product, baselineIds, plainDescription);
        const confirmedExisting = productsCache.find((item) => item.id === existing.id);
        const updateVisible = confirmedExisting
          && matchesProductSaveAttempt(confirmedExisting, product, plainDescription);
        persistentSaveMessage = refreshed.refreshed && updateVisible
          ? 'El catálogo refleja los cambios. Revisa el producto antes de cerrar o guardar otra vez.'
          : 'No se pudo confirmar la actualización. Verifica el catálogo antes de volver a guardar; no se borraron las imágenes.';
        setPersistentSaveMessage(persistentSaveMessage);
        showToast(persistentSaveMessage);
      } else {
        const reconciliation = await reconcileUncertainProductCreate(product, baselineIds, plainDescription);
        if (reconciliation.matches.length === 1) {
          uncertainProductSave = { draft: product, plainDescription, baselineIds };
          persistentSaveMessage = 'El catálogo muestra una posible coincidencia, pero no se puede confirmar que corresponda a este intento. Verifica el catálogo manualmente; esta sesión bloqueará otra alta. Si confirmas que no existe, recarga el panel antes de volver a intentarlo.';
        } else {
          uncertainProductSave = { draft: product, plainDescription, baselineIds };
          persistentSaveMessage = 'No se pudo confirmar si el producto se creó. Verifica el catálogo manualmente; esta sesión bloqueará otra alta. Si confirmas que no existe, recarga el panel antes de volver a intentarlo.';
        }
        setPersistentSaveMessage(persistentSaveMessage);
        showToast(persistentSaveMessage);
      }
    } else {
      persistentSaveMessage = error.message || 'No se pudo guardar el producto.';
      setPersistentSaveMessage(persistentSaveMessage);
      showToast(error.message || 'No se pudo guardar el producto');
    }

    if (safeToDeleteUploadedImages && uploadedImages.length > 0) {
      try {
        await deleteProductImagesInApi(uploadedImages.map((image) => image.path));
      } catch (cleanupError) {
        console.error('[product-image-cleanup]', cleanupError);
        showToast('El producto no se confirmó y no se pudieron borrar algunas imágenes temporales.');
      }
    }
  } finally {
    productSaveInProgress = false;
    if (submitButton) {
      submitButton.disabled = wasDisabled;
      submitButton.removeAttribute('aria-busy');
    }
    setProductSubmitLabel(restoredLabel || (document.getElementById('productId')?.value ? 'Guardar cambios' : 'Publicar producto'));
    if (saveStatus) {
      saveStatus.textContent = persistentSaveMessage;
      saveStatus.hidden = !persistentSaveMessage;
    }
  }
}

async function deleteProduct(productId) {
  if (!requireAdmin('eliminar productos')) return;

  const product = productsCache.find((item) => item.id === productId);
  if (!product) return;

  const usesFashionInventory = Boolean(product.inventoryPolicy || product.fashionType
    || (Array.isArray(product.inventoryVariants) && product.inventoryVariants.length));
  const confirmMessage = usesFashionInventory
    ? `¿Retirar "${product.name}" de la tienda? Se conservará el registro y su historial; no se borrará físicamente.`
    : `¿Eliminar "${product.name}" del catálogo? Esta acción no se puede deshacer.`;
  if (!confirm(confirmMessage)) return;

  try {
    if (usesFashionInventory) {
      await retireFashionProductInApi(productId, 'manual_retirement', product);
      await logAudit(`Retiró lógicamente el producto de moda "${product.name}"`);
    } else {
      await deleteProductInApi(productId);
      await logAudit(`Eliminó el producto "${product.name}"`);
    }
    await loadProducts();
    showToast(usesFashionInventory ? 'Producto retirado del catálogo; se conservó su historial' : 'Producto eliminado');
  } catch (error) {
    console.error('[delete-product]', error);
    showToast(error.message || 'No se pudo eliminar el producto');
  }
}

function exportJSON() {
  const blob = new Blob([JSON.stringify(productsCache, null, 2)], {
    type: 'application/json;charset=utf-8'
  });

  downloadBlob(blob, `catalogo_tienda_${Date.now()}.json`);
  logAudit(`Exportó el catálogo (${productsCache.length} productos)`);
  showToast('Catálogo exportado');
}

function exportOrders() {
  const blob = new Blob([JSON.stringify(ordersCache, null, 2)], {
    type: 'application/json;charset=utf-8'
  });

  downloadBlob(blob, `pedidos_tienda_${Date.now()}.json`);
  logAudit(`Exportó ${ordersCache.length} pedidos`);
  showToast('Pedidos exportados');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function handleImportFile(event) {
  if (!requireAdmin('importar el catálogo')) {
    event.target.value = '';
    return;
  }

  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();

  reader.onload = async () => {
    try {
      const parsed = JSON.parse(String(reader.result));

      if (!Array.isArray(parsed)) {
        throw new Error('El archivo no contiene una lista de productos.');
      }
      if (containsFashionInventoryData(parsed)) {
        throw new Error('Este archivo contiene inventario de moda por talla/color. La importación JSON actual no puede reconstruirlo con seguridad; no se importó ningún producto. Usa el editor de moda.');
      }

      const imported = parsed
        .filter((item) => item && typeof item === 'object' && String(item.name || '').trim())
        .map((item) => ({
          name: String(item.name).trim(),
          category: STORE_CONFIG.categories.some((option) => option.key === item.category)
            ? item.category
            : STORE_CONFIG.categories[0].key,
          price: Number(item.price) || 0,
          stock: Math.max(0, Math.floor(Number(item.stock) || 0)),
          supplierAvailable: item.supplierAvailable === true && Number(item.stock) === 0,
          badge: item.badge ? String(item.badge).trim() : null,
          description: String(item.description || '').trim(),
          images: (Array.isArray(item.images) ? item.images : []).filter(isSafeImageUrl),
          variants: (Array.isArray(item.variants) ? item.variants : [])
            .map((variant) => String(variant).trim())
            .filter(Boolean),
          active: true
        }));

      if (imported.length === 0) {
        throw new Error('El archivo no contiene productos válidos.');
      }

      if (!confirm(`Se agregarán ${imported.length} productos al catálogo actual. ¿Continuar?`)) {
        return;
      }

      await importProductsToApi(imported);
      await logAudit(`Importó ${imported.length} productos desde JSON`);
      await loadProducts();
      showToast(`Importados ${imported.length} productos`);
    } catch (error) {
      console.error('[import]', error);
      showToast(error.message || 'No se pudo importar el catálogo');
    } finally {
      event.target.value = '';
    }
  };

  reader.onerror = () => {
    showToast('No se pudo leer el archivo');
    event.target.value = '';
  };

  reader.readAsText(file);
}

/* ------------------------------------------------------------------ */
/* Pedidos                                                             */
/* ------------------------------------------------------------------ */

async function loadOrders() {
  try {
    ordersCache = await fetchOrdersFromApi();
    ordersError = '';
  } catch (error) {
    ordersError = error.message || 'No se pudieron cargar los pedidos';
    console.error('[orders]', error);

    if (error.status === 401) {
      await handleSessionExpired();
      return;
    }

    showToast(error.message || 'No se pudieron cargar los pedidos');
    ordersCache = [];
  }

  renderOrdersHistory();
  renderReports();
  renderAdminOverview();
}

function renderOrdersHistory() {
  const container = document.getElementById('ordersListContainer');
  const countBadge = document.getElementById('ordersBadgeCount');
  const totalEl = document.getElementById('ordersTotalAmount');
  const commissionEl = document.getElementById('ordersCommissionAmount');
  if (!container) return;

  if (countBadge) countBadge.textContent = String(ordersCache.length);

  const totals = { USD: { total: 0, commission: 0 }, CUP: { total: 0, commission: 0 } };
  ordersCache.forEach((order) => {
    const currency = normalizeCurrency(order.currency);
    totals[currency].total += order.totalCents;
    totals[currency].commission += order.commissionCents;
  });
  if (totalEl) totalEl.textContent = `${formatCents(totals.USD.total, 'USD')} · ${formatCents(totals.CUP.total, 'CUP')}`;
  if (commissionEl) commissionEl.textContent = `${formatCents(totals.USD.commission, 'USD')} · ${formatCents(totals.CUP.commission, 'CUP')}`;

  if (ordersCache.length === 0) {
    container.innerHTML = ordersError
      ? `<div class="empty-state"><p>No se pudo cargar el historial de pedidos.</p><small>Comprueba la conexión y pulsa Actualizar. No se ha modificado ningún pedido.</small></div>`
      : `<div class="empty-state"><p>Aún no se han generado pedidos.</p><small>Cada pedido cerrado desde la tienda se guarda en Supabase y aparece aquí.</small></div>`;
    return;
  }

  const statuses = ['pendiente', 'contactado', 'entregado', 'cancelado'];

  container.innerHTML = ordersCache.map((order) => {
    const clientName = escapeHtml(order.clientName || 'Cliente');
    const clientAddress = escapeHtml(order.clientAddress || 'A coordinar');
    const clientPhone = escapeHtml(order.clientPhone || 'Sin teléfono');
    const orderCode = escapeHtml(order.orderCode || '—');
    const deliveryLabel = order.deliveryMethod === 'recogida'
      ? 'Recoge en tienda'
      : 'Envío a domicilio';
    const sellerLabel = escapeHtml(order.sellerName || order.sellerCode || 'Venta directa');

    const itemsHtml = order.items.map((item) => `
      <li>
        <span>
          ${item.quantity}x ${escapeHtml(item.name)}${item.variant ? ` (${escapeHtml(item.variant)})` : ''}
          ${item.discountPercent > 0 ? `<small class="table-muted">Antes: ${escapeHtml(formatCents(item.listUnitPriceCents * item.quantity, order.currency))} · Rebaja: -${escapeHtml(item.discountPercent)}%</small>` : ''}
          ${item.costAccessGranted ? (item.costVisible === true ? `<small class="table-muted">Costo: ${escapeHtml(formatCents(item.costCents * item.quantity, order.currency))} · Ganancia estimada: ${escapeHtml(formatCents((item.unitPriceCents * item.quantity) - (item.costCents * item.quantity) - (item.commissionCents || 0), order.currency))}</small>` : `<small class="table-muted">Costo no registrado · Ganancia pendiente de cálculo</small>`) : ''}
        </span>
        <span>${escapeHtml(formatCents(item.unitPriceCents * item.quantity, order.currency))}</span>
      </li>
    `).join('');

    const statusControl = isAdmin()
      ? `
        <label class="sr-only" for="order-status-${escapeHtml(order.id)}">Estado del pedido</label>
        <select class="order-status-select" id="order-status-${escapeHtml(order.id)}" data-order-status="${escapeHtml(order.id)}">
          ${statuses.map((status) => `<option value="${status}"${order.status === status ? ' selected' : ''}>${status}</option>`).join('')}
        </select>
      `
      : `<span class="order-status">${escapeHtml(order.status)}</span>`;

    return `
      <article class="order-card">
        <header class="order-card-header">
          <div>
            <strong>🧾 ${orderCode} · ${clientName}</strong>
            <span class="order-address">📞 ${clientPhone} · 📍 ${clientAddress}</span>
            <span class="order-meta">
              <span class="order-chip">${escapeHtml(deliveryLabel)}</span>
              <span class="order-chip">💵 Efectivo al recibir</span>
              ${isAdmin() ? `<span class="order-chip">🧑‍💼 ${sellerLabel}</span>` : ''}
            </span>
          </div>
          <div class="order-amount">
            <strong>${escapeHtml(formatCents(order.totalCents, order.currency))}</strong>
            <span>${escapeHtml(order.date)}</span>
            ${order.commissionCents > 0 ? `<span class="order-commission">Comisión: ${escapeHtml(formatCents(order.commissionCents, order.currency))}</span>` : ''}
          </div>
        </header>
        <ul class="order-items">${itemsHtml}</ul>
        ${order.clientNotes ? `<p class="order-notes">💬 Nota: ${escapeHtml(order.clientNotes)}</p>` : ''}
        <footer class="order-card-footer">
          <div class="order-status-wrap">${statusControl}</div>
          ${isAdmin() ? `
            <button type="button" class="btn-icon del" data-action="delete-order" data-id="${escapeHtml(order.id)}"
              title="Eliminar pedido" aria-label="Eliminar pedido de ${clientName}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          ` : ''}
        </footer>
      </article>
    `;
  }).join('');
}

async function changeOrderStatus(orderId, status) {
  if (!requireAdmin('cambiar el estado de un pedido')) return;

  try {
    await updateOrderStatusInApi(orderId, status);
    await logAudit(`Cambió el estado del pedido ${orderId.slice(0, 8)} a ${status}`);
    await loadOrders();
    showToast('Estado del pedido actualizado');
  } catch (error) {
    console.error('[order-status]', error);
    showToast(error.message || 'No se pudo cambiar el estado');
    await loadOrders();
  }
}

async function deleteOrder(orderId) {
  if (!requireAdmin('eliminar pedidos')) return;

  const order = ordersCache.find((item) => item.id === orderId);
  if (!order) return;

  if (!confirm(`¿Eliminar el pedido de ${order.clientName || 'este cliente'}?`)) return;

  try {
    await deleteOrderInApi(orderId);
    await logAudit(`Eliminó el pedido de ${order.clientName || 'cliente'}`);
    await loadOrders();
    showToast('Pedido eliminado');
  } catch (error) {
    console.error('[delete-order]', error);
    showToast(error.message || 'No se pudo eliminar el pedido');
  }
}

/* ------------------------------------------------------------------ */
/* Auditoría                                                           */
/* ------------------------------------------------------------------ */

async function loadAudit() {
  try {
    auditCache = await fetchAuditFromApi();
    auditError = '';
  } catch (error) {
    auditError = error.message || 'No se pudo cargar la auditoría';
    console.error('[audit]', error);

    if (error.status === 401) {
      await handleSessionExpired();
      return;
    }

    auditCache = [];
  }

  renderAuditLogs();
  renderAdminOverview();
}

function renderAuditLogs() {
  const container = document.getElementById('auditListContainer');
  if (!container) return;

  if (auditError && auditCache.length === 0) {
    container.innerHTML = `<div class="empty-state"><p>No se pudo cargar el registro de actividad.</p><small>Comprueba la conexión y pulsa Actualizar.</small></div>`;
    return;
  }
  if (auditCache.length === 0) {
    container.innerHTML = `<div class="empty-state"><p>Aún no hay eventos registrados.</p><small>Los accesos y cambios del panel aparecerán aquí.</small></div>`;
    return;
  }

  container.innerHTML = auditCache.map((log) => `
    <div class="audit-row">
      <div>
        <strong>${escapeHtml(log.user)}</strong>:
        <span>${escapeHtml(log.action)}</span>
      </div>
      <time>${escapeHtml(log.date)}</time>
    </div>
  `).join('');
}

async function clearAuditLogs() {
  if (!requireAdmin('vaciar la auditoría')) return;
  if (!confirm('¿Vaciar el historial de actividad? Esta acción no se puede deshacer.')) return;

  try {
    await deleteAuditFromApi();
    await logAudit('Vació el historial de actividad');
    await loadAudit();
    showToast('Historial vaciado');
  } catch (error) {
    console.error('[audit-clear]', error);
    showToast(error.message || 'No se pudo vaciar el historial');
  }
}

/* ------------------------------------------------------------------ */
/* Cuenta                                                              */
/* ------------------------------------------------------------------ */

function openAccountModal() {
  if (!currentUser) return;

  document.getElementById('accountEmail').textContent = currentUser.email;
  document.getElementById('accountName').textContent = currentUser.name || '—';
  document.getElementById('accountRole').textContent = roleLabel();

  const referralCode = currentUser.referralCode || '';
  const referralLink = referralCode
    ? `${window.location.origin}/?ref=${encodeURIComponent(referralCode)}`
    : '';

  document.getElementById('accountReferralCode').textContent = referralCode || '—';
  document.getElementById('accountReferralLink').value = referralLink;

  const myCommission = ordersCache.filter((order) => order.sellerId === currentUser.id)
    .reduce((sum, order) => { sum[normalizeCurrency(order.currency)] += order.commissionCents; return sum; }, { USD: 0, CUP: 0 });
  document.getElementById('accountCommission').textContent = `${formatCents(myCommission.USD, 'USD')} · ${formatCents(myCommission.CUP, 'CUP')}`;

  const form = document.getElementById('accountForm');
  if (form) form.reset();

  openModal(document.getElementById('accountModal'));
}

function copyReferralLink() {
  const input = document.getElementById('accountReferralLink');
  if (!input || !input.value) return;

  const done = () => showToast('Enlace de vendedor copiado');

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(input.value).then(done).catch(() => {
      input.select();
      document.execCommand('copy');
      done();
    });
    return;
  }

  input.select();
  document.execCommand('copy');
  done();
}

async function handleChangePassword(event) {
  event.preventDefault();

  const password = document.getElementById('newPassword').value;
  const confirmation = document.getElementById('confirmPassword').value;

  if (password.length < 8) {
    showToast('La contraseña debe tener al menos 8 caracteres');
    return;
  }

  if (password !== confirmation) {
    showToast('Las contraseñas no coinciden');
    return;
  }

  try {
    await changePassword(password);
    await logAudit('Cambió su contraseña');
    document.getElementById('accountForm').reset();
    closeModal(document.getElementById('accountModal'));
    showToast('Contraseña actualizada');
  } catch (error) {
    console.error('[password]', error);
    showToast(error.message || 'No se pudo cambiar la contraseña');
  }
}

/* ------------------------------------------------------------------ */
/* Modales                                                             */
/* ------------------------------------------------------------------ */

function openModal(modal) {
  if (!modal) return;

  adminModalLastFocused = document.activeElement;
  modal.classList.add('active');
  modal.setAttribute('aria-hidden', 'false');
  lockPageScroll();
  focusFirst(modal);
}

function closeModal(modal) {
  if (!modal || !modal.classList.contains('active')) return;

  modal.classList.remove('active');
  modal.setAttribute('aria-hidden', 'true');
  unlockPageScroll();

  if (adminModalLastFocused && typeof adminModalLastFocused.focus === 'function') {
    adminModalLastFocused.focus();
  }
  adminModalLastFocused = null;
}

function closeTopModal() {
  const accountModal = document.getElementById('accountModal');
  const formModal = document.getElementById('formModal');

  if (accountModal && accountModal.classList.contains('active')) {
    closeModal(accountModal);
    return true;
  }

  if (formModal && formModal.classList.contains('active')) {
    closeModal(formModal);
    return true;
  }

  return false;
}


function toDateTimeLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function parseDateTimeLocalInput(id) {
  const value = document.getElementById(id)?.value || '';
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

async function loadStorePromotion() {
  if (!isAdmin()) return;
  const configs = [
    { scope: 'store', prefix: 'storePromotion', setter: setActiveStorePromotion },
    { scope: 'fashion', prefix: 'fashionPromotion', setter: setActiveFashionPromotion }
  ];
  await Promise.all(configs.map(async ({ scope, prefix, setter }) => {
    try {
      const promotion = await fetchStorePromotionFromApi({ includeDisabled: true, scope }) || {};
      if (scope === 'store') storePromotionCache = promotion;
      else fashionPromotionCache = promotion;
      setter(promotion);
      const enabled = document.getElementById(`${prefix}Enabled`);
      const percent = document.getElementById(`${prefix}Percent`);
      const starts = document.getElementById(`${prefix}StartsAt`);
      const ends = document.getElementById(`${prefix}EndsAt`);
      if (enabled) enabled.checked = promotion.enabled === true;
      if (percent) percent.value = String(promotion.discountPercent || 0);
      if (starts) starts.value = toDateTimeLocalInput(promotion.startsAt);
      if (ends) ends.value = toDateTimeLocalInput(promotion.endsAt);
      const status = document.getElementById(`${prefix}Status`);
      if (status) status.textContent = promotion.enabled
        ? 'Promoción guardada. La vigencia se evalúa automáticamente en catálogo y pedidos.'
        : `Promoción de ${scope === 'store' ? 'Tecnología y Hogar' : 'Moda'} desactivada.`;
    } catch (error) {
      console.error(`[${scope}-promotion]`, error);
      setter(null);
      const status = document.getElementById(`${prefix}Status`);
      if (status) status.textContent = 'Configuración no disponible. La promoción queda deshabilitada hasta aplicar y verificar la migración.';
      [`${prefix}Enabled`,`${prefix}Percent`,`${prefix}StartsAt`,`${prefix}EndsAt`,scope === 'store' ? 'saveStorePromotionBtn' : 'saveFashionPromotionBtn'].forEach((id) => {
        const field = document.getElementById(id);
        if (field) field.disabled = true;
      });
    }
  }));
}

async function loadStoreSettings() {
  if (!isAdmin()) return;
  const checkbox = document.getElementById('storeAllowPickup');
  const status = document.getElementById('storeSettingsStatus');
  const button = document.getElementById('saveStoreSettingsBtn');
  try {
    storeSettingsCache = await fetchStoreSettingsFromApi({ requireAdmin: true });
    if (checkbox) checkbox.checked = storeSettingsCache.allowPickup === true;
    if (status) status.textContent = storeSettingsCache.allowPickup
      ? 'Recogida habilitada. Los clientes pueden elegirla al finalizar el pedido.'
      : 'La tienda está configurada para operar únicamente con mensajería.';
    if (checkbox) checkbox.disabled = false;
    if (button) button.disabled = false;
  } catch (error) {
    console.error('[store-settings]', error);
    if (status) status.textContent = 'No se pudo cargar la configuración. La recogida seguirá desactivada por seguridad.';
    if (checkbox) { checkbox.checked = false; checkbox.disabled = true; }
    if (button) button.disabled = true;
  }
}

async function handleSaveStoreSettings(event) {
  event.preventDefault();
  if (!requireAdmin('configurar las opciones de entrega')) return;
  const checkbox = document.getElementById('storeAllowPickup');
  const button = document.getElementById('saveStoreSettingsBtn');
  const status = document.getElementById('storeSettingsStatus');
  const allowPickup = checkbox?.checked === true;
  if (button) { button.disabled = true; button.textContent = 'Guardando…'; }
  try {
    storeSettingsCache = await saveStoreSettingsInApi({ allowPickup });
    if (checkbox) checkbox.checked = storeSettingsCache.allowPickup === true;
    if (status) status.textContent = storeSettingsCache.allowPickup
      ? 'Configuración guardada. La recogida ya está disponible en el checkout.'
      : 'Configuración guardada. Los clientes solo podrán elegir mensajería.';
    await logAudit(allowPickup
      ? 'Habilitó la recogida en punto físico para el checkout'
      : 'Deshabilitó la recogida en punto físico; checkout solo con mensajería');
    showToast(allowPickup ? 'Recogida habilitada.' : 'Recogida deshabilitada. La tienda ofrece mensajería.');
  } catch (error) {
    console.error('[store-settings-save]', error);
    if (status) status.textContent = 'No se pudo guardar la configuración. Se mantiene el último valor confirmado.';
    showToast(error.message || 'No se pudo guardar la configuración.');
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Guardar configuración'; }
  }
}

async function handleSaveStorePromotion(event, scope = 'store') {
  event.preventDefault();
  if (!requireAdmin('gestionar promociones')) return;
  const prefix = scope === 'fashion' ? 'fashionPromotion' : 'storePromotion';
  const buttonId = scope === 'fashion' ? 'saveFashionPromotionBtn' : 'saveStorePromotionBtn';
  const button = document.getElementById(buttonId);
  const enabled = document.getElementById(`${prefix}Enabled`).checked;
  const discountPercent = Number(document.getElementById(`${prefix}Percent`).value);
  const startsAt = parseDateTimeLocalInput(`${prefix}StartsAt`);
  const endsAt = parseDateTimeLocalInput(`${prefix}EndsAt`);
  const label = scope === 'fashion' ? 'Moda' : 'Tecnología y Hogar';
  if (enabled && (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100)) {
    showToast(`El descuento de ${label} debe estar entre 0.5 y 100%.`);
    return;
  }
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    showToast('La fecha límite debe ser posterior al inicio.');
    return;
  }
  if (button) { button.disabled = true; button.textContent = 'Guardando…'; }
  try {
    const promotion = { enabled, discountPercent: enabled ? discountPercent : 0, startsAt, endsAt };
    await saveStorePromotionInApi(promotion, scope);
    if (scope === 'fashion') {
      fashionPromotionCache = promotion;
      setActiveFashionPromotion(promotion);
    } else {
      storePromotionCache = promotion;
      setActiveStorePromotion(promotion);
    }
    if (typeof refreshProductsFromServer === 'function') await refreshProductsFromServer({ silent: true });
    if (typeof syncCartWithCatalog === 'function') syncCartWithCatalog();
    const status = document.getElementById(`${prefix}Status`);
    if (status) status.textContent = enabled
      ? `Promoción de ${label} guardada y su vigencia se aplicará automáticamente.`
      : `Promoción de ${label} desactivada.`;
    await logAudit(enabled ? `Activó una promoción de ${label} del ${discountPercent}%` : `Desactivó la promoción de ${label}`);
    showToast(`Promoción de ${label} guardada.`);
  } catch (error) {
    console.error(`[${scope}-promotion-save]`, error);
    showToast(error.message || 'No se pudo guardar la promoción.');
  } finally {
    if (button) { button.disabled = false; button.textContent = scope === 'fashion' ? 'Guardar promoción de Moda' : 'Guardar promoción general'; }
  }
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function setupAdminEvents() {
  document.getElementById('loginForm')?.addEventListener('submit', handleLogin);
  const productForm = document.getElementById('productForm');
  productForm?.addEventListener('submit', handleSaveProduct);
  document.getElementById('storePromotionForm')?.addEventListener('submit', (event) => handleSaveStorePromotion(event, 'store'));
  document.getElementById('fashionPromotionForm')?.addEventListener('submit', (event) => handleSaveStorePromotion(event, 'fashion'));
  document.getElementById('storeSettingsForm')?.addEventListener('submit', handleSaveStoreSettings);
  productForm?.addEventListener('input', (event) => {
    if (event.target instanceof HTMLElement) event.target.removeAttribute('aria-invalid');
  });
  productForm?.addEventListener('change', (event) => {
    if (event.target instanceof HTMLElement) event.target.removeAttribute('aria-invalid');
  });
  document.getElementById('pSupplierAvailable')?.addEventListener('change', syncSupplierAvailabilityInput);
  setupFashionAdminEvents();
  document.getElementById('accountForm')?.addEventListener('submit', handleChangePassword);
  document.getElementById('importFile')?.addEventListener('change', handleImportFile);
  document.getElementById('productImageInput')?.addEventListener('change', handleProductImageUpload);
  document.getElementById('aiProductGalleryInput')?.addEventListener('change', handleAIProductImageSelection);
  document.getElementById('aiProductCameraInput')?.addEventListener('change', handleAIProductImageSelection);
  document.getElementById('aiChooseGalleryBtn')?.addEventListener('click', () => document.getElementById('aiProductGalleryInput')?.click());
  document.getElementById('aiTakePhotoBtn')?.addEventListener('click', () => document.getElementById('aiProductCameraInput')?.click());
  document.getElementById('aiProductPreview')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-ai-remove-photo]');
    if (button) removeAIProductImage(Number(button.dataset.aiRemovePhoto));
  });
  document.getElementById('aiAnalyzeProductBtn')?.addEventListener('click', analyzeProductWithAI);
  document.getElementById('aiProductPrivacyConsent')?.addEventListener('change', renderAIProductImagePreview);
  document.getElementById('pImages')?.addEventListener('input', renderProductImagePreview);
  document.getElementById('addCategoryBtn')?.addEventListener('click', () => {
    if (!requireAdmin('crear categorías')) return;
    const row = document.getElementById('newCategoryRow');
    if (row) row.hidden = !row.hidden;
    const input = document.getElementById('newCategoryInput');
    if (input) {
      input.focus();
      input.select();
    }
  });
  document.getElementById('saveCategoryBtn')?.addEventListener('click', handleCreateCategory);

  ['pPrice', 'pCost', 'pCommission'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => {
      updateMarginPreview();
      syncCommissionPreview();
    });
  });
  document.getElementById('pCurrency')?.addEventListener('change', () => {
    updateMarginPreview();
    syncCommissionPreview();
  });
  document.getElementById('pCommissionType')?.addEventListener('change', () => {
    updateMarginPreview();
    syncCommissionPreview();
  });
  document.getElementById('reportsPeriod')?.addEventListener('change', renderReports);
  ['fashionAdminTypeFilter','fashionAdminBrandFilter','fashionAdminSizeFilter','fashionAdminConditionFilter','fashionAdminStatusFilter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderFashionAdminWorkspace);
  });
  document.getElementById('fashionAdminSearch')?.addEventListener('input', renderFashionAdminWorkspace);
  document.getElementById('clearFashionAdminFilters')?.addEventListener('click', () => {
    ['fashionAdminSearch'].forEach((id) => { const input = document.getElementById(id); if (input) input.value = ''; });
    ['fashionAdminTypeFilter','fashionAdminBrandFilter','fashionAdminSizeFilter','fashionAdminConditionFilter','fashionAdminStatusFilter'].forEach((id) => {
      const select = document.getElementById(id); if (select) select.value = 'all';
    });
    renderFashionAdminWorkspace();
  });
  ['adminProductSearch','adminCategoryFilter','adminProductStatusFilter'].forEach((id) => {
    const element = document.getElementById(id);
    element?.addEventListener(id === 'adminProductSearch' ? 'input' : 'change', renderAdminTable);
  });
  document.getElementById('clearProductFilters')?.addEventListener('click', () => {
    const search = document.getElementById('adminProductSearch'), category = document.getElementById('adminCategoryFilter'), status = document.getElementById('adminProductStatusFilter');
    if (search) search.value = '';
    if (category) category.value = '';
    if (status) status.value = 'all';
    renderAdminTable();
  });

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;

    const action = trigger.getAttribute('data-action');
    const productId = trigger.getAttribute('data-id');
    const tabKey = trigger.getAttribute('data-tab');

    switch (action) {
      case 'create-product':
        openCreateModal();
        break;
      case 'create-fashion-product': {
        openCreateModal();
        const category = document.getElementById('pCategory');
        if (category) {
          category.value = 'moda';
          category.dispatchEvent(new Event('change', { bubbles: true }));
        }
        break;
      }
      case 'refresh-admin':
        refreshAdminData();
        break;
      case 'edit-product':
        openEditModal(productId);
        break;
      case 'delete-product':
        deleteProduct(productId);
        break;
      case 'export-json':
        exportJSON();
        break;
      case 'export-orders':
        exportOrders();
        break;
      case 'import-json':
        document.getElementById('importFile')?.click();
        break;
      case 'open-account':
        openAccountModal();
        break;
      case 'copy-referral':
        copyReferralLink();
        break;
      case 'logout':
        handleLogout();
        break;
      case 'switch-tab':
        switchAdminTab(tabKey);
        break;      case 'close-form-modal':
        closeModal(document.getElementById('formModal'));
        break;
      case 'close-account-modal':
        closeModal(document.getElementById('accountModal'));
        break;
      case 'delete-order':
        deleteOrder(productId);
        break;
      case 'clear-audit':
        clearAuditLogs();
        break;
      default:
        break;
    }
  });

  document.addEventListener('change', (event) => {
    const salesStatusSelect = event.target.closest('[data-sales-status]');
    if (salesStatusSelect) { changeProductSalesStatus(salesStatusSelect.getAttribute('data-sales-status'),salesStatusSelect.value,salesStatusSelect); return; }
    const select = event.target.closest('[data-order-status]');
    if (select) changeOrderStatus(select.getAttribute('data-order-status'), select.value);
  });

  [document.getElementById('formModal'), document.getElementById('accountModal')].forEach((modal) => {
    if (!modal) return;
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeModal(modal);
    });
  });

  document.addEventListener('keydown', (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      const tabList = tab.closest('[role="tablist"]');
      if (!tabList) return;

      const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'))
        .filter((item) => !item.hidden);
      const currentIndex = tabs.indexOf(tab);
      if (currentIndex < 0 || tabs.length === 0) return;
      const nextIndex = event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      const nextTab = tabs[nextIndex];

      event.preventDefault();
      switchAdminTab(nextTab.getAttribute('data-tab'));
      nextTab.focus();
      return;
    }

    if (event.key === 'Escape') {
      closeTopModal();
      return;
    }

    if (event.key === 'Tab') {
      const activeModal = document.querySelector('.modal-overlay.active');
      if (activeModal) trapTab(event, activeModal.querySelector('.modal-content'));
    }
  });
}

async function handleCreateCategory() {
  if (!requireAdmin('crear categorías')) return;

  const input = document.getElementById('newCategoryInput');
  const label = input ? input.value.trim() : '';
  if (!label || label.length > 50) {
    showToast('Escribe un nombre de categoría de 1 a 50 caracteres');
    return;
  }

  const key = createCategoryKey(label);
  if (STORE_CONFIG.categories.some((category) =>
    category.key === key || category.label.toLocaleLowerCase() === label.toLocaleLowerCase())) {
    showToast('Ya existe una categoría con ese nombre');
    return;
  }

  try {
    const category = await createCategoryInApi({ key, label, emoji: '📦' });
    STORE_CONFIG.categories = await fetchCategoriesFromApi({ includeInactive: true });
    renderCategoryOptions();
    renderCategoryFilterOptions();
    renderAdminOverview();

    const select = document.getElementById('pCategory');
    if (select) select.value = category.key;
    const row = document.getElementById('newCategoryRow');
    if (row) row.hidden = true;
    if (input) input.value = '';
    showToast(`Categoría guardada: ${category.label}`);
  } catch (error) {
    console.error('[category-create]', error);
    const message = error.status === 409
      ? 'Ya existe una categoría con esa clave'
      : (error.message || 'No se pudo guardar la categoría en Supabase');
    showToast(message);
  }
}

async function handleCreateFashionType() {
  if (!requireAdmin('crear tipos de artículo de Moda')) return;
  const input = document.getElementById('newFashionTypeInput');
  const label = input?.value.trim() || '';
  const normalized = normalizeFashionType(label);
  if (!normalized || label.length > 40) {
    showToast('Escribe un tipo válido de 2 a 40 caracteres.');
    input?.focus();
    return;
  }
  const existingTypes = Array.from(document.getElementById('pFashionType')?.options || [])
    .map((option) => normalizeFashionType(option.value)).filter(Boolean);
  if (existingTypes.includes(normalized)) {
    renderFashionTypeOptions(normalized);
    showToast('Ese tipo de artículo ya existe.');
    return;
  }
  const slug = createCategoryKey(label).slice(0, 22);
  const key = `tipo-moda-${slug}`;
  try {
    const saved = await createCategoryInApi({ key, label: formatFashionTypeLabel(normalized), emoji: '👕', active: false });
    STORE_CONFIG.categories = await fetchCategoriesFromApi({ includeInactive: true });
    renderFashionTypeOptions(normalized);
    const row = document.getElementById('newFashionTypeRow');
    if (row) row.hidden = true;
    if (input) input.value = '';
    showToast(`Tipo de artículo guardado: ${saved.label}`);
  } catch (error) {
    console.error('[fashion-type-create]', error);
    showToast(error.status === 409 ? 'Ese tipo ya existe.' : (error.message || 'No se pudo guardar el tipo de artículo.'));
  }
}
