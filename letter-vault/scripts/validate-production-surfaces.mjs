#!/usr/bin/env node
/**
 * Mandatory pre-deploy validation for becoming366.com Pages packages.
 * Fails if a required production surface is missing from the working tree
 * (and optionally from dist/ after an isolated build).
 *
 * Usage:
 *   node letter-vault/scripts/validate-production-surfaces.mjs
 *   node letter-vault/scripts/validate-production-surfaces.mjs --dist
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const checkDist = process.argv.includes("--dist");
const root = checkDist ? join(repoRoot, "dist") : repoRoot;

const requiredFiles = [
  "index.html",
  "shop.html",
  "shop/the-life-you-havent-lived-yet.html",
  "css/book-sales.css",
  "js/shop-book-checkout.js",
  "images/shop/the-life-you-havent-lived-yet/01-cover.jpg",
  "letter-vault/index.html",
  "letter-vault/app/index.html",
  "letter-vault/js/lv-i18n.js",
  "letter-vault/js/i18n/hr.js",
  "letter-vault/css/vault.css",
  "css/vault-sales.css",
  "privacy-policy.html",
  "cookie-policy.html",
  "terms.html",
  "refund-policy.html",
];

if (!checkDist) {
  requiredFiles.push(
    "letter-vault/scripts/production-affiliate-session/board/index.html",
    "letter-vault/scripts/production-affiliate-session/board/terms.html",
    "letter-vault/scripts/production-affiliate-session/board/admin.html",
    "letter-vault/scripts/production-affiliate-session/functions/v1/affiliates/login/request.js",
    "letter-vault/worker/src/routes/book-checkout.ts",
    "letter-vault/worker/src/routes/affiliates.ts",
    "letter-vault/worker/src/routes/production-gifts.ts",
  );
}

const failures = [];

for (const rel of requiredFiles) {
  const abs = join(root, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    failures.push(`missing file: ${rel}`);
  }
}

function mustContain(rel, needle, label) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return;
  const body = readFileSync(abs, "utf8");
  if (!body.includes(needle)) failures.push(`${label}: ${rel} missing “${needle}”`);
}

mustContain("index.html", "Explore the book", "homepage CTA");
mustContain("index.html", "/shop/the-life-you-havent-lived-yet", "homepage book href");
mustContain("shop.html", "shop/the-life-you-havent-lived-yet.html", "shop listing link");
mustContain("shop.html", "The Life You Haven't Lived Yet", "shop listing title");
mustContain(
  "shop/the-life-you-havent-lived-yet.html",
  'id="buy-book"',
  "book buy button",
);
mustContain(
  "shop/the-life-you-havent-lived-yet.html",
  "shop-book-checkout.js",
  "book checkout script",
);
mustContain("js/shop-book-checkout.js", "/v1/shop/book/checkout", "checkout API path");
mustContain(
  "letter-vault/app/index.html",
  "vault.css?v=20261214a",
  "LV app cache-bust",
);

if (!checkDist) {
  mustContain(
    "letter-vault/scripts/production-affiliate-session/board/index.html",
    "affiliate-terms-2026-12-e",
    "affiliate terms e",
  );
  mustContain(
    "letter-vault/scripts/build-production-pages-isolated.mjs",
    "shop/the-life-you-havent-lived-yet.html",
    "isolated build book gate",
  );
  const isolated = readFileSync(
    join(repoRoot, "letter-vault/scripts/build-production-pages-isolated.mjs"),
    "utf8",
  );
  if (/EXCLUDE_FROM_LOCAL_PUBLISH\s*=\s*\[[^\]]*['"]shop\.html['"]/s.test(isolated)) {
    failures.push(
      "isolated build must not restore shop.html from live (would drop approved book listing)",
    );
  }
}

if (checkDist) {
  const redirects = join(root, "_redirects");
  if (!existsSync(redirects)) {
    failures.push("dist/_redirects missing");
  } else {
    const text = readFileSync(redirects, "utf8");
    // A rewrite between clean URL and .html fights Cloudflare pretty URLs (loop).
    if (
      /\/shop\/the-life-you-havent-lived-yet\s+\/shop\/the-life-you-havent-lived-yet\.html/.test(
        text,
      )
    ) {
      failures.push(
        "dist/_redirects must not rewrite book clean URL ↔ .html (redirect loop)",
      );
    }
  }
  for (const rel of [
    "letter-vault/affiliate/index.html",
    "letter-vault/admin/affiliates.html",
  ]) {
    const abs = join(root, rel);
    if (!existsSync(abs)) failures.push(`dist missing affiliate surface: ${rel}`);
  }
}

if (failures.length) {
  console.error("PRODUCTION SURFACE VALIDATION FAILED");
  for (const line of failures) console.error(` - ${line}`);
  process.exit(1);
}

console.log(
  `PRODUCTION SURFACE VALIDATION OK (${checkDist ? "dist" : "working tree"}; ${requiredFiles.length} files)`,
);
