alter table public.announcements
    add column if not exists start_date text,
    add column if not exists start_time text,
    add column if not exists start_at timestamptz,
    add column if not exists link_url text,
    add column if not exists phone_numbers text[];

update public.announcements
set
    start_date = coalesce(start_date, event_date),
    start_time = coalesce(start_time, event_time),
    start_at = coalesce(start_at, expires_at),
    phone_numbers = coalesce(phone_numbers, '{}'::text[])
where
    start_date is null
    or start_time is null
    or start_at is null
    or phone_numbers is null;

alter table public.announcements
    alter column start_date set not null,
    alter column start_time set not null,
    alter column start_at set not null,
    alter column phone_numbers set default '{}'::text[],
    alter column phone_numbers set not null;

grant select
on table public.announcements
to anon, authenticated;

grant select, insert, update, delete
on table public.announcements
to service_role;

comment on column public.announcements.link_url is
    'Optional public HTTP or HTTPS link attached to an announcement.';

comment on column public.announcements.phone_numbers is
    'Optional public phone numbers attached to an announcement.';
