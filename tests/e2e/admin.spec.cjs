const { test, expect } = require('@playwright/test');

const SUPABASE_ORIGIN = 'https://zpttucawhdmhgqeuzaup.supabase.co';
const ADMIN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';

const product = {
  id: PRODUCT_ID,
  name: 'Producto de prueba del panel',
  category: 'moda',
  price_cents: 2800,
  stock: 4,
  supplier_available: false,
  badge: null,
  description: 'Fixture sintético para comprobar la gestión administrativa.',
  images: ['/img/placeholder-400.webp'],
  variants: [],
  active: true,
  created_at: '2026-12-01T10:00:00Z',
  fashion_type: 'ropa',
  brand: 'Marca de prueba',
  condition: 'Nuevo con etiquetas',
  inventory_policy: null,
  initial_stock_total: null,
  retired_at: null,
  retirement_reason: null,
  product_variants: [],
  product_costs: [{
    cost_cents: 1200,
    commission_percent: 5,
    commission_type: 'percent',
    commission_fixed_cents: 0,
    supplier: 'Proveedor de prueba'
  }],
  product_locations: []
};

async function installAdminMocks(page, role = 'admin', accessOverride = null, withOrder = false) {
  const blockedWrites = [];
  let allowPickup = false;
  let productSalesStatus = 'disponible';
  let financialPermission = false;
  let e2eOrderStatus = 'pendiente';
  const access = accessOverride || (role === 'admin'
    ? { is_owner: true, can_view_financials: true, can_view_statistics: true }
    : { is_owner: false, can_view_financials: false, can_view_statistics: false });

  await page.addInitScript((userId) => {
    sessionStorage.setItem('rx_sb_session', JSON.stringify({
      access_token: 'synthetic-admin-access-token',
      refresh_token: 'synthetic-admin-refresh-token',
      expires_at: Date.now() + 60 * 60 * 1000,
      user: { id: userId, email: 'admin@example.test' }
    }));
  }, ADMIN_ID);

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.origin === SUPABASE_ORIGIN) {
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/get_my_commerce_access') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(access) });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/get_admin_financial_permissions') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(role === 'admin' && access.is_owner ? [{ user_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Administrador auxiliar', can_view_financials: financialPermission }] : []) });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/set_admin_financial_permission') {
        if (role !== 'admin' || !access.is_owner) { blockedWrites.push({ method: request.method(), path: url.pathname }); await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'permission denied' }) }); return; }
        financialPermission = request.postDataJSON().p_can_view_financials === true;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(financialPermission) });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/get_order_item_costs') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }
      if (request.method() === 'POST' && url.pathname === '/rest/v1/rpc/get_order_item_commissions') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }
      if (request.method() === 'GET' && url.pathname === '/auth/v1/user') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: ADMIN_ID, email: 'admin@example.test' })
        });
        return;
      }

      if (request.method() === 'POST' && url.pathname === '/auth/v1/logout') {
        await route.fulfill({ status: 204, body: '' });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/profiles') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{
            id: ADMIN_ID,
            name: 'Administrador sintético',
            role,
            referral_code: 'DEMO-ADMIN'
          }])
        });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/store_settings') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: 1, allow_pickup: allowPickup, updated_at: '2026-12-14T00:00:00Z' }])
        });
        return;
      }

      if (request.method() === 'PATCH' && url.pathname === '/rest/v1/store_settings') {
        if (role !== 'admin') {
          await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'permission denied' }) });
          return;
        }
        allowPickup = request.postDataJSON().allow_pickup === true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{ id: 1, allow_pickup: allowPickup, updated_at: new Date().toISOString() }])
        });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/categories') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            { key: 'tecnologia', label: 'Tecnología', emoji: '⚡', active: true },
            { key: 'moda', label: 'Moda', emoji: '👕', active: true }
          ])
        });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/products') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{...product,product_costs:access.can_view_financials ? product.product_costs : [],sales_status:productSalesStatus}])
        });
        return;
      }

      if(request.method()==='PATCH'&&url.pathname==='/rest/v1/products'){
        const body=request.postDataJSON();
        if(!['admin','staff'].includes(role)||Object.keys(body).length!==1||!['disponible','reservado','vendido'].includes(body.sales_status)){blockedWrites.push({method:request.method(),path:url.pathname});await route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({message:'permission denied'})});return;}
        productSalesStatus=body.sales_status;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{id:PRODUCT_ID,sales_status:productSalesStatus}])});return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/orders') {
        const rows = withOrder ? [{
          id: 'abababab-abab-4bab-8bab-abababababab',
          created_at: '2026-12-29T12:00:00.000Z',
          status: e2eOrderStatus,
          client_name: 'Cliente de prueba',
          client_phone: '53512345678',
          client_address: 'La Habana, Cuba',
          client_notes: 'Entrega coordinada',
          total_cents: 12000,
          order_code: 'RX-E2E-001',
          delivery_method: 'domicilio',
          payment_method: 'efectivo',
          seller_id: ADMIN_ID,
          seller_code: 'ADMINTEST',
          currency: 'USD',
          seller: { name: 'Administrador de prueba', referral_code: 'ADMINTEST' },
          order_items: [{
            id: 9001, order_id: 'abababab-abab-4bab-8bab-abababababab',
            product_id: PRODUCT_ID, name: 'Producto de prueba del panel',
            variant: null, unit_price_cents: 12000, quantity: 1,
            list_unit_price_cents: 12000, discount_percent: 0, discount_cents: 0, currency: 'USD'
          }]
        }] : [];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
        return;
      }

      if (request.method() === 'PATCH' && url.pathname === '/rest/v1/orders') {
        const body = request.postDataJSON();
        if (url.searchParams.get('id') !== 'eq.abababab-abab-4bab-8bab-abababababab'
          || Object.keys(body).length !== 1 || !['pendiente', 'contactado', 'entregado', 'cancelado'].includes(body.status)) {
          blockedWrites.push({ method: request.method(), path: url.pathname });
          await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'permission denied' }) });
          return;
        }
        e2eOrderStatus = body.status;
        await route.fulfill({ status: 204, body: '' });
        return;
      }

      if (request.method() === 'POST' && url.pathname === '/rest/v1/audit_logs') {
        await route.fulfill({ status: 201, contentType: 'application/json', body: '[]' });
        return;
      }

      if (request.method() === 'GET' && url.pathname === '/rest/v1/audit_logs') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (!['GET', 'HEAD'].includes(request.method())) {
        blockedWrites.push({ method: request.method(), path: url.pathname });
      }

      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Blocked by safe admin browser fixture' })
      });
      return;
    }

    if (url.origin === 'http://127.0.0.1:8080' || url.origin === 'http://localhost:8080') {
      await route.continue();
      return;
    }

    await route.abort();
  });

  return blockedWrites;
}

