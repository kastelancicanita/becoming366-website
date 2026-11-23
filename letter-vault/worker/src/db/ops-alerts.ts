import { createClient } from "@supabase/supabase-js";
import { sendViaResend } from "../email/resend-client";
import {
  buildLetterDeliveryTerminalAlert,
  buildRetentionCleanupFailedAlert,
  buildSchedulerRunFailedAlert,
  buildUnconfirmedDeliveryAlert,
  buildWebhookNotConfiguredAlert,
  buildWebhookProcessingFailedAlert,
} from "../email/templates/ops-alert";
import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import {
  isTerminalDeliveryAlertStatus,
  OPS_ALERT_COOLDOWN_MS,
  OPS_ALERT_DESTINATION_EMAIL,
  PUBLIC_LETTER_ID_PATTERN,
  type OpsAlertKind,
} from "../lib/ops-alert-constants";

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isOpsAlertsEnabled(env: Env): boolean {
  const vaultEnv = getVaultEnvironment(env);
  if (vaultEnv !== "staging" && vaultEnv !== "production") return false;
  const flag = env.OPS_ALERTS_ENABLED?.trim().toLowerCase();
  if (flag === "false") return false;
  return true;
}

async function isCooldownActive(
  env: Env,
  alertKey: string,
  cooldownMs: number,
): Promise<boolean> {
  const since = new Date(Date.now() - cooldownMs).toISOString();
  const { data, error } = await client(env)
    .from("letter_vault_ops_alert_cooldown")
    .select("alert_key")
    .eq("alert_key", alertKey)
    .gte("last_sent_at", since)
    .maybeSingle();

  if (error) {
    if (error.message.includes("does not exist")) return false;
    throw new Error(error.message);
  }
  return Boolean(data);
}

async function recordCooldownSent(env: Env, alertKey: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const { error } = await client(env)
    .from("letter_vault_ops_alert_cooldown")
    .upsert(
      { alert_key: alertKey, last_sent_at: nowIso },
      { onConflict: "alert_key" },
    );

  if (error && !error.message.includes("does not exist")) {
    throw new Error(error.message);
  }
}

export async function sendOpsAlertEmail(
  env: Env,
  input: {
    kind: OpsAlertKind;
    alertKey: string;
    subject: string;
    text: string;
    html: string;
    cooldownMs?: number;
  },
): Promise<{ sent: boolean; reason?: string }> {
  if (!isOpsAlertsEnabled(env)) {
    return { sent: false, reason: "ops_alerts_disabled" };
  }

  const cooldownMs = input.cooldownMs ?? OPS_ALERT_COOLDOWN_MS[input.kind];

  try {
    if (await isCooldownActive(env, input.alertKey, cooldownMs)) {
      return { sent: false, reason: "cooldown_active" };
    }
  } catch {
    // If cooldown table missing, proceed once rather than fail silently forever.
  }

  const result = await sendViaResend(env, {
    to: OPS_ALERT_DESTINATION_EMAIL,
    subject: input.subject,
    text: input.text,
    html: input.html,
  });

  if (!result.ok) {
    return { sent: false, reason: result.errorSummary ?? "send_failed" };
  }

  try {
    await recordCooldownSent(env, input.alertKey);
  } catch {
    // Alert was sent; cooldown record failure is non-fatal.
  }

  return { sent: true };
}

export async function alertSchedulerRunFailed(
  env: Env,
  errorSummary: string,
): Promise<void> {
  const content = buildSchedulerRunFailedAlert(env, errorSummary);
  await sendOpsAlertEmail(env, {
    kind: "scheduler_run_failed",
    alertKey: "scheduler_run_failed",
    ...content,
  });
}

export async function alertRetentionCleanupFailed(
  env: Env,
  errorSummary: string,
): Promise<void> {
  const content = buildRetentionCleanupFailedAlert(env, errorSummary);
  await sendOpsAlertEmail(env, {
    kind: "retention_cleanup_failed",
    alertKey: "retention_cleanup_failed",
    ...content,
  });
}

export async function alertLetterDeliveryTerminal(
  env: Env,
  input: {
    publicLetterId: string | null;
    letterId: string;
    status: "FAILED" | "BOUNCED" | "BLOCKED";
    errorHint?: string | null;
  },
): Promise<void> {
  if (!isTerminalDeliveryAlertStatus(input.status)) return;

  const letterKey = input.publicLetterId ?? input.letterId;
  const content = buildLetterDeliveryTerminalAlert(env, {
    publicLetterId: input.publicLetterId,
    status: input.status,
    errorHint: input.errorHint,
  });

  await sendOpsAlertEmail(env, {
    kind: "letter_delivery_terminal",
    alertKey: `letter_terminal:${letterKey}:${input.status}`,
    ...content,
  });
}

const DELIVERY_AT_UTC_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export async function alertUnconfirmedDelivery(
  env: Env,
  input: { publicLetterId: string; deliveryAtUtc: string | null },
): Promise<{ sent: boolean; reason?: string }> {
  const publicLetterId = input.publicLetterId.trim().toUpperCase();
  if (!PUBLIC_LETTER_ID_PATTERN.test(publicLetterId)) {
    return { sent: false, reason: "invalid_public_letter_id" };
  }

  const deliveryAtUtc =
    input.deliveryAtUtc && DELIVERY_AT_UTC_PATTERN.test(input.deliveryAtUtc)
      ? input.deliveryAtUtc
      : "unknown";
  const content = buildUnconfirmedDeliveryAlert(env, {
    publicLetterId,
    deliveryAtUtc,
  });

  return sendOpsAlertEmail(env, {
    kind: "delivery_unconfirmed",
    alertKey: `delivery_unconfirmed:${publicLetterId}`,
    ...content,
  });
}

export async function alertWebhookProcessingFailed(
  env: Env,
  input: { provider: string; providerEventId?: string | null; eventType?: string | null },
): Promise<void> {
  const dedupeId = input.providerEventId?.trim() || "unknown";
  const content = buildWebhookProcessingFailedAlert(env, input);
  await sendOpsAlertEmail(env, {
    kind: "webhook_processing_failed",
    alertKey: `webhook_failed:${input.provider}:${dedupeId}`,
    ...content,
  });
}

export async function alertWebhookNotConfigured(
  env: Env,
  provider: string,
): Promise<void> {
  const content = buildWebhookNotConfiguredAlert(env, provider);
  await sendOpsAlertEmail(env, {
    kind: "webhook_not_configured",
    alertKey: `webhook_not_configured:${provider}`,
    ...content,
  });
}
