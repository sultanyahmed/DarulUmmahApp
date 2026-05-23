import { createClient } from "npm:@supabase/supabase-js@2";

const giftAidDeclarationText =
  "I am a UK taxpayer and want this donation to be treated as a Gift Aid donation. I understand I must pay enough UK Income Tax or Capital Gains Tax to cover the Gift Aid claimed.";
const defaultPaymentLink = "https://pay.sumup.com/b2c/Q3XVB1B0";
const csvRecipientEmail = "info@dawatul-islam.org.uk";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-donations-admin-token",
  "Access-Control-Allow-Methods": "GET, OPTIONS, POST",
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type DonationStatus = "pending" | "paid" | "failed" | "unmatched" | "refunded";
type DonationRow = {
  id: string;
  donation_reference: string;
  donor_full_name: string;
  donor_email: string;
  donor_home_address: string;
  donor_postcode: string;
  donation_amount: number;
  gift_aid_consent: boolean;
  optional_note: string | null;
  payment_status: DonationStatus;
  sumup_transaction_id: string | null;
  payment_date: string | null;
  payment_amount: number | null;
  sumup_payment_link: string;
  created_at: string;
};
type GiftAidDeclarationRow = {
  donation_reference: string;
  declaration_timestamp: string;
  declaration_text: string;
  consent: boolean;
  hmrc_retention_until: string;
};
type SumUpTransaction = {
  id?: string;
  transaction_id?: string;
  transaction_code?: string;
  amount?: number;
  currency?: string;
  status?: string;
  simple_status?: string;
  timestamp?: string;
  transaction_date?: string;
  local_time?: string;
  user?: string;
  email?: string;
  client_transaction_id?: string;
  foreign_transaction_id?: string;
  reference?: string;
};

