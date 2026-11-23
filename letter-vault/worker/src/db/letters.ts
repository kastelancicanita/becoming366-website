import { createClient } from "@supabase/supabase-js";
import type { EncryptedEnvelope } from "../crypto/envelope";
import {
  PROCESSING_LEASE_SECONDS,
  type LetterStatus,
} from "../delivery/status";
import {
  CANCELLABLE_LETTER_STATUSES,
  describeCancellationFailure,
} from "../lib/letter-cancellation";
import {
  retentionAnchorPatchForStatus,
  type RetentionAnchorPatch,
} from "../lib/retention-anchors";
import { UNCONFIRMED_DELIVERY_CATEGORY } from "../lib/delivery-attempt-conflict";
import { notifyIfTerminalDeliveryStatus } from "../lib/ops-alert-delivery-hooks";
import { PUBLIC_LETTER_ID_PATTERN } from "../lib/ops-alert-constants";
import type { Env } from "../env";

export interface LetterRow {
  id: string;
  label: string;
  purchaser_email: string | null;
  recipient_email: string | null;
  delivery_at: string;
  delivery_timezone: string;
  status: LetterStatus;
  delivery_email_verified_at: string | null;
  delivery_email_mode?: string | null;
  ciphertext_b64: string | null;
  ciphertext_nonce_b64: string | null;
  wrapped_dek_b64: string | null;
  wrap_nonce_b64: string | null;
  master_key_version: string;
  content_hash: string | null;
  delivered_at?: string | null;
  undeliverable_closed_at?: string | null;
  content_purge_due_at?: string | null;
  content_purged_at?: string | null;
  processing_lease_until: string | null;
  processing_claimed_by: string | null;
  attempt_count: number;
  max_attempts: number;
  entitlement_ref: string | null;
  public_letter_id?: string | null;
  last_error_category: string | null;
  provider_message_id: string | null;
  sent_at: string | null;
  cancelled_at: string | null;
  recipient_context?: Record<string, unknown> | null;
  sender_display_name?: string | null;
  letter_design_key?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeliveryAttemptRow {
  id: string;
  letter_id: string;
  attempt_number: number;
  started_at: string;
  finished_at: string | null;
  provider_message_id: string | null;
  result_status: string;
  error_category: string | null;
  error_code: string | null;
}

export interface SchedulerRunRow {
  id: string;
  run_started_at: string;
  run_finished_at: string | null;
  trigger_source: string;
  letters_due_count: number;
  letters_claimed: number;
  letters_sent: number;
  letters_failed: number;
  stale_recovered: number;
  status: string;
  error_summary: string | null;
}

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function hasVerifiedDeliveryEmail(letter: {
  recipient_email: string | null;
  delivery_email_verified_at: string | null;
  delivery_email_mode?: string | null;
}): boolean {
  return canDeliverToRecipient(letter);
}

/** Surprise mode: address stored, no recipient verification before delivery day. */
export function canDeliverToRecipient(letter: {
  recipient_email: string | null;
  delivery_email_verified_at: string | null;
  delivery_email_mode?: string | null;
}): boolean {
  if (!letter.recipient_email) return false;
  if (letter.delivery_email_mode === "surprise") return true;
  return Boolean(letter.delivery_email_verified_at);
}

export async function insertSealedLetter(
  env: Env,
  row: {
    label: string;
    purchaser_email: string;
    recipient_email?: string | null;
    delivery_email_verified?: boolean;
    delivery_at: string;
    envelope: EncryptedEnvelope;
    entitlement_ref?: string | null;
  },
): Promise<LetterRow> {
  const verifiedAt =
    row.recipient_email && row.delivery_email_verified
      ? new Date().toISOString()
      : null;

  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .insert({
      label: row.label,
      purchaser_email: row.purchaser_email.trim().toLowerCase(),
      recipient_email: row.recipient_email?.trim().toLowerCase() ?? null,
      delivery_email_verified_at: verifiedAt,
      delivery_at: row.delivery_at,
      delivery_timezone: "UTC",
      status: "SEALED",
      ciphertext_b64: row.envelope.ciphertext_b64,
      ciphertext_nonce_b64: row.envelope.ciphertext_nonce_b64,
      wrapped_dek_b64: row.envelope.wrapped_dek_b64,
      wrap_nonce_b64: row.envelope.wrap_nonce_b64,
      master_key_version: row.envelope.master_key_version,
      content_hash: row.envelope.content_hash,
      entitlement_ref: row.entitlement_ref ?? null,
    })
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "letter_insert_failed");
  return data as LetterRow;
}

