create or replace function public.set_donation_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create index if not exists gift_aid_declarations_reference_idx
on public.gift_aid_declarations (donation_reference);

create index if not exists payment_transactions_reference_idx
on public.payment_transactions (donation_reference);

do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
