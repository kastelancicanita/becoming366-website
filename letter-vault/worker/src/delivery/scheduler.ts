import { decryptPayload, verifyEnvelope } from "../crypto/envelope";
import {
  atomicClaimLetter,
  countDueLetters,
  fetchDueLetterCandidates,
  findDeliveryAttempt,
  finishDeliveryAttempt,
  finishSchedulerRun,
  isLetterContentPurged,
  letterToEnvelope,
  listExpiredProcessingLetters,
  listParkedUnconfirmedLetters,
  noteUnconfirmedDelivery,
  recoverStaleProcessingLetters,
  startDeliveryAttempt,
  startSchedulerRun,
  updateLetterAfterDelivery,
  type LetterRow,
} from "../db/letters";
import { auditDeliveryEmail, markAwaitingDeliveryEmail } from "../db/management";
import {
  findOutboundByIdempotencyKey,
  insertOutboundQueued,
  markOutboundSendResult,
  markOutboundSending,
} from "../db/email-store";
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
import {
  readEmailLocaleFromRecipientContext,
  type EmailLocale,
} from "../lib/email-locale";
import {
  decideDuplicateDeliveryAttempt,
  isDeliveryAttemptUniqueViolation,
  UNCONFIRMED_DELIVERY_CATEGORY,
} from "../lib/delivery-attempt-conflict";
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
import { alertSchedulerRunFailed, alertUnconfirmedDelivery } from "../db/ops-alerts";
import type { Env } from "../env";
import { isLetterDesignKey } from "../lib/letter-design-key";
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

async function openDeliveryAttempt(
  env: Env,
  letter: LetterRow,
): Promise<
  | { kind: "ready"; attempt: Awaited<ReturnType<typeof startDeliveryAttempt>>; attemptNumber: number }
  | { kind: "sent"; attemptNumber: number; providerMessageId: string | null }
  | { kind: "skipped" }
  | { kind: "parked" }
  | { kind: "exhausted"; attemptNumber: number }
> {
  let attemptNumber = letter.attempt_count + 1;
  const idempotencyKey = futureLetterDeliveryIdempotencyKey(letter.id);

  for (let hop = 0; hop <= letter.max_attempts; hop++) {
    try {
      const attempt = await startDeliveryAttempt(env, letter.id, attemptNumber);
      return { kind: "ready", attempt, attemptNumber };
    } catch (err) {
      if (!isDeliveryAttemptUniqueViolation(err)) throw err;
      const existing = await findDeliveryAttempt(env, letter.id, attemptNumber);
      if (!existing) throw err;

      const outbound = await findOutboundByIdempotencyKey(env, idempotencyKey);
      const decision = decideDuplicateDeliveryAttempt({
        existingResultStatus: existing.result_status,
        existingProviderMessageId: existing.provider_message_id,
        existingStartedAt: existing.started_at,
        outboundStatus: outbound?.status ?? null,
        outboundProviderMessageId: outbound?.provider_message_id ?? null,
        nowMs: Date.now(),
      });

      if (decision.action === "already_sent") {
        return {
          kind: "sent",
          attemptNumber,
          providerMessageId: decision.providerMessageId,
        };
      }
      if (decision.action === "leave_in_progress") {
        return { kind: "skipped" };
      }
      if (decision.action === "park_unconfirmed") {
        return { kind: "parked" };
      }
      if (existing.result_status === "processing") {
        await finishDeliveryAttempt(env, existing.id, {
          result_status: "failed",
          error_category: "lease_expired",
          error_code: "attempt_abandoned",
        });
      }
      if (attemptNumber >= letter.max_attempts) {
        return { kind: "exhausted", attemptNumber };
      }
      attemptNumber += 1;
    }
  }

  return { kind: "exhausted", attemptNumber };
}