export async function fetchLetterById(
  env: Env,
  id: string,
): Promise<LetterRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as LetterRow | null) ?? null;
}

export async function fetchLetterByPublicId(
  env: Env,
  publicLetterId: string,
): Promise<(LetterRow & { public_letter_id?: string; slot_id?: string | null }) | null> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("*")
    .eq("public_letter_id", publicLetterId.toUpperCase())
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as (LetterRow & { public_letter_id?: string; slot_id?: string | null }) | null) ?? null;
}

export async function fetchLetterByPublicIdForEntitlement(
  env: Env,
  publicLetterId: string,
  entitlementId: string,
): Promise<LetterRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("*")
    .eq("public_letter_id", publicLetterId.toUpperCase())
    .eq("entitlement_ref", entitlementId)
    .eq("status", "SEALED")
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as LetterRow | null) ?? null;
}

export async function fetchEntitlementLetterByPublicId(
  env: Env,
  publicLetterId: string,
  entitlementId: string,
): Promise<LetterRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("*")
    .eq("public_letter_id", publicLetterId.toUpperCase())
    .eq("entitlement_ref", entitlementId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as LetterRow | null) ?? null;
}

export interface CancelLetterResult {
  ok: boolean;
  letter: LetterRow | null;
  already_cancelled?: boolean;
  code?: string;
  message?: string;
}

function applyRetentionAnchorsToPatch(
  patch: Record<string, unknown>,
  anchorPatch: RetentionAnchorPatch | null,
): void {
  if (!anchorPatch) return;
  if (anchorPatch.delivered_at !== undefined) {
    patch.delivered_at = anchorPatch.delivered_at;
  }
  if (anchorPatch.undeliverable_closed_at !== undefined) {
    patch.undeliverable_closed_at = anchorPatch.undeliverable_closed_at;
  }
  if (anchorPatch.content_purge_due_at !== undefined) {
    patch.content_purge_due_at = anchorPatch.content_purge_due_at;
  }
}

export async function atomicCancelLetter(
  env: Env,
  letterId: string,
  nowIso = new Date().toISOString(),
): Promise<CancelLetterResult> {
  const cancelPatch: Record<string, unknown> = {
    status: "CANCELLED",
    cancelled_at: nowIso,
    processing_lease_until: null,
    processing_claimed_by: null,
    updated_at: nowIso,
  };
  applyRetentionAnchorsToPatch(
    cancelPatch,
    retentionAnchorPatchForStatus("CANCELLED", {
      nowIso,
      cancelled_at: nowIso,
    }),
  );

  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .update(cancelPatch)
    .eq("id", letterId)
    .in("status", [...CANCELLABLE_LETTER_STATUSES])
    .select("*")
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (data) {
    return { ok: true, letter: data as LetterRow };
  }

  const existing = await fetchLetterById(env, letterId);
  if (!existing) {
    return {
      ok: false,
      letter: null,
      code: "letter_not_found",
      message: "Letter not found.",
    };
  }
  if (existing.status === "CANCELLED") {
    return {
      ok: true,
      letter: existing,
      already_cancelled: true,
    };
  }

  const failure = describeCancellationFailure(existing.status);
  return {
    ok: false,
    letter: existing,
    code: failure.code,
    message: failure.message,
  };
}

