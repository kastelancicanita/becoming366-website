import { decryptPayload, verifyEnvelope } from "../crypto/envelope";
import {
  atomicClaimLetter,
  countDueLetters,
  fetchDueLetterCandidates,
  finishDeliveryAttempt,
  finishSchedulerRun,
  isLetterContentPurged,
  letterToEnvelope,
  recoverStaleProcessingLetters,
  startDeliveryAttempt,
  startSchedulerRun,
  updateLetterAfterDelivery,
  type LetterRow,
} from "../db/letters";
import { auditDeliveryEmail, markAwaitingDeliveryEmail } from "../db/management";
import { insertOutboundQueued, markOutboundSendResult, markOutboundSending } from "../db/email-store";
import { isRecipientSuppressed } from "../db/recipient-suppression";
import {
  deferSurpriseLetterForSafeguard,
  fetchSurpriseDeclaration,
} from "../db/surprise-declaration";
import { getDeliveryProvider } from "../email/delivery-provider";
import { formatDeliveryDate } from "../email/templates/seal-confirmation";
import {
  buildFutureDeliveryHtml,
  buildFutureDeliverySubject,
  buildFutureDeliveryText,
} from "../email/templates/future-delivery";
import { resolveFutureDeliveryEnvelopeVariant } from "../lib/future-delivery-envelope";
import { futureLetterDeliveryIdempotencyKey } from "../lib/idempotency-keys";
import {
  evaluateSurpriseSendGate,
  SURPRISE_SEND_DEFERRED_CATEGORY,
} from "../lib/surprise-anti-abuse";
import {
  evaluateRecipientBodyDelivery,
  type DeliveryProviderId,
} from "../lib/surprise-delivery-policy";
import { resolveScheduledDeliveryRecipient } from "../db/collection-delivery";
import { alertSchedulerRunFailed } from "../db/ops-alerts";
import type { Env } from "../env";
import { recipientPrivacyNoticeUrl } from "../lib/privacy-policy-constants";

async function letterWithResolvedDelivery(
  env: Env,
  letter: LetterRow,
): Promise<LetterRow> {
  const resolved = await resolveScheduledDeliveryRecipient(env, letter);
  return {
    ...letter,
    recipient_email: resolved.recipient_email,
    delivery_email_verified_at: resolved.delivery_email_verified_at,
    delivery_email_mode: resolved.delivery_email_mode,
  };
}

export interface SchedulerResult {
  run_id: string;
  letters_due_count: number;
  letters_claimed: number;
  letters_sent: number;
  letters_failed: number;
  letters_blocked_compliance: number;
  letters_deferred_safeguard: number;
  stale_recovered: number;
  status: "completed" | "failed";
}

/** Pre-claim Surprise safeguard — defer without consuming delivery attempts. */
export async function deferSurpriseSendIfBlocked(
  env: Env,
  letter: LetterRow,
): Promise<boolean> {
  const gate = await evaluateSurpriseSendGate(
    env,
    letter,
    fetchSurpriseDeclaration,
    isRecipientSuppressed,
  );
  if (gate.allowed) return false;

  await deferSurpriseLetterForSafeguard(env, letter.id, gate.errorCategory);
  if (gate.auditEmail) {
    await auditDeliveryEmail(
      env,
      letter.id,
      SURPRISE_SEND_DEFERRED_CATEGORY,
      gate.auditEmail,
    );
  }
  return true;
}

