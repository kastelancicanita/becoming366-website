import type { Env } from "../env";

/** Bump when purchaser first-use confirmation copy changes. */
export const PURCHASER_POLICY_VERSION = "2026-09-v1" as const;

/** Bump when minor guardian declaration copy changes. */
export const MINOR_GUARDIAN_DECLARATION_VERSION = "2026-09-v1" as const;

export const PURCHASER_POLICY_TITLE = "A SMALL PROMISE BEFORE WE BEGIN";

export const PURCHASER_POLICY_BODY =
  "The Letter Vault is made for private letters between people who know each other personally.\nBy continuing, you confirm that you are 18 or older and that you'll use the Vault only for private, personal and lawful communication.";

export const MINOR_GUARDIAN_TITLE = "A LETTER FOR THEIR FUTURE";

export const MINOR_GUARDIAN_BODY =
  "Letters for a minor can only be created by their parent or legal guardian.";

export const MINOR_GUARDIAN_CHECKBOX_TEXT =
  "I confirm that I am this child's parent or legal guardian and that the information I provide is accurate.";

export const RECIPIENT_AGE_QUESTION = "Is this person under 18?";

/** Scope keys for guardian declaration audit records. */
export const MINOR_GUARDIAN_SCOPE_COLLECTION = "collection_shared";

export function minorGuardianScopeForSlot(slotId: string): string {
  return `slot:${slotId}`;
}

export const RECIPIENT_DELIVERY_PRIVACY_HEADING = "WHY ARE YOU RECEIVING THIS?";

export const RECIPIENT_DELIVERY_PRIVACY_BODY =
  "Someone who personally knows you used The Letter Vault to write a private message for future delivery.\nThe Letter Vault processed limited information about you in order to securely store and deliver that message.\nYou were not contacted beforehand because the sender chose a Surprise delivery and revealing the existence of the letter earlier would have defeated that purpose.";

export const RECIPIENT_DELIVERY_SOURCE_HEADING = "SOURCE OF YOUR INFORMATION";

/** Fallback when legacy letters lack a stored sender display name. */
export const RECIPIENT_DELIVERY_SOURCE_BODY =
  "The information used to arrange this delivery was provided by the person who created this Letter Vault delivery.";

export const RECIPIENT_PRIVACY_NOTICE_LINK_LABEL = "Recipient Privacy Notice →";

export const RECIPIENT_PRIVACY_NOTICE_PATH =
  "/privacy-safety/#recipient-privacy";

export function recipientPrivacyNoticeUrl(env: Env): string {
  const base = env.LETTER_VAULT_UI_BASE_URL?.replace(/\/$/, "") ?? "";
  if (base) return `${base}${RECIPIENT_PRIVACY_NOTICE_PATH}`;
  return RECIPIENT_PRIVACY_NOTICE_PATH;
}

export const PRIVACY_SAFETY_BASE_PATH = "/privacy-safety/";

/** Recipient context flag — explicit purchaser choice, not inferred from relationship. */
export const RECIPIENT_IS_MINOR_FIELD = "recipient_is_minor";

export function isExplicitMinorRecipientContext(
  ctx: Record<string, unknown> | null | undefined,
): boolean {
  return ctx?.[RECIPIENT_IS_MINOR_FIELD] === true;
}
