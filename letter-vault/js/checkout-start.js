/**
 * Starts the existing hosted Checkout session.
 * Sends only the package id. Does not create a login or an entitlement.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.LvCheckoutStart = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var PUBLIC_PACKAGES = {
    single: true,
    free_collection: true,
  };

  function isHostedCheckoutUrl(url) {
    try {
      var parsed = new URL(url);
      return parsed.protocol === "https:" && parsed.hostname === "checkout.stripe.com";
    } catch (error) {
      return false;
    }
  }

  function createCheckoutLock() {
    var pending = false;
    return {
      run: function (task) {
        if (pending) {
          return Promise.resolve({ ok: false, code: "already_starting" });
        }
        pending = true;
        return Promise.resolve()
          .then(task)
          .then(
            function (result) {
              if (!result || !result.ok) pending = false;
              return result;
            },
            function (error) {
              pending = false;
              throw error;
            },
          );
      },
    };
  }

  function startHostedCheckout(options) {
    var envName = options && options.envName;
    var packageId = options && options.packageId;
    var apiBase = options && options.apiBase;
    var fetchImpl = options && options.fetchImpl;
    var immediateServiceRequested = options && options.immediateServiceRequested;
    var uiLocaleRaw = options && options.uiLocale;
    var uiLocale =
      String(uiLocaleRaw || "")
        .trim()
        .toLowerCase() === "hr"
        ? "hr"
        : "en";
    if (envName !== "staging" && envName !== "production") {
      return Promise.resolve({ ok: false, code: "environment_unavailable" });
    }
    if (!PUBLIC_PACKAGES[packageId]) {
      return Promise.resolve({ ok: false, code: "package_unavailable" });
    }
    if (immediateServiceRequested !== true) {
      return Promise.resolve({ ok: false, code: "immediate_service_required" });
    }
    if (!apiBase || typeof fetchImpl !== "function") {
      return Promise.resolve({ ok: false, code: "environment_unavailable" });
    }
    var payload = {
      package: packageId,
      immediate_service_requested: true,
      ui_locale: uiLocale,
    };
    var affiliateToken = options && options.affiliateToken;
    if (typeof affiliateToken === "string" && affiliateToken.trim() !== "") {
      payload.affiliate_token = affiliateToken.trim();
    }
    return fetchImpl(String(apiBase).replace(/\/$/, "") + "/v1/checkout/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        return response.json().then(
          function (body) {
            return { status: response.status, body: body || {} };
          },
          function () {
            return { status: response.status, body: {} };
          },
        );
      })
      .then(function (result) {
        var url = result.body && result.body.url;
        if (result.status === 200 && isHostedCheckoutUrl(url)) {
          return { ok: true, url: url };
        }
        return { ok: false, code: "checkout_unavailable" };
      })
      .catch(function () {
        return { ok: false, code: "checkout_unavailable" };
      });
  }

  return {
    isHostedCheckoutUrl: isHostedCheckoutUrl,
    createCheckoutLock: createCheckoutLock,
    startHostedCheckout: startHostedCheckout,
  };
});
