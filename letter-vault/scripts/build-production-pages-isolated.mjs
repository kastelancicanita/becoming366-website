#!/usr/bin/env node
/**
 * Production Pages build for Letter Vault release — isolated from unfinished site edits.
 *
 * - Builds full public dist/ from the local working tree (LV + legal + site).
 * - Does not restore blog / about / 404 / shop from live production. Those live
 *   pages still carry the old Etsy navigation and would overwrite the approved
 *   merged site.
 * - Does not modify source files in the repo working tree.
 *
 * Usage:
 *   node letter-vault/scripts/build-production-pages-isolated.mjs
 *
 * Output: dist/ ready for:
 *   npx wrangler pages deploy dist --project-name=becoming366-website --branch=main
 *
 * Does NOT deploy.
 */
import { execSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertDistExcludesCompliance,
  assertDistExcludesSensitive,
  DIST_DIR,
} from "../../scripts/pages-public-build.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const LIVE = "https://www.becoming366.com";

/**
 * Paths restored from live production.
 * Empty for this release: the merged site must ship from this SoT tree.
 * Restoring blog/about/404 from live would republish the old Etsy navigation.
 * shop.html is also never restored from live.
 */
const EXCLUDE_FROM_LOCAL_PUBLISH = [];

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "user-agent": "letter-vault-isolated-pages-build/1.0" },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(`GET ${url} → HTTP ${res.status}`);
  }
  return res.text();
}

function listBlogHtmlFiles(blogDir) {
  if (!existsSync(blogDir)) return [];
  return readdirSync(blogDir)
    .filter((name) => name.endsWith(".html"))
    .map((name) => `blog/${name}`);
}

async function restoreFromLive(relPath) {
  const url = `${LIVE}/${relPath.replace(/\\/g, "/")}`;
  const body = await fetchText(url);
  const out = join(DIST_DIR, relPath);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, body, "utf8");
  return { relPath, bytes: Buffer.byteLength(body, "utf8"), url };
}

console.log("=== Isolated production Pages build (Letter Vault) ===");
console.log("1) pages:build from local working tree…");
execSync("npm run pages:build", { stdio: "inherit", cwd: repoRoot });

assertDistExcludesCompliance(DIST_DIR);
assertDistExcludesSensitive(DIST_DIR);

const blogExtras =
  EXCLUDE_FROM_LOCAL_PUBLISH.includes("blog.html")
    ? listBlogHtmlFiles(join(DIST_DIR, "blog"))
    : [];
const restoreList = [...EXCLUDE_FROM_LOCAL_PUBLISH, ...blogExtras];

console.log("");
console.log(
  `2) Restoring ${restoreList.length} path(s) from live ${LIVE} (leaves local sources untouched)…`,
);

