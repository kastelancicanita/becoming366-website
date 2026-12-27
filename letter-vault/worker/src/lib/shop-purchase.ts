import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { jsonResponse } from "./access-response";
import { BOOK_SENDER, bookDownloadEmail } from "../email/templates/book-download";
import { downloadLabelForFile, shopDownloadEmail } from "../email/templates/shop-download";
import { sendViaResend } from "../email/resend-client";
import type { RetrievedCheckoutSession } from "./stripe-checkout-retrieve";
import {
  bookDownloadExpiry,
  bookDownloadSecret,
  signBookDownloadToken,
  signShopDownloadToken,
} from "./book-download-token";
import {
  BOOK_PDF_OBJECT_KEY,
  BOOK_PRODUCT_ID,
} from "./book-product";
import {
  fileKeysForPurchase,
  fulfillmentPriceIdsForProduct,
  priceEurToCents,
  type ShopCatalogStore,
  type ShopProduct,
} from "./shop-catalog";
import type { BookEmailSender } from "./book-purchase";

const PAID_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

type PriceShape = {
  id?: unknown;
  currency?: unknown;
  unit_amount?: unknown;
  type?: unknown;
  recurring?: unknown;
};

function singlePrice(session: RetrievedCheckoutSession): PriceShape | null {
  const lineItems = session.line_items;
  if (lineItems == null || typeof lineItems !== "object") return null;
  const data = (lineItems as { data?: unknown }).data;
  if (!Array.isArray(data) || data.length !== 1) return null;
  const item = data[0];
  if (item == null || typeof item !== "object") return null;
  const row = item as { quantity?: unknown; price?: unknown };
  if (row.quantity !== 1) return null;
  if (row.price == null || typeof row.price !== "object") return null;
  return row.price as PriceShape;
}

function paymentAccepted(
  session: RetrievedCheckoutSession,
  eventType: string,
  product: ShopProduct,
  expected: { priceIds: string[]; live: boolean; amountCents: number },
): boolean {
  if (!PAID_EVENT_TYPES.has(eventType)) return false;
  if (session.livemode !== expected.live) return false;
  if (session.mode !== "payment" || session.payment_status !== "paid") return false;
  if (session.currency !== "eur") return false;
  if (session.amount_total !== expected.amountCents) return false;
  if (session.metadata_product !== product.id) return false;
  const prefix = expected.live ? "cs_live_" : "cs_test_";
  if (!session.id.startsWith(prefix)) return false;
  if (typeof session.created !== "number" || !Number.isSafeInteger(session.created)) return false;
  const price = singlePrice(session);
  if (!price || typeof price.id !== "string" || !expected.priceIds.includes(price.id)) return false;
  if (price.currency !== "eur" || price.unit_amount !== expected.amountCents) return false;
  if (price.type != null && price.type !== "one_time") return false;
  if (price.recurring != null) return false;
  const email = session.customer_email?.trim() ?? "";
  return email.includes("@");
}

function downloadName(fileKey: string): string {
  return fileKey.split("/").pop() || "download";
}

export async function fulfillShopPurchase(
  env: Env,
  request: Request,
  session: RetrievedCheckoutSession,
  eventType: string,
  store: ShopCatalogStore,
  send?: BookEmailSender,
): Promise<Response> {
  const productId = session.metadata_product?.trim() ?? "";
  let product: ShopProduct | null;
  try {
    product = productId ? await store.getProduct(productId) : null;
  } catch {
    return jsonResponse({ error: "shop_catalog_unavailable" }, 503);
  }
  if (!product) {
    return jsonResponse({ error: "shop_product_unknown" }, 400);
  }
  const amountCents = product.price_eur == null ? null : priceEurToCents(product.price_eur);
  const environment = getVaultEnvironment(env);
  const priceIds = fulfillmentPriceIdsForProduct(env, environment, product);
  if (amountCents == null || priceIds.length === 0) {
    return jsonResponse({ error: "shop_checkout_not_configured" }, 400);
  }
  if (!paymentAccepted(session, eventType, product, {
    priceIds,
    live: environment === "production",
    amountCents,
  })) {
    return jsonResponse({ error: "shop_payment_not_eligible" }, 400);
  }

  const secret = bookDownloadSecret(env);
  if (!secret || session.created == null) {
    return jsonResponse({ error: "book_download_not_configured" }, 503);
  }

  let order;
  try {
    order = await store.insertPaidOrder({
      product_id: product.id,
      customer_email: session.customer_email?.trim() ?? "",
      stripe_session_id: session.id,
      amount_eur: amountCents / 100,
    });
  } catch {
    return jsonResponse({ error: "shop_order_unrecorded" }, 500);
  }
  if (order.status === "fulfilled") {
    return jsonResponse({ received: true }, 200);
  }

  let fileKeys: string[] | null;
  try {
    fileKeys = await fileKeysForPurchase(store, product);
  } catch {
    return jsonResponse({ error: "shop_catalog_unavailable" }, 503);
  }
  if (!fileKeys) {
    return jsonResponse({ error: "shop_files_unavailable" }, 500);
  }

  const origin = new URL(request.url).origin;
  const expiresAt = bookDownloadExpiry(session.created);
  const onlyBookFile =
    product.id === BOOK_PRODUCT_ID &&
    fileKeys.length === 1 &&
    fileKeys[0] === BOOK_PDF_OBJECT_KEY;

  let message: { subject: string; html: string; text: string };
  if (onlyBookFile) {
    const token = await signBookDownloadToken(secret, { sessionId: session.id, expiresAt });
    const downloadUrl = `${origin}/v1/shop/book/download?token=${encodeURIComponent(token)}`;
    message = bookDownloadEmail(downloadUrl);
  } else {
    const links = [];
    for (const [index, fileKey] of fileKeys.entries()) {
      const token = await signShopDownloadToken(secret, {
        sessionId: session.id,
        expiresAt,
        productId: product.id,
        fileKey,
      });
      links.push({
        label: downloadLabelForFile(fileKey, index, fileKeys.length),
        url: `${origin}/v1/shop/download?token=${encodeURIComponent(token)}`,
      });
    }
    message = shopDownloadEmail(product.name, links);
  }

  const deliver =
    send ??
    (async (input) => {
      const result = await sendViaResend(env, input);
      return { ok: result.ok };
    });
  const sent = await deliver({
    to: session.customer_email?.trim() ?? "",
    from: BOOK_SENDER,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
  if (!sent.ok) {
    return jsonResponse({ error: "book_download_email_failed" }, 500);
  }
  try {
    await store.markOrderFulfilled(session.id);
  } catch {
    return jsonResponse({ error: "shop_order_unrecorded" }, 500);
  }
  return jsonResponse({ received: true }, 200);
}

export function shopDownloadFilename(fileKey: string): string {
  return downloadName(fileKey).replace(/"/g, "");
}
