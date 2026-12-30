begin;

do $$
declare
  required text[] := array[
    'referrer_id','referrer_role','referral_code',
    'referral_started_at','referral_attributed_at','referral_expires_at'
  ];
  missing text[];
begin
  select array_agg(column_name)
    into missing
  from unnest(required) as column_name
  where not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='orders'
      and information_schema.columns.column_name = column_name
  );
  if missing is not null then
    raise exception 'Missing referral columns: %', missing;
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname='public' and tablename='orders'
      and indexname='orders_referrer_created_at_idx'
  ) then
    raise exception 'Referral reporting index is missing';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid='public.orders'::regclass
      and conname='orders_referrer_role_check'
  ) then
    raise exception 'Referral role constraint is missing';
  end if;
end
$$;

rollback;