export async function atomicCancelEligibleLettersForEntitlement(
  env: Env,
  entitlementId: string,
  nowIso = new Date().toISOString(),
): Promise<{
  cancelled: LetterRow[];
  untouched_sent_or_delivered: number;
  not_cancelled_in_progress: number;
}> {
  const bulkCancelPatch: Record<string, unknown> = {
    status: "CANCELLED",
    cancelled_at: nowIso,
    processing_lease_until: null,
    processing_claimed_by: null,
    updated_at: nowIso,
  };
  applyRetentionAnchorsToPatch(
    bulkCancelPatch,
    retentionAnchorPatchForStatus("CANCELLED", {
      nowIso,
      cancelled_at: nowIso,
    }),
  );

  const { data: cancelled, error: cancelErr } = await client(env)
    .from("letter_vault_letters")
    .update(bulkCancelPatch)
    .eq("entitlement_ref", entitlementId)
    .in("status", [...CANCELLABLE_LETTER_STATUSES])
    .select("*");

  if (cancelErr) throw new Error(cancelErr.message);

  const { data: remaining, error: remainErr } = await client(env)
    .from("letter_vault_letters")
    .select("id, status")
    .eq("entitlement_ref", entitlementId)
    .not("status", "eq", "CANCELLED");

  if (remainErr) throw new Error(remainErr.message);

  let untouched_sent_or_delivered = 0;
  let not_cancelled_in_progress = 0;
  for (const row of remaining ?? []) {
    const status = row.status as LetterStatus;
    if (status === "SENT" || status === "DELIVERED") {
      untouched_sent_or_delivered++;
    } else if (status === "PROCESSING") {
      not_cancelled_in_progress++;
    }
  }

  return {
    cancelled: (cancelled as LetterRow[]) ?? [],
    untouched_sent_or_delivered,
    not_cancelled_in_progress,
  };
}

export async function fetchLetterSummary(
  env: Env,
  id: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select(
      "id, label, recipient_email, delivery_at, delivery_timezone, status, attempt_count, max_attempts, processing_lease_until, provider_message_id, sent_at, last_error_category, created_at, updated_at",
    )
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

export async function countDueLetters(
  env: Env,
  nowIso: string,
): Promise<number> {
  const { count, error } = await client(env)
    .from("letter_vault_letters")
    .select("id", { count: "exact", head: true })
    .in("status", ["SEALED", "RETRY_REQUIRED"])
    .is("content_purged_at", null)
    .lte("delivery_at", nowIso);

  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function fetchDueLetterCandidates(
  env: Env,
  nowIso: string,
  limit = 10,
): Promise<LetterRow[]> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("*")
    .in("status", ["SEALED", "RETRY_REQUIRED"])
    .is("content_purged_at", null)
    .lte("delivery_at", nowIso)
    .order("delivery_at", { ascending: true })
    .limit(limit);

  if (error) throw new Error(error.message);
  return (data as LetterRow[]) ?? [];
}

/** Atomic claim: only one worker wins per letter. */
export async function atomicClaimLetter(
  env: Env,
  letterId: string,
  workerId: string,
  nowIso: string,
): Promise<LetterRow | null> {
  const leaseUntil = new Date(
    Date.now() + PROCESSING_LEASE_SECONDS * 1000,
  ).toISOString();

  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .update({
      status: "PROCESSING",
      processing_lease_until: leaseUntil,
      processing_claimed_by: workerId,
      updated_at: nowIso,
    })
    .eq("id", letterId)
    .in("status", ["SEALED", "RETRY_REQUIRED"])
    .lte("delivery_at", nowIso)
    .select("*")
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as LetterRow | null) ?? null;
}

export async function listExpiredProcessingLetters(
  env: Env,
  nowIso: string,
): Promise<Array<{ id: string; attempt_count: number }>> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("id, attempt_count")
    .eq("status", "PROCESSING")
    .lt("processing_lease_until", nowIso);

  if (error) throw new Error(error.message);
  return (data as Array<{ id: string; attempt_count: number }> | null) ?? [];
}

export interface ParkedUnconfirmedLetterRef {
  public_letter_id: string;
  delivery_at: string | null;
}

const PARKED_UNCONFIRMED_SCAN_LIMIT = 25;

/**
 * Letters already parked because the send outcome was not confirmed.
 * Read-only. Does not claim, retry, or change status.
 */