const restored = [];
const failed = [];
for (const rel of restoreList) {
  try {
    restored.push(await restoreFromLive(rel));
    console.log(`  OK  ${rel}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    failed.push({ rel, message });
    console.error(`  FAIL ${rel}: ${message}`);
  }
}

if (failed.length > 0) {
  console.error("");
  console.error(
    "FATAL: could not restore excluded paths from live production. Dist may mix unfinished local pages.",
  );
  process.exit(1);
}

// Keep Letter Vault + legal + homepage + book shop from local build.
const requiredLocal = [
  "letter-vault/index.html",
  "letter-vault/app/index.html",
  "letter-vault/js/lv-i18n.js",
  "letter-vault/js/app.js",
  "cookie-policy.html",
  "refund-policy.html",
  "privacy-policy.html",
  "terms.html",
  "index.html",
  "shop.html",
  "shop/the-life-you-havent-lived-yet.html",
  "shop/planner_366_days_becoming_her.html",
  "shop/bundle_planner_book.html",
  "shop/daily_reminders_366.html",
  "shop/affirmation_cards_450.html",
  "css/book-sales.css",
  "js/shop-catalog.js",
  "js/shop-product.js",
  "content/products/catalog.json",
  "images/shop/the-life-you-havent-lived-yet/01-cover.jpg",
];
for (const rel of requiredLocal) {
  const abs = join(DIST_DIR, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    console.error(`FATAL: required production surface missing in dist/: ${rel}`);
    process.exit(1);
  }
}

const homeHtml = readFileSync(join(DIST_DIR, "index.html"), "utf8");
if (
  !homeHtml.includes(
    "Self-growth for women who believe in manifestation and still have to do the dishes.",
  ) ||
  !homeHtml.includes("/shop/the-life-you-havent-lived-yet") ||
  !homeHtml.includes("Explore the book")
) {
  console.error("FATAL: homepage missing tagline or Explore the book CTA.");
  process.exit(1);
}
if (/etsy\.com\/shop\/becoming366/i.test(homeHtml) || /etsy\.com\/listing\//i.test(homeHtml)) {
  console.error("FATAL: homepage still contains an Etsy shop link.");
  process.exit(1);
}
const shopHtml = readFileSync(join(DIST_DIR, "shop.html"), "utf8");
if (!shopHtml.includes('id="shop-catalog"') || !shopHtml.includes("shop-catalog.js")) {
  console.error("FATAL: shop.html missing catalog wiring.");
  process.exit(1);
}
const bookHtml = readFileSync(
  join(DIST_DIR, "shop", "the-life-you-havent-lived-yet.html"),
  "utf8",
);
if (
  !bookHtml.includes('id="product-buy"') ||
  !bookHtml.includes('id="product-consent-box"') ||
  !bookHtml.includes("shop-product.js")
) {
  console.error("FATAL: book product page missing checkout wiring.");
  process.exit(1);
}
function listHtmlFiles(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) {
      listHtmlFiles(abs, files);
      continue;
    }
    if (name.endsWith(".html")) files.push(abs);
  }
  return files;
}

for (const abs of listHtmlFiles(DIST_DIR)) {
  const body = readFileSync(abs, "utf8");
  if (/etsy\.com\/shop\/becoming366/i.test(body) || /etsy\.com\/listing\//i.test(body)) {
    console.error(`FATAL: ${abs} still contains an Etsy shop link.`);
    process.exit(1);
  }
}

const productionBoard = join(here, "production-affiliate-session", "board");
const productionPages = [
  ["index.html", join(DIST_DIR, "letter-vault", "affiliate", "index.html")],
  ["terms.html", join(DIST_DIR, "letter-vault", "affiliate", "terms.html")],
  ["admin.html", join(DIST_DIR, "letter-vault", "admin", "affiliates.html")],
];
for (const [name, target] of productionPages) {
  cpSync(join(productionBoard, name), target);
  const body = readFileSync(target, "utf8");
  if (body.includes("letter-vault-phase7-preview") || body.includes("Stripe Sandbox") || body.includes("STAGING")) {
    console.error(`FATAL: production page still carries staging content: ${name}`);
    process.exit(1);
  }
}
const partnerPage = readFileSync(join(DIST_DIR, "letter-vault", "affiliate", "index.html"), "utf8");
const termsPage = readFileSync(join(DIST_DIR, "letter-vault", "affiliate", "terms.html"), "utf8");
if (!partnerPage.includes("affiliate-terms-2026-12-e") || !termsPage.includes("affiliate-terms-2026-12-e")) {
  console.error("FATAL: production affiliate pages are not on terms e.");
  process.exit(1);
}
if (termsPage.includes("NIJE OBJAVLJENO") || termsPage.includes("NOT A CONTRACT IN FORCE")) {
  console.error("FATAL: published terms still say they are not in force.");
  process.exit(1);
}
const functionsOut = join(repoRoot, "letter-vault", ".local", "pages-functions");
cpSync(join(here, "production-affiliate-session", "functions"), functionsOut, { recursive: true });

console.log("");
console.log(`3) Production affiliate pages overlaid. Pages functions: ${functionsOut}`);
console.log("");
console.log("Isolated dist/ ready (NOT deployed).");
console.log(`  dist: ${DIST_DIR}`);
console.log(`  restored_from_live: ${restored.length}`);
console.log(
  "  kept_from_local: letter-vault/*, legal policies, index/css/assets, etc.",
);
console.log(
  "  deploy (from repo root; Wrangler binds cwd/functions for partner API proxy):",
);
console.log(
  "    1) copy letter-vault/.local/pages-functions -> ./functions",
);
console.log(
  "    2) npx wrangler pages deploy dist --project-name=becoming366-website --branch=main --commit-dirty=true",
);
console.log("    3) remove ./functions after deploy (do not commit it)");
console.log(
  JSON.stringify(
    {
      built_at: new Date().toISOString(),
      restored_from_live: restored.map((r) => r.relPath),
      required_local_ok: requiredLocal,
    },
    null,
    2,
  ),
);
