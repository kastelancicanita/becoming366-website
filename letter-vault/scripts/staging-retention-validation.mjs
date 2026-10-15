#!/usr/bin/env node
/**
 * Staging retention E2E validation (phase9).
 * Requires LETTER_VAULT_STAGING_ADMIN_TOKEN in environment.
 *
 *   set LETTER_VAULT_STAGING_ADMIN_TOKEN=your-token
 *   node scripts/staging-retention-validation.mjs
 */
const BASE = "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
const TOKEN = process.env.LETTER_VAULT_STAGING_ADMIN_TOKEN;
const PURCHASER = `retention-e2e-${Date.now()}@example.com`;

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

const headers = {
  "Content-Type": "application/json",
  "X-Letter-Vault-Staging-Admin": TOKEN,
};

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { ...headers, ...(opts.headers || {}) },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const health = await api("/v1/health", { method: "GET", headers: {} });
if (health.json.schema_version === "phase9_retention") {
  pass("schema_phase9_retention");
} else {
  fail("schema_phase9_retention", health.json.schema_version ?? "missing");
}

if (health.json.environment === "staging") {
  pass("staging_environment");
} else {
  fail("staging_environment", health.json.environment ?? "missing");
}

const seal = await api("/v1/staging/letters/seal-scheduled", {
  method: "POST",
  body: JSON.stringify({
    label: "retention-e2e",
    purchaser_email: PURCHASER,
    recipient_email: "recipient-retention@example.com",
    dummy_text: "DUMMY: retention purge validation letter",
    delivery_in_minutes: 60,
  }),
});

let letterId = seal.json.letter_id;
if (seal.status === 200 && letterId) {
  pass("seal_test_letter");
} else {
  fail("seal_test_letter", JSON.stringify(seal.json));
}

let publicLetterId = null;
if (letterId) {
  const status = await api(`/v1/staging/letters/status/${letterId}`, { method: "GET" });
  publicLetterId = status.json.letter?.public_letter_id ?? null;
  if (publicLetterId) pass("public_letter_id_resolved");
  else fail("public_letter_id_resolved", "missing");
}

if (publicLetterId) {
  const markSent = await api("/v1/staging/retention/mark-sent-for-test", {
    method: "POST",
    body: JSON.stringify({
      public_letter_id: publicLetterId,
      purchaser_email: PURCHASER,
      minutes_ago: 45,
    }),
  });
  if (markSent.status === 200) pass("mark_sent_backdated");
  else fail("mark_sent_backdated", JSON.stringify(markSent.json));

  const backdate = await api("/v1/staging/retention/backdate-purge-due", {
    method: "POST",
    body: JSON.stringify({
      public_letter_id: publicLetterId,
      purchaser_email: PURCHASER,
      minutes_ago: 5,
    }),
  });
  if (backdate.status === 200) pass("backdate_purge_due");
  else fail("backdate_purge_due", JSON.stringify(backdate.json));

  const cleanup = await api("/v1/staging/retention/run-cleanup", { method: "POST" });
  if (cleanup.status === 200 && cleanup.json.status !== "skipped") {
    pass("run_cleanup_enabled");
  } else {
    fail("run_cleanup_enabled", JSON.stringify(cleanup.json));
  }

  const snap = await api(
    `/v1/staging/retention/letter-snapshot?public_letter_id=${encodeURIComponent(publicLetterId)}&purchaser_email=${encodeURIComponent(PURCHASER)}`,
    { method: "GET" },
  );
  const snapshot = snap.json.snapshot;
  if (
    snap.status === 200 &&
    snapshot?.content_purged_at &&
    snapshot?.content_hash === "purged" &&
    snapshot?.recipient_email == null &&
    snapshot?.has_ciphertext === false
  ) {
    pass("automated_purge_applied");
  } else {
    fail("automated_purge_applied", JSON.stringify(snap.json));
  }
}

const seal2 = await api("/v1/staging/letters/seal-scheduled", {
  method: "POST",
  body: JSON.stringify({
    label: "retention-expedited",
    purchaser_email: PURCHASER,
    recipient_email: "expedited-retention@example.com",
    dummy_text: "DUMMY: expedited erasure validation",
    delivery_in_minutes: 120,
  }),
});

if (seal2.status === 200 && seal2.json.letter_id) {
  pass("seal_expedited_test_letter");
  const st2 = await api(`/v1/staging/letters/status/${seal2.json.letter_id}`, {
    method: "GET",
  });
  const pub2 = st2.json.letter?.public_letter_id;
  if (pub2) {
    const expedited = await api("/v1/staging/retention/expedited-purge", {
      method: "POST",
      body: JSON.stringify({
        public_letter_id: pub2,
        purchaser_email: PURCHASER,
        confirm_irreversible: true,
        support_reference: "E2E-EXPEDITED",
      }),
    });
    if (expedited.status === 200 && expedited.json.cancelled_first === true) {
      pass("expedited_purge_pending_letter");
    } else {
      fail("expedited_purge_pending_letter", JSON.stringify(expedited.json));
    }
  }
} else {
  fail("seal_expedited_test_letter", JSON.stringify(seal2.json));
}

const scheduler = await api("/v1/staging/scheduler/status", { method: "GET" });
if (scheduler.status === 200) pass("scheduler_status_ok");
else fail("scheduler_status_ok", String(scheduler.status));

console.log("STAGING_RETENTION_VALIDATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      purchaser_email: PURCHASER,
      test_public_letter_id: publicLetterId,
      cleanup_result: R.run_cleanup_enabled === "PASS" ? "enabled" : "check",
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => v.startsWith("FAIL"));
process.exitCode = failed.length ? 1 : 0;
