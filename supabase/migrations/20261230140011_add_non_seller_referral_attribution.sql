-- Referral attribution for non-selling registered users.
-- Seller commission attribution continues to use orders.seller_id/seller_code.
begin;

alter table public.orders
  add column if not exists referrer_id uuid references public.profiles(id) on delete set null,
  add column if not exists referrer_role text,
  add column if not exists referral_code text,
  add column if not exists referral_started_at timestamptz,
  add column if not exists referral_attributed_at timestamptz,
  add column if not exists referral_expires_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_referrer_role_check'
  ) then
    alter table public.orders
      add constraint orders_referrer_role_check
      check (referrer_role is null or referrer_role in ('pending', 'customer', 'admin'));
  end if;
end
$$;

create index if not exists orders_referrer_created_at_idx
  on public.orders (referrer_id, created_at desc)
  where referrer_id is not null;

comment on column public.orders.referrer_id is
  'Registered non-seller who referred the customer; separate from seller_id and seller commission.';
comment on column public.orders.referrer_role is
  'Role snapshot for non-seller referral attribution (customer or admin).';
comment on column public.orders.referral_expires_at is
  'Expiry of the signed 30-day referral attribution window.';

commit;