test('admin carga el catálogo y abre/cierra el formulario Nuevo Producto sin escribir datos', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/admin.html');

  await expect(page.locator('#adminLayout')).toBeVisible();
  await expect(page.locator('#adminKpiProducts')).toHaveText('1');
  await expect(page.locator('#adminKpiCategories')).toHaveText('2');
  await expect(page.locator('#adminKpiOrders')).toHaveText('0');
  await expect(page.locator('#adminDataStatus')).toContainText('Datos recibidos desde Supabase');
  await expect(page.locator('#adminTableBody')).toContainText('Producto de prueba del panel');

  const createButton = page.locator('[data-action="create-product"]');
  await expect(createButton).toBeVisible();
  await createButton.click();

  const dialog = page.locator('#formModal');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-hidden', 'false');
  await expect(dialog).toContainText('Añadir Nuevo Producto');
  await expect(page.locator('#pName')).toBeVisible();
  await expect(page.locator('#pCategory')).toBeVisible();
  await expect(page.locator('#pPrice')).toBeVisible();
  await expect(page.locator('#pStock')).toBeVisible();
  await page.locator('#pCategory').selectOption('moda');
  await expect(page.locator('#pFashionType')).toBeVisible();
  await expect(page.locator('#pFashionType').locator('option[value="ropa"]')).toHaveCount(1);
  await page.locator('#pFashionType').selectOption('ropa');
  await page.locator('#aiProductDetails summary').click();
  await expect(page.locator('#aiProductAssistant')).toBeVisible();
  await expect(page.locator('#aiAnalyzeProductBtn')).toBeDisabled();

  await page.locator('[data-action="close-form-modal"]').click();
  await expect(dialog).toHaveAttribute('aria-hidden', 'true');

  expect(blockedWrites).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('el espacio de Moda filtra y abre el editor específico sin escribir en Supabase', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/admin.html');
  await expect(page.locator('#tabBtnFashion')).toBeVisible();
  await page.locator('#tabBtnFashion').click();

  await expect(page.locator('#fashionAdminKpiTotal')).toHaveText('1');
  await expect(page.locator('#fashionAdminKpiActive')).toHaveText('1');
  await expect(page.locator('#fashionAdminTableBody')).toContainText('Producto de prueba del panel');
  await expect(page.locator('#fashionAdminTableBody')).toContainText('Marca de prueba');
  await expect(page.locator('#fashionAdminTableBody')).toContainText('Nuevo con etiquetas');

  const typeFilter = page.locator('#fashionAdminTypeFilter');
  await expect(typeFilter.locator('option[value="ropa"]')).toHaveCount(1);
  await typeFilter.selectOption('ropa');
  await expect(page.locator('#fashionAdminTableBody')).toContainText('Producto de prueba del panel');

  await expect(typeFilter.locator('option[value="unclassified"]')).toHaveCount(1);
  await typeFilter.selectOption('unclassified');
  await expect(page.locator('#fashionAdminTableBody')).toContainText('No hay artículos que coincidan');
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth
  }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  await page.locator('#clearFashionAdminFilters').click();
  await page.locator('[data-action="create-fashion-product"]').click();
  await expect(page.locator('#formModal')).toBeVisible();
  await expect(page.locator('#pCategory')).toHaveValue('moda');
  await expect(page.locator('#fashionEditorSection')).toBeVisible();
  await page.locator('[data-action="close-form-modal"]').click();

  expect(blockedWrites).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('admin puede activar y desactivar la recogida desde Configuración de tienda', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/admin.html');
  await page.locator('#tabBtnSettings').click();
  await expect(page.locator('#storeSettingsStatus')).toContainText('únicamente con mensajería');
  await expect(page.locator('#storeAllowPickup')).not.toBeChecked();

  await page.locator('#storeAllowPickup').check();
  await page.locator('#saveStoreSettingsBtn').click();
  await expect(page.locator('#storeSettingsStatus')).toContainText('recogida ya está disponible');

  await page.locator('#storeAllowPickup').uncheck();
  await page.locator('#saveStoreSettingsBtn').click();
  await expect(page.locator('#storeSettingsStatus')).toContainText('solo podrán elegir mensajería');

  expect(blockedWrites).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('el espacio de Moda no aparece a perfiles que no son administradores', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'staff');
  await page.goto('/admin.html');
  await expect(page.locator('#adminLayout')).toBeVisible();
  await expect(page.locator('#tabBtnFashion')).toBeHidden();
  await expect(page.locator('#tabBtnSettings')).toBeHidden();
  expect(blockedWrites).toEqual([]);
});

