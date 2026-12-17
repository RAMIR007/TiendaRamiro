-- RamiroX Market — promociones globales y descuentos por producto.
-- PROPUESTA: no aplicar en Supabase hasta aprobación explícita del SQL final.
-- Mantiene precios base, comisiones existentes y líneas históricas de pedidos.
-- Los pedidos nuevos guardan precio de lista, porcentaje, importe descontado y neto.

begin;

alter table public.products
  add column if not exists discount_enabled boolean not null default false,
  add column if not exists discount_percent numeric(5,2) not null default 0,
  add column if not exists discount_mode text not null default 'independent',
  add column if not exists discount_starts_at timestamptz,
  add column if not exists discount_ends_at timestamptz;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_fashion_type_custom_check') then
    alter table public.products drop constraint if exists products_fashion_type_check;
    alter table public.products add constraint products_fashion_type_custom_check
      check (
        fashion_type is null
        or fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39}
    alter table public.products add constraint products_discount_percent_check
      check (discount_percent >= 0 and discount_percent <= 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_discount_mode_check') then
    alter table public.products add constraint products_discount_mode_check
      check (discount_mode in ('independent', 'stack'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_discount_window_check') then
    alter table public.products add constraint products_discount_window_check
      check (discount_starts_at is null or discount_ends_at is null or discount_ends_at > discount_starts_at);
  end if;
end;
$constraints$;

create table if not exists public.store_promotions (
  id smallint primary key default 1 check (id in (1, 2)),
  enabled boolean not null default false,
  discount_percent numeric(5,2) not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint store_promotions_discount_percent_check check (discount_percent >= 0 and discount_percent <= 100),
  constraint store_promotions_window_check check (starts_at is null or ends_at is null or ends_at > starts_at)
);

-- id=1 mantiene Tecnología/Hogar; id=2 queda reservado para Moda.
alter table public.store_promotions drop constraint if exists store_promotions_id_check;
alter table public.store_promotions
  add constraint store_promotions_id_check check (id in (1, 2));

insert into public.store_promotions (id, enabled, discount_percent)
values (1, false, 0), (2, false, 0)
on conflict (id) do nothing;

alter table public.store_promotions enable row level security;
revoke all on table public.store_promotions from public, anon, authenticated;
grant select on table public.store_promotions to anon, authenticated;
grant insert, update, delete on table public.store_promotions to authenticated;

drop policy if exists store_promotions_public_read on public.store_promotions;
create policy store_promotions_public_read
  on public.store_promotions for select to anon
  using (enabled = true);

drop policy if exists store_promotions_admin_all on public.store_promotions;
create policy store_promotions_admin_all
  on public.store_promotions for all to authenticated
  using (private.is_admin())
  with check (private.is_admin());

alter table public.order_items
  add column if not exists list_unit_price_cents integer,
  add column if not exists discount_percent numeric(5,2) not null default 0,
  add column if not exists discount_cents integer not null default 0;

do $order_constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'order_items_discount_percent_check') then
    alter table public.order_items add constraint order_items_discount_percent_check
      check (discount_percent >= 0 and discount_percent <= 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'order_items_discount_cents_check') then
    alter table public.order_items add constraint order_items_discount_cents_check
      check (discount_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'order_items_list_price_check') then
    alter table public.order_items add constraint order_items_list_price_check
      check (list_unit_price_cents is null or list_unit_price_cents >= unit_price_cents);
  end if;
end;
$order_constraints$;

create or replace function private.create_order(
  p_client_name text,
  p_client_phone text,
  p_client_address text,
  p_client_notes text,
  p_delivery_method text,
  p_seller_code text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_order_id uuid;
  v_order_code text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant_row public.product_variants%rowtype;
  v_qty integer;
  v_variant text;
  v_variant_id uuid;
  v_variant_count integer;
  v_remaining_stock integer;
  v_total integer := 0;
  v_discount_total integer := 0;
  v_global_discount_percent numeric(5,2) := 0;
  v_fashion_discount_percent numeric(5,2) := 0;
  v_product_discount_percent numeric(5,2) := 0;
  v_applied_discount_percent numeric(5,2) := 0;
  v_list_unit_price_cents integer := 0;
  v_discount_cents integer := 0;
  v_final_unit_price_cents integer := 0;
  v_count integer := 0;
  v_commission_total integer := 0;
  v_commission_line integer;
  v_commission_unit integer;
  v_commission_type text;
  v_commission_percent numeric(5, 2);
  v_commission_fixed integer;
  v_cost integer;
  v_supplier text;
  v_phone text;
  v_address text;
  v_delivery text;
  v_seller_id uuid;
  v_seller_code text;
  v_supplier_order_quantity integer;
begin
  select case
    when enabled
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at > now())
    then discount_percent
    else 0
  end
  into v_global_discount_percent
  from public.store_promotions
  where id = 1;

  select case
    when enabled
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at > now())
    then discount_percent
    else 0
  end
  into v_fashion_discount_percent
  from public.store_promotions
  where id = 2;

  v_global_discount_percent := coalesce(v_global_discount_percent, 0);
  v_fashion_discount_percent := coalesce(v_fashion_discount_percent, 0);

  if p_client_name is null or length(trim(p_client_name)) < 3 then
    raise exception 'El nombre del cliente es obligatorio';
  end if;

  v_phone := regexp_replace(coalesce(p_client_phone, ''), '[^0-9]', '', 'g');
  if length(v_phone) < 8 or length(v_phone) > 15 then
    raise exception 'El teléfono debe tener entre 8 y 15 dígitos';
  end if;

  v_delivery := lower(trim(coalesce(p_delivery_method, 'domicilio')));
  if v_delivery not in ('domicilio', 'recogida') then
    raise exception 'Método de entrega inválido';
  end if;

  v_address := nullif(trim(coalesce(p_client_address, '')), '');
  if v_delivery = 'domicilio' and (v_address is null or length(v_address) < 5) then
    raise exception 'La dirección es obligatoria para envío a domicilio';
  end if;
  if v_delivery = 'recogida' and v_address is null then
    v_address := 'Recogida en tienda';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'El pedido tiene demasiados artículos';
  end if;

  if p_seller_code is not null and trim(p_seller_code) <> '' then
    select id, referral_code into v_seller_id, v_seller_code
    from public.profiles
    where lower(referral_code) = lower(trim(p_seller_code))
      and role in ('admin', 'staff')
    limit 1;
  end if;

  insert into public.orders (
    client_name, client_phone, client_address, client_notes,
    delivery_method, payment_method, seller_id, seller_code,
    total_cents, commission_cents
  )
  values (
    trim(p_client_name), v_phone, v_address,
    nullif(trim(coalesce(p_client_notes, '')), ''),
    v_delivery, 'efectivo', v_seller_id, v_seller_code, 0, 0
  )
  returning id, order_code into v_order_id, v_order_code;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item ->> 'quantity')::integer, 0);
    v_variant := nullif(trim(coalesce(v_item ->> 'variant', '')), '');
    v_variant_id := nullif(trim(coalesce(v_item ->> 'variant_id', '')), '')::uuid;

    if v_qty <= 0 or v_qty > 100 then
      raise exception 'Cantidad inválida';
    end if;

    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::uuid
      and active
    for update;

    if not found then
      raise exception 'Uno de los productos ya no está disponible';
    end if;

    v_list_unit_price_cents := v_product.price_cents;
    v_product_discount_percent := 0;
    v_applied_discount_percent := case
      when v_product.category = 'moda' then v_fashion_discount_percent
      else v_global_discount_percent
    end;

    if v_product.discount_enabled
      and v_product.discount_percent > 0
      and (v_product.discount_starts_at is null or v_product.discount_starts_at <= now())
      and (v_product.discount_ends_at is null or v_product.discount_ends_at > now())
    then
      v_product_discount_percent := v_product.discount_percent;
      if v_product.discount_mode = 'stack' then
        v_applied_discount_percent := least(100, v_global_discount_percent + v_product_discount_percent);
      else
        v_applied_discount_percent := v_product_discount_percent;
      end if;
    end if;

    v_discount_cents := round(v_list_unit_price_cents * v_applied_discount_percent / 100)::integer;
    v_final_unit_price_cents := greatest(0, v_list_unit_price_cents - v_discount_cents);

    if v_product.inventory_policy is not null then
      if v_product.supplier_available then
        raise exception 'La disponibilidad de proveedor no se permite en inventario de moda';
      end if;

      select count(*) into v_variant_count
      from public.product_variants
      where product_id = v_product.id;

      if v_variant_count > 0 then
        if v_variant_id is null then
          raise exception 'Selecciona una variante disponible para %', v_product.name;
        end if;

        select * into v_variant_row
        from public.product_variants
        where id = v_variant_id
          and product_id = v_product.id
          and active
        for update;

        if not found then
          raise exception 'La variante seleccionada ya no está disponible';
        end if;
        if v_variant_row.stock < v_qty then
          raise exception 'Stock insuficiente para % (% disponibles)', v_variant_row.label, v_variant_row.stock;
        end if;

        v_variant := v_variant_row.label;
        update public.product_variants
        set stock = stock - v_qty,
            active = (stock - v_qty) > 0,
            updated_at = now()
        where id = v_variant_row.id;

      else
        if coalesce(array_length(v_product.variants, 1), 0) > 0 then
          raise exception 'El inventario por variantes de % todavía no está configurado', v_product.name;
        end if;
        if v_variant_id is not null or v_product.stock < v_qty then
          raise exception 'Stock insuficiente para % (quedan %)', v_product.name, v_product.stock;
        end if;

        v_remaining_stock := v_product.stock - v_qty;
        update public.products
        set stock = v_remaining_stock,
            active = case
              when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then false
              else active
            end,
            retired_at = case
              when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then coalesce(retired_at, now())
              else retired_at
            end,
            retirement_reason = case
              when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then coalesce(retirement_reason, 'unique_lot_sold_out')
              else retirement_reason
            end,
            updated_at = now()
        where id = v_product.id;
      end if;
    else
      if v_variant_id is not null then
        raise exception 'Este producto todavía no admite variantes con inventario independiente';
      end if;

      if array_length(v_product.variants, 1) is not null and array_length(v_product.variants, 1) > 0 then
        if v_variant is null or not (v_variant = any (v_product.variants)) then
          raise exception 'Variante inválida para %', v_product.name;
        end if;
      end if;

      if v_product.stock = 0 and not v_product.supplier_available then
        raise exception 'El producto % está agotado', v_product.name;
      end if;
      if v_product.stock > 0 and v_product.stock < v_qty then
        raise exception 'Stock insuficiente para % (quedan %)', v_product.name, v_product.stock;
      end if;

      if v_product.supplier_available then
        select coalesce(sum((requested ->> 'quantity')::integer), 0)
          into v_supplier_order_quantity
        from jsonb_array_elements(p_items) as requested
        where (requested ->> 'product_id')::uuid = v_product.id;
        if v_supplier_order_quantity > 100 then
          raise exception 'La cantidad máxima por pedido para % es 100', v_product.name;
        end if;
      end if;
    end if;

    select cost_cents, commission_type, commission_percent, commission_fixed_cents, supplier
      into v_cost, v_commission_type, v_commission_percent, v_commission_fixed, v_supplier
    from public.product_costs
    where product_id = v_product.id;

    v_cost := coalesce(v_cost, 0);
    v_commission_type := coalesce(v_commission_type, 'percent');
    v_commission_percent := coalesce(v_commission_percent, 0);
    v_commission_fixed := coalesce(v_commission_fixed, 0);

    if v_commission_type = 'amount' then
      v_commission_unit := v_commission_fixed;
    else
      v_commission_unit := round(v_product.price_cents * v_commission_percent / 100)::integer;
    end if;
    v_commission_line := v_commission_unit * v_qty;

    insert into public.order_items (
      order_id, product_id, name, variant, unit_price_cents, quantity,
      cost_cents, commission_type, commission_percent, commission_fixed_cents,
      commission_cents, supplier,
      list_unit_price_cents, discount_percent, discount_cents
    )
    values (
      v_order_id, v_product.id, v_product.name, v_variant, v_final_unit_price_cents, v_qty,
      v_cost, v_commission_type, v_commission_percent, v_commission_fixed,
      v_commission_line, v_supplier,
      v_list_unit_price_cents, v_applied_discount_percent, v_discount_cents
    );

    if v_product.inventory_policy is null and v_product.stock > 0 then
      update public.products
      set stock = stock - v_qty,
          updated_at = now()
      where id = v_product.id;
    end if;

    v_total := v_total + (v_final_unit_price_cents * v_qty);
    v_discount_total := v_discount_total + (v_discount_cents * v_qty);
    v_count := v_count + v_qty;
    v_commission_total := v_commission_total + v_commission_line;
  end loop;

  update public.orders
  set total_cents = v_total,
      commission_cents = v_commission_total
  where id = v_order_id;

  insert into public.audit_logs (user_label, action)
  values ('Cliente (Web)', format('Pedido %s por %s (%s artículos)', v_order_code, v_total, v_count));

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_code', v_order_code,
    'total_cents', v_total,
    'commission_cents', v_commission_total,
    'discount_cents', v_discount_total,
    'count', v_count
  );
