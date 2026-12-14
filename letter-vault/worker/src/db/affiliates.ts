import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Env } from "../env";
import { getVaultEnvironment, hasSupabaseConfig } from "../env";
import { normalizeAffiliateCode } from "../lib/affiliate-attribution";
import {
  AFFILIATE_PAYOUT_HOLD_DAYS,
  AFFILIATE_TERMS_VERSION,
  affiliateTermsVersion,
  calculateCommission,
  commissionPayable,
  commissionStatusAfterDispute,
  payoutMeetsMinimum,
  resolveCumulativeRefund,
  sameNormalizedEmail,
  type CommissionStatus,
  type PayoutReason,
} from "../lib/affiliate-commission";

export type AffiliateCommissionRow = {
  id: string;
  affiliateId: string;
  purchaseId: string;
  checkoutSessionId: string;
  paymentIntentId: string | null;
  amountTotalCents: number;
  amountTaxCents: number | null;
  status: CommissionStatus;
  baseCents: number | null;
  commissionCents: number | null;
  originalCommissionCents: number | null;
  refundAmountCents: number | null;
  preparedPayoutId: string | null;
  createdAtMs: number;
};

export type AffiliateStatus = "pending" | "active" | "paused" | "terminated";

export type AffiliateRecord = {
  id: string;
  code: string;
  displayName: string;
  contactEmail: string;
  status: AffiliateStatus;
  locale: "en" | "hr";
};

export type TermsAcceptance = {
  id: string;
  affiliateId: string;
  termsVersion: string;
  locale: "en" | "hr";
  acceptedAtMs: number;
};

export type AffiliateAdjustment = {
  id: string;
  commissionId: string;
  kind: "refund_reduction" | "refund_void" | "refund_unresolved" | "dispute_lost";
  cumulativeRefundCents: number | null;
  originalCommissionCents: number | null;
  remainingCommissionCents: number | null;
};

export type AffiliatePayout = {
  id: string;
  affiliateId: string;
  amountCents: number;
  commissionIds: string[];
  reason: PayoutReason;
  status: "prepared" | "executed" | "cancelled";
  executedAtMs: number | null;
};

export type AffiliateStore = {
  isActiveCode(code: string): Promise<boolean>;
  createPartner(input: {
    code: string;
    displayName: string;
    contactEmail: string;
    locale: "en" | "hr";
  }): Promise<{ ok: true; partner: AffiliateRecord } | { ok: false; reason: "duplicate" | "invalid" }>;
  listPartners(): Promise<AffiliateRecord[]>;
  findPartnerByEmail(email: string): Promise<AffiliateRecord | null>;
  acceptTerms(input: {
    affiliateId: string;
    locale: "en" | "hr";
    acceptedAtMs: number;
    termsVersion?: string;
  }): Promise<{ ok: true; acceptance: TermsAcceptance } | { ok: false; reason: "not_found" | "invalid" }>;
  termsForAffiliate(affiliateId: string): Promise<TermsAcceptance[]>;
  saveLoginToken(input: { affiliateId: string; tokenHash: string; expiresAtMs: number }): Promise<void>;
  consumeLoginToken(tokenHash: string, nowMs: number): Promise<string | null>;
  saveSession(input: { affiliateId: string; tokenHash: string; expiresAtMs: number }): Promise<void>;
  affiliateIdForSession(tokenHash: string, nowMs: number): Promise<string | null>;
  revokeSession(tokenHash: string): Promise<void>;
  setPartnerStatus(input: {
    id: string;
    status: AffiliateStatus;
  }): Promise<{ ok: true; partner: AffiliateRecord } | { ok: false; reason: "not_found" | "invalid" | "terms_required" }>;
  commissionsForAffiliate(affiliateId: string): Promise<AffiliateCommissionRow[]>;
  recordCheckout(input: {
    affiliateCode: string | null;
    checkoutSessionId: string;
    purchaseId: string;
    paymentIntentId: string | null;
    amountTotalCents: number | null;
    amountTaxCents: number | null;
    customerEmail?: string | null;
  }): Promise<"skipped" | "inserted" | "duplicate" | "self">;
  findPurchaseId(checkoutSessionId: string): Promise<string | null>;
  applyRefund(input: { paymentIntentId: string; refundCents: number }): Promise<"updated" | "missing">;
  applyDispute(input: {
    paymentIntentId: string;
    outcome: "opened" | "won" | "lost";
  }): Promise<"updated" | "missing">;
  preparePayout(input: {
    affiliateId: string;
    commissionIds: string[];
    amountCents: number;
    reason: PayoutReason;
    note: string | null;
    nowMs: number;
    detailsConfirmed: boolean;
  }): Promise<{ ok: true; payoutId: string; commissionIds: string[] } | { ok: false; reason: "rejected" | "below_minimum" }>;
  executePayout(input: {
    payoutId: string;
    bankTransferConfirmed: boolean;
    nowMs: number;
  }): Promise<{ ok: true; payoutId: string; amountCents: number } | { ok: false; reason: "rejected" }>;
  releasePayout(input: { payoutId: string }): Promise<{ ok: true } | { ok: false; reason: "rejected" }>;
};

