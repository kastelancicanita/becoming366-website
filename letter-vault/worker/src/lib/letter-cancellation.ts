import type { LetterStatus } from "../delivery/status";

/** Statuses where customer cancellation is allowed (pre-send). */
export const CANCELLABLE_LETTER_STATUSES = [
  "SEALED",
  "AWAITING_DELIVERY_EMAIL",
  "RETRY_REQUIRED",
] as const satisfies readonly LetterStatus[];

export type CancellableLetterStatus = (typeof CANCELLABLE_LETTER_STATUSES)[number];

export function isLetterCancellable(status: LetterStatus): boolean {
  return (CANCELLABLE_LETTER_STATUSES as readonly string[]).includes(status);
}

export function isLetterCancelled(status: LetterStatus): boolean {
  return status === "CANCELLED";
}

export function isLetterDeliveredOrSent(status: LetterStatus): boolean {
  return status === "SENT" || status === "DELIVERED";
}

export type CancellationFailureCode =
  | "already_sent"
  | "already_delivered"
  | "delivery_in_progress"
  | "already_cancelled"
  | "not_cancellable";

export function describeCancellationFailure(status: LetterStatus): {
  code: CancellationFailureCode;
  message: string;
} {
  if (status === "CANCELLED") {
    return {
      code: "already_cancelled",
      message: "This letter is already cancelled.",
    };
  }
  if (status === "PROCESSING") {
    return {
      code: "delivery_in_progress",
      message:
        "This letter is being prepared for delivery and cannot be cancelled right now. Please try again shortly.",
    };
  }
  if (status === "SENT") {
    return {
      code: "already_sent",
      message: "This letter has already been sent and cannot be cancelled.",
    };
  }
  if (status === "DELIVERED") {
    return {
      code: "already_delivered",
      message: "This letter has already been delivered and cannot be cancelled.",
    };
  }
  return {
    code: "not_cancellable",
    message: "This letter cannot be cancelled in its current state.",
  };
}
