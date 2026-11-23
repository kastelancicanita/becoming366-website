import Stripe from "stripe";

/**
 * Checkout Session fields taken from the Stripe API after signature verification.
 * line_items are not trusted from the webhook body. Customer name and address are omitted.
 */
export type RetrievedCheckoutSession = {
  id: string;
  livemode: boolean;
  mode: string | null;
  payment_status: string | null;
  currency: string | null;
  amount_subtotal: number | null;
  amount_total: number | null;
  presentment_details: unknown;
  customer_email: string | null;
  line_items: unknown;
  /** Stripe Checkout UI locale (may be "auto"). */
  locale: string | null;
  /** Purchaser UI language from session metadata (en|hr), if set at checkout. */
  metadata_ui_locale: string | null;
};

export async function retrieveStripeCheckoutSession(
  secretKey: string,
  sessionId: string,
): Promise<RetrievedCheckoutSession> {
  const stripe = new Stripe(secretKey, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 0,
  });
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["line_items", "line_items.data.price"],
  });
  const detailsEmail = session.customer_details?.email ?? null;
  const customerEmail =
    typeof detailsEmail === "string" && detailsEmail.trim() !== ""
      ? detailsEmail
      : session.customer_email;
  const meta = session.metadata ?? {};
  const metaUi =
    typeof meta.ui_locale === "string" && meta.ui_locale.trim() !== ""
      ? meta.ui_locale.trim()
      : null;
  return {
    id: session.id,
    livemode: session.livemode,
    mode: session.mode,
    payment_status: session.payment_status,
    currency: session.currency,
    amount_subtotal: session.amount_subtotal,
    amount_total: session.amount_total,
    presentment_details: session.presentment_details ?? null,
    customer_email: customerEmail,
    line_items: session.line_items ?? null,
    locale: typeof session.locale === "string" ? session.locale : null,
    metadata_ui_locale: metaUi,
  };
}
