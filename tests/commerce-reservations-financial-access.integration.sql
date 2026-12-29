-- PostgreSQL 17 aislado: reserva temporal, pedido pendiente, entrega/cancelación,
-- privacidad financiera, compatibilidad de checkout y catálogo de vendidos.
do $test$
declare
  v_owner uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_admin uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_seller uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  v_customer uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  v_product uuid := '81000000-0000-4000-8000-000000000001';
  v_cancel_product uuid := '81000000-0000-4000-8000-000000000002';
  v_supplier_product uuid := '81000000-0000-4000-8000-000000000003';
  v_pending_product uuid := '81000000-0000-4000-8000-000000000004';
  v_variant_product uuid := '81000000-0000-4000-8000-000000000005';
  v_variant_id uuid := '82000000-0000-4000-8000-000000000001';
  v_token uuid := '91000000-0000-4000-8000-000000000001';
  v_other_token uuid := '91000000-0000-4000-8000-000000000002';
  v_expiring_token uuid := '91000000-0000-4000-8000-000000000003';
  v_cancel_token uuid := '91000000-0000-4000-8000-000000000004';
  v_supplier_token uuid := '91000000-0000-4000-8000-000000000005';
  v_pending_token uuid := '91000000-0000-4000-8000-000000000006';
  v_variant_token uuid := '91000000-0000-4000-8000-000000000007';
  v_result jsonb;
  v_expiry timestamptz;
  v_order_id uuid;
  v_cancel_order_id uuid;
  v_supplier_order_id uuid;
  v_pending_order_id uuid;
  v_variant_order_id uuid;
  v_variant_stock integer;
  v_stock integer;
  v_status text;
  v_cost_count integer;
  v_commission_count integer;
  v_commission_total integer;
  v_cost_recorded boolean;
