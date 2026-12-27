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
  "shop/planner_366_days_becoming_her.html",
  "shop/bundle_planner_book.html",
  "shop/daily_reminders_366.html",
  "shop/affirmation_cards_450.html",
  "css/book-sales.css",
  "js/shop-catalog.js",
  "js/shop-product.js",
  "content/products/catalog.json",
  "content/products/life_you_havent_lived_yet.json",
  "content/products/planner_366_days_becoming_her.json",
  "content/products/bundle_planner_book.json",
  "content/products/daily_reminders_366.json",
  "content/products/affirmation_cards_450.json",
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

mustContain(
  "index.html",
  "Self-growth for women who believe in manifestation and still have to do the dishes.",
  "homepage tagline",
);
mustContain("index.html", "Explore the book", "homepage CTA");
mustContain("index.html", "/shop/the-life-you-havent-lived-yet", "homepage book href");
mustContain("shop.html", 'id="shop-catalog"', "shop catalog root");
mustContain("shop.html", "shop-catalog.js", "shop catalog script");
mustContain("js/shop-catalog.js", "/v1/shop/products", "shop catalog API path");
mustContain("js/shop-catalog.js", "letter-vault-api-production", "shop catalog production API");
mustContain("js/shop-product.js", "/v1/shop/products", "product catalog API path");
mustContain("js/shop-product.js", "/v1/shop/checkout", "product checkout API path");
mustContain(
  "shop/the-life-you-havent-lived-yet.html",
  'id="product-buy"',
  "book buy button",
);
mustContain(
  "shop/the-life-you-havent-lived-yet.html",
  'id="product-consent-box"',
  "book consent box",
);
mustContain(
  "shop/the-life-you-havent-lived-yet.html",
  "shop-product.js",
  "book product script",
);
for (const rel of [
  "shop/planner_366_days_becoming_her.html",
  "shop/bundle_planner_book.html",
  "shop/daily_reminders_366.html",
  "shop/affirmation_cards_450.html",
]) {
  mustContain(rel, 'id="product-buy"', "product buy button");
  mustContain(rel, 'id="product-consent-box"', "product consent box");
  mustContain(rel, "shop-product.js", "product script");
}

function mustNotContainEtsyShopLink(rel) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return;
  const body = readFileSync(abs, "utf8");
  if (/etsy\.com\/shop\/becoming366/i.test(body) || /etsy\.com\/listing\//i.test(body)) {
    failures.push(`Etsy shop link still present: ${rel}`);
  }
}

for (const rel of [
  "index.html",
  "shop.html",
  "about.html",
  "blog.html",
  "404.html",
  "shop/the-life-you-havent-lived-yet.html",
  "shop/planner_366_days_becoming_her.html",
  "shop/bundle_planner_book.html",
  "shop/daily_reminders_366.html",
  "shop/affirmation_cards_450.html",
  "letter-vault/index.html",
]) {
  mustNotContainEtsyShopLink(rel);
}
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
  if (existsSync(join(root, "letter-vault", "private"))) {
    failures.push("dist must not publish letter-vault/private");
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