/** Exported for S2 routing tests — future-letter delivery only. */
export async function processClaimedLetter(
  env: Env,
  letter: LetterRow,
  masterKey: string,
  providerId: DeliveryProviderId,
): Promise<"sent" | "failed" | "skipped" | "parked"> {
  const effectiveLetter = await letterWithResolvedDelivery(env, letter);
  if (isLetterContentPurged(effectiveLetter)) {
    return "failed";
  }

  const opened = await openDeliveryAttempt(env, effectiveLetter);
  if (opened.kind === "skipped") return "skipped";
  if (opened.kind === "parked") {
    await noteUnconfirmedDelivery(
      env,
      effectiveLetter.id,
      UNCONFIRMED_DELIVERY_CATEGORY,
    );
    return "parked";
  }
  if (opened.kind === "sent") {
    await updateLetterAfterDelivery(env, effectiveLetter.id, {
      status: "SENT",
      attempt_count: Math.max(effectiveLetter.attempt_count, opened.attemptNumber),
      ...(opened.providerMessageId
        ? { provider_message_id: opened.providerMessageId, last_error_category: null }
        : {}),
      sent_at: effectiveLetter.sent_at ?? new Date().toISOString(),
      clear_lease: true,
    });
    return "sent";
  }
  if (opened.kind === "exhausted") {
    await updateLetterAfterDelivery(env, effectiveLetter.id, {
      status: "FAILED",
      attempt_count: opened.attemptNumber,
      last_error_category: "delivery_attempt_conflict",
      clear_lease: true,
    });
    return "failed";
  }

  const attemptNumber = opened.attemptNumber;
  const attempt = opened.attempt;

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
        status: attemptNumber >= effectiveLetter.max_attempts ? "FAILED" : "RETRY_REQUIRED",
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
        status: attemptNumber >= letter.max_attempts ? "FAILED" : "RETRY_REQUIRED",
        attempt_count: attemptNumber,
        last_error_category: "decrypt",
        clear_lease: true,
      });
      return "failed";
    }

    const letterBody = new TextDecoder().decode(plaintextBytes);
    plaintextBytes.fill(0);

    const deliveryLocale: EmailLocale =
      readEmailLocaleFromRecipientContext(effectiveLetter.recipient_context) ??
      "en";
    const deliveryFormatted = formatDeliveryDate(
      letter.delivery_at.slice(0, 10),
      deliveryLocale,
    );
    const envelopeVariant = await resolveFutureDeliveryEnvelopeVariant(
      env,
      effectiveLetter,
    );
    const noticeUrl =
      envelopeVariant === "other"
        ? recipientPrivacyNoticeUrl(env, deliveryLocale)
        : null;
    const html = buildFutureDeliveryHtml({
      letterBodyPlaintext: letterBody,
      deliveryDateFormatted: deliveryFormatted,
      variant: envelopeVariant,
      recipientPrivacyNoticeUrl: noticeUrl,
      senderDisplayName: effectiveLetter.sender_display_name ?? null,
      letterDesignKey: isLetterDesignKey(effectiveLetter.letter_design_key)
        ? effectiveLetter.letter_design_key
        : null,
      locale: deliveryLocale,
    });
    const text = buildFutureDeliveryText({
      letterBodyPlaintext: letterBody,
      deliveryDateFormatted: deliveryFormatted,
      variant: envelopeVariant,
      recipientPrivacyNoticeUrl: noticeUrl,
      senderDisplayName: effectiveLetter.sender_display_name ?? null,
      locale: deliveryLocale,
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
      subject: buildFutureDeliverySubject(envelopeVariant, deliveryLocale),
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

/**
 * Tell the operator about letters already parked for an unconfirmed send.
 * Runs only after due letters are processed. Never claims or resends them.
 */
export async function notifyParkedUnconfirmedDeliveries(env: Env): Promise<void> {
  let parked: Awaited<ReturnType<typeof listParkedUnconfirmedLetters>>;
  try {
    parked = await listParkedUnconfirmedLetters(env);
  } catch {
    return;
  }

  for (const letter of parked) {
    try {
      await alertUnconfirmedDelivery(env, {
        publicLetterId: letter.public_letter_id,
        deliveryAtUtc: letter.delivery_at,
      });
    } catch {
      // One failed admin alert must not stop the remaining alerts or the run.
    }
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
    const expired = await listExpiredProcessingLetters(env, nowIso);
    const parkedIds: string[] = [];
    for (const expiredLetter of expired) {
      const attempt = await findDeliveryAttempt(
        env,
        expiredLetter.id,
        expiredLetter.attempt_count + 1,
      );
      if (!attempt) continue;
      const outbound = await findOutboundByIdempotencyKey(
        env,
        futureLetterDeliveryIdempotencyKey(expiredLetter.id),
      );
      const decision = decideDuplicateDeliveryAttempt({
        existingResultStatus: attempt.result_status,
        existingProviderMessageId: attempt.provider_message_id,
        existingStartedAt: attempt.started_at,
        outboundStatus: outbound?.status ?? null,
        outboundProviderMessageId: outbound?.provider_message_id ?? null,
        nowMs: Date.parse(nowIso),
      });
      if (decision.action !== "park_unconfirmed") continue;
      await noteUnconfirmedDelivery(
        env,
        expiredLetter.id,
        UNCONFIRMED_DELIVERY_CATEGORY,
      );
      parkedIds.push(expiredLetter.id);
    }
    staleRecovered = await recoverStaleProcessingLetters(env, nowIso, parkedIds);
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
      let outcome: "sent" | "failed" | "skipped" | "parked";
      try {
        outcome = await processClaimedLetter(
          env,
          claimed,
          masterKey,
          deliveryDecision.providerId,
        );
      } catch (err) {
        if (!isDeliveryAttemptUniqueViolation(err)) throw err;
        lettersFailed++;
        continue;
      }
      if (outcome === "sent") lettersSent++;
      else if (outcome === "failed") lettersFailed++;
    }

    try {
      await notifyParkedUnconfirmedDeliveries(env);
    } catch {
      // The alert scan must not fail the run or send the parked letter again.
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
    | "blocked_compliant_provider"
    | "skipped"
    | "parked";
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
