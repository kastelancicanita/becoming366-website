(function () {
  var status = document.getElementById("book-checkout-status");
  var button = document.getElementById("buy-book");
  if (!status || !button) return;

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

  if (!production && !sandbox) {
    button.hidden = true;
    return;
  }
  button.hidden = false;

  button.addEventListener("click", function () {
    var api = production
      ? "https://letter-vault-api-production.kastelancic-anita.workers.dev"
      : host === "localhost" || host === "127.0.0.1"
        ? "http://127.0.0.1:8787"
        : "https://letter-vault-api-staging.kastelancic-anita.workers.dev";
    var body = { product: "life_you_havent_lived_yet" };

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
          button.disabled = false;
          return;
        }
        window.location.href = result.data.url;
      })
      .catch(function () {
        status.textContent = "Checkout could not start. Nothing was charged.";
        button.disabled = false;
      });
  });
})();
