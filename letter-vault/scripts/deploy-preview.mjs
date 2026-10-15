#!/usr/bin/env node
/**
 * Preview-only deploy gate: run full tests (including locked Screen 1 checks) before Pages upload.
 */
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const workerDir = join(here, "..", "worker");
const letterVaultDir = join(here, "..");

console.log("Running full test suite (includes locked UI + collection regression guards)...");
execSync("npm test", { stdio: "inherit", cwd: workerDir });

console.log("Deploying staging worker (preview API only)...");
execSync("npm run deploy:staging", { stdio: "inherit", cwd: workerDir });

console.log("Deploying letter-vault preview branch only (sanitized dist/)...");
execSync("node scripts/deploy-preview-pages.mjs", {
  stdio: "inherit",
  cwd: letterVaultDir,
});

console.log("Preview URL: https://letter-vault-phase7-preview.becoming366-website.pages.dev/");
