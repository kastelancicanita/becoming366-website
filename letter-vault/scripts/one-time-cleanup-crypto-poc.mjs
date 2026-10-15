#!/usr/bin/env node
/**
 * ONE-TIME cleanup of letter_vault_crypto_poc (staging/dev POC table only).
 * NOT part of recurring retention. Requires explicit --confirm and non-production guard.
 *
 * Usage:
 *   node scripts/one-time-cleanup-crypto-poc.mjs --env staging --confirm
 */
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const envFlag = args.find((a) => a.startsWith("--env="))?.split("=")[1] ?? "staging";
const confirmed = args.includes("--confirm");

if (!confirmed) {
  console.error("Refusing to run without --confirm");
  process.exit(1);
}

if (envFlag === "production") {
  console.error("Refusing to delete POC data in production");
  process.exit(1);
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment");
  process.exit(1);
}

const ref = new URL(url).hostname.split(".")[0];
console.log(`Target Supabase ref: ${ref}`);
console.log(`Environment flag: ${envFlag}`);

const sb = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: meta, error: metaErr } = await sb
  .from("letter_vault_schema_meta")
  .select("schema_version")
  .maybeSingle();

if (metaErr) {
  console.error("schema_meta_read_failed", metaErr.message);
  process.exit(1);
}

const { count, error: countErr } = await sb
  .from("letter_vault_crypto_poc")
  .select("id", { count: "exact", head: true });

if (countErr) {
  if (countErr.message.includes("does not exist")) {
    console.log("letter_vault_crypto_poc table not present — nothing to do");
    process.exit(0);
  }
  console.error("count_failed", countErr.message);
  process.exit(1);
}

console.log(`POC rows present: ${count ?? 0}`);
if ((count ?? 0) === 0) {
  console.log("Nothing to delete");
  process.exit(0);
}

const { error: delErr } = await sb.from("letter_vault_crypto_poc").delete().neq("id", "00000000-0000-0000-0000-000000000000");

if (delErr) {
  console.error("delete_failed", delErr.message);
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      status: "ok",
      action: "crypto_poc_one_time_cleanup",
      rows_deleted: count,
      schema_version: meta?.schema_version ?? null,
      supabase_ref: ref,
      at: new Date().toISOString(),
    },
    null,
    2,
  ),
);
