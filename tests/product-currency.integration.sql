-- Currency integration tests; run only on disposable PostgreSQL 17 in CI.
begin;

do $test$
declare
  v_usd_id uuid := '30000000-0000-4000-8000-000000000001';
  v_cup_id uuid := '30000000-0000-4000-8000-000000000002';
  v_result jsonb;
  v_order public.orders%rowtype;
  v_item public.order_items%rowtype;
  v_rejected boolean := false;
  v_before integer;
begin
  if (select count(*) from information_schema.columns
      where table_schema='public' and table_name in ('products','product_costs','orders','order_items')
        and column_name='currency') <> 4 then
    raise exception 'Currency columns are missing from one or more monetary tables';
  end if;

  insert into public.products (id, name, category, price_cents, stock, active, currency)
  values
    (v_usd_id, 'Currency USD fixture', 'tecnologia', 2599, 5, true, 'USD'),
    (v_cup_id, 'Currency CUP fixture', 'moda', 125000, 5, true, 'CUP');

  if (select currency from public.products where id=v_usd_id) <> 'USD' then
    raise exception 'Existing/default product currency must be USD';
  end if;

  insert into public.product_costs (product_id, cost_cents, commission_type, commission_percent, commission_fixed_cents, currency)
  values (v_cup_id, 80000, 'amount', 0, 2500, 'CUP');
  if (select currency from public.product_costs where product_id=v_cup_id) <> 'CUP' then
    raise exception 'Product cost currency was not persisted';
  end if;

  insert into public.product_costs (product_id, cost_cents, commission_type, commission_percent, commission_fixed_cents, currency)
  values (v_usd_id, 1700, 'percent', 5, 0, 'USD');
  update public.products set currency='CUP' where id=v_usd_id;
  if (select currency from public.product_costs where product_id=v_usd_id) <> 'CUP'
     or (select cost_cents from public.product_costs where product_id=v_usd_id) <> 1700 then
    raise exception 'Changing product currency must cascade to costs without changing their numeric amount';
  end if;
  update public.products set currency='USD' where id=v_usd_id;
  if (select currency from public.product_costs where product_id=v_usd_id) <> 'USD' then
    raise exception 'Changing product currency back must restore the cost denomination';
  end if;

  v_result := public.create_order(
    'Cliente CUP', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object('product_id', v_cup_id, 'quantity', 2))
  );

  select * into v_order from public.orders where id=(v_result ->> 'order_id')::uuid;
  select * into v_item from public.order_items where order_id=v_order.id;
  if v_order.currency <> 'CUP' or v_item.currency <> 'CUP'
     or (v_result ->> 'currency') <> 'CUP' then
    raise exception 'CUP currency was not captured on the order, line and RPC response';
  end if;
  if v_order.total_cents <> 250000 or v_item.unit_price_cents <> 125000 then
    raise exception 'CUP integer-cent totals changed unexpectedly';
  end if;

  v_result := private.create_order(
    'Cliente CUP con correo', '53512345678', 'La Habana, Cuba', null,
    'domicilio', null,
    jsonb_build_array(jsonb_build_object('product_id', v_cup_id, 'quantity', 1)),
    'cliente@example.com'
  );
  select * into v_order from public.orders where id=(v_result ->> 'order_id')::uuid;
  if v_order.currency <> 'CUP' or v_order.customer_email <> 'cliente@example.com'
     or (v_result ->> 'currency') <> 'CUP' then
    raise exception 'Eight-argument checkout wrapper lost currency or customer email';
  end if;

  v_before := (select count(*) from public.orders);
  begin
    perform public.create_order(
      'Cliente mixto', '53512345678', 'La Habana, Cuba', null,
      'domicilio', null,
      jsonb_build_array(
        jsonb_build_object('product_id', v_cup_id, 'quantity', 1),
        jsonb_build_object('product_id', v_usd_id, 'quantity', 1)
      )
    );
  exception when others then
    if sqlerrm like '%No se pueden mezclar CUP y USD%' then
      v_rejected := true;
    else
      raise;
    end if;
  end;
  if not v_rejected then
    raise exception 'Mixed-currency checkout was accepted';
  end if;
  if (select count(*) from public.orders) <> v_before then
    raise exception 'Mixed-currency checkout persisted an order';
  end if;

  begin
    update public.products set currency='EUR' where id=v_usd_id;
    raise exception 'TEST_FAIL: unsupported currency was accepted';
  exception when check_violation then
    null;
  end;

  if not (select prosecdef from pg_proc where oid='private.create_order(text,text,text,text,text,text,jsonb)'::regprocedure) then
    raise exception 'Currency migration removed SECURITY DEFINER from checkout';
  end if;
  if not has_function_privilege('anon', 'private.create_order(text,text,text,text,text,text,jsonb)', 'EXECUTE') then
    raise exception 'Currency migration changed the existing guest checkout execute grant';
  end if;
  if (select proconfig from pg_proc where oid='private.create_order(text,text,text,text,text,text,jsonb)'::regprocedure) is distinct from array['search_path=pg_catalog'] then
    raise exception 'Checkout search_path changed unexpectedly';
  end if;
end;
$test$;

rollback;
