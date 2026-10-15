#!/usr/bin/env node
/**
 * Verify migration 016 (ops alert cooldown) on PRODUCTION only.
 * Run after applying migrations/016_ops_alert_cooldown.sql in production Supabase SQL Editor.
 */
const PRODUCTION_API =
  "https://letter-vault-api-production.kastelancic-anita.workers.dev";

const R = {};

function pass(k) {
  R[k] = "PASS";
}
function fail(k, msg) {
  R[k] = `FAIL: ${msg}`;
}

const health = await fetch(`${PRODUCTION_API}/v1/health`).then((r) =>
  r.json().catch(() => ({})),
);

if (health.environment === "production") {
  pass("production_api_reachable");
} else {
  fail("production_api_reachable", `environment=${health.environment ?? "missing"}`);
}

if (health.schema_version === "phase9_ops_alerts") {
  pass("schema_version_phase9_ops_alerts");
} else {
  fail(
    "schema_version_phase9_ops_alerts",
    `got ${health.schema_version ?? "missing"}`,
  );
}

console.log("MIGRATION_016_PRODUCTION_VERIFICATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      schema_version: health.schema_version ?? null,
      supabase_ref_fingerprint: health.supabase_ref_fingerprint ?? null,
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => v.startsWith("FAIL"));
if (failed.length) process.exitCode = 1;
