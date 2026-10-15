#!/usr/bin/env node
/**
 * Activate production cron: precheck → deploy → post-verify.
 * Requires LETTER_VAULT_PRODUCTION_ADMIN_TOKEN in env.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const BASE =
  "https://letter-vault-api-production.kastelancic-anita.workers.dev";
const ADMIN_HEADER = "X-Letter-Vault-Staging-Admin";
const __dir = dirname(fileURLToPath(import.meta.url));
const WORKER_DIR = join(__dir, "../worker");

function requireAdminToken() {
  const direct = process.env.LETTER_VAULT_PRODUCTION_ADMIN_TOKEN?.trim();
  if (direct) return direct;
  const tokenFile = process.env.LETTER_VAULT_PRODUCTION_ADMIN_TOKEN_FILE?.trim();
  if (tokenFile) return readFileSync(tokenFile, "utf8").trim();
  console.error("Missing LETTER_VAULT_PRODUCTION_ADMIN_TOKEN.");
  process.exit(1);
}

async function api(token, path) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { [ADMIN_HEADER]: token },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function health() {
  const res = await fetch(`${BASE}/v1/health`);
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

function assertPrecheckClean(label, pre) {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(pre.json, null, 2));
  if (pre.status !== 200 || pre.json.status !== "ok") {
    console.error("Precheck API failed.");
    process.exit(1);
  }
  if ((pre.json.letters_due_now ?? 0) !== 0) {
    console.error("ABORT: letters_due_now is not 0.");
    process.exit(1);
  }
  if ((pre.json.due_letters ?? []).length > 0) {
    console.error("ABORT: due_letters is not empty.");
    process.exit(1);
  }
}

async function main() {
  const token = requireAdminToken();

  const before = await api(token, "/v1/production/ops/surprise-e2e-precheck");
  assertPrecheckClean("PRECHECK BEFORE DEPLOY", before);

  console.log("\n=== DEPLOYING PRODUCTION WORKER (cron triggers) ===");
  execSync("npx.cmd wrangler deploy --env production", {
    cwd: WORKER_DIR,
    stdio: "inherit",
  });

  console.log("\n=== WAITING 90s FOR FIRST CRON TICK ===");
  await new Promise((r) => setTimeout(r, 90_000));

  const healthAfter = await health();
  console.log("\n=== HEALTH AFTER DEPLOY ===");
  console.log(JSON.stringify(healthAfter.json, null, 2));
  if (healthAfter.status !== 200 || healthAfter.json.status !== "ok") {
    process.exit(1);
  }

  const after = await api(token, "/v1/production/ops/surprise-e2e-precheck");
  assertPrecheckClean("PRECHECK AFTER CRON", after);

  const letter = await api(
    token,
    "/v1/production/ops/internal-test-letter-status?public_letter_id=LV-3C64E3CB&purchaser_email=larosaapartman@gmail.com",
  );

  const run = after.json.latest_scheduler_run;
  const cronRan =
    run?.trigger_source === "cron" &&
    run?.status === "completed" &&
    (run?.letters_sent ?? 0) === 0;

  const summary = {
    letters_due_now: after.json.letters_due_now,
    surprise_delivery_enabled: after.json.surprise_delivery_enabled,
    latest_scheduler_run: run,
    cron_executed_successfully: cronRan,
    lv_3c64e3cb_status: letter.json?.letter?.status ?? null,
    lv_3c64e3cb_unchanged_delivered:
      letter.json?.letter?.status === "DELIVERED" &&
      letter.json?.letter?.provider_message_id === "6aa2756ed753e6258633aea6",
    health_environment: healthAfter.json.environment,
    health_database: healthAfter.json.database,
  };

  console.log("\n=== ACTIVATION SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));

  const pass =
    cronRan &&
    summary.lv_3c64e3cb_unchanged_delivered &&
    after.json.letters_due_now === 0;

  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
