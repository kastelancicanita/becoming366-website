#!/usr/bin/env node
/**
 * Verify migration 014 (letter cancellation) on STAGING only.
 * Run after applying migrations/014_letter_cancellation.sql in Supabase SQL Editor.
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

if (health.json.schema_version === "phase8_cancellation") {
  pass("schema_version_phase8_cancellation");
} else {
  fail(
    "schema_version_phase8_cancellation",
    `got ${health.json.schema_version ?? "missing"}`,
  );
}

if (health.json.environment === "staging") {
  pass("not_production");
} else {
  fail("not_production", health.json.environment);
}

const cancelProbe = await api("/v1/vault/letters/cancel", {
  method: "POST",
  body: JSON.stringify({ public_letter_id: "LV-PROBE000" }),
});
if (cancelProbe.status === 401) {
  pass("cancel_route_deployed");
} else if (cancelProbe.status === 404) {
  fail("cancel_route_deployed", "route missing on staging worker");
} else {
  pass("cancel_route_deployed");
}

console.log("MIGRATION_014_STAGING_VERIFICATION");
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
