-- Clasificación coherente de Moda para promociones en el servidor.
-- Esta migración se prepara en una rama; NO aplicar a Supabase sin autorización separada.
begin;

create or replace function private.is_fashion_product(
  p_category text,
  p_fashion_type text,
  p_description text
)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $function$
declare
  v_encoded text;
  v_metadata jsonb;
  v_fashion_type text;
begin
  if nullif(btrim(coalesce(p_fashion_type, '')), '') is not null then
    return true;
  end if;

  if lower(btrim(coalesce(p_category, ''))) ~
    '^(moda|ropa(-|$)|zapatos?(-|$)|calzado(-|$)|zapatillas?(-|$)|accesorios?(-|$))' then
    return true;
  end if;

  v_encoded := substring(
    coalesce(p_description, '')
    from '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->[[:space:]]*$'
  );
  if v_encoded is null then
    return false;
  end if;

  begin
    v_metadata := convert_from(decode(v_encoded, 'base64'), 'UTF8')::jsonb;
  exception when others then
    return false;
  end;

  if jsonb_typeof(v_metadata) <> 'object'
    or coalesce(jsonb_typeof(v_metadata -> 'fashionType'), '') <> 'string'
    or coalesce(v_metadata ->> 'condition', '') not in ('Nuevo con etiquetas', 'Nuevo', 'Como nuevo')
    or not (
      v_metadata ? 'brand'
      and (
        v_metadata -> 'brand' = 'null'::jsonb
        or jsonb_typeof(v_metadata -> 'brand') = 'string'
      )
    )
  then
    return false;
  end if;

  v_fashion_type := lower(regexp_replace(btrim(v_metadata ->> 'fashionType'), '[[:space:]]+', ' ', 'g'));
  return coalesce(v_fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39}
$function$;

revoke all on function private.is_fashion_product(text, text, text) from public, anon, authenticated;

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
      when private.is_fashion_product(v_product.category, v_product.fashion_type, v_product.description)
        then v_fashion_discount_percent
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

commit;
, false);
end;
$function$;

revoke all on function private.is_fashion_product(text, text, text) from public, anon, authenticated;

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
      when private.is_fashion_product(v_product.category, v_product.fashion_type, v_product.description)
        then v_fashion_discount_percent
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

commit;
, false);
end;
$function$;

revoke all on function private.is_fashion_product(text, text, text) from public, anon, authenticated;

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
      when private.is_fashion_product(v_product.category, v_product.fashion_type, v_product.description)
        then v_fashion_discount_percent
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

commit;
, false);
end;
$function$;

revoke all on function private.is_fashion_product(text, text, text) from public, anon, authenticated;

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
      when private.is_fashion_product(v_product.category, v_product.fashion_type, v_product.description)
        then v_fashion_discount_percent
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

commit;
