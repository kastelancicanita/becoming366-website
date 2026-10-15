import { fetchCollectionForEntitlement } from "../db/collection-delivery";
import type { Env } from "../env";
import { isMyselfRelationship } from "./predefined-collection";

export type FutureDeliveryEnvelopeVariant = "myself" | "other";

export const FUTURE_DELIVERY_COPY = {
  myself: {
    subject: "You asked us to send you this today",
    introLead: "You asked us to send you this today.",
    introBody:
      "Years ago, you wrote a letter. You asked us to keep it safe until today. We did.",
  },
  other: {
    subject: "Someone wrote this for you a long time ago",
    introLead: "Someone wrote this for you a long time ago.",
    introBody:
      "A long time ago, someone wrote you a letter and asked us to keep it safe until today. We did.",
  },
} as const;

export function futureDeliveryEnvelopeVariantFromContext(
  recipientContext: Record<string, unknown> | null | undefined,
): FutureDeliveryEnvelopeVariant {
  const relationship =
    typeof recipientContext?.relationship === "string"
      ? recipientContext.relationship.trim()
      : "";
  return isMyselfRelationship(relationship) ? "myself" : "other";
}

/** Authoritative relationship: letter row first, then collection shared recipient. */
export async function resolveAuthoritativeRecipientContext(
  env: Env,
  letter: {
    recipient_context?: Record<string, unknown> | null;
    entitlement_ref: string | null;
  },
): Promise<Record<string, unknown> | null> {
  const onLetter = letter.recipient_context;
  if (
    onLetter &&
    typeof onLetter === "object" &&
    typeof onLetter.relationship === "string" &&
    onLetter.relationship.trim()
  ) {
    return onLetter;
  }

  if (letter.entitlement_ref) {
    const collection = await fetchCollectionForEntitlement(
      env,
      letter.entitlement_ref,
    );
    const shared = collection?.shared_recipient_context;
    if (
      shared &&
      typeof shared === "object" &&
      typeof shared.relationship === "string" &&
      shared.relationship.trim()
    ) {
      return shared as Record<string, unknown>;
    }
  }

  return onLetter ?? null;
}

export async function resolveFutureDeliveryEnvelopeVariant(
  env: Env,
  letter: {
    recipient_context?: Record<string, unknown> | null;
    entitlement_ref: string | null;
  },
): Promise<FutureDeliveryEnvelopeVariant> {
  const ctx = await resolveAuthoritativeRecipientContext(env, letter);
  return futureDeliveryEnvelopeVariantFromContext(ctx);
}
