import Stripe from "stripe";

/**
 * Verifies a Stripe webhook with the official SDK.
 * constructEventAsync plus SubtleCrypto is the Workers-compatible path.
 * The raw body must be the exact request text. This function does not log.
 */

const cryptoProvider = Stripe.createSubtleCryptoProvider();

export async function verifyStripeWebhookEvent(
  rawBody: string,
  signatureHeader: string,
  webhookSecret: string,
): Promise<Stripe.Event> {
  return Stripe.webhooks.constructEventAsync(
    rawBody,
    signatureHeader,
    webhookSecret,
    Stripe.webhooks.DEFAULT_TOLERANCE,
    cryptoProvider,
  );
}

export function stripeSignatureFailure(err: unknown): "expired" | "invalid" | null {
  if (!(err instanceof Stripe.errors.StripeSignatureVerificationError)) return null;
  return err.message.includes("Timestamp outside the tolerance zone") ? "expired" : "invalid";
}
