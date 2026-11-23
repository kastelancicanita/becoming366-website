(function () {
  "use strict";

  const SUPPORT_STEPS = [
    "step-entry",
    "step-collection",
    "step-write",
    "step-review",
    "step-success",
    "step-manage-entry",
    "step-manage-delivery",
    "step-manage-done",
    "step-manage-sent",
  ];

  const MESSAGE_MAX = 2000;
  let currentScreen = "step-entry";

  const $ = (id) => document.getElementById(id);

  function tr(message) {
    return window.LvI18n && typeof LvI18n.t === "function" ? LvI18n.t(message) : message;
  }

  function formatSupportNumber(n) {
    const raw = String(Math.max(0, Number(n) || 0));
    const useHr =
      window.LvI18n && typeof LvI18n.getLang === "function" && LvI18n.getLang() === "hr";
    const sep = useHr ? "." : ",";
    return raw.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }

  function refreshSupportCounter() {
    const ta = $("support-message");
    const countEl = $("support-message-count");
    const maxEl = $("support-message-max");
    if (countEl) {
      countEl.textContent = formatSupportNumber(ta ? ta.value.length : 0);
    }
    if (maxEl) {
      maxEl.textContent = formatSupportNumber(MESSAGE_MAX);
    }
  }

  function applySupportI18n() {
    const modal = $("support-modal");
    if (window.LvI18n && typeof LvI18n.apply === "function") {
      LvI18n.apply(modal || document);
    }
    refreshSupportCounter();
  }

  function activeVaultScreen() {
    const active = document.querySelector(".vault-step.active");
    return active?.id || currentScreen;
  }

  function isDemoPlaceholderEmail(email) {
    if (!window.LvDemoReview || !window.LvDemoReview.active) return false;
    return String(email || "")
      .trim()
      .toLowerCase() === "alex@example.test";
  }

  function prefillEmail() {
    const field = $("support-email");
    if (!field || field.value.trim()) return;
    const state = window.LvVaultState;
    if (state?.purchaserEmail && !isDemoPlaceholderEmail(state.purchaserEmail)) {
      field.value = state.purchaserEmail;
      return;
    }
    // Demo entry fields may hold alex@example.test — leave empty so the placeholder shows.
    if (window.LvDemoReview && window.LvDemoReview.active) return;
    const purchase = $("purchase-email")?.value.trim();
    if (purchase && !isDemoPlaceholderEmail(purchase)) {
      field.value = purchase;
      return;
    }
    const manage = $("manage-email")?.value.trim();
    if (manage && !isDemoPlaceholderEmail(manage)) field.value = manage;
  }

  function publicLetterHint() {
    const state = window.LvVaultState;
    if (state?.currentSlot?.public_letter_id) {
      return state.currentSlot.public_letter_id;
    }
    const successId = $("success-letter-id")?.textContent?.trim();
    if (successId && successId.startsWith("LV-")) return successId;
    return null;
  }

  function showSupportView(view) {
    $("support-form-view")?.classList.toggle("hidden", view !== "form");
    $("support-success-view")?.classList.toggle("hidden", view !== "success");
    $("support-error-view")?.classList.toggle("hidden", view !== "error");
  }

  function openModal() {
    currentScreen = activeVaultScreen();
    prefillEmail();
    if ($("support-message")) $("support-message").value = "";
    if ($("support-form-error")) $("support-form-error").hidden = true;
    showSupportView("form");
    applySupportI18n();
    $("support-modal")?.classList.add("open");
    $("support-modal")?.setAttribute("aria-hidden", "false");
    document.body.classList.add("support-modal-open");
    setTimeout(() => $("support-email")?.focus(), 50);
  }

  function closeModal() {
    $("support-modal")?.classList.remove("open");
    $("support-modal")?.setAttribute("aria-hidden", "true");
    document.body.classList.remove("support-modal-open");
  }

  async function submitSupport() {
    const email = $("support-email")?.value.trim();
    const message = $("support-message")?.value.trim();
    const errEl = $("support-form-error");
    const btn = $("support-send-btn");

    if (!email) {
      errEl.textContent = tr("Please enter your email address.");
      errEl.hidden = false;
      return;
    }
    if (!message || message.length < 10) {
      errEl.textContent = tr("Please tell us a little more so we can help.");
      errEl.hidden = false;
      return;
    }
    if (message.length > MESSAGE_MAX) {
      errEl.textContent = tr("Your message is too long. Please shorten it and try again.");
      errEl.hidden = false;
      return;
    }

    errEl.hidden = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = tr("SENDING…");
    }

    const headers = { "Content-Type": "application/json" };
    if (window.LvVaultState?.session) {
      headers["X-Letter-Vault-Session"] = window.LvVaultState.session;
    }
    const mgmtSession = window.LvManage?.getSession?.();
    if (mgmtSession) {
      headers["X-Letter-Vault-Management-Session"] = mgmtSession;
    }

    const payload = {
      customer_email: email,
      message: message,
      vault_screen: currentScreen,
    };
    const hint = publicLetterHint();
    if (hint) payload.public_letter_id = hint;

    try {
      const res = await fetch(window.LETTER_VAULT_API + "/v1/vault/support/contact", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 200 && json.status === "ok") {
        showSupportView("success");
      } else {
        showSupportView("error");
      }
    } catch {
      showSupportView("error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = tr("SEND MESSAGE →");
      }
    }
  }

  function injectSupportLinks() {
    const label = tr("NEED HELP? CONTACT US →");
    SUPPORT_STEPS.forEach(function (stepId) {
      const step = $(stepId);
      if (!step) return;
      const existing = step.querySelector(".vault-support-footer .vault-support-open");
      if (existing) {
        existing.textContent = label;
        return;
      }
      const footer = document.createElement("p");
      footer.className = "vault-footer vault-support-footer";
      footer.innerHTML =
        '<button type="button" class="link-btn vault-support-open">' +
        label +
        "</button>";
      step.appendChild(footer);
    });
  }

  function init() {
    injectSupportLinks();

    document.addEventListener("click", function (e) {
      const openBtn = e.target.closest(".vault-support-open");
      if (openBtn) {
        e.preventDefault();
        openModal();
        return;
      }
      if (e.target.matches("[data-support-close]")) {
        e.preventDefault();
        closeModal();
      }
      if (e.target.id === "support-modal-backdrop") {
        closeModal();
      }
    });

    $("support-send-btn")?.addEventListener("click", submitSupport);
    $("support-message")?.addEventListener("input", refreshSupportCounter);

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && $("support-modal")?.classList.contains("open")) {
        closeModal();
      }
    });

    document.addEventListener("lv:langchange", function () {
      injectSupportLinks();
      if ($("support-modal")?.classList.contains("open")) {
        applySupportI18n();
      } else {
        refreshSupportCounter();
      }
    });

    refreshSupportCounter();
  }

  window.LvSupport = {
    open: openModal,
    close: closeModal,
    init: init,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