test('el panel administrativo no se muestra a perfiles pendientes', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'pending');

  await page.goto('/admin.html');

  await expect(page.locator('#loginScreen')).toBeVisible();
  await expect(page.locator('#adminLayout')).toBeHidden();
  await expect(page.locator('[data-action="create-product"]')).toBeHidden();
  expect(blockedWrites).toEqual([]);
});

test('el panel y el formulario no provocan desbordamiento horizontal en móvil', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page);

  await page.goto('/admin.html');
  await expect(page.locator('#adminKpiProducts')).toHaveText('1');
  await page.locator('[data-action="create-product"]').click();

  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    dialog: document.getElementById('formModal').getBoundingClientRect().width,
    dialogRight: document.getElementById('formModal').getBoundingClientRect().right
  }));

  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  expect(dimensions.dialogRight).toBeLessThanOrEqual(dimensions.viewport + 1);
  expect(blockedWrites).toEqual([]);
});


test('el formulario explica todos los campos obligatorios que faltan antes de guardar', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/admin.html');
  await page.locator('[data-action="create-product"]').click();
  await page.locator('#productForm button[type="submit"]').click();

  const status = page.locator('#productSaveStatus');
  await expect(status).toBeVisible();
  await expect(status).toContainText('Faltan datos o hay valores inválidos');
  await expect(status).toContainText('Nombre del producto');
  await expect(status).toContainText('Precio en USD');
  await expect(page.locator('#pName')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#pPrice')).toHaveAttribute('aria-invalid', 'true');
  expect(blockedWrites).toEqual([]);
  expect(pageErrors).toEqual([]);
});


test('el administrador ve los pedidos y puede actualizar su estado desde el panel', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'admin', null, true);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/admin.html');
  await page.locator('#tabBtnOrders').click();
  const orderCard = page.locator('#ordersListContainer .order-card');
  await expect(orderCard).toContainText('RX-E2E-001');
  await expect(orderCard).toContainText('Cliente de prueba');
  const status = page.locator('[data-order-status="abababab-abab-4bab-8bab-abababababab"]');
  await expect(status).toHaveValue('pendiente');
  await status.selectOption('contactado');
  await expect(status).toHaveValue('contactado');
  expect(blockedWrites).toEqual([]);
  expect(errors).toEqual([]);
});

test('el vendedor conserva acceso a sus pedidos si el RPC de comisiones aún no existe', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'staff', null, true);
  await page.route(SUPABASE_ORIGIN + '/rest/v1/rpc/get_order_item_commissions', async (route) => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({
      code: 'PGRST202',
      message: 'Could not find the function public.get_order_item_commissions(p_order_ids) in the schema cache'
    }) });
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/admin.html');
  await page.locator('#tabBtnOrders').click();
  await expect(page.locator('#ordersListContainer .order-card')).toContainText('RX-E2E-001');
  expect(blockedWrites).toEqual([]);
  expect(errors).toEqual([]);
});

