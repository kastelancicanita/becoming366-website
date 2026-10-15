import { maskEmail } from "../crypto/management-token";

export interface LetterDeliveryDisplayInput {
  recipient_email: string | null;
  delivery_email_verified_at: string | null;
  delivery_email_mode?: string | null;
}

export interface LetterDeliveryDisplayFields {
  has_delivery_email: boolean;
  delivery_email_masked: string | null;
  pending_delivery_email_masked: string | null;
  delivery_email_pending_verification: boolean;
  delivery_email_mode: string | null;
}

/** Customer-facing delivery email state for a sealed letter (Verify Now / Surprise lifecycle). */
export function letterDeliveryEmailPublicFields(
  letter: LetterDeliveryDisplayInput,
  pendingNewEmail: string | null | undefined,
): LetterDeliveryDisplayFields {
  const mode = letter.delivery_email_mode ?? null;
  const isSurpriseActive =
    mode === "surprise" && Boolean(letter.recipient_email);
  const isVerifiedActive =
    Boolean(letter.recipient_email) && Boolean(letter.delivery_email_verified_at);
  const hasActiveEmail = isSurpriseActive || isVerifiedActive;

  const pendingVerification =
    Boolean(pendingNewEmail) ||
    (Boolean(letter.recipient_email) &&
      mode === "verified" &&
      !letter.delivery_email_verified_at);

  return {
    has_delivery_email: hasActiveEmail,
    delivery_email_masked:
      hasActiveEmail && letter.recipient_email
        ? maskEmail(letter.recipient_email)
        : null,
    pending_delivery_email_masked: pendingNewEmail
      ? maskEmail(pendingNewEmail)
      : null,
    delivery_email_pending_verification: pendingVerification,
    delivery_email_mode: mode,
  };
}
