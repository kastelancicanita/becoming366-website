import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { processVerifiedRecipientObjection } from "../lib/recipient-objection";
import { stagingOnlyResponse } from "../lib/staging-guard";

function requireStagingAdmin(request: Request, env: Env): boolean {
  const token = env.LETTER_VAULT_STAGING_ADMIN_TOKEN;
  if (!token) return false;
  return request.headers.get("X-Letter-Vault-Staging-Admin") === token;
}

/** POST /v1/staging/ops/privacy/recipient-objection — staging verification only */
export async function handleStagingRecipientObjection(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  let body: {
    recipient_email?: string;
    public_letter_id?: string;
    confirm_verified?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  if (!body.confirm_verified) {
    return jsonResponse({ error: "confirmation_required" }, 400);
  }

  const recipientEmail = body.recipient_email?.trim() ?? "";
  if (!recipientEmail) {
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
      result,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "recipient_objection_failed";
    return jsonResponse({ error: "recipient_objection_failed", message }, 500);
  }
}