end;
$function$;

alter function private.create_order(text, text, text, text, text, text, jsonb)
  set search_path = pg_catalog;
revoke all on function private.create_order(text, text, text, text, text, text, jsonb) from public;
grant execute on function private.create_order(text, text, text, text, text, text, jsonb) to anon, authenticated;

comment on table public.store_promotions is
  'Promociones globales por sección: id=1 para Tecnología/Hogar e id=2 para Moda. La vigencia se calcula en tiempo real.';
comment on column public.products.fashion_type is
  'Tipo de artículo de Moda normalizado; admite categorías personalizadas de 2 a 40 caracteres.';
comment on column public.products.discount_mode is
  'independent sustituye la promoción general; stack suma porcentajes con límite del 100%.';
comment on column public.order_items.list_unit_price_cents is
  'Precio de lista capturado al crear el pedido; NULL en líneas históricas anteriores a promociones.';
comment on column public.order_items.discount_cents is
  'Descuento por unidad capturado al crear el pedido.';

commit;

      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_discount_percent_check') then
    alter table public.products add constraint products_discount_percent_check
      check (discount_percent >= 0 and discount_percent <= 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_discount_mode_check') then
    alter table public.products add constraint products_discount_mode_check
      check (discount_mode in ('independent', 'stack'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_discount_window_check') then
    alter table public.products add constraint products_discount_window_check
      check (discount_starts_at is null or discount_ends_at is null or discount_ends_at > discount_starts_at);
  end if;
end;
$constraints$;

create table if not exists public.store_promotions (
  id smallint primary key default 1 check (id in (1, 2)),
  enabled boolean not null default false,
  discount_percent numeric(5,2) not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint store_promotions_discount_percent_check check (discount_percent >= 0 and discount_percent <= 100),
  constraint store_promotions_window_check check (starts_at is null or ends_at is null or ends_at > starts_at)
);

-- id=1 mantiene Tecnología/Hogar; id=2 queda reservado para Moda.
alter table public.store_promotions drop constraint if exists store_promotions_id_check;
alter table public.store_promotions
  add constraint store_promotions_id_check check (id in (1, 2));

insert into public.store_promotions (id, enabled, discount_percent)
values (1, false, 0), (2, false, 0)
on conflict (id) do nothing;

alter table public.store_promotions enable row level security;
revoke all on table public.store_promotions from public, anon, authenticated;
grant select on table public.store_promotions to anon, authenticated;
grant insert, update, delete on table public.store_promotions to authenticated;

drop policy if exists store_promotions_public_read on public.store_promotions;
create policy store_promotions_public_read
  on public.store_promotions for select to anon
  using (enabled = true);

drop policy if exists store_promotions_admin_all on public.store_promotions;
create policy store_promotions_admin_all
  on public.store_promotions for all to authenticated
  using (private.is_admin())
  with check (private.is_admin());

alter table public.order_items
  add column if not exists list_unit_price_cents integer,
  add column if not exists discount_percent numeric(5,2) not null default 0,
  add column if not exists discount_cents integer not null default 0;

do $order_constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'order_items_discount_percent_check') then
    alter table public.order_items add constraint order_items_discount_percent_check
      check (discount_percent >= 0 and discount_percent <= 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'order_items_discount_cents_check') then
    alter table public.order_items add constraint order_items_discount_cents_check
      check (discount_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'order_items_list_price_check') then
    alter table public.order_items add constraint order_items_list_price_check
      check (list_unit_price_cents is null or list_unit_price_cents >= unit_price_cents);
  end if;
end;
$order_constraints$;

create or replace function private.create_order(
  p_client_name text,
  p_client_phone text,
  p_client_address text,
  p_client_notes text,
  p_delivery_method text,
  p_seller_code text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_order_id uuid;
  v_order_code text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant_row public.product_variants%rowtype;
  v_qty integer;
  v_variant text;
  v_variant_id uuid;
  v_variant_count integer;
  v_remaining_stock integer;
  v_total integer := 0;
  v_discount_total integer := 0;
  v_global_discount_percent numeric(5,2) := 0;
  v_product_discount_percent numeric(5,2) := 0;
  v_applied_discount_percent numeric(5,2) := 0;
  v_list_unit_price_cents integer := 0;
  v_discount_cents integer := 0;
  v_final_unit_price_cents integer := 0;
  v_count integer := 0;
  v_commission_total integer := 0;
  v_commission_line integer;
  v_commission_unit integer;
  v_commission_type text;
  v_commission_percent numeric(5, 2);
  v_commission_fixed integer;
  v_cost integer;
  v_supplier text;
  v_phone text;
  v_address text;
  v_delivery text;
  v_seller_id uuid;
  v_seller_code text;
  v_supplier_order_quantity integer;
begin
  select case
    when enabled
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at > now())
    then discount_percent
    else 0
  end
  into v_global_discount_percent
  from public.store_promotions
  where id = 1;

  v_global_discount_percent := coalesce(v_global_discount_percent, 0);

  if p_client_name is null or length(trim(p_client_name)) < 3 then
    raise exception 'El nombre del cliente es obligatorio';
  end if;

  v_phone := regexp_replace(coalesce(p_client_phone, ''), '[^0-9]', '', 'g');
  if length(v_phone) < 8 or length(v_phone) > 15 then
    raise exception 'El teléfono debe tener entre 8 y 15 dígitos';
  end if;

  v_delivery := lower(trim(coalesce(p_delivery_method, 'domicilio')));
  if v_delivery not in ('domicilio', 'recogida') then
    raise exception 'Método de entrega inválido';
  end if;

  v_address := nullif(trim(coalesce(p_client_address, '')), '');
  if v_delivery = 'domicilio' and (v_address is null or length(v_address) < 5) then
    raise exception 'La dirección es obligatoria para envío a domicilio';
  end if;
  if v_delivery = 'recogida' and v_address is null then
    v_address := 'Recogida en tienda';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'El pedido tiene demasiados artículos';
  end if;

  if p_seller_code is not null and trim(p_seller_code) <> '' then
    select id, referral_code into v_seller_id, v_seller_code
    from public.profiles
    where lower(referral_code) = lower(trim(p_seller_code))
      and role in ('admin', 'staff')
    limit 1;
  end if;

  insert into public.orders (
    client_name, client_phone, client_address, client_notes,
    delivery_method, payment_method, seller_id, seller_code,
    total_cents, commission_cents
  )
  values (
    trim(p_client_name), v_phone, v_address,
    nullif(trim(coalesce(p_client_notes, '')), ''),
    v_delivery, 'efectivo', v_seller_id, v_seller_code, 0, 0
  )
  returning id, order_code into v_order_id, v_order_code;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item ->> 'quantity')::integer, 0);
    v_variant := nullif(trim(coalesce(v_item ->> 'variant', '')), '');
    v_variant_id := nullif(trim(coalesce(v_item ->> 'variant_id', '')), '')::uuid;

    if v_qty <= 0 or v_qty > 100 then
      raise exception 'Cantidad inválida';
    end if;

    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::uuid
      and active
    for update;

    if not found then
      raise exception 'Uno de los productos ya no está disponible';
    end if;

    v_list_unit_price_cents := v_product.price_cents;
    v_product_discount_percent := 0;
    v_applied_discount_percent := v_global_discount_percent;

    if v_product.discount_enabled
      and v_product.discount_percent > 0
      and (v_product.discount_starts_at is null or v_product.discount_starts_at <= now())
      and (v_product.discount_ends_at is null or v_product.discount_ends_at > now())
    then
      v_product_discount_percent := v_product.discount_percent;
      if v_product.discount_mode = 'stack' then
        v_applied_discount_percent := least(100, v_global_discount_percent + v_product_discount_percent);
      else
        v_applied_discount_percent := v_product_discount_percent;
      end if;
    end if;

    v_discount_cents := round(v_list_unit_price_cents * v_applied_discount_percent / 100)::integer;
    v_final_unit_price_cents := greatest(0, v_list_unit_price_cents - v_discount_cents);

    if v_product.inventory_policy is not null then
      if v_product.supplier_available then
        raise exception 'La disponibilidad de proveedor no se permite en inventario de moda';
      end if;

      select count(*) into v_variant_count
      from public.product_variants
      where product_id = v_product.id;

      if v_variant_count > 0 then
        if v_variant_id is null then
          raise exception 'Selecciona una variante disponible para %', v_product.name;
        end if;

        select * into v_variant_row
        from public.product_variants
        where id = v_variant_id
          and product_id = v_product.id
          and active
        for update;

        if not found then
          raise exception 'La variante seleccionada ya no está disponible';
        end if;
        if v_variant_row.stock < v_qty then
          raise exception 'Stock insuficiente para % (% disponibles)', v_variant_row.label, v_variant_row.stock;
        end if;

        v_variant := v_variant_row.label;
        update public.product_variants
        set stock = stock - v_qty,
            active = (stock - v_qty) > 0,
            updated_at = now()
        where id = v_variant_row.id;

      else
        if coalesce(array_length(v_product.variants, 1), 0) > 0 then
          raise exception 'El inventario por variantes de % todavía no está configurado', v_product.name;
        end if;
        if v_variant_id is not null or v_product.stock < v_qty then
          raise exception 'Stock insuficiente para % (quedan %)', v_product.name, v_product.stock;
        end if;

        v_remaining_stock := v_product.stock - v_qty;
        update public.products
        set stock = v_remaining_stock,
            active = case
              when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then false
              else active
            end,
            retired_at = case
              when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then coalesce(retired_at, now())
              else retired_at
            end,
            retirement_reason = case
              when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then coalesce(retirement_reason, 'unique_lot_sold_out')
              else retirement_reason
            end,
            updated_at = now()
        where id = v_product.id;
      end if;
    else
      if v_variant_id is not null then
        raise exception 'Este producto todavía no admite variantes con inventario independiente';
      end if;

      if array_length(v_product.variants, 1) is not null and array_length(v_product.variants, 1) > 0 then
        if v_variant is null or not (v_variant = any (v_product.variants)) then
          raise exception 'Variante inválida para %', v_product.name;
        end if;
      end if;

      if v_product.stock = 0 and not v_product.supplier_available then
        raise exception 'El producto % está agotado', v_product.name;
      end if;
      if v_product.stock > 0 and v_product.stock < v_qty then
        raise exception 'Stock insuficiente para % (quedan %)', v_product.name, v_product.stock;
      end if;

      if v_product.supplier_available then
        select coalesce(sum((requested ->> 'quantity')::integer), 0)
          into v_supplier_order_quantity
        from jsonb_array_elements(p_items) as requested
        where (requested ->> 'product_id')::uuid = v_product.id;
        if v_supplier_order_quantity > 100 then
          raise exception 'La cantidad máxima por pedido para % es 100', v_product.name;
        end if;
      end if;
    end if;

    select cost_cents, commission_type, commission_percent, commission_fixed_cents, supplier
      into v_cost, v_commission_type, v_commission_percent, v_commission_fixed, v_supplier
    from public.product_costs
    where product_id = v_product.id;

    v_cost := coalesce(v_cost, 0);
    v_commission_type := coalesce(v_commission_type, 'percent');
    v_commission_percent := coalesce(v_commission_percent, 0);
    v_commission_fixed := coalesce(v_commission_fixed, 0);

    if v_commission_type = 'amount' then
      v_commission_unit := v_commission_fixed;
    else
      v_commission_unit := round(v_product.price_cents * v_commission_percent / 100)::integer;
    end if;
    v_commission_line := v_commission_unit * v_qty;

    insert into public.order_items (
      order_id, product_id, name, variant, unit_price_cents, quantity,
      cost_cents, commission_type, commission_percent, commission_fixed_cents,
      commission_cents, supplier,
      list_unit_price_cents, discount_percent, discount_cents
    )
    values (
      v_order_id, v_product.id, v_product.name, v_variant, v_final_unit_price_cents, v_qty,
      v_cost, v_commission_type, v_commission_percent, v_commission_fixed,
      v_commission_line, v_supplier,
      v_list_unit_price_cents, v_applied_discount_percent, v_discount_cents
    );

    if v_product.inventory_policy is null and v_product.stock > 0 then
      update public.products
      set stock = stock - v_qty,
          updated_at = now()
      where id = v_product.id;
    end if;

    v_total := v_total + (v_final_unit_price_cents * v_qty);
    v_discount_total := v_discount_total + (v_discount_cents * v_qty);
    v_count := v_count + v_qty;
    v_commission_total := v_commission_total + v_commission_line;
  end loop;

  update public.orders
  set total_cents = v_total,
      commission_cents = v_commission_total
  where id = v_order_id;

  insert into public.audit_logs (user_label, action)
  values ('Cliente (Web)', format('Pedido %s por %s (%s artículos)', v_order_code, v_total, v_count));

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_code', v_order_code,
    'total_cents', v_total,
    'commission_cents', v_commission_total,
    'discount_cents', v_discount_total,
    'count', v_count
  );
end;
$function$;

alter function private.create_order(text, text, text, text, text, text, jsonb)
  set search_path = pg_catalog;
revoke all on function private.create_order(text, text, text, text, text, text, jsonb) from public;
grant execute on function private.create_order(text, text, text, text, text, text, jsonb) to anon, authenticated;

comment on table public.store_promotions is
  'Promoción general única de RamiroX Market. La vigencia se calcula en tiempo real; no requiere cron.';
comment on column public.products.discount_mode is
  'independent sustituye la promoción general; stack suma porcentajes con límite del 100%.';
comment on column public.order_items.list_unit_price_cents is
  'Precio de lista capturado al crear el pedido; NULL en líneas históricas anteriores a promociones.';
comment on column public.order_items.discount_cents is
  'Descuento por unidad capturado al crear el pedido.';

commit;
