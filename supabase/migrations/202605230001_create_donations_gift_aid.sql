create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$ begin
  create type donation_payment_status as enum ('pending', 'paid', 'failed', 'unmatched', 'refunded');
exception
  when duplicate_object then null;
end $$;

create table if not exists public.donations (
  id uuid primary key default gen_random_uuid(),
  donation_reference text not null unique,
  donor_full_name text not null,
  donor_email text not null,
  donor_home_address text not null,
  donor_postcode text not null,
  donation_amount numeric(12, 2) not null check (donation_amount > 0),
  currency text not null default 'GBP' check (currency = 'GBP'),
  gift_aid_consent boolean not null default false,
  optional_note text,
  payment_status donation_payment_status not null default 'pending',
  sumup_transaction_id text,
  payment_date timestamptz,
  payment_amount numeric(12, 2),
  sumup_payment_link text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gift_aid_declarations (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid not null references public.donations(id) on delete cascade,
  donation_reference text not null references public.donations(donation_reference) on delete cascade,
  donor_full_name text not null,
  donor_home_address text not null,
  donor_postcode text not null,
  donor_email text not null,
  declaration_text text not null,
  declaration_timestamp timestamptz not null default now(),
  consent boolean not null,
  hmrc_retention_until date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid references public.donations(id) on delete set null,
  donation_reference text references public.donations(donation_reference) on delete set null,
  provider text not null default 'sumup' check (provider = 'sumup'),
  provider_transaction_id text not null,
  provider_transaction_code text,
  provider_status text,
  matched_status donation_payment_status not null,
  amount numeric(12, 2),
  currency text,
  transaction_date timestamptz,
  payer_email text,
  raw_payload jsonb not null default '{}'::jsonb,
  matched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (provider, provider_transaction_id)
);

create index if not exists donations_reference_idx on public.donations (donation_reference);
create index if not exists donations_status_created_idx on public.donations (payment_status, created_at);
create index if not exists donations_gift_aid_paid_idx on public.donations (gift_aid_consent, payment_status, created_at);
create index if not exists gift_aid_declarations_donation_idx on public.gift_aid_declarations (donation_id);
create index if not exists payment_transactions_donation_idx on public.payment_transactions (donation_id);
create index if not exists payment_transactions_date_idx on public.payment_transactions (transaction_date);

create or replace function public.set_donation_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists donations_set_updated_at on public.donations;
create trigger donations_set_updated_at
before update on public.donations
for each row execute function public.set_donation_updated_at();

alter table public.donations enable row level security;
alter table public.gift_aid_declarations enable row level security;
alter table public.payment_transactions enable row level security;

revoke all on public.donations from anon, authenticated;
revoke all on public.gift_aid_declarations from anon, authenticated;
revoke all on public.payment_transactions from anon, authenticated;
grant select, insert, update, delete on public.donations to service_role;
grant select, insert, update, delete on public.gift_aid_declarations to service_role;
grant select, insert, update, delete on public.payment_transactions to service_role;

drop policy if exists "service role manages donations" on public.donations;
create policy "service role manages donations"
on public.donations
for all
to service_role
using (true)
with check (true);

drop policy if exists "service role manages gift aid declarations" on public.gift_aid_declarations;
create policy "service role manages gift aid declarations"
on public.gift_aid_declarations
for all
to service_role
using (true)
with check (true);

drop policy if exists "service role manages payment transactions" on public.payment_transactions;
create policy "service role manages payment transactions"
on public.payment_transactions
for all
to service_role
using (true)
with check (true);
