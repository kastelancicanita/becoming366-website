import type Stripe from "stripe";
import type { Env, VaultEnvironment } from "../env";
import { BOOK_PRODUCT_ID, BOOK_SANDBOX_PRICE_ID } from "./book-product";
import { shopConsentAccepted, shopConsentMetadata } from "./shop-catalog";

export type BookCheckoutPrepareResult =
  | { ok: true; params: Stripe.Checkout.SessionCreateParams }
  | {
      ok: false;
      status: 400 | 503;
      reason:
        | "book_checkout_request_invalid"
        | "book_checkout_product_unknown"
        | "book_checkout_not_configured";
    };

function uiBase(env: Env): string | null {
  const base = (env.BOOK_UI_BASE_URL || env.LETTER_VAULT_UI_BASE_URL)?.trim().replace(/\/+$/g, "") ?? "";
  if (!base) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin === base || url.pathname === "/" ? url.origin : null;
  } catch {
    return null;
  }
}

function productionLivePrice(env: Env): string | null {
  const price = env.STRIPE_PRICE_BOOK_LIFE?.trim() ?? "";
  const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!price.startsWith("price_") || price === BOOK_SANDBOX_PRICE_ID) return null;
  if (!key.startsWith("sk_live_") && !key.startsWith("rk_live_")) return null;
  return price;
}

/** Paid live sessions can be delivered even while the public button is off. */
export function bookFulfillmentPriceId(env: Env, environment: VaultEnvironment): string | null {
  if (environment === "production") return productionLivePrice(env);
  return configuredBookPriceId(env, environment);
}

/**
 * The browser sends the product id, never a price.
 * Sandbox accepts only the known test price. Public production checkout stays
 * off until BOOK_SALES_ENABLED is exactly "true". The private review link is retired.
 */
export function configuredBookPriceId(env: Env, environment: VaultEnvironment): string | null {
  if (environment === "production") {
    if (env.BOOK_SALES_ENABLED !== "true") return null;
    return productionLivePrice(env);
  }
  if ((env.STRIPE_PRICE_BOOK_LIFE?.trim() ?? "") !== BOOK_SANDBOX_PRICE_ID) return null;
  const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) return null;
  return BOOK_SANDBOX_PRICE_ID;
}

export function prepareBookCheckoutSession(
  env: Env,
  environment: VaultEnvironment,
  body: unknown,
): BookCheckoutPrepareResult {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, reason: "book_checkout_request_invalid" };
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.some((key) => key !== "product" && key !== "review_token" && key !== "consent_given" && key !== "consent_text")) {
    return { ok: false, status: 400, reason: "book_checkout_request_invalid" };
  }
  if (!shopConsentAccepted(body)) {
    return { ok: false, status: 400, reason: "book_checkout_request_invalid" };
  }
  if (record.product !== BOOK_PRODUCT_ID) {
    return { ok: false, status: 400, reason: "book_checkout_product_unknown" };
  }
  if (record.review_token != null && typeof record.review_token !== "string") {
    return { ok: false, status: 400, reason: "book_checkout_request_invalid" };
  }

  const priceId = configuredBookPriceId(env, environment);
  const base = uiBase(env);
  if (!priceId || !base) {
    return { ok: false, status: 503, reason: "book_checkout_not_configured" };
  }

  const page = `${base}/shop/the-life-you-havent-lived-yet.html`;
  return {
    ok: true,
    params: {
      mode: "payment",
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${page}?checkout=success`,
      cancel_url: `${page}?checkout=cancelled`,
      metadata: { product: BOOK_PRODUCT_ID, ...shopConsentMetadata() },
    },
  };
}
