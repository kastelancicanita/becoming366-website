import { createClient } from "@supabase/supabase-js";
import type { Env } from "../env";
import type { LetterStatus } from "../delivery/status";
import {
  addRetentionDays,
  PURGED_CONTENT_HASH,
  REDACTED_OUTBOUND_EMAIL,
  retentionAnchorPatchForStatus,
} from "../lib/retention-anchors";
import { hashRecipientEmail } from "../lib/recipient-email-hash";
import { alertRetentionCleanupFailed } from "./ops-alerts";

const ACTIVE_LETTER_STATUSES = [
  "SEALED",
  "RETRY_REQUIRED",
  "AWAITING_DELIVERY_EMAIL",
  "PROCESSING",
] as const;

const PURGE_ELIGIBLE_STATUSES = [
  "DELIVERED",
  "CANCELLED",
  "FAILED",
  "BOUNCED",
  "BLOCKED",
  "SENT",
] as const;

const BATCH_LIMIT = 50;

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface RetentionRunRow {
  id: string;
  run_started_at: string;
  run_finished_at: string | null;
  trigger_source: string;
  status: "running" | "completed" | "failed" | "skipped";
  letters_purged: number;
  auth_rows_deleted: number;
  session_rows_deleted: number;
  token_rows_deleted: number;
  email_change_rows_deleted: number;
  suppressions_redacted: number;
  error_summary: string | null;
}

export interface RetentionCleanupStats {
  run_id: string;
  status: "completed" | "failed" | "skipped";
  letters_purged: number;
  auth_rows_deleted: number;
  session_rows_deleted: number;
  token_rows_deleted: number;
  email_change_rows_deleted: number;
  suppressions_redacted: number;
  error_summary?: string | null;
}

export function isRetentionCleanupEnabled(env: Env): boolean {
  return env.RETENTION_CLEANUP_ENABLED?.trim().toLowerCase() === "true";
}

export async function startRetentionRun(
  env: Env,
  triggerSource: string,
): Promise<RetentionRunRow> {
  const { data, error } = await client(env)
    .from("letter_vault_retention_runs")
    .insert({ trigger_source: triggerSource, status: "running" })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as RetentionRunRow;
}

export async function finishRetentionRun(
  env: Env,
  runId: string,
  stats: Omit<RetentionCleanupStats, "run_id">,
): Promise<void> {
  const { error } = await client(env)
    .from("letter_vault_retention_runs")
    .update({
      run_finished_at: new Date().toISOString(),
      status: stats.status,
      letters_purged: stats.letters_purged,
      auth_rows_deleted: stats.auth_rows_deleted,
      session_rows_deleted: stats.session_rows_deleted,
      token_rows_deleted: stats.token_rows_deleted,
      email_change_rows_deleted: stats.email_change_rows_deleted,
      suppressions_redacted: stats.suppressions_redacted,
      error_summary: stats.error_summary ?? null,
    })
    .eq("id", runId);

  if (error) throw new Error(error.message);
}

async function fetchLettersDueForPurge(
  env: Env,
  nowIso: string,
  limit: number,
): Promise<Array<{ id: string; slot_id: string | null; entitlement_ref: string | null; recipient_email: string | null }>> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select("id, slot_id, entitlement_ref, recipient_email")
    .is("content_purged_at", null)
    .not("content_purge_due_at", "is", null)
    .lte("content_purge_due_at", nowIso)
    .in("status", [...PURGE_ELIGIBLE_STATUSES])
    .limit(limit);

  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{
    id: string;
    slot_id: string | null;
    entitlement_ref: string | null;
    recipient_email: string | null;
  }>;
}

