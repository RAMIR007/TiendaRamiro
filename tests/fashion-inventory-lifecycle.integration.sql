-- Integration tests executed only against a disposable PostgreSQL 17 service in GitHub Actions.
-- No Supabase project, credentials or real commerce records are used.
do $test$
declare
  v_result jsonb;
  v_product record;
  v_order record;
  v_variant uuid;
begin
  -- Public RPC signatures and the private email wrapper remain available.
  if to_regprocedure('public.create_order(text,text,text,text,text,text,jsonb)') is null
     or to_regprocedure('public.create_order(text,text,text,text,text,text,jsonb,text)') is null
     or to_regprocedure('private.create_order(text,text,text,text,text,text,jsonb,text)') is null then
    raise exception 'Public/private checkout wrapper signature was lost';
  end if;

  if not has_table_privilege('anon', 'public.product_variants', 'SELECT')
     or not has_table_privilege('authenticated', 'public.product_variants', 'INSERT')
     or not has_table_privilege('service_role', 'public.product_variants', 'SELECT') then
    raise exception 'Variant table Data API grants are incomplete';
  end if;

  if (select count(*) from pg_policies where schemaname='public' and tablename='product_variants') < 5 then
    raise exception 'Expected public, authenticated and admin variant RLS policies';
  end if;

  -- One-piece unique product without size/color variants retires after its sale.
  insert into public.products (
    id, name, category, price_cents, stock, supplier_available, active,
    fashion_type, condition, inventory_policy, initial_stock_total
  ) values (
    '00000000-0000-4000-8000-000000000001', 'Test unique one-piece', 'moda',
    2500, 1, false, true, 'accesorio', 'Nuevo', 'unique_lot', 1
  );

  insert into public.product_costs (
    product_id, cost_cents, commission_type, commission_percent, commission_fixed_cents, supplier
  ) values (
    '00000000-0000-4000-8000-000000000001', 1000, 'amount', 0, 125, 'Fixture supplier'
  );

  v_result := public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000001',
      'quantity', 1
    ))
  );

  select * into v_product from public.products
  where id='00000000-0000-4000-8000-000000000001';
  if v_product.stock <> 0 or v_product.active or v_product.retired_at is null
     or v_product.retirement_reason is distinct from 'unique_lot_sold_out' then
    raise exception 'Unique no-variant item was not retired at zero stock';
  end if;
  if (v_result ->> 'commission_cents')::integer <> 125 then
    raise exception 'Fixed commission was not preserved';
  end if;

  begin
    delete from public.products
    where id='00000000-0000-4000-8000-000000000001';
    raise exception 'TEST_FAIL: fashion product hard delete was accepted';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  select * into v_order from public.orders
  where id=(v_result ->> 'order_id')::uuid;
  if v_order.total_cents <> 2500 then
    raise exception 'Server order total is incorrect';
  end if;

  -- A unique fashion product with two size/color variants is sold down atomically.
  insert into public.products (
    id, name, category, price_cents, stock, supplier_available, active
  ) values (
    '00000000-0000-4000-8000-000000000002', 'Test unique two-size item', 'moda',
    4000, 0, false, false
  );

  insert into public.product_variants (
    id, product_id, label, size, size_system, color, initial_stock, stock, active
  ) values
    ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'S / Negro', 'S', 'EU', 'Negro', 1, 1, true),
    ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'M / Negro', 'M', 'EU', 'Negro', 1, 1, true);

  update public.products
  set fashion_type='ropa', condition='Nuevo con etiquetas',
      inventory_policy='unique_lot', initial_stock_total=2, active=true
  where id='00000000-0000-4000-8000-000000000002';

  v_result := public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000002',
      'variant_id', '10000000-0000-4000-8000-000000000001',
      'quantity', 1
    ))
  );

  if (select stock from public.products where id='00000000-0000-4000-8000-000000000002') <> 1
     or not (select active from public.products where id='00000000-0000-4000-8000-000000000002') then
    raise exception 'Unique product was retired before every variant sold out';
  end if;
  if (select variant from public.order_items where order_id=(v_result ->> 'order_id')::uuid) is distinct from 'S / Negro' then
    raise exception 'Order line did not preserve the selected variant label';
  end if;

  v_result := public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000002',
      'variant_id', '10000000-0000-4000-8000-000000000002',
      'quantity', 1
    ))
  );

  select * into v_product from public.products
  where id='00000000-0000-4000-8000-000000000002';
  if v_product.stock <> 0 or v_product.active or v_product.retired_at is null then
    raise exception 'Unique variant product was not retired after its last unit sold';
  end if;

  -- Initial quantities, labels and historical variant rows are immutable.
  begin
    update public.product_variants set initial_stock=2
    where id='10000000-0000-4000-8000-000000000001';
    raise exception 'TEST_FAIL: variant initial stock update was accepted';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  begin
    delete from public.product_variants
    where id='10000000-0000-4000-8000-000000000001';
    raise exception 'TEST_FAIL: historical variant deletion was accepted';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  begin
    update public.products set inventory_policy='replenishable'
    where id='00000000-0000-4000-8000-000000000002';
    raise exception 'TEST_FAIL: published inventory policy change was accepted';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  begin
    update public.products set stock=1
    where id='00000000-0000-4000-8000-000000000002';
    raise exception 'TEST_FAIL: unique product restock was accepted';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  begin
    update public.product_variants set stock=1, active=true
    where id='10000000-0000-4000-8000-000000000001';
    raise exception 'TEST_FAIL: unique variant restock was accepted';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  begin
    update public.products set initial_stock_total=3
    where id='00000000-0000-4000-8000-000000000002';
    raise exception 'TEST_FAIL: initial product stock was mutable after publication';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
  end;

  -- Replenishable product remains active at zero and can later be restocked.
  insert into public.products (
    id, name, category, price_cents, stock, supplier_available, active
  ) values (
    '00000000-0000-4000-8000-000000000003', 'Test replenishable item', 'moda',
    1800, 0, false, false
  );

  insert into public.product_variants (
    id, product_id, label, size, initial_stock, stock, active
  ) values
    ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'Talla S', 'S', 2, 2, true),
    ('20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', 'Unitalla', null, 1, 1, true);

  update public.products
  set fashion_type='ropa', condition='Nuevo', inventory_policy='replenishable',
      initial_stock_total=3, active=true
  where id='00000000-0000-4000-8000-000000000003';

  perform public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000003',
      'variant_id', '20000000-0000-4000-8000-000000000001',
      'quantity', 2
    ))
  );

  perform public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000003',
      'variant_id', '20000000-0000-4000-8000-000000000002',
      'quantity', 1
    ))
  );

  select * into v_product from public.products
  where id='00000000-0000-4000-8000-000000000003';
  if v_product.stock <> 0 or not v_product.active or v_product.retired_at is not null then
    raise exception 'Replenishable product was retired when stock reached zero';
  end if;

  update public.product_variants
  set stock=5, active=true
  where id='20000000-0000-4000-8000-000000000001';

  select * into v_product from public.products
  where id='00000000-0000-4000-8000-000000000003';
  if v_product.stock <> 5 or not v_product.active then
    raise exception 'Replenishable product did not become available after restock';
  end if;

  -- Legacy products with text variants continue through the old checkout path.
  insert into public.products (
    id, name, category, price_cents, stock, supplier_available, variants, active
  ) values (
    '00000000-0000-4000-8000-000000000004', 'Legacy product', 'tecnologia',
    1000, 2, false, array['Negro'], true
  );

  perform public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000004',
      'variant', 'Negro',
      'quantity', 1
    ))
  );

  if (select stock from public.products where id='00000000-0000-4000-8000-000000000004') <> 1 then
    raise exception 'Legacy product stock behavior changed';
  end if;

  -- The existing eight-argument RPC wrapper still records the customer email.
  insert into public.products (
    id, name, category, price_cents, stock, supplier_available, active
  ) values (
    '00000000-0000-4000-8000-000000000005', 'Email wrapper fixture', 'hogar',
    700, 3, false, true
  );

  v_result := public.create_order(
    'Cliente de prueba', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000005',
      'quantity', 1
    )),
    'cliente@example.test'
  );

  if (select customer_email from public.orders where id=(v_result ->> 'order_id')::uuid) is distinct from 'cliente@example.test' then
    raise exception 'Eight-argument customer email wrapper stopped working';
  end if;

  if not (select prosecdef from pg_proc where oid='private.create_order(text,text,text,text,text,text,jsonb)'::regprocedure) then
    raise exception 'Private checkout function lost SECURITY DEFINER';
  end if;

  if not has_function_privilege('anon', 'private.create_order(text,text,text,text,text,text,jsonb)', 'EXECUTE') then
    raise exception 'Anonymous guest checkout execute grant was not preserved';
  end if;
end;
$test$;


-- Public and authenticated customer roles must see only currently purchasable variants.
set role anon;
do $rls$
declare v_count integer;
begin
  select count(*) into v_count from public.product_variants
  where product_id='00000000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'Anonymous users can see variants of a retired unique lot'; end if;

  select count(*) into v_count from public.product_variants
  where product_id='00000000-0000-4000-8000-000000000003';
  if v_count <> 1 then raise exception 'Anonymous users cannot see the one available replenishable variant'; end if;
end;
$rls$;
reset role;

set role authenticated;
do $rls$
declare v_count integer;
begin
  select count(*) into v_count from public.product_variants
  where product_id='00000000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'Authenticated customers can see variants of a retired unique lot'; end if;

  select count(*) into v_count from public.product_variants
  where product_id='00000000-0000-4000-8000-000000000003';
  if v_count <> 1 then raise exception 'Authenticated customers cannot see the one available replenishable variant'; end if;
end;
$rls$;
reset role;
