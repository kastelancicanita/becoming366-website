import { isMyselfRelationship } from "./predefined-collection";

/** Reasonable UX limit for sender-selected display names (Unicode OK). */
export const SENDER_DISPLAY_NAME_MAX_LENGTH = 80;

export function validateSenderDisplayName(
  name: unknown,
): string | null {
  if (typeof name !== "string") {
    return "Please enter your name.";
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return "Please enter your name.";
  }
  if (trimmed.length > SENDER_DISPLAY_NAME_MAX_LENGTH) {
    return "Name is too long.";
  }
  return null;
}

export function normalizeSenderDisplayName(name: string): string {
  return name.trim();
}

export function recipientDeliverySourceBody(
  senderDisplayName: string,
  locale: string | null | undefined = "en",
): string {
  const name = senderDisplayName.trim();
  if (
    String(locale || "")
      .trim()
      .toLowerCase() === "hr"
  ) {
    return `Podatke potrebne za dostavu dao nam je pošiljatelj pisma, ${name}, putem The Letter Vaulta.`;
  }
  return `The information used to arrange this delivery was provided by ${name}, who used The Letter Vault to create this future delivery for you.`;
}

export function resolveSenderDisplayNameAtSeal(params: {
  recipientContext: Record<string, unknown> | null | undefined;
  predefined: boolean;
  collectionSenderDisplayName: string | null | undefined;
  slotSenderDisplayName: string | null | undefined;
}):
  | { ok: true; senderDisplayName: string | null }
  | { ok: false; message: string } {
  const relationship =
    typeof params.recipientContext?.relationship === "string"
      ? params.recipientContext.relationship
      : null;

  if (isMyselfRelationship(relationship)) {
    return { ok: true, senderDisplayName: null };
  }

  const source = params.predefined
    ? params.collectionSenderDisplayName
    : params.slotSenderDisplayName;
  const error = validateSenderDisplayName(
    typeof source === "string" ? source : "",
  );
  if (error) {
    return { ok: false, message: error };
  }
  return {
    ok: true,
    senderDisplayName: normalizeSenderDisplayName(source as string),
  };
}
