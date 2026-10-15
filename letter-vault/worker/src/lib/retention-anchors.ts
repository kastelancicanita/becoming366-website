import type { LetterStatus } from "../delivery/status";

/** Locked business rule: 30 days after applicable anchor. */
export const CONTENT_RETENTION_DAYS = 30;

export const TERMINAL_UNDELIVERABLE_STATUSES = [
  "FAILED",
  "BOUNCED",
  "BLOCKED",
] as const satisfies readonly LetterStatus[];

export type TerminalUndeliverableStatus =
  (typeof TERMINAL_UNDELIVERABLE_STATUSES)[number];

export function isTerminalUndeliverableStatus(
  status: LetterStatus,
): status is TerminalUndeliverableStatus {
  return (TERMINAL_UNDELIVERABLE_STATUSES as readonly string[]).includes(status);
}

export function addRetentionDays(iso: string, days = CONTENT_RETENTION_DAYS): string {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

export interface RetentionAnchorContext {
  nowIso: string;
  sent_at?: string | null;
  cancelled_at?: string | null;
  delivered_at?: string | null;
  undeliverable_closed_at?: string | null;
}

export interface RetentionAnchorPatch {
  delivered_at?: string;
  undeliverable_closed_at?: string;
  content_purge_due_at?: string;
}

/** Compute retention anchor fields for a lifecycle transition. Pure — no I/O. */
export function retentionAnchorPatchForStatus(
  nextStatus: LetterStatus,
  ctx: RetentionAnchorContext,
): RetentionAnchorPatch | null {
  if (nextStatus === "DELIVERED") {
    const deliveredAt = ctx.delivered_at ?? ctx.nowIso;
    return {
      delivered_at: deliveredAt,
      content_purge_due_at: addRetentionDays(deliveredAt),
    };
  }

  if (nextStatus === "CANCELLED" && ctx.cancelled_at) {
    return {
      content_purge_due_at: addRetentionDays(ctx.cancelled_at),
    };
  }

  if (isTerminalUndeliverableStatus(nextStatus)) {
    const closedAt = ctx.undeliverable_closed_at ?? ctx.nowIso;
    return {
      undeliverable_closed_at: closedAt,
      content_purge_due_at: addRetentionDays(closedAt),
    };
  }

  if (nextStatus === "SENT" && ctx.sent_at) {
    return {
      content_purge_due_at: addRetentionDays(ctx.sent_at),
    };
  }

  return null;
}

export const PURGED_CONTENT_HASH = "purged";

export const REDACTED_OUTBOUND_EMAIL = "redacted@purged.local";
