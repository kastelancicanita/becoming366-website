import { atomicCancelLetter, fetchLetterByPublicId } from "../db/letters";
import {
  closeLetterUndeliverable,
  fetchRetentionLetterSnapshot,
  purgeLetterContent,
} from "../db/retention";
import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { requireProductionAdmin } from "../lib/env-secrets";
import { isLetterCancellable } from "../lib/letter-cancellation";
import type { LetterStatus } from "../delivery/status";
import { productionOnlyResponse } from "../lib/production-data-guard";

/** POST /v1/production/ops/privacy/expedited-purge */
export async function handleProductionExpeditedPurge(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = productionOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireProductionAdmin(request, env)) return accessDeniedResponse();

  let body: {
    public_letter_id?: string;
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
          "Set confirm_irreversible:true after identity verification. Pending letters will never be delivered.",
      },
      400,
    );
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  if (!publicLetterId) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const letter = await fetchLetterByPublicId(env, publicLetterId);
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
      public_letter_id: publicLetterId.toUpperCase(),
      cancelled_first: cancelled,
      support_reference: body.support_reference?.trim() || null,
      snapshot,
      plaintext_in_response: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "expedited_purge_failed";
    return jsonResponse({ error: "expedited_purge_failed", message }, 500);
  }
}

/** POST /v1/production/ops/letters/close-undeliverable */
export async function handleProductionCloseUndeliverable(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = productionOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireProductionAdmin(request, env)) return accessDeniedResponse();

  let body: { public_letter_id?: string; support_reference?: string };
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
    const letter = await fetchLetterByPublicId(env, publicLetterId);
    if (!letter) return jsonResponse({ error: "letter_not_found" }, 404);

    const result = await closeLetterUndeliverable(env, letter.id);
    if (!result.ok) {
      return jsonResponse({ error: "close_failed", reason: result.reason }, 409);
    }

    return jsonResponse({
      status: "ok",
      phase: "phase9_retention",
      public_letter_id: publicLetterId.toUpperCase(),
      content_purge_due_at: result.content_purge_due_at,
      support_reference: body.support_reference?.trim() || null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "close_undeliverable_failed";
    return jsonResponse({ error: "close_undeliverable_failed", message }, 500);
  }
}
