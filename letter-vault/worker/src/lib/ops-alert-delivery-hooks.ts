import { fetchLetterById } from "../db/letters";
import { alertLetterDeliveryTerminal } from "../db/ops-alerts";
import type { LetterStatus } from "../delivery/status";
import type { Env } from "../env";
import { isTerminalDeliveryAlertStatus } from "./ops-alert-constants";

/** Fire ops alert when a letter reaches a terminal undeliverable status. Non-blocking. */
export async function notifyIfTerminalDeliveryStatus(
  env: Env,
  letterId: string,
  status: LetterStatus,
  errorHint?: string | null,
): Promise<void> {
  if (!isTerminalDeliveryAlertStatus(status)) return;

  try {
    const letter = await fetchLetterById(env, letterId);
    await alertLetterDeliveryTerminal(env, {
      letterId,
      publicLetterId: letter?.public_letter_id ?? null,
      status,
      errorHint: errorHint ?? letter?.last_error_category ?? null,
    });
  } catch {
    // Ops alert must never break delivery pipeline.
  }
}
