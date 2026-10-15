import { findLetterByPublicIdAndPurchaser } from "../db/management";
import { atomicCancelLetter, fetchLetterByPublicId } from "../db/letters";
import {
  backdateContentPurgeDue,
  closeLetterUndeliverable,
  fetchRetentionLetterSnapshot,
  markLetterSentForRetentionTest,
  purgeLetterContent,
  runRetentionCleanupJob,
} from "../db/retention";
import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { isLetterCancellable } from "../lib/letter-cancellation";
import type { LetterStatus } from "../delivery/status";
import { stagingOnlyResponse } from "../lib/staging-guard";

function requireStagingAdmin(request: Request, env: Env): boolean {
  const token = env.LETTER_VAULT_STAGING_ADMIN_TOKEN;
  if (!token) return false;
  return request.headers.get("X-Letter-Vault-Staging-Admin") === token;
}

async function resolveLetter(
  env: Env,
  publicLetterId: string,
  purchaserEmail?: string,
) {
  if (purchaserEmail?.trim()) {
    return findLetterByPublicIdAndPurchaser(
      env,
      publicLetterId,
      purchaserEmail.trim().toLowerCase(),
    );
  }
  return fetchLetterByPublicId(env, publicLetterId);
}

/** POST /v1/staging/retention/run-cleanup */
export async function handleStagingRetentionRunCleanup(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  try {
    const stats = await runRetentionCleanupJob(env, "manual_staging");
    return jsonResponse({ status: "ok", phase: "phase9_retention", ...stats });
  } catch (err) {
    const message = err instanceof Error ? err.message : "cleanup_failed";
    return jsonResponse({ error: "cleanup_failed", message }, 500);
  }
}

/** POST /v1/staging/retention/backdate-purge-due */
export async function handleStagingRetentionBackdatePurgeDue(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  let body: { public_letter_id?: string; purchaser_email?: string; minutes_ago?: number };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  if (!publicLetterId) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const letter = await resolveLetter(env, publicLetterId, body.purchaser_email);
    if (!letter) return jsonResponse({ error: "letter_not_found" }, 404);

    const result = await backdateContentPurgeDue(
      env,
      letter.id,
      body.minutes_ago ?? 60,
    );
    return jsonResponse({
      status: "ok",
      phase: "phase9_retention",
      letter_id: letter.id,
      public_letter_id: publicLetterId.toUpperCase(),
      ...result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "backdate_failed";
    return jsonResponse({ error: "backdate_failed", message }, 500);
  }
}

/** POST /v1/staging/retention/mark-sent-for-test */
export async function handleStagingRetentionMarkSentForTest(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  let body: { public_letter_id?: string; purchaser_email?: string; minutes_ago?: number };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  if (!publicLetterId) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const letter = await resolveLetter(env, publicLetterId, body.purchaser_email);
    if (!letter) return jsonResponse({ error: "letter_not_found" }, 404);

    const result = await markLetterSentForRetentionTest(
      env,
      letter.id,
      body.minutes_ago ?? 45,
    );
    return jsonResponse({
      status: "ok",
      phase: "phase9_retention",
      letter_id: letter.id,
      public_letter_id: publicLetterId.toUpperCase(),
      ...result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "mark_sent_failed";
    return jsonResponse({ error: "mark_sent_failed", message }, 500);
  }
}

/** POST /v1/staging/retention/expedited-purge — verified erasure (staging admin). */
export async function handleStagingRetentionExpeditedPurge(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  let body: {
    public_letter_id?: string;
    purchaser_email?: string;
    confirm_irreversible?: boolean;
    support_reference?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  if (!body.confirm_irreversible) {
    return jsonResponse(
      {
        error: "confirmation_required",
        message:
          "Set confirm_irreversible:true after verifying ownership. Pending letters will never be delivered.",
      },
      400,
    );
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  if (!publicLetterId) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const letter = await resolveLetter(env, publicLetterId, body.purchaser_email);
    if (!letter) return jsonResponse({ error: "letter_not_found" }, 404);

    let cancelled = false;
    if (isLetterCancellable(letter.status as LetterStatus)) {
      const cancelResult = await atomicCancelLetter(env, letter.id);
      if (!cancelResult.ok && !cancelResult.already_cancelled) {
        return jsonResponse(
          {
            error: "cancel_failed",
            code: cancelResult.code,
            message: cancelResult.message,
          },
          409,
        );
      }
      cancelled = true;
    }

    const purgeResult = await purgeLetterContent(env, letter.id, { force: true });
    if (!purgeResult.purged) {
      return jsonResponse(
        {
          error: "purge_failed",
          reason: purgeResult.reason,
          cancelled_first: cancelled,
        },
        409,
      );
    }

    const snapshot = await fetchRetentionLetterSnapshot(env, letter.id);
    return jsonResponse({
      status: "ok",
      phase: "phase9_retention",
      kind: "expedited_purge",
      letter_id: letter.id,
      public_letter_id: publicLetterId.toUpperCase(),
      cancelled_first: cancelled,
      support_reference: body.support_reference?.trim() || null,
      snapshot,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "expedited_purge_failed";
    return jsonResponse({ error: "expedited_purge_failed", message }, 500);
  }
}

/** POST /v1/staging/retention/close-undeliverable */
export async function handleStagingRetentionCloseUndeliverable(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  let body: {
    public_letter_id?: string;
    purchaser_email?: string;
    support_reference?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  if (!publicLetterId) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const letter = await resolveLetter(env, publicLetterId, body.purchaser_email);
    if (!letter) return jsonResponse({ error: "letter_not_found" }, 404);

    const result = await closeLetterUndeliverable(env, letter.id);
    if (!result.ok) {
      return jsonResponse({ error: "close_failed", reason: result.reason }, 409);
    }

    return jsonResponse({
      status: "ok",
      phase: "phase9_retention",
      letter_id: letter.id,
      public_letter_id: publicLetterId.toUpperCase(),
      content_purge_due_at: result.content_purge_due_at,
      support_reference: body.support_reference?.trim() || null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "close_undeliverable_failed";
    return jsonResponse({ error: "close_undeliverable_failed", message }, 500);
  }
}

/** GET /v1/staging/retention/letter-snapshot */
export async function handleStagingRetentionLetterSnapshot(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  const url = new URL(request.url);
  const publicLetterId = url.searchParams.get("public_letter_id")?.trim() ?? "";
  const purchaserEmail = url.searchParams.get("purchaser_email")?.trim() ?? undefined;

  if (!publicLetterId) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const letter = await resolveLetter(env, publicLetterId, purchaserEmail);
    if (!letter) return jsonResponse({ error: "letter_not_found" }, 404);

    const snapshot = await fetchRetentionLetterSnapshot(env, letter.id);
    return jsonResponse({
      status: "ok",
      phase: "phase9_retention",
      snapshot,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "snapshot_failed";
    return jsonResponse({ error: "snapshot_failed", message }, 500);
  }
}
