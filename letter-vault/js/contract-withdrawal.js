/**
 * Art. 81.a-style withdrawal notice: fill → confirm → durable-medium receipt email.
 * Does not cancel letters or trigger refunds.
 */
(function () {
  "use strict";

  var form = document.getElementById("withdrawal-form");
  var err = document.getElementById("withdrawal-error");
  var ok = document.getElementById("withdrawal-success");
  var prepareBtn = document.getElementById("withdrawal-prepare");
  var confirmBtn = document.getElementById("withdrawal-confirm");
  var editBtn = document.getElementById("withdrawal-edit");
  var review = document.getElementById("withdrawal-review");
  var reviewBody = document.getElementById("withdrawal-review-body");
  var confirmCheck = document.getElementById("withdrawal-confirm-check");
  var confirmed = false;

  function tr(message) {
    return window.LvI18n && typeof LvI18n.t === "function" ? LvI18n.t(message) : message;
  }

  function showError(message) {
    if (!err) return;
    if (!message) {
      err.hidden = true;
      err.textContent = "";
      return;
    }
    err.hidden = false;
    err.textContent = message;
  }

  function showSuccess(message) {
    if (!ok) return;
    ok.hidden = !message;
    ok.textContent = message || "";
  }

  function values() {
    return {
      full_name: (document.getElementById("withdrawal-name").value || "").trim(),
      confirmation_email: (document.getElementById("withdrawal-confirm-email").value || "").trim(),
      purchase_email: (document.getElementById("withdrawal-purchase-email").value || "").trim(),
      order_reference: (document.getElementById("withdrawal-order-ref").value || "").trim(),
    };
  }

  function setReviewMode(on) {
    confirmed = on;
    review.hidden = !on;
    prepareBtn.hidden = on;
    confirmBtn.hidden = !on;
    editBtn.hidden = !on;
    if (confirmCheck) {
      confirmCheck.checked = false;
      confirmCheck.disabled = !on;
    }
    ["withdrawal-name", "withdrawal-confirm-email", "withdrawal-purchase-email", "withdrawal-order-ref"].forEach(
      function (id) {
        var el = document.getElementById(id);
        if (el) el.readOnly = on;
      },
    );
  }

  prepareBtn.addEventListener("click", function () {
    showError("");
    showSuccess("");
    var v = values();
    if (v.full_name.length < 2) {
      showError(tr("Please enter your full name."));
      return;
    }
    if (!v.confirmation_email || v.confirmation_email.indexOf("@") < 1) {
      showError(tr("Please enter a valid email address for the confirmation."));
      return;
    }
    if (!v.purchase_email || v.purchase_email.indexOf("@") < 1) {
      showError(tr("Please enter the email address used for the purchase."));
      return;
    }
    reviewBody.innerHTML =
      "<p>" +
      tr("Name:") +
      " <strong>" +
      escapeHtml(v.full_name) +
      "</strong></p>" +
      "<p>" +
      tr("Confirmation email:") +
      " <strong>" +
      escapeHtml(v.confirmation_email) +
      "</strong></p>" +
      "<p>" +
      tr("Purchase email:") +
      " <strong>" +
      escapeHtml(v.purchase_email) +
      "</strong></p>" +
      "<p>" +
      tr("Order reference:") +
      " <strong>" +
      escapeHtml(v.order_reference || tr("(not provided)")) +
      "</strong></p>";
    setReviewMode(true);
  });

  editBtn.addEventListener("click", function () {
    setReviewMode(false);
    showError("");
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (!confirmed) {
      showError(tr("Please review your details, then confirm."));
      return;
    }
    if (!confirmCheck || !confirmCheck.checked) {
      showError(
        tr(
          "Please tick the box to confirm that you are giving notice to withdraw from the contract.",
        ),
      );
      return;
    }
    showError("");
    confirmBtn.disabled = true;
    var v = values();
    var apiBase = (window.LETTER_VAULT_API || "").replace(/\/$/, "");
    fetch(apiBase + "/v1/contract-withdrawal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: v.full_name,
        confirmation_email: v.confirmation_email,
        purchase_email: v.purchase_email,
        order_reference: v.order_reference,
        confirm_withdrawal: true,
      }),
    })
      .then(function (response) {
        return response.json().then(function (body) {
          return { status: response.status, body: body || {} };
        });
      })
      .then(function (result) {
        confirmBtn.disabled = false;
        if (result.status === 200 && result.body.status === "ok") {
          showSuccess(result.body.message || "We received your notice.");
          form.hidden = true;
          return;
        }
        showError(
          (result.body && result.body.message) ||
            "We could not submit your notice. Please try again.",
        );
      })
      .catch(function () {
        confirmBtn.disabled = false;
        showError("We could not submit your notice. Please try again.");
      });
  });

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
})();
