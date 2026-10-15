#!/usr/bin/env node
/**
 * Staging ops alert pipeline validation.
 * Requires LETTER_VAULT_STAGING_ADMIN_TOKEN in environment.
 *
 * CMD:
 *   set LETTER_VAULT_STAGING_ADMIN_TOKEN=your-token
 *   node scripts/staging-ops-alert-validation.mjs
 */
const STAGING_API = "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
const TOKEN = process.env.LETTER_VAULT_STAGING_ADMIN_TOKEN;

const R = {};

function pass(k) {
  R[k] = "PASS";
}
function fail(k, msg) {
  R[k] = `FAIL: ${msg}`;
}

if (!TOKEN) {
  console.error("Set LETTER_VAULT_STAGING_ADMIN_TOKEN first.");
  process.exit(1);
}

const health = await fetch(`${STAGING_API}/v1/health`).then((r) => r.json());
if (health.environment === "staging") {
  pass("staging_health");
} else {
  fail("staging_health", health.environment ?? "missing");
}

const alertRes = await fetch(`${STAGING_API}/v1/staging/ops/test-alert`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Letter-Vault-Staging-Admin": TOKEN,
  },
});
const alertJson = await alertRes.json().catch(() => ({}));

if (alertRes.status === 200 && alertJson.phase === "ops_alerts") {
  pass("test_alert_endpoint");
} else {
  fail("test_alert_endpoint", `status=${alertRes.status}`);
}

if (alertJson.alert_sent === true) {
  pass("alert_email_sent");
} else if (alertJson.reason === "cooldown_active") {
  pass("alert_email_sent");
  R.alert_cooldown_note = "cooldown_active (prior send within window — OK)";
} else {
  fail(
    "alert_email_sent",
    `sent=${alertJson.alert_sent} reason=${alertJson.reason ?? "none"}`,
  );
}

if (alertJson.destination === "hello@becoming366.com") {
  pass("destination_email");
} else {
  fail("destination_email", alertJson.destination ?? "missing");
}

console.log("STAGING_OPS_ALERT_VALIDATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      alert_response: alertJson,
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => typeof v === "string" && v.startsWith("FAIL"));
if (failed.length) process.exitCode = 1;
