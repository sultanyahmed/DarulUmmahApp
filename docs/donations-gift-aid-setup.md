# Donations and Gift Aid

This app uses SumUp Payment Links for payment collection. The Kotlin app never receives a SumUp API key. It opens the existing SumUp Payment Link first, then sends the donor form and SumUp transaction ID to the Supabase Edge Function for server-side verification before anything is stored.

## Database Schema

Migration: `supabase/migrations/202605230001_create_donations_gift_aid.sql`

Tables:

- `donations`: donor details, unique `donation_reference`, amount, note, Gift Aid consent, SumUp payment link, payment status, SumUp transaction ID, payment date, payment amount.
- `gift_aid_declarations`: declaration text, declaration timestamp, donor name/address/postcode/email, HMRC retention date.
- `payment_transactions`: raw and matched SumUp transaction records for reconciliation.
- pending donations older than `DONATION_UNMATCHED_AFTER_DAYS` are marked `unmatched` during sync and can still be matched by a later sync.

If the Gift Aid table is missing from a Supabase project that already has the donation tables, apply `supabase/migrations/202605230003_ensure_gift_aid_declarations_table.sql`. It creates `public.gift_aid_declarations` with the same migration style as the announcements table, but keeps access restricted to the Edge Function service role because it stores donor addresses and HMRC declaration records.

Payment statuses:

- `pending`
- `paid`
- `failed`
- `unmatched`
- `refunded`

RLS is enabled on all three tables. Public `anon` and `authenticated` table access is revoked; the Edge Function uses the Supabase service role key server-side.

## App Flow

Kotlin files:

- `composeApp/src/commonMain/kotlin/com/example/darulummahapp/App.kt`
- `composeApp/src/commonMain/kotlin/com/example/darulummahapp/Donations.kt`

The Donate tab asks for:

- full name
- email
- home address
- postcode
- donation amount
- Gift Aid consent
- optional note
- SumUp transaction ID after payment

The app does not save donor or Gift Aid details when the donor first taps `Continue to SumUp`. That button only opens the hosted SumUp payment page and schedules a local reminder notification asking the donor to return to the app and enter the SumUp transaction ID from the receipt.

After the donor enters the SumUp transaction ID, the Edge Function retrieves the transaction from SumUp using the server-side `SUMUP_API_KEY`. The donation is saved only if SumUp reports a paid GBP transaction, the amount matches the form, and the payer email matches when SumUp provides one. The successful request stores linked rows across:

- `donations`: paid donation audit row with `sumup_transaction_id`
- `gift_aid_declarations`: Gift Aid row linked by `donation_id` and `donation_reference`, when consent is true
- `payment_transactions`: raw SumUp transaction row linked to the same `donation_id` and `donation_reference`

Validation:

- donation amount must be greater than 0
- full name, email, address, and postcode are required
- Gift Aid requires full name, address, postcode, and consent
- empty donor records are rejected

Gift Aid declaration text:

> I am a UK taxpayer and want this donation to be treated as a Gift Aid donation. I understand I must pay enough UK Income Tax or Capital Gains Tax to cover the Gift Aid claimed.

## Backend Routes

Function: `supabase/functions/donations/index.ts`

Create donation:

```bash
POST /functions/v1/donations?action=create
```

This endpoint should be called only after payment has been completed and the donor has entered the SumUp transaction ID. It verifies the transaction with SumUp before storing the donation audit row, linked payment transaction row, and, when consent is true, the Gift Aid declaration row needed for HMRC records.

Manual SumUp sync:

```bash
POST /functions/v1/donations?action=sync
x-donations-admin-token: <DONATIONS_ADMIN_TOKEN>
```

Gift Aid CSV export:

```bash
GET /functions/v1/donations?action=gift-aid-csv
x-donations-admin-token: <DONATIONS_ADMIN_TOKEN>
```

Monthly Gift Aid CSV email:

```bash
POST /functions/v1/donations?action=email-monthly-gift-aid-csv
x-donations-admin-token: <DONATIONS_ADMIN_TOKEN>
```

Automated month-end sync and email:

```bash
POST /functions/v1/donations?action=month-end
x-donations-admin-token: <DONATIONS_ADMIN_TOKEN>
```

The CSV export includes only paid donations with Gift Aid consent and a stored declaration. Each monthly file is capped at 1,000 rows to match the HMRC Charities Online Gift Aid schedule limit.

CSV columns:

- HMRC title
- HMRC first name or initial
- HMRC last name
- HMRC house name or number
- HMRC postcode
- HMRC donation date DD/MM/YY
- HMRC donation amount
- donor full name
- address
- email
- donation amount
- payment date
- Gift Aid consent true/false
- declaration timestamp
- declaration text
- HMRC retention until
- SumUp transaction ID
- donation reference
- payment status

The export filters to paid donations with Gift Aid consent and a stored Gift Aid declaration. It includes the required HMRC schedule fields first, then keeps donor email, declaration, SumUp transaction, donation reference, and payment status audit fields in the same CSV. The donation date is taken from `payment_date` so the HMRC schedule reflects when the verified SumUp payment was made.

## Supabase Queries

Paid Gift Aid donations:

```sql
select
  donor_full_name,
  donor_home_address,
  donor_postcode,
  donor_email,
  donation_amount,
  created_at as donation_date,
  gift_aid_consent,
  sumup_transaction_id,
  donation_reference,
  payment_status
from public.donations
where payment_status = 'paid'
  and gift_aid_consent = true
order by created_at;
```

Unmatched payment transactions:

```sql
select *
from public.payment_transactions
where matched_status = 'unmatched'
order by transaction_date desc nulls last;
```

Pending donations:

```sql
select *
from public.donations
where payment_status in ('pending', 'unmatched')
order by created_at desc;
```

## Setup Steps

1. Rotate the SumUp API key that was shared in chat, then create a new SumUp API key with `transactions.history` access.
2. Copy `.env.example` to a private `.env` file and fill in real values locally only.
3. Set Supabase Edge Function secrets:

```bash
supabase secrets set --env-file .env
```

4. Apply the migration:

```bash
supabase db push
```

5. Deploy the Edge Function:

```bash
supabase functions deploy donations
```

6. Configure the Kotlin app with only the Supabase URL and publishable key. Do not add SumUp keys or service role keys to Android, iOS, GitHub, or `local.properties`.
7. Store the cron secrets in Supabase Vault. These names are used by `supabase/migrations/202605230002_schedule_donation_jobs.sql`:

```sql
select vault.create_secret('https://your-project-ref.supabase.co', 'project_url');
select vault.create_secret('sb_publishable_your_publishable_key', 'publishable_key');
select vault.create_secret('same_value_as_DONATIONS_ADMIN_TOKEN', 'donations_admin_token');
```

8. Apply `supabase/migrations/202605230002_schedule_donation_jobs.sql` to schedule:

- hourly SumUp transaction sync
- Gift Aid CSV email to `info@dawatul-islam.org.uk` at 18:00 Europe/London on the last day of every month

The month-end job calls the backend with `action=month-end`, which syncs SumUp transactions first and then emails the paid Gift Aid CSV.

HMRC Gift Aid records should be retained for 6 years after the most recent donation claimed. The schema stores `hmrc_retention_until` on each declaration to support this.
