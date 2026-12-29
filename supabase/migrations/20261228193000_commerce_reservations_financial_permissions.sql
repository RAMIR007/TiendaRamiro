-- RamiroX Market: reservas temporales, visibilidad financiera y catálogo vendido.
-- Compatible con el checkout existente: los pedidos confirmados consumen stock
-- dentro de private.create_order y dejan de depender del TTL del carrito.
begin;

-- Identidad del administrador general. La cuenta existente se identifica por
-- su nombre de perfil verificado en el proyecto; otros administradores quedan
-- sin acceso financiero por defecto.
alter table public.profiles
  add column if not exists is_owner boolean not null default false;

do $owner$
declare v_owner_count integer;
begin
  select count(*) into v_owner_count
  from public.profiles
  where lower(name) = 'ramiroxavier07' and role = 'admin';

  if v_owner_count <> 1 then
    raise exception 'Se esperaba exactamente un perfil admin ramiroxavier07 para asignar al propietario; encontrados: %', v_owner_count;
  end if;

  update public.profiles
  set is_owner = (lower(name) = 'ramiroxavier07' and role = 'admin');
end;
$owner$;

create table if not exists public.admin_financial_permissions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  can_view_financials boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.admin_financial_permissions enable row level security;
revoke all on table public.admin_financial_permissions from public, anon, authenticated;

create or replace function private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin' and p.is_owner = true
  );
$function$;
revoke all on function private.is_owner() from public, anon;
grant execute on function private.is_owner() to authenticated;

create or replace function private.can_view_financials()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select private.is_owner()
    or exists (
      select 1
      from public.profiles p
      join public.admin_financial_permissions permission on permission.user_id = p.id
      where p.id = auth.uid()
        and p.role = 'admin'
        and permission.can_view_financials = true
    );
$function$;
revoke all on function private.can_view_financials() from public, anon;
grant execute on function private.can_view_financials() to authenticated;

drop policy if exists product_costs_admin_all on public.product_costs;
drop policy if exists product_costs_financial_all on public.product_costs;
drop policy if exists product_costs_financial_read on public.product_costs;
drop policy if exists product_costs_owner_write on public.product_costs;
create policy product_costs_financial_read
  on public.product_costs
  for select to authenticated
  using (private.can_view_financials());
create policy product_costs_owner_write
  on public.product_costs
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

alter table public.product_costs enable row level security;
revoke all on table public.product_costs from public, anon;
grant select, insert, update, delete on table public.product_costs to authenticated;

create or replace function public.get_my_commerce_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $function$
declare v_owner boolean; v_financials boolean;
begin
  if auth.uid() is null then
    raise exception 'Se requiere una sesión autenticada';
  end if;
  v_owner := private.is_owner();
  v_financials := private.can_view_financials();
  return jsonb_build_object(
    'is_owner', v_owner,
    'can_view_financials', v_financials,
    'can_view_statistics', v_owner
  );
end;
$function$;
revoke all on function public.get_my_commerce_access() from public, anon;
grant execute on function public.get_my_commerce_access() to authenticated;

