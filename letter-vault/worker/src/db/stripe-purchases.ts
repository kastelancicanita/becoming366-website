import { createClient } from "@supabase/supabase-js";
import { generateAccessCode, hashAccessCode, normalizePurchaserEmail } from "../crypto/access-code";
import {
  findEntitlementBySourceOrderRef,
  insertEntitlementExtended,
  isSourceOrderRefConflict,
} from "./vault";
import { rankForStatus, type EmailStatus } from "../email/status";
import {
  findOutboundByIdempotencyKey,
  insertOutboundQueued,
  markOutboundSendResult,
  markOutboundSending,
  type OutboundEmailRow,
} from "./email-store";
import { sendViaResend } from "../email/resend-client";
import {
  buildAccessRecoveryRequestHtml,
  buildAccessRecoveryRequestSubject,
  buildAccessRecoveryRequestText,
} from "../email/templates/access-recovery";
import { buildWelcomeAccessEmail } from "../email/templates/welcome";
import type { Env } from "../env";
import {
  buildRecoveryUiActivateUrl,
  vaultEntryUrl,
} from "../lib/access-recovery-link";
import { buildSafeEntitlementSummary } from "../lib/access-recovery-labels";
import { getAccessPepper } from "../lib/env-secrets";
import { STRIPE_CHECKOUT_SOURCE } from "../lib/stripe-checkout-identity";
import {
  fulfillStripePurchase,
  type StripeEntitlementRow,
  type StripeFulfillmentInput,
  type StripeFulfillmentStore,
  type StripeNoticeStatus,
  type StripePurchaseRow,
} from "../lib/stripe-purchase-fulfillment";
import {
  ACCESS_RECOVERY_TOKEN_TTL_MS,
  fetchRecoverableEntitlementById,
} from "./access-recovery";
import { expiresAtFromNow, hashToken } from "../crypto/management-token";
import { stripeAccessRecoveryIdempotencyKey } from "../lib/idempotency-keys";
import { normalizeEmailLocale, type EmailLocale } from "../lib/email-locale";

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function isUniqueViolation(error: { code?: string | null } | null): boolean {
  return error?.code === "23505";
}

function asPurchase(row: Record<string, unknown>): StripePurchaseRow {
  return {
    id: String(row.id),
    checkout_session_id: String(row.checkout_session_id),
    processing_status: row.processing_status as StripePurchaseRow["processing_status"],
    entitlement_id: row.entitlement_id == null ? null : String(row.entitlement_id),
    price_id: String(row.price_id),
    product_type: String(row.product_type),
    collection_mechanism: String(row.collection_mechanism),
    letters_allowed: Number(row.letters_allowed),
    customer_email: row.customer_email == null ? null : String(row.customer_email),
  };
}

const PURCHASE_COLUMNS =
  "id, checkout_session_id, processing_status, entitlement_id, price_id, product_type, collection_mechanism, letters_allowed, customer_email";

