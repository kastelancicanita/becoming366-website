(function () {
  var CONSENT_TEXT =
    "I want immediate access to the digital files and I understand that I lose my 14-day right of withdrawal once the download is available.";
  var catalog = document.getElementById("shop-catalog");
  var status = document.getElementById("shop-catalog-status");
  if (!catalog) return;

  var host = window.location.hostname;
  var production = host === "becoming366.com" || host === "www.becoming366.com";
  var local = host === "localhost" || host === "127.0.0.1";
  var api = production
    ? "https://letter-vault-api-production.kastelancic-anita.workers.dev"
    : local
      ? "http://127.0.0.1:8787"
      : "https://letter-vault-api-staging.kastelancic-anita.workers.dev";

  var params = new URLSearchParams(window.location.search);
  var checkout = params.get("checkout");
  if (status && checkout === "success") {
    status.textContent = "You are back from checkout. If the payment went through, the download link is on its way to your email.";
  } else if (status && checkout === "cancelled") {
    status.textContent = "Checkout was cancelled. You have not been charged.";
  }

  function formatPrice(value) {
    var amount = Number(value);
    if (!isFinite(amount)) return "";
    return "€" + amount.toFixed(2);
  }

  function startCheckout(productId, button, box) {
    if (!box.checked) return;
    button.disabled = true;
    if (status) status.textContent = "Opening checkout…";
    fetch(api + "/v1/shop/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product_id: productId,
        consent_given: true,
        consent_text: CONSENT_TEXT,
      }),
    })
      .then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || !result.data || typeof result.data.url !== "string") {
          if (status) status.textContent = "Checkout could not start. Nothing was charged.";
          button.disabled = !box.checked;
          return;
        }
        window.location.href = result.data.url;
      })
      .catch(function () {
        if (status) status.textContent = "Checkout could not start. Nothing was charged.";
        button.disabled = !box.checked;
      });
  }

  function cardFor(product) {
    var article = document.createElement("article");
    article.className = "shop-product-block";
    var wrap = document.createElement("div");
    wrap.className = "shop-featured";
    var copy = document.createElement("div");

    var label = document.createElement("p");
    label.className = "home-featured-label";
    label.textContent = product.type === "bundle" ? "Bundle" : "Digital download";

    var title = document.createElement("h2");
    title.className = "journal-editorial-title";
    title.style.marginBottom = "8px";
    title.textContent = product.name;

    var price = document.createElement("p");
    price.className = "shop-price";
    price.textContent = formatPrice(product.price_eur);

    var description = document.createElement("p");
    description.className = "home-featured-copy";
    description.textContent = product.short_description || "After payment, the download link arrives by email.";

    var consent = document.createElement("label");
    consent.className = "shop-consent";
    var box = document.createElement("input");
    box.type = "checkbox";
    var sentence = document.createElement("span");
    sentence.textContent = CONSENT_TEXT;
    consent.appendChild(box);
    consent.appendChild(sentence);

    var policyLinks = document.createElement("p");
    policyLinks.className = "shop-consent-links";
    var termsLink = document.createElement("a");
    termsLink.href = "terms.html";
    termsLink.target = "_blank";
    termsLink.rel = "noopener noreferrer";
    termsLink.textContent = "Terms";
    var refundLink = document.createElement("a");
    refundLink.href = "refund-policy.html";
    refundLink.target = "_blank";
    refundLink.rel = "noopener noreferrer";
    refundLink.textContent = "Refund Policy";
    policyLinks.appendChild(termsLink);
    policyLinks.appendChild(refundLink);

    var buy = document.createElement("button");
    buy.type = "button";
    buy.className = "btn btn-primary";
    buy.textContent = "Buy";
    buy.disabled = true;
    box.addEventListener("change", function () {
      buy.disabled = !box.checked;
    });
    buy.addEventListener("click", function () {
      startCheckout(product.id, buy, box);
    });

    copy.appendChild(label);
    copy.appendChild(title);
    copy.appendChild(price);
    copy.appendChild(description);
    copy.appendChild(consent);
    copy.appendChild(policyLinks);
    copy.appendChild(buy);

    if (product.id === "life_you_havent_lived_yet") {
      var view = document.createElement("p");
      view.className = "shop-buy-note";
      var link = document.createElement("a");
      link.className = "text-link";
      link.href = "shop/the-life-you-havent-lived-yet.html";
      link.textContent = "View the book";
      view.appendChild(link);
      copy.appendChild(view);

      var image = document.createElement("img");
      image.src = "images/shop/the-life-you-havent-lived-yet/01-cover.jpg";
      image.alt = "Cover of The Life You Haven't Lived Yet";
      image.className = "home-featured-image";
      image.width = 1200;
      image.height = 1500;
      wrap.appendChild(image);
    }

    wrap.appendChild(copy);
    article.appendChild(wrap);
    return article;
  }

  fetch(api + "/v1/shop/products")
    .then(function (response) {
      return response.json().then(function (data) {
        return { ok: response.ok, data: data };
      });
    })
    .then(function (result) {
      if (!result.ok || !result.data || !Array.isArray(result.data.products)) return;
      catalog.textContent = "";
      if (result.data.products.length === 0) {
        if (status && !checkout) status.textContent = "No digital products are on sale here right now.";
        return;
      }
      result.data.products.forEach(function (product) {
        if (!product || typeof product.id !== "string" || typeof product.name !== "string") return;
        catalog.appendChild(cardFor(product));
      });
    })
    .catch(function () {
      // Keep the book card already in the page if the catalog cannot be loaded.
    });
})();
