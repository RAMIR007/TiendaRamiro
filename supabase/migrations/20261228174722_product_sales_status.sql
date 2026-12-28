-- Estado comercial independiente del stock y de la publicación.
begin;
alter table public.products add column if not exists sales_status text not null default 'disponible';
do $constraints$ begin
 if not exists(select 1 from pg_constraint where conname='products_sales_status_check' and conrelid='public.products'::regclass) then
  alter table public.products add constraint products_sales_status_check check(sales_status in ('disponible','reservado','vendido'));
 end if;
end; $constraints$;
create or replace function private.audit_product_sales_status_change() returns trigger language plpgsql set search_path=pg_catalog as $function$
declare v_actor text; begin
 v_actor:=coalesce(auth.uid()::text,current_user);
 insert into public.audit_logs(user_label,action) values(v_actor,format('Producto %s (%s): estado comercial %s → %s',new.name,new.id,old.sales_status,new.sales_status));
 return new;
end; $function$;
drop trigger if exists products_audit_sales_status_change on public.products;
create trigger products_audit_sales_status_change after update of sales_status on public.products for each row when(old.sales_status is distinct from new.sales_status) execute function private.audit_product_sales_status_change();
create or replace function private.assert_order_item_product_available() returns trigger language plpgsql set search_path=pg_catalog as $function$
declare v_status text; begin
 if new.product_id is null then return new; end if;
 select p.sales_status into v_status from public.products p where p.id=new.product_id for update;
 if not found then raise exception 'El producto ya no existe o no está disponible'; end if;
 if v_status='reservado' then raise exception 'El producto % está reservado y no admite pedidos',new.name; end if;
 if v_status='vendido' then raise exception 'El producto % ya fue vendido y no admite pedidos',new.name; end if;
 return new;
end; $function$;
drop trigger if exists order_items_require_available_product on public.order_items;
create trigger order_items_require_available_product before insert or update of product_id on public.order_items for each row execute function private.assert_order_item_product_available();
comment on column public.products.sales_status is 'Estado comercial independiente del stock: disponible, reservado o vendido. Los cambios se auditan y el checkout los valida en base de datos.';
commit;
