import { findLetterByPublicIdAndPurchaser } from "../db/management";
import {
  fetchLetterById,
  fetchLetterByPublicId,
  fetchLetterSummary,
} from "../db/letters";
import { createServiceSupabaseClient } from "../db/service-client";
import { processSingleLetter } from "../delivery/scheduler";
import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { isInternalTestEntitlement } from "../lib/internal-test-entitlement";
import { requireProductionAdmin } from "../lib/env-secrets";
import { productionOnlyResponse } from "../lib/production-data-guard";
import { isSurpriseDeliveryFeatureEnabled } from "../lib/surprise-delivery-policy";
import { isSurpriseMode } from "../lib/surprise-delivery-policy";

async function fetchEntitlementRow(env: Env, entitlementId: string) {
  const sb = createServiceSupabaseClient(env);
  const { data, error } = await sb
    .from("letter_vault_entitlements")
    .select("id, source, external_order_ref, purchaser_email, status")
    .eq("id", entitlementId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as {
    id: string;
    source: string;
    external_order_ref: string;
    purchaser_email: string;
    status: string;
  } | null;
}

async function assertInternalTestSurpriseLetter(
  env: Env,
  letter: {
    id: string;
    entitlement_ref: string | null;
    recipient_email: string | null;
    delivery_email_mode?: string | null;
    status: string;
  },
): Promise<Response | null> {
  if (!letter.entitlement_ref) {
    return jsonResponse(
      { status: "error", error: "not_internal_test_letter", message: "Letter has no entitlement." },
      403,
    );
  }

  const entitlement = await fetchEntitlementRow(env, letter.entitlement_ref);
  if (!entitlement || !isInternalTestEntitlement(entitlement)) {
    return jsonResponse(
      {
        status: "error",
        error: "not_internal_test_letter",
        message: "Only INTERNAL_TEST letters can be triggered via this route.",
      },
      403,
    );
  }

  if (!isSurpriseMode(letter)) {
    return jsonResponse(
      {
        status: "error",
        error: "not_surprise_mode",
        message: "Letter delivery mode must be surprise.",
      },
      400,
    );
  }

  if (!letter.recipient_email?.trim()) {
    return jsonResponse(
      {
        status: "error",
        error: "recipient_not_ready",
        message: "Surprise delivery email is not set.",
      },
      400,
    );
  }

  return null;
}

async function backdateLetterDelivery(
  env: Env,
  letter: { id: string; slot_id?: string | null },
  minutesAgo: number,
): Promise<string> {
  const deliveryAt = new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
  const sb = createServiceSupabaseClient(env);
  const { error } = await sb
    .from("letter_vault_letters")
    .update({ delivery_at: deliveryAt, updated_at: new Date().toISOString() })
    .eq("id", letter.id);
  if (error) throw new Error(error.message);

  const slotId = letter.slot_id;
  if (slotId) {
    const { error: slotError } = await sb
      .from("letter_vault_letter_slots")
      .update({ delivery_at: deliveryAt })
      .eq("id", slotId);
    if (slotError) throw new Error(slotError.message);
  }

  return deliveryAt;
}

/** GET /v1/production/ops/internal-test-letter-status */
export async function handleProductionInternalTestLetterStatus(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = productionOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireProductionAdmin(request, env)) return accessDeniedResponse();

  const url = new URL(request.url);
  const publicLetterId = url.searchParams.get("public_letter_id")?.trim() ?? "";
  const purchaserEmail = url.searchParams.get("purchaser_email")?.trim().toLowerCase() ?? "";

  if (!publicLetterId) {
    return jsonResponse({ status: "error", error: "validation_failed" }, 400);
  }

  try {
    if (purchaserEmail) {
      const match = await findLetterByPublicIdAndPurchaser(
        env,
        publicLetterId,
        purchaserEmail,
      );
      if (!match) {
        return jsonResponse({ status: "error", error: "letter_not_found" }, 404);
      }
    }

    const letter = await fetchLetterByPublicId(env, publicLetterId);
    if (!letter) {
      return jsonResponse({ status: "error", error: "letter_not_found" }, 404);
    }

    const policy = await assertInternalTestSurpriseLetter(env, letter);
    if (policy) return policy;

    const summary = await fetchLetterSummary(env, letter.id);
    const ciphertextRow = await fetchLetterById(env, letter.id);
    const sb = createServiceSupabaseClient(env);
    const { data: attempts } = await sb
      .from("letter_vault_delivery_attempts")
      .select(
        "id, attempt_number, result_status, provider_message_id, error_category, started_at, finished_at",
      )
      .eq("letter_id", letter.id)
      .order("started_at", { ascending: false })
      .limit(5);

    const { data: outbound } = await sb
      .from("letter_vault_email_outbound")
      .select(
        "id, email_type, provider, provider_message_id, status, recipient_email, created_at, updated_at",
      )
      .eq("letter_ref", letter.id)
      .order("created_at", { ascending: false })
      .limit(5);

    return jsonResponse({
      status: "ok",
      phase: "8B-surprise-e2e",
      public_letter_id: publicLetterId.toUpperCase(),
      letter: summary,
      delivery_attempts: attempts ?? [],
      outbound_emails: outbound ?? [],
      ciphertext_preserved: Boolean(
        ciphertextRow?.ciphertext_b64 &&
          ciphertextRow.ciphertext_nonce_b64 &&
          ciphertextRow.wrapped_dek_b64 &&
          ciphertextRow.content_hash,
      ),
      plaintext_in_response: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "status_failed";
    return jsonResponse({ status: "error", error: "status_failed", message }, 500);
  }
}

/** POST /v1/production/ops/trigger-internal-test-surprise-delivery */
export async function handleProductionTriggerInternalTestSurpriseDelivery(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = productionOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireProductionAdmin(request, env)) return accessDeniedResponse();

  if (!isSurpriseDeliveryFeatureEnabled(env)) {
    return jsonResponse(
      {
        status: "error",
        error: "surprise_disabled",
        message: "SURPRISE_DELIVERY_ENABLED is not true on production.",
      },
      503,
    );
  }

  let body: {
    public_letter_id?: string;
    purchaser_email?: string;
    minutes_ago?: number;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", error: "invalid_json" }, 400);
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  const purchaserEmail = body.purchaser_email?.trim().toLowerCase() ?? "";
  const minutesAgo = body.minutes_ago ?? 10;

  if (!publicLetterId) {
    return jsonResponse({ status: "error", error: "validation_failed" }, 400);
  }
  if (minutesAgo < 1 || minutesAgo > 60 * 24 * 365) {
    return jsonResponse(
      { status: "error", error: "validation_failed", message: "minutes_ago out of range" },
      400,
    );
  }

  try {
    if (purchaserEmail) {
      const match = await findLetterByPublicIdAndPurchaser(
        env,
        publicLetterId,
        purchaserEmail,
      );
      if (!match) {
        return jsonResponse({ status: "error", error: "letter_not_found" }, 404);
      }
    }

    const letter = await fetchLetterByPublicId(env, publicLetterId);
    if (!letter) {
      return jsonResponse({ status: "error", error: "letter_not_found" }, 404);
    }

    const policy = await assertInternalTestSurpriseLetter(env, letter);
    if (policy) return policy;

    let backdated = false;
    let deliveryAt = letter.delivery_at;
    if (new Date(letter.delivery_at).getTime() > Date.now()) {
      deliveryAt = await backdateLetterDelivery(env, letter, minutesAgo);
      backdated = true;
    }

    const freshLetter = (await fetchLetterByPublicId(env, publicLetterId))!;
    const result = await processSingleLetter(env, freshLetter.id);

    const summary = await fetchLetterSummary(env, freshLetter.id);

    return jsonResponse({
      status: "ok",
      phase: "8B-surprise-e2e",
      public_letter_id: publicLetterId.toUpperCase(),
      letter_id: freshLetter.id,
      backdated,
      delivery_at: deliveryAt,
      process: result,
      letter_status: summary?.status ?? null,
      provider_message_id: summary?.provider_message_id ?? null,
      plaintext_in_response: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "trigger_failed";
    return jsonResponse({ status: "error", error: "trigger_failed", message }, 500);
  }
}