type Database = {
  public: {
    Tables: {
      donations: {
        Row: DonationRow;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
      };
      gift_aid_declarations: {
        Row: Record<string, unknown>;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
      };
      payment_transactions: {
        Row: Record<string, unknown>;
        Insert: Record<string, unknown>;
        Update: Record<string, unknown>;
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action") ?? "create";

  try {
    if (request.method === "POST" && action === "create") {
      return await createDonation(request);
    }

    if (action === "sync" && (request.method === "POST" || request.method === "GET")) {
      assertAdmin(request);
      return await syncSumUpTransactions();
    }

    if (action === "gift-aid-csv" && request.method === "GET") {
      assertAdmin(request);
      return await exportGiftAidCsv();
    }

    if (action === "email-monthly-gift-aid-csv" && (request.method === "POST" || request.method === "GET")) {
      assertAdmin(request);
      return await emailMonthlyGiftAidCsv();
    }

    if (action === "month-end" && (request.method === "POST" || request.method === "GET")) {
      assertAdmin(request);
      await syncSumUpTransactions();
      return await emailMonthlyGiftAidCsv();
    }

    return jsonResponse({ error: "Method not allowed." }, 405);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected donation service error.";
    const status = message === "Unauthorised." ? 401 : message.startsWith("Missing ") ? 500 : 400;
    return jsonResponse({ error: message }, status);
  }
});

async function createDonation(request: Request) {
  const body = await readJsonBody(request);
  const fullName = stringValue(body.fullName);
  const email = stringValue(body.email).toLowerCase();
  const homeAddress = stringValue(body.homeAddress);
  const postcode = stringValue(body.postcode).toUpperCase();
  const amount = Number(body.amount);
  const giftAidConsent = Boolean(body.giftAidConsent);
  const optionalNote = stringValue(body.optionalNote);

  if (!fullName || !email || !homeAddress || !postcode || !Number.isFinite(amount) || amount <= 0) {
    throw new Error("Enter full name, email, address, postcode, and a donation amount greater than 0.");
  }
  if (giftAidConsent && (!fullName || !homeAddress || !postcode)) {
    throw new Error("Gift Aid requires full name, home address, postcode, and consent.");
  }

  const supabase = serviceSupabase();
  const donationReference = createDonationReference();
  const paymentLink = Deno.env.get("SUMUP_PAYMENT_LINK") ?? defaultPaymentLink;
  const declarationTimestamp = new Date().toISOString();

  const { data: donation, error: donationError } = await supabase
    .from("donations")
    .insert({
      donation_reference: donationReference,
      donor_full_name: fullName,
      donor_email: email,
      donor_home_address: homeAddress,
      donor_postcode: postcode,
      donation_amount: roundMoney(amount),
      gift_aid_consent: giftAidConsent,
      optional_note: optionalNote || null,
      payment_status: "pending",
      sumup_payment_link: paymentLink,
    })
    .select("id,donation_reference,sumup_payment_link")
    .single();

  if (donationError) throw new Error(donationError.message);

  if (giftAidConsent) {
    const retentionUntil = new Date();
    retentionUntil.setUTCFullYear(retentionUntil.getUTCFullYear() + 6);
    const { error: giftAidError } = await supabase.from("gift_aid_declarations").insert({
      donation_id: donation.id,
      donation_reference: donationReference,
      donor_full_name: fullName,
      donor_home_address: homeAddress,
      donor_postcode: postcode,
      donor_email: email,
      declaration_text: giftAidDeclarationText,
      declaration_timestamp: declarationTimestamp,
      consent: true,
      hmrc_retention_until: retentionUntil.toISOString().slice(0, 10),
    });
    if (giftAidError) throw new Error(giftAidError.message);
  }

  return jsonResponse({
    donationReference,
    declarationTimestamp: giftAidConsent ? declarationTimestamp : null,
    paymentLink: donation.sumup_payment_link,
  }, 201);
}

async function syncSumUpTransactions() {
  const sumupApiKey = requiredEnv("SUMUP_API_KEY");
  const merchantCode = requiredEnv("SUMUP_MERCHANT_CODE");
  const sinceDays = Number(Deno.env.get("SUMUP_SYNC_LOOKBACK_DAYS") ?? "45");
  const changesSince = new Date(Date.now() - Math.max(1, sinceDays) * 24 * 60 * 60 * 1000).toISOString();
  const endpoint = new URL(`https://api.sumup.com/v2.1/merchants/${merchantCode}/transactions/history`);
  endpoint.searchParams.set("order", "descending");
  endpoint.searchParams.set("limit", "100");
  endpoint.searchParams.set("changes_since", changesSince);

  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${sumupApiKey}` },
  });
  if (!response.ok) {
    throw new Error(`SumUp transaction sync failed with HTTP ${response.status}.`);
  }

  const payload = await response.json();
  const transactions = Array.isArray(payload.items) ? payload.items as SumUpTransaction[] : [];
  const supabase = serviceSupabase();
  const { data: pendingDonations, error } = await supabase
    .from("donations")
    .select("*")
    .in("payment_status", ["pending", "unmatched"]);
  if (error) throw new Error(error.message);

  let matched = 0;
  let unmatched = 0;
  for (const transaction of transactions) {
    const status = mapSumUpStatus(transaction);
    const candidate = findDonationMatch(transaction, pendingDonations ?? []);
    if (!candidate) {
      unmatched++;
      await upsertPaymentTransaction(supabase, transaction, null, status);
      continue;
    }
    matched++;
    const paymentDate = transaction.timestamp ?? transaction.transaction_date ?? transaction.local_time ?? new Date().toISOString();
    await supabase
      .from("donations")
      .update({
        payment_status: status,
        sumup_transaction_id: transaction.id ?? transaction.transaction_id ?? transaction.transaction_code ?? null,
        payment_date: paymentDate,
        payment_amount: transaction.amount ?? null,
      })
      .eq("id", candidate.id);
    await upsertPaymentTransaction(supabase, transaction, candidate, status);
  }

  const unmatchedAfterDays = Number(Deno.env.get("DONATION_UNMATCHED_AFTER_DAYS") ?? "2");
  const stalePendingBefore = new Date(
    Date.now() - Math.max(1, unmatchedAfterDays) * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { count: stalePendingMarked } = await supabase
    .from("donations")
    .update({ payment_status: "unmatched" })
    .eq("payment_status", "pending")
    .lt("created_at", stalePendingBefore)
    .select("id", { count: "exact", head: true });

  return jsonResponse({ synced: transactions.length, matched, unmatched, stalePendingMarked }, 200);
}

async function exportGiftAidCsv() {
  const csv = await buildGiftAidCsv();
  return new Response(csv, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gift-aid-paid-donations-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}

async function emailMonthlyGiftAidCsv() {
  const resendApiKey = requiredEnv("RESEND_API_KEY");
  const fromEmail = requiredEnv("GIFT_AID_EMAIL_FROM");
  const csv = await buildGiftAidCsv(previousMonthRange());
  const csvBase64 = bytesToBase64(new TextEncoder().encode(csv));
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [csvRecipientEmail],
      subject: `Darul Ummah Gift Aid CSV - ${previousMonthLabel()}`,
      text: "Attached is the monthly paid Gift Aid donations CSV for HMRC records.",
      attachments: [
        {
          filename: `gift-aid-${previousMonthLabel().toLowerCase().replaceAll(" ", "-")}.csv`,
          content: csvBase64,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`Gift Aid email failed with HTTP ${response.status}.`);
  }
  return jsonResponse({ sent: true, to: csvRecipientEmail }, 200);
}

async function buildGiftAidCsv(range?: { from: string; to: string }) {
  const supabase = serviceSupabase();
  let query = supabase
    .from("donations")
    .select("donor_full_name,donor_home_address,donor_postcode,donor_email,donation_amount,created_at,gift_aid_consent,sumup_transaction_id,donation_reference,payment_status")
    .eq("payment_status", "paid")
    .eq("gift_aid_consent", true)
    .order("created_at", { ascending: true });

  if (range) {
    query = query.gte("created_at", range.from).lt("created_at", range.to);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const donations = (data ?? []) as DonationRow[];
  const references = donations.map((row) => row.donation_reference);
  const declarationByReference = new Map<string, GiftAidDeclarationRow>();

  if (references.length > 0) {
    const { data: declarations, error: declarationError } = await supabase
      .from("gift_aid_declarations")
      .select("donation_reference,declaration_timestamp,declaration_text,consent,hmrc_retention_until")
      .in("donation_reference", references)
      .eq("consent", true);
    if (declarationError) throw new Error(declarationError.message);
    for (const declaration of (declarations ?? []) as GiftAidDeclarationRow[]) {
      declarationByReference.set(declaration.donation_reference, declaration);
    }
  }

  const claimableRows = donations.filter((row) => declarationByReference.has(row.donation_reference));

  const rows = [
    [
      "donor full name",
      "HMRC title",
      "HMRC first name or initial",
      "HMRC last name",
      "address",
      "HMRC house name or number",
      "postcode",
      "email",
      "donation amount",
      "donation date",
      "HMRC donation date DD/MM/YY",
      "HMRC donation amount",
      "Gift Aid consent true/false",
      "declaration timestamp",
      "declaration text",
      "HMRC retention until",
      "SumUp transaction ID",
      "donation reference",
      "payment status",
    ],
    ...claimableRows.map((row) => {
      const nameParts = splitDonorName(row.donor_full_name);
      const declaration = declarationByReference.get(row.donation_reference)!;
      return [
      row.donor_full_name,
      nameParts.title,
      nameParts.firstNameOrInitial,
      nameParts.lastName,
      row.donor_home_address,
      houseNameOrNumber(row.donor_home_address),
      row.donor_postcode,
      row.donor_email,
      row.donation_amount,
      row.created_at,
      formatDateDdMmYy(row.created_at),
      formatMoney(row.donation_amount),
      row.gift_aid_consent,
      declaration.declaration_timestamp,
      declaration.declaration_text,
      declaration.hmrc_retention_until,
      row.sumup_transaction_id,
      row.donation_reference,
      row.payment_status,
    ];
    }),
  ];

  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

async function upsertPaymentTransaction(
  supabase: ReturnType<typeof serviceSupabase>,
  transaction: SumUpTransaction,
  donation: DonationRow | null,
  status: DonationStatus,
) {
  const providerTransactionId = transaction.id ?? transaction.transaction_id ?? transaction.transaction_code;
  if (!providerTransactionId) return;

  await supabase.from("payment_transactions").upsert({
    donation_id: donation?.id ?? null,
    donation_reference: donation?.donation_reference ?? null,
    provider: "sumup",
    provider_transaction_id: providerTransactionId,
    provider_transaction_code: transaction.transaction_code ?? null,
    provider_status: transaction.simple_status ?? transaction.status ?? null,
    matched_status: donation ? status : "unmatched",
    amount: transaction.amount ?? null,
    currency: transaction.currency ?? null,
    transaction_date: transaction.timestamp ?? transaction.transaction_date ?? transaction.local_time ?? null,
    payer_email: transaction.email ?? transaction.user ?? null,
    raw_payload: transaction,
  }, { onConflict: "provider,provider_transaction_id" });
}

function findDonationMatch(transaction: SumUpTransaction, donations: DonationRow[]) {
  const amount = Number(transaction.amount);
  const referenceText = [
    transaction.client_transaction_id,
    transaction.foreign_transaction_id,
    transaction.reference,
    transaction.transaction_code,
  ].filter(Boolean).join(" ").toLowerCase();
  const payerEmail = (transaction.email ?? transaction.user ?? "").toLowerCase();
  const transactionTime = Date.parse(transaction.timestamp ?? transaction.transaction_date ?? transaction.local_time ?? "");

  return donations.find((donation) => {
    const amountMatches = Number.isFinite(amount) && Math.abs(Number(donation.donation_amount) - amount) < 0.01;
    const referenceMatches = referenceText.includes(donation.donation_reference.toLowerCase());
    const emailMatches = payerEmail.length > 0 && payerEmail === donation.donor_email.toLowerCase();
    const donationTime = Date.parse(donation.created_at);
    const dateMatches = Number.isFinite(transactionTime) && Math.abs(transactionTime - donationTime) <= 7 * 24 * 60 * 60 * 1000;
    return amountMatches && (referenceMatches || emailMatches || dateMatches);
  });
}

function mapSumUpStatus(transaction: SumUpTransaction): DonationStatus {
  const status = (transaction.simple_status ?? transaction.status ?? "").toUpperCase();
  if (status.includes("REFUND")) return "refunded";
  if (status.includes("FAIL") || status.includes("CANCEL")) return "failed";
  if (status.includes("SUCCESS") || status.includes("PAID")) return "paid";
  return "unmatched";
}

function serviceSupabase() {
  const supabaseUrl = requiredEnv("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? secretKeyFromJson();
  if (!serviceKey) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY.");
  return createClient<Database>(supabaseUrl, serviceKey);
}

function secretKeyFromJson() {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!raw) return null;
  try {
    return JSON.parse(raw).default as string | undefined ?? null;
  } catch {
    return null;
  }
}

function assertAdmin(request: Request) {
  const expected = requiredEnv("DONATIONS_ADMIN_TOKEN");
  if (request.headers.get("x-donations-admin-token") !== expected) {
    throw new Error("Unauthorised.");
  }
}

async function readJsonBody(request: Request) {
  const raw = await request.text();
  return raw.trim() ? JSON.parse(raw) as Record<string, unknown> : {};
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

function createDonationReference() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const suffix = Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `DU-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${suffix}`;
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function csvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll("\"", "\"\"")}"`;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function previousMonthRange() {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { from: from.toISOString(), to: to.toISOString() };
}

function splitDonorName(fullName: string) {
  const knownTitles = new Set(["mr", "mrs", "miss", "ms", "dr"]);
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const titleCandidate = parts[0]?.replace(".", "").toLowerCase();
  const hasTitle = titleCandidate ? knownTitles.has(titleCandidate) : false;
  const title = hasTitle ? parts.shift()!.replace(".", "").slice(0, 4) : "";
  const lastName = parts.length > 1 ? parts.pop()! : parts[0] ?? fullName.trim();
  const firstNameOrInitial = parts.join(" ") || lastName.slice(0, 1);
  return {
    title,
    firstNameOrInitial: firstNameOrInitial.slice(0, 35),
    lastName: lastName.replaceAll("-", " ").slice(0, 35),
  };
}

function houseNameOrNumber(address: string) {
  const firstLine = address.split(/\r?\n|,/)[0]?.trim() ?? address.trim();
  const match = /^(\d+[A-Za-z]?)\b/.exec(firstLine);
  return (match?.[1] ?? firstLine).slice(0, 40);
}

function formatDateDdMmYy(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${day}/${month}/${year}`;
}

function formatMoney(value: number) {
  return Number(value).toFixed(2);
}

function previousMonthLabel() {
  const range = previousMonthRange();
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(range.from));
}