export function createStripePurchaseStore(env: Env): StripeFulfillmentStore {
  return {
    async insertPurchase(row) {
      const { data, error } = await client(env)
        .from("letter_vault_stripe_purchases")
        .insert({
          checkout_session_id: row.checkout_session_id,
          livemode: row.livemode,
          processing_status: "received",
          price_id: row.price_id,
          product_type: row.product_type,
          collection_mechanism: row.collection_mechanism,
          letters_allowed: row.letters_allowed,
          integration_currency: "eur",
          amount_subtotal: row.amount_subtotal,
          amount_total: row.amount_total,
          amount_tax: row.amount_tax,
          presentment_currency: row.presentment_currency,
          presentment_amount: row.presentment_amount,
          customer_email: row.customer_email,
        })
        .select(PURCHASE_COLUMNS)
        .maybeSingle();
      if (isUniqueViolation(error)) return { ok: false, reason: "duplicate" };
      if (error) throw new Error("stripe_purchase_insert_failed");
      if (!data) throw new Error("stripe_purchase_insert_failed");
      return { ok: true, purchase: asPurchase(data as Record<string, unknown>) };
    },

    async getPurchase(checkoutSessionId) {
      const { data, error } = await client(env)
        .from("letter_vault_stripe_purchases")
        .select(PURCHASE_COLUMNS)
        .eq("checkout_session_id", checkoutSessionId)
        .maybeSingle();
      if (error) throw new Error("stripe_purchase_read_failed");
      return data ? asPurchase(data as Record<string, unknown>) : null;
    },

    async insertEvent(row) {
      const { error } = await client(env).from("letter_vault_stripe_events").insert({
        stripe_event_id: row.stripe_event_id,
        purchase_id: row.purchase_id,
        event_type: row.event_type,
        processing_status: "received",
      });
      if (isUniqueViolation(error)) return { ok: false, reason: "duplicate" };
      if (error) throw new Error("stripe_event_insert_failed");
      return { ok: true };
    },

    async markEventFulfilled(stripeEventId) {
      const { error } = await client(env)
        .from("letter_vault_stripe_events")
        .update({
          processing_status: "fulfilled",
          updated_at: new Date().toISOString(),
        })
        .eq("stripe_event_id", stripeEventId)
        .neq("processing_status", "fulfilled");
      if (error) throw new Error("stripe_event_update_failed");
    },

    async insertEntitlement(row) {
      try {
        const inserted = await insertEntitlementExtended(env, {
          source: STRIPE_CHECKOUT_SOURCE,
          external_order_ref: row.external_order_ref,
          access_code_hash: row.access_code_hash,
          purchaser_email: row.purchaser_email,
          status: "active",
          letters_allowed: row.letters_allowed,
          product_type: row.product_type,
          collection_mechanism: row.collection_mechanism,
          display_title: null,
          template_key: null,
          template_config: null,
        });
        return { ok: true, entitlement: toEntitlement(inserted) };
      } catch (err) {
        if (isSourceOrderRefConflict(err)) return { ok: false, reason: "duplicate" };
        throw err;
      }
    },

    async getEntitlement(externalOrderRef) {
      const row = await findEntitlementBySourceOrderRef(
        env,
        STRIPE_CHECKOUT_SOURCE,
        externalOrderRef,
      );
      return row ? toEntitlement(row) : null;
    },

    async linkAndFulfill(checkoutSessionId, entitlementId) {
      const now = new Date().toISOString();
      const { data, error } = await client(env)
        .from("letter_vault_stripe_purchases")
        .update({
          entitlement_id: entitlementId,
          processing_status: "fulfilled",
          fulfilled_at: now,
          updated_at: now,
        })
        .eq("checkout_session_id", checkoutSessionId)
        .in("processing_status", ["received", "failed"])
        .or(`entitlement_id.is.null,entitlement_id.eq.${entitlementId}`)
        .select("id")
        .maybeSingle();
      if (error) throw new Error("stripe_purchase_link_failed");
      if (data) return "fulfilled";
      const current = await this.getPurchase(checkoutSessionId);
      if (current?.processing_status === "fulfilled" && current.entitlement_id === entitlementId) {
        return "already_fulfilled";
      }
      throw new Error("stripe_purchase_link_failed");
    },
  };
}

function toEntitlement(row: {
  id: string;
  purchaser_email: string;
  product_type: string;
  collection_mechanism: string | null;
  letters_allowed: number;
}): StripeEntitlementRow {
  return {
    id: row.id,
    purchaser_email: row.purchaser_email,
    product_type: row.product_type,
    collection_mechanism: row.collection_mechanism,
    letters_allowed: row.letters_allowed,
  };
}

async function sendStripeWelcome(
  env: Env,
  input: {
    entitlementId: string;
    purchaserEmail: string;
    accessCode: string;
    idempotencyKey: string;
    emailLocale?: EmailLocale;
  },
): Promise<"sent" | "failed" | "skipped"> {
  const today = new Date().toISOString().slice(0, 10);
  const { row: outbound, duplicate } = await insertOutboundQueued(env, {
    idempotency_key: input.idempotencyKey,
    recipient_email: input.purchaserEmail,
    delivery_date: today,
    entitlement_ref: input.entitlementId,
    email_type: "welcome",
    provider: "resend",
  });
  if (duplicate || !outbound) return "skipped";

  const locale = normalizeEmailLocale(input.emailLocale);
  const content = buildWelcomeAccessEmail({
    accessCode: input.accessCode,
    vaultEntryUrl: vaultEntryUrl(env),
    locale,
  });
  try {
    await markOutboundSending(env, outbound.id);
    const sendResult = await sendViaResend(env, {
      to: input.purchaserEmail,
      subject: content.subject,
      html: content.html,
      text: content.text,
    });
    await markOutboundSendResult(env, outbound.id, {
      ok: sendResult.ok,
      providerMessageId: sendResult.providerMessageId,
      errorSummary: sendResult.errorSummary,
    });
    return sendResult.ok ? "sent" : "failed";
  } catch {
    await markOutboundSendResult(env, outbound.id, {
      ok: false,
      providerMessageId: null,
      errorSummary: "welcome_send_failed",
    }).catch(() => undefined);
    return "failed";
  }
}