create or replace function public.get_admin_financial_permissions()
returns table(user_id uuid, name text, can_view_financials boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $function$
begin
  if not private.is_owner() then
    raise exception 'Solo el administrador general puede gestionar estos permisos';
  end if;
  return query
    select p.id, p.name, coalesce(permission.can_view_financials, false)
    from public.profiles p
    left join public.admin_financial_permissions permission on permission.user_id = p.id
    where p.role = 'admin' and p.is_owner = false
    order by p.name asc;
end;
$function$;
revoke all on function public.get_admin_financial_permissions() from public, anon;
grant execute on function public.get_admin_financial_permissions() to authenticated;

create or replace function public.set_admin_financial_permission(
  p_user_id uuid,
  p_can_view_financials boolean
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if not private.is_owner() then
    raise exception 'Solo el administrador general puede cambiar permisos financieros';
  end if;
  if p_user_id is null or p_user_id = auth.uid() then
    raise exception 'No se puede modificar el permiso del administrador general';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.role = 'admin' and p.is_owner = false
  ) then
    raise exception 'El usuario seleccionado no es un administrador adicional';
  end if;

  if p_can_view_financials then
    insert into public.admin_financial_permissions(user_id, can_view_financials, updated_at)
    values (p_user_id, true, now())
    on conflict (user_id) do update
      set can_view_financials = true, updated_at = now();
  else
    delete from public.admin_financial_permissions where user_id = p_user_id;
  end if;

  insert into public.audit_logs(user_label, action)
  values (auth.uid()::text, format('Permiso financiero de administrador %s: %s', p_user_id, case when p_can_view_financials then 'habilitado' else 'deshabilitado' end));
  return p_can_view_financials;
end;
$function$;
revoke all on function public.set_admin_financial_permission(uuid, boolean) from public, anon;
grant execute on function public.set_admin_financial_permission(uuid, boolean) to authenticated;

alter table public.orders add column if not exists inventory_restored_at timestamptz;
alter table public.order_items add column if not exists variant_id uuid references public.product_variants(id) on delete set null;
alter table public.order_items add column if not exists inventory_deducted boolean not null default false;
alter table public.order_items add column if not exists cost_recorded boolean not null default false;
comment on column public.order_items.cost_recorded is 'True when a product cost existed at order creation; false means historical cost was not captured and profit must not be inferred.';

-- La lectura del historial del cliente no requiere exponer su customer_id
-- como columna consultable en la API.
create or replace function private.customer_owns_order(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select exists (
    select 1 from public.orders o
    where o.id = p_order_id and o.customer_id = auth.uid()
  );
$function$;
revoke all on function private.customer_owns_order(uuid) from public, anon;
grant execute on function private.customer_owns_order(uuid) to authenticated;

drop policy if exists orders_customer_read_own on public.orders;
create policy orders_customer_read_own
  on public.orders for select to authenticated
  using (private.customer_owns_order(id));

drop policy if exists order_items_customer_read_own on public.order_items;
create policy order_items_customer_read_own
  on public.order_items for select to authenticated
  using (private.customer_owns_order(order_id));

-- Las columnas económicas y los identificadores privados de clientes no se
-- exponen por REST. Los datos de comisión y costo se entregan mediante RPC
-- con validación de rol y pertenencia del pedido.
revoke select on table public.orders from public, anon, authenticated;
grant select (
  id, created_at, status, client_name, client_phone, client_address, client_notes,
  total_cents, seller_id, seller_code, order_code, delivery_method,
  payment_method, currency
) on table public.orders to authenticated;

revoke select on table public.order_items from public, anon, authenticated;
grant select (
  id, order_id, product_id, name, variant, unit_price_cents, quantity,
  list_unit_price_cents, discount_percent, discount_cents, currency
) on table public.order_items to authenticated;

create or replace function public.get_order_item_commissions(p_order_ids uuid[])
returns table(
  order_id uuid,
  order_item_id bigint,
  commission_cents integer,
  commission_type text,
  commission_percent numeric,
  commission_fixed_cents integer
)
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if auth.uid() is null then
    raise exception 'Se requiere una sesión autenticada';
  end if;
  if private.is_admin() then
    if not private.can_view_financials() then
      return;
    end if;
  elsif not private.is_staff() then
    raise exception 'Solo el vendedor del pedido o un administrador autorizado puede consultar comisiones';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then
    return;
  end if;
  if cardinality(p_order_ids) > 1000 then
    raise exception 'Demasiados pedidos para una sola consulta';
  end if;
  return query
    select oi.order_id, oi.id, oi.commission_cents, oi.commission_type,
      oi.commission_percent, oi.commission_fixed_cents
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
    where oi.order_id = any(p_order_ids)
      and o.status <> 'cancelado'
      and (private.is_admin() or o.seller_id = auth.uid());
end;
$function$;
revoke all on function public.get_order_item_commissions(uuid[]) from public, anon;
grant execute on function public.get_order_item_commissions(uuid[]) to authenticated;

create or replace function public.get_order_item_costs(p_order_ids uuid[])
returns table(order_id uuid, order_item_id bigint, cost_cents integer, cost_recorded boolean)
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if auth.uid() is null or not private.can_view_financials() then
    raise exception 'No tienes permiso para consultar costos y ganancias';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then
    return;
  end if;
  if cardinality(p_order_ids) > 1000 then
    raise exception 'Demasiados pedidos para una sola consulta';
  end if;
  return query
    select oi.order_id, oi.id, oi.cost_cents, oi.cost_recorded
    from public.order_items oi
    where oi.order_id = any(p_order_ids);
end;
$function$;
revoke all on function public.get_order_item_costs(uuid[]) from public, anon;
grant execute on function public.get_order_item_costs(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION private.create_order(p_client_name text, p_client_phone text, p_client_address text, p_client_notes text, p_delivery_method text, p_seller_code text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
  v_cost_recorded boolean := false;
  v_supplier text;
  v_phone text;
  v_address text;
  v_delivery text;
  v_seller_id uuid;
  v_seller_code text;
  v_supplier_order_quantity integer;
  v_currency_count integer := 0;
  v_order_currency text;
  v_inventory_deducted boolean := false;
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

  -- La moneda se determina desde los productos activos; nunca desde el navegador.
  select count(distinct p.currency), min(p.currency)
    into v_currency_count, v_order_currency
  from public.products p
  where p.active
    and p.id in (
      select (requested ->> 'product_id')::uuid
      from jsonb_array_elements(p_items) as requested
    );

  if v_currency_count > 1 then
    raise exception 'No se pueden mezclar CUP y USD en un mismo pedido';
  end if;
  v_order_currency := coalesce(v_order_currency, 'USD');

  if p_seller_code is not null and trim(p_seller_code) <> '' then
    select id, referral_code into v_seller_id, v_seller_code
    from public.profiles
    where lower(referral_code) = lower(trim(p_seller_code))
      and role in ('admin', 'staff')
    limit 1;
  end if;

  insert into public.orders (
    customer_id, client_name, client_phone, client_address, client_notes,
    delivery_method, payment_method, seller_id, seller_code,
    total_cents, commission_cents, currency
  )
  values (
    auth.uid(), trim(p_client_name), v_phone, v_address,
    nullif(trim(coalesce(p_client_notes, '')), ''),
    v_delivery, 'efectivo', v_seller_id, v_seller_code, 0, 0, v_order_currency
  )
  returning id, order_code into v_order_id, v_order_code;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item ->> 'quantity')::integer, 0);
    v_variant := nullif(trim(coalesce(v_item ->> 'variant', '')), '');
    v_variant_id := nullif(trim(coalesce(v_item ->> 'variant_id', '')), '')::uuid;
    v_inventory_deducted := false;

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
    if v_product.currency is distinct from v_order_currency then
      raise exception 'La moneda de los productos cambió durante el checkout. Actualiza el carrito e inténtalo de nuevo';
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
        v_applied_discount_percent := least(100, v_applied_discount_percent + v_product_discount_percent);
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
        v_inventory_deducted := true;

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
        v_inventory_deducted := true;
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
    v_cost_recorded := found;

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

    if v_product.inventory_policy is null and v_product.stock > 0 then
      v_inventory_deducted := true;
    end if;

    insert into public.order_items (
      order_id, product_id, variant_id, inventory_deducted, name, variant, unit_price_cents, quantity,
      cost_cents, cost_recorded, commission_type, commission_percent, commission_fixed_cents,
      commission_cents, supplier,
      list_unit_price_cents, discount_percent, discount_cents, currency
    )
    values (
      v_order_id, v_product.id, v_variant_id, v_inventory_deducted, v_product.name, v_variant, v_final_unit_price_cents, v_qty,
      v_cost, v_cost_recorded, v_commission_type, v_commission_percent, v_commission_fixed,
      v_commission_line, v_supplier,
      v_list_unit_price_cents, v_applied_discount_percent, v_discount_cents, v_order_currency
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

  update public.products p
  set sales_status = 'reservado'
  where p.id in (
    select distinct oi.product_id from public.order_items oi
    where oi.order_id = v_order_id and oi.inventory_deducted = true and oi.product_id is not null
  ) and p.stock = 0 and p.supplier_available = false and p.sales_status = 'disponible';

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
    'count', v_count,
    'currency', v_order_currency
  );
end;
$function$;


CREATE OR REPLACE FUNCTION private.sync_product_stock_from_variants()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_product_id uuid;
  v_total integer;
begin
  v_product_id := coalesce(new.product_id, old.product_id);
  select coalesce(sum(stock), 0) into v_total
  from public.product_variants
  where product_id = v_product_id and active;

  update public.products
  set stock = v_total,
      active = case
        when inventory_policy = 'unique_lot' and v_total = 0 then false
        when inventory_policy = 'unique_lot' and v_total > 0 and retirement_reason = 'unique_lot_sold_out' then true
        else active
      end,
      retired_at = case
        when inventory_policy = 'unique_lot' and v_total = 0 then coalesce(retired_at, now())
        when inventory_policy = 'unique_lot' and v_total > 0 and retirement_reason = 'unique_lot_sold_out' then null
        else retired_at
      end,
      retirement_reason = case
        when inventory_policy = 'unique_lot' and v_total = 0 then coalesce(retirement_reason, 'unique_lot_sold_out')
        when inventory_policy = 'unique_lot' and v_total > 0 and retirement_reason = 'unique_lot_sold_out' then null
        else retirement_reason
      end,
      updated_at = now()
  where id = v_product_id;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION private.sync_order_inventory_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
declare
  v_item record;
  v_variant_count integer;
begin
  if old.status = 'cancelado' and new.status <> 'cancelado' then
    raise exception 'Un pedido cancelado no se puede reabrir; crea un pedido nuevo';
  end if;
  if old.status = 'entregado' and new.status <> 'entregado' then
    raise exception 'Un pedido entregado se conserva como venta cerrada para contabilidad';
  end if;

  if new.status = 'entregado' and old.status is distinct from new.status then
    update public.products p
    set sales_status = 'vendido'
    where p.id in (
      select distinct oi.product_id from public.order_items oi
      where oi.order_id = new.id and oi.inventory_deducted = true and oi.product_id is not null
    )
      and p.stock = 0
      and p.supplier_available = false
      and p.sales_status = 'reservado'
      and not exists (
        select 1
        from public.order_items pending_item
        join public.orders pending_order on pending_order.id = pending_item.order_id
        where pending_item.product_id = p.id
          and pending_item.inventory_deducted = true
          and pending_order.id <> new.id
          and pending_order.status not in ('cancelado', 'entregado')
      );
  end if;

  if new.status = 'cancelado' and old.status is distinct from new.status
     and new.inventory_restored_at is null then
    for v_item in
      select oi.product_id, oi.variant_id, oi.variant, oi.quantity, oi.inventory_deducted
      from public.order_items oi
      where oi.order_id = new.id and oi.product_id is not null
      order by oi.product_id, oi.variant_id
    loop
      if not v_item.inventory_deducted then continue; end if;
      if v_item.variant_id is not null then
        update public.product_variants
        set stock = stock + v_item.quantity, active = true, updated_at = now()
        where id = v_item.variant_id and product_id = v_item.product_id;
        if not found then
          raise exception 'No se pudo restaurar la variante del producto %. Revisa el inventario antes de cancelar.', v_item.product_id;
        end if;
      else
        select count(*) into v_variant_count from public.product_variants pv where pv.product_id = v_item.product_id;
        if v_variant_count > 0 then
          update public.product_variants
          set stock = stock + v_item.quantity, active = true, updated_at = now()
          where product_id = v_item.product_id and label = v_item.variant;
          if not found then
            raise exception 'No se pudo identificar la variante "%". Revisa el inventario antes de cancelar.', v_item.variant;
          end if;
        else
          update public.products
          set stock = stock + v_item.quantity,
              active = case when inventory_policy = 'unique_lot' and retirement_reason = 'unique_lot_sold_out' then true else active end,
              retired_at = case when inventory_policy = 'unique_lot' and retirement_reason = 'unique_lot_sold_out' then null else retired_at end,
              retirement_reason = case when inventory_policy = 'unique_lot' and retirement_reason = 'unique_lot_sold_out' then null else retirement_reason end,
              updated_at = now()
          where id = v_item.product_id;
        end if;
      end if;
    end loop;

    update public.products p
    set sales_status = 'disponible'
    where p.id in (
      select distinct oi.product_id from public.order_items oi
      where oi.order_id = new.id and oi.inventory_deducted = true and oi.product_id is not null
    ) and p.sales_status = 'reservado' and p.stock > 0;

    update public.orders set inventory_restored_at = now() where id = new.id;
  end if;
  return new;
end;
$function$;

DROP TRIGGER IF EXISTS orders_sync_inventory_status ON public.orders;
CREATE TRIGGER orders_sync_inventory_status
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION private.sync_order_inventory_status();

CREATE OR REPLACE FUNCTION private.prevent_delete_non_cancelled_order()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
begin
  if old.status <> 'cancelado' or old.inventory_restored_at is null then
    raise exception 'Para conservar la contabilidad, solo se pueden eliminar pedidos cancelados con inventario restaurado';
  end if;
  return old;
end;
$function$;
DROP TRIGGER IF EXISTS orders_preserve_sales_history_before_delete ON public.orders;
CREATE TRIGGER orders_preserve_sales_history_before_delete
BEFORE DELETE ON public.orders
FOR EACH ROW
EXECUTE FUNCTION private.prevent_delete_non_cancelled_order();

-- Reservas temporales privadas: el carrito no altera el stock real.
create table if not exists private.cart_reservations (
  id uuid primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists private.cart_reservation_items (
  id bigint generated always as identity primary key,
  reservation_id uuid not null references private.cart_reservations(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete cascade,
  quantity integer not null check (quantity > 0 and quantity <= 100)
);
create index if not exists cart_reservations_expires_idx
  on private.cart_reservations(expires_at);
create index if not exists cart_reservation_items_product_idx
  on private.cart_reservation_items(product_id, variant_id);
alter table private.cart_reservations enable row level security;
alter table private.cart_reservation_items enable row level security;
revoke all on table private.cart_reservations, private.cart_reservation_items from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.release_cart_holds_for_unavailable_product()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
begin
  if new.sales_status <> 'disponible' and old.sales_status is distinct from new.sales_status then
    delete from private.cart_reservation_items where product_id = new.id;
    delete from private.cart_reservations r
    where not exists (
      select 1 from private.cart_reservation_items ri where ri.reservation_id = r.id
    );
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS products_release_cart_holds_on_status_change ON public.products;
CREATE TRIGGER products_release_cart_holds_on_status_change
AFTER UPDATE OF sales_status ON public.products
FOR EACH ROW
WHEN (old.sales_status IS DISTINCT FROM new.sales_status)
EXECUTE FUNCTION private.release_cart_holds_for_unavailable_product();

create or replace function public.reserve_cart(
  p_reservation_token uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_existing_expiry timestamptz;
  v_expires_at timestamptz;
  v_reservation_exists boolean := false;
  v_line record;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_variant_count integer;
  v_reserved integer;
begin
  if p_reservation_token is null then
    raise exception 'Identificador de reserva no válido';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'El carrito debe contener entre 1 y 50 líneas';
  end if;

  select r.expires_at into v_existing_expiry
  from private.cart_reservations r
  where r.id = p_reservation_token
  for update;

  v_reservation_exists := found;
  if v_reservation_exists and v_existing_expiry <= now() then
    raise exception 'La reserva de 20 minutos venció. Vuelve a añadir los productos al carrito.';
  end if;

  delete from private.cart_reservations where expires_at <= now();

  -- Bloqueo determinista para serializar reservas concurrentes del mismo producto.
  for v_line in
    select distinct (entry.value ->> 'product_id')::uuid as product_id
    from jsonb_array_elements(p_items) as entry(value)
    order by 1
  loop
    perform 1 from public.products p where p.id = v_line.product_id for update;
    if not found then
      raise exception 'Uno de los productos ya no existe';
    end if;
  end loop;

  if not v_reservation_exists then
    insert into private.cart_reservations(id, expires_at)
    values (p_reservation_token, now() + interval '20 minutes')
    returning expires_at into v_expires_at;
  else
    v_expires_at := v_existing_expiry;
  end if;

  delete from private.cart_reservation_items where reservation_id = p_reservation_token;

  for v_line in
    select
      (entry.value ->> 'product_id')::uuid as product_id,
      nullif(entry.value ->> 'variant_id', '')::uuid as variant_id,
      sum((entry.value ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) as entry(value)
    group by 1, 2
    order by 1, 2
  loop
    if v_line.quantity <= 0 or v_line.quantity > 100 then
      raise exception 'Cantidad de reserva no válida';
    end if;

    select * into v_product
    from public.products p
    where p.id = v_line.product_id
    for update;

    if not found then
      raise exception 'Uno de los productos ya no existe';
    end if;
    if v_product.active is not true or v_product.sales_status <> 'disponible' then
      raise exception 'El producto % ya no está disponible para reservar', v_product.name;
    end if;

    select count(*) into v_variant_count
    from public.product_variants pv
    where pv.product_id = v_product.id;

    if v_line.variant_id is not null then
      if v_product.inventory_policy is null then
        raise exception 'Este producto no admite reservas por variante';
      end if;
      select * into v_variant
      from public.product_variants pv
      where pv.id = v_line.variant_id
        and pv.product_id = v_product.id
        and pv.active = true
      for update;
      if not found then
        raise exception 'La talla o variante seleccionada ya no está disponible';
      end if;
      select coalesce(sum(ri.quantity), 0) into v_reserved
      from private.cart_reservation_items ri
      join private.cart_reservations r on r.id = ri.reservation_id
      where r.expires_at > now()
        and r.id <> p_reservation_token
        and ri.product_id = v_product.id
        and ri.variant_id = v_line.variant_id;
      if v_variant.stock - v_reserved < v_line.quantity then
        raise exception 'La variante seleccionada ya está reservada por otro cliente';
      end if;
    else
      if v_variant_count > 0 or (v_product.inventory_policy is not null and coalesce(array_length(v_product.variants, 1), 0) > 0) then
        raise exception 'Selecciona una talla o variante antes de reservar';
      end if;
      if v_product.stock <= 0 and not v_product.supplier_available then
        raise exception 'El producto está agotado y no admite reservas';
      end if;
      if v_product.stock > 0 then
        select coalesce(sum(ri.quantity), 0) into v_reserved
        from private.cart_reservation_items ri
        join private.cart_reservations r on r.id = ri.reservation_id
        where r.expires_at > now()
          and r.id <> p_reservation_token
          and ri.product_id = v_product.id
          and ri.variant_id is null;
        if v_product.stock - v_reserved < v_line.quantity then
          raise exception 'No quedan unidades libres para reservar este producto';
        end if;
      end if;
    end if;

    insert into private.cart_reservation_items(reservation_id, product_id, variant_id, quantity)
    values (p_reservation_token, v_product.id, v_line.variant_id, v_line.quantity);
  end loop;

  return jsonb_build_object('reservation_token', p_reservation_token, 'expires_at', v_expires_at);
end;
$function$;
revoke all on function public.reserve_cart(uuid, jsonb) from public;
grant execute on function public.reserve_cart(uuid, jsonb) to anon, authenticated;

create or replace function public.release_cart_reservation(p_reservation_token uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if p_reservation_token is null then return false; end if;
  delete from private.cart_reservations where id = p_reservation_token;
  return found;
end;
$function$;
revoke all on function public.release_cart_reservation(uuid) from public;
grant execute on function public.release_cart_reservation(uuid) to anon, authenticated;

create or replace function public.create_order_reserved(
  p_client_name text,
  p_client_phone text,
  p_client_address text,
  p_client_notes text,
  p_delivery_method text,
  p_seller_code text,
  p_items jsonb,
  p_reservation_token uuid,
  p_client_email text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_expires_at timestamptz;
  v_result jsonb;
  v_email text;
  v_mismatch boolean;
begin
  if p_reservation_token is null then
    raise exception 'No existe una reserva activa para este carrito';
  end if;
  select r.expires_at into v_expires_at
  from private.cart_reservations r
  where r.id = p_reservation_token
  for update;
  if not found or v_expires_at <= now() then
    raise exception 'La reserva de 20 minutos venció. Vuelve a añadir los productos al carrito.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos';
  end if;

  with requested as (
    select (entry.value ->> 'product_id')::uuid as product_id,
      nullif(entry.value ->> 'variant_id', '')::uuid as variant_id,
      sum((entry.value ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items) as entry(value)
    group by 1, 2
  ),
  held as (
    select ri.product_id, ri.variant_id, ri.quantity
    from private.cart_reservation_items ri
    where ri.reservation_id = p_reservation_token
  ),
  mismatch as (
    (select * from requested except select * from held)
    union all
    (select * from held except select * from requested)
  )
  select exists(select 1 from mismatch) into v_mismatch;

  if v_mismatch then
    raise exception 'El carrito cambió después de reservar. Actualiza la reserva antes de completar el pedido.';
  end if;

  v_email := nullif(lower(trim(coalesce(p_client_email, ''))), '');
  if v_email is not null and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Correo electrónico no válido';
  end if;

  v_result := private.create_order(
    p_client_name, p_client_phone, p_client_address, p_client_notes,
    p_delivery_method, p_seller_code, p_items
  );

  if v_email is not null then
    update public.orders
    set customer_email = v_email
    where id = (v_result ->> 'order_id')::uuid;
  end if;

  -- El stock ya quedó descontado dentro de private.create_order. La reserva
  -- temporal se consume y el pedido conserva inventario mientras se entrega.
  delete from private.cart_reservations where id = p_reservation_token;
  -- El cliente recibe el resumen comercial, nunca la comisión del vendedor.
  return jsonb_build_object(
    'order_id', v_result -> 'order_id',
    'order_code', v_result -> 'order_code',
    'total_cents', v_result -> 'total_cents',
    'discount_cents', v_result -> 'discount_cents',
    'count', v_result -> 'count',
    'currency', v_result -> 'currency'
  );
end;
$function$;
revoke all on function public.create_order_reserved(text, text, text, text, text, text, jsonb, uuid, text) from public;
grant execute on function public.create_order_reserved(text, text, text, text, text, text, jsonb, uuid, text) to anon, authenticated;

-- Adaptadores de compatibilidad: los navegadores con caché antigua crean
-- una reserva breve al confirmar checkout y consumen esa reserva en la misma transacción.
create or replace function public.create_order(
  p_client_name text, p_client_phone text, p_client_address text, p_client_notes text,
  p_delivery_method text, p_seller_code text, p_items jsonb
)
returns jsonb language plpgsql set search_path = pg_catalog
as $function$
declare v_reservation_token uuid := gen_random_uuid();
begin
  perform public.reserve_cart(v_reservation_token, p_items);
  return public.create_order_reserved(p_client_name, p_client_phone, p_client_address,
    p_client_notes, p_delivery_method, p_seller_code, p_items, v_reservation_token, null);
end;
$function$;

create or replace function public.create_order(
  p_client_name text, p_client_phone text, p_client_address text, p_client_notes text,
  p_delivery_method text, p_seller_code text, p_items jsonb, p_client_email text
)
returns jsonb language plpgsql set search_path = pg_catalog
as $function$
declare v_reservation_token uuid := gen_random_uuid();
begin
  perform public.reserve_cart(v_reservation_token, p_items);
  return public.create_order_reserved(p_client_name, p_client_phone, p_client_address,
    p_client_notes, p_delivery_method, p_seller_code, p_items, v_reservation_token, p_client_email);
end;
$function$;

-- La promoción general actual (id=1) conserva su porcentaje y fechas. Se
-- corrige la restricción remota y se crea Moda (id=2) desactivada si falta.
alter table public.store_promotions
  drop constraint if exists store_promotions_id_check;
alter table public.store_promotions
  add constraint store_promotions_id_check check (id in (1, 2));
insert into public.store_promotions(id, enabled, discount_percent)
values (2, false, 0)
on conflict (id) do nothing;

-- Los pedidos con stock comprometido quedan Reservados hasta la entrega; la cancelación restaura el inventario.

-- Un producto vendido permanece visible públicamente aunque se haya retirado
-- lógicamente; reservado y agotado siguen bloqueados para compra.
drop policy if exists products_public_read on public.products;
drop policy if exists products_public_active_read on public.products;
create policy products_public_catalog_read
  on public.products
  for select to anon, authenticated
  using (active = true or sales_status in ('reservado', 'vendido'));

comment on column public.profiles.is_owner is
  'Administrador general único de RamiroX Market; los demás administradores no reciben acceso financiero por defecto.';
comment on table public.admin_financial_permissions is
  'Permiso explícito del propietario para que un administrador adicional vea costos y ganancias.';
comment on table private.cart_reservations is
  'Reservas de carrito con vencimiento fijo de 20 minutos; el pedido confirmado consume stock y elimina la reserva temporal.';
comment on column public.order_items.variant_id is 'Variante exacta consumida por el pedido; permite restaurar inventario al cancelar.';
comment on column public.order_items.inventory_deducted is 'Indica si el checkout descontó inventario físico; evita crear stock al cancelar pedidos de proveedor.';
comment on column public.orders.inventory_restored_at is 'Marca la restauración única del inventario cuando se cancela un pedido.';
comment on column public.order_items.cost_cents is
  'Costo histórico por unidad; no se expone directamente por REST a vendedores y se consulta mediante RPC autorizada.';

commit;
