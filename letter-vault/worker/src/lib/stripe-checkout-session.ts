import type { Env, VaultEnvironment } from "../env";
import { normalizeEmailLocale } from "./email-locale";
import {
  configuredStripePriceId,
  isPublicCheckoutPackage,
  lockedStripePackage,
  STRIPE_CHECKOUT_PACKAGES,
  stripePriceCatalogForEnvironment,
  type StripeCatalogProduct,
  type StripeCheckoutPackageId,
} from "./stripe-price-catalog";
import type Stripe from "stripe";

export type StripeCheckoutPrepareResult =
  | { ok: true; params: Stripe.Checkout.SessionCreateParams }
  | {
      ok: false;
      status: 400 | 503;
      reason:
        | "stripe_checkout_request_invalid"
        | "stripe_checkout_client_override"
        | "stripe_checkout_package_unknown"
        | "stripe_checkout_not_configured";
    };

function sameLockedProduct(left: StripeCatalogProduct, right: StripeCatalogProduct): boolean {
  return (
    left.product_type === right.product_type &&
    left.collection_mechanism === right.collection_mechanism &&
    left.letters_allowed === right.letters_allowed &&
    left.currency === right.currency &&
    left.unit_amount_cents === right.unit_amount_cents &&
    left.tax_behavior === right.tax_behavior &&
    left.price_type === right.price_type
  );
}

function keyMatchesEnvironment(environment: VaultEnvironment, secretKey: string): boolean {
  if (environment === "production") {
    return secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_");
  }
  return secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_");
}

export function stripeCheckoutReturnUrls(
  uiBaseUrl: string | undefined,
  locale: "en" | "hr" = "en",
): { success_url: string; cancel_url: string } | null {
  const raw = uiBaseUrl?.trim() ?? "";
  if (!raw) return null;
  let base: URL;
  try {
    base = new URL(raw);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || base.username || base.password) return null;
  const origin = base.origin;
  const lang = locale === "hr" ? "hr" : "en";
  const success = new URL("/letter-vault/checkout-success.html", `${origin}/`);
  const cancel = new URL("/letter-vault/checkout-cancelled.html", `${origin}/`);
  success.searchParams.set("lang", lang);
  cancel.searchParams.set("lang", lang);
  return {
    success_url: success.toString(),
    cancel_url: cancel.toString(),
  };
}

/**
 * Builds a hosted Checkout Session from the package id only.
 * Price, letter count, and Price ID in the request are rejected.
 * Tax calculation stays off until the tax obligation is confirmed.
 */
export function prepareStripeCheckoutSession(
  env: Env,
  environment: VaultEnvironment,
  body: unknown,
): StripeCheckoutPrepareResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, reason: "stripe_checkout_request_invalid" };
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  // Package, immediate service, and optional UI locale. affiliate_token is ignored
  // here and applied only by the route when the pilot flag is on. Price and
  // return URL overrides stay rejected.
  if (
    keys.some(
      (key) =>
        key !== "package" &&
        key !== "immediate_service_requested" &&
        key !== "ui_locale" &&
        key !== "affiliate_token",
    )
  ) {
    return { ok: false, status: 400, reason: "stripe_checkout_client_override" };
  }
  if (typeof record.package !== "string") {
    return { ok: false, status: 400, reason: "stripe_checkout_request_invalid" };
  }
  // Purchaser must request immediate service start before Checkout opens.
  // Stored on the Stripe Session (metadata) so it is bound to cs_… id — no DB migration.
  if (record.immediate_service_requested !== true) {
    return { ok: false, status: 400, reason: "stripe_checkout_request_invalid" };
  }
  if (record.ui_locale != null) {
    if (typeof record.ui_locale !== "string") {
      return { ok: false, status: 400, reason: "stripe_checkout_request_invalid" };
    }
    const raw = record.ui_locale.trim().toLowerCase();
    if (raw !== "en" && raw !== "hr") {
      return { ok: false, status: 400, reason: "stripe_checkout_request_invalid" };
    }
  }
  const uiLocale = normalizeEmailLocale(
    typeof record.ui_locale === "string" ? record.ui_locale : "en",
  );
  const locked = lockedStripePackage(record.package);
  if (!locked || !isPublicCheckoutPackage(record.package)) {
    return { ok: false, status: 400, reason: "stripe_checkout_package_unknown" };
  }

  const packageId = record.package as StripeCheckoutPackageId;
  const secretKey = env.STRIPE_SECRET_KEY?.trim() ?? "";
  const urls = stripeCheckoutReturnUrls(env.LETTER_VAULT_UI_BASE_URL, uiLocale);
  const priceId = configuredStripePriceId(env, packageId);
  if (!secretKey || !keyMatchesEnvironment(environment, secretKey) || !urls || !priceId) {
    return { ok: false, status: 503, reason: "stripe_checkout_not_configured" };
  }

  if (environment === "development") {
    if (priceId !== STRIPE_CHECKOUT_PACKAGES[packageId]) {
      return { ok: false, status: 503, reason: "stripe_checkout_not_configured" };
    }
  } else {
    const built = stripePriceCatalogForEnvironment(env, environment);
    if (!built.ok) {
      return { ok: false, status: 503, reason: "stripe_checkout_not_configured" };
    }
    const configured = built.catalog[priceId];
    if (!configured || !sameLockedProduct(configured, locked)) {
      return { ok: false, status: 503, reason: "stripe_checkout_not_configured" };
    }
  }

  const requestedAt = new Date().toISOString();
  return {
    ok: true,
    params: {
      mode: "payment",
      locale: uiLocale,
      adaptive_pricing: { enabled: true },
      billing_address_collection: "required",
      name_collection: { individual: { enabled: true, optional: false } },
      allow_promotion_codes: false,
      success_url: urls.success_url,
      cancel_url: urls.cancel_url,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: {
        immediate_service_requested: "true",
        immediate_service_requested_at: requestedAt,
        package_id: packageId,
        ui_locale: uiLocale,
      },
    },
  };
}