/** Server-side fulfillment. The payment argument must already be a verified paid session. */
export async function fulfillConfirmedStripePurchase(env: Env, input: StripeFulfillmentInput) {
  const pepper = getAccessPepper(env);
  return fulfillStripePurchase(
    {
      store: createStripePurchaseStore(env),
      createAccessCode: generateAccessCode,
      hashAccessCode: (accessCode) => hashAccessCode(pepper, accessCode),
      sendWelcome: (welcome) => sendStripeWelcome(env, welcome),
      readNotice: (idempotencyKey) => readStripeNotice(env, idempotencyKey),
      sendAccessRecovery: (notice) => sendStripeAccessRecovery(env, notice),
    },
    {
      ...input,
      purchaser_email: normalizePurchaserEmail(input.purchaser_email),
    },
  );
}

async function readStripeNotice(
  env: Env,
  idempotencyKey: string,
): Promise<StripeNoticeStatus | null> {
  const row = await findOutboundByIdempotencyKey(env, idempotencyKey);
  if (!row) return null;
  return toNoticeStatus(row.status);
}

function toNoticeStatus(status: EmailStatus): StripeNoticeStatus {
  if (
    status === "queued" ||
    status === "sending" ||
    status === "sent" ||
    status === "delivered"
  ) {
    return status;
  }
  return "failed";
}

/**
 * Sends one access-recovery notice for this Checkout Session.
 * The raw token is derived for the email and stored only as a hash.
 * A duplicate outbound row is resumed; it is not inserted again.
 */
async function sendStripeAccessRecovery(
  env: Env,
  input: {
    entitlementId: string;
    purchaserEmail: string;
    idempotencyKey: string;
    emailLocale?: EmailLocale;
  },
): Promise<StripeNoticeStatus> {
  const locale = normalizeEmailLocale(input.emailLocale);
  const existing = await findOutboundByIdempotencyKey(env, input.idempotencyKey);
  if (existing?.status === "sent" || existing?.status === "delivered") {
    return existing.status;
  }

  const sessionId = sessionIdFromRecoveryKey(input.idempotencyKey);
  if (!sessionId) return "failed";

  const entitlement = await fetchRecoverableEntitlementById(env, input.entitlementId);
  if (
    !entitlement ||
    entitlement.purchaser_email.trim().toLowerCase() !== input.purchaserEmail
  ) {
    return "failed";
  }

  const pepper = getAccessPepper(env);
  const tokenState = await ensureStripeRecoveryToken(
    env,
    pepper,
    input.entitlementId,
    sessionId,
  );
  const stillOpen =
    tokenState === "ready" && (await refreshStripeRecoveryExpiry(env, pepper, sessionId));
  if (!stillOpen) {
    const latest = await findOutboundByIdempotencyKey(env, input.idempotencyKey);
    if (latest?.status === "sent" || latest?.status === "delivered") return latest.status;
    return "failed";
  }

  let outbound = existing;
  if (!outbound) {
    const inserted = await insertOutboundQueued(env, {
      idempotency_key: input.idempotencyKey,
      recipient_email: input.purchaserEmail,
      delivery_date: new Date().toISOString().slice(0, 10),
      entitlement_ref: input.entitlementId,
      email_type: "access_recovery_request",
      provider: "resend",
    });
    outbound =
      inserted.row ?? (await findOutboundByIdempotencyKey(env, input.idempotencyKey));
  }
  if (!outbound) return "failed";
  if (outbound.status === "sent" || outbound.status === "delivered") {
    return outbound.status;
  }

  const claimed = await claimOutboundForSend(env, outbound);
  if (claimed !== "send") return claimed;

  const rawToken = await stripeRecoveryToken(pepper, sessionId);
  const summary = buildSafeEntitlementSummary(entitlement, locale);
  const url = buildRecoveryUiActivateUrl(env, rawToken);
  try {
    const sendResult = await sendViaResend(env, {
      to: input.purchaserEmail,
      subject: buildAccessRecoveryRequestSubject(locale),
      html: buildAccessRecoveryRequestHtml({
        recoveryLinks: [{ summary, url }],
        locale,
      }),
      text: buildAccessRecoveryRequestText({
        recoveryLinks: [{ summary, url }],
        locale,
      }),
    });
    const saved = await markOutboundSendResult(env, outbound.id, {
      ok: sendResult.ok,
      providerMessageId: sendResult.providerMessageId,
      errorSummary: sendResult.errorSummary,
    });
    return toNoticeStatus(saved.status);
  } catch {
    await markOutboundSendResult(env, outbound.id, {
      ok: false,
      providerMessageId: null,
      errorSummary: "access_recovery_send_failed",
    }).catch(() => undefined);
    return "failed";
  }
}

