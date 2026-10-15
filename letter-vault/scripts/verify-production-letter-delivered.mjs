#!/usr/bin/env node
/**
 * Read-only: verify LV-3C64E3CB DELIVERED evidence via production ops API.
 *
 * Usage:
 *   set LETTER_VAULT_PRODUCTION_ADMIN_TOKEN=<token>
 *   node letter-vault/scripts/verify-production-letter-delivered.mjs
 */
import { readFileSync } from "node:fs";

const BASE =
  "https://letter-vault-api-production.kastelancic-anita.workers.dev";
const ADMIN_HEADER = "X-Letter-Vault-Staging-Admin";
const PUBLIC_ID = "LV-3C64E3CB";
const EXPECTED_PROVIDER_MESSAGE_ID = "6aa2756ed753e6258633aea6";

function requireAdminToken() {
  const direct = process.env.LETTER_VAULT_PRODUCTION_ADMIN_TOKEN?.trim();
  if (direct) return direct;
  const tokenFile = process.env.LETTER_VAULT_PRODUCTION_ADMIN_TOKEN_FILE?.trim();
  if (tokenFile) return readFileSync(tokenFile, "utf8").trim();
  console.error("Missing LETTER_VAULT_PRODUCTION_ADMIN_TOKEN.");
  process.exit(1);
}

async function main() {
  const token = requireAdminToken();
  const qs = new URLSearchParams({
    public_letter_id: PUBLIC_ID,
    purchaser_email: "larosaapartman@gmail.com",
  });

  const [statusRes, precheckRes] = await Promise.all([
    fetch(`${BASE}/v1/production/ops/internal-test-letter-status?${qs}`, {
      headers: { [ADMIN_HEADER]: token },
    }),
    fetch(`${BASE}/v1/production/ops/surprise-e2e-precheck`, {
      headers: { [ADMIN_HEADER]: token },
    }),
  ]);

  const statusJson = await statusRes.json().catch(() => ({}));
  const precheckJson = await precheckRes.json().catch(() => ({}));

  const letter = statusJson.letter ?? {};
  const outbound = (statusJson.outbound_emails ?? []).find(
    (o) => o.email_type === "future_delivery" && o.provider === "mailersend",
  );

  const checks = {
    api_ok: statusRes.status === 200 && statusJson.status === "ok",
    letter_status_delivered: letter.status === "DELIVERED",
    outbound_status_delivered: outbound?.status === "delivered",
    provider_mailersend: outbound?.provider === "mailersend",
    provider_message_id_matches:
      outbound?.provider_message_id === EXPECTED_PROVIDER_MESSAGE_ID &&
      letter.provider_message_id === EXPECTED_PROVIDER_MESSAGE_ID,
    ciphertext_preserved: statusJson.ciphertext_preserved === true,
    letters_due_now: precheckJson.letters_due_now ?? null,
    surprise_sealed_letters: precheckJson.surprise_sealed_letters ?? null,
    production_cron: precheckJson.production_cron ?? null,
    surprise_delivery_enabled: precheckJson.surprise_delivery_enabled ?? null,
  };

  console.log(JSON.stringify({ checks, letter, outbound, precheck: precheckJson }, null, 2));

  const pass =
    checks.api_ok &&
    checks.letter_status_delivered &&
    checks.outbound_status_delivered &&
    checks.provider_mailersend &&
    checks.provider_message_id_matches &&
    checks.ciphertext_preserved;

  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
