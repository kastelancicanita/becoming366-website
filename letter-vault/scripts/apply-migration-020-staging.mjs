#!/usr/bin/env node
/**
 * Apply migration 020 to STAGING Supabase when DATABASE_URL (or SUPABASE_DB_URL) is set.
 * Otherwise prints SQL Editor instructions.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sqlPath = join(here, "..", "migrations", "020_access_recovery.sql");
const sql = readFileSync(sqlPath, "utf8");
const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;

if (!dbUrl) {
  console.log("MIGRATION_020_STAGING_MANUAL");
  console.log("Set DATABASE_URL or SUPABASE_DB_URL to auto-apply, or run in Supabase SQL Editor:");
  console.log(sqlPath);
  process.exit(0);
}

let pg;
try {
  pg = await import("pg");
} catch {
  console.error("Install pg to auto-apply: npm install pg --prefix letter-vault/scripts");
  console.log("Or paste migrations/020_access_recovery.sql into Supabase SQL Editor (staging project).");
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();
try {
  await client.query(sql);
  const meta = await client.query(
    "select schema_version from letter_vault_schema_meta where singleton = true",
  );
  console.log(
    JSON.stringify(
      {
        applied: true,
        migration: "020_access_recovery.sql",
        schema_version: meta.rows[0]?.schema_version ?? null,
      },
      null,
      2,
    ),
  );
} finally {
  await client.end();
}