begin
  if not exists(select 1 from public.profiles where id=v_owner and is_owner=true) then raise exception 'No se asignó el administrador general sintético'; end if;
  if (select count(*) from public.store_promotions where id in (1,2)) <> 2 then raise exception 'Falta la promoción general o la de Moda'; end if;

  insert into public.products(id,name,category,price_cents,stock,supplier_available,active,inventory_policy,initial_stock_total,currency,sales_status,fashion_type,condition) values
    (v_product,'Reserved test lot','moda',2500,1,false,true,'unique_lot',1,'USD','disponible','ropa','Nuevo'),
    (v_cancel_product,'Cancellation test item','tecnologia',4000,2,false,true,null,null,'USD','disponible',null,null),
    (v_supplier_product,'Supplier test item','hogar',5000,0,true,true,null,null,'USD','disponible',null,null),
    (v_pending_product,'Pending delivery test item','moda',3200,1,false,true,'unique_lot',1,'USD','disponible','ropa','Nuevo'),
    (v_variant_product,'Variant cancellation test','moda',4500,4,false,false,null,null,'USD','disponible','ropa','Nuevo');
  insert into public.product_variants(id,product_id,sku,label,size,size_system,color,initial_stock,stock,active) values
    (v_variant_id,v_variant_product,'TEST-M','M','M','EU','Negro',2,2,true),
    ('82000000-0000-4000-8000-000000000002',v_variant_product,'TEST-L','L','L','EU','Negro',2,2,true);
  update public.products set inventory_policy='replenishable',initial_stock_total=4,active=true where id=v_variant_product;
  insert into public.product_costs(product_id,cost_cents,currency,commission_type,commission_percent,commission_fixed_cents)
    values
      (v_product,700,'USD','percent',10,0),
      (v_pending_product,900,'USD','percent',10,0);

  v_result := public.reserve_cart(v_token,jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1)));
  v_expiry := (v_result ->> 'expires_at')::timestamptz;
  if v_expiry <= now() or v_expiry > now() + interval '20 minutes' then raise exception 'La reserva no respeta el TTL fijo de 20 minutos'; end if;
  v_result := public.reserve_cart(v_token,jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1)));
  if (v_result ->> 'expires_at')::timestamptz <> v_expiry then raise exception 'Actualizar el carrito no debe extender el TTL de 20 minutos'; end if;
  if (select stock from public.products where id=v_product) <> 1 then raise exception 'Reservar desde el carrito no debe descontar stock real'; end if;

  begin
    perform public.reserve_cart(v_other_token,jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1)));
    raise exception 'TEST_FAIL se permitió una segunda reserva sin stock libre';
  exception when others then
    if sqlerrm like 'TEST_FAIL%' then raise; end if;
    if position('reservad' in lower(sqlerrm))=0 and position('unidades libres' in lower(sqlerrm))=0 then raise exception 'Error inesperado al bloquear reserva concurrente: %',sqlerrm; end if;
  end;

  perform set_config('request.jwt.claim.sub',v_customer::text,true);
  v_result := public.create_order_reserved('Cliente de prueba','53512345678','La Habana, Cuba',null,'domicilio',null,
    jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1)),v_token,null);
  v_order_id := (v_result ->> 'order_id')::uuid;
  if (select customer_id from public.orders where id=v_order_id) is distinct from v_customer then
    raise exception 'El pedido autenticado debe quedar asociado a su cliente para el historial privado';
  end if;
  perform set_config('request.jwt.claim.sub','',true);
  select stock,sales_status into v_stock,v_status from public.products where id=v_product;
  if v_stock <> 0 or v_status <> 'reservado' then raise exception 'El producto debe permanecer reservado mientras se coordina la entrega'; end if;
  if exists(select 1 from private.cart_reservations where id=v_token) then raise exception 'La reserva temporal no se consumió al crear el pedido'; end if;
  update public.orders set status='contactado' where id=v_order_id;
  if (select sales_status from public.products where id=v_product) <> 'reservado' then raise exception 'El producto no debe marcarse vendido antes de la entrega'; end if;
  update public.orders set status='entregado' where id=v_order_id;
  if (select sales_status from public.products where id=v_product) <> 'vendido' then raise exception 'La entrega debe cerrar el producto como vendido'; end if;

  begin
    delete from public.orders where id=v_order_id;
    raise exception 'TEST_FAIL se permitió borrar una venta entregada';
  exception when others then
    if sqlerrm like 'TEST_FAIL%' then raise; end if;
    if position('contabilidad' in lower(sqlerrm))=0 then raise exception 'Error inesperado al proteger historial entregado: %',sqlerrm; end if;
  end;

  perform public.reserve_cart(v_expiring_token,jsonb_build_array(jsonb_build_object('product_id',v_cancel_product,'quantity',1)));
  begin
    perform public.create_order('Cliente legado','53512345678','La Habana, Cuba',null,'domicilio',null,
      jsonb_build_array(jsonb_build_object('product_id',v_cancel_product,'quantity',2)));
    raise exception 'TEST_FAIL el adaptador legado ignoró una reserva activa';
  exception when others then
    if sqlerrm like 'TEST_FAIL%' then raise; end if;
    if position('unidades libres' in lower(sqlerrm))=0 then raise exception 'El adaptador legado no respetó la reserva: %',sqlerrm; end if;
  end;
  update private.cart_reservations set expires_at=now()-interval '1 second' where id=v_expiring_token;
  begin
    perform public.create_order_reserved('Cliente de prueba','53512345678','La Habana, Cuba',null,'domicilio',null,
      jsonb_build_array(jsonb_build_object('product_id',v_cancel_product,'quantity',1)),v_expiring_token,null);
    raise exception 'TEST_FAIL se aceptó un pedido con reserva vencida';
  exception when others then
    if sqlerrm like 'TEST_FAIL%' then raise; end if;
    if position('venció' in lower(sqlerrm))=0 then raise exception 'Error inesperado para reserva vencida: %',sqlerrm; end if;
  end;
  if (select stock from public.products where id=v_cancel_product) <> 2 then raise exception 'Una reserva vencida no debe modificar el stock'; end if;

  perform public.reserve_cart(v_cancel_token,jsonb_build_array(jsonb_build_object('product_id',v_cancel_product,'quantity',2)));
  v_result := public.create_order_reserved('Cliente de prueba','53512345678','La Habana, Cuba',null,'domicilio',null,
    jsonb_build_array(jsonb_build_object('product_id',v_cancel_product,'quantity',2)),v_cancel_token,null);
  v_cancel_order_id := (v_result ->> 'order_id')::uuid;
  if (select sales_status from public.products where id=v_cancel_product) <> 'reservado' then raise exception 'Un pedido que consume el stock debe dejar el producto reservado'; end if;
  update public.orders set status='cancelado' where id=v_cancel_order_id;
  select stock,sales_status into v_stock,v_status from public.products where id=v_cancel_product;
  if v_stock <> 2 or v_status <> 'disponible' then raise exception 'Cancelar un pedido debe restaurar stock y disponibilidad'; end if;
  if (select inventory_restored_at from public.orders where id=v_cancel_order_id) is null then raise exception 'La restauración debe quedar auditada y ser única'; end if;

  perform public.reserve_cart(v_supplier_token,jsonb_build_array(jsonb_build_object('product_id',v_supplier_product,'quantity',1)));
  v_result := public.create_order_reserved('Cliente de prueba','53512345678','La Habana, Cuba',null,'domicilio',null,
    jsonb_build_array(jsonb_build_object('product_id',v_supplier_product,'quantity',1)),v_supplier_token,null);
  v_supplier_order_id := (v_result ->> 'order_id')::uuid;
  if (select cost_recorded from public.order_items where order_id=v_supplier_order_id) then raise exception 'Un pedido sin costo configurado debe marcar costo histórico como no registrado'; end if;
  if (select inventory_deducted from public.order_items where order_id=v_supplier_order_id) then raise exception 'Un pedido de proveedor sin stock físico no debe descontar inventario'; end if;
  update public.orders set status='cancelado' where id=v_supplier_order_id;
  if (select stock from public.products where id=v_supplier_product) <> 0 then raise exception 'Cancelar un pedido de proveedor no debe crear stock físico'; end if;

  perform public.reserve_cart(v_variant_token,jsonb_build_array(jsonb_build_object('product_id',v_variant_product,'variant_id',v_variant_id,'quantity',1)));
  v_result := public.create_order_reserved('Cliente variante','53512345678','La Habana, Cuba',null,'domicilio',null,
    jsonb_build_array(jsonb_build_object('product_id',v_variant_product,'variant_id',v_variant_id,'quantity',1)),v_variant_token,null);
  v_variant_order_id := (v_result ->> 'order_id')::uuid;
  if (select variant_id from public.order_items where order_id=v_variant_order_id) <> v_variant_id then raise exception 'El pedido debe conservar la variante exacta'; end if;
  update public.orders set status='cancelado' where id=v_variant_order_id;
  select stock into v_stock from public.products where id=v_variant_product;
  select stock into v_variant_stock from public.product_variants where id=v_variant_id;
  if v_stock <> 4 or v_variant_stock <> 2 then raise exception 'Cancelar un pedido de talla debe restaurar la variante y el stock agregado'; end if;

  perform public.reserve_cart(v_pending_token,jsonb_build_array(jsonb_build_object('product_id',v_pending_product,'quantity',1)));
  v_result := public.create_order_reserved('Cliente pendiente','53512345678','La Habana, Cuba',null,'domicilio','SELLERTEST',
    jsonb_build_array(jsonb_build_object('product_id',v_pending_product,'quantity',1)),v_pending_token,null);
  v_pending_order_id := (v_result ->> 'order_id')::uuid;
  if v_result ? 'commission_cents' then raise exception 'El checkout público no debe revelar comisiones al cliente'; end if;
  if (select seller_id from public.orders where id=v_pending_order_id) is distinct from v_seller then
    raise exception 'El pedido debe quedar vinculado al vendedor por su código de referencia';
  end if;
  if (select sales_status from public.products where id=v_pending_product) <> 'reservado' then raise exception 'Un pedido pendiente debe mantener el producto reservado'; end if;

  if not has_function_privilege('anon','public.create_order(text,text,text,text,text,text,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.create_order(text,text,text,text,text,text,jsonb)','EXECUTE') then
    raise exception 'El adaptador de checkout anterior debe conservar compatibilidad';
  end if;
  if has_column_privilege('authenticated','public.order_items','cost_cents','SELECT') then raise exception 'Los vendedores no deben tener SELECT directo de cost_cents'; end if;
  if has_column_privilege('authenticated','public.order_items','commission_cents','SELECT') then raise exception 'Los clientes no deben tener SELECT directo de comisiones'; end if;
  if has_column_privilege('authenticated','public.orders','commission_cents','SELECT') then raise exception 'Las comisiones de pedido no deben exponerse por REST'; end if;
  if has_column_privilege('authenticated','public.orders','customer_email','SELECT')
     or has_column_privilege('authenticated','public.orders','customer_id','SELECT')
     or has_column_privilege('authenticated','public.order_items','supplier','SELECT') then
    raise exception 'El historial no debe exponer correo, ID de cliente ni proveedor interno';
  end if;
  if not has_column_privilege('authenticated','public.orders','total_cents','SELECT')
     or not has_column_privilege('authenticated','public.order_items','unit_price_cents','SELECT') then
    raise exception 'Los precios generales deben seguir disponibles en el historial';
  end if;
  if has_table_privilege('authenticated','public.admin_financial_permissions','SELECT') then raise exception 'La tabla de permisos no debe ser consultable directamente'; end if;
  if (select column_default from information_schema.columns
      where table_schema='public' and table_name='order_items' and column_name='inventory_deducted') <> 'false' then
    raise exception 'Los pedidos históricos no deben presumirse como inventario descontado';
  end if;
  if not has_function_privilege('authenticated','private.customer_owns_order(uuid)','EXECUTE') then
    raise exception 'La política de historial del cliente debe usar comprobación segura del propietario';
  end if;
  if not has_function_privilege('authenticated','public.get_order_item_commissions(uuid[])','EXECUTE')
     or has_function_privilege('anon','public.get_order_item_commissions(uuid[])','EXECUTE') then
    raise exception 'La RPC de comisiones debe estar disponible solo para usuarios autenticados';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  select count(*),bool_and(cost_recorded) into v_cost_count,v_cost_recorded
  from public.get_order_item_costs(array[v_order_id]);
  if v_cost_count <> 1 or v_cost_recorded is distinct from true then
    raise exception 'El administrador general debe consultar costos históricos registrados';
  end if;
  select count(*),coalesce(sum(commission_cents),0) into v_commission_count,v_commission_total
  from public.get_order_item_commissions(array[v_order_id]);
  if v_commission_count <> 1 or v_commission_total <= 0 then raise exception 'El administrador general debe consultar comisiones históricas'; end if;
  if not (public.get_my_commerce_access() ->> 'can_view_statistics')::boolean then raise exception 'El administrador general debe conservar estadísticas'; end if;

  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  if private.can_view_financials() then raise exception 'El administrador adicional no debe ver costos ni comisiones por defecto'; end if;
  select count(*) into v_commission_count from public.get_order_item_commissions(array[v_order_id]);
  if v_commission_count <> 0 then raise exception 'El administrador adicional sin permiso no debe consultar comisiones'; end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform public.set_admin_financial_permission(v_admin,true);
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  if not private.can_view_financials() then raise exception 'El permiso financiero habilitado no se aplicó al administrador adicional'; end if;
  select count(*) into v_commission_count from public.get_order_item_commissions(array[v_order_id]);
  if v_commission_count <> 1 then raise exception 'El administrador adicional autorizado debe consultar comisiones'; end if;
  if (public.get_my_commerce_access() ->> 'can_view_statistics')::boolean then raise exception 'El administrador adicional no debe ver estadísticas globales'; end if;

  perform set_config('request.jwt.claim.sub',v_seller::text,true);
  if private.can_view_financials() then raise exception 'El vendedor no debe recibir acceso a costos'; end if;
  select count(*),coalesce(sum(commission_cents),0) into v_commission_count,v_commission_total
  from public.get_order_item_commissions(array[v_pending_order_id]);
  if v_commission_count <> 1 or v_commission_total <= 0 then raise exception 'El vendedor debe consultar sus propias comisiones'; end if;
  select count(*) into v_commission_count from public.get_order_item_commissions(array[v_order_id]);
  if v_commission_count <> 0 then raise exception 'El vendedor no debe consultar comisiones de otros pedidos'; end if;
  begin
    perform * from public.get_order_item_costs(array[v_order_id]);
    raise exception 'TEST_FAIL el vendedor consultó costos históricos';
  exception when others then
    if sqlerrm like 'TEST_FAIL%' then raise; end if;
    if position('permiso' in lower(sqlerrm))=0 then raise; end if;
  end;
