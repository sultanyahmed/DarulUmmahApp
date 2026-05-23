create extension if not exists pgcrypto;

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

alter table public.gift_aid_declarations
    add column if not exists id uuid default gen_random_uuid(),
    add column if not exists donation_id uuid,
    add column if not exists donation_reference text,
    add column if not exists donor_full_name text,
    add column if not exists donor_home_address text,
    add column if not exists donor_postcode text,
    add column if not exists donor_email text,
    add column if not exists declaration_text text,
    add column if not exists declaration_timestamp timestamptz default now(),
    add column if not exists consent boolean,
    add column if not exists hmrc_retention_until date,
    add column if not exists created_at timestamptz default now();

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conname = 'gift_aid_declarations_pkey'
            and conrelid = 'public.gift_aid_declarations'::regclass
    ) then
        alter table public.gift_aid_declarations
            add constraint gift_aid_declarations_pkey
            primary key (id);
    end if;

    if not exists (
        select 1
        from pg_constraint
        where conname = 'gift_aid_declarations_donation_id_fkey'
            and conrelid = 'public.gift_aid_declarations'::regclass
    ) then
        alter table public.gift_aid_declarations
            add constraint gift_aid_declarations_donation_id_fkey
            foreign key (donation_id)
            references public.donations(id)
            on delete cascade;
    end if;

    if not exists (
        select 1
        from pg_constraint
        where conname = 'gift_aid_declarations_donation_reference_fkey'
            and conrelid = 'public.gift_aid_declarations'::regclass
    ) then
        alter table public.gift_aid_declarations
            add constraint gift_aid_declarations_donation_reference_fkey
            foreign key (donation_reference)
            references public.donations(donation_reference)
            on delete cascade;
    end if;
end $$;

create index if not exists gift_aid_declarations_donation_idx
on public.gift_aid_declarations (donation_id);

create index if not exists gift_aid_declarations_reference_idx
on public.gift_aid_declarations (donation_reference);

alter table public.gift_aid_declarations enable row level security;

revoke all
on table public.gift_aid_declarations
from anon, authenticated;

grant select, insert, update, delete
on table public.gift_aid_declarations
to service_role;

drop policy if exists "service role manages gift aid declarations" on public.gift_aid_declarations;
create policy "service role manages gift aid declarations"
on public.gift_aid_declarations
for all
to service_role
using (true)
with check (true);
