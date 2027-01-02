/**
 * Production-safe idempotency keys for Letter Vault outbound email.
 * One stable key per logical send — survives retries without duplicate provider delivery.
 */

const FUTURE_LETTER_DELIVERY_PREFIX = "LV-DELIVERY-" as const;
const WELCOME_PREFIX = "WELCOME-" as const;
const STRIPE_ACCESS_RECOVERY_PREFIX = "ACCESS-RECOVERY-stripe-" as const;

/**
 * Checkout Session id shape: cs_test_… or cs_live_….
 * The suffix length rejects empty and truncated ids.
 * A match is not a claim that Stripe issued the id or that the session is paid.
 */
const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{8,247}$/;

/**
 * One welcome email per order.
 * The entitlement unique index stops a second row; this key stops a second send.
 * manual_staging keeps the trimmed order reference.
 * stripe accepts only an unpadded Checkout Session id and uses that id unchanged.
 */
export function welcomeEmailIdempotencyKey(
  source: string,
  externalOrderRef: string,
): string {
  const src = source.trim();
  if (src === "manual_staging") {
    const ref = externalOrderRef.trim();
    if (!ref) {
      throw new Error("order_ref_required_for_welcome_idempotency");
    }
    return `${WELCOME_PREFIX}${src}-${ref}`;
  }
  if (src === "stripe") {
    if (
      externalOrderRef !== externalOrderRef.trim() ||
      !CHECKOUT_SESSION_ID.test(externalOrderRef)
    ) {
      throw new Error("stripe_checkout_session_id_invalid");
    }
    return `${WELCOME_PREFIX}${src}-${externalOrderRef}`;
  }
  if (src === "gift") {
    const ref = externalOrderRef.trim();
    if (!ref || !/^GIFT-[a-z0-9][a-z0-9_-]{0,62}$/i.test(ref)) {
      throw new Error("gift_order_ref_invalid_for_welcome_idempotency");
    }
    return `${WELCOME_PREFIX}${src}-${ref}`;
  }
  throw new Error("welcome_source_not_supported");
}

/**
 * One automatic access-recovery notice per Stripe Checkout Session.
 * Retries reuse this key. It is not the customer-requested recovery key.
 */
export function stripeAccessRecoveryIdempotencyKey(checkoutSessionId: string): string {
  if (
    checkoutSessionId !== checkoutSessionId.trim() ||
    !CHECKOUT_SESSION_ID.test(checkoutSessionId)
  ) {
    throw new Error("stripe_checkout_session_id_invalid");
  }
  return `${STRIPE_ACCESS_RECOVERY_PREFIX}${checkoutSessionId}`;
}

/** Future-letter body delivery (Resend verified / MailerSend Surprise). */
export function futureLetterDeliveryIdempotencyKey(letterId: string): string {
  const id = letterId.trim();
  if (!id) {
    throw new Error("letter_id_required_for_delivery_idempotency");
  }
  return `${FUTURE_LETTER_DELIVERY_PREFIX}${id}`;
}
