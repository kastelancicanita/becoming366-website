import type Stripe from "stripe";
import type { Env, VaultEnvironment } from "../env";
import { BOOK_PRODUCT_ID } from "./book-product";
import {
  checkoutPriceIdForProduct,
  readProductIdFromBody,
  shopConsentAccepted,
  shopConsentMetadata,
  shopUiBase,
  type ShopCatalogStore,
  type ShopProduct,
} from "./shop-catalog";

export type ShopCheckoutPrepareResult =
  | { ok: true; params: Stripe.Checkout.SessionCreateParams; product: ShopProduct }
  | {
      ok: false;
      status: 400 | 404 | 503;
      reason:
        | "shop_checkout_request_invalid"
        | "shop_checkout_product_unknown"
        | "shop_checkout_product_inactive"
        | "shop_checkout_not_configured"
        | "shop_checkout_consent_required"
        | "shop_catalog_unavailable";
    };

function allowedCheckoutKeys(record: Record<string, unknown>, bookEndpoint: boolean): boolean {
  const allowed = bookEndpoint
    ? new Set(["product", "product_id", "review_token", "consent_given", "consent_text"])
    : new Set(["product", "product_id", "consent_given", "consent_text"]);
  return Object.keys(record).every((key) => allowed.has(key));
}

export async function prepareShopCheckoutSession(
  env: Env,
  environment: VaultEnvironment,
  body: unknown,
  store: ShopCatalogStore,
  options?: { bookEndpoint?: boolean },
): Promise<ShopCheckoutPrepareResult> {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, reason: "shop_checkout_request_invalid" };
  }
  const record = body as Record<string, unknown>;
  if (!allowedCheckoutKeys(record, options?.bookEndpoint === true)) {
    return { ok: false, status: 400, reason: "shop_checkout_request_invalid" };
  }
  if (record.review_token != null && typeof record.review_token !== "string") {
    return { ok: false, status: 400, reason: "shop_checkout_request_invalid" };
  }
  if (!shopConsentAccepted(body)) {
    return { ok: false, status: 400, reason: "shop_checkout_consent_required" };
  }
  const productId = readProductIdFromBody(body);
  if (!productId) {
    return { ok: false, status: 400, reason: "shop_checkout_request_invalid" };
  }
  if (options?.bookEndpoint && productId !== BOOK_PRODUCT_ID) {
    return { ok: false, status: 400, reason: "shop_checkout_product_unknown" };
  }

  let product: ShopProduct | null;
  try {
    product = await store.getProduct(productId);
  } catch {
    return { ok: false, status: 503, reason: "shop_catalog_unavailable" };
  }
  if (!product) {
    return { ok: false, status: 404, reason: "shop_checkout_product_unknown" };
  }
  if (!product.active) {
    return { ok: false, status: 400, reason: "shop_checkout_product_inactive" };
  }

  const priceId = checkoutPriceIdForProduct(env, environment, product);
  const base = shopUiBase(env);
  if (!priceId || !base || product.price_eur == null) {
    return { ok: false, status: 503, reason: "shop_checkout_not_configured" };
  }

  const bookPage = product.id === BOOK_PRODUCT_ID;
  const successPath = bookPage
    ? `${base}/shop/the-life-you-havent-lived-yet.html?checkout=success`
    : `${base}/shop.html?checkout=success`;
  const cancelPath = bookPage
    ? `${base}/shop/the-life-you-havent-lived-yet.html?checkout=cancelled`
    : `${base}/shop.html?checkout=cancelled`;

  return {
    ok: true,
    product,
    params: {
      mode: "payment",
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successPath,
      cancel_url: cancelPath,
      metadata: { product: product.id, ...shopConsentMetadata() },
    },
  };
}
