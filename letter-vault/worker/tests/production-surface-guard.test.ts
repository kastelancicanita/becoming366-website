/**
 * Blocks a consolidated production candidate that is missing a required surface.
 * Source-scan only — no network, no secrets, no DB writes.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workerRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = join(workerRoot, "..", "..");
const lvRoot = join(repoRoot, "letter-vault");

function read(relFromRepo: string): string {
  return readFileSync(join(repoRoot, relFromRepo), "utf8");
}

function mustExist(relFromRepo: string) {
  expect(existsSync(join(repoRoot, relFromRepo)), `missing ${relFromRepo}`).toBe(
    true,
  );
}

describe("production surface guard (consolidated candidate)", () => {
  it("keeps affiliate Worker routes and pilot gate", () => {
    const index = read("letter-vault/worker/src/index.ts");
    for (const path of [
      "/v1/affiliates/login/request",
      "/v1/affiliates/login/consume",
      "/v1/affiliates/me",
      "/v1/affiliates/terms",
      "/v1/affiliates/choice",
      "/v1/admin/affiliates",
      "/v1/admin/affiliates/status",
      "/v1/admin/affiliates/payouts",
    ]) {
      expect(index, path).toContain(path);
    }
    mustExist("letter-vault/worker/src/routes/affiliates.ts");
    mustExist("letter-vault/worker/src/routes/affiliate-admin.ts");
    mustExist("letter-vault/worker/src/lib/affiliate-pilot.ts");
    const pilot = read("letter-vault/worker/src/lib/affiliate-pilot.ts");
    expect(pilot).toContain('AFFILIATE_PILOT_ENABLED !== "true"');
  });

  it("keeps gift entitlement ops", () => {
    const index = read("letter-vault/worker/src/index.ts");
    expect(index).toContain("/v1/production/ops/issue-gift-entitlement");
    mustExist("letter-vault/worker/src/routes/production-gifts.ts");
    mustExist("letter-vault/worker/src/lib/gift-entitlement.ts");
    mustExist("letter-vault/worker/src/email/templates/gift-access.ts");
    mustExist("letter-vault/worker/tests/gift-entitlement.test.ts");
  });

  it("keeps Surprise policy, ops, and fail-safe flag", () => {
    const index = read("letter-vault/worker/src/index.ts");
    expect(index).toContain("/v1/production/ops/surprise-e2e-precheck");
    expect(index).toContain(
      "/v1/production/ops/trigger-internal-test-surprise-delivery",
    );
    mustExist("letter-vault/worker/src/lib/surprise-delivery-policy.ts");
    const policy = read("letter-vault/worker/src/lib/surprise-delivery-policy.ts");
    expect(policy).toContain("SURPRISE_DELIVERY_ENABLED");
    expect(policy).toContain('SURPRISE_DELIVERY_ENABLED_VALUE = "true"');
  });

  it("keeps charcoal choice-button CSS and app cache-bust", () => {
    const css = read("letter-vault/css/vault.css");
    expect(css).toMatch(/\.choice-btn\s*\{[^}]*color:\s*var\(--charcoal\)/s);
    expect(css).toMatch(
      /\.choice-btn\s+\.choice-label\s*\{[^}]*color:\s*var\(--charcoal\)/s,
    );
    const app = read("letter-vault/app/index.html");
    expect(app).toContain("vault.css?v=20261214a");
  });

  it("keeps production affiliate Pages package (terms e, HR/EN, admin)", () => {
    const board = join(
      lvRoot,
      "scripts/production-affiliate-session/board/index.html",
    );
    const terms = join(
      lvRoot,
      "scripts/production-affiliate-session/board/terms.html",
    );
    const admin = join(
      lvRoot,
      "scripts/production-affiliate-session/board/admin.html",
    );
    expect(existsSync(board)).toBe(true);
    expect(existsSync(terms)).toBe(true);
    expect(existsSync(admin)).toBe(true);
    const partner = readFileSync(board, "utf8");
    const termsHtml = readFileSync(terms, "utf8");
    const adminHtml = readFileSync(admin, "utf8");
    expect(partner).toContain("affiliate-terms-2026-12-e");
    expect(termsHtml).toContain("affiliate-terms-2026-12-e");
    expect(partner).toContain("Aktiviraj partnersku poveznicu");
    expect(partner).toContain("Activate referral link");
    expect(adminHtml).toContain(
      "https://letter-vault-api-production.kastelancic-anita.workers.dev",
    );
    const isolated = read(
      "letter-vault/scripts/build-production-pages-isolated.mjs",
    );
    expect(isolated).toContain("production-affiliate-session");
    expect(isolated).toContain("affiliate-terms-2026-12-e");
    expect(isolated).toContain("pages-functions");
    expect(isolated).toContain("./functions");
    mustExist(
      "letter-vault/scripts/production-affiliate-session/functions/_shared/affiliate-proxy.mjs",
    );
    mustExist(
      "letter-vault/scripts/production-affiliate-session/functions/v1/affiliates/login/request.js",
    );
  });

  it("keeps book sales and Letter Vault public surfaces in the tree", () => {
    mustExist("letter-vault/index.html");
    mustExist("letter-vault/app/index.html");
    mustExist("css/vault-sales.css");
    mustExist("shop.html");
    mustExist("shop/the-life-you-havent-lived-yet.html");
    mustExist("css/book-sales.css");
    mustExist("js/shop-catalog.js");
    mustExist("js/shop-product.js");
    mustExist("content/products/catalog.json");
    mustExist("content/products/life_you_havent_lived_yet.json");
    mustExist("images/shop/the-life-you-havent-lived-yet/01-cover.jpg");
    mustExist("letter-vault/worker/src/routes/book-checkout.ts");
    mustExist("letter-vault/worker/src/routes/book-download.ts");
    mustExist("letter-vault/worker/src/routes/shop-products.ts");
    mustExist("letter-vault/worker/src/routes/stripe-webhook.ts");
    const home = read("index.html");
    expect(home).toContain("/shop/the-life-you-havent-lived-yet");
    expect(home).toContain("Explore the book");
    const shop = read("shop.html");
    expect(shop).toContain('id="shop-catalog"');
    expect(shop).toContain("shop-catalog.js");
    const bookPage = read("shop/the-life-you-havent-lived-yet.html");
    expect(bookPage).toContain('id="product-buy"');
    expect(bookPage).toContain('id="product-consent-box"');
    expect(bookPage).toContain("shop-product.js");
    const catalogJs = read("js/shop-catalog.js");
    expect(catalogJs).toContain("/v1/shop/products");
    expect(catalogJs).toContain("letter-vault-api-production");
    const productJs = read("js/shop-product.js");
    expect(productJs).toContain("/v1/shop/products");
    expect(productJs).toContain("letter-vault-api-production");
    const index = read("letter-vault/worker/src/index.ts");
    expect(index).toContain("/v1/shop/book/checkout");
    expect(index).toContain("/v1/shop/book/download");
    expect(index).toContain("/v1/shop/products");
    expect(index).toContain("/v1/shop/checkout");
    const wrangler = read("letter-vault/worker/wrangler.toml");
    expect(wrangler).toContain('binding = "BOOK_PDF"');
    expect(wrangler).toContain('BOOK_SALES_ENABLED = "true"');
    const pagesBuild = read("scripts/pages-public-build.mjs");
    expect(pagesBuild).not.toMatch(
      /\/shop\/the-life-you-havent-lived-yet\s+\/shop\/the-life-you-havent-lived-yet\.html/,
    );
    const isolated = read(
      "letter-vault/scripts/build-production-pages-isolated.mjs",
    );
    expect(isolated).toContain("shop/the-life-you-havent-lived-yet.html");
    expect(isolated).toContain("Explore the book");
    // Must not silently replace local approved shop.html from a broken live copy.
    expect(isolated).not.toMatch(
      /EXCLUDE_FROM_LOCAL_PUBLISH\s*=\s*\[[^\]]*["']shop\.html["']/s,
    );
  });

  it("keeps Letter Vault HR/EN sales and legal entry surfaces", () => {
    mustExist("letter-vault/index.html");
    mustExist("letter-vault/js/i18n/hr.js");
    mustExist("letter-vault/js/lv-i18n.js");
    mustExist("privacy-policy.html");
    mustExist("cookie-policy.html");
    mustExist("terms.html");
    mustExist("refund-policy.html");
    const lvSales = read("letter-vault/index.html");
    expect(lvSales.length).toBeGreaterThan(500);
  });

  it("keeps affiliate privacy/cookie copy and SoT docs", () => {
    const privacy = read("privacy-policy.html");
    const cookies = read("cookie-policy.html");
    expect(privacy).toContain("The Letter Vault affiliate programme");
    expect(cookies).toContain("The Letter Vault affiliate programme");
    mustExist("letter-vault/docs/PRODUCTION-SOURCE-OF-TRUTH.md");
    mustExist("letter-vault/docs/AFFILIATE-RESTORE-PLAN.md");
    mustExist("letter-vault/docs/COORDINATED-PRODUCTION-RESTORE.md");
    const sot = read("letter-vault/docs/PRODUCTION-SOURCE-OF-TRUTH.md");
    expect(sot).toContain("letter-vault-api-production");
    expect(sot).toContain("build-production-pages-isolated.mjs");
    expect(sot).toContain("production-surface-guard");
    expect(sot).toMatch(/permanent production source of truth/i);
    expect(sot).toMatch(/mandatory/i);
    expect(sot).toMatch(/Partial Workers are forbidden/i);
    const restore = read("letter-vault/docs/COORDINATED-PRODUCTION-RESTORE.md");
    expect(restore).toContain("3089bc35-b203-4160-84af-4c879a446c94");
    expect(restore).toContain("4780bcca");
    expect(restore).toContain("production_affiliate_readonly.sql");
    expect(restore).toMatch(/mandatory local regression gate/i);
    const preflight = read(
      "letter-vault/migrations/preflight/production_affiliate_readonly.sql",
    );
    expect(preflight).toMatch(/READ ONLY/i);
    expect(preflight).not.toMatch(/^\s*(insert|update|delete|alter|drop|create)\b/im);
    expect(preflight).toContain("letter_vault_affiliates");
    expect(preflight).toContain("letter_vault_affiliate_tax_resolutions");
    expect(preflight).toContain("letter_vault_affiliate_prepare_payout");
    expect(preflight).toContain("service_role");
  });
});