function sessionIdFromRecoveryKey(idempotencyKey: string): string | null {
  const prefix = "ACCESS-RECOVERY-stripe-";
  if (!idempotencyKey.startsWith(prefix)) return null;
  const sessionId = idempotencyKey.slice(prefix.length);
  try {
    return stripeAccessRecoveryIdempotencyKey(sessionId) === idempotencyKey
      ? sessionId
      : null;
  } catch {
    return null;
  }
}

async function ensureStripeRecoveryToken(
  env: Env,
  pepper: string,
  entitlementId: string,
  sessionId: string,
): Promise<"ready" | "used"> {
  const id = await stripeRecoveryTokenId(pepper, sessionId);
  const tokenHash = await hashToken(pepper, await stripeRecoveryToken(pepper, sessionId));
  const existing = await readRecoveryToken(env, id);
  if (existing) return assertRecoveryToken(existing, entitlementId, tokenHash);

  const { error } = await client(env).from("letter_vault_access_recovery_tokens").insert({
    id,
    entitlement_id: entitlementId,
    token_hash: tokenHash,
    expires_at: expiresAtFromNow(ACCESS_RECOVERY_TOKEN_TTL_MS),
  });
  if (error && error.code !== "23505") throw new Error(error.message);

  const stored = await readRecoveryToken(env, id);
  if (!stored) throw new Error("stripe_recovery_token_unreadable");
  return assertRecoveryToken(stored, entitlementId, tokenHash);
}

async function refreshStripeRecoveryExpiry(
  env: Env,
  pepper: string,
  sessionId: string,
): Promise<boolean> {
  const id = await stripeRecoveryTokenId(pepper, sessionId);
  const { data, error } = await client(env)
    .from("letter_vault_access_recovery_tokens")
    .update({ expires_at: expiresAtFromNow(ACCESS_RECOVERY_TOKEN_TTL_MS) })
    .eq("id", id)
    .is("used_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

type StripeRecoveryTokenRow = {
  id: string;
  entitlement_id: string;
  token_hash: string;
  used_at: string | null;
};

async function readRecoveryToken(
  env: Env,
  id: string,
): Promise<StripeRecoveryTokenRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_access_recovery_tokens")
    .select("id, entitlement_id, token_hash, used_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as StripeRecoveryTokenRow | null) ?? null;
}

function assertRecoveryToken(
  row: StripeRecoveryTokenRow,
  entitlementId: string,
  tokenHash: string,
): "ready" | "used" {
  if (row.entitlement_id !== entitlementId || row.token_hash !== tokenHash) {
    throw new Error("stripe_recovery_token_mismatch");
  }
  return row.used_at ? "used" : "ready";
}

async function claimOutboundForSend(
  env: Env,
  row: OutboundEmailRow,
): Promise<"send" | StripeNoticeStatus> {
  if (row.status === "sent" || row.status === "delivered") return row.status;
  const now = new Date().toISOString();
  const { data, error } = await client(env)
    .from("letter_vault_email_outbound")
    .update({
      status: "sending",
      status_rank: rankForStatus("sending"),
      updated_at: now,
    })
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return "send";
  const latest = await findOutboundByIdempotencyKey(env, row.idempotency_key);
  return latest ? toNoticeStatus(latest.status) : "failed";
}

async function hmacBytes(pepper: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message),
  );
  return new Uint8Array(signature);
}

async function stripeRecoveryToken(pepper: string, sessionId: string): Promise<string> {
  return bytesToBase64Url(
    await hmacBytes(pepper, `letter-vault-stripe-access-recovery:v1:${sessionId}`),
  );
}

async function stripeRecoveryTokenId(pepper: string, sessionId: string): Promise<string> {
  return uuidFromBytes(
    await hmacBytes(pepper, `letter-vault-stripe-access-recovery-id:v1:${sessionId}`),
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function uuidFromBytes(bytes: Uint8Array): string {
  const value = bytes.slice(0, 16);
  value[6] = (value[6]! & 0x0f) | 0x40;
  value[8] = (value[8]! & 0x3f) | 0x80;
  const hex = [...value].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
