#!/usr/bin/env node
/**
 * Issue one fresh FREE_COLLECTION staging entitlement (5 letters).
 * Requires LETTER_VAULT_STAGING_ADMIN_TOKEN in environment.
 *
 * Usage:
 *   set LETTER_VAULT_STAGING_ADMIN_TOKEN=your-token
 *   node scripts/create-free-collection-staging.mjs
 */
const BASE =
  process.argv[2] ??
  "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
const TOKEN = process.env.LETTER_VAULT_STAGING_ADMIN_TOKEN;

if (!TOKEN) {
  console.error("Set LETTER_VAULT_STAGING_ADMIN_TOKEN in your environment.");
  process.exit(1);
}

const suffix = Date.now();
const body = {
  purchaser_email: "vault-p7-free@example.com",
  external_order_ref: `DUMMY-P7-FREE-${suffix}`,
  product_type: "COLLECTION",
  collection_mechanism: "FREE_COLLECTION",
  letters_allowed: 5,
  display_title: "5 Letters for My Daughters",
  source: "manual_staging",
  status: "active",
};

const res = await fetch(`${BASE}/v1/staging/entitlements/issue`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Letter-Vault-Staging-Admin": TOKEN,
  },
  body: JSON.stringify(body),
});

const json = await res.json();
if (res.status !== 200) {
  console.error("Issue failed:", res.status, json);
  process.exit(1);
}

console.log("FREE COLLECTION entitlement issued (staging).");
console.log("");
console.log("Use these on PREVIEW only:");
console.log("  URL:   https://letter-vault-phase7-preview.becoming366-website.pages.dev/letter-vault/");
console.log("  Email: vault-p7-free@example.com");
console.log("");
console.log("ACCESS CODE (shown once — save it, do not commit to Git):");
console.log(json.access_code);
console.log("");
console.log("entitlement_id:", json.entitlement_id);
console.log("letters_allowed:", json.letters_allowed);
console.log("collection_mechanism:", json.collection_mechanism);
