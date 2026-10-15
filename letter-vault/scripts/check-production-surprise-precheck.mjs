#!/usr/bin/env node
/**
 * Production Surprise E2E precheck (read-only). Requires production admin token.
 *
 * Usage (cmd):
 *   set LETTER_VAULT_PRODUCTION_ADMIN_TOKEN=<token>
 *   node letter-vault/scripts/check-production-surprise-precheck.mjs
 */
const PRECHECK_URL =
  "https://letter-vault-api-production.kastelancic-anita.workers.dev/v1/production/ops/surprise-e2e-precheck";
const ADMIN_HEADER = "X-Letter-Vault-Staging-Admin";

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing ${name}.`);
    process.exit(1);
  }
  return value;
}

async function main() {
  const token = requireEnv("LETTER_VAULT_PRODUCTION_ADMIN_TOKEN");
  const response = await fetch(PRECHECK_URL, {
    method: "GET",
    headers: { [ADMIN_HEADER]: token },
  });
  const json = await response.json().catch(() => ({}));
  console.log(JSON.stringify(json, null, 2));
  process.exit(response.ok && json.status === "ok" ? 0 : 1);
}

main().catch((err) => {
  console.error("Failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
