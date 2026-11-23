(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  let pendingAction = null;

  function tr(message) {
    return window.LvI18n && typeof LvI18n.t === "function" ? LvI18n.t(message) : message;
  }

  function formatCancelDate(iso) {
    if (!iso) return tr("its scheduled date");
    const locale =
      window.LvI18n && typeof LvI18n.getLang === "function" && LvI18n.getLang() === "hr"
        ? "hr-HR"
        : "en-US";
    return new Date(iso)
      .toLocaleDateString(locale, {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })
      .replace(/\.\s*$/, "")
      .replace(/\.\./g, ".");
  }

  function showCancelModal(config) {
    pendingAction = config;
    const modal = $("cancel-modal");
    const title = $("cancel-modal-title");
    const body = $("cancel-modal-body");
    const confirmBtn = $("cancel-modal-confirm");
    const keepBtn = $("cancel-modal-keep");
    if (!modal || !title || !body || !confirmBtn) return;

    title.textContent = tr(config.title);
    body.innerHTML = config.bodyHtml;
    confirmBtn.textContent = tr(config.confirmLabel || "CANCEL LETTER");
    if (keepBtn) keepBtn.textContent = tr(config.keepLabel || "KEEP LETTER");
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("cancel-modal-open");
  }

  function hideCancelModal() {
    pendingAction = null;
    const modal = $("cancel-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("cancel-modal-open");
  }

  async function vaultApi(path, body) {
    const headers = { "Content-Type": "application/json" };
    if (window.LvVaultState?.session) {
      headers["X-Letter-Vault-Session"] = window.LvVaultState.session;
    }
    const res = await fetch(window.LETTER_VAULT_API + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body || {}),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  async function managementApi(path, sessionToken) {
    const res = await fetch(window.LETTER_VAULT_API + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Letter-Vault-Management-Session": sessionToken,
      },
      body: "{}",
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  function applySlotsFromCancelResponse(json) {
    if (json.slots && window.LvVaultState) {
      window.LvVaultState.slots = json.slots;
    }
    if (window.LvVaultRefreshState) {
      return window.LvVaultRefreshState();
    }
    return Promise.resolve();
  }

  window.LvCancel = {
    formatCancelDate,

    isSlotCancelled(slot) {
      return slot?.letter_status === "CANCELLED";
    },

    isSlotCancellable(slot) {
      return Boolean(slot?.cancellable);
    },

    openCancelLetter(slot, options) {
      const publicLetterId =
        options?.publicLetterId || slot?.public_letter_id || null;
      const deliveryAt = options?.deliveryAt || slot?.delivery_at || null;
      const channel = options?.channel || "vault";
      const mgmtSession = options?.managementSession || null;

      if (!publicLetterId && channel === "vault") return;

      showCancelModal({
        title: "Do you want to cancel this letter?",
        bodyHtml:
          "<p>" +
          tr("This letter is scheduled for {date}.").replace(
            "{date}",
            "<strong>" + formatCancelDate(deliveryAt) + "</strong>",
          ) +
          "</p>" +
          "<p>" +
          tr("If you cancel it, it will not be delivered.") +
          "</p>",
        confirmLabel: "CANCEL LETTER",
        async onConfirm() {
          let res;
          if (channel === "management" && mgmtSession) {
            res = await managementApi(
              "/v1/staging/management/letters/cancel",
              mgmtSession,
            );
          } else {
            res = await vaultApi("/v1/vault/letters/cancel", {
              public_letter_id: publicLetterId,
            });
          }
          hideCancelModal();
          if (res.status !== 200 || res.json.status !== "ok") {
            const msg =
              res.json.message || "Could not cancel this letter. Please try again.";
            if (options?.onError) options.onError(msg);
            else if (window.LvVaultShowError) window.LvVaultShowError(msg);
            return;
          }
          await applySlotsFromCancelResponse(res.json);
          if (options?.onSuccess) options.onSuccess(res.json);
          else if (window.LvVaultRenderCollection) window.LvVaultRenderCollection();
        },
      });
    },

    openCancelAllRemaining(options) {
      const eligibleCount =
        options?.eligibleCount ??
        (window.LvVaultState?.slots || []).filter((s) => s.cancellable).length;
      const isHr =
        window.LvI18n && typeof LvI18n.getLang === "function" && LvI18n.getLang() === "hr";
      const countPhrase = isHr
        ? eligibleCount === 1
          ? "1 zapečaćeno pismo koje još nije poslano"
          : eligibleCount >= 5
            ? eligibleCount + " zapečaćenih pisama koja još nisu poslana"
            : eligibleCount + " zapečaćena pisma koja još nisu poslana"
        : eligibleCount === 1
          ? "1 sealed letter that has not been sent yet"
          : eligibleCount + " sealed letters that have not been sent yet";

      showCancelModal({
        title: "Cancel sealed letters only?",
        bodyHtml:
          "<p>" +
          tr("You're about to cancel {count}.").replace("{count}", countPhrase) +
          "</p>" +
          "<p>" +
          tr("Empty slots you have not written yet will stay unused. They are not cancelled.") +
          "</p>" +
          "<p>" +
          tr("Letters already sent or delivered won't be affected.") +
          "</p>" +
          "<p>" +
          tr("Cancelled letters will remain visible in your collection.") +
          "</p>",
        confirmLabel: "CANCEL SEALED LETTERS ONLY",
        keepLabel: "KEEP LETTERS",
        async onConfirm() {
          const res = await vaultApi("/v1/vault/collection/cancel-remaining", {});
          hideCancelModal();
          if (res.status !== 200 || res.json.status !== "ok") {
            const msg =
              res.json.message ||
              "Could not cancel remaining letters. Please try again.";
            if (options?.onError) options.onError(msg);
            else if (window.LvVaultShowError) window.LvVaultShowError(msg);
            return;
          }
          if (res.json.not_cancelled_in_progress_count > 0) {
            const note =
              res.json.not_cancelled_in_progress_count +
              " letter(s) could not be cancelled because delivery was already in progress.";
            if (options?.onPartial) options.onPartial(note, res.json);
          }
          await applySlotsFromCancelResponse(res.json);
          if (options?.onSuccess) options.onSuccess(res.json);
          else if (window.LvVaultRenderCollection) window.LvVaultRenderCollection();
        },
      });
    },
  };

  $("cancel-modal-backdrop")?.addEventListener("click", hideCancelModal);
  $("cancel-modal-keep")?.addEventListener("click", hideCancelModal);
  $("cancel-modal-confirm")?.addEventListener("click", async () => {
    if (pendingAction?.onConfirm) await pendingAction.onConfirm();
  });
})();
