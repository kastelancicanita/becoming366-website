import type { Env, VaultEnvironment } from "../env";
import { getVaultEnvironment } from "../env";
import { jsonResponse } from "../lib/access-response";
import {
  retrieveStripeCheckoutSession,
  type RetrievedCheckoutSession,
} from "../lib/stripe-checkout-retrieve";
import { prepareStripeCheckoutAccessIdentity } from "../lib/stripe-checkout-identity";
import { assessStripeCheckoutPayment } from "../lib/stripe-checkout-payment";
import { stripePriceCatalogForEnvironment } from "../lib/stripe-price-catalog";
import { fulfillConfirmedStripePurchase } from "../db/stripe-purchases";
import type { StripeFulfillmentInput, StripeFulfillmentResult } from "../lib/stripe-purchase-fulfillment";
import { emailLocaleFromStripeCheckout } from "../lib/email-locale";
import {
  stripeSignatureFailure,
  verifyStripeWebhookEvent,
} from "../lib/stripe-webhook-verify";
import type Stripe from "stripe";

const PAID_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

export type StripeWebhookDependencies = {
  verify: (
    rawBody: string,
    signatureHeader: string,
    webhookSecret: string,
  ) => Promise<Stripe.Event>;
  retrieveSession: (sessionId: string) => Promise<RetrievedCheckoutSession>;
  fulfill: (input: StripeFulfillmentInput) => Promise<StripeFulfillmentResult>;
};

function configuredSecret(value: string | undefined): string | null {
  const secret = value?.trim() ?? "";
  return secret === "" ? null : secret;
}

function keyMatchesEnvironment(environment: VaultEnvironment, secretKey: string): boolean {
  if (environment === "production") {
    return secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_");
  }
  return secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_");
}

function environmentAllows(
  environment: VaultEnvironment,
  livemode: boolean,
  sessionId: string,
): boolean {
  const liveId = sessionId.startsWith("cs_live_");
  const testId = sessionId.startsWith("cs_test_");
  return environment === "production" ? livemode && liveId : !livemode && testId;
}

function checkoutSessionId(event: Stripe.Event): string | null {
  const data = event.data?.object as { id?: unknown; object?: unknown } | undefined;
  if (!data || data.object !== "checkout.session" || typeof data.id !== "string") return null;
  return data.id;
}

function purchaserEmail(session: RetrievedCheckoutSession): string {
  return typeof session.customer_email === "string" ? session.customer_email : "";
}

/**
 * POST /v1/webhooks/stripe
 * Signature verification uses the raw body. Nothing is stored or issued before it succeeds.
 * HTTP 200 is returned only when fulfillment reports ok: true.
 */
export async function handleStripeWebhook(
  request: Request,
  env: Env,
  overrides?: Partial<StripeWebhookDependencies>,
): Promise<Response> {
  const rawBody = await request.text();
  const webhookSecret = configuredSecret(env.STRIPE_WEBHOOK_SECRET);
  if (!webhookSecret) {
    return jsonResponse({ error: "stripe_webhook_not_configured" }, 503);
  }

  const deps: StripeWebhookDependencies = {
    verify: verifyStripeWebhookEvent,
    retrieveSession: (sessionId) =>
      retrieveStripeCheckoutSession(env.STRIPE_SECRET_KEY ?? "", sessionId),
    fulfill: (input) => fulfillConfirmedStripePurchase(env, input),
    ...overrides,
  };

  let event: Stripe.Event;
  try {
    event = await deps.verify(rawBody, request.headers.get("stripe-signature") ?? "", webhookSecret);
  } catch (err) {
    const failure = stripeSignatureFailure(err);
    if (failure === "expired") {
      return jsonResponse({ error: "stripe_signature_timestamp_expired" }, 400);
    }
    return jsonResponse({ error: "stripe_signature_invalid" }, 400);
  }

  const secretKey = configuredSecret(env.STRIPE_SECRET_KEY);
  const environment = getVaultEnvironment(env);
  if (!secretKey || !keyMatchesEnvironment(environment, secretKey)) {
    return jsonResponse({ error: "stripe_webhook_not_configured" }, 503);
  }

  if (!PAID_EVENT_TYPES.has(event.type)) {
    return jsonResponse({ error: "stripe_event_not_supported" }, 400);
  }

  const sessionId = checkoutSessionId(event);
  if (!sessionId) {
    return jsonResponse({ error: "stripe_checkout_session_id_invalid" }, 400);
  }
  try {
    prepareStripeCheckoutAccessIdentity(sessionId);
  } catch {
    return jsonResponse({ error: "stripe_checkout_session_id_invalid" }, 400);
  }
  if (typeof event.livemode !== "boolean" || !environmentAllows(environment, event.livemode, sessionId)) {
    return jsonResponse({ error: "stripe_environment_mismatch" }, 400);
  }

  let session: RetrievedCheckoutSession;
  try {
    session = await deps.retrieveSession(sessionId);
  } catch {
    return jsonResponse({ error: "stripe_checkout_retrieve_failed" }, 500);
  }
  if (session.id !== sessionId || session.livemode !== event.livemode) {
    return jsonResponse({ error: "stripe_environment_mismatch" }, 400);
  }
  if (!environmentAllows(environment, session.livemode, session.id)) {
    return jsonResponse({ error: "stripe_environment_mismatch" }, 400);
  }

  const priceCatalog = stripePriceCatalogForEnvironment(env, environment);
  if (!priceCatalog.ok) {
    return jsonResponse({ error: "stripe_webhook_not_configured" }, 503);
  }

  const payment = assessStripeCheckoutPayment(
    {
      environment,
      event_type: event.type,
      livemode: session.livemode,
      session: {
        id: session.id,
        mode: session.mode,
        payment_status: session.payment_status,
        currency: session.currency,
        amount_subtotal: session.amount_subtotal,
        amount_total: session.amount_total,
        presentment_details: session.presentment_details,
        line_items: session.line_items,
      },
    },
    priceCatalog.catalog,
  );
  if (!payment.eligible) {
    return jsonResponse({ error: payment.reason }, 400);
  }

  let result: StripeFulfillmentResult;
  try {
    result = await deps.fulfill({
      payment,
      event_id: event.id,
      purchaser_email: purchaserEmail(session),
      price_catalog: priceCatalog.catalog,
      email_locale: emailLocaleFromStripeCheckout({
        metadataUiLocale: session.metadata_ui_locale,
        sessionLocale: session.locale,
      }),
    });
  } catch {
    return jsonResponse({ error: "stripe_fulfillment_failed" }, 500);
  }

  if (result.ok) {
    return jsonResponse({ received: true }, 200);
  }
  if (
    result.reason === "stripe_fulfillment_notice_unrecorded" ||
    result.reason === "stripe_fulfillment_entitlement_unreadable"
  ) {
    return jsonResponse({ error: result.reason }, 500);
  }
  return jsonResponse({ error: result.reason }, 400);
}
