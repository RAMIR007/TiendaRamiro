-- RamiroX Market — inventario de moda por lote único/reponible y variante.
-- PROPUESTA: esta migración se prepara para revisión en GitHub. NO ejecutar en Supabase
-- hasta recibir autorización específica para aplicar esta migración.
--
-- Compatibilidad:
-- - Productos existentes conservan inventory_policy NULL y siguen usando el flujo actual.
-- - Solo productos de moda explícitamente clasificados usan product_variants.
-- - order_items.variant conserva la instantánea histórica legible.
-- - Se reemplaza únicamente private.create_order(7 args); el wrapper público y
--   private.create_order(8 args) siguen delegando en esta firma.

begin;

alter table public.products
  add column if not exists fashion_type text,
  add column if not exists brand text,
  add column if not exists condition text,
  add column if not exists inventory_policy text,
  add column if not exists initial_stock_total integer,
  add column if not exists retired_at timestamptz,
  add column if not exists retirement_reason text;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_fashion_type_check') then
    alter table public.products add constraint products_fashion_type_check
      check (fashion_type is null or fashion_type in ('ropa', 'calzado', 'accesorio'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_fashion_condition_check') then
    alter table public.products add constraint products_fashion_condition_check
      check (condition is null or condition in ('Nuevo con etiquetas', 'Nuevo', 'Como nuevo'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_inventory_policy_check') then
    alter table public.products add constraint products_inventory_policy_check
      check (inventory_policy is null or inventory_policy in ('unique_lot', 'replenishable'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_initial_stock_total_check') then
    alter table public.products add constraint products_initial_stock_total_check
      check (initial_stock_total is null or initial_stock_total >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_fashion_policy_fields_check') then
    alter table public.products add constraint products_fashion_policy_fields_check
      check (
        inventory_policy is null
        or (
          fashion_type is not null
          and condition is not null
          and initial_stock_total is not null
          and (
            (inventory_policy = 'unique_lot' and initial_stock_total between 1 and 2)
            or (inventory_policy = 'replenishable' and initial_stock_total > 2)
          )
          and supplier_available = false
        )
      );
  end if;
end;
$constraints$;

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  sku text,
  label text not null check (length(trim(label)) between 1 and 120),
  size text,
  size_system text,
  color text,
  initial_stock integer not null check (initial_stock > 0),
  stock integer not null default 0 check (stock >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_variants_product_label_unique unique (product_id, label)
);

create index if not exists product_variants_product_active_idx
  on public.product_variants(product_id, active);

create unique index if not exists product_variants_product_sku_unique
  on public.product_variants(product_id, sku)
  where sku is not null and length(trim(sku)) > 0;

alter table public.product_variants enable row level security;
revoke all on table public.product_variants from public, anon, authenticated;
grant select on table public.product_variants to anon, authenticated;
grant insert, update, delete on table public.product_variants to authenticated;
grant select, insert, update, delete on table public.product_variants to service_role;

drop policy if exists product_variants_public_available_read on public.product_variants;
create policy product_variants_public_available_read
  on public.product_variants for select to anon
  using (
    active
    and stock > 0
    and exists (
      select 1 from public.products p
      where p.id = product_variants.product_id
        and p.active = true
        and p.inventory_policy is not null
    )
  );

drop policy if exists product_variants_authenticated_read on public.product_variants;
create policy product_variants_authenticated_read
  on public.product_variants for select to authenticated
  using (
    private.is_admin()
    or private.is_staff()
    or (
      active and stock > 0
      and exists (
        select 1 from public.products p
        where p.id = product_variants.product_id
          and p.active = true
          and p.inventory_policy is not null
      )
    )
  );

drop policy if exists product_variants_admin_insert on public.product_variants;
create policy product_variants_admin_insert
  on public.product_variants for insert to authenticated
  with check (private.is_admin());

drop policy if exists product_variants_admin_update on public.product_variants;
create policy product_variants_admin_update
  on public.product_variants for update to authenticated
  using (private.is_admin()) with check (private.is_admin());

drop policy if exists product_variants_admin_delete on public.product_variants;
create policy product_variants_admin_delete
  on public.product_variants for delete to authenticated
  using (private.is_admin());

-- Los productos de moda se archivan lógicamente para conservar las
-- referencias y snapshots de pedidos, incluso cuando no tienen variantes.
create or replace function private.prevent_fashion_product_hard_delete()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if old.fashion_type is not null or old.inventory_policy is not null then
    raise exception 'Los productos de moda se retiran lógicamente; no se eliminan físicamente';
  end if;
  return old;
end;
$function$;

drop trigger if exists products_prevent_fashion_hard_delete on public.products;
create trigger products_prevent_fashion_hard_delete
  before delete on public.products
  for each row execute function private.prevent_fashion_product_hard_delete();

-- Política inicial inmutable y validación de publicación. Para artículos con
-- variantes se crean primero las filas de product_variants y se fija inventory_policy
-- al final; para artículos sin variantes, stock debe coincidir con initial_stock_total.
create or replace function private.validate_fashion_inventory_publication()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
declare
  v_variant_count integer;
  v_initial_sum integer;
  v_current_sum integer;
begin
  if tg_op = 'UPDATE' and old.initial_stock_total is not null
     and new.initial_stock_total is distinct from old.initial_stock_total then
    raise exception 'La cantidad inicial de inventario no se puede modificar';
  end if;

  if tg_op = 'UPDATE' and old.inventory_policy is not null
     and new.inventory_policy is distinct from old.inventory_policy then
    raise exception 'La política de inventario queda fijada al publicar';
  end if;

  if new.inventory_policy is not null then
    if new.fashion_type is null or new.condition is null or new.initial_stock_total is null then
      raise exception 'Moda requiere tipo, condición y cantidad inicial antes de publicar';
    end if;

    if new.supplier_available then
      raise exception 'La disponibilidad de proveedor no se permite en inventario de moda';
    end if;

    select count(*), coalesce(sum(initial_stock), 0), coalesce(sum(case when active then stock else 0 end), 0)
      into v_variant_count, v_initial_sum, v_current_sum
    from public.product_variants
    where product_id = new.id;

    if coalesce(array_length(new.variants, 1), 0) > 0 and v_variant_count = 0 then
      raise exception 'Las variantes de moda deben tener inventario relacional antes de publicar';
    end if;

    if v_variant_count > 0 and v_initial_sum <> new.initial_stock_total then
      raise exception 'La suma del inventario inicial de variantes debe coincidir con initial_stock_total';
    end if;

    if v_variant_count > 0 and v_current_sum <> v_initial_sum then
      raise exception 'El stock actual inicial debe coincidir con el inventario inicial al publicar';
    end if;

    if v_variant_count = 0 and new.stock <> new.initial_stock_total then
      raise exception 'El stock inicial del producto debe coincidir con initial_stock_total';
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists products_validate_fashion_inventory on public.products;
create trigger products_validate_fashion_inventory
  before insert or update of inventory_policy, initial_stock_total, fashion_type, condition, variants, supplier_available
  on public.products
  for each row execute function private.validate_fashion_inventory_publication();

-- El inventario relacional no puede alterarse para cambiar la cantidad inicial.
create or replace function private.protect_product_variant_initial_stock()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if tg_op <> 'DELETE' then
    new.active := new.stock > 0;
  end if;
  if tg_op = 'INSERT' and exists (
    select 1 from public.products p
    where p.id = new.product_id and p.inventory_policy is not null
  ) then
    raise exception 'No se pueden añadir variantes después de publicar el producto';
  end if;
  if tg_op = 'UPDATE' and new.initial_stock is distinct from old.initial_stock then
    raise exception 'La cantidad inicial de una variante no se puede modificar';
  end if;
  if tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then
    raise exception 'Una variante no se puede mover a otro producto';
  end if;
  if tg_op = 'UPDATE' and (
    new.label is distinct from old.label
    or new.sku is distinct from old.sku
    or new.size is distinct from old.size
    or new.size_system is distinct from old.size_system
    or new.color is distinct from old.color
  ) and exists (
    select 1 from public.products p
    where p.id = old.product_id and p.inventory_policy is not null
  ) then
    raise exception 'Los atributos de una variante publicada no se pueden modificar';
  end if;
  if tg_op = 'UPDATE' and new.stock > old.stock
     and exists (
       select 1 from public.products p
       where p.id = old.product_id and p.inventory_policy = 'unique_lot'
     ) then
    raise exception 'Un lote único agotado no puede reponerse';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Las variantes históricas no se eliminan; desactívalas';
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end;
$function$;

drop trigger if exists product_variants_protect_initial_stock on public.product_variants;
create trigger product_variants_protect_initial_stock
  before insert or update or delete on public.product_variants
  for each row execute function private.protect_product_variant_initial_stock();

-- Mantiene una sola fuente de verdad: el stock agregado del producto se deriva
-- de las variantes después de cada movimiento de inventario.
create or replace function private.sync_product_stock_from_variants()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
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
        else active
      end,
      retired_at = case
        when inventory_policy = 'unique_lot' and v_total = 0 then coalesce(retired_at, now())
        else retired_at
      end,
      retirement_reason = case
        when inventory_policy = 'unique_lot' and v_total = 0 then coalesce(retirement_reason, 'unique_lot_sold_out')
        else retirement_reason
      end,
      updated_at = now()
  where id = v_product_id;

  return null;
end;
$function$;

drop trigger if exists product_variants_sync_product_stock on public.product_variants;
create trigger product_variants_sync_product_stock
  after insert or update of stock, active on public.product_variants
  for each row execute function private.sync_product_stock_from_variants();

-- Impide editar directamente el stock agregado cuando hay variantes y
-- bloquea cualquier reposición de un lote único, incluso desde el panel.
create or replace function private.protect_product_fashion_stock()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
declare
  v_variant_count integer;
  v_variant_stock integer;
begin
  if old.inventory_policy is not null then
    select count(*), coalesce(sum(case when active then stock else 0 end), 0)
      into v_variant_count, v_variant_stock
    from public.product_variants
    where product_id = old.id;

    if v_variant_count > 0 and new.stock <> v_variant_stock then
      raise exception 'El stock agregado se calcula desde las variantes';
    end if;

    if old.inventory_policy = 'unique_lot' and new.stock > old.stock then
      raise exception 'Un lote único agotado no puede reponerse';
    end if;
    if old.inventory_policy = 'unique_lot' and new.stock = 0 then
      new.active := false;
      new.retired_at := coalesce(old.retired_at, now());
      new.retirement_reason := coalesce(old.retirement_reason, 'unique_lot_sold_out');
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists products_protect_fashion_stock on public.products;
create trigger products_protect_fashion_stock
  before update of stock on public.products
  for each row execute function private.protect_product_fashion_stock();

-- Checkout transaccional. Se conserva la firma pública y la ruta histórica de
-- productos no clasificados; la variante se valida y descuenta bajo bloqueo.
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
      commission_cents, supplier
    )
    values (
      v_order_id, v_product.id, v_product.name, v_variant, v_product.price_cents, v_qty,
      v_cost, v_commission_type, v_commission_percent, v_commission_fixed,
      v_commission_line, v_supplier
    );

    if v_product.inventory_policy is null and v_product.stock > 0 then
      update public.products
      set stock = stock - v_qty,
          updated_at = now()
      where id = v_product.id;
    end if;

    v_total := v_total + (v_product.price_cents * v_qty);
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
    'count', v_count
  );
end;
$function$;

alter function private.create_order(text, text, text, text, text, text, jsonb)
  set search_path = pg_catalog;
revoke all on function private.create_order(text, text, text, text, text, text, jsonb) from public;
grant execute on function private.create_order(text, text, text, text, text, text, jsonb) to anon, authenticated;

comment on table public.product_variants is
  'Inventario por combinación de talla/color. Las líneas de pedido conservan la etiqueta como instantánea en order_items.variant.';
comment on column public.products.inventory_policy is
  'Política fijada al publicar: unique_lot (1–2 piezas iniciales) o replenishable (>2).';
comment on column public.products.initial_stock_total is
  'Cantidad inicial inmutable al publicar; para variantes equivale a la suma de product_variants.initial_stock.';
comment on column public.products.retired_at is
  'Fecha de retirada lógica automática de un lote único completamente agotado.';

commit;