async function activeLettersNeedRecipientEmail(
  env: Env,
  normalizedEmail: string,
): Promise<boolean> {
  const db = client(env);

  const { count: letterCount, error: letterErr } = await db
    .from("letter_vault_letters")
    .select("id", { count: "exact", head: true })
    .is("content_purged_at", null)
    .in("status", [...ACTIVE_LETTER_STATUSES])
    .eq("recipient_email", normalizedEmail);

  if (letterErr) throw new Error(letterErr.message);
  if ((letterCount ?? 0) > 0) return true;

  const { count: collectionCount, error: collectionErr } = await db
    .from("letter_vault_collections")
    .select("id", { count: "exact", head: true })
    .eq("delivery_email", normalizedEmail);

  if (collectionErr) throw new Error(collectionErr.message);
  if ((collectionCount ?? 0) > 0) {
    const { data: collections, error: collListErr } = await db
      .from("letter_vault_collections")
      .select("id, entitlement_id")
      .eq("delivery_email", normalizedEmail);

    if (collListErr) throw new Error(collListErr.message);

    for (const coll of collections ?? []) {
      const collection = coll as { id: string; entitlement_id: string };
      const { count: unwritten, error: slotErr } = await db
        .from("letter_vault_letter_slots")
        .select("id", { count: "exact", head: true })
        .eq("collection_id", collection.id)
        .eq("slot_status", "UNWRITTEN");

      if (slotErr) throw new Error(slotErr.message);
      if ((unwritten ?? 0) > 0) return true;

      const { count: activeInCollection, error: activeErr } = await db
        .from("letter_vault_letters")
        .select("id", { count: "exact", head: true })
        .eq("entitlement_ref", collection.entitlement_id)
        .is("content_purged_at", null)
        .in("status", [...ACTIVE_LETTER_STATUSES]);

      if (activeErr) throw new Error(activeErr.message);
      if ((activeInCollection ?? 0) > 0) return true;
    }
  }

  return false;
}

