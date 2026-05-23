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
type VerifiedDonationInput = {
  fullName: string;
  email: string;
  homeAddress: string;
  postcode: string;
  amount: number;
  giftAidConsent: boolean;
  optionalNote: string;
  sumUpTransactionId: string;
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
  const input: VerifiedDonationInput = {
    fullName: stringValue(body.fullName),
    email: stringValue(body.email).toLowerCase(),
    homeAddress: stringValue(body.homeAddress),
    postcode: stringValue(body.postcode).toUpperCase(),
    amount: Number(body.amount),
    giftAidConsent: Boolean(body.giftAidConsent),
    optionalNote: stringValue(body.optionalNote),
    sumUpTransactionId: stringValue(body.sumUpTransactionId),
  };

  if (!input.fullName || !input.email || !input.homeAddress || !input.postcode || !Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("Enter full name, email, address, postcode, and a donation amount greater than 0.");
  }
  if (input.giftAidConsent && (!input.fullName || !input.homeAddress || !input.postcode)) {
    throw new Error("Gift Aid requires full name, home address, postcode, and consent.");
  }
  if (!input.sumUpTransactionId) {
    throw new Error("Enter the SumUp transaction ID from the payment receipt.");
  }

  const supabase = serviceSupabase();
  const transaction = await retrieveSumUpTransaction(input.sumUpTransactionId);
  verifyDonationMatchesTransaction(input, transaction);
  const providerTransactionId = providerTransactionIdentifier(transaction);
  if (!providerTransactionId) {
    throw new Error("SumUp did not return a usable transaction ID.");
  }

  const { data: existingTransaction, error: existingTransactionError } = await supabase
    .from("payment_transactions")
    .select("donation_id,donation_reference")
    .eq("provider", "sumup")
    .eq("provider_transaction_id", providerTransactionId)
    .maybeSingle();
  if (existingTransactionError) throw new Error(existingTransactionError.message);
  if (existingTransaction?.donation_id || existingTransaction?.donation_reference) {
    throw new Error("This SumUp transaction has already been linked to a donation.");
  }

  const donationReference = createDonationReference();
  const paymentLink = Deno.env.get("SUMUP_PAYMENT_LINK") ?? defaultPaymentLink;
  const declarationTimestamp = new Date().toISOString();

  const { data: donation, error: donationError } = await supabase
    .from("donations")
    .insert({
      donation_reference: donationReference,
      donor_full_name: input.fullName,
      donor_email: input.email,
      donor_home_address: input.homeAddress,
      donor_postcode: input.postcode,
      donation_amount: roundMoney(input.amount),
      gift_aid_consent: input.giftAidConsent,
      optional_note: input.optionalNote || null,
      payment_status: "paid",
      sumup_transaction_id: providerTransactionId,
      payment_date: transaction.timestamp ?? transaction.transaction_date ?? transaction.local_time ?? new Date().toISOString(),
      payment_amount: transactionAmount(transaction),
      sumup_payment_link: paymentLink,
    })
    .select("id,donation_reference,sumup_payment_link")
    .single();

  if (donationError) throw new Error(donationError.message);

  try {
    if (input.giftAidConsent) {
      const retentionUntil = new Date();
      retentionUntil.setUTCFullYear(retentionUntil.getUTCFullYear() + 6);
      const { error: giftAidError } = await supabase.from("gift_aid_declarations").insert({
        donation_id: donation.id,
        donation_reference: donationReference,
        donor_full_name: input.fullName,
        donor_home_address: input.homeAddress,
        donor_postcode: input.postcode,
        donor_email: input.email,
        declaration_text: giftAidDeclarationText,
        declaration_timestamp: declarationTimestamp,
        consent: true,
        hmrc_retention_until: retentionUntil.toISOString().slice(0, 10),
      });
      if (giftAidError) throw new Error(giftAidError.message);
    }
    await upsertPaymentTransaction(supabase, transaction, {
      id: donation.id,
      donation_reference: donationReference,
      donor_full_name: input.fullName,
      donor_email: input.email,
      donor_home_address: input.homeAddress,
      donor_postcode: input.postcode,
      donation_amount: roundMoney(input.amount),
      gift_aid_consent: input.giftAidConsent,
      optional_note: input.optionalNote || null,
      payment_status: "paid",
      sumup_transaction_id: providerTransactionId,
      payment_date: transaction.timestamp ?? transaction.transaction_date ?? transaction.local_time ?? null,
      payment_amount: transactionAmount(transaction),
      sumup_payment_link: donation.sumup_payment_link,
      created_at: new Date().toISOString(),
    }, "paid");
  } catch (error) {
    await supabase.from("donations").delete().eq("id", donation.id);
    throw error;
  }

  return jsonResponse({
    donationReference,
    declarationTimestamp: input.giftAidConsent ? declarationTimestamp : null,
    paymentLink: donation.sumup_payment_link,
    sumUpTransactionId: providerTransactionId,
  }, 201);
}

