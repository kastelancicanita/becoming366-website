#!/usr/bin/env node
/**
 * Issue all 4 Phase 7 staging entitlements using LETTER_VAULT_STAGING_ADMIN_TOKEN.
 * Does NOT rotate the token (use after create-phase7-staging-entitlements.mjs if you got 401).
 *
 * CMD:
 *   set LETTER_VAULT_STAGING_ADMIN_TOKEN=your-token-from-output
 *   node scripts/issue-phase7-with-admin-token.mjs
 */
const BASE = "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
const TOKEN = process.env.LETTER_VAULT_STAGING_ADMIN_TOKEN;

if (!TOKEN) {
  console.error("Set LETTER_VAULT_STAGING_ADMIN_TOKEN first.");
  console.error("Use admin_token_for_cli from the previous script output.");
  process.exit(1);
}

const headers = {
  "Content-Type": "application/json",
  "X-Letter-Vault-Staging-Admin": TOKEN,
};

async function issue(body) {
  const res = await fetch(`${BASE}/v1/staging/entitlements/issue`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

const ts = Date.now();

const results = {
  single: await issue({
    purchaser_email: "vault-p7-single@example.com",
    external_order_ref: `DUMMY-P7-SINGLE-${ts}`,
    product_type: "SINGLE",
    letters_allowed: 1,
    display_title: "Single Letter",
  }),
  fixed_milestones: await issue({
    purchaser_email: "vault-p7-milestones@example.com",
    external_order_ref: `DUMMY-P7-FIXED-${ts}`,
    product_type: "COLLECTION",
    collection_mechanism: "FIXED_MILESTONES",
    letters_allowed: 5,
    display_title: "5 Milestone Letters to My Daughter",
    template_config: { milestones: [16, 18, 21, 25, 30, 40, 50] },
  }),
  recurring: await issue({
    purchaser_email: "vault-p7-recurring@example.com",
    external_order_ref: `DUMMY-P7-RECUR-${ts}`,
    product_type: "COLLECTION",
    collection_mechanism: "RECURRING",
    letters_allowed: 5,
    display_title: "5 Anniversary Letters",
    template_config: { recurring_type: "anniversary" },
  }),
  free_collection: await issue({
    purchaser_email: "vault-p7-free@example.com",
    external_order_ref: `DUMMY-P7-FREE-${ts}`,
    product_type: "COLLECTION",
    collection_mechanism: "FREE_COLLECTION",
    letters_allowed: 5,
    display_title: "5 Letters for the Future",
  }),
};

console.log(JSON.stringify(results, null, 2));

const failed = Object.entries(results).filter(([, v]) => v.status !== 200);
if (failed.length) {
  console.error("\nSome issues failed. If status is 401, wait 1-2 minutes and run again.");
  process.exit(1);
}

console.log("\nACCESS CODES (save now):");
for (const [key, v] of Object.entries(results)) {
  console.log(`${key}: ${v.json.access_code}`);
}
