/**
 * Local path checks for Letter Vault legal links (no network).
 * Ensures app-relative privacy notice and footer targets resolve to real files.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, normalize } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const require = createRequire(import.meta.url);
const design = require("./letter-design-preview.js");

function resolveFromApp(href) {
  const pathOnly = href.split("?")[0].split("#")[0];
  return normalize(join(root, "app", pathOnly));
}

test("privacy-safety page and recipient-privacy anchor exist", () => {
  const html = readFileSync(join(root, "privacy-safety", "index.html"), "utf8");
  assert.match(html, /id="recipient-privacy"/);
  assert.match(html, /id="terms-of-service"/);
});

test("app footer legal hrefs resolve under letter-vault/", () => {
  const html = readFileSync(join(root, "app", "index.html"), "utf8");
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const legal = hrefs.filter(
    (h) =>
      h.includes("privacy-safety") ||
      h.includes("contract-withdrawal") ||
      h.includes("terms.html") ||
      h.includes("refund-policy") ||
      h.includes("cookie-policy"),
  );
  assert.ok(legal.length >= 6, "expected several legal links in app footer");
  for (const href of legal) {
    if (href.startsWith("http") || href.startsWith("#")) continue;
    const resolved = resolveFromApp(href);
    assert.ok(existsSync(resolved), `missing target for ${href} → ${resolved}`);
  }
  assert.ok(legal.some((h) => h.startsWith("../privacy-safety")));
  assert.equal(
    legal.some((h) => /^privacy-safety\//.test(h)),
    false,
    "app must not use same-directory privacy-safety/ (404 under /app/)",
  );
});

test("letter design default notice from /app/ points at vault privacy page", () => {
  const fromApp = design.defaultPrivacyNoticeUrl("hr", "/letter-vault/app/");
  assert.equal(fromApp, "../privacy-safety/?lang=hr#recipient-privacy");
  const target = resolveFromApp(fromApp);
  assert.ok(existsSync(target), `resolved ${target}`);
  assert.ok(existsSync(join(target, "index.html")));
});

test("sales and vault root keep privacy-safety/ without going through /app/", () => {
  for (const file of ["index.html", "sales.html"]) {
    const html = readFileSync(join(root, file), "utf8");
    assert.match(html, /href="privacy-safety\//);
    assert.equal(html.includes('href="../privacy-safety/'), false, file);
  }
});

test("app.js uses defaultPrivacyNoticeUrl for letter preview notice link", () => {
  const appJs = readFileSync(join(here, "app.js"), "utf8");
  assert.match(appJs, /defaultPrivacyNoticeUrl/);
  assert.equal(appJs.includes('privacyBase +'), false);
});
