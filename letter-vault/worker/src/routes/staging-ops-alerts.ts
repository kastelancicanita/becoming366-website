import { sendOpsAlertEmail } from "../db/ops-alerts";
import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { buildSchedulerRunFailedAlert } from "../email/templates/ops-alert";
import { stagingOnlyResponse } from "../lib/staging-guard";

function requireStagingAdmin(request: Request, env: Env): boolean {
  const token = env.LETTER_VAULT_STAGING_ADMIN_TOKEN;
  if (!token) return false;
  return request.headers.get("X-Letter-Vault-Staging-Admin") === token;
}

/** POST /v1/staging/ops/test-alert — verify ops alert pipeline (staging only). */
export async function handleStagingOpsTestAlert(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireStagingAdmin(request, env)) return accessDeniedResponse();

  const content = buildSchedulerRunFailedAlert(env, "staging_test_alert");
  const result = await sendOpsAlertEmail(env, {
    kind: "scheduler_run_failed",
    alertKey: "staging_test_alert_manual",
    ...content,
    cooldownMs: 60_000,
  });

  return jsonResponse({
    status: "ok",
    phase: "ops_alerts",
    alert_sent: result.sent,
    reason: result.reason ?? null,
    destination: "hello@becoming366.com",
    note: "Subject is prefixed [STAGING] on staging.",
  });
}