test('el panel no calcula ganancias cuando falta el costo histórico de un artículo', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'admin', null, true);
  await page.goto('/admin.html');
  await page.locator('#tabBtnOrders').click();
  const summary = page.locator('#ordersListContainer .order-card .order-financial-summary');
  await expect(summary).toContainText('Costos incompletos');
  await expect(summary).toContainText('Pendiente de costos históricos');
  expect(blockedWrites).toEqual([]);
});

test('el administrador ve costos, comisiones y ganancia cuando el costo está registrado', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'admin', null, true);
  await page.route(SUPABASE_ORIGIN + '/rest/v1/rpc/get_order_item_commissions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{
      order_id: 'abababab-abab-4bab-8bab-abababababab', order_item_id: 9001,
      commission_cents: 600, commission_type: 'percent', commission_percent: 5, commission_fixed_cents: 0
    }]) });
  });
  await page.route(SUPABASE_ORIGIN + '/rest/v1/rpc/get_order_item_costs', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{
      order_id: 'abababab-abab-4bab-8bab-abababababab', order_item_id: 9001, cost_cents: 5000, cost_recorded: true
    }]) });
  });
  await page.goto('/admin.html');
  await page.locator('#tabBtnOrders').click();
  const summary = page.locator('#ordersListContainer .order-card .order-financial-summary');
  await expect(summary).toContainText('$50');
  await expect(summary).toContainText('$6');
  await expect(summary).toContainText('$64');
  expect(blockedWrites).toEqual([]);
});

test('administrador cambia el estado comercial del catálogo compartido',async({page})=>{
 const blockedWrites=await installAdminMocks(page,'admin');const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/admin.html');
 await page.locator(`[data-sales-status="${PRODUCT_ID}"]`).selectOption('reservado');await expect(page.locator(`[data-sales-status="${PRODUCT_ID}"]`)).toHaveValue('reservado');
 await page.locator(`[data-sales-status="${PRODUCT_ID}"]`).selectOption('vendido');await expect(page.locator(`[data-sales-status="${PRODUCT_ID}"]`)).toHaveValue('vendido');expect(blockedWrites).toEqual([]);expect(errors).toEqual([]);
});
test('vendedor autorizado cambia el estado comercial del catálogo compartido',async({page})=>{
 const blockedWrites=await installAdminMocks(page,'staff');const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/admin.html');
 await page.locator(`[data-sales-status="${PRODUCT_ID}"]`).selectOption('reservado');await expect(page.locator(`[data-sales-status="${PRODUCT_ID}"]`)).toHaveValue('reservado');
 await page.locator(`[data-sales-status="${PRODUCT_ID}"]`).selectOption('disponible');await expect(page.locator(`[data-sales-status="${PRODUCT_ID}"]`)).toHaveValue('disponible');expect(blockedWrites).toEqual([]);expect(errors).toEqual([]);
});


test('solo el administrador general puede habilitar acceso financiero a otro administrador', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'admin');
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/admin.html');
  await page.locator('#tabBtnSettings').click();
  await expect(page.locator('#adminFinancialAccessPanel')).toBeVisible();
  const permission = page.locator('[data-financial-user="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"]');
  await expect(permission).not.toBeChecked();
  await permission.check();
  await expect(permission).toBeChecked();
  expect(blockedWrites).toEqual([]);
  expect(errors).toEqual([]);
});

test('administrador adicional sin permiso financiero no ve costos, ganancias ni estadísticas', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'admin', {
    is_owner: false, can_view_financials: false, can_view_statistics: false
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/admin.html');
  await expect(page.locator('.admin-overview')).toBeHidden();
  await expect(page.locator('#tabBtnReports')).toBeHidden();
  await page.locator('[data-action="create-product"]').click();
  await page.locator('#productAdvancedOptions summary').click();
  const costSection = page.locator('#pCost').locator('xpath=ancestor::div[contains(@class,"form-section")]');
  await expect(costSection).toBeHidden();
  expect(blockedWrites).toEqual([]);
  expect(errors).toEqual([]);
});


test('administrador adicional autorizado puede consultar costos pero no modificarlos ni ver estadísticas', async ({ page }) => {
  const blockedWrites = await installAdminMocks(page, 'admin', {
    is_owner: false, can_view_financials: true, can_view_statistics: false
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/admin.html');
  await page.locator('[data-action="create-product"]').click();
  await page.locator('#productAdvancedOptions summary').click();
  const costSection = page.locator('#pCost').locator('xpath=ancestor::div[contains(@class,"form-section")]');
  await expect(costSection).toBeVisible();
  await expect(page.locator('#pCost')).toBeDisabled();
  await expect(page.locator('.admin-overview')).toBeHidden();
  await expect(page.locator('#tabBtnReports')).toBeHidden();
  expect(blockedWrites).toEqual([]);
  expect(errors).toEqual([]);
});
