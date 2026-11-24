import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Env } from "../env";
import { hasSupabaseConfig } from "../env";
import { normalizeAffiliateCode } from "../lib/affiliate-attribution";
import {
  AFFILIATE_PAYOUT_HOLD_DAYS,
  calculateCommission,
  commissionPayable,
  commissionStatusAfterDispute,
  commissionStatusAfterRefund,
  type CommissionStatus,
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
  createdAtMs: number;
};

export type AffiliateRecord = {
  id: string;
  code: string;
  displayName: string;
  contactEmail: string;
  status: "pending" | "active" | "paused";
  locale: "en" | "hr";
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
  saveLoginToken(input: { affiliateId: string; tokenHash: string; expiresAtMs: number }): Promise<void>;
  consumeLoginToken(tokenHash: string, nowMs: number): Promise<string | null>;
  saveSession(input: { affiliateId: string; tokenHash: string; expiresAtMs: number }): Promise<void>;
  affiliateIdForSession(tokenHash: string, nowMs: number): Promise<string | null>;
  commissionsForAffiliate(affiliateId: string): Promise<AffiliateCommissionRow[]>;
  recordCheckout(input: {
    affiliateCode: string | null;
    checkoutSessionId: string;
    purchaseId: string;
    paymentIntentId: string | null;
    amountTotalCents: number | null;
    amountTaxCents: number | null;
  }): Promise<"skipped" | "inserted" | "duplicate">;
  findPurchaseId(checkoutSessionId: string): Promise<string | null>;
  applyRefund(input: { paymentIntentId: string; refundCents: number }): Promise<"updated" | "missing">;
  applyDispute(input: {
    paymentIntentId: string;
    outcome: "opened" | "won" | "lost";
  }): Promise<"updated" | "missing">;
  recordPayout(input: {
    affiliateId: string;
    commissionIds: string[];
    amountCents: number;
    paidAtMs: number;
    note: string | null;
    nowMs: number;
  }): Promise<{ ok: true; commissionIds: string[] } | { ok: false; reason: "rejected" }>;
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
      return Boolean(data);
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
          status: "active",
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
        .eq("status", "active")
        .maybeSingle();
      if (error) throw new Error("affiliate_lookup_failed");
      return data ? mapPartner(data as Record<string, unknown>) : null;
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
      return String(data.affiliate_id);
    },
    async commissionsForAffiliate(affiliateId) {
      const { data, error } = await sb()
        .from("letter_vault_affiliate_commissions")
        .select(
          "id, affiliate_id, purchase_id, checkout_session_id, payment_intent_id, amount_total_cents, amount_tax_cents, status, commission_base_cents, commission_cents, created_at",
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
        .select("id")
        .eq("code", code)
        .eq("status", "active")
        .maybeSingle();
      if (partnerError || !partner) throw new Error("affiliate_lookup_failed");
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
        status: calc.status,
      });
      if (uniqueViolation(error)) return "duplicate";
      if (error) throw new Error("affiliate_commission_insert_failed");
      return "inserted";
    },
    async applyRefund(input) {
      const current = await findByPaymentIntent(sb(), input.paymentIntentId);
      if (!current) return "missing";
      const status = commissionStatusAfterRefund(current.status, input.refundCents);
      if (status === current.status) return "updated";
      const { error } = await sb()
        .from("letter_vault_affiliate_commissions")
        .update({
          status,
          refund_amount_cents: input.refundCents,
          updated_at: new Date().toISOString(),
        })
        .eq("id", current.id);
      if (error) throw new Error("affiliate_commission_update_failed");
      return "updated";
    },
    async applyDispute(input) {
      const current = await findByPaymentIntent(sb(), input.paymentIntentId);
      if (!current) return "missing";
      const status = commissionStatusAfterDispute(current.status, input.outcome);
      if (status === current.status) return "updated";
      const { error } = await sb()
        .from("letter_vault_affiliate_commissions")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", current.id);
      if (error) throw new Error("affiliate_commission_update_failed");
      return "updated";
    },
    async recordPayout(input) {
      const { error } = await sb().rpc("letter_vault_affiliate_record_payout", {
        p_affiliate_id: input.affiliateId,
        p_commission_ids: input.commissionIds,
        p_amount_cents: input.amountCents,
        p_paid_at: new Date(input.paidAtMs).toISOString(),
        p_note: input.note,
        p_now: new Date(input.nowMs).toISOString(),
        p_hold_days: AFFILIATE_PAYOUT_HOLD_DAYS,
      });
      if (!error) return { ok: true, commissionIds: [...input.commissionIds] };
      const detail = `${error.message ?? ""} ${error.details ?? ""} ${error.code ?? ""}`;
      if (detail.includes("affiliate_payout_rejected")) return { ok: false, reason: "rejected" };
      throw new Error("affiliate_payout_failed");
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
    createdAtMs: new Date(String(row.created_at)).getTime(),
  };
}

