import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { requireAffiliateAdminToken } from "../lib/env-secrets";
import { jsonResponse } from "../lib/access-response";
import { AFFILIATE_PAYOUT_MINIMUM_CENTS, affiliateTermsVersion, payoutReason } from "../lib/affiliate-commission";
import { affiliatePilotEnabled } from "../lib/affiliate-pilot";
import { createSupabaseAffiliateStore, type AffiliateStore } from "../db/affiliates";

export type AffiliateAdminDeps = {
  store?: AffiliateStore;
  nowMs?: number;
};

function disabled(): Response {
  return jsonResponse({ error: "not_found" }, 404);
}

function storeFor(env: Env, deps?: AffiliateAdminDeps): AffiliateStore {
  return deps?.store ?? createSupabaseAffiliateStore(env);
}

export async function handleAffiliateAdminCreate(
  request: Request,
  env: Env,
  deps?: AffiliateAdminDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  if (!requireAffiliateAdminToken(request, env)) return jsonResponse({ error: "affiliate_admin_unauthorized" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const created = await storeFor(env, deps).createPartner({
    code: String(record.code ?? ""),
    displayName: String(record.display_name ?? ""),
    contactEmail: String(record.contact_email ?? ""),
    locale: record.locale === "en" ? "en" : "hr",
  });
  if (!created.ok) return jsonResponse({ error: `affiliate_${created.reason}` }, created.reason === "duplicate" ? 409 : 400);
  return jsonResponse(
    {
      id: created.partner.id,
      code: created.partner.code,
      display_name: created.partner.displayName,
      status: created.partner.status,
      referral_path: `/letter-vault/?ref=${created.partner.code}`,
    },
    201,
  );
}

export async function handleAffiliateAdminList(
  request: Request,
  env: Env,
  deps?: AffiliateAdminDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  if (!requireAffiliateAdminToken(request, env)) return jsonResponse({ error: "affiliate_admin_unauthorized" }, 401);
  const store = storeFor(env, deps);
  const partners = await store.listPartners();
  const rows = [];
  for (const partner of partners) {
    const commissions = await store.commissionsForAffiliate(partner.id);
    const terms = await store.termsForAffiliate(partner.id);
    const termsVersion = affiliateTermsVersion(getVaultEnvironment(env));
    rows.push({
      id: partner.id,
      code: partner.code,
      display_name: partner.displayName,
      status: partner.status,
      terms_version: termsVersion,
      terms_accepted: terms.some((item) => item.termsVersion === termsVersion),
      terms_acceptances: terms.map((item) => ({
        terms_version: item.termsVersion,
        locale: item.locale,
        accepted_at: new Date(item.acceptedAtMs).toISOString(),
      })),
      commissions: commissions.map((item) => ({
        id: item.id,
        status: item.status,
        amount_total_cents: item.amountTotalCents,
        amount_tax_cents: item.amountTaxCents,
        base_cents: item.baseCents,
        commission_cents: item.commissionCents,
        original_commission_cents: item.originalCommissionCents,
        prepared_payout_id: item.preparedPayoutId,
        created_at: new Date(item.createdAtMs).toISOString(),
      })),
    });
  }
  return jsonResponse({ partners: rows, payout_minimum_cents: AFFILIATE_PAYOUT_MINIMUM_CENTS }, 200);
}

export async function handleAffiliateAdminStatus(
  request: Request,
  env: Env,
  deps?: AffiliateAdminDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  if (!requireAffiliateAdminToken(request, env)) return jsonResponse({ error: "affiliate_admin_unauthorized" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (
    typeof record.affiliate_id !== "string" ||
    (record.status !== "active" && record.status !== "paused" && record.status !== "terminated")
  ) {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  let result: Awaited<ReturnType<AffiliateStore["setPartnerStatus"]>>;
  try {
    result = await storeFor(env, deps).setPartnerStatus({ id: record.affiliate_id, status: record.status });
  } catch {
    return jsonResponse({ error: "affiliate_status_unrecorded" }, 500);
  }
  if (!result.ok) {
    const error =
      result.reason === "not_found"
        ? "affiliate_not_found"
        : result.reason === "terms_required"
          ? "affiliate_terms_required"
          : "affiliate_admin_invalid";
    const status = result.reason === "not_found" ? 404 : 400;
    return jsonResponse({ error }, status);
  }
  return jsonResponse({ id: result.partner.id, code: result.partner.code, status: result.partner.status }, 200);
}

export async function handleAffiliateAdminPayout(
  request: Request,
  env: Env,
  deps?: AffiliateAdminDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  if (!requireAffiliateAdminToken(request, env)) return jsonResponse({ error: "affiliate_admin_unauthorized" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const amount = record.amount_cents;
  const ids = record.commission_ids;
  const reason = payoutReason(record.reason);
  if (
    typeof record.affiliate_id !== "string" ||
    reason == null ||
    record.details_confirmed !== true ||
    typeof amount !== "number" ||
    !Number.isSafeInteger(amount) ||
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.some((id) => typeof id !== "string" || id.trim() === "")
  ) {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  if (reason === "regular" && amount < AFFILIATE_PAYOUT_MINIMUM_CENTS) {
    return jsonResponse({ error: "affiliate_below_minimum" }, 409);
  }
  let result: Awaited<ReturnType<AffiliateStore["preparePayout"]>>;
  try {
    result = await storeFor(env, deps).preparePayout({
      affiliateId: record.affiliate_id,
      commissionIds: ids.map((id) => id.trim()),
      amountCents: amount,
      reason,
      note: typeof record.note === "string" ? record.note.slice(0, 200) : null,
      nowMs: deps?.nowMs ?? Date.now(),
      detailsConfirmed: true,
    });
  } catch {
    return jsonResponse({ error: "affiliate_payout_unrecorded" }, 500);
  }
  if (!result.ok) {
    return jsonResponse(
      { error: result.reason === "below_minimum" ? "affiliate_below_minimum" : "affiliate_payout_not_eligible" },
      409,
    );
  }
  return jsonResponse({ payout_id: result.payoutId, status: "prepared", commission_ids: result.commissionIds }, 200);
}

export async function handleAffiliateAdminPayoutExecute(
  request: Request,
  env: Env,
  deps?: AffiliateAdminDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  if (!requireAffiliateAdminToken(request, env)) return jsonResponse({ error: "affiliate_admin_unauthorized" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (typeof record.payout_id !== "string" || record.payout_id.trim() === "" || record.bank_transfer_confirmed !== true) {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  let result: Awaited<ReturnType<AffiliateStore["executePayout"]>>;
  try {
    result = await storeFor(env, deps).executePayout({
      payoutId: record.payout_id.trim(),
      bankTransferConfirmed: true,
      nowMs: deps?.nowMs ?? Date.now(),
    });
  } catch {
    return jsonResponse({ error: "affiliate_payout_unrecorded" }, 500);
  }
  if (!result.ok) return jsonResponse({ error: "affiliate_payout_not_eligible" }, 409);
  return jsonResponse({ payout_id: result.payoutId, status: "executed", amount_cents: result.amountCents }, 200);
}

export async function handleAffiliateAdminPayoutRelease(
  request: Request,
  env: Env,
  deps?: AffiliateAdminDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  if (!requireAffiliateAdminToken(request, env)) return jsonResponse({ error: "affiliate_admin_unauthorized" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (typeof record.payout_id !== "string" || record.payout_id.trim() === "") {
    return jsonResponse({ error: "affiliate_admin_invalid" }, 400);
  }
  let result: Awaited<ReturnType<AffiliateStore["releasePayout"]>>;
  try {
    result = await storeFor(env, deps).releasePayout({ payoutId: record.payout_id });
  } catch {
    return jsonResponse({ error: "affiliate_payout_unrecorded" }, 500);
  }
  if (!result.ok) return jsonResponse({ error: "affiliate_payout_not_eligible" }, 409);
  return jsonResponse({ payout_id: record.payout_id.trim(), status: "cancelled" }, 200);
}
