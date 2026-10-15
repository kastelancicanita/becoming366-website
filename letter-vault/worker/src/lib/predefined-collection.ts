import type { RecipientContext } from "./collection-slots";
import { isAnniversaryRecurring, type TemplateConfig } from "./collection-slots";

export const ANNIVERSARY_RECIPIENT_RELATIONSHIPS = [
  "Myself",
  "My partner",
] as const;

export const PREDEFINED_COLLECTION_MECHANISMS = [
  "FIXED_MILESTONES",
  "RECURRING",
] as const;

export type PredefinedCollectionMechanism =
  (typeof PREDEFINED_COLLECTION_MECHANISMS)[number];

export function isPredefinedCollectionMechanism(
  mechanism: string | null | undefined,
): mechanism is PredefinedCollectionMechanism {
  return (
    mechanism === "FIXED_MILESTONES" || mechanism === "RECURRING"
  );
}

/** Letter statuses that may receive collection delivery email updates. */
export const COLLECTION_EMAIL_PROPAGATE_STATUSES = [
  "SEALED",
  "AWAITING_DELIVERY_EMAIL",
  "RETRY_REQUIRED",
] as const;

export function isMyselfRelationship(
  relationship: string | null | undefined,
): boolean {
  return relationship?.trim() === "Myself";
}

export function validatePredefinedSharedRecipient(
  ctx: RecipientContext | null | undefined,
): string | null {
  const relationship = ctx?.relationship?.trim();
  const name = ctx?.recipient_name?.trim();
  if (!relationship) {
    return "Please choose who these letters are for.";
  }
  if (!isMyselfRelationship(relationship) && !name) {
    return "Please enter their name so your collection stays clear.";
  }
  if (relationship.length > 128 || (name && name.length > 128)) {
    return "Recipient details are too long.";
  }
  return null;
}

export function validateAnniversarySharedRecipient(
  ctx: RecipientContext | null | undefined,
): string | null {
  const relationship = ctx?.relationship?.trim();
  if (!relationship) {
    return "Please choose who these letters are for.";
  }
  if (
    !(ANNIVERSARY_RECIPIENT_RELATIONSHIPS as readonly string[]).includes(
      relationship,
    )
  ) {
    return "Anniversary collections are for yourself or your partner only.";
  }
  return validatePredefinedSharedRecipient(ctx);
}

export function validateSharedRecipientForPredefinedCollection(
  ctx: RecipientContext | null | undefined,
  mechanism: PredefinedCollectionMechanism,
  templateConfig?: TemplateConfig | Record<string, unknown> | null,
): string | null {
  if (
    mechanism === "RECURRING" &&
    isAnniversaryRecurring(templateConfig as TemplateConfig | undefined)
  ) {
    return validateAnniversarySharedRecipient(ctx);
  }
  return validatePredefinedSharedRecipient(ctx);
}

export function sharedRecipientComplete(
  ctx: Record<string, unknown> | null | undefined,
): boolean {
  if (!ctx) return false;
  const relationship =
    typeof ctx.relationship === "string" ? ctx.relationship.trim() : "";
  if (!relationship) return false;
  if (isMyselfRelationship(relationship)) return true;
  const name =
    typeof ctx.recipient_name === "string" ? ctx.recipient_name.trim() : "";
  return Boolean(name);
}

/** Predefined collections: seal must use slot delivery_at from init, never client body. */
export function resolvePredefinedSealDeliveryAt(
  slotDeliveryAt: string | null | undefined,
): string | null {
  if (!slotDeliveryAt) return null;
  return slotDeliveryAt;
}

export function recurringTypeFromTemplateConfig(
  config: Record<string, unknown> | null | undefined,
): "anniversary" | "birthday" {
  const raw = config?.recurring_type;
  return raw === "anniversary" ? "anniversary" : "birthday";
}

export function collectionDeliveryPendingVerification(collection: {
  delivery_email: string | null;
  delivery_email_mode: string | null;
  delivery_email_verified_at: string | null;
}): boolean {
  return (
    Boolean(collection.delivery_email) &&
    collection.delivery_email_mode === "verified" &&
    !collection.delivery_email_verified_at
  );
}

export function recipientContextsMatch(
  a: Record<string, unknown> | null | undefined,
  b: Record<string, unknown> | null | undefined,
): boolean {
  const relA =
    typeof a?.relationship === "string" ? a.relationship.trim() : "";
  const relB =
    typeof b?.relationship === "string" ? b.relationship.trim() : "";
  const nameA =
    typeof a?.recipient_name === "string" ? a.recipient_name.trim() : "";
  const nameB =
    typeof b?.recipient_name === "string" ? b.recipient_name.trim() : "";
  return relA === relB && nameA === nameB;
}
