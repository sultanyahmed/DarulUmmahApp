create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('sync-sumup-donations-hourly')
where exists (
  select 1 from cron.job where jobname = 'sync-sumup-donations-hourly'
);

select cron.unschedule('email-gift-aid-csv-month-end')
where exists (
  select 1 from cron.job where jobname = 'email-gift-aid-csv-month-end'
);

select cron.schedule(
  'sync-sumup-donations-hourly',
  '0 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/donations?action=sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'x-donations-admin-token', (select decrypted_secret from vault.decrypted_secrets where name = 'donations_admin_token')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'email-gift-aid-csv-month-end',
  '0 18 28-31 * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/donations?action=month-end',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'x-donations-admin-token', (select decrypted_secret from vault.decrypted_secrets where name = 'donations_admin_token')
    ),
    body := '{}'::jsonb
  )
  where ((now() at time zone 'Europe/London')::date + 1) =
    (date_trunc('month', (now() at time zone 'Europe/London')::date) + interval '1 month')::date;
  $$
);
