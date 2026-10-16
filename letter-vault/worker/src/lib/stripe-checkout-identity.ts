/**
 * Identifiers a future payment handler can store for one Stripe Checkout Session.
 *
 * A string that matches the Checkout Session id shape is not a confirmed payment.
 * This function does not call Stripe, does not write a database row, and does not
 * issue Letter Vault access.
 */

export const STRIPE_CHECKOUT_SOURCE = "stripe" as const;

const WELCOME_STRIPE_KEY_PREFIX = "WELCOME-stripe-" as const;

/**
 * Documented Checkout Session id shape: cs_test_… or cs_live_….
 * The suffix length is a local bound so empty and truncated ids are rejected.
 * It is not a claim that Stripe issued the id or that the session is paid.
 */
const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{8,247}$/;

export type StripeCheckoutAccessIdentity = {
  source: typeof STRIPE_CHECKOUT_SOURCE;
  external_order_ref: string;
  welcome_idempotency_key: string;
};

export function prepareStripeCheckoutAccessIdentity(
  checkoutSessionId: string,
): StripeCheckoutAccessIdentity {
  if (checkoutSessionId !== checkoutSessionId.trim() || !CHECKOUT_SESSION_ID.test(checkoutSessionId)) {
    throw new Error("stripe_checkout_session_id_invalid");
  }

  return {
    source: STRIPE_CHECKOUT_SOURCE,
    external_order_ref: checkoutSessionId,
    welcome_idempotency_key: `${WELCOME_STRIPE_KEY_PREFIX}${checkoutSessionId}`,
  };
}
