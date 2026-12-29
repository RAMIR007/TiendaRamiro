-- Integration test for scoped promotions and custom fashion types.
-- Runs only against the disposable PostgreSQL 17 database in CI.
begin;

do $test$
declare
  v_store_id uuid;
  v_fashion_id uuid;
  v_shoes_id uuid;
  v_manual_fashion_id uuid;
  v_independent_id uuid;
  v_stack_id uuid;
  v_order jsonb;
  v_total integer;
  v_discount integer;
  v_lines integer;
  v_bad_type_rejected boolean := false;
begin
  if not exists (select 1 from public.store_promotions where id = 1 and not enabled and discount_percent = 0)
     or not exists (select 1 from public.store_promotions where id = 2 and not enabled and discount_percent = 0) then
    raise exception 'Both promotion scopes must be created disabled by default';
  end if;

  update public.store_promotions set enabled = true, discount_percent = 10 where id = 1;
  update public.store_promotions set enabled = true, discount_percent = 20 where id = 2;

  insert into public.products (name, category, price_cents, stock, active)
  values ('CI store product', 'tecnologia', 10000, 5, true)
  returning id into v_store_id;

  insert into public.products (name, category, price_cents, stock, active, fashion_type, condition)
  values ('CI fashion product', 'moda', 10000, 5, true, 'chaqueta deportiva', 'Nuevo')
  returning id into v_fashion_id;

  insert into public.products (
    name, category, price_cents, stock, active, fashion_type, condition,
    discount_enabled, discount_percent, discount_mode
  )
  values ('CI independent discount', 'moda', 10000, 5, true, 'ropa', 'Nuevo', true, 15, 'independent')
  returning id into v_independent_id;

  insert into public.products (
    name, category, price_cents, stock, active, fashion_type, condition,
    discount_enabled, discount_percent, discount_mode
  )
  values ('CI stacked discount', 'moda', 10000, 5, true, 'calzado', 'Nuevo', true, 10, 'stack')
  returning id into v_stack_id;

  begin
    insert into public.products (name, category, price_cents, stock, fashion_type, condition)
    values ('CI invalid fashion type', 'moda', 10000, 1, 'tipo/invalido', 'Nuevo');
  exception when check_violation then
    v_bad_type_rejected := true;
  end;
  if not v_bad_type_rejected then
    raise exception 'The custom fashion type constraint accepted an unsafe value';
  end if;

  insert into public.products (name, category, price_cents, stock, active, fashion_type, condition)
  values ('CI shoes subcategory', 'zapatos-de-mujer', 10000, 5, true, 'calzado', 'Nuevo')
  returning id into v_shoes_id;

  insert into public.products (name, category, description, price_cents, stock, active)
  values (
    'CI manual fashion metadata',
    'deportes',
    'Descripción pública. <!--rx-manual-fashion:v1:eyJmYXNoaW9uVHlwZSI6ImNhbHphZG8iLCJicmFuZCI6bnVsbCwiY29uZGl0aW9uIjoiTnVldm8ifQ==-->',
    10000, 5, true
  )
  returning id into v_manual_fashion_id;

  v_order := private.create_order(
    'Cliente CI', '12345678', 'Dirección de prueba 123', null,
    'domicilio', null,
    jsonb_build_array(
      jsonb_build_object('product_id', v_store_id, 'quantity', 1),
      jsonb_build_object('product_id', v_fashion_id, 'quantity', 1),
      jsonb_build_object('product_id', v_shoes_id, 'quantity', 1),
      jsonb_build_object('product_id', v_manual_fashion_id, 'quantity', 1),
      jsonb_build_object('product_id', v_independent_id, 'quantity', 1),
      jsonb_build_object('product_id', v_stack_id, 'quantity', 1)
    )
  );

  select total_cents into v_total
  from public.orders where id = (v_order ->> 'order_id')::uuid;
  select coalesce(sum(discount_cents * quantity), 0), count(*)
    into v_discount, v_lines
  from public.order_items where order_id = (v_order ->> 'order_id')::uuid;

  if v_total <> 48500 or v_discount <> 11500 or v_lines <> 6 then
    raise exception 'Unexpected order totals: total %, discount %, lines %', v_total, v_discount, v_lines;
  end if;

  if (v_order ->> 'total_cents')::integer <> 48500
     or (v_order ->> 'discount_cents')::integer <> 11500 then
    raise exception 'RPC response does not report the server-calculated totals';
  end if;

  if not exists (
    select 1 from public.order_items
    where order_id = (v_order ->> 'order_id')::uuid
      and product_id = v_store_id and list_unit_price_cents = 10000
      and discount_percent = 10 and discount_cents = 1000 and unit_price_cents = 9000
  ) then raise exception 'Store promotion was not applied to Technology/Hogar'; end if;

  if not exists (
    select 1 from public.order_items
    where order_id = (v_order ->> 'order_id')::uuid
      and product_id = v_fashion_id and discount_percent = 20
      and discount_cents = 2000 and unit_price_cents = 8000
  ) then raise exception 'Fashion promotion was not applied to Moda'; end if;

  if not exists (
    select 1 from public.order_items
    where order_id = (v_order ->> 'order_id')::uuid
      and product_id = v_shoes_id and discount_percent = 20
      and discount_cents = 2000 and unit_price_cents = 8000
  ) then raise exception 'Fashion promotion was not applied to zapatos-de-mujer'; end if;

  if not exists (
    select 1 from public.order_items
    where order_id = (v_order ->> 'order_id')::uuid
      and product_id = v_manual_fashion_id and discount_percent = 20
      and discount_cents = 2000 and unit_price_cents = 8000
  ) then raise exception 'Fashion promotion was not applied to valid manual fashion metadata'; end if;

  if not exists (
    select 1 from public.order_items
    where order_id = (v_order ->> 'order_id')::uuid
      and product_id = v_independent_id and discount_percent = 15
      and discount_cents = 1500 and unit_price_cents = 8500
  ) then raise exception 'Independent product discount did not replace the section discount'; end if;

  if not exists (
    select 1 from public.order_items
    where order_id = (v_order ->> 'order_id')::uuid
      and product_id = v_stack_id and discount_percent = 30
      and discount_cents = 3000 and unit_price_cents = 7000
  ) then raise exception 'Stacked product discount did not add to the section discount'; end if;
end;
$test$;

rollback;