async function findByPaymentIntent(sb: SupabaseClient, paymentIntentId: string) {
  const { data, error } = await sb
    .from("letter_vault_affiliate_commissions")
    .select("id, status")
    .eq("payment_intent_id", paymentIntentId)
    .maybeSingle();
  if (error) throw new Error("affiliate_commission_read_failed");
  if (!data) return null;
  return { id: String(data.id), status: data.status as CommissionStatus };
}

export async function isActiveAffiliateCode(env: Env, code: string): Promise<boolean> {
  return createSupabaseAffiliateStore(env).isActiveCode(code);
}

export function createMemoryAffiliateStore(): AffiliateStore & {
  partners: AffiliateRecord[];
  commissions: AffiliateCommissionRow[];
  payouts: Array<{ affiliateId: string; amountCents: number; commissionIds: string[] }>;
  loginHashes: Map<string, { affiliateId: string; expiresAtMs: number; used: boolean }>;
  recordCalls: number;
  failInserts: number;
  failPayouts: number;
} {
  const partners: AffiliateRecord[] = [];
  const commissions: AffiliateCommissionRow[] = [];
  const payouts: Array<{ affiliateId: string; amountCents: number; commissionIds: string[] }> = [];
  const loginHashes = new Map<string, { affiliateId: string; expiresAtMs: number; used: boolean }>();
  const sessions = new Map<string, { affiliateId: string; expiresAtMs: number }>();
  const state = { recordCalls: 0, failInserts: 0, failPayouts: 0 };
  const store: AffiliateStore & {
    partners: AffiliateRecord[];
    commissions: AffiliateCommissionRow[];
    payouts: Array<{ affiliateId: string; amountCents: number; commissionIds: string[] }>;
    loginHashes: Map<string, { affiliateId: string; expiresAtMs: number; used: boolean }>;
    recordCalls: number;
    failInserts: number;
    failPayouts: number;
  } = {
    partners,
    commissions,
    payouts,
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
      return partners.some((partner) => partner.code === normalized && partner.status === "active");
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
        status: "active",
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
        partners.find((partner) => partner.contactEmail === normalized && partner.status === "active") ??
        null
      );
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
      return row.affiliateId;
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
        createdAtMs: Date.now(),
      });
      return "inserted";
    },
    async applyRefund(input) {
      const current = commissions.find((row) => row.paymentIntentId === input.paymentIntentId);
      if (!current) return "missing";
      current.status = commissionStatusAfterRefund(current.status, input.refundCents);
      return "updated";
    },
    async applyDispute(input) {
      const current = commissions.find((row) => row.paymentIntentId === input.paymentIntentId);
      if (!current) return "missing";
      current.status = commissionStatusAfterDispute(current.status, input.outcome);
      return "updated";
    },
    async recordPayout(input) {
      if (state.failPayouts > 0) {
        state.failPayouts -= 1;
        throw new Error("affiliate_payout_failed");
      }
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
      for (const row of rows) row.status = "paid";
      payouts.push({ affiliateId: input.affiliateId, amountCents: input.amountCents, commissionIds: [...ids] });
      return { ok: true, commissionIds: [...ids] };
    },
  };
  return store;
}