function workerInstanceId(): string {
  return `worker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Exported for S2 routing tests — future-letter delivery only. */
export async function processClaimedLetter(
  env: Env,
  letter: LetterRow,
  masterKey: string,
  providerId: DeliveryProviderId,
): Promise<"sent" | "failed"> {
  const effectiveLetter = await letterWithResolvedDelivery(env, letter);
  if (isLetterContentPurged(effectiveLetter)) {
    return "failed";
  }

  const attemptNumber = effectiveLetter.attempt_count + 1;
  const attempt = await startDeliveryAttempt(env, effectiveLetter.id, attemptNumber);

  try {
    const envelope = letterToEnvelope(effectiveLetter);
    const valid = await verifyEnvelope(masterKey, envelope);
    if (!valid) {
      await finishDeliveryAttempt(env, attempt.id, {
        result_status: "failed",
        error_category: "decrypt_verify",
        error_code: "content_hash_mismatch",
      });
      await updateLetterAfterDelivery(env, effectiveLetter.id, {
        status:
          effectiveLetter.attempt_count + 1 >= effectiveLetter.max_attempts
            ? "FAILED"
            : "RETRY_REQUIRED",
        attempt_count: attemptNumber,
        last_error_category: "decrypt_verify",
        clear_lease: true,
      });
      return "failed";
    }

    let plaintextBytes: Uint8Array;
    try {
      plaintextBytes = await decryptPayload(masterKey, envelope);
    } catch {
      await finishDeliveryAttempt(env, attempt.id, {
        result_status: "failed",
        error_category: "decrypt",
        error_code: "decrypt_failed",
      });
      await updateLetterAfterDelivery(env, letter.id, {
        status: letter.attempt_count + 1 >= letter.max_attempts ? "FAILED" : "RETRY_REQUIRED",
        attempt_count: attemptNumber,
        last_error_category: "decrypt",
        clear_lease: true,
      });
      return "failed";
    }

    const letterBody = new TextDecoder().decode(plaintextBytes);
    plaintextBytes.fill(0);

    const deliveryFormatted = formatDeliveryDate(
      letter.delivery_at.slice(0, 10),
    );
    const envelopeVariant = await resolveFutureDeliveryEnvelopeVariant(
      env,
      effectiveLetter,
    );
    const noticeUrl =
      envelopeVariant === "other" ? recipientPrivacyNoticeUrl(env) : null;
    const html = buildFutureDeliveryHtml({
      letterBodyPlaintext: letterBody,
      deliveryDateFormatted: deliveryFormatted,
      variant: envelopeVariant,
      recipientPrivacyNoticeUrl: noticeUrl,
      senderDisplayName: effectiveLetter.sender_display_name ?? null,
    });
    const text = buildFutureDeliveryText({
      letterBodyPlaintext: letterBody,
      deliveryDateFormatted: deliveryFormatted,
      variant: envelopeVariant,
      recipientPrivacyNoticeUrl: noticeUrl,
      senderDisplayName: effectiveLetter.sender_display_name ?? null,
    });

    const idempotencyKey = futureLetterDeliveryIdempotencyKey(effectiveLetter.id);
    const { row: outbound, duplicate } = await insertOutboundQueued(env, {
      idempotency_key: idempotencyKey,
      recipient_email: effectiveLetter.recipient_email!,
      delivery_date: effectiveLetter.delivery_at.slice(0, 10),
      letter_ref: effectiveLetter.id,
      email_type: "future_delivery",
      provider: providerId,
    });

    if (duplicate && outbound?.provider_message_id) {
      await finishDeliveryAttempt(env, attempt.id, {
        result_status: "sent",
        provider_message_id: outbound.provider_message_id,
      });
      await updateLetterAfterDelivery(env, letter.id, {
        status: "SENT",
        attempt_count: attemptNumber,
        provider_message_id: outbound.provider_message_id,
        sent_at: new Date().toISOString(),
        clear_lease: true,
      });
      return "sent";
    }

    if (outbound) await markOutboundSending(env, outbound.id);

    const provider = getDeliveryProvider(providerId);
    const sendResult = await provider.sendFutureDelivery(env, {
      to: effectiveLetter.recipient_email!,
      subject: buildFutureDeliverySubject(envelopeVariant),
      html,
      text,
      letterId: effectiveLetter.id,
    });

    if (outbound) {
      await markOutboundSendResult(env, outbound.id, {
        ok: sendResult.ok,
        providerMessageId: sendResult.providerMessageId,
        errorSummary: sendResult.errorSummary,
      });
    }

    if (!sendResult.ok) {
      await finishDeliveryAttempt(env, attempt.id, {
        result_status: "failed",
        error_category: sendResult.providerId,
        error_code: sendResult.errorSummary ?? "send_failed",
      });
      await updateLetterAfterDelivery(env, letter.id, {
        status: attemptNumber >= letter.max_attempts ? "FAILED" : "RETRY_REQUIRED",
        attempt_count: attemptNumber,
        last_error_category: sendResult.providerId,
        clear_lease: true,
      });
      return "failed";
    }

    await finishDeliveryAttempt(env, attempt.id, {
      result_status: "sent",
      provider_message_id: sendResult.providerMessageId,
    });
    await updateLetterAfterDelivery(env, letter.id, {
      status: "SENT",
      attempt_count: attemptNumber,
      provider_message_id: sendResult.providerMessageId,
      sent_at: new Date().toISOString(),
      clear_lease: true,
    });
    return "sent";
  } catch {
    await finishDeliveryAttempt(env, attempt.id, {
      result_status: "failed",
      error_category: "internal",
      error_code: "unexpected",
    });
    await updateLetterAfterDelivery(env, letter.id, {
      status: attemptNumber >= letter.max_attempts ? "FAILED" : "RETRY_REQUIRED",
      attempt_count: attemptNumber,
      last_error_category: "internal",
      clear_lease: true,
    });
    return "failed";
  }
}

export async function runDeliveryScheduler(
  env: Env,
  triggerSource: "cron" | "manual_staging",
): Promise<SchedulerResult> {
  const nowIso = new Date().toISOString();
  const run = await startSchedulerRun(env, triggerSource);
  const workerId = workerInstanceId();

  let lettersDue = 0;
  let lettersClaimed = 0;
  let lettersSent = 0;
  let lettersFailed = 0;
  let lettersBlockedCompliance = 0;
  let lettersDeferredSafeguard = 0;
  let staleRecovered = 0;

  try {
    staleRecovered = await recoverStaleProcessingLetters(env, nowIso);
    lettersDue = await countDueLetters(env, nowIso);

    const masterKey = env.LETTER_VAULT_MASTER_KEY_V1;
    if (!masterKey) {
      throw new Error("master_key_not_configured");
    }

    const candidates = await fetchDueLetterCandidates(env, nowIso, 20);

    for (const candidate of candidates) {
      const resolvedCandidate = await letterWithResolvedDelivery(env, candidate);
      const deliveryDecision = evaluateRecipientBodyDelivery(env, resolvedCandidate);
      if (!deliveryDecision.allowed) {
        if (deliveryDecision.reason === "recipient_not_ready") {
          await markAwaitingDeliveryEmail(env, candidate.id);
        } else {
          lettersBlockedCompliance++;
        }
        continue;
      }

      if (await deferSurpriseSendIfBlocked(env, resolvedCandidate)) {
        lettersDeferredSafeguard++;
        continue;
      }

      const claimed = await atomicClaimLetter(
        env,
        candidate.id,
        workerId,
        nowIso,
      );
      if (!claimed) continue;

      lettersClaimed++;
      const outcome = await processClaimedLetter(
        env,
        claimed,
        masterKey,
        deliveryDecision.providerId,
      );
      if (outcome === "sent") lettersSent++;
      else lettersFailed++;
    }

    await finishSchedulerRun(env, run.id, {
      letters_due_count: lettersDue,
      letters_claimed: lettersClaimed,
      letters_sent: lettersSent,
      letters_failed: lettersFailed,
      stale_recovered: staleRecovered,
      status: "completed",
    });

    return {
      run_id: run.id,
      letters_due_count: lettersDue,
      letters_claimed: lettersClaimed,
      letters_sent: lettersSent,
      letters_failed: lettersFailed,
      letters_blocked_compliance: lettersBlockedCompliance,
      letters_deferred_safeguard: lettersDeferredSafeguard,
      stale_recovered: staleRecovered,
      status: "completed",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "scheduler_failed";
    void alertSchedulerRunFailed(env, message);
    await finishSchedulerRun(env, run.id, {
      letters_due_count: lettersDue,
      letters_claimed: lettersClaimed,
      letters_sent: lettersSent,
      letters_failed: lettersFailed,
      stale_recovered: staleRecovered,
      status: "failed",
      error_summary: message,
    });
    return {
      run_id: run.id,
      letters_due_count: lettersDue,
      letters_claimed: lettersClaimed,
      letters_sent: lettersSent,
      letters_failed: lettersFailed,
      letters_blocked_compliance: lettersBlockedCompliance,
      letters_deferred_safeguard: lettersDeferredSafeguard,
      stale_recovered: staleRecovered,
      status: "failed",
    };
  }
}

/** Process a single letter by ID (staging tests / forced delivery). */
export async function processSingleLetter(
  env: Env,
  letterId: string,
): Promise<{
  claimed: boolean;
  outcome:
    | "sent"
    | "failed"
    | "not_due"
    | "already_sent"
    | "awaiting_delivery_email"
    | "blocked_compliant_provider";
}> {
  const { fetchLetterById } = await import("../db/letters");
  const letter = await fetchLetterById(env, letterId);
  if (!letter) return { claimed: false, outcome: "failed" };

  if (isLetterContentPurged(letter)) {
    return { claimed: false, outcome: "failed" };
  }

  if (letter.status === "SENT" || letter.status === "DELIVERED") {
    return { claimed: false, outcome: "already_sent" };
  }

  if (letter.status === "CANCELLED") {
    return { claimed: false, outcome: "failed" };
  }

  const nowIso = new Date().toISOString();
  if (new Date(letter.delivery_at).getTime() > Date.now()) {
    return { claimed: false, outcome: "not_due" };
  }

  const masterKey = env.LETTER_VAULT_MASTER_KEY_V1;
  if (!masterKey) return { claimed: false, outcome: "failed" };

  const resolvedLetter = await letterWithResolvedDelivery(env, letter);
  const deliveryDecision = evaluateRecipientBodyDelivery(env, resolvedLetter);
  if (!deliveryDecision.allowed) {
    if (deliveryDecision.reason === "recipient_not_ready") {
      await markAwaitingDeliveryEmail(env, letterId);
      return { claimed: false, outcome: "awaiting_delivery_email" };
    }
    return { claimed: false, outcome: "blocked_compliant_provider" };
  }

  if (await deferSurpriseSendIfBlocked(env, resolvedLetter)) {
    return { claimed: false, outcome: "blocked_compliant_provider" };
  }

  const claimed = await atomicClaimLetter(env, letterId, workerInstanceId(), nowIso);
  if (!claimed) return { claimed: false, outcome: "failed" };

  const outcome = await processClaimedLetter(
    env,
    claimed,
    masterKey,
    deliveryDecision.providerId,
  );
  return { claimed: true, outcome };
}
