import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { jsonResponse } from "./access-response";
import { BOOK_SENDER, bookDownloadEmail } from "../email/templates/book-download";
import { sendViaResend } from "../email/resend-client";
import type { RetrievedCheckoutSession } from "./stripe-checkout-retrieve";
import {
  bookDownloadExpiry,
  bookDownloadSecret,
  signBookDownloadToken,
} from "./book-download-token";
import { bookFulfillmentPriceId } from "./book-checkout-session";
import {
  BOOK_AMOUNT_CENTS,
  BOOK_CURRENCY,
  BOOK_PRODUCT_ID,
} from "./book-product";
import type { ShopCatalogStore } from "./shop-catalog";

const PAID_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

export type BookEmailSender = (input: {
  to: string;
  subject: string;
  html: string;
  text: string;
  from: string;
}) => Promise<{ ok: boolean }>;

type PriceShape = {
  id?: unknown;
  currency?: unknown;
  unit_amount?: unknown;
  type?: unknown;
  recurring?: unknown;
};

function singleBookPrice(session: RetrievedCheckoutSession): PriceShape | null {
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

function bookPaymentAccepted(
  session: RetrievedCheckoutSession,
  eventType: string,
  expected: { priceId: string; live: boolean },
): boolean {
  if (!PAID_EVENT_TYPES.has(eventType)) return false;
  if (session.livemode !== expected.live) return false;
  if (session.mode !== "payment" || session.payment_status !== "paid") return false;
  if (session.currency !== BOOK_CURRENCY) return false;
  if (session.amount_total !== BOOK_AMOUNT_CENTS) return false;
  if (session.metadata_product !== BOOK_PRODUCT_ID) return false;
  const prefix = expected.live ? "cs_live_" : "cs_test_";
  if (!session.id.startsWith(prefix)) return false;
  if (typeof session.created !== "number" || !Number.isSafeInteger(session.created)) return false;
  const price = singleBookPrice(session);
  if (!price) return false;
  if (price.id !== expected.priceId) return false;
  if (price.currency !== BOOK_CURRENCY || price.unit_amount !== BOOK_AMOUNT_CENTS) return false;
  if (price.type != null && price.type !== "one_time") return false;
  if (price.recurring != null) return false;
  const email = session.customer_email?.trim() ?? "";
  return email.includes("@");
}

/**
 * Confirmed sandbox payment for the book. Sends the same link on every retry.
 * This does not issue Letter Vault access.
 */
export async function fulfillBookPurchase(
  env: Env,
  request: Request,
  session: RetrievedCheckoutSession,
  eventType: string,
  send?: BookEmailSender,
  store?: ShopCatalogStore,
): Promise<Response> {
  const environment = getVaultEnvironment(env);
  const priceId = bookFulfillmentPriceId(env, environment);
  if (!priceId) {
    return jsonResponse({ error: "book_checkout_not_configured" }, 400);
  }
  if (!bookPaymentAccepted(session, eventType, { priceId, live: environment === "production" })) {
    return jsonResponse({ error: "book_payment_not_eligible" }, 400);
  }
  const secret = bookDownloadSecret(env);
  if (!secret || session.created == null) {
    return jsonResponse({ error: "book_download_not_configured" }, 503);
  }

  const token = await signBookDownloadToken(secret, {
    sessionId: session.id,
    expiresAt: bookDownloadExpiry(session.created),
  });
  const downloadUrl = `${new URL(request.url).origin}/v1/shop/book/download?token=${encodeURIComponent(token)}`;
  let emailNote: string | null = null;
  let emailSubject: string | null = null;
  if (store) {
    try {
      const product = await store.getProduct(BOOK_PRODUCT_ID);
      emailNote = product?.email_note ?? null;
      emailSubject = product?.email_subject ?? null;
    } catch {
      emailNote = null;
      emailSubject = null;
    }
  }
  const message = bookDownloadEmail(downloadUrl, emailNote, emailSubject);
  const deliver =
    send ??
    (async (input) => {
      const result = await sendViaResend(env, { ...input, shop: true });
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
  return jsonResponse({ received: true }, 200);
}
