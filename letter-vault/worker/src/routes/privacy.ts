import {
  hasMinorGuardianDeclaration,
  hasPurchaserPolicyAcceptance,
  listMinorGuardianScopesAccepted,
  recordMinorGuardianDeclaration,
  recordPurchaserPolicyAcceptance,
} from "../db/privacy-acceptance";
import type { Env } from "../env";
import { jsonResponse } from "../lib/management-response";
import {
  MINOR_GUARDIAN_BODY,
  MINOR_GUARDIAN_CHECKBOX_TEXT,
  MINOR_GUARDIAN_DECLARATION_VERSION,
  MINOR_GUARDIAN_TITLE,
  PURCHASER_POLICY_BODY,
  PURCHASER_POLICY_TITLE,
  PURCHASER_POLICY_VERSION,
  PRIVACY_SAFETY_BASE_PATH,
  RECIPIENT_AGE_QUESTION,
} from "../lib/privacy-policy-constants";
import { customerApiEnvironmentGuard } from "../lib/production-data-guard";
import { requireVaultSession } from "./vault";

export function privacyStatusPayload(
  _env: Env,
  _entitlementId: string,
  accepted: boolean,
  guardianScopes: string[],
) {
  return {
    purchaser_policy_accepted: accepted,
    purchaser_policy_version: PURCHASER_POLICY_VERSION,
    purchaser_policy_title: PURCHASER_POLICY_TITLE,
    purchaser_policy_body: PURCHASER_POLICY_BODY,
    minor_guardian_version: MINOR_GUARDIAN_DECLARATION_VERSION,
    minor_guardian_title: MINOR_GUARDIAN_TITLE,
    minor_guardian_body: MINOR_GUARDIAN_BODY,
    minor_guardian_checkbox_text: MINOR_GUARDIAN_CHECKBOX_TEXT,
    recipient_age_question: RECIPIENT_AGE_QUESTION,
    minor_guardian_scopes_accepted: guardianScopes,
    privacy_safety_path: PRIVACY_SAFETY_BASE_PATH,
    terms_path: `${PRIVACY_SAFETY_BASE_PATH}#terms-of-service`,
  };
}

export async function fetchPrivacyStatusForEntitlement(
  env: Env,
  entitlementId: string,
) {
  const accepted = await hasPurchaserPolicyAcceptance(env, entitlementId);
  const guardianScopes = await listMinorGuardianScopesAccepted(
    env,
    entitlementId,
  );
  return privacyStatusPayload(env, entitlementId, accepted, guardianScopes);
}

/** GET /v1/vault/privacy/status */
export async function handleVaultPrivacyStatus(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  try {
    const payload = await fetchPrivacyStatusForEntitlement(
      env,
      session.entitlement_id,
    );
    return jsonResponse({ status: "ok", phase: "privacy_safety", ...payload });
  } catch (err) {
    const message = err instanceof Error ? err.message : "privacy_status_failed";
    return jsonResponse({ status: "error", message }, 500);
  }
}

/** POST /v1/vault/privacy/accept-purchaser-policy */
export async function handleVaultAcceptPurchaserPolicy(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  try {
    await recordPurchaserPolicyAcceptance(env, session.entitlement_id);
    const payload = await fetchPrivacyStatusForEntitlement(
      env,
      session.entitlement_id,
    );
    return jsonResponse({
      status: "ok",
      phase: "privacy_safety",
      accepted: true,
      ...payload,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "accept_failed";
    return jsonResponse({ status: "error", message }, 500);
  }
}

/** POST /v1/vault/privacy/accept-minor-guardian */
export async function handleVaultAcceptMinorGuardian(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: {
    scope_key?: string;
    guardian_declaration_accepted?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const scopeKey = body.scope_key?.trim() ?? "";
  if (!scopeKey) {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }
  if (body.guardian_declaration_accepted !== true) {
    return jsonResponse(
      {
        status: "error",
        message: "Please confirm you are the parent or legal guardian.",
      },
      400,
    );
  }

  try {
    const already = await hasMinorGuardianDeclaration(
      env,
      session.entitlement_id,
      scopeKey,
    );
    if (!already) {
      await recordMinorGuardianDeclaration(
        env,
        session.entitlement_id,
        scopeKey,
      );
    }
    const payload = await fetchPrivacyStatusForEntitlement(
      env,
      session.entitlement_id,
    );
    return jsonResponse({
      status: "ok",
      phase: "privacy_safety",
      minor_guardian_accepted: true,
      scope_key: scopeKey,
      ...payload,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "accept_failed";
    return jsonResponse({ status: "error", message }, 500);
  }
}
