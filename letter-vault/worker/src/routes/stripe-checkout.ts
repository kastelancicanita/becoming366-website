import Stripe from "stripe";
import type { Env } from "../env";
import { hasSupabaseConfig, getVaultEnvironment } from "../env";
import { jsonResponse } from "../lib/access-response";
import {
  readAffiliateTokenFromBody,
  readAttributionToken,
} from "../lib/affiliate-attribution";
import { affiliatePilotEnabled } from "../lib/affiliate-pilot";
import { prepareStripeCheckoutSession } from "../lib/stripe-checkout-session";
import { isActiveAffiliateCode } from "../db/affiliates";

export type StripeCheckoutCreator = (
  params: Stripe.Checkout.SessionCreateParams,
) => Promise<{ url: string | null }>;

export type StripeCheckoutDependencies = {
  createSession?: StripeCheckoutCreator;
  partnerActive?: (code: string) => Promise<boolean>;
  nowMs?: number;
};

function isHostedCheckoutUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === "checkout.stripe.com";
  } catch {
    return false;
  }
}

async function createStripeCheckoutSession(
  secretKey: string,
  params: Stripe.Checkout.SessionCreateParams,
): Promise<{ url: string | null }> {
  const stripe = new Stripe(secretKey, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 0,
  });
  const session = await stripe.checkout.sessions.create(params);
  return { url: session.url };
}

/**
 * POST /v1/checkout/session
 * Creates a hosted Checkout Session. It does not issue an entitlement or send email.
 */
export async function handleStripeCheckoutSession(
  request: Request,
  env: Env,
  deps?: StripeCheckoutDependencies,
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "stripe_checkout_request_invalid" }, 400);
  }

  const prepared = prepareStripeCheckoutSession(env, getVaultEnvironment(env), body);
  if (!prepared.ok) {
    return jsonResponse({ error: prepared.reason }, prepared.status);
  }

  if (affiliatePilotEnabled(env)) {
    const token = readAffiliateTokenFromBody(body);
    const secret = env.AFFILIATE_ATTRIBUTION_SECRET?.trim() ?? "";
    const code = token ? await readAttributionToken(secret, token, deps?.nowMs ?? Date.now()) : null;
    const partnerActive =
      deps?.partnerActive ??
      (hasSupabaseConfig(env) ? (value: string) => isActiveAffiliateCode(env, value) : async () => false);
    if (code && (await partnerActive(code)) && prepared.params.metadata) {
      prepared.params = {
        ...prepared.params,
        metadata: { ...prepared.params.metadata, affiliate_code: code },
      };
    }
  }

  const createSession =
    deps?.createSession ??
    ((params: Stripe.Checkout.SessionCreateParams) =>
      createStripeCheckoutSession(env.STRIPE_SECRET_KEY?.trim() ?? "", params));

  let created: { url: string | null };
  try {
    created = await createSession(prepared.params);
  } catch {
    return jsonResponse({ error: "stripe_checkout_unavailable" }, 500);
  }
  if (!created.url || !isHostedCheckoutUrl(created.url)) {
    return jsonResponse({ error: "stripe_checkout_unavailable" }, 500);
  }
  return jsonResponse({ url: created.url }, 200);
}
