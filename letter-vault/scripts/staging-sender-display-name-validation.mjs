#!/usr/bin/env node
/**
 * Staging smoke/integration checks — sender display name + privacy flows.
 * Requires migrations 017, 018, 019 applied and staging worker + preview UI deployed.
 */
const STAGING_API =
  "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
const PREVIEW_ORIGIN =
  "https://letter-vault-phase7-preview.becoming366-website.pages.dev";

const ADMIN =
  process.env.LV_ADMIN_TOKEN ||
  process.env.LETTER_VAULT_STAGING_ADMIN_TOKEN ||
  "";

const R = {};
const pass = (k) => {
  R[k] = "PASS";
};
const fail = (k, m) => {
  R[k] = `FAIL: ${m}`;
};

async function api(path, opts = {}) {
  const res = await fetch(STAGING_API + path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      Origin: PREVIEW_ORIGIN,
      ...(opts.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, text: JSON.stringify(json) };
}

async function issueEntitlement(body) {
  if (!ADMIN) {
    return { status: 503, json: { message: "LV_ADMIN_TOKEN not set" }, text: "" };
  }
  const res = await fetch(`${STAGING_API}/v1/staging/entitlements/issue`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Letter-Vault-Staging-Admin": ADMIN,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json(), text: "" };
}

async function enter(accessCode, email) {
  return api("/v1/vault/enter", {
    method: "POST",
    body: JSON.stringify({
      access_code: accessCode,
      purchaser_email: email,
    }),
  });
}

async function acceptPurchaserPolicy(session) {
  return api("/v1/vault/privacy/accept-purchaser-policy", {
    method: "POST",
    headers: { "X-Letter-Vault-Session": session },
    body: JSON.stringify({}),
  });
}

async function acceptMinorGuardian(session, scopeKey) {
  return api("/v1/vault/privacy/accept-minor-guardian", {
    method: "POST",
    headers: { "X-Letter-Vault-Session": session },
    body: JSON.stringify({
      scope_key: scopeKey,
      guardian_declaration_accepted: true,
    }),
  });
}

const ts = Date.now();
const emailBase = `vault-sdn-${ts}@example.com`;

// --- Schema / health ---
const health = await fetch(`${STAGING_API}/v1/health`).then((r) => r.json());
if (health.environment === "staging") pass("staging_api_reachable");
else fail("staging_api_reachable", health.environment ?? "missing");

const schema = health.schema_version ?? "missing";
if (
  schema === "phase10_privacy_safety_v2" ||
  schema === "phase10_privacy_safety"
) {
  pass("schema_privacy_migrations_017_018");
} else if (schema === "phase9_ops_alerts") {
  fail("schema_privacy_migrations_017_018", "still phase9_ops_alerts — apply 017+018");
} else {
  fail("schema_privacy_migrations_017_018", schema);
}

// Probe sender_display_name column (migration 019)
const probe019 = await issueEntitlement({
  purchaser_email: `probe019-${ts}@example.com`,
  external_order_ref: `PROBE019-${ts}`,
  product_type: "SINGLE",
  letters_allowed: 1,
  display_title: "Probe 019",
});
if (probe019.status !== 200 || !probe019.json.access_code) {
  fail("migration_019_probe_issue", probe019.text || String(probe019.status));
} else {
  const probeEnter = await enter(probe019.json.access_code, `probe019-${ts}@example.com`);
  const probeSession = probeEnter.json.vault_session_token;
  await acceptPurchaserPolicy(probeSession);
  await api("/v1/vault/single/prepare", {
    method: "POST",
    headers: { "X-Letter-Vault-Session": probeSession },
    body: "{}",
  });
  const st = await api("/v1/vault/state", {
    headers: { "X-Letter-Vault-Session": probeSession },
  });
  const slotId = st.json.slots?.[0]?.slot_id;
  if (!slotId) {
    fail("migration_019_probe_slot", "no slot");
  } else {
    const patchName = await api(`/v1/vault/slots/${slotId}`, {
      method: "PATCH",
      headers: { "X-Letter-Vault-Session": probeSession },
      body: JSON.stringify({ sender_display_name: "Probe Name" }),
    });
    if (patchName.status === 200) pass("migration_019_sender_column_patch");
    else fail("migration_019_sender_column_patch", patchName.text);
  }
}

if (!ADMIN) {
  fail("admin_token", "Set LV_ADMIN_TOKEN for flow tests");
  console.log("STAGING_SENDER_DISPLAY_NAME_VALIDATION");
  console.log(JSON.stringify({ verified_at: new Date().toISOString(), schema_version: schema, results: R }, null, 2));
  process.exitCode = 1;
  process.exit();
}

// --- MYSELF: no sender required ---
const myselfIssue = await issueEntitlement({
  purchaser_email: `myself-${ts}@example.com`,
  external_order_ref: `MYSELF-${ts}`,
  product_type: "SINGLE",
  letters_allowed: 1,
  display_title: "Myself single",
});
const myselfEnter = await enter(myselfIssue.json.access_code, `myself-${ts}@example.com`);
const myselfSession = myselfEnter.json.vault_session_token;
await acceptPurchaserPolicy(myselfSession);
await api("/v1/vault/single/prepare", {
  method: "POST",
  headers: { "X-Letter-Vault-Session": myselfSession },
  body: "{}",
});
const myselfState = await api("/v1/vault/state", {
  headers: { "X-Letter-Vault-Session": myselfSession },
});
const myselfSlot = myselfState.json.slots?.[0]?.slot_id;
const myselfDelivery = new Date(Date.now() + 86400000 * 400).toISOString();
const myselfSeal = await api(`/v1/vault/slots/${myselfSlot}/seal`, {
  method: "POST",
  headers: { "X-Letter-Vault-Session": myselfSession },
  body: JSON.stringify({
    letter_text: "DUMMY: myself letter without sender name",
    delivery_at: myselfDelivery,
    recipient_context: { relationship: "Myself" },
  }),
});
if (myselfSeal.status === 200) pass("myself_seal_without_sender_name");
else fail("myself_seal_without_sender_name", myselfSeal.text);

// --- SINGLE non-Myself: sender required ---
const singleIssue = await issueEntitlement({
  purchaser_email: `single-${ts}@example.com`,
  external_order_ref: `SINGLE-${ts}`,
  product_type: "SINGLE",
  letters_allowed: 1,
  display_title: "Single other",
});
const singleEnter = await enter(singleIssue.json.access_code, `single-${ts}@example.com`);
const singleSession = singleEnter.json.vault_session_token;
await acceptPurchaserPolicy(singleSession);
await api("/v1/vault/single/prepare", {
  method: "POST",
  headers: { "X-Letter-Vault-Session": singleSession },
  body: "{}",
});
const singleState = await api("/v1/vault/state", {
  headers: { "X-Letter-Vault-Session": singleSession },
});
const singleSlot = singleState.json.slots?.[0]?.slot_id;
const sealNoName = await api(`/v1/vault/slots/${singleSlot}/seal`, {
  method: "POST",
  headers: { "X-Letter-Vault-Session": singleSession },
  body: JSON.stringify({
    letter_text: "DUMMY: should fail without sender",
    delivery_at: new Date(Date.now() + 86400000 * 400).toISOString(),
    recipient_context: { relationship: "My daughter", recipient_is_minor: false },
  }),
});
if (sealNoName.status === 400) pass("single_non_myself_rejects_missing_sender");
else fail("single_non_myself_rejects_missing_sender", sealNoName.text);

await api(`/v1/vault/slots/${singleSlot}`, {
  method: "PATCH",
  headers: { "X-Letter-Vault-Session": singleSession },
  body: JSON.stringify({ sender_display_name: "María-José" }),
});
await acceptMinorGuardian(singleSession, `slot:${singleSlot}`);
const singleSeal = await api(`/v1/vault/slots/${singleSlot}/seal`, {
  method: "POST",
  headers: { "X-Letter-Vault-Session": singleSession },
  body: JSON.stringify({
    letter_text: "DUMMY: single with sender display name",
    delivery_at: new Date(Date.now() + 86400000 * 400).toISOString(),
    recipient_context: { relationship: "My daughter", recipient_is_minor: false },
  }),
});
if (singleSeal.status === 200 && singleSeal.json.public_letter_id) {
  pass("single_non_myself_seal_with_sender");
  if (!singleSeal.text.includes(`single-${ts}@example.com`)) {
    pass("single_seal_no_purchaser_email_in_response");
  } else {
    fail("single_seal_no_purchaser_email_in_response", "purchaser email leaked");
  }
} else {
  fail("single_non_myself_seal_with_sender", singleSeal.text);
}

// --- Predefined collection: sender once ---
const fixedIssue = await issueEntitlement({
  purchaser_email: `fixed-${ts}@example.com`,
  external_order_ref: `FIXED-${ts}`,
  product_type: "COLLECTION",
  collection_mechanism: "FIXED_MILESTONES",
  letters_allowed: 2,
  display_title: "2 milestones",
  template_config: { milestones: [16, 18, 21, 25, 30, 40, 50] },
});
const fixedEnter = await enter(fixedIssue.json.access_code, `fixed-${ts}@example.com`);
const fixedSession = fixedEnter.json.vault_session_token;
await acceptPurchaserPolicy(fixedSession);
const initNoSender = await api("/v1/vault/collection/init", {
  method: "POST",
  headers: { "X-Letter-Vault-Session": fixedSession },
  body: JSON.stringify({
    base_date: "2010-06-15",
    shared_recipient_context: {
      relationship: "My daughter",
      recipient_name: "Emma",
      recipient_is_minor: false,
    },
    selected_milestone_ages: [21, 25],
  }),
});
if (initNoSender.status === 400) pass("predefined_init_rejects_missing_sender");
else fail("predefined_init_rejects_missing_sender", initNoSender.text);

const fixedIssue2 = await issueEntitlement({
  purchaser_email: `fixed2-${ts}@example.com`,
  external_order_ref: `FIXED2-${ts}`,
  product_type: "COLLECTION",
  collection_mechanism: "FIXED_MILESTONES",
  letters_allowed: 2,
  display_title: "2 milestones",
  template_config: { milestones: [16, 18, 21, 25, 30, 40, 50] },
});
const fixedEnter2 = await enter(fixedIssue2.json.access_code, `fixed2-${ts}@example.com`);
const fixedSession2 = fixedEnter2.json.vault_session_token;
await acceptPurchaserPolicy(fixedSession2);
await acceptMinorGuardian(fixedSession2, "collection_shared");
const fixedInit = await api("/v1/vault/collection/init", {
  method: "POST",
  headers: { "X-Letter-Vault-Session": fixedSession2 },
  body: JSON.stringify({
    base_date: "2010-06-15",
    shared_recipient_context: {
      relationship: "My daughter",
      recipient_name: "Emma",
      recipient_is_minor: false,
    },
    sender_display_name: "Collection Mom",
    selected_milestone_ages: [21, 25],
  }),
});
if (fixedInit.status === 200 && fixedInit.json.slots?.length === 2) {
  pass("predefined_collection_init_with_sender");
} else {
  fail("predefined_collection_init_with_sender", fixedInit.text);
}

// --- FREE_COLLECTION: per-slot sender ---
const freeIssue = await issueEntitlement({
  purchaser_email: `free-${ts}@example.com`,
  external_order_ref: `FREE-${ts}`,
  product_type: "COLLECTION",
  collection_mechanism: "FREE_COLLECTION",
  letters_allowed: 2,
  display_title: "Free collection",
});
const freeEnter = await enter(freeIssue.json.access_code, `free-${ts}@example.com`);
const freeSession = freeEnter.json.vault_session_token;
await acceptPurchaserPolicy(freeSession);
const freeInit = await api("/v1/vault/collection/init", {
  method: "POST",
  headers: { "X-Letter-Vault-Session": freeSession },
  body: JSON.stringify({}),
});
const freeSlots = freeInit.json.slots ?? [];
if (freeSlots.length >= 2) pass("free_collection_init");
else fail("free_collection_init", freeInit.text);

const slotA = freeSlots[0]?.slot_id;
const slotB = freeSlots[1]?.slot_id;
if (slotA && slotB) {
  await api(`/v1/vault/slots/${slotA}`, {
    method: "PATCH",
    headers: { "X-Letter-Vault-Session": freeSession },
    body: JSON.stringify({
      sender_display_name: "Sender A",
      recipient_context: {
        relationship: "Someone else",
        recipient_name: "Alex",
        recipient_is_minor: false,
      },
      delivery_at: new Date(Date.now() + 86400000 * 300).toISOString(),
    }),
  });
  await api(`/v1/vault/slots/${slotB}`, {
    method: "PATCH",
    headers: { "X-Letter-Vault-Session": freeSession },
    body: JSON.stringify({
      sender_display_name: "Sender B",
      recipient_context: {
        relationship: "Someone else",
        recipient_name: "Blake",
        recipient_is_minor: false,
      },
      delivery_at: new Date(Date.now() + 86400000 * 310).toISOString(),
    }),
  });
  await acceptMinorGuardian(freeSession, `slot:${slotA}`);
  await acceptMinorGuardian(freeSession, `slot:${slotB}`);
  const sealA = await api(`/v1/vault/slots/${slotA}/seal`, {
    method: "POST",
    headers: { "X-Letter-Vault-Session": freeSession },
    body: JSON.stringify({
      letter_text: "DUMMY: free slot A",
      delivery_at: new Date(Date.now() + 86400000 * 300).toISOString(),
      recipient_context: {
        relationship: "Someone else",
        recipient_name: "Alex",
        recipient_is_minor: false,
      },
    }),
  });
  const sealB = await api(`/v1/vault/slots/${slotB}/seal`, {
    method: "POST",
    headers: { "X-Letter-Vault-Session": freeSession },
    body: JSON.stringify({
      letter_text: "DUMMY: free slot B",
      delivery_at: new Date(Date.now() + 86400000 * 310).toISOString(),
      recipient_context: {
        relationship: "Someone else",
        recipient_name: "Blake",
        recipient_is_minor: false,
      },
    }),
  });
  if (sealA.status === 200 && sealB.status === 200) {
    pass("free_collection_per_slot_sender_seal");
  } else {
    fail("free_collection_per_slot_sender_seal", sealA.text + " | " + sealB.text);
  }
}

// --- Preview UI contains sender step ---
const preview = await fetch(`${PREVIEW_ORIGIN}/`).then((r) => r.text());
if (preview.includes("step-sender-name") && preview.includes("YOUR NAME")) {
  pass("preview_ui_sender_step");
} else {
  fail("preview_ui_sender_step", "missing step-sender-name on preview");
}

// --- Future delivery SOURCE (via process letter if we have a sealed letter) ---
if (singleSeal.json?.letter_id || singleSeal.json?.public_letter_id) {
  const publicId = singleSeal.json.public_letter_id;
  const letterLookup = await fetch(
    `${STAGING_API}/v1/staging/letters/by-public-id?public_letter_id=${publicId}`,
    {
      headers: { "X-Letter-Vault-Staging-Admin": ADMIN },
    },
  ).then((r) => r.json());
  const letterUuid = letterLookup.letter_id;
  if (letterUuid) {
    await fetch(`${STAGING_API}/v1/staging/letters/backdate-delivery`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Letter-Vault-Staging-Admin": ADMIN,
      },
      body: JSON.stringify({ letter_id: letterUuid }),
    });
    await fetch(`${STAGING_API}/v1/staging/letters/process/${letterUuid}`, {
      method: "POST",
      headers: { "X-Letter-Vault-Staging-Admin": ADMIN },
    });
    pass("future_delivery_process_invoked");
  }
}

console.log("STAGING_SENDER_DISPLAY_NAME_VALIDATION");
console.log(
  JSON.stringify(
    {
      verified_at: new Date().toISOString(),
      schema_version: schema,
      preview_origin: PREVIEW_ORIGIN,
      results: R,
    },
    null,
    2,
  ),
);

const failed = Object.values(R).filter((v) => v.startsWith("FAIL"));
if (failed.length) process.exitCode = 1;
