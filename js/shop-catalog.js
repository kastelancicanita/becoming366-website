(function () {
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

  function loadJson(path) {
    return fetch(path).then(function (response) {
      if (!response.ok) throw new Error("missing");
      return response.json();
    });
  }

  function cardFor(content, product) {
    var article = document.createElement("article");
    article.className = "shop-card";

    var image = document.createElement("img");
    image.src = content.card_image || "/images/shop/placeholder.webp";
    image.alt = content.card_image_alt || content.title;
    image.className = "shop-card-image";
    image.width = 1200;
    image.height = 900;

    var body = document.createElement("div");
    body.className = "shop-card-body";

    if (content.card_label) {
      var label = document.createElement("p");
      label.className = "shop-card-label";
      label.textContent = content.card_label;
      body.appendChild(label);
    }

    var title = document.createElement("h2");
    title.className = "shop-card-title";
    title.textContent = content.title;

    var price = document.createElement("p");
    price.className = "shop-card-price";
    price.textContent = product && product.price_eur != null ? formatPrice(product.price_eur) : "";

    var description = document.createElement("p");
    description.className = "shop-card-copy";
    description.textContent = content.short_description || "";

    var see = document.createElement("a");
    see.className = "btn btn-primary";
    see.href = content.path;
    see.textContent = "See inside";

    body.appendChild(title);
    body.appendChild(price);
    body.appendChild(description);
    body.appendChild(see);

    article.appendChild(image);
    article.appendChild(body);
    return article;
  }

  Promise.all([
    loadJson("/content/products/catalog.json"),
    loadJson("/content/products/planner_366_days_becoming_her.json"),
    loadJson("/content/products/bundle_planner_book.json"),
    loadJson("/content/products/life_you_havent_lived_yet.json"),
    loadJson("/content/products/daily_reminders_366.json"),
    loadJson("/content/products/affirmation_cards_450.json"),
    fetch(api + "/v1/shop/products")
      .then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .catch(function () {
        return { ok: false, data: null };
      }),
  ])
    .then(function (results) {
      var order = results[0].order || [];
      var contents = {};
      results.slice(1, 6).forEach(function (item) {
        contents[item.id] = item;
      });
      var prices = {};
      var live = results[6];
      if (live.ok && live.data && Array.isArray(live.data.products)) {
        live.data.products.forEach(function (product) {
          if (product && typeof product.id === "string") prices[product.id] = product;
        });
      }

      catalog.textContent = "";
      order.forEach(function (id) {
        var content = contents[id];
        if (!content) return;
        if (live.ok && !prices[id]) return;
        catalog.appendChild(cardFor(content, prices[id]));
      });

      if (!catalog.children.length && status && !checkout) {
        status.textContent = "No digital products are on sale here right now.";
      }
    })
    .catch(function () {
      if (status && !checkout) status.textContent = "The shop could not be loaded just now.";
    });
})();