export async function listParkedUnconfirmedLetters(
  env: Env,
): Promise<ParkedUnconfirmedLetterRef[]> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("public_letter_id, delivery_at")
    .eq("status", "PROCESSING")
    .eq("last_error_category", UNCONFIRMED_DELIVERY_CATEGORY)
    .order("delivery_at", { ascending: true })
    .limit(PARKED_UNCONFIRMED_SCAN_LIMIT);

  if (error) throw new Error(error.message);
  const rows =
    (data as Array<{ public_letter_id?: string | null; delivery_at?: string | null }> | null) ??
    [];
  const refs: ParkedUnconfirmedLetterRef[] = [];
  for (const row of rows) {
    const publicLetterId = row.public_letter_id?.trim().toUpperCase() ?? "";
    if (!PUBLIC_LETTER_ID_PATTERN.test(publicLetterId)) continue;
    refs.push({
      public_letter_id: publicLetterId,
      delivery_at: row.delivery_at ?? null,
    });
  }
  return refs;
}

/** Keep the letter PROCESSING and visible. Does not set SENT or attempt_count. */
export async function noteUnconfirmedDelivery(
  env: Env,
  letterId: string,
  category: string,
): Promise<void> {
  const { error } = await client(env)
    .from("letter_vault_letters")
    .update({
      last_error_category: category,
      processing_lease_until: null,
      processing_claimed_by: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", letterId)
    .eq("status", "PROCESSING");

  if (error) throw new Error(error.message);
}

export async function recoverStaleProcessingLetters(
  env: Env,
  nowIso: string,
  excludeLetterIds: string[] = [],
): Promise<number> {
  let query = client(env)
    .from("letter_vault_letters")
    .update({
      status: "RETRY_REQUIRED",
      processing_lease_until: null,
      processing_claimed_by: null,
      last_error_category: "lease_expired",
      updated_at: nowIso,
    })
    .eq("status", "PROCESSING")
    .lt("processing_lease_until", nowIso);

  if (excludeLetterIds.length > 0) {
    query = query.not("id", "in", `(${excludeLetterIds.join(",")})`);
  }

  const { data, error } = await query.select("id");

  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

export async function findDeliveryAttempt(
  env: Env,
  letterId: string,
  attemptNumber: number,
): Promise<DeliveryAttemptRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_delivery_attempts")
    .select(
      "id, letter_id, attempt_number, started_at, finished_at, provider_message_id, result_status, error_category, error_code",
    )
    .eq("letter_id", letterId)
    .eq("attempt_number", attemptNumber)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as DeliveryAttemptRow | null) ?? null;
}

export async function startDeliveryAttempt(
  env: Env,
  letterId: string,
  attemptNumber: number,
): Promise<DeliveryAttemptRow> {
  const { data, error } = await client(env)
    .from("letter_vault_delivery_attempts")
    .insert({
      letter_id: letterId,
      attempt_number: attemptNumber,
      result_status: "processing",
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as DeliveryAttemptRow;
}

export async function finishDeliveryAttempt(
  env: Env,
  attemptId: string,
  result: {
    result_status: string;
    provider_message_id?: string | null;
    error_category?: string | null;
    error_code?: string | null;
  },
): Promise<void> {
  const { error } = await client(env)
    .from("letter_vault_delivery_attempts")
    .update({
      finished_at: new Date().toISOString(),
      result_status: result.result_status,
      provider_message_id: result.provider_message_id ?? null,
      error_category: result.error_category ?? null,
      error_code: result.error_code ?? null,
    })
    .eq("id", attemptId);

  if (error) throw new Error(error.message);
}

export async function updateLetterAfterDelivery(
  env: Env,
  letterId: string,
  update: {
    status: LetterStatus;
    attempt_count: number;
    provider_message_id?: string | null;
    sent_at?: string | null;
    last_error_category?: string | null;
    clear_lease?: boolean;
  },
): Promise<void> {
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: update.status,
    attempt_count: update.attempt_count,
    updated_at: nowIso,
  };
  if (update.provider_message_id !== undefined) {
    patch.provider_message_id = update.provider_message_id;
  }
  if (update.sent_at !== undefined) patch.sent_at = update.sent_at;
  if (update.last_error_category !== undefined) {
    patch.last_error_category = update.last_error_category;
  }
  if (update.clear_lease) {
    patch.processing_lease_until = null;
    patch.processing_claimed_by = null;
  }

  const existing = await fetchLetterById(env, letterId);
  const anchorCtx = {
    nowIso,
    sent_at: update.sent_at ?? existing?.sent_at ?? null,
    cancelled_at: existing?.cancelled_at ?? null,
    delivered_at: existing?.delivered_at ?? null,
    undeliverable_closed_at: existing?.undeliverable_closed_at ?? null,
  };

  let anchorPatch = retentionAnchorPatchForStatus(update.status, anchorCtx);

  if (
    update.status === "SENT" &&
    (anchorCtx.delivered_at || anchorCtx.undeliverable_closed_at)
  ) {
    anchorPatch = null;
  }

  applyRetentionAnchorsToPatch(patch, anchorPatch);

  const { error } = await client(env)
    .from("letter_vault_letters")
    .update(patch)
    .eq("id", letterId);

  if (error) throw new Error(error.message);

  if (update.status === "FAILED") {
    void notifyIfTerminalDeliveryStatus(
      env,
      letterId,
      "FAILED",
      update.last_error_category ?? null,
    );
  }
}

export async function startSchedulerRun(
  env: Env,
  triggerSource: string,
): Promise<SchedulerRunRow> {
  const { data, error } = await client(env)
    .from("letter_vault_scheduler_runs")
    .insert({ trigger_source: triggerSource, status: "running" })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as SchedulerRunRow;
}

export async function finishSchedulerRun(
  env: Env,
  runId: string,
  stats: {
    letters_due_count: number;
    letters_claimed: number;
    letters_sent: number;
    letters_failed: number;
    stale_recovered: number;
    status: "completed" | "failed";
    error_summary?: string | null;
  },
): Promise<void> {
  const { error } = await client(env)
    .from("letter_vault_scheduler_runs")
    .update({
      run_finished_at: new Date().toISOString(),
      letters_due_count: stats.letters_due_count,
      letters_claimed: stats.letters_claimed,
      letters_sent: stats.letters_sent,
      letters_failed: stats.letters_failed,
      stale_recovered: stats.stale_recovered,
      status: stats.status,
      error_summary: stats.error_summary ?? null,
    })
    .eq("id", runId);

  if (error) throw new Error(error.message);
}

export async function fetchLatestSchedulerRun(
  env: Env,
): Promise<SchedulerRunRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_scheduler_runs")
    .select("*")
    .order("run_started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as SchedulerRunRow | null) ?? null;
}

/** Staging test: force PROCESSING with expired lease. */
export async function simulateStaleLease(
  env: Env,
  letterId: string,
): Promise<boolean> {
  const past = new Date(Date.now() - 60_000).toISOString();
  const { error } = await client(env)
    .from("letter_vault_letters")
    .update({
      status: "PROCESSING",
      processing_lease_until: past,
      processing_claimed_by: "stale-test",
      updated_at: new Date().toISOString(),
    })
    .eq("id", letterId);

  return !error;
}

export function letterToEnvelope(letter: LetterRow): EncryptedEnvelope {
  if (letter.content_purged_at || !letter.ciphertext_b64) {
    throw new Error("letter_content_purged");
  }
  return {
    ciphertext_b64: letter.ciphertext_b64,
    ciphertext_nonce_b64: letter.ciphertext_nonce_b64!,
    wrapped_dek_b64: letter.wrapped_dek_b64!,
    wrap_nonce_b64: letter.wrap_nonce_b64!,
    master_key_version: letter.master_key_version,
    content_hash: letter.content_hash!,
  };
}

export function isLetterContentPurged(letter: {
  content_purged_at?: string | null;
  ciphertext_b64?: string | null;
}): boolean {
  return Boolean(letter.content_purged_at) || !letter.ciphertext_b64;
}
