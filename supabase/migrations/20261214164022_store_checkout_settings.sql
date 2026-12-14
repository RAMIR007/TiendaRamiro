-- RamiroX Market — configuración persistente de opciones de entrega.
-- La recogida permanece desactivada hasta que un administrador la habilite.
-- El servidor también la valida para impedir pedidos de recogida por API cuando está desactivada.

begin;

create table if not exists public.store_settings (
  id smallint primary key default 1 check (id = 1),
  allow_pickup boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id, allow_pickup)
values (1, false)
on conflict (id) do nothing;

alter table public.store_settings enable row level security;
revoke all on table public.store_settings from public, anon, authenticated;
grant select on table public.store_settings to anon, authenticated;
grant update on table public.store_settings to authenticated;

drop policy if exists store_settings_public_read on public.store_settings;
create policy store_settings_public_read
  on public.store_settings for select to anon, authenticated
  using (true);

drop policy if exists store_settings_admin_update on public.store_settings;
create policy store_settings_admin_update
  on public.store_settings for update to authenticated
  using (private.is_admin())
  with check (private.is_admin());

create or replace function private.enforce_pickup_availability()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
declare
  v_allow_pickup boolean;
begin
  if new.delivery_method = 'recogida' then
    select allow_pickup
      into v_allow_pickup
    from public.store_settings
    where id = 1
    for share;

    if not coalesce(v_allow_pickup, false) then
      raise exception 'La recogida no está disponible actualmente';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_pickup_availability() from public, anon, authenticated;

drop trigger if exists orders_enforce_pickup_availability on public.orders;
create trigger orders_enforce_pickup_availability
  before insert or update of delivery_method
  on public.orders
  for each row
  execute function private.enforce_pickup_availability();

comment on table public.store_settings is
  'Configuración operativa de tienda. allow_pickup controla la opción de recogida en checkout.';
comment on column public.store_settings.allow_pickup is
  'false por defecto. Solo un administrador puede habilitar la recogida en punto físico.';

commit;
