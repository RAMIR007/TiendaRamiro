-- Synthetic PostgreSQL 17 baseline for the fashion inventory migration test.
-- No production credentials, records or Supabase project are used.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $function$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $function$;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null,
  price_cents integer not null default 0,
  stock integer not null default 0,
  supplier_available boolean not null default false,
  badge text,
  description text not null default '',
  images text[] not null default '{}',
  variants text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

grant select on public.products to anon, authenticated;

create table public.categories (
  key text primary key,
  label text not null,
  emoji text,
  active boolean not null default true
);

insert into public.categories(key, label, emoji, active) values
  ('tecnologia', 'Tecnología', '⚡', true),
  ('moda', 'Moda & Calzado', '👟', true),
  ('hogar', 'Hogar & Accesorios', '🏠', true),
  ('ropa-de-hombre', 'Ropa de hombre', '👕', true),
  ('zapatos-de-hombre', 'Calzado de hombre', '👞', true),
  ('zapatos-de-mujer', 'Calzado de mujer', '👟', true),
  ('deportes', 'Deportes', '⚽', true),
  ('camping', 'Camping', '⛺', true),
  ('electrodomesticos', 'Electrodomésticos', '🏠', true),
  ('estaciones-de-energia', 'Estaciones de energía', '🔋', true),
  ('higiene-personal', 'Higiene personal', '🧴', true),
  ('utiles-del-hogar', 'Útiles del hogar', '🧹', true);

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  referral_code text,
  role text not null default 'pending'
);

insert into public.profiles(id,name,referral_code,role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ramiroxavier07','OWNERTEST','admin'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','admin-test','ADMINTEST','admin'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','seller-test','SELLERTEST','staff');
insert into public.profiles(id,name,referral_code,role) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','customer-test',null,'customer');

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  order_code text not null default ('TEST-' || gen_random_uuid()::text),
  status text not null default 'pendiente',
  client_name text not null,
  client_phone text not null,
  client_address text not null,
  client_notes text,
  delivery_method text not null,
  payment_method text not null,
  seller_id uuid,
  seller_code text,
  total_cents integer not null default 0,
  commission_cents integer not null default 0,
  customer_email text,
  customer_id uuid
);

create table public.product_costs (
  product_id uuid primary key references public.products(id),
  cost_cents integer not null default 0,
  commission_type text not null default 'percent',
  commission_percent numeric(5,2) not null default 0,
  commission_fixed_cents integer not null default 0,
  supplier text
);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id),
  product_id uuid references public.products(id) on delete set null,
  name text not null,
  variant text,
  unit_price_cents integer not null,
  quantity integer not null,
  cost_cents integer not null default 0,
  commission_type text not null default 'percent',
  commission_percent numeric(5,2) not null default 0,
  commission_fixed_cents integer not null default 0,
  commission_cents integer not null default 0,
  supplier text
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  user_label text not null,
  action text not null
);

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$function$;

create or replace function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'staff')
  );
$function$;

grant usage on schema private to anon, authenticated;
grant execute on all functions in schema private to anon, authenticated;

alter table public.products enable row level security;
create policy products_public_active_read on public.products
  for select to anon, authenticated using (active);
create policy products_admin_all on public.products
  for all to authenticated using (private.is_admin()) with check (private.is_admin());

-- Existing 8-argument private wrapper; the migration must leave it intact.
create function private.create_order(
  p_client_name text, p_client_phone text, p_client_address text, p_client_notes text,
  p_delivery_method text, p_seller_code text, p_items jsonb, p_client_email text
)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $function$
declare v_result jsonb;
begin
  v_result := private.create_order(
    p_client_name, p_client_phone, p_client_address, p_client_notes,
    p_delivery_method, p_seller_code, p_items
  );
  update public.orders set customer_email = nullif(lower(trim(p_client_email)), '')
  where id = (v_result ->> 'order_id')::uuid;
  return v_result;
end;
$function$;

-- Existing public RPC wrappers; the migration must not replace or drop them.
create function public.create_order(
  p_client_name text, p_client_phone text, p_client_address text, p_client_notes text,
  p_delivery_method text, p_seller_code text, p_items jsonb
)
returns jsonb language plpgsql set search_path = pg_catalog
as $function$
begin
  return private.create_order(
    p_client_name, p_client_phone, p_client_address, p_client_notes,
    p_delivery_method, p_seller_code, p_items
  );
end;
$function$;

create function public.create_order(
  p_client_name text, p_client_phone text, p_client_address text, p_client_notes text,
  p_delivery_method text, p_seller_code text, p_items jsonb, p_client_email text
)
returns jsonb language plpgsql set search_path = pg_catalog
as $function$
begin
  return private.create_order(
    p_client_name, p_client_phone, p_client_address, p_client_notes,
    p_delivery_method, p_seller_code, p_items, p_client_email
  );
end;
$function$;
