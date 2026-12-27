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
  /** Shop product id from session metadata. Absent for Letter Vault checkout. */
  metadata_product?: string | null;
  /** Shop digital-content consent copied from checkout metadata. */
  metadata_consent_given?: string | null;
  metadata_consent_text?: string | null;
  metadata_consent_at?: string | null;
  /** Checkout Session created time, unix seconds. Used to keep book download links stable. */
  created?: number | null;
  /** Server-written partner code. Absent when the pilot is off or the buyer declined. */
  metadata_affiliate_code?: string | null;
  /** Stripe total_details.amount_tax. Null means Stripe did not report tax. */
  amount_tax?: number | null;
  /** True only when Stripe Tax finished. A zero without this flag is unknown. */
  tax_calculation_complete?: boolean;
  payment_intent_id?: string | null;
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
  const metaProduct =
    typeof meta.product === "string" && meta.product.trim() !== ""
      ? meta.product.trim()
      : null;
  const metaConsentGiven =
    typeof meta.consent_given === "string" && meta.consent_given.trim() !== ""
      ? meta.consent_given.trim()
      : null;
  const metaConsentText =
    typeof meta.consent_text === "string" && meta.consent_text.trim() !== ""
      ? meta.consent_text.trim()
      : null;
  const metaConsentAt =
    typeof meta.consent_at === "string" && meta.consent_at.trim() !== ""
      ? meta.consent_at.trim()
      : null;
  const affiliateCode =
    typeof meta.affiliate_code === "string" && meta.affiliate_code.trim() !== ""
      ? meta.affiliate_code.trim().toLowerCase()
      : null;
  const reportedTax = session.total_details?.amount_tax;
  const automaticTax = session.automatic_tax;
  const paymentIntent = session.payment_intent;
  const paymentIntentId =
    typeof paymentIntent === "string"
      ? paymentIntent
      : paymentIntent && typeof paymentIntent === "object" && "id" in paymentIntent
        ? paymentIntent.id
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
    metadata_product: metaProduct,
    metadata_consent_given: metaConsentGiven,
    metadata_consent_text: metaConsentText,
    metadata_consent_at: metaConsentAt,
    created: typeof session.created === "number" ? session.created : null,
    metadata_affiliate_code: affiliateCode,
    amount_tax: typeof reportedTax === "number" ? reportedTax : null,
    tax_calculation_complete: automaticTax?.enabled === true && automaticTax.status === "complete",
    payment_intent_id: paymentIntentId,
  };
}
