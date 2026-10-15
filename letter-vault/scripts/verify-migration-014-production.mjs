#!/usr/bin/env node
/**
 * Verify migration 014 (letter cancellation) on PRODUCTION.
 * Run after applying migrations/013 and 014 in production Supabase SQL Editor.
 */
const PRODUCTION_API =
  "https://letter-vault-api-production.kastelancic-anita.workers.dev";
const PRODUCTION_ORIGIN = "https://becoming366.com";

const R = {};

function pass(k) {
  R[k] = "PASS";
}
function fail(k, msg) {
  R[k] = `FAIL: ${msg}`;
}

async function api(path, opts = {}) {
  const res = await fetch(`${PRODUCTION_API}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      Origin: PRODUCTION_ORIGIN,
      ...(opts.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const health = await api("/v1/health");
if (health.status === 200 && health.json.environment === "production") {
  pass("production_api_reachable");
} else {
  fail("production_api_reachable", `status=${health.status}`);
}

if (health.json.schema_version === "phase8_cancellation") {
  pass("schema_version_phase8_cancellation");
} else {
  fail(
    "schema_version_phase8_cancellation",
    `got ${health.json.schema_version ?? "missing"}`,
  );
}

if (health.json.surprise_delivery_schema?.ready === true) {
  pass("surprise_delivery_schema_ready");
} else {
  fail("surprise_delivery_schema_ready", "not ready");
}

const cancelProbe = await api("/v1/vault/letters/cancel", {
  method: "POST",
  body: JSON.stringify({ public_letter_id: "LV-PROBE000" }),
});
if (cancelProbe.status === 401) {
  pass("cancel_route_deployed");
} else if (cancelProbe.status === 404) {
  fail("cancel_route_deployed", "route missing on production worker");
} else {
  pass("cancel_route_deployed");
}

console.log("MIGRATION_014_PRODUCTION_VERIFICATION");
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
