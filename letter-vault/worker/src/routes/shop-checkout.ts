import Stripe from "stripe";
import type { Env } from "../env";
import { getVaultEnvironment, hasSupabaseConfig } from "../env";
import { jsonResponse } from "../lib/access-response";
import { createSupabaseShopCatalogStore } from "../db/shop-catalog";
import { prepareShopCheckoutSession } from "../lib/shop-checkout-session";
import type { ShopCatalogStore } from "../lib/shop-catalog";

export type ShopCheckoutCreator = (
  params: Stripe.Checkout.SessionCreateParams,
) => Promise<{ url: string | null }>;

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

export function shopStoreFromEnv(env: Env, store?: ShopCatalogStore): ShopCatalogStore | null {
  if (store) return store;
  if (!hasSupabaseConfig(env)) return null;
  try {
    return createSupabaseShopCatalogStore(env);
  } catch {
    return null;
  }
}

/**
 * POST /v1/shop/checkout
 * Creates Stripe Checkout for one active catalog product. The browser sends the product id, never a price.
 */
export async function handleShopCheckout(
  request: Request,
  env: Env,
  deps?: { createSession?: ShopCheckoutCreator; shopStore?: ShopCatalogStore; bookEndpoint?: boolean },
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "shop_checkout_request_invalid" }, 400);
  }

  const store = shopStoreFromEnv(env, deps?.shopStore);
  if (!store) {
    return jsonResponse({ error: "shop_catalog_unavailable" }, 503);
  }

  const prepared = await prepareShopCheckoutSession(
    env,
    getVaultEnvironment(env),
    body,
    store,
    { bookEndpoint: deps?.bookEndpoint === true },
  );
  if (!prepared.ok) {
    return jsonResponse({ error: prepared.reason }, prepared.status);
  }

  const createSession =
    deps?.createSession ??
    ((params: Stripe.Checkout.SessionCreateParams) =>
      createStripeCheckoutSession(env.STRIPE_SECRET_KEY?.trim() ?? "", params));

  let created: { url: string | null };
  try {
    created = await createSession(prepared.params);
  } catch {
    return jsonResponse({ error: "shop_checkout_unavailable" }, 500);
  }
  if (!created.url || !isHostedCheckoutUrl(created.url)) {
    return jsonResponse({ error: "shop_checkout_unavailable" }, 500);
  }
  return jsonResponse({ url: created.url }, 200);
}
