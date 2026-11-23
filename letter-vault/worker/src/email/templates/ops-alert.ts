import type { Env } from "../../env";
import { getVaultEnvironment } from "../../env";
import { UNCONFIRMED_DELIVERY_CATEGORY } from "../../lib/delivery-attempt-conflict";

export interface OpsAlertEmailContent {
  subject: string;
  text: string;
  html: string;
}

function envPrefix(env: Env): string {
  return getVaultEnvironment(env) === "production" ? "" : "[STAGING] ";
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapEmail(env: Env, title: string, sections: Array<[string, string]>): OpsAlertEmailContent {
  const prefix = envPrefix(env);
  const subject = `${prefix}${title}`;

  const textLines = [
    title,
    "",
    ...sections.flatMap(([heading, body]) => [heading, body, ""]),
    "—",
    "This is an automated operational alert from Letter Vault.",
    "It does not contain letter content, access codes, or encryption keys.",
  ];

  const htmlSections = sections
    .map(
      ([heading, body]) =>
        `<h3 style="margin:16px 0 8px;font-size:14px;">${escHtml(heading)}</h3><p style="margin:0 0 12px;white-space:pre-wrap;">${escHtml(body)}</p>`,
    )
    .join("");

  const html = `<!DOCTYPE html><html><body style="font-family:sans-serif;color:#2a2826;max-width:560px;">
<p><strong>${escHtml(title)}</strong></p>
${htmlSections}
<hr>
<p style="color:#666;font-size:12px;">Automated operational alert — no letter content or secrets included.</p>
</body></html>`;

  return { subject, text: textLines.join("\n"), html };
}

export function buildSchedulerRunFailedAlert(
  env: Env,
  errorSummary: string,
): OpsAlertEmailContent {
  return wrapEmail(env, "Letter Vault — delivery scheduler failed", [
    [
      "1. What failed",
      "The automatic delivery scheduler could not complete its run. Future scheduled letters may not be sent until this is fixed.",
    ],
    ["2. Affected Letter ID", "Not applicable (system-level failure)."],
    [
      "3. Customer / recipient action needed?",
      "No — this is an infrastructure issue on our side.",
    ],
    [
      "4. What you need to do next",
      `Check the latest row in letter_vault_scheduler_runs (error: ${errorSummary}). Verify Cloudflare Worker secrets (master key, Supabase) and redeploy if needed. If the error persists, contact technical support.`,
    ],
  ]);
}

export function buildRetentionCleanupFailedAlert(
  env: Env,
  errorSummary: string,
): OpsAlertEmailContent {
  return wrapEmail(env, "Letter Vault — retention cleanup failed", [
    [
      "1. What failed",
      "The daily retention cleanup job failed. Letter content purge and auth/session cleanup may not have run.",
    ],
    ["2. Affected Letter ID", "Not applicable (batch job failure)."],
    [
      "3. Customer / recipient action needed?",
      "No.",
    ],
    [
      "4. What you need to do next",
      `Check letter_vault_retention_runs for error: ${errorSummary}. Fix the underlying issue and the job will retry on the next daily run (04:00 UTC), or trigger manual cleanup on staging to test.`,
    ],
  ]);
}

export function buildLetterDeliveryTerminalAlert(
  env: Env,
  input: {
    publicLetterId: string | null;
    status: "FAILED" | "BOUNCED" | "BLOCKED";
    errorHint?: string | null;
  },
): OpsAlertEmailContent {
  const letterRef = input.publicLetterId ?? "(unknown — check Supabase by letter UUID)";
  const statusLabel =
    input.status === "BOUNCED"
      ? "bounced (invalid or rejected email address)"
      : input.status === "BLOCKED"
        ? "blocked (spam complaint or provider block)"
        : "failed after all delivery attempts";

  const customerAction =
    input.status === "BOUNCED"
      ? "Yes — the purchaser may need to correct the recipient delivery email address."
      : input.status === "BLOCKED"
        ? "Possibly — review whether delivery should continue to this address."
        : "Possibly — the purchaser may need to update the delivery email or you may need to close the case as undeliverable.";

  const nextSteps =
    input.status === "BOUNCED"
      ? `Look up letter ${letterRef}. Contact the purchaser if needed so they can update the delivery email via the management link. The letter will not be sent automatically until the address is fixed.`
      : input.status === "BLOCKED"
        ? `Look up letter ${letterRef}. Do not retry to the same address without review. Contact the purchaser if appropriate. Use admin close-undeliverable if the case should be closed.`
        : `Look up letter ${letterRef}. Review delivery attempts in letter_vault_delivery_attempts. Either help the purchaser fix the delivery email, or POST /v1/production/ops/letters/close-undeliverable with support reference if undeliverable.`;

  const errorLine = input.errorHint?.trim()
    ? `\nProvider hint: ${input.errorHint.trim()}`
    : "";

  return wrapEmail(env, `Letter Vault — delivery ${input.status} (${letterRef})`, [
    [
      "1. What failed",
      `A scheduled letter could not be delivered. Status: ${statusLabel}.${errorLine}`,
    ],
    ["2. Affected Letter ID", letterRef],
    ["3. Customer / recipient action needed?", customerAction],
    ["4. What you need to do next", nextSteps],
  ]);
}

export function buildUnconfirmedDeliveryAlert(
  env: Env,
  input: { publicLetterId: string; deliveryAtUtc: string },
): OpsAlertEmailContent {
  return wrapEmail(
    env,
    `Letter Vault — delivery confirmation missing (${input.publicLetterId})`,
    [
      ["1. Letter ID", input.publicLetterId],
      ["2. Scheduled delivery (UTC)", input.deliveryAtUtc],
      ["3. Problem category", UNCONFIRMED_DELIVERY_CATEGORY],
      [
        "4. What you need to do next",
        "Do not automatically resend this letter. Leave it parked until a person confirms whether the provider already accepted the send.",
      ],
    ],
  );
}

export function buildWebhookProcessingFailedAlert(
  env: Env,
  input: { provider: string; eventType?: string | null },
): OpsAlertEmailContent {
  return wrapEmail(env, `Letter Vault — ${input.provider} webhook processing failed`, [
    [
      "1. What failed",
      `An inbound ${input.provider} delivery webhook could not be processed. Delivery status updates for some letters may be delayed.`,
    ],
    ["2. Affected Letter ID", "Unknown until webhook is processed — check letter_vault_email_webhook_events."],
    [
      "3. Customer / recipient action needed?",
      "No — unless delivery status remains stuck for a specific letter.",
    ],
    [
      "4. What you need to do next",
      `Verify ${input.provider} webhook URL and signing secret in Cloudflare secrets. Check Supabase connectivity. Event type: ${input.eventType ?? "unknown"}. The provider may retry; if alerts repeat, investigate logs.`,
    ],
  ]);
}

export function buildWebhookNotConfiguredAlert(
  env: Env,
  provider: string,
): OpsAlertEmailContent {
  return wrapEmail(env, `Letter Vault — ${provider} webhook not configured`, [
    [
      "1. What failed",
      `${provider} sent a webhook but the Worker has no signing secret configured. Delivery confirmations and bounce detection will not work.`,
    ],
    ["2. Affected Letter ID", "Potentially all letters using this provider."],
    [
      "3. Customer / recipient action needed?",
      "No.",
    ],
    [
      "4. What you need to do next",
      `Set ${provider === "Resend" ? "RESEND_WEBHOOK_SECRET" : "MAILERSEND_WEBHOOK_SECRET"} in Cloudflare Worker secrets for this environment.`,
    ],
  ]);
}
