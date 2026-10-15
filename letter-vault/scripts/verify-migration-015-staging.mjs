#!/usr/bin/env node
/**
 * Verify migration 015 (retention) on STAGING only.
 * Run after applying migrations/015_retention.sql in Supabase SQL Editor.
 */
const STAGING_API = "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
const PREVIEW_ORIGIN = "https://letter-vault-phase7-preview.becoming366-website.pages.dev";

const R = {};

function pass(k) {
  R[k] = "PASS";
}
function fail(k, msg) {
  R[k] = `FAIL: ${msg}`;
}

async function api(path, opts = {}) {
  const res = await fetch(`${STAGING_API}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      Origin: PREVIEW_ORIGIN,
      ...(opts.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const health = await api("/v1/health");
if (health.status === 200 && health.json.environment === "staging") {
  pass("staging_api_reachable");
} else {
  fail("staging_api_reachable", `status=${health.status}`);
}

if (health.json.schema_version === "phase9_retention") {
  pass("schema_version_phase9_retention");
} else {
  fail(
    "schema_version_phase9_retention",
    `got ${health.json.schema_version ?? "missing"}`,
  );
}

if (health.json.environment === "staging") {
  pass("not_production");
} else {
  fail("not_production", health.json.environment);
}

console.log("MIGRATION_015_STAGING_VERIFICATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      schema_version: health.json.schema_version ?? null,
      supabase_project: health.json.supabase_ref_fingerprint ?? null,
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => v.startsWith("FAIL"));
if (failed.length) process.exitCode = 1;