async function retrieveSumUpTransaction(transactionId: string) {
  const sumupApiKey = requiredEnv("SUMUP_API_KEY");
  const endpoint = new URL("https://api.sumup.com/v0.1/me/transactions");
  const parameterName = looksLikeUuid(transactionId) ? "id" : "transaction_code";
  endpoint.searchParams.set(parameterName, transactionId);

  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${sumupApiKey}` },
  });
  if (!response.ok) {
    throw new Error(`Could not verify SumUp transaction. SumUp returned HTTP ${response.status}.`);
  }
  return await response.json() as SumUpTransaction;
}

function verifyDonationMatchesTransaction(input: VerifiedDonationInput, transaction: SumUpTransaction) {
  const status = mapSumUpStatus(transaction);
  if (status !== "paid") {
    throw new Error("The SumUp transaction is not marked as paid.");
  }

  const verifiedAmount = transactionAmount(transaction);
  if (verifiedAmount == null || Math.abs(verifiedAmount - roundMoney(input.amount)) >= 0.01) {
    throw new Error("The SumUp transaction amount does not match the donation amount.");
  }

  const currency = (transaction.currency ?? "GBP").toUpperCase();
  if (currency !== "GBP") {
    throw new Error("The SumUp transaction currency must be GBP.");
  }

  const payerEmail = (transaction.email ?? transaction.user ?? "").trim().toLowerCase();
  if (payerEmail && payerEmail !== input.email) {
    throw new Error("The SumUp transaction email does not match the donation email.");
  }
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
  const { data: stalePendingRows, error: stalePendingError } = await supabase
    .from("donations")
    .update({ payment_status: "unmatched" })
    .eq("payment_status", "pending")
    .lt("created_at", stalePendingBefore)
    .select("id");
  if (stalePendingError) throw new Error(stalePendingError.message);

  return jsonResponse({ synced: transactions.length, matched, unmatched, stalePendingMarked: stalePendingRows?.length ?? 0 }, 200);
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
      subject: `Darul Ummah HMRC Gift Aid CSV - ${previousMonthLabel()}`,
      text: "Attached is the monthly paid Gift Aid donations CSV for HMRC records. It includes the HMRC schedule fields plus app audit references.",
      attachments: [
        {
          filename: `hmrc-gift-aid-${previousMonthLabel().toLowerCase().replaceAll(" ", "-")}.csv`,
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
    .select("donor_full_name,donor_home_address,donor_postcode,donor_email,donation_amount,created_at,payment_date,gift_aid_consent,sumup_transaction_id,donation_reference,payment_status")
    .eq("payment_status", "paid")
    .eq("gift_aid_consent", true)
    .order("payment_date", { ascending: true, nullsFirst: false })
    .limit(1000);

  if (range) {
    query = query.gte("payment_date", range.from).lt("payment_date", range.to);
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
      "HMRC title",
      "HMRC first name or initial",
      "HMRC last name",
      "HMRC house name or number",
      "HMRC postcode",
      "HMRC donation date DD/MM/YY",
      "HMRC donation amount",
      "donor full name",
      "address",
      "email",
      "donation amount",
      "payment date",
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
      const donationDate = row.payment_date ?? row.created_at;
      return [
      nameParts.title,
      nameParts.firstNameOrInitial,
      nameParts.lastName,
      houseNameOrNumber(row.donor_home_address),
      formatPostcode(row.donor_postcode),
      formatDateDdMmYy(donationDate),
      formatMoney(row.donation_amount),
      row.donor_full_name,
      row.donor_home_address,
      row.donor_email,
      formatMoney(row.donation_amount),
      donationDate,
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
  const providerTransactionId = providerTransactionIdentifier(transaction);
  if (!providerTransactionId) return;

  const { error } = await supabase.from("payment_transactions").upsert({
    donation_id: donation?.id ?? null,
    donation_reference: donation?.donation_reference ?? null,
    provider: "sumup",
    provider_transaction_id: providerTransactionId,
    provider_transaction_code: transaction.transaction_code ?? null,
    provider_status: transaction.simple_status ?? transaction.status ?? null,
    matched_status: donation ? status : "unmatched",
    amount: transactionAmount(transaction),
    currency: transaction.currency ?? null,
    transaction_date: transaction.timestamp ?? transaction.transaction_date ?? transaction.local_time ?? null,
    payer_email: transaction.email ?? transaction.user ?? null,
    raw_payload: transaction,
  }, { onConflict: "provider,provider_transaction_id" });
  if (error) throw new Error(error.message);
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

function providerTransactionIdentifier(transaction: SumUpTransaction) {
  return transaction.id ?? transaction.transaction_id ?? transaction.transaction_code ?? null;
}

function transactionAmount(transaction: SumUpTransaction) {
  const amount = Number(transaction.amount);
  return Number.isFinite(amount) ? roundMoney(amount) : null;
}

function looksLikeUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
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
  return createClient(supabaseUrl, serviceKey);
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

function formatPostcode(postcode: string) {
  const compact = postcode.toUpperCase().replace(/\s+/g, "");
  if (compact === "X") return "X";
  if (compact.length <= 3) return compact;
  return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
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
