-- Integration tests for persistent checkout pickup availability.
-- Executed only against the disposable PostgreSQL 17 service in GitHub Actions.
do $test$
declare
  v_allow_pickup boolean;
  v_order_id uuid;
  v_rows integer;
  v_is_definer boolean;
  v_search_path text[];
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema='public' and table_name='store_settings'
  ) then
    raise exception 'Store settings table was not created';
  end if;

  if not (select relrowsecurity from pg_class where oid='public.store_settings'::regclass) then
    raise exception 'Store settings table must have RLS enabled';
  end if;

  if not has_table_privilege('anon', 'public.store_settings', 'SELECT')
     or not has_table_privilege('authenticated', 'public.store_settings', 'SELECT')
     or not has_table_privilege('authenticated', 'public.store_settings', 'UPDATE')
     or has_table_privilege('anon', 'public.store_settings', 'UPDATE')
     or has_table_privilege('anon', 'public.store_settings', 'INSERT')
     or has_table_privilege('authenticated', 'public.store_settings', 'INSERT')
     or has_table_privilege('authenticated', 'public.store_settings', 'DELETE') then
    raise exception 'Store settings table grants do not follow least privilege';
  end if;

  select allow_pickup into v_allow_pickup
  from public.store_settings where id=1;
  if coalesce(v_allow_pickup, true) then
    raise exception 'Pickup must default to disabled';
  end if;

  if (select count(*) from pg_policies
      where schemaname='public' and tablename='store_settings'
        and policyname='store_settings_public_read' and cmd='SELECT') <> 1
     or (select count(*) from pg_policies
      where schemaname='public' and tablename='store_settings'
        and policyname='store_settings_admin_update' and cmd='UPDATE') <> 1 then
    raise exception 'Store settings RLS policies are missing';
  end if;

  select prosecdef, proconfig
    into v_is_definer, v_search_path
  from pg_proc
  where oid='private.enforce_pickup_availability()'::regprocedure;
  if v_is_definer or not ('search_path=pg_catalog' = any(v_search_path)) then
    raise exception 'Pickup trigger function must be SECURITY INVOKER with a fixed search_path';
  end if;
  if has_function_privilege('anon', 'private.enforce_pickup_availability()', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.enforce_pickup_availability()', 'EXECUTE') then
    raise exception 'Pickup trigger function must not be publicly executable';
  end if;

  -- A direct or RPC-backed INSERT cannot bypass a disabled pickup setting.
  begin
    insert into public.orders (
      client_name, client_phone, client_address, delivery_method, payment_method
    ) values (
      'Synthetic pickup blocked', '53512345678', 'Recogida en tienda', 'recogida', 'efectivo'
    );
    raise exception 'TEST_FAIL: pickup order inserted while disabled';
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
    if sqlerrm not like '%La recogida no está disponible actualmente%' then raise; end if;
  end;

  update public.store_settings
  set allow_pickup=true, updated_at=now()
  where id=1;

  insert into public.orders (
    client_name, client_phone, client_address, delivery_method, payment_method
  ) values (
    'Synthetic pickup allowed', '53512345678', 'Recogida en tienda', 'recogida', 'efectivo'
  ) returning id into v_order_id;

  if (select delivery_method from public.orders where id=v_order_id) <> 'recogida' then
    raise exception 'Pickup order was not accepted when the setting was enabled';
  end if;

  insert into public.orders (
    client_name, client_phone, client_address, delivery_method, payment_method
  ) values (
    'Synthetic delivery order', '53512345678', 'La Habana, Cuba', 'domicilio', 'efectivo'
  ) returning id into v_order_id;

  update public.store_settings
  set allow_pickup=false, updated_at=now()
  where id=1;

  -- Existing pickup orders remain historical facts; changing a delivery order to pickup is blocked.
  begin
    update public.orders
    set delivery_method='recogida'
    where id=v_order_id;
    get diagnostics v_rows = row_count;
    if v_rows <> 0 then
      raise exception 'TEST_FAIL: delivery order changed to pickup while disabled';
    end if;
  exception when others then
    if sqlerrm like 'TEST_FAIL:%' then raise; end if;
    if sqlerrm not like '%La recogida no está disponible actualmente%' then raise; end if;
  end;

  if (select delivery_method from public.orders where id=v_order_id) <> 'domicilio' then
    raise exception 'Disabled pickup setting did not preserve the delivery method';
  end if;
end;
$test$;

-- Public users may read the operational flag but cannot change it.
set role anon;
do $rls$
declare v_count integer;
begin
  select count(*) into v_count from public.store_settings where id=1 and allow_pickup=false;
  if v_count <> 1 then raise exception 'Anonymous read of pickup availability is incorrect'; end if;
end;
$rls$;
reset role;

-- Authenticated non-admin users have UPDATE table privilege but RLS must affect zero rows.
set role authenticated;
do $rls$
declare v_rows integer;
begin
  update public.store_settings set allow_pickup=true where id=1;
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then raise exception 'Non-admin user changed store settings'; end if;
end;
$rls$;
reset role;

do $security$
begin
  if (select allow_pickup from public.store_settings where id=1) then
    raise exception 'Non-admin user changed the pickup setting through RLS';
  end if;
end;
$security$;
