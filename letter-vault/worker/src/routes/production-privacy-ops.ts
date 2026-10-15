import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { requireProductionAdmin } from "../lib/env-secrets";
import { processVerifiedRecipientObjection } from "../lib/recipient-objection";
import { productionOnlyResponse } from "../lib/production-data-guard";

/** POST /v1/production/ops/privacy/recipient-objection */
export async function handleProductionRecipientObjection(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = productionOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireProductionAdmin(request, env)) return accessDeniedResponse();

  let body: {
    recipient_email?: string;
    public_letter_id?: string;
    confirm_verified?: boolean;
    support_reference?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  if (!body.confirm_verified) {
    return jsonResponse(
      {
        error: "confirmation_required",
        message:
          "Set confirm_verified:true only after manually verifying the recipient identity via support.",
      },
      400,
    );
  }

  const recipientEmail = body.recipient_email?.trim() ?? "";
  if (!recipientEmail || !recipientEmail.includes("@")) {
    return jsonResponse({ error: "validation_failed" }, 400);
  }

  try {
    const result = await processVerifiedRecipientObjection(env, {
      recipientEmail,
      publicLetterId: body.public_letter_id ?? null,
    });

    return jsonResponse({
      status: "ok",
      phase: "privacy_safety",
      kind: "verified_recipient_objection",
      support_reference: body.support_reference?.trim() || null,
      result,
      plaintext_in_response: false,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "recipient_objection_failed";
    return jsonResponse({ error: "recipient_objection_failed", message }, 500);
  }
}
