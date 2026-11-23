/**
 * Ensures the sales homepage bridge covers legacy email entry intents.
 * Fragment (#enter) is client-only; bridge must live in page HTML.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function load(rel) {
  return readFileSync(join(root, rel), "utf8");
}

function assertBridge(html, label) {
  assert.match(html, /Legacy entry bridge/, `${label}: bridge marker`);
  assert.match(html, /location\.replace/, `${label}: client replace`);
  assert.match(html, /hash === "#enter"/, `${label}: #enter`);
  assert.match(html, /recovery_token/, `${label}: recovery_token`);
  assert.match(html, /management_token/, `${label}: management_token`);
  assert.match(html, /management_session/, `${label}: management_session`);
  assert.match(html, /\/letter-vault\/app\//, `${label}: app target`);
  // Must appear before stylesheet / body so it runs early.
  const bridgeAt = html.indexOf("Legacy entry bridge");
  const bodyAt = html.indexOf("<body");
  assert.ok(bridgeAt > -1 && bodyAt > bridgeAt, `${label}: bridge before body`);
}

describe("legacy entry bridge on sales surfaces", () => {
  it("index (public /letter-vault/) has early bridge and is sales, not app", () => {
    const html = load("index.html");
    assertBridge(html, "index");
    assert.match(html, /vault-sales-price/);
    assert.match(html, /&euro;4\.90/);
    assert.match(html, /&euro;12\.90/);
    assert.match(html, /\/letter-vault\/app\/#enter/);
    assert.doesNotMatch(html, /id="form-entry"/);
  });

  it("sales.html keeps bridge, euro entities, and app sign-in", () => {
    const html = load("sales.html");
    assertBridge(html, "sales");
    assert.match(html, /&euro;4\.90/);
    assert.match(html, /\/letter-vault\/app\/#enter/);
  });

  it("app/index.html is the vault application", () => {
    const html = load("app/index.html");
    assert.match(html, /id="form-entry"/);
    assert.match(html, /\.\.\/js\/app\.js/);
    assert.doesNotMatch(html, /Legacy entry bridge/);
  });
});
