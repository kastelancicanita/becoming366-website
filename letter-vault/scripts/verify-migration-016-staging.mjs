#!/usr/bin/env node
/**
 * Verify migration 016 (ops alert cooldown) on STAGING only.
 * Run after applying migrations/016_ops_alert_cooldown.sql in Supabase SQL Editor.
 */
const STAGING_API = "https://letter-vault-api-staging.kastelancic-anita.workers.dev";

const R = {};

function pass(k) {
  R[k] = "PASS";
}
function fail(k, msg) {
  R[k] = `FAIL: ${msg}`;
}

const health = await fetch(`${STAGING_API}/v1/health`).then((r) =>
  r.json().catch(() => ({})),
);

if (health.environment === "staging") {
  pass("staging_api_reachable");
} else {
  fail("staging_api_reachable", `environment=${health.environment ?? "missing"}`);
}

if (health.schema_version === "phase9_ops_alerts") {
  pass("schema_version_phase9_ops_alerts");
} else {
  fail(
    "schema_version_phase9_ops_alerts",
    `got ${health.schema_version ?? "missing"}`,
  );
}

console.log("MIGRATION_016_STAGING_VERIFICATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      schema_version: health.schema_version ?? null,
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => v.startsWith("FAIL"));
if (failed.length) process.exitCode = 1;