async function maybeRedactRecipientSuppression(
  env: Env,
  recipientEmail: string | null,
): Promise<boolean> {
  if (!recipientEmail?.trim()) return false;

  const normalized = recipientEmail.trim().toLowerCase();
  if (await activeLettersNeedRecipientEmail(env, normalized)) {
    return false;
  }

  const emailHash = await hashRecipientEmail(normalized);
  const nowIso = new Date().toISOString();

  const { data, error } = await client(env)
    .from("letter_vault_recipient_suppressions")
    .update({
      recipient_email: null,
      recipient_email_hash: emailHash,
      email_redacted_at: nowIso,
    })
    .eq("recipient_email", normalized)
    .is("resolved_at", null)
    .select("id");

  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

async function maybeRollupCollectionPii(
  env: Env,
  entitlementId: string | null,
): Promise<void> {
  if (!entitlementId) return;

  const db = client(env);

  const { data: collection, error: collErr } = await db
    .from("letter_vault_collections")
    .select("id")
    .eq("entitlement_id", entitlementId)
    .maybeSingle();

  if (collErr) throw new Error(collErr.message);
  if (!collection) return;

  const collectionId = (collection as { id: string }).id;

  const { count: unwritten, error: unwrittenErr } = await db
    .from("letter_vault_letter_slots")
    .select("id", { count: "exact", head: true })
    .eq("collection_id", collectionId)
    .eq("slot_status", "UNWRITTEN");

  if (unwrittenErr) throw new Error(unwrittenErr.message);
  if ((unwritten ?? 0) > 0) return;

  const { count: activeLetters, error: activeErr } = await db
    .from("letter_vault_letters")
    .select("id", { count: "exact", head: true })
    .eq("entitlement_ref", entitlementId)
    .is("content_purged_at", null)
    .in("status", [...ACTIVE_LETTER_STATUSES]);

  if (activeErr) throw new Error(activeErr.message);
  if ((activeLetters ?? 0) > 0) return;

  const { error: clearErr } = await db
    .from("letter_vault_collections")
    .update({
      shared_recipient_context: null,
      base_date: null,
      delivery_email: null,
      delivery_email_mode: null,
      delivery_email_verified_at: null,
      surprise_declaration_accepted_at: null,
      display_title: "Collection",
      updated_at: new Date().toISOString(),
    })
    .eq("id", collectionId);

  if (clearErr) throw new Error(clearErr.message);
}

export interface PurgeLetterResult {
  purged: boolean;
  reason?: string;
  suppressions_redacted?: number;
}

const EXPEDITED_PURGE_STATUSES = [
  ...PURGE_ELIGIBLE_STATUSES,
  "CANCELLED",
] as const;

/** Permanently purge one letter's content and minimise recipient PII. Idempotent. */
export async function purgeLetterContent(
  env: Env,
  letterId: string,
  options: { force?: boolean } = {},
): Promise<PurgeLetterResult> {
  const db = client(env);
  const nowIso = new Date().toISOString();

  const { data: letter, error: fetchErr } = await db
    .from("letter_vault_letters")
    .select(
      "id, status, content_purged_at, content_purge_due_at, slot_id, entitlement_ref, recipient_email",
    )
    .eq("id", letterId)
    .maybeSingle();

  if (fetchErr) throw new Error(fetchErr.message);
  if (!letter) return { purged: false, reason: "not_found" };

  const row = letter as {
    id: string;
    status: string;
    content_purged_at: string | null;
    content_purge_due_at: string | null;
    slot_id: string | null;
    entitlement_ref: string | null;
    recipient_email: string | null;
  };

  if (row.content_purged_at) return { purged: false, reason: "already_purged" };

  const eligibleStatuses = options.force
    ? (EXPEDITED_PURGE_STATUSES as readonly string[])
    : (PURGE_ELIGIBLE_STATUSES as readonly string[]);

  if (!eligibleStatuses.includes(row.status)) {
    return { purged: false, reason: "status_not_eligible" };
  }

  if (
    !options.force &&
    (!row.content_purge_due_at ||
      new Date(row.content_purge_due_at).getTime() > Date.now())
  ) {
    return { purged: false, reason: "not_due" };
  }

  const recipientEmail = row.recipient_email;

  const { error: purgeErr } = await db
    .from("letter_vault_letters")
    .update({
      ciphertext_b64: null,
      ciphertext_nonce_b64: null,
      wrapped_dek_b64: null,
      wrap_nonce_b64: null,
      content_hash: PURGED_CONTENT_HASH,
      purchaser_email: null,
      recipient_email: null,
      recipient_context: null,
      moment_label: null,
      content_purged_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", letterId)
    .is("content_purged_at", null);

  if (purgeErr) throw new Error(purgeErr.message);

  if (row.slot_id) {
    const { error: slotErr } = await db
      .from("letter_vault_letter_slots")
      .update({
        recipient_context: null,
        moment_label: null,
        updated_at: nowIso,
      })
      .eq("id", row.slot_id);

    if (slotErr) throw new Error(slotErr.message);
  }

  const { error: outboundErr } = await db
    .from("letter_vault_email_outbound")
    .update({
      recipient_email: REDACTED_OUTBOUND_EMAIL,
      updated_at: nowIso,
    })
    .eq("letter_ref", letterId);

  if (outboundErr) throw new Error(outboundErr.message);

  const { error: changeErr } = await db
    .from("letter_vault_delivery_email_changes")
    .delete()
    .eq("letter_id", letterId);

  if (changeErr) throw new Error(changeErr.message);

  await maybeRollupCollectionPii(env, row.entitlement_ref);
  const suppressionRedacted = await maybeRedactRecipientSuppression(
    env,
    recipientEmail,
  );

  return {
    purged: true,
    suppressions_redacted: suppressionRedacted ? 1 : 0,
  };
}

export async function backdateContentPurgeDue(
  env: Env,
  letterId: string,
  minutesAgo: number,
): Promise<{ content_purge_due_at: string }> {
  if (minutesAgo < 1 || minutesAgo > 60 * 24 * 365) {
    throw new Error("minutes_ago_out_of_range");
  }

  const dueAt = new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
  const { error } = await client(env)
    .from("letter_vault_letters")
    .update({
      content_purge_due_at: dueAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", letterId)
    .is("content_purged_at", null);

  if (error) throw new Error(error.message);
  return { content_purge_due_at: dueAt };
}

/** Staging: mark letter SENT with backdated sent_at + purge due (retention E2E). */
export async function markLetterSentForRetentionTest(
  env: Env,
  letterId: string,
  minutesAgo: number,
): Promise<{ sent_at: string; content_purge_due_at: string }> {
  if (minutesAgo < 31 || minutesAgo > 60 * 24 * 365) {
    throw new Error("minutes_ago_out_of_range");
  }

  const sentAt = new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
  const purgeDue = addRetentionDays(sentAt);
  const { error } = await client(env)
    .from("letter_vault_letters")
    .update({
      status: "SENT",
      sent_at: sentAt,
      content_purge_due_at: purgeDue,
      updated_at: new Date().toISOString(),
    })
    .eq("id", letterId)
    .is("content_purged_at", null);

  if (error) throw new Error(error.message);
  return { sent_at: sentAt, content_purge_due_at: purgeDue };
}

export async function closeLetterUndeliverable(
  env: Env,
  letterId: string,
): Promise<{ ok: boolean; reason?: string; content_purge_due_at?: string }> {
  const db = client(env);
  const { data: letter, error: fetchErr } = await db
    .from("letter_vault_letters")
    .select("id, status, content_purged_at, undeliverable_closed_at")
    .eq("id", letterId)
    .maybeSingle();

  if (fetchErr) throw new Error(fetchErr.message);
  if (!letter) return { ok: false, reason: "not_found" };

  const row = letter as {
    id: string;
    status: LetterStatus;
    content_purged_at: string | null;
    undeliverable_closed_at: string | null;
  };

  if (row.content_purged_at) return { ok: false, reason: "already_purged" };

  const closable: LetterStatus[] = ["RETRY_REQUIRED", "AWAITING_DELIVERY_EMAIL"];
  if (!closable.includes(row.status)) {
    return { ok: false, reason: "not_closable" };
  }

  const nowIso = new Date().toISOString();
  const anchorPatch = retentionAnchorPatchForStatus("FAILED", {
    nowIso,
    undeliverable_closed_at: row.undeliverable_closed_at,
  });

  const { data, error } = await db
    .from("letter_vault_letters")
    .update({
      status: "FAILED",
      undeliverable_closed_at: anchorPatch?.undeliverable_closed_at ?? nowIso,
      content_purge_due_at: anchorPatch?.content_purge_due_at ?? addRetentionDays(nowIso),
      processing_lease_until: null,
      processing_claimed_by: null,
      updated_at: nowIso,
    })
    .eq("id", letterId)
    .in("status", closable)
    .select("content_purge_due_at")
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return { ok: false, reason: "race_lost" };

  return {
    ok: true,
    content_purge_due_at: (data as { content_purge_due_at: string }).content_purge_due_at,
  };
}

export async function fetchRetentionLetterSnapshot(
  env: Env,
  letterId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .select(
      "id, public_letter_id, status, entitlement_ref, slot_id, delivery_at, sent_at, delivered_at, cancelled_at, undeliverable_closed_at, content_purge_due_at, content_purged_at, content_hash, recipient_email, purchaser_email, attempt_count, created_at, updated_at",
    )
    .eq("id", letterId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const row = data as Record<string, unknown>;
  return {
    ...row,
    has_ciphertext: row.content_hash !== PURGED_CONTENT_HASH && row.content_hash != null,
    plaintext_in_response: false,
  };
}

async function deleteExpiredAuthAttempts(env: Env, cutoffIso: string): Promise<number> {
  const { data, error } = await client(env)
    .from("letter_vault_auth_attempts")
    .delete()
    .lt("created_at", cutoffIso)
    .select("id");

  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

async function deleteExpiredVaultSessions(env: Env, cutoffIso: string): Promise<number> {
  const { data, error } = await client(env)
    .from("letter_vault_vault_sessions")
    .delete()
    .lt("expires_at", cutoffIso)
    .select("id");

  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

async function deleteExpiredManagementSessions(
  env: Env,
  cutoffIso: string,
): Promise<number> {
  const { data, error } = await client(env)
    .from("letter_vault_management_sessions")
    .delete()
    .lt("expires_at", cutoffIso)
    .select("id");

  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

async function deleteExpiredManagementTokens(
  env: Env,
  cutoffIso: string,
): Promise<number> {
  const { data, error } = await client(env)
    .from("letter_vault_management_tokens")
    .delete()
    .lt("expires_at", cutoffIso)
    .select("id");

  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

async function deleteExpiredDeliveryEmailChanges(
  env: Env,
  cutoffIso: string,
): Promise<number> {
  const db = client(env);
  let total = 0;

  for (const table of [
    "letter_vault_delivery_email_changes",
    "letter_vault_collection_delivery_email_changes",
  ] as const) {
    const { data, error } = await db
      .from(table)
      .delete()
      .lt("expires_at", cutoffIso)
      .select("id");

    if (error) throw new Error(error.message);
    total += data?.length ?? 0;
  }

  return total;
}

export async function runRetentionCleanupJob(
  env: Env,
  triggerSource: "cron" | "manual_staging",
): Promise<RetentionCleanupStats> {
  if (!isRetentionCleanupEnabled(env)) {
    const run = await startRetentionRun(env, triggerSource);
    const stats: RetentionCleanupStats = {
      run_id: run.id,
      status: "skipped",
      letters_purged: 0,
      auth_rows_deleted: 0,
      session_rows_deleted: 0,
      token_rows_deleted: 0,
      email_change_rows_deleted: 0,
      suppressions_redacted: 0,
      error_summary: "retention_cleanup_disabled",
    };
    await finishRetentionRun(env, run.id, stats);
    return stats;
  }

  const run = await startRetentionRun(env, triggerSource);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const authCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
  const sessionCutoff = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

  let lettersPurged = 0;
  let suppressionsRedacted = 0;

  try {
    const dueLetters = await fetchLettersDueForPurge(env, nowIso, BATCH_LIMIT);

    for (const letter of dueLetters) {
      const result = await purgeLetterContent(env, letter.id);
      if (result.purged) {
        lettersPurged++;
        suppressionsRedacted += result.suppressions_redacted ?? 0;
      }
    }

    const authRowsDeleted = await deleteExpiredAuthAttempts(env, authCutoff);
    const vaultSessionsDeleted = await deleteExpiredVaultSessions(env, sessionCutoff);
    const mgmtSessionsDeleted = await deleteExpiredManagementSessions(env, sessionCutoff);
    const mgmtTokensDeleted = await deleteExpiredManagementTokens(env, sessionCutoff);
    const emailChangeRowsDeleted = await deleteExpiredDeliveryEmailChanges(
      env,
      sessionCutoff,
    );

    const stats: RetentionCleanupStats = {
      run_id: run.id,
      status: "completed",
      letters_purged: lettersPurged,
      auth_rows_deleted: authRowsDeleted,
      session_rows_deleted: vaultSessionsDeleted + mgmtSessionsDeleted,
      token_rows_deleted: mgmtTokensDeleted,
      email_change_rows_deleted: emailChangeRowsDeleted,
      suppressions_redacted: suppressionsRedacted,
    };

    await finishRetentionRun(env, run.id, stats);
    return stats;
  } catch (err) {
    const message = err instanceof Error ? err.message : "retention_cleanup_failed";
    void alertRetentionCleanupFailed(env, message);
    const stats: RetentionCleanupStats = {
      run_id: run.id,
      status: "failed",
      letters_purged: lettersPurged,
      auth_rows_deleted: 0,
      session_rows_deleted: 0,
      token_rows_deleted: 0,
      email_change_rows_deleted: 0,
      suppressions_redacted: suppressionsRedacted,
      error_summary: message,
    };
    await finishRetentionRun(env, run.id, stats);
    return stats;
  }
}