end;
$test$;

set role anon;
do $public_catalog$
begin
  if not exists(select 1 from public.products where id='81000000-0000-4000-8000-000000000001' and sales_status='vendido') then
    raise exception 'El catálogo público no muestra el producto vendido';
  end if;
  if not exists(select 1 from public.products where id='81000000-0000-4000-8000-000000000004' and sales_status='reservado') then
    raise exception 'El catálogo público no muestra el producto reservado pendiente de entrega';
  end if;
end;
$public_catalog$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
do $admin_rls$
declare v_rows integer;
begin
  if (select count(*) from public.product_costs where product_id='81000000-0000-4000-8000-000000000001') <> 1 then raise exception 'El administrador autorizado no puede consultar costos'; end if;
  update public.product_costs set cost_cents=999 where product_id='81000000-0000-4000-8000-000000000001';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'El administrador adicional no debe modificar costos'; end if;
end;
$admin_rls$;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
do $seller_rls$
begin
  if (select count(*) from public.product_costs) <> 0 then raise exception 'El vendedor puede consultar costos de productos'; end if;
end;
$seller_rls$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',false);
do $customer_rls$
declare v_customer_order uuid;
begin
  select id into v_customer_order from public.orders where client_name='Cliente de prueba';
  if v_customer_order is null then raise exception 'El cliente no puede consultar su propio pedido'; end if;
  if (select count(*) from public.order_items where order_id=v_customer_order) <> 1 then
    raise exception 'El cliente no puede consultar las líneas de su propio pedido';
  end if;
end;
$customer_rls$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select public.set_admin_financial_permission('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
reset role;
