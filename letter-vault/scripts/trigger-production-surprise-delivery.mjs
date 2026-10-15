#!/usr/bin/env node
/**
 * Production Surprise E2E: trigger one INTERNAL_TEST letter (cron stays OFF).
 *
 * Usage (cmd):
 *   set LETTER_VAULT_PRODUCTION_ADMIN_TOKEN=<token>
 *   node letter-vault/scripts/trigger-production-surprise-delivery.mjs LV-3C64E3CB
 *
 * Optional purchaser email guard:
 *   node ... LV-3C64E3CB --email friend@gmail.com
 */
import { readFileSync } from "node:fs";

const BASE =
  "https://letter-vault-api-production.kastelancic-anita.workers.dev";
const ADMIN_HEADER = "X-Letter-Vault-Staging-Admin";

function requireAdminToken() {
  const direct = process.env.LETTER_VAULT_PRODUCTION_ADMIN_TOKEN?.trim();
  if (direct) return direct;

  const tokenFile = process.env.LETTER_VAULT_PRODUCTION_ADMIN_TOKEN_FILE?.trim();
  if (tokenFile) {
    return readFileSync(tokenFile, "utf8").trim();
  }

  console.error(
    "Missing LETTER_VAULT_PRODUCTION_ADMIN_TOKEN or LETTER_VAULT_PRODUCTION_ADMIN_TOKEN_FILE.",
  );
  process.exit(1);
}

function parseArgs(argv) {
  let publicLetterId = "";
  let purchaserEmail = "";
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--email" && argv[i + 1]) {
      purchaserEmail = argv[++i];
    } else if (!publicLetterId && !argv[i].startsWith("--")) {
      publicLetterId = argv[i];
    }
  }
  if (!publicLetterId) {
    console.error(
      "Usage: node trigger-production-surprise-delivery.mjs <LV-PUBLIC-ID> [--email purchaser@example.com]",
    );
    process.exit(1);
  }
  return { publicLetterId, purchaserEmail };
}

async function api(token, path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      [ADMIN_HEADER]: token,
      "Content-Type": "application/json",
      ...(opts.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function main() {
  const token = requireAdminToken();
  const { publicLetterId, purchaserEmail } = parseArgs(process.argv);

  console.log("=== Production Surprise trigger (single letter, cron OFF) ===");
  console.log("Letter:", publicLetterId.toUpperCase());
  console.log("");

  const beforeQs = new URLSearchParams({ public_letter_id: publicLetterId });
  if (purchaserEmail) beforeQs.set("purchaser_email", purchaserEmail);

  const before = await api(
    token,
    `/v1/production/ops/internal-test-letter-status?${beforeQs}`,
  );
  console.log("BEFORE", JSON.stringify(before, null, 2));
  if (before.status !== 200) process.exit(1);

  const triggerBody = {
    public_letter_id: publicLetterId,
    minutes_ago: 10,
  };
  if (purchaserEmail) triggerBody.purchaser_email = purchaserEmail;

  const trigger = await api(
    token,
    "/v1/production/ops/trigger-internal-test-surprise-delivery",
    { method: "POST", body: JSON.stringify(triggerBody) },
  );
  console.log("TRIGGER", JSON.stringify(trigger, null, 2));
  if (trigger.status !== 200) process.exit(1);

  await new Promise((r) => setTimeout(r, 5000));

  const after = await api(
    token,
    `/v1/production/ops/internal-test-letter-status?${beforeQs}`,
  );
  console.log("AFTER", JSON.stringify(after, null, 2));

  const duplicate = await api(
    token,
    "/v1/production/ops/trigger-internal-test-surprise-delivery",
    { method: "POST", body: JSON.stringify(triggerBody) },
  );
  console.log("DUPLICATE_TRIGGER", JSON.stringify(duplicate, null, 2));

  const letter = after.json.letter ?? {};
  const outbound = after.json.outbound_emails ?? [];
  const mailersendOutbound = outbound.find(
    (o) => o.email_type === "future_delivery" && o.provider === "mailersend",
  );
  const noDuplicate =
    duplicate.json.process?.outcome === "already_sent" ||
    duplicate.json.process?.claimed === false;

  console.log("");
  console.log(
    JSON.stringify(
      {
        public_letter_id: publicLetterId.toUpperCase(),
        letter_status: letter.status ?? null,
        mailersend_outbound: Boolean(mailersendOutbound),
        provider: mailersendOutbound?.provider ?? null,
        recipient_email: mailersendOutbound?.recipient_email ?? letter.recipient_email ?? null,
        provider_message_id:
          mailersendOutbound?.provider_message_id ?? letter.provider_message_id ?? null,
        ciphertext_preserved: after.json.ciphertext_preserved ?? null,
        duplicate_blocked: noDuplicate,
      },
      null,
      2,
    ),
  );

  process.exit(
    mailersendOutbound && (letter.status === "SENT" || letter.status === "DELIVERED") && noDuplicate
      ? 0
      : 1,
  );
}

main().catch((err) => {
  console.error("Failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
