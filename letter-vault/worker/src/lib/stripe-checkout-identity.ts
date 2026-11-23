import { welcomeEmailIdempotencyKey } from "./idempotency-keys";

/**
 * Identifiers a future payment handler can store for one Stripe Checkout Session.
 *
 * A string that matches the Checkout Session id shape is not a confirmed payment.
 * This function does not call Stripe, does not write a database row, and does not
 * issue Letter Vault access. The welcome key comes from welcomeEmailIdempotencyKey.
 */

export const STRIPE_CHECKOUT_SOURCE = "stripe" as const;

export type StripeCheckoutAccessIdentity = {
  source: typeof STRIPE_CHECKOUT_SOURCE;
  external_order_ref: string;
  welcome_idempotency_key: string;
};

export function prepareStripeCheckoutAccessIdentity(
  checkoutSessionId: string,
): StripeCheckoutAccessIdentity {
  return {
    source: STRIPE_CHECKOUT_SOURCE,
    external_order_ref: checkoutSessionId,
    welcome_idempotency_key: welcomeEmailIdempotencyKey(
      STRIPE_CHECKOUT_SOURCE,
      checkoutSessionId,
    ),
  };
}
