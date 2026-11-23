import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const checkout = require("./checkout-start.js");

function jsonResponse(status, body) {
  return {
    status: status,
    json: function () {
      return Promise.resolve(body);
    },
  };
}

test("a staging purchase sends package id and immediate-service request", async () => {
  let seen = null;
  const result = await checkout.startHostedCheckout({
    envName: "staging",
    packageId: "free_collection",
    apiBase: "https://staging.example",
    immediateServiceRequested: true,
    fetchImpl: function (url, options) {
      seen = { url: url, options: options };
      return Promise.resolve(
        jsonResponse(200, { url: "https://checkout.stripe.com/c/pay/cs_test_example" }),
      );
    },
  });
  assert.equal(result.ok, true);
  assert.equal(seen.url, "https://staging.example/v1/checkout/session");
  assert.deepEqual(JSON.parse(seen.options.body), {
    package: "free_collection",
    immediate_service_requested: true,
    ui_locale: "en",
  });
});

test("a production purchase sends package id, immediate-service, and ui locale", async () => {
  let seen = null;
  const result = await checkout.startHostedCheckout({
    envName: "production",
    packageId: "single",
    apiBase: "https://letter-vault-api-production.kastelancic-anita.workers.dev",
    immediateServiceRequested: true,
    uiLocale: "hr",
    fetchImpl: function (url, options) {
      seen = { url: url, options: options };
      return Promise.resolve(
        jsonResponse(200, { url: "https://checkout.stripe.com/c/pay/cs_live_example" }),
      );
    },
  });
  assert.equal(result.ok, true);
  assert.equal(
    seen.url,
    "https://letter-vault-api-production.kastelancic-anita.workers.dev/v1/checkout/session",
  );
  assert.deepEqual(JSON.parse(seen.options.body), {
    package: "single",
    immediate_service_requested: true,
    ui_locale: "hr",
  });
});

test("checkout is refused without the immediate-service request", async () => {
  const result = await checkout.startHostedCheckout({
    envName: "staging",
    packageId: "single",
    apiBase: "https://staging.example",
    immediateServiceRequested: false,
    fetchImpl: function () {
      throw new Error("should not be called");
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "immediate_service_required");
});

test("a retired package and a non-Stripe address are refused", async () => {
  const retired = await checkout.startHostedCheckout({
    envName: "staging",
    packageId: "fixed_milestones",
    apiBase: "https://staging.example",
    immediateServiceRequested: true,
    fetchImpl: function () {
      throw new Error("should not be called");
    },
  });
  assert.equal(retired.code, "package_unavailable");

  const badUrl = await checkout.startHostedCheckout({
    envName: "staging",
    packageId: "single",
    apiBase: "https://staging.example",
    immediateServiceRequested: true,
    fetchImpl: function () {
      return Promise.resolve(jsonResponse(200, { url: "https://evil.example/pay" }));
    },
  });
  assert.equal(badUrl.code, "checkout_unavailable");
});

test("a second click while checkout is starting does not send another request", async () => {
  const lock = checkout.createCheckoutLock();
  let calls = 0;
  const first = lock.run(function () {
    calls += 1;
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_example" });
      }, 20);
    });
  });
  const second = await lock.run(function () {
    calls += 1;
    return Promise.resolve({ ok: true });
  });
  assert.equal(second.code, "already_starting");
  const done = await first;
  assert.equal(done.ok, true);
  assert.equal(calls, 1);
});
