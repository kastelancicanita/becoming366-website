/**
 * Production-safe idempotency keys for Letter Vault outbound email.
 * One stable key per logical send — survives retries without duplicate provider delivery.
 */

const FUTURE_LETTER_DELIVERY_PREFIX = "LV-DELIVERY-" as const;
const WELCOME_PREFIX = "WELCOME-" as const;

/**
 * One welcome email per staging order.
 * The entitlement unique index stops a second row; this key stops a second send.
 */
export function welcomeEmailIdempotencyKey(
  source: string,
  externalOrderRef: string,
): string {
  const src = source.trim();
  const ref = externalOrderRef.trim();
  if (src !== "manual_staging") {
    throw new Error("welcome_source_not_supported");
  }
  if (!ref) {
    throw new Error("order_ref_required_for_welcome_idempotency");
  }
  return `${WELCOME_PREFIX}${src}-${ref}`;
}

/** Future-letter body delivery (Resend verified / MailerSend Surprise). */
export function futureLetterDeliveryIdempotencyKey(letterId: string): string {
  const id = letterId.trim();
  if (!id) {
    throw new Error("letter_id_required_for_delivery_idempotency");
  }
  return `${FUTURE_LETTER_DELIVERY_PREFIX}${id}`;
}
