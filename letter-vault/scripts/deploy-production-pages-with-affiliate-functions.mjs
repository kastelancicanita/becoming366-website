#!/usr/bin/env node
/**
 * Production Pages deploy with affiliate partner API proxy Functions.
 * Run after build-production-pages-isolated.mjs. Does not touch the Worker.
 */
import { execSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const dist = join(repoRoot, "dist");
const functionsSrc = join(here, "..", ".local", "pages-functions");
const functionsCwd = join(repoRoot, "functions");

execSync("node letter-vault/scripts/validate-production-surfaces.mjs --dist", {
  stdio: "inherit",
  cwd: repoRoot,
});
if (!existsSync(join(dist, "letter-vault", "affiliate", "index.html"))) {
  console.error("FATAL: dist missing affiliate board. Run build-production-pages-isolated.mjs first.");
  process.exit(1);
}
if (!existsSync(functionsSrc)) {
  console.error("FATAL: missing letter-vault/.local/pages-functions (rebuild isolated Pages).");
  process.exit(1);
}

if (existsSync(functionsCwd)) rmSync(functionsCwd, { recursive: true, force: true });
cpSync(functionsSrc, functionsCwd, { recursive: true });

try {
  execSync(
    "npx wrangler pages deploy dist --project-name=becoming366-website --branch=main --commit-dirty=true",
    { stdio: "inherit", cwd: repoRoot },
  );
} finally {
  if (existsSync(functionsCwd)) rmSync(functionsCwd, { recursive: true, force: true });
}

console.log("Pages deploy finished; temporary ./functions removed.");
