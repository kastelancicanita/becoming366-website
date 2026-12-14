import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { jsonResponse } from "../lib/access-response";
import {
  issueAttributionToken,
  normalizeAffiliateCode,
  referralChoiceEffect,
} from "../lib/affiliate-attribution";
import { bearerToken, loginExpiry, newSecretToken, sessionExpiry, sha256Hex } from "../lib/affiliate-auth";
import { deliverAffiliateLoginLink, type AffiliateLoginSend } from "../lib/affiliate-login-email";
import { affiliateTermsVersion } from "../lib/affiliate-commission";
import { affiliatePilotEnabled } from "../lib/affiliate-pilot";
import { createSupabaseAffiliateStore, type AffiliateStore } from "../db/affiliates";

export type AffiliateRouteDeps = {
  store?: AffiliateStore;
  nowMs?: number;
  notifyLogin?: (input: { email: string; token: string }) => Promise<void>;
  sendLogin?: AffiliateLoginSend;
};

function disabled(): Response {
  return jsonResponse({ error: "not_found" }, 404);
}

function storeFor(env: Env, deps?: AffiliateRouteDeps): AffiliateStore {
  return deps?.store ?? createSupabaseAffiliateStore(env);
}

export async function handleAffiliateChoice(
  request: Request,
  env: Env,
  deps?: AffiliateRouteDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_choice_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (referralChoiceEffect(record.choice) === "skip") {
    return jsonResponse({ stored: false }, 200);
  }
  const code = normalizeAffiliateCode(record.code);
  const secret = env.AFFILIATE_ATTRIBUTION_SECRET?.trim() ?? "";
  if (!code || !secret) return jsonResponse({ stored: false }, 200);
  const store = storeFor(env, deps);
  if (!(await store.isActiveCode(code))) return jsonResponse({ stored: false }, 200);
  const token = await issueAttributionToken(secret, code, deps?.nowMs ?? Date.now());
  if (!token) return jsonResponse({ stored: false }, 200);
  return jsonResponse({ stored: true, token }, 200);
}

export async function handleAffiliateLoginRequest(
  request: Request,
  env: Env,
  deps?: AffiliateRouteDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: true }, 200);
  }
  const email = body && typeof body === "object" ? String((body as { email?: unknown }).email ?? "") : "";
  const store = storeFor(env, deps);
  const partner = email.includes("@") ? await store.findPartnerByEmail(email) : null;
  if (partner) {
    const token = newSecretToken();
    const now = deps?.nowMs ?? Date.now();
    await store.saveLoginToken({
      affiliateId: partner.id,
      tokenHash: await sha256Hex(token),
      expiresAtMs: loginExpiry(now),
    });
    try {
      if (deps?.notifyLogin) {
        await deps.notifyLogin({ email: partner.contactEmail, token });
      } else {
        await deliverAffiliateLoginLink(
          env,
          { to: partner.contactEmail, locale: partner.locale, token },
          deps?.sendLogin,
        );
      }
    } catch {
      /* The public response stays generic. The hash expires unused. */
    }
  }
  return jsonResponse({ ok: true }, 200);
}

export async function handleAffiliateLoginConsume(
  request: Request,
  env: Env,
  deps?: AffiliateRouteDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  const token = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  if (!token) return jsonResponse({ error: "affiliate_login_invalid" }, 400);
  const store = storeFor(env, deps);
  const now = deps?.nowMs ?? Date.now();
  const affiliateId = await store.consumeLoginToken(await sha256Hex(token), now);
  if (!affiliateId) return jsonResponse({ error: "affiliate_login_invalid" }, 400);
  const partner = (await store.listPartners()).find((item) => item.id === affiliateId);
  if (!partner || (partner.status !== "active" && partner.status !== "pending")) {
    return jsonResponse({ error: "affiliate_login_invalid" }, 400);
  }
  const session = newSecretToken();
  await store.saveSession({
    affiliateId,
    tokenHash: await sha256Hex(session),
    expiresAtMs: sessionExpiry(now),
  });
  return jsonResponse({ session_token: session }, 200);
}

export async function handleAffiliateLogout(
  request: Request,
  env: Env,
  deps?: AffiliateRouteDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  const token = bearerToken(request);
  if (!token) return jsonResponse({ error: "affiliate_unauthorized" }, 401);
  await storeFor(env, deps).revokeSession(await sha256Hex(token));
  return jsonResponse({ ok: true }, 200);
}

export async function handleAffiliateMe(
  request: Request,
  env: Env,
  deps?: AffiliateRouteDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  const token = bearerToken(request);
  if (!token) return jsonResponse({ error: "affiliate_unauthorized" }, 401);
  const store = storeFor(env, deps);
  const affiliateId = await store.affiliateIdForSession(await sha256Hex(token), deps?.nowMs ?? Date.now());
  if (!affiliateId) return jsonResponse({ error: "affiliate_unauthorized" }, 401);
  const partner = (await store.listPartners()).find((item) => item.id === affiliateId);
  if (!partner) return jsonResponse({ error: "affiliate_unauthorized" }, 401);
  const commissions = await store.commissionsForAffiliate(affiliateId);
  const terms = await store.termsForAffiliate(affiliateId);
  const termsVersion = affiliateTermsVersion(getVaultEnvironment(env));
  return jsonResponse(
    {
      code: partner.code,
      display_name: partner.displayName,
      locale: partner.locale,
      status: partner.status,
      terms_version: termsVersion,
      terms_accepted: terms.some((item) => item.termsVersion === termsVersion),
      commissions: commissions.map((row) => ({
        id: row.id,
        amount_total_cents: row.amountTotalCents,
        amount_tax_cents: row.amountTaxCents,
        base_cents: row.baseCents,
        commission_cents: row.commissionCents,
        status: row.status,
        created_at: new Date(row.createdAtMs).toISOString(),
      })),
    },
    200,
  );
}

export async function handleAffiliateTermsAccept(
  request: Request,
  env: Env,
  deps?: AffiliateRouteDeps,
): Promise<Response> {
  if (!affiliatePilotEnabled(env)) return disabled();
  const token = bearerToken(request);
  if (!token) return jsonResponse({ error: "affiliate_unauthorized" }, 401);
  const store = storeFor(env, deps);
  const affiliateId = await store.affiliateIdForSession(await sha256Hex(token), deps?.nowMs ?? Date.now());
  if (!affiliateId) return jsonResponse({ error: "affiliate_unauthorized" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "affiliate_terms_invalid" }, 400);
  }
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (record.locale !== "hr" && record.locale !== "en") return jsonResponse({ error: "affiliate_terms_invalid" }, 400);
  const accepted = await store.acceptTerms({
    affiliateId,
    locale: record.locale,
    termsVersion: affiliateTermsVersion(getVaultEnvironment(env)),
    acceptedAtMs: deps?.nowMs ?? Date.now(),
  });
  if (!accepted.ok) return jsonResponse({ error: "affiliate_terms_invalid" }, 400);
  return jsonResponse(
    {
      terms_version: accepted.acceptance.termsVersion,
      locale: accepted.acceptance.locale,
      accepted_at: new Date(accepted.acceptance.acceptedAtMs).toISOString(),
    },
    200,
  );
}
