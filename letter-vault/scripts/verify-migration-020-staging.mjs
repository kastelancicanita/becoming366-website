#!/usr/bin/env node
/**
 * Verify migration 020 (access recovery) on STAGING only.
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

if (health.json.schema_version === "phase12_access_recovery") {
  pass("schema_version_phase12_access_recovery");
} else {
  fail(
    "schema_version_phase12_access_recovery",
    `got ${health.json.schema_version ?? "missing"}`,
  );
}

const recoveryReq = await api("/v1/vault/access-recovery/request", {
  method: "POST",
  body: JSON.stringify({ purchaser_email: "probe@example.com" }),
});
if (
  recoveryReq.status === 200 &&
  recoveryReq.json.message?.includes("If we found a Letter Vault purchase")
) {
  pass("access_recovery_request_route");
} else {
  fail("access_recovery_request_route", `status=${recoveryReq.status}`);
}

console.log("MIGRATION_020_STAGING_VERIFICATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      schema_version: health.json.schema_version ?? null,
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => v.startsWith("FAIL"));
if (failed.length) process.exitCode = 1;
