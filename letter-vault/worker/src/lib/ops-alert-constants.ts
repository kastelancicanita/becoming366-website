import { SUPPORT_DESTINATION_EMAIL } from "./support-contact";

/** Ops alerts go to the same inbox as customer support — separate subject line. */
export const OPS_ALERT_DESTINATION_EMAIL = SUPPORT_DESTINATION_EMAIL;

/** Default cooldowns — same incident must not spam. */
export const OPS_ALERT_COOLDOWN_MS = {
  scheduler_run_failed: 60 * 60 * 1000,
  retention_cleanup_failed: 24 * 60 * 60 * 1000,
  letter_delivery_terminal: 24 * 60 * 60 * 1000,
  webhook_processing_failed: 6 * 60 * 60 * 1000,
  webhook_not_configured: 24 * 60 * 60 * 1000,
  delivery_unconfirmed: 24 * 60 * 60 * 1000,
} as const;

/** Public letter ids are LV- plus 8 hex characters. Access codes are longer. */
export const PUBLIC_LETTER_ID_PATTERN = /^LV-[0-9A-F]{8}$/;

export type OpsAlertKind = keyof typeof OPS_ALERT_COOLDOWN_MS;

export function isTerminalDeliveryAlertStatus(
  status: string,
): status is "FAILED" | "BOUNCED" | "BLOCKED" {
  return status === "FAILED" || status === "BOUNCED" || status === "BLOCKED";
}
