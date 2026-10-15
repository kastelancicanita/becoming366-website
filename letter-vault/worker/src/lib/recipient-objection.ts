import { atomicCancelLetter, fetchLetterByPublicId } from "../db/letters";
import {
  purgeLetterContent,
} from "../db/retention";
import {
  upsertRecipientSuppression,
  type RecipientSuppressionReason,
} from "../db/recipient-suppression";
import type { Env } from "../env";
import type { LetterStatus } from "../delivery/status";
import { isLetterCancellable } from "../lib/letter-cancellation";
import { createClient } from "@supabase/supabase-js";

const STOPPABLE_STATUSES = [
  "SEALED",
  "AWAITING_DELIVERY_EMAIL",
  "RETRY_REQUIRED",
  "PROCESSING",
] as const;

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface RecipientObjectionResult {
  recipient_email: string;
  letters_found: number;
  letters_cancelled: number;
  letters_purged: number;
  letters_already_delivered: number;
  letters_skipped: number;
  suppression_applied: boolean;
  details: Array<{
    public_letter_id: string | null;
    action: string;
  }>;
}

async function fetchPendingLettersForRecipient(
  env: Env,
  recipientEmail: string,
): Promise<
  Array<{
    id: string;
    public_letter_id: string | null;
    status: string;
    content_purged_at: string | null;
  }>
> {
  const email = recipientEmail.trim().toLowerCase();
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("id, public_letter_id, status, content_purged_at")
    .eq("recipient_email", email);

  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * After manual identity verification via support, stop future delivery and purge
 * pending content for a recipient email. Already-delivered mail cannot be recalled.
 */
export async function processVerifiedRecipientObjection(
  env: Env,
  input: {
    recipientEmail: string;
    publicLetterId?: string | null;
  },
): Promise<RecipientObjectionResult> {
  const email = input.recipientEmail.trim().toLowerCase();
  if (!email) throw new Error("recipient_email_required");

  let letters = await fetchPendingLettersForRecipient(env, email);

  if (input.publicLetterId?.trim()) {
    const letter = await fetchLetterByPublicId(env, input.publicLetterId.trim());
    if (letter?.recipient_email?.toLowerCase() === email) {
      const exists = letters.some((l) => l.id === letter.id);
      if (!exists) {
        letters = [
          ...letters,
          {
            id: letter.id,
            public_letter_id: letter.public_letter_id,
            status: letter.status,
            content_purged_at: letter.content_purged_at ?? null,
          },
        ];
      }
    }
  }

  const result: RecipientObjectionResult = {
    recipient_email: email,
    letters_found: letters.length,
    letters_cancelled: 0,
    letters_purged: 0,
    letters_already_delivered: 0,
    letters_skipped: 0,
    suppression_applied: false,
    details: [],
  };

  for (const letter of letters) {
    const status = letter.status as LetterStatus;
    const publicId = letter.public_letter_id;

    if (status === "DELIVERED" || status === "SENT") {
      result.letters_already_delivered++;
      result.details.push({
        public_letter_id: publicId,
        action: "already_delivered_cannot_recall",
      });
      continue;
    }

    if (letter.content_purged_at) {
      result.letters_skipped++;
      result.details.push({
        public_letter_id: publicId,
        action: "already_purged",
      });
      continue;
    }

    if (!(STOPPABLE_STATUSES as readonly string[]).includes(status)) {
      result.letters_skipped++;
      result.details.push({
        public_letter_id: publicId,
        action: `skipped_status_${status}`,
      });
      continue;
    }

    if (isLetterCancellable(status)) {
      const cancelResult = await atomicCancelLetter(env, letter.id);
      if (cancelResult.ok || cancelResult.already_cancelled) {
        result.letters_cancelled++;
      }
    }

    const purgeResult = await purgeLetterContent(env, letter.id, { force: true });
    if (purgeResult.purged) {
      result.letters_purged++;
      result.details.push({
        public_letter_id: publicId,
        action: "cancelled_and_purged",
      });
    } else {
      result.details.push({
        public_letter_id: publicId,
        action: `purge_failed_${purgeResult.reason ?? "unknown"}`,
      });
    }
  }

  await upsertRecipientSuppression(env, {
    recipientEmail: email,
    reason: "recipient_objection" as RecipientSuppressionReason,
    provider: "letter_vault",
    sourceEventType: "verified_recipient_objection",
  });
  result.suppression_applied = true;

  return result;
}
