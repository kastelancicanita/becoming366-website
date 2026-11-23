import { fetchCollectionForEntitlement } from "../db/collection-delivery";
import type { Env } from "../env";
import {
  normalizeEmailLocale,
  type EmailLocale,
} from "./email-locale";
import { isMyselfRelationship } from "./predefined-collection";

export type FutureDeliveryEnvelopeVariant = "myself" | "other";

export type FutureDeliveryCopyPack = {
  subject: string;
  introLead: string;
  introBody: string;
};

const FUTURE_DELIVERY_COPY_EN = {
  myself: {
    subject: "A letter. Saved for this day",
    introLead: "A letter. Saved for this day.",
    introBody: "",
  },
  other: {
    subject: "Someone wrote this letter for you",
    introLead: "Someone wrote this letter for you.",
    introBody: "",
  },
} as const satisfies Record<FutureDeliveryEnvelopeVariant, FutureDeliveryCopyPack>;

/** Matches letter-design-preview.js intro() strings (UI + designed delivery). */
const FUTURE_DELIVERY_COPY_HR = {
  myself: {
    subject: "Jedno pismo. Sačuvano za ovaj dan",
    introLead: "Jedno pismo. Sačuvano za ovaj dan.",
    introBody: "",
  },
  other: {
    subject: "Netko je napisao ovo pismo za tebe",
    introLead: "Netko je napisao ovo pismo za tebe.",
    introBody: "",
  },
} as const satisfies Record<FutureDeliveryEnvelopeVariant, FutureDeliveryCopyPack>;

/** @deprecated Prefer futureDeliveryCopy(variant, locale). Default EN pack for older tests. */
export const FUTURE_DELIVERY_COPY = FUTURE_DELIVERY_COPY_EN;

export function futureDeliveryCopy(
  variant: FutureDeliveryEnvelopeVariant,
  locale?: EmailLocale | string | null,
): FutureDeliveryCopyPack {
  const lang = normalizeEmailLocale(locale);
  return lang === "hr"
    ? FUTURE_DELIVERY_COPY_HR[variant]
    : FUTURE_DELIVERY_COPY_EN[variant];
}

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
