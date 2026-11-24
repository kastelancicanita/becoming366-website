/**
 * Public entrance views, plus the existing hosted Checkout for a new purchase.
 * Buy buttons open a consent modal; Checkout does not sign the buyer in.
 * The access code still arrives by email.
 */
(function () {
  "use strict";

  var checkoutLock =
    window.LvCheckoutStart && LvCheckoutStart.createCheckoutLock
      ? LvCheckoutStart.createCheckoutLock()
      : null;

  var pendingPackageId = null;

  function showEntrance(id) {
    document.querySelectorAll(".vault-step").forEach(function (step) {
      step.classList.toggle("active", step.id === id);
    });
    if (typeof window.LvSyncVaultIntro === "function") {
      window.LvSyncVaultIntro(id);
    }
    window.scrollTo(0, 0);
  }

  function showCheckoutError(message) {
    var error =
      document.getElementById("checkout-modal-error") ||
      document.getElementById("vault-error");
    if (!error) return;
    if (!message) {
      error.hidden = true;
      error.textContent = "";
      return;
    }
    error.hidden = false;
    error.textContent = message;
  }

  function tr(message) {
    return window.LvI18n && typeof LvI18n.t === "function" ? LvI18n.t(message) : message;
  }

  function checkoutMessage(code) {
    if (code === "production_blocked") {
      return tr("Checkout is not available from this page.");
    }
    if (code === "already_starting") {
      return tr("Checkout is already opening.");
    }
    if (code === "immediate_service_required") {
      return tr(
        "Please confirm that you want The Letter Vault service to begin immediately after purchase.",
      );
    }
    return tr("We couldn't open checkout. Please try again.");
  }

  function isImmediateServiceRequested() {
    var box = document.getElementById("checkout-immediate-service");
    return !!(box && box.checked);
  }

  function setBuyButtonsDisabled(disabled) {
    document.querySelectorAll("[data-checkout-package]").forEach(function (button) {
      button.disabled = disabled;
    });
    var continueBtn = document.getElementById("checkout-modal-continue");
    if (continueBtn) continueBtn.disabled = disabled;
  }

  function getModal() {
    return document.getElementById("checkout-consent-modal");
  }

  function openCheckoutModal(packageId) {
    var modal = getModal();
    if (!modal) {
      beginCheckout(packageId);
      return;
    }
    pendingPackageId = packageId;
    var box = document.getElementById("checkout-immediate-service");
    if (box) box.checked = false;
    showCheckoutError("");
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("checkout-modal-open");
    if (box) {
      try {
        box.focus();
      } catch (error) {
        /* ignore */
      }
    }
  }

  function closeCheckoutModal() {
    var modal = getModal();
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("checkout-modal-open");
    pendingPackageId = null;
    showCheckoutError("");
  }

  function acceptedAffiliateToken() {
    try {
      var reader = window.LvAffiliateRef && window.LvAffiliateRef.readToken;
      if (typeof reader !== "function") return "";
      var value = reader();
      return typeof value === "string" ? value.trim() : "";
    } catch (error) {
      return "";
    }
  }

  function beginCheckout(packageId) {
    if (!checkoutLock || !window.LvCheckoutStart) {
      showCheckoutError(checkoutMessage("checkout_unavailable"));
      return;
    }
    if (!isImmediateServiceRequested()) {
      showCheckoutError(checkoutMessage("immediate_service_required"));
      return;
    }
    showCheckoutError("");
    checkoutLock
      .run(function () {
        setBuyButtonsDisabled(true);
        var checkoutOptions = {
          envName: window.LETTER_VAULT_UI_ENV,
          packageId: packageId,
          apiBase: window.LETTER_VAULT_API,
          fetchImpl: window.fetch.bind(window),
          immediateServiceRequested: true,
          uiLocale:
            window.LvI18n && typeof LvI18n.getLang === "function"
              ? LvI18n.getLang()
              : "en",
        };
        var acceptedToken = acceptedAffiliateToken();
        if (acceptedToken) checkoutOptions.affiliateToken = acceptedToken;
        return LvCheckoutStart.startHostedCheckout(checkoutOptions);
      })
      .then(function (result) {
        if (!result || !result.ok) {
          if (result && result.code === "already_starting") return;
          setBuyButtonsDisabled(false);
          showCheckoutError(checkoutMessage(result && result.code));
          return;
        }
        window.location.assign(result.url);
      })
      .catch(function () {
        setBuyButtonsDisabled(false);
        showCheckoutError(checkoutMessage("checkout_unavailable"));
      });
  }

  var choose = document.getElementById("btn-choose-collection");
  var enter = document.getElementById("btn-enter-vault");
  var enterFromPackages = document.getElementById("btn-packages-enter");

  if (choose) {
    choose.addEventListener("click", function () {
      showEntrance("step-packages");
    });
  }
  if (enter) {
    enter.addEventListener("click", function () {
      showEntrance("step-entry");
    });
  }
  if (enterFromPackages) {
    enterFromPackages.addEventListener("click", function () {
      showEntrance("step-entry");
    });
  }
  document.querySelectorAll("[data-entrance-back]").forEach(function (button) {
    button.addEventListener("click", function () {
      showEntrance("step-landing");
    });
  });
  document.querySelectorAll("[data-checkout-package]").forEach(function (button) {
    button.addEventListener("click", function () {
      openCheckoutModal(button.getAttribute("data-checkout-package"));
    });
  });

  var continueBtn = document.getElementById("checkout-modal-continue");
  if (continueBtn) {
    continueBtn.addEventListener("click", function () {
      if (!pendingPackageId) return;
      beginCheckout(pendingPackageId);
    });
  }
  document.getElementById("checkout-modal-backdrop")?.addEventListener(
    "click",
    closeCheckoutModal,
  );
  document.getElementById("checkout-modal-close")?.addEventListener(
    "click",
    closeCheckoutModal,
  );
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    var modal = getModal();
    if (!modal || modal.hidden) return;
    closeCheckoutModal();
  });

  if (window.location.hash === "#enter") {
    showEntrance("step-entry");
  }
})();
