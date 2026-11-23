import { PROCESSING_LEASE_SECONDS } from "../delivery/status";

const UNIQUE_CONSTRAINT = "letter_vault_delivery_attempts_unique";
const SENT_OUTBOUND = new Set(["sent", "delivered"]);

export function isDeliveryAttemptUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes(UNIQUE_CONSTRAINT);
}

export interface DuplicateAttemptFacts {
  existingResultStatus: string;
  existingProviderMessageId: string | null;
  existingStartedAt: string;
  outboundStatus: string | null;
  outboundProviderMessageId: string | null;
  nowMs: number;
}

export const UNCONFIRMED_DELIVERY_CATEGORY = "delivery_confirmation_unconfirmed";

export type DuplicateAttemptAction =
  | { action: "already_sent"; providerMessageId: string | null }
  | { action: "leave_in_progress" }
  | { action: "park_unconfirmed" }
  | { action: "retry_next" };

/**
 * An attempt row for this number already exists.
 * Do not insert another row with the same number and do not send again
 * when the first attempt already reached the provider.
 */
export function decideDuplicateDeliveryAttempt(
  facts: DuplicateAttemptFacts,
): DuplicateAttemptAction {
  const providerMessageId =
    facts.existingProviderMessageId || facts.outboundProviderMessageId || null;
  const outboundSent =
    facts.outboundStatus != null && SENT_OUTBOUND.has(facts.outboundStatus);

  if (facts.existingResultStatus === "sent" || providerMessageId || outboundSent) {
    return { action: "already_sent", providerMessageId };
  }

  const startedMs = Date.parse(facts.existingStartedAt);
  const ageMs = Number.isFinite(startedMs)
    ? facts.nowMs - startedMs
    : PROCESSING_LEASE_SECONDS * 1000;
  const withinLease = ageMs >= 0 && ageMs < PROCESSING_LEASE_SECONDS * 1000;
  const outboundOpen =
    facts.outboundStatus == null ||
    facts.outboundStatus === "queued" ||
    facts.outboundStatus === "sending";

  if (facts.existingResultStatus === "processing" && withinLease && outboundOpen) {
    return { action: "leave_in_progress" };
  }

  // "sending" means the provider call was started and its id was not stored.
  // That is not confirmation. Do not send again and do not mark the letter SENT.
  if (facts.outboundStatus === "sending") {
    return { action: "park_unconfirmed" };
  }

  return { action: "retry_next" };
}