function client(env: Env): SupabaseClient {
  if (!hasSupabaseConfig(env)) throw new Error("supabase_not_configured");
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function uniqueViolation(error: { code?: string | null } | null): boolean {
  return error?.code === "23505";
}

export function createSupabaseAffiliateStore(env: Env): AffiliateStore {
  const sb = () => client(env);
  const termsVersion = affiliateTermsVersion(getVaultEnvironment(env));
  return {
    async isActiveCode(code) {
      const normalized = normalizeAffiliateCode(code);
      if (!normalized) return false;
      const { data, error } = await sb()
        .from("letter_vault_affiliates")
        .select("id")
        .eq("code", normalized)
        .eq("status", "active")
        .maybeSingle();
      if (error) throw new Error("affiliate_lookup_failed");
      if (!data) return false;
      return hasCurrentTerms(sb(), String(data.id), termsVersion);
    },
    async createPartner(input) {
      const code = normalizeAffiliateCode(input.code);
      if (!code || input.displayName.trim() === "" || !input.contactEmail.includes("@")) {
        return { ok: false, reason: "invalid" };
      }
      const { data, error } = await sb()
        .from("letter_vault_affiliates")
        .insert({
          code,
          display_name: input.displayName.trim(),
          contact_email: input.contactEmail.trim().toLowerCase(),
          status: "pending",
          locale: input.locale,
        })
        .select("id, code, display_name, contact_email, status, locale")
        .maybeSingle();
      if (uniqueViolation(error)) return { ok: false, reason: "duplicate" };
      if (error || !data) throw new Error("affiliate_create_failed");
      return { ok: true, partner: mapPartner(data as Record<string, unknown>) };
    },
    async listPartners() {
      const { data, error } = await sb()
        .from("letter_vault_affiliates")
        .select("id, code, display_name, contact_email, status, locale")
        .order("created_at", { ascending: true });
      if (error) throw new Error("affiliate_list_failed");
      return (data ?? []).map((row) => mapPartner(row as Record<string, unknown>));
    },
    async findPartnerByEmail(email) {
      const { data, error } = await sb()
        .from("letter_vault_affiliates")
        .select("id, code, display_name, contact_email, status, locale")
        .eq("contact_email", email.trim().toLowerCase())
        .in("status", ["pending", "active"])
        .maybeSingle();
      if (error) throw new Error("affiliate_lookup_failed");
      return data ? mapPartner(data as Record<string, unknown>) : null;
    },
    async acceptTerms(input) {
      const version = (input.termsVersion ?? termsVersion).trim();
      if (input.affiliateId.trim() === "" || (input.locale !== "en" && input.locale !== "hr") || version === "") {
        return { ok: false, reason: "invalid" };
      }
      const existing = await sb()
        .from("letter_vault_affiliate_terms_acceptances")
        .select("id, affiliate_id, terms_version, locale, accepted_at")
        .eq("affiliate_id", input.affiliateId)
        .eq("terms_version", version)
        .maybeSingle();
      if (existing.error) throw new Error("affiliate_terms_failed");
      if (existing.data) return { ok: true, acceptance: mapAcceptance(existing.data as Record<string, unknown>) };
      const { data: partner, error: partnerError } = await sb()
        .from("letter_vault_affiliates")
        .select("id")
        .eq("id", input.affiliateId)
        .maybeSingle();
      if (partnerError) throw new Error("affiliate_terms_failed");
      if (!partner) return { ok: false, reason: "not_found" };
      const { data, error } = await sb()
        .from("letter_vault_affiliate_terms_acceptances")
        .insert({
          affiliate_id: input.affiliateId,
          terms_version: version,
          locale: input.locale,
          accepted_at: new Date(input.acceptedAtMs).toISOString(),
        })
        .select("id, affiliate_id, terms_version, locale, accepted_at")
        .maybeSingle();
      if (uniqueViolation(error)) {
        const again = await sb()
          .from("letter_vault_affiliate_terms_acceptances")
          .select("id, affiliate_id, terms_version, locale, accepted_at")
          .eq("affiliate_id", input.affiliateId)
          .eq("terms_version", version)
          .maybeSingle();
        if (again.error || !again.data) throw new Error("affiliate_terms_failed");
        return { ok: true, acceptance: mapAcceptance(again.data as Record<string, unknown>) };
      }
      if (error || !data) throw new Error("affiliate_terms_failed");
      return { ok: true, acceptance: mapAcceptance(data as Record<string, unknown>) };
    },
    async termsForAffiliate(affiliateId) {
      const { data, error } = await sb()
        .from("letter_vault_affiliate_terms_acceptances")
        .select("id, affiliate_id, terms_version, locale, accepted_at")
        .eq("affiliate_id", affiliateId)
        .order("accepted_at", { ascending: true });
      if (error) throw new Error("affiliate_terms_failed");
      return (data ?? []).map((row) => mapAcceptance(row as Record<string, unknown>));
    },
    async saveLoginToken(input) {
      const { error } = await sb().from("letter_vault_affiliate_login_tokens").insert({
        affiliate_id: input.affiliateId,
        token_hash: input.tokenHash,
        expires_at: new Date(input.expiresAtMs).toISOString(),
      });
      if (error) throw new Error("affiliate_login_failed");
    },
    async consumeLoginToken(tokenHash, nowMs) {
      const { data, error } = await sb()
        .from("letter_vault_affiliate_login_tokens")
        .select("id, affiliate_id, expires_at, used_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (error) throw new Error("affiliate_login_failed");
      if (!data || data.used_at) return null;
      if (new Date(String(data.expires_at)).getTime() < nowMs) return null;
      const { error: updateError } = await sb()
        .from("letter_vault_affiliate_login_tokens")
        .update({ used_at: new Date(nowMs).toISOString() })
        .eq("id", data.id)
        .is("used_at", null);
      if (updateError) throw new Error("affiliate_login_failed");
      return String(data.affiliate_id);
    },
    async saveSession(input) {
      const { error } = await sb().from("letter_vault_affiliate_sessions").insert({
        affiliate_id: input.affiliateId,
        token_hash: input.tokenHash,
        expires_at: new Date(input.expiresAtMs).toISOString(),
      });
      if (error) throw new Error("affiliate_session_failed");
    },
    async affiliateIdForSession(tokenHash, nowMs) {
      const { data, error } = await sb()
        .from("letter_vault_affiliate_sessions")
        .select("affiliate_id, expires_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (error) throw new Error("affiliate_session_failed");
      if (!data) return null;
      if (new Date(String(data.expires_at)).getTime() < nowMs) return null;
      const { data: partner, error: partnerError } = await sb()
        .from("letter_vault_affiliates")
        .select("status")
        .eq("id", data.affiliate_id)
        .maybeSingle();
      if (partnerError) throw new Error("affiliate_session_failed");
      if (!partner || (partner.status !== "active" && partner.status !== "pending")) return null;
      return String(data.affiliate_id);
    },
    async revokeSession(tokenHash) {
      const { error } = await sb()
        .from("letter_vault_affiliate_sessions")
        .update({ expires_at: new Date(0).toISOString() })
        .eq("token_hash", tokenHash);
      if (error) throw new Error("affiliate_session_failed");
    },
    async setPartnerStatus(input) {
      const id = input.id.trim();
      if (id === "" || !isPartnerStatus(input.status)) return { ok: false, reason: "invalid" };
      const { data, error } = await sb()
        .from("letter_vault_affiliates")
        .select("id, code, display_name, contact_email, status, locale")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("affiliate_status_failed");
      if (!data) return { ok: false, reason: "not_found" };
      const current = mapPartner(data as Record<string, unknown>);
      if (current.status !== input.status) {
        if (!statusTransitionAllowed(current.status, input.status)) return { ok: false, reason: "invalid" };
        if (input.status === "active" && !(await hasCurrentTerms(sb(), id, termsVersion))) {
          return { ok: false, reason: "terms_required" };
        }
        const { error: updateError } = await sb()
          .from("letter_vault_affiliates")
          .update({ status: input.status, updated_at: new Date().toISOString() })
          .eq("id", id)
          .eq("status", current.status);
        if (updateError) throw new Error("affiliate_status_failed");
        current.status = input.status;
      }
      if (input.status === "paused" || input.status === "terminated") {
        const { error: sessionError } = await sb()
          .from("letter_vault_affiliate_sessions")
          .update({ expires_at: new Date(0).toISOString() })
          .eq("affiliate_id", id);
        if (sessionError) throw new Error("affiliate_session_failed");
      }
      return { ok: true, partner: current };
    },
    async commissionsForAffiliate(affiliateId) {
      const { data, error } = await sb()
        .from("letter_vault_affiliate_commissions")
        .select(
          "id, affiliate_id, purchase_id, checkout_session_id, payment_intent_id, amount_total_cents, amount_tax_cents, status, commission_base_cents, commission_cents, original_commission_cents, refund_amount_cents, prepared_payout_id, created_at",
        )
        .eq("affiliate_id", affiliateId)
        .order("created_at", { ascending: false });
      if (error) throw new Error("affiliate_commission_read_failed");
      return (data ?? []).map((row) => mapCommission(row as Record<string, unknown>));
    },
    async findPurchaseId(checkoutSessionId) {
      const { data, error } = await sb()
        .from("letter_vault_stripe_purchases")
        .select("id")
        .eq("checkout_session_id", checkoutSessionId)
        .maybeSingle();
      if (error) throw new Error("affiliate_purchase_lookup_failed");
      return data ? String(data.id) : null;
    },
    async recordCheckout(input) {
      const code = normalizeAffiliateCode(input.affiliateCode);
      if (!code || input.amountTotalCents == null) return "skipped";
      if (!(await this.isActiveCode(code))) return "skipped";
      const { data: partner, error: partnerError } = await sb()
        .from("letter_vault_affiliates")
        .select("id, contact_email")
        .eq("code", code)
        .eq("status", "active")
        .maybeSingle();
      if (partnerError || !partner) throw new Error("affiliate_lookup_failed");
      if (sameNormalizedEmail(input.customerEmail, String(partner.contact_email ?? ""))) return "self";
      const calc = calculateCommission({
        amountTotalCents: input.amountTotalCents,
        amountTaxCents: input.amountTaxCents,
      });
      const { error } = await sb().from("letter_vault_affiliate_commissions").insert({
        affiliate_id: partner.id,
        purchase_id: input.purchaseId,
        checkout_session_id: input.checkoutSessionId,
        payment_intent_id: input.paymentIntentId,
        amount_total_cents: input.amountTotalCents,
        amount_tax_cents: calc.taxStatus === "reported" ? calc.amountTaxCents : null,
        tax_status: calc.taxStatus,
        commission_base_cents: calc.baseCents,
        commission_bps: 2000,
        commission_cents: calc.commissionCents,
        original_commission_cents: calc.commissionCents,
        status: calc.status,
      });
      if (uniqueViolation(error)) return "duplicate";
      if (error) throw new Error("affiliate_commission_insert_failed");
      return "inserted";
    },
    async applyRefund(input) {
      const current = await findByPaymentIntent(sb(), input.paymentIntentId);
      if (!current) return "missing";
      const reserved = current.status === "reserved";
      const effect = resolveCumulativeRefund({
        status: reserved ? "accrued" : current.status,
        amountTotalCents: current.amountTotalCents,
        amountTaxCents: current.amountTaxCents,
        commissionCents: current.commissionCents,
        originalCommissionCents: current.originalCommissionCents,
        storedRefundCents: current.refundAmountCents,
        cumulativeRefundCents: input.refundCents,
      });
      if (effect.action === "ignore") return "updated";
      if (reserved && current.preparedPayoutId) await cancelPreparedPayout(sb(), current.preparedPayoutId);
      const inserted = await insertAdjustment(sb(), {
        commissionId: current.id,
        kind: effect.adjustment.kind,
        cumulativeRefundCents: effect.cumulativeRefundCents,
        originalCommissionCents: effect.originalCommissionCents,
        remainingCommissionCents: effect.adjustment.remainingCommissionCents,
      });
      if (inserted === "failed") throw new Error("affiliate_commission_update_failed");
      const { error } = await sb()
        .from("letter_vault_affiliate_commissions")
        .update({
          status: effect.nextStatus,
          commission_cents: effect.nextCommissionCents,
          original_commission_cents: effect.originalCommissionCents,
          refund_amount_cents: effect.cumulativeRefundCents,
          prepared_payout_id: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", current.id);
      if (error) throw new Error("affiliate_commission_update_failed");
      return "updated";
    },
    async applyDispute(input) {
      const current = await findByPaymentIntent(sb(), input.paymentIntentId);
      if (!current) return "missing";
      if (current.status === "paid" && input.outcome === "lost") {
        const inserted = await insertAdjustment(sb(), {
          commissionId: current.id,
          kind: "dispute_lost",
          cumulativeRefundCents: null,
          originalCommissionCents: current.originalCommissionCents ?? current.commissionCents,
          remainingCommissionCents: 0,
        });
        if (inserted === "failed") throw new Error("affiliate_commission_update_failed");
        return "updated";
      }
      if (current.status === "reserved" && current.preparedPayoutId) {
        await cancelPreparedPayout(sb(), current.preparedPayoutId);
        current.status = "accrued";
      }
      const status = commissionStatusAfterDispute(current.status, input.outcome);
      if (status === current.status) return "updated";
      const { error } = await sb()
        .from("letter_vault_affiliate_commissions")
        .update({ status, prepared_payout_id: null, updated_at: new Date().toISOString() })
        .eq("id", current.id);
      if (error) throw new Error("affiliate_commission_update_failed");
      return "updated";
    },
    async preparePayout(input) {
      if (!input.detailsConfirmed || !payoutMeetsMinimum(input.reason, input.amountCents)) {
        return { ok: false, reason: payoutMeetsMinimum(input.reason, input.amountCents) ? "rejected" : "below_minimum" };
      }
      const { data, error } = await sb().rpc("letter_vault_affiliate_prepare_payout", {
        p_affiliate_id: input.affiliateId,
        p_commission_ids: input.commissionIds,
        p_amount_cents: input.amountCents,
        p_reason: input.reason,
        p_note: input.note,
        p_now: new Date(input.nowMs).toISOString(),
        p_hold_days: AFFILIATE_PAYOUT_HOLD_DAYS,
        p_minimum_cents: input.reason === "regular" ? 2000 : 0,
      });
      if (!error) return { ok: true, payoutId: String(data), commissionIds: [...input.commissionIds] };
      const detail = `${error.message ?? ""} ${error.details ?? ""} ${error.code ?? ""}`;
      if (detail.includes("affiliate_payout_rejected")) return { ok: false, reason: "rejected" };
      throw new Error("affiliate_payout_failed");
    },
    async executePayout(input) {
      if (input.bankTransferConfirmed !== true) return { ok: false, reason: "rejected" };
      const { data, error } = await sb().rpc("letter_vault_affiliate_execute_payout", {
        p_payout_id: input.payoutId,
        p_now: new Date(input.nowMs).toISOString(),
      });
      if (!error) {
        const paid = await sb()
          .from("letter_vault_affiliate_payouts")
          .select("amount_cents")
          .eq("id", String(data))
          .maybeSingle();
        if (paid.error) throw new Error("affiliate_payout_failed");
        return { ok: true, payoutId: String(data), amountCents: Number(paid.data?.amount_cents ?? 0) };
      }
      const detail = `${error.message ?? ""} ${error.details ?? ""} ${error.code ?? ""}`;
      if (detail.includes("affiliate_payout_rejected")) return { ok: false, reason: "rejected" };
      throw new Error("affiliate_payout_failed");
    },
    async releasePayout(input) {
      const payoutId = input.payoutId.trim();
      if (payoutId === "") return { ok: false, reason: "rejected" };
      const { data, error } = await sb()
        .from("letter_vault_affiliate_payouts")
        .select("status")
        .eq("id", payoutId)
        .maybeSingle();
      if (error) throw new Error("affiliate_payout_failed");
      if (!data || data.status !== "prepared") return { ok: false, reason: "rejected" };
      await cancelPreparedPayout(sb(), payoutId);
      return { ok: true };
    },
  };
}

function mapPartner(row: Record<string, unknown>): AffiliateRecord {
  return {
    id: String(row.id),
    code: String(row.code),
    displayName: String(row.display_name),
    contactEmail: String(row.contact_email),
    status: row.status as AffiliateRecord["status"],
    locale: row.locale === "en" ? "en" : "hr",
  };
}

function mapCommission(row: Record<string, unknown>): AffiliateCommissionRow {
  return {
    id: String(row.id),
    affiliateId: String(row.affiliate_id),
    purchaseId: String(row.purchase_id),
    checkoutSessionId: String(row.checkout_session_id),
    paymentIntentId: row.payment_intent_id == null ? null : String(row.payment_intent_id),
    amountTotalCents: Number(row.amount_total_cents),
    amountTaxCents: row.amount_tax_cents == null ? null : Number(row.amount_tax_cents),
    status: row.status as CommissionStatus,
    baseCents: row.commission_base_cents == null ? null : Number(row.commission_base_cents),
    commissionCents: row.commission_cents == null ? null : Number(row.commission_cents),
    originalCommissionCents: row.original_commission_cents == null ? null : Number(row.original_commission_cents),
    refundAmountCents: row.refund_amount_cents == null ? null : Number(row.refund_amount_cents),
    preparedPayoutId: row.prepared_payout_id == null ? null : String(row.prepared_payout_id),
    createdAtMs: new Date(String(row.created_at)).getTime(),
  };
}

function mapAcceptance(row: Record<string, unknown>): TermsAcceptance {
  return {
    id: String(row.id),
    affiliateId: String(row.affiliate_id),
    termsVersion: String(row.terms_version),
    locale: row.locale === "en" ? "en" : "hr",
    acceptedAtMs: new Date(String(row.accepted_at)).getTime(),
  };
}

function isPartnerStatus(value: string): value is AffiliateStatus {
  return value === "pending" || value === "active" || value === "paused" || value === "terminated";
}

function statusTransitionAllowed(current: AffiliateStatus, next: AffiliateStatus): boolean {
  return (
    (current === "pending" && next === "active") ||
    (current === "active" && (next === "paused" || next === "terminated")) ||
    (current === "paused" && (next === "active" || next === "terminated"))
  );
}

async function hasCurrentTerms(sb: SupabaseClient, affiliateId: string, termsVersion: string): Promise<boolean> {
  const { data, error } = await sb
    .from("letter_vault_affiliate_terms_acceptances")
    .select("id")
    .eq("affiliate_id", affiliateId)
    .eq("terms_version", termsVersion)
    .maybeSingle();
  if (error) throw new Error("affiliate_terms_failed");
  return Boolean(data);
}

async function cancelPreparedPayout(sb: SupabaseClient, payoutId: string): Promise<void> {
  const { error: commissionError } = await sb
    .from("letter_vault_affiliate_commissions")
    .update({
      status: "accrued",
      prepared_payout_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq("prepared_payout_id", payoutId)
    .eq("status", "reserved");
  if (commissionError) throw new Error("affiliate_commission_update_failed");
  const { error } = await sb
    .from("letter_vault_affiliate_payouts")
    .update({ status: "cancelled" })
    .eq("id", payoutId)
    .eq("status", "prepared");
  if (error) throw new Error("affiliate_payout_failed");
}

async function insertAdjustment(
  sb: SupabaseClient,
  input: {
    commissionId: string;
    kind: AffiliateAdjustment["kind"];
    cumulativeRefundCents: number | null;
    originalCommissionCents: number | null;
    remainingCommissionCents: number | null;
  },
): Promise<"inserted" | "duplicate" | "failed"> {
  const { error } = await sb.from("letter_vault_affiliate_adjustments").insert({
    commission_id: input.commissionId,
    kind: input.kind,
    cumulative_refund_cents: input.cumulativeRefundCents,
    original_commission_cents: input.originalCommissionCents,
    remaining_commission_cents: input.remainingCommissionCents,
  });
  if (uniqueViolation(error)) return "duplicate";
  if (error) return "failed";
  return "inserted";
}

async function findByPaymentIntent(sb: SupabaseClient, paymentIntentId: string) {
  const { data, error } = await sb
    .from("letter_vault_affiliate_commissions")
    .select(
      "id, status, amount_total_cents, amount_tax_cents, commission_cents, original_commission_cents, refund_amount_cents, prepared_payout_id",
    )
    .eq("payment_intent_id", paymentIntentId)
    .maybeSingle();
  if (error) throw new Error("affiliate_commission_read_failed");
  if (!data) return null;
  const row = data as Record<string, unknown>;
  return {
    id: String(row.id),
    status: row.status as CommissionStatus,
    amountTotalCents: Number(row.amount_total_cents),
    amountTaxCents: row.amount_tax_cents == null ? null : Number(row.amount_tax_cents),
    commissionCents: row.commission_cents == null ? null : Number(row.commission_cents),
    originalCommissionCents: row.original_commission_cents == null ? null : Number(row.original_commission_cents),
    refundAmountCents: row.refund_amount_cents == null ? null : Number(row.refund_amount_cents),
    preparedPayoutId: row.prepared_payout_id == null ? null : String(row.prepared_payout_id),
  };
}

export async function isActiveAffiliateCode(env: Env, code: string): Promise<boolean> {
  return createSupabaseAffiliateStore(env).isActiveCode(code);
}

export function createMemoryAffiliateStore(termsVersion = AFFILIATE_TERMS_VERSION): AffiliateStore & {
  partners: AffiliateRecord[];
  commissions: AffiliateCommissionRow[];
  payouts: AffiliatePayout[];
  adjustments: AffiliateAdjustment[];
  acceptances: TermsAcceptance[];
  loginHashes: Map<string, { affiliateId: string; expiresAtMs: number; used: boolean }>;
  recordCalls: number;
  failInserts: number;
  failPayouts: number;
} {
  const partners: AffiliateRecord[] = [];
  const commissions: AffiliateCommissionRow[] = [];
  const payouts: AffiliatePayout[] = [];
  const adjustments: AffiliateAdjustment[] = [];
  const acceptances: TermsAcceptance[] = [];
  const loginHashes = new Map<string, { affiliateId: string; expiresAtMs: number; used: boolean }>();
  const sessions = new Map<string, { affiliateId: string; expiresAtMs: number }>();
  const state = { recordCalls: 0, failInserts: 0, failPayouts: 0 };
  const currentTerms = (affiliateId: string) =>
    acceptances.some((row) => row.affiliateId === affiliateId && row.termsVersion === termsVersion);
  const releasePrepared = (commissionId: string) => {
    const payout = payouts.find((row) => row.status === "prepared" && row.commissionIds.includes(commissionId));
    if (!payout) return;
    payout.status = "cancelled";
    for (const id of payout.commissionIds) {
      const row = commissions.find((item) => item.id === id);
      if (row?.status === "reserved") {
        row.status = "accrued";
        row.preparedPayoutId = null;
      }
    }
  };
  const store: AffiliateStore & {
    partners: AffiliateRecord[];
    commissions: AffiliateCommissionRow[];
    payouts: AffiliatePayout[];
    adjustments: AffiliateAdjustment[];
    acceptances: TermsAcceptance[];
    loginHashes: Map<string, { affiliateId: string; expiresAtMs: number; used: boolean }>;
    recordCalls: number;
    failInserts: number;
    failPayouts: number;
  } = {
    partners,
    commissions,
    payouts,
    adjustments,
    acceptances,
    loginHashes,
    get recordCalls() {
      return state.recordCalls;
    },
    get failInserts() {
      return state.failInserts;
    },
    set failInserts(value: number) {
      state.failInserts = value;
    },
    get failPayouts() {
      return state.failPayouts;
    },
    set failPayouts(value: number) {
      state.failPayouts = value;
    },
    async isActiveCode(code) {
      const normalized = normalizeAffiliateCode(code);
      return partners.some(
        (partner) => partner.code === normalized && partner.status === "active" && currentTerms(partner.id),
      );
    },
    async createPartner(input) {
      const code = normalizeAffiliateCode(input.code);
      if (!code || input.displayName.trim() === "" || !input.contactEmail.includes("@")) {
        return { ok: false, reason: "invalid" };
      }
      if (partners.some((partner) => partner.code === code)) return { ok: false, reason: "duplicate" };
      const partner: AffiliateRecord = {
        id: `aff-${partners.length + 1}`,
        code,
        displayName: input.displayName.trim(),
        contactEmail: input.contactEmail.trim().toLowerCase(),
        status: "pending",
        locale: input.locale,
      };
      partners.push(partner);
      return { ok: true, partner };
    },
    async listPartners() {
      return [...partners];
    },
    async findPartnerByEmail(email) {
      const normalized = email.trim().toLowerCase();
      return (
        partners.find(
          (partner) =>
            partner.contactEmail === normalized && (partner.status === "active" || partner.status === "pending"),
        ) ?? null
      );
    },
    async acceptTerms(input) {
      const version = (input.termsVersion ?? termsVersion).trim();
      if ((input.locale !== "en" && input.locale !== "hr") || version === "") return { ok: false, reason: "invalid" };
      const partner = partners.find((item) => item.id === input.affiliateId);
      if (!partner) return { ok: false, reason: "not_found" };
      const existing = acceptances.find((row) => row.affiliateId === partner.id && row.termsVersion === version);
      if (existing) return { ok: true, acceptance: existing };
      const acceptance: TermsAcceptance = {
        id: `terms-${acceptances.length + 1}`,
        affiliateId: partner.id,
        termsVersion: version,
        locale: input.locale,
        acceptedAtMs: input.acceptedAtMs,
      };
      acceptances.push(acceptance);
      return { ok: true, acceptance };
    },
    async termsForAffiliate(affiliateId) {
      return acceptances.filter((row) => row.affiliateId === affiliateId);
    },
    async saveLoginToken(input) {
      loginHashes.set(input.tokenHash, {
        affiliateId: input.affiliateId,
        expiresAtMs: input.expiresAtMs,
        used: false,
      });
    },
    async consumeLoginToken(tokenHash, nowMs) {
      const row = loginHashes.get(tokenHash);
      if (!row || row.used || row.expiresAtMs < nowMs) return null;
      row.used = true;
      return row.affiliateId;
    },
    async saveSession(input) {
      sessions.set(input.tokenHash, { affiliateId: input.affiliateId, expiresAtMs: input.expiresAtMs });
    },
    async affiliateIdForSession(tokenHash, nowMs) {
      const row = sessions.get(tokenHash);
      if (!row || row.expiresAtMs < nowMs) return null;
      const partner = partners.find((item) => item.id === row.affiliateId);
      if (!partner || (partner.status !== "active" && partner.status !== "pending")) return null;
      return row.affiliateId;
    },
    async revokeSession(tokenHash) {
      const row = sessions.get(tokenHash);
      if (row) row.expiresAtMs = 0;
    },
    async setPartnerStatus(input) {
      const id = input.id.trim();
      if (id === "" || !isPartnerStatus(input.status)) return { ok: false, reason: "invalid" };
      const partner = partners.find((item) => item.id === id);
      if (!partner) return { ok: false, reason: "not_found" };
      if (partner.status !== input.status) {
        if (!statusTransitionAllowed(partner.status, input.status)) return { ok: false, reason: "invalid" };
        if (input.status === "active" && !currentTerms(id)) return { ok: false, reason: "terms_required" };
        partner.status = input.status;
      }
      if (input.status === "paused" || input.status === "terminated") {
        for (const row of sessions.values()) {
          if (row.affiliateId === id) row.expiresAtMs = 0;
        }
      }
      return { ok: true, partner };
    },
    async commissionsForAffiliate(affiliateId) {
      return commissions.filter((row) => row.affiliateId === affiliateId);
    },
    async findPurchaseId() {
      return "purchase-1";
    },
    async recordCheckout(input) {
      state.recordCalls += 1;
      if (state.failInserts > 0) {
        state.failInserts -= 1;
        throw new Error("affiliate_commission_insert_failed");
      }
      const code = normalizeAffiliateCode(input.affiliateCode);
      if (!code || input.amountTotalCents == null) return "skipped";
      if (!(await this.isActiveCode(code))) return "skipped";
      const existing = commissions.find((row) => row.checkoutSessionId === input.checkoutSessionId);
      if (existing) return "duplicate";
      const partner = partners.find((item) => item.code === code);
      if (!partner) return "skipped";
      if (sameNormalizedEmail(input.customerEmail, partner.contactEmail)) return "self";
      const calc = calculateCommission({
        amountTotalCents: input.amountTotalCents,
        amountTaxCents: input.amountTaxCents,
      });
      commissions.push({
        id: `com-${commissions.length + 1}`,
        affiliateId: partner.id,
        purchaseId: input.purchaseId,
        checkoutSessionId: input.checkoutSessionId,
        paymentIntentId: input.paymentIntentId,
        amountTotalCents: input.amountTotalCents,
        amountTaxCents: calc.amountTaxCents,
        status: calc.status,
        baseCents: calc.baseCents,
        commissionCents: calc.commissionCents,
        originalCommissionCents: calc.commissionCents,
        refundAmountCents: null,
        preparedPayoutId: null,
        createdAtMs: Date.now(),
      });
      return "inserted";
    },
    async applyRefund(input) {
      const current = commissions.find((row) => row.paymentIntentId === input.paymentIntentId);
      if (!current) return "missing";
      const reserved = current.status === "reserved";
      const effect = resolveCumulativeRefund({
        status: reserved ? "accrued" : current.status,
        amountTotalCents: current.amountTotalCents,
        amountTaxCents: current.amountTaxCents,
        commissionCents: current.commissionCents,
        originalCommissionCents: current.originalCommissionCents,
        storedRefundCents: current.refundAmountCents,
        cumulativeRefundCents: input.refundCents,
      });
      if (effect.action === "ignore") return "updated";
      if (reserved) releasePrepared(current.id);
      const duplicate = adjustments.some(
        (row) =>
          row.commissionId === current.id &&
          row.kind === effect.adjustment.kind &&
          row.cumulativeRefundCents === effect.cumulativeRefundCents,
      );
      if (!duplicate) {
        adjustments.push({
          id: `adj-${adjustments.length + 1}`,
          commissionId: current.id,
          kind: effect.adjustment.kind,
          cumulativeRefundCents: effect.cumulativeRefundCents,
          originalCommissionCents: effect.originalCommissionCents,
          remainingCommissionCents: effect.adjustment.remainingCommissionCents,
        });
      }
      current.status = effect.nextStatus;
      current.commissionCents = effect.nextCommissionCents;
      current.originalCommissionCents = effect.originalCommissionCents;
      current.refundAmountCents = effect.cumulativeRefundCents;
      current.preparedPayoutId = null;
      return "updated";
    },
    async applyDispute(input) {
      const current = commissions.find((row) => row.paymentIntentId === input.paymentIntentId);
      if (!current) return "missing";
      if (current.status === "paid" && input.outcome === "lost") {
        if (!adjustments.some((row) => row.commissionId === current.id && row.kind === "dispute_lost")) {
          adjustments.push({
            id: `adj-${adjustments.length + 1}`,
            commissionId: current.id,
            kind: "dispute_lost",
            cumulativeRefundCents: null,
            originalCommissionCents: current.originalCommissionCents ?? current.commissionCents,
            remainingCommissionCents: 0,
          });
        }
        return "updated";
      }
      if (current.status === "reserved") releasePrepared(current.id);
      current.status = commissionStatusAfterDispute(current.status, input.outcome);
      return "updated";
    },
    async preparePayout(input) {
      if (state.failPayouts > 0) {
        state.failPayouts -= 1;
        throw new Error("affiliate_payout_failed");
      }
      if (!input.detailsConfirmed) return { ok: false, reason: "rejected" };
      if (!payoutMeetsMinimum(input.reason, input.amountCents)) return { ok: false, reason: "below_minimum" };
      const ids = input.commissionIds.map((id) => id.trim()).filter((id) => id !== "");
      if (ids.length === 0 || new Set(ids).size !== ids.length) return { ok: false, reason: "rejected" };
      const selected = ids.map((id) => commissions.find((row) => row.id === id) ?? null);
      if (selected.some((row) => row == null)) return { ok: false, reason: "rejected" };
      const rows = selected as AffiliateCommissionRow[];
      const total = rows.reduce((sum, row) => sum + (row.commissionCents ?? 0), 0);
      const aligned =
        rows.every(
          (row) =>
            row.affiliateId === input.affiliateId &&
            row.commissionCents != null &&
            commissionPayable(row.status, row.createdAtMs, input.nowMs),
        ) && total === input.amountCents;
      if (!aligned) return { ok: false, reason: "rejected" };
      const payout: AffiliatePayout = {
        id: `pay-${payouts.length + 1}`,
        affiliateId: input.affiliateId,
        amountCents: input.amountCents,
        commissionIds: [...ids],
        reason: input.reason,
        status: "prepared",
        executedAtMs: null,
      };
      for (const row of rows) {
        row.status = "reserved";
        row.preparedPayoutId = payout.id;
      }
      payouts.push(payout);
      return { ok: true, payoutId: payout.id, commissionIds: [...ids] };
    },
    async executePayout(input) {
      if (input.bankTransferConfirmed !== true) return { ok: false, reason: "rejected" };
      const payout = payouts.find((row) => row.id === input.payoutId);
      if (!payout || payout.status !== "prepared") return { ok: false, reason: "rejected" };
      const rows = payout.commissionIds.map((id) => commissions.find((row) => row.id === id) ?? null);
      if (rows.some((row) => row == null)) return { ok: false, reason: "rejected" };
      const selected = rows as AffiliateCommissionRow[];
      const total = selected.reduce((sum, row) => sum + (row.commissionCents ?? 0), 0);
      const aligned = selected.every(
        (row) => row.affiliateId === payout.affiliateId && row.status === "reserved" && row.commissionCents != null,
      );
      if (!aligned || total !== payout.amountCents) return { ok: false, reason: "rejected" };
      for (const row of selected) {
        row.status = "paid";
        row.preparedPayoutId = null;
      }
      payout.status = "executed";
      payout.executedAtMs = input.nowMs;
      return { ok: true, payoutId: payout.id, amountCents: payout.amountCents };
    },
    async releasePayout(input) {
      const payout = payouts.find((row) => row.id === input.payoutId.trim());
      if (!payout || payout.status !== "prepared") return { ok: false, reason: "rejected" };
      payout.status = "cancelled";
      for (const id of payout.commissionIds) {
        const row = commissions.find((item) => item.id === id);
        if (row?.status === "reserved") {
          row.status = "accrued";
          row.preparedPayoutId = null;
        }
      }
      return { ok: true };
    },
  };
  return store;
}
