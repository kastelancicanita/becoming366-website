(function () {
  var CONSENT_TEXT =
    "I want immediate access to the digital files and I understand that I lose my 14-day right of withdrawal once the download is available.";

  var titleEl = document.getElementById("product-title");
  var subtitleEl = document.getElementById("product-subtitle");
  var imageEl = document.getElementById("product-hero-image");
  var thumbsEl = document.getElementById("product-thumbs");
  var priceEl = document.getElementById("product-price");
  var highlightsEl = document.getElementById("product-highlights");
  var offerEl = document.getElementById("product-bundle-offer");
  var whatEl = document.getElementById("product-what");
  var insideEl = document.getElementById("product-inside");
  var whoEl = document.getElementById("product-who");
  var detailsEl = document.getElementById("product-details");
  var faqEl = document.getElementById("product-faq");
  var status = document.getElementById("product-checkout-status");
  var button = document.getElementById("product-buy");
  var consent = document.getElementById("product-consent");
  var links = document.getElementById("product-consent-links");
  var box = document.getElementById("product-consent-box");
  if (!titleEl || !button || !box) return;

  var path = window.location.pathname.replace(/\/+$/, "").replace(/\.html$/, "");
  var slug = path.split("/").pop();
  var productId = slug;
  if (slug === "the-life-you-havent-lived-yet") productId = "life_you_havent_lived_yet";

  var host = window.location.hostname;
  var production = host === "becoming366.com" || host === "www.becoming366.com";
  var sandbox =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "book-sandbox.becoming366-website.pages.dev";
  var api = production
    ? "https://letter-vault-api-production.kastelancic-anita.workers.dev"
    : host === "localhost" || host === "127.0.0.1"
      ? "http://127.0.0.1:8787"
      : "https://letter-vault-api-staging.kastelancic-anita.workers.dev";

  var compareAtEur = null;
  var params = new URLSearchParams(window.location.search);
  var checkout = params.get("checkout");
  if (checkout === "success") {
    status.textContent = "You are back from checkout. If the payment went through, the download link is on its way to your email.";
  } else if (checkout === "cancelled") {
    status.textContent = "Checkout was cancelled. You have not been charged.";
  }

  function formatPrice(value) {
    var amount = Number(value);
    if (!isFinite(amount)) return "";
    return "€" + amount.toFixed(2);
  }

  function renderPrice(price, compareAt) {
    if (!priceEl) return;
    var formatted = formatPrice(price);
    priceEl.textContent = "";
    if (!formatted) return;
    priceEl.appendChild(document.createTextNode(formatted));
    var compare = formatPrice(compareAt);
    if (compare && compare !== formatted) {
      var was = document.createElement("span");
      was.className = "shop-price-compare";
      was.textContent = compare;
      priceEl.appendChild(was);
    }
  }

  function syncBuy() {
    button.disabled = !box.checked;
  }

  function showImage(item, title) {
    imageEl.src = item.src || "/images/shop/placeholder.webp";
    imageEl.alt = item.alt || title;
  }

  if (!production && !sandbox) {
    button.hidden = true;
    consent.hidden = true;
    if (links) links.hidden = true;
  } else {
    button.hidden = false;
    consent.hidden = false;
    if (links) links.hidden = false;
    box.checked = false;
    syncBuy();
    box.addEventListener("change", syncBuy);
  }

  button.addEventListener("click", function () {
    if (!box.checked) return;
    button.disabled = true;
    status.textContent = "Opening checkout…";
    var checkoutPath = productId === "life_you_havent_lived_yet" ? "/v1/shop/book/checkout" : "/v1/shop/checkout";
    var checkoutBody =
      productId === "life_you_havent_lived_yet"
        ? { product: "life_you_havent_lived_yet", consent_given: true, consent_text: CONSENT_TEXT }
        : { product_id: productId, consent_given: true, consent_text: CONSENT_TEXT };
    fetch(api + checkoutPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(checkoutBody),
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

  fetch("/content/products/" + productId + ".json")
    .then(function (response) {
      if (!response.ok) throw new Error("missing");
      return response.json();
    })
    .then(function (content) {
      document.title = content.title + " — Becoming 366";
      titleEl.textContent = content.title;
      compareAtEur = content.compare_at_eur;
      renderPrice(content.price_eur, compareAtEur);
      subtitleEl.textContent = content.subtitle || "";
      whatEl.textContent = content.what_it_is || "";
      whoEl.textContent = content.who_its_for || "";
      detailsEl.textContent = content.details || "";
      if (content.show_bundle_offer) offerEl.hidden = false;
      else offerEl.hidden = true;

      var images = Array.isArray(content.images) ? content.images : [];
      var hero = images[0] || { src: content.card_image, alt: content.card_image_alt || content.title };
      showImage(hero, content.title);

      if (thumbsEl) {
        thumbsEl.textContent = "";
        if (images.length > 1) {
          images.forEach(function (item, index) {
            if (!item || typeof item.src !== "string" || !item.src) return;
            var thumb = document.createElement("button");
            thumb.type = "button";
            thumb.className = "shop-thumb" + (index === 0 ? " is-active" : "");
            thumb.setAttribute("aria-label", item.alt || content.title);
            var img = document.createElement("img");
            img.alt = "";
            img.addEventListener("error", function () {
              thumb.remove();
              if (!thumbsEl.children.length) thumbsEl.textContent = "";
            });
            img.addEventListener("load", function () {
              if (!img.naturalWidth || !img.naturalHeight) thumb.remove();
            });
            img.src = item.src;
            thumb.appendChild(img);
            thumb.addEventListener("click", function () {
              showImage(item, content.title);
              Array.prototype.forEach.call(thumbsEl.children, function (node) {
                node.classList.remove("is-active");
              });
              thumb.classList.add("is-active");
            });
            thumbsEl.appendChild(thumb);
          });
        }
      }

      highlightsEl.textContent = "";
      (content.whats_inside || []).slice(0, 3).forEach(function (item) {
        var li = document.createElement("li");
        li.textContent = item;
        highlightsEl.appendChild(li);
      });

      insideEl.textContent = "";
      (content.whats_inside || []).forEach(function (item) {
        var li = document.createElement("li");
        li.textContent = item;
        insideEl.appendChild(li);
      });

      faqEl.textContent = "";
      (content.faq || []).forEach(function (item) {
        var wrap = document.createElement("div");
        wrap.className = "shop-faq-item";
        var q = document.createElement("h3");
        q.textContent = item.q;
        var a = document.createElement("p");
        a.textContent = item.a;
        wrap.appendChild(q);
        wrap.appendChild(a);
        faqEl.appendChild(wrap);
      });

      return fetch(api + "/v1/shop/products").then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      });
    })
    .then(function (result) {
      if (!result || !result.ok || !result.data || !Array.isArray(result.data.products)) return;
      var match = result.data.products.filter(function (product) {
        return product && product.id === productId;
      })[0];
      if (match && match.price_eur != null) renderPrice(match.price_eur, compareAtEur);
    })
    .catch(function () {
      status.textContent = "This product page could not be loaded just now.";
    });
})();
