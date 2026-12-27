(function () {
  var CONSENT_TEXT =
    "I want immediate access to the digital files and I understand that I lose my 14-day right of withdrawal once the download is available.";
  var status = document.getElementById("book-checkout-status");
  var button = document.getElementById("buy-book");
  var consent = document.getElementById("book-consent");
  var links = document.getElementById("book-consent-links");
  var box = document.getElementById("book-consent-box");
  if (!status || !button || !consent || !box) return;

  var params = new URLSearchParams(window.location.search);
  var host = window.location.hostname;
  var production = host === "becoming366.com" || host === "www.becoming366.com";
  var sandbox = host === "localhost" || host === "127.0.0.1" || host === "book-sandbox.becoming366-website.pages.dev";

  var checkout = params.get("checkout");
  if (checkout === "success") {
    status.textContent = "You are back from checkout. If the payment went through, the download link is on its way to your email.";
  } else if (checkout === "cancelled") {
    status.textContent = "Checkout was cancelled. You have not been charged.";
  }

  function syncBuy() {
    button.disabled = !box.checked;
  }

  if (!production && !sandbox) {
    button.hidden = true;
    consent.hidden = true;
    if (links) links.hidden = true;
    return;
  }
  button.hidden = false;
  consent.hidden = false;
  if (links) links.hidden = false;
  box.checked = false;
  syncBuy();
  box.addEventListener("change", syncBuy);

  button.addEventListener("click", function () {
    if (!box.checked) return;
    var api = production
      ? "https://letter-vault-api-production.kastelancic-anita.workers.dev"
      : host === "localhost" || host === "127.0.0.1"
        ? "http://127.0.0.1:8787"
        : "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
    var body = {
      product: "life_you_havent_lived_yet",
      consent_given: true,
      consent_text: CONSENT_TEXT,
    };

    button.disabled = true;
    status.textContent = "Opening checkout…";
    fetch(api + "/v1/shop/book/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.data || typeof result.data.url !== "string") {
          status.textContent = "Checkout could not start. Nothing was charged.";
          syncBuy();
          return;
        }
        window.location.href = result.data.url;
      })
      .catch(function () {
        status.textContent = "Checkout could not start. Nothing was charged.";
        syncBuy();
      });
  });
})();
