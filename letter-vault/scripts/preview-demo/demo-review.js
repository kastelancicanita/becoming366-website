/**
 * Letter Vault DEMO / REVIEW mode — preview Pages only.
 * Injected solely by deploy-preview-pages.mjs. Never ships in production HTML.
 * Blocks all Letter Vault API / checkout network calls when ?demo=1.
 */
(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  if (params.get("demo") !== "1") return;

  var DEMO_EMAIL = "alex@example.test";
  var DEMO_CODE = "DEMO-CODE";
  var DEMO_LETTER_ID = "LV-DEMO-0001";
  var DEMO_SESSION = "demo-vault-session";
  var DEMO_MGMT_SESSION = "demo-mgmt-session";
  var DEMO_ENTITLEMENT = "demo-entitlement-001";
  var POLICY_BODY =
    "The Letter Vault is made for private letters between people who know each other personally.\nBy continuing, you confirm that you are 18 or older and that you'll use the Vault only for private, personal and lawful communication.";
  var SURPRISE_TEXT =
    "I am sending this private letter to one person I personally know. This is a personal message, not marketing, advertising, bulk email, or unsolicited commercial outreach.";

  var scenario = (params.get("scenario") || "five").toLowerCase();
  if (
    ["five", "single", "init", "manage", "recovery", "promise"].indexOf(
      scenario,
    ) === -1
  ) {
    scenario = "five";
  }
  var jumpTarget = (params.get("jump") || "").toLowerCase();
  var showPurchaserPromise =
    jumpTarget === "promise" || scenario === "promise";

  var networkBlockedCount = 0;
  var store = null;

  function futureIso(daysAhead) {
    var d = new Date();
    d.setUTCDate(d.getUTCDate() + daysAhead);
    d.setUTCHours(12, 0, 0, 0);
    return d.toISOString();
  }

  function makeSlot(index, opts) {
    opts = opts || {};
    var sealed = opts.sealed === true;
    return {
      slot_id: "demo-slot-" + index,
      slot_index: index,
      moment_label: opts.moment_label || "Letter " + index,
      delivery_at: opts.delivery_at || futureIso(90 + index * 30),
      slot_status: sealed ? "SEALED" : "UNWRITTEN",
      recipient_context: opts.recipient_context || null,
      public_letter_id: sealed ? opts.public_letter_id || DEMO_LETTER_ID : null,
      letter_status: sealed ? "SEALED" : null,
      letter_cancelled_at: null,
      cancellable: sealed,
      delivery_email_masked: sealed ? "m***@example.test" : null,
      pending_delivery_email_masked: null,
      has_delivery_email: sealed,
      delivery_email_mode: sealed ? "surprise" : null,
      delivery_email_pending_verification: false,
      letter_body_in_response: false,
      uses_collection_delivery: opts.uses_collection_delivery === true,
    };
  }

  function capabilities() {
    return {
      surprise_delivery_email_available: true,
      surprise_delivery_feature_flag_enabled: true,
      surprise_unavailable_message: null,
      surprise_declaration_text: SURPRISE_TEXT,
    };
  }

  function privacyFields() {
    return {
      purchaser_policy_accepted: store.purchaserPolicyAccepted,
      purchaser_policy_version: "2026-09-v1",
      purchaser_policy_title: "A SMALL PROMISE BEFORE WE BEGIN",
      purchaser_policy_body: POLICY_BODY,
      minor_guardian_scopes_accepted: store.minorGuardianScopes.slice(),
      recipient_age_question: "Is this person under 18?",
      privacy_safety_path: "privacy-safety/",
    };
  }

  function resetStore(kind) {
    scenario = kind || scenario;
    store = {
      scenario: scenario,
      // Default: skip promise so review jumps land in the vault flow.
      // jump=promise / scenario=promise forces the real gate for HR/EN review.
      purchaserPolicyAccepted: !showPurchaserPromise,
      minorGuardianScopes: [],
      lettersUsed: 0,
      slots: [],
      productType: "COLLECTION",
      mechanism: "FREE_COLLECTION",
      displayTitle: "5 Letters for the Future",
      lettersAllowed: 5,
      needsCollectionInit: false,
      needsSingleSlot: false,
      needsRecipientSetup: false,
      collectionInitInProgress: false,
      collection: null,
      sealedPublicIds: {},
    };

    if (scenario === "single") {
      store.productType = "SINGLE";
      store.mechanism = "SINGLE";
      store.displayTitle = "Single letter";
      store.lettersAllowed = 1;
      store.needsSingleSlot = true;
      store.slots = [];
    } else if (scenario === "init") {
      store.productType = "COLLECTION";
      store.mechanism = "FREE_COLLECTION";
      store.displayTitle = "5 Letters for the Future";
      store.lettersAllowed = 5;
      store.needsCollectionInit = true;
      store.slots = [];
    } else if (scenario === "manage" || scenario === "recovery") {
      store.productType = "SINGLE";
      store.mechanism = "SINGLE";
      store.displayTitle = "Single letter";
      store.lettersAllowed = 1;
      store.lettersUsed = 1;
      store.slots = [
        makeSlot(1, {
          sealed: true,
          public_letter_id: DEMO_LETTER_ID,
          moment_label: "Your letter",
          recipient_context: { relationship: "A friend", name: "Jordan" },
        }),
      ];
    } else {
      // five — ready collection with open slots + one sealed for manage/cancel review
      store.lettersUsed = 1;
      store.slots = [
        makeSlot(1, {
          sealed: true,
          public_letter_id: DEMO_LETTER_ID,
          moment_label: "Letter 1",
          recipient_context: {
            relationship: "A friend",
            recipient_name: "Jordan",
          },
        }),
        makeSlot(2, { moment_label: "Letter 2" }),
        makeSlot(3, { moment_label: "Letter 3" }),
        makeSlot(4, { moment_label: "Letter 4" }),
        makeSlot(5, { moment_label: "Letter 5" }),
      ];
      store.collection = {
        collection_id: "demo-collection-1",
        collection_wide_delivery: false,
        shared_recipient_context: null,
        shared_recipient_display: null,
        needs_recipient_setup: false,
        delivery_email_masked: null,
        has_delivery_email: false,
        delivery_email_mode: null,
      };
    }
  }

  resetStore(scenario);

  function enterPayload() {
    var caps = capabilities();
    var privacy = privacyFields();
    return Object.assign(
      {
        status: "ok",
        phase: "phase7",
        vault_session_token: DEMO_SESSION,
        session_expires_at: futureIso(1),
        entitlement_id: DEMO_ENTITLEMENT,
        product_type: store.productType,
        collection_mechanism: store.mechanism,
        display_title: store.displayTitle,
        template_config: null,
        letters_allowed: store.lettersAllowed,
        letters_used: store.lettersUsed,
        letters_remaining: store.lettersAllowed - store.lettersUsed,
        needs_collection_init: store.needsCollectionInit,
        needs_single_slot: store.needsSingleSlot,
        needs_recipient_setup: store.needsRecipientSetup,
        collection_initialized: !store.needsCollectionInit && store.slots.length > 0,
        collection_init_in_progress: store.collectionInitInProgress,
        collection: store.collection,
        slots: store.slots.map(cloneSlot),
        letter_body_in_response: false,
        raw_access_code_in_response: false,
      },
      caps,
      privacy,
    );
  }

  function statePayload() {
    var caps = capabilities();
    var privacy = privacyFields();
    return Object.assign(
      {
        status: "ok",
        phase: "phase7",
        product_type: store.productType,
        collection_mechanism: store.mechanism,
        display_title: store.displayTitle,
        template_config: null,
        letters_allowed: store.lettersAllowed,
        letters_used: store.lettersUsed,
        letters_remaining: store.lettersAllowed - store.lettersUsed,
        needs_recipient_setup: store.needsRecipientSetup,
        collection_init_in_progress: store.collectionInitInProgress,
        collection: store.collection,
        slots: store.slots.map(cloneSlot),
        letter_body_in_response: false,
      },
      caps,
      privacy,
    );
  }

  function cloneSlot(s) {
    return JSON.parse(JSON.stringify(s));
  }

  function findSlot(slotId) {
    for (var i = 0; i < store.slots.length; i++) {
      if (store.slots[i].slot_id === slotId) return store.slots[i];
    }
    return null;
  }

  function parseBody(init) {
    if (!init || init.body == null) return {};
    if (typeof init.body === "string") {
      try {
        return JSON.parse(init.body);
      } catch (e) {
        return {};
      }
    }
    return {};
  }

  function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), {
      status: status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function isVaultApiUrl(url) {
    var s = String(url || "");
    if (/letter-vault-api-(staging|production)\./i.test(s)) return true;
    var base = window.LETTER_VAULT_API || "";
    if (base && s.indexOf(String(base).replace(/\/$/, "")) === 0) return true;
    return false;
  }

  function pathFromUrl(url) {
    try {
      var u = new URL(String(url), window.location.origin);
      return u.pathname + u.search;
    } catch (e) {
      return String(url || "");
    }
  }

  function handleVaultApi(url, init) {
    networkBlockedCount += 1;
    var method = ((init && init.method) || "GET").toUpperCase();
    var path = pathFromUrl(url).replace(/\/+$/, "") || "/";
    var body = parseBody(init);

    // Checkout — never redirect to Stripe
    if (path.indexOf("/v1/checkout/session") !== -1) {
      return jsonResponse(503, {
        status: "error",
        message: "Demo mode — checkout is disabled. No payment was started.",
      });
    }

    if (path.indexOf("/v1/contract-withdrawal") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        message: "Demo mode — withdrawal request was not submitted.",
      });
    }

    if (path.indexOf("/v1/vault/enter") !== -1 && method === "POST") {
      return jsonResponse(200, enterPayload());
    }

    if (path.indexOf("/v1/vault/state") !== -1) {
      return jsonResponse(200, statePayload());
    }

    if (path.indexOf("/v1/vault/privacy/accept-purchaser-policy") !== -1) {
      store.purchaserPolicyAccepted = true;
      return jsonResponse(200, Object.assign({ status: "ok" }, privacyFields(), capabilities()));
    }

    if (path.indexOf("/v1/vault/privacy/accept-minor-guardian") !== -1) {
      var scope = body.scope_key || body.relationship_scope || "collection_shared";
      if (store.minorGuardianScopes.indexOf(scope) === -1) {
        store.minorGuardianScopes.push(scope);
      }
      return jsonResponse(200, Object.assign({ status: "ok" }, privacyFields()));
    }

    if (path.indexOf("/v1/vault/single/prepare") !== -1) {
      if (store.slots.length === 0) {
        store.slots = [
          makeSlot(1, {
            moment_label: "Your letter",
            delivery_at: futureIso(365),
          }),
        ];
        store.needsSingleSlot = false;
      }
      return jsonResponse(200, {
        status: "ok",
        phase: "phase7",
        slot: cloneSlot(store.slots[0]),
      });
    }

    if (path.indexOf("/v1/vault/collection/init") !== -1 && method === "POST") {
      store.needsCollectionInit = false;
      store.collectionInitInProgress = false;
      store.slots = [1, 2, 3, 4, 5].map(function (i) {
        return makeSlot(i, { moment_label: "Letter " + i });
      });
      store.collection = {
        collection_id: "demo-collection-1",
        collection_wide_delivery: false,
        shared_recipient_context: body.shared_recipient_context || null,
        shared_recipient_display: null,
        needs_recipient_setup: false,
        delivery_email_masked: null,
        has_delivery_email: false,
        delivery_email_mode: null,
      };
      return jsonResponse(200, {
        status: "ok",
        phase: "phase7",
        collection_id: "demo-collection-1",
        collection: store.collection,
        needs_recipient_setup: false,
        slots: store.slots.map(cloneSlot),
        letter_body_in_response: false,
      });
    }

    if (path.indexOf("/v1/vault/collection/recipient-setup") !== -1) {
      store.needsRecipientSetup = false;
      if (store.collection) {
        store.collection.shared_recipient_context = body.shared_recipient_context || null;
        store.collection.needs_recipient_setup = false;
      }
      return jsonResponse(200, statePayload());
    }

    if (path.indexOf("/v1/vault/collection/recurring-preview") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        preview_slots: [
          { slot_index: 1, delivery_at: futureIso(365) },
          { slot_index: 2, delivery_at: futureIso(730) },
          { slot_index: 3, delivery_at: futureIso(1095) },
        ],
      });
    }

    if (path.indexOf("/v1/vault/collection/delivery-email") !== -1) {
      if (store.collection) {
        store.collection.has_delivery_email = true;
        store.collection.delivery_email_masked = "m***@example.test";
        store.collection.delivery_email_mode = body.delivery_email_mode || "surprise";
      }
      return jsonResponse(200, {
        status: "ok",
        message: "Demo mode — delivery email saved in this browser only.",
      });
    }

    if (path.indexOf("/v1/vault/collection/cancel-remaining") !== -1) {
      var cancelled = [];
      store.slots.forEach(function (slot) {
        if (slot.cancellable && slot.letter_status === "SEALED") {
          slot.letter_status = "CANCELLED";
          slot.cancellable = false;
          slot.letter_cancelled_at = new Date().toISOString();
          cancelled.push(slot.public_letter_id);
        }
      });
      return jsonResponse(200, {
        status: "ok",
        phase: "phase8_cancellation",
        cancelled_count: cancelled.length,
        cancelled_public_letter_ids: cancelled,
        untouched_sent_or_delivered_count: 0,
        not_cancelled_in_progress_count: 0,
        slots: store.slots.map(cloneSlot),
        letter_body_in_response: false,
      });
    }

    var slotMatch = path.match(/\/v1\/vault\/slots\/([^/]+)(\/seal)?$/);
    if (slotMatch) {
      var slotId = decodeURIComponent(slotMatch[1]);
      var isSeal = Boolean(slotMatch[2]);
      var slot = findSlot(slotId);
      if (!slot) {
        return jsonResponse(404, { status: "error", message: "Slot not available." });
      }
      if (isSeal && method === "POST") {
        var publicId = "LV-DEMO-" + String(1000 + slot.slot_index);
        slot.slot_status = "SEALED";
        slot.public_letter_id = publicId;
        slot.letter_status = "SEALED";
        slot.cancellable = true;
        if (body.delivery_at) slot.delivery_at = body.delivery_at;
        if (body.recipient_context) slot.recipient_context = body.recipient_context;
        if (body.moment_label) slot.moment_label = body.moment_label;
        store.lettersUsed = Math.min(
          store.lettersAllowed,
          store.lettersUsed + 1,
        );
        store.sealedPublicIds[publicId] = slot.slot_id;
        return jsonResponse(200, {
          status: "ok",
          phase: "phase7",
          public_letter_id: publicId,
          letter_id: "demo-letter-" + slot.slot_index,
          delivery_at: slot.delivery_at,
          letters_used: store.lettersUsed,
          letters_remaining: store.lettersAllowed - store.lettersUsed,
          delivery_email_added: false,
          letter_body_in_response: false,
          plaintext_in_response: false,
        });
      }
      if (method === "PATCH") {
        if (body.delivery_at) slot.delivery_at = body.delivery_at;
        if (body.recipient_context) slot.recipient_context = body.recipient_context;
        if (body.moment_label) slot.moment_label = body.moment_label;
        if (body.sender_display_name) {
          slot.sender_display_name = body.sender_display_name;
        }
        return jsonResponse(200, {
          status: "ok",
          slot: cloneSlot(slot),
          letter_body_in_response: false,
        });
      }
    }

    if (path.indexOf("/v1/vault/delivery-email") !== -1) {
      var lid = body.public_letter_id;
      store.slots.forEach(function (s) {
        if (s.public_letter_id === lid) {
          s.has_delivery_email = true;
          s.delivery_email_masked = "m***@example.test";
          s.delivery_email_mode = body.delivery_email_mode || "surprise";
        }
      });
      return jsonResponse(200, {
        status: "ok",
        message: "Demo mode — delivery email saved in this browser only.",
      });
    }

    if (path.indexOf("/v1/vault/letters/cancel") !== -1) {
      var cancelId = body.public_letter_id;
      store.slots.forEach(function (s) {
        if (s.public_letter_id === cancelId) {
          s.letter_status = "CANCELLED";
          s.cancellable = false;
          s.letter_cancelled_at = new Date().toISOString();
        }
      });
      return jsonResponse(200, {
        status: "ok",
        phase: "phase8_cancellation",
        already_cancelled: false,
        public_letter_id: cancelId,
        letter_status: "CANCELLED",
        cancelled_at: new Date().toISOString(),
        slots: store.slots.map(cloneSlot),
        letter_body_in_response: false,
      });
    }

    if (path.indexOf("/v1/vault/access-recovery/preview") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        purchase: {
          display_title: "5 Letters for the Future",
          product_label: "5 Letters for the Future",
          purchase_month_year: "March 2026",
          progress_label: "1 of 5 letters sealed",
        },
      });
    }

    if (path.indexOf("/v1/vault/access-recovery/request") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        message:
          "If we found a Letter Vault purchase for this email, we've sent recovery instructions.",
      });
    }

    if (path.indexOf("/v1/vault/access-recovery/complete") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        message:
          "Demo mode — no email was sent. In production a new access code would arrive by email.",
      });
    }

    if (path.indexOf("/v1/vault/support/contact") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        message: "Demo mode — support message was not sent.",
      });
    }

    // Staging management (manage sealed letter outside vault session)
    if (path.indexOf("/v1/staging/management/request") !== -1) {
      return jsonResponse(200, { status: "ok" });
    }
    if (path.indexOf("/v1/staging/management/activate") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        session_token: DEMO_MGMT_SESSION,
        public_letter_id: DEMO_LETTER_ID,
      });
    }
    if (path.indexOf("/v1/staging/management/session") !== -1) {
      return jsonResponse(
        200,
        Object.assign(
          {
            status: "ok",
            management: {
              public_letter_id: DEMO_LETTER_ID,
              scheduled_delivery_at: futureIso(120),
              delivery_email_masked: "m***@example.test",
              has_delivery_email: true,
              delivery_email_mode: "surprise",
              delivery_email_pending_verification: false,
              cancellable: true,
              letter_status: "SEALED",
            },
          },
          capabilities(),
        ),
      );
    }
    if (path.indexOf("/v1/staging/management/delivery-email") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        message: "Demo mode — delivery email saved in this browser only.",
      });
    }
    if (path.indexOf("/v1/staging/management/letters/cancel") !== -1) {
      return jsonResponse(200, {
        status: "ok",
        phase: "phase8_cancellation",
        letter_status: "CANCELLED",
        slots: store.slots.map(cloneSlot),
      });
    }

    // Safe default for any other vault/staging API path
    return jsonResponse(200, {
      status: "ok",
      message: "Demo mode — action simulated locally.",
      slots: store.slots.map(cloneSlot),
    });
  }

  var originalFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input && input.url;
    if (isVaultApiUrl(url)) {
      return Promise.resolve(handleVaultApi(url, init || {}));
    }
    return originalFetch(input, init);
  };

  window.LvDemoReview = {
    active: true,
    scenario: function () {
      return scenario;
    },
    blockedCount: function () {
      return networkBlockedCount;
    },
    reset: resetStore,
  };

  function ensureLangKept(url) {
    var u = new URL(url, window.location.origin);
    u.searchParams.set("demo", "1");
    var lang = params.get("lang") || (window.LvI18n && LvI18n.getLang && LvI18n.getLang()) || "en";
    if (!u.searchParams.get("lang")) u.searchParams.set("lang", lang);
    return u.pathname + u.search + u.hash;
  }

  var hadRecoveryToken = Boolean(params.get("recovery_token"));
  var hadManagementToken = Boolean(params.get("management_token"));

  function currentLang() {
    /* Prefer live LvI18n — initial URLSearchParams stays stale after EN↔HR switch. */
    if (window.LvI18n && typeof LvI18n.getLang === "function") {
      var live = LvI18n.getLang();
      if (live === "en" || live === "hr") return live;
    }
    try {
      var fromUrl = new URLSearchParams(window.location.search).get("lang");
      if (fromUrl === "en" || fromUrl === "hr") return fromUrl;
    } catch (e) {}
    return "en";
  }

  function goScenario(name, extra) {
    var u = new URL(window.location.href);
    u.searchParams.set("demo", "1");
    u.searchParams.set("lang", currentLang());
    u.searchParams.set("scenario", name);
    u.searchParams.delete("recovery_token");
    u.searchParams.delete("management_token");
    u.searchParams.delete("jump");
    if (extra) {
      Object.keys(extra).forEach(function (k) {
        if (extra[k] == null) u.searchParams.delete(k);
        else u.searchParams.set(k, extra[k]);
      });
    }
    try {
      sessionStorage.removeItem("lv_vault_session_v1");
    } catch (e) {}
    // Force auto-enter after reload for vault scenarios.
    u.searchParams.set("enter", "1");
    window.location.href = u.pathname + u.search;
  }

  function showVaultStepLocal(id) {
    document.querySelectorAll(".vault-step").forEach(function (s) {
      s.classList.toggle("active", s.id === id);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function pickDemoSlot() {
    var st = window.LvVaultState;
    if (!st || !st.slots || !st.slots.length) return null;
    return (
      st.slots.find(function (s) {
        return s.slot_status === "UNWRITTEN";
      }) || st.slots[0]
    );
  }

  function prepareDemoLetterState() {
    var st = window.LvVaultState;
    if (!st || !st.session) return null;
    var slot = pickDemoSlot();
    if (!slot) return null;
    st.currentSlot = slot;
    st.flowMode = st.inCollection ? "free-moment" : "single";
    st.deliveryAt = slot.delivery_at || futureIso(200);
    st.recipient = "Myself";
    st.dearLine = "Dear future me,";
    st.letterDesign = "timeless";
    st.reviewDeliveryChoice = "now";
    st.reviewDeliveryMode = "surprise";
    st.surprise_delivery_email_available = true;
    st.surprise_declaration_text = SURPRISE_TEXT;
    if (document.getElementById("letter-body")) {
      document.getElementById("letter-body").value =
        "Demo letter for translation review.";
    }
    if (document.getElementById("dear-line")) {
      document.getElementById("dear-line").value = "Dear future me,";
    }
    return slot;
  }

  function fillReviewForSeal() {
    var email = document.getElementById("review-delivery-email");
    if (email) {
      email.value = "jordan@example.test";
      email.dispatchEvent(new Event("input", { bubbles: true }));
    }
    var surprise = document.getElementById("review-mode-surprise");
    if (surprise) surprise.click();
    var decl = document.getElementById("review-surprise-declaration-check");
    if (decl) {
      decl.checked = true;
      decl.dispatchEvent(new Event("change", { bubbles: true }));
    }
    var und = document.getElementById("seal-understand");
    if (und) {
      und.checked = true;
      und.dispatchEvent(new Event("change", { bubbles: true }));
    }
    var st = window.LvVaultState;
    if (st) {
      st.reviewDeliveryMode = "surprise";
      st.reviewDeliveryChoice = "now";
    }
  }

  function demoUiLocale() {
    return currentLang() === "hr" ? "hr-HR" : "en-US";
  }

  function formatDemoSuccessDate(iso) {
    var formatted = new Date(iso || futureIso(120)).toLocaleDateString(
      demoUiLocale(),
      {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      },
    );
    return String(formatted)
      .replace(/\.\s*$/, "")
      .replace(/\.\./g, ".");
  }

  function jumpToReviewScreen() {
    if (!prepareDemoLetterState()) {
      goScenario("five", { jump: "review" });
      return;
    }
    // Land on write first so review navigation has the letter fields ready.
    showVaultStepLocal("step-write");
    var toReview = document.getElementById("btn-to-review");
    if (toReview) {
      toReview.click();
      setTimeout(fillReviewForSeal, 80);
      return;
    }
    var meta = document.getElementById("review-meta");
    if (meta) {
      var isHr = currentLang() === "hr";
      meta.innerHTML =
        '<div class="review-summary-item"><p class="review-summary-label">' +
        (isHr ? "PISMO ZA" : "LETTER FOR") +
        "</p>" +
        '<p class="review-summary-value">' +
        (isHr ? "Sebe u budućnosti" : "My future self") +
        "</p></div>" +
        '<div class="review-summary-item"><p class="review-summary-label">' +
        (isHr ? "Datum dostave" : "Delivery date") +
        "</p>" +
        '<p class="review-summary-value">' +
        formatDemoSuccessDate(window.LvVaultState.deliveryAt) +
        "</p></div>";
    }
    var deliverySection = document.getElementById("review-delivery-section");
    if (deliverySection) deliverySection.hidden = false;
    showVaultStepLocal("step-review");
    setTimeout(fillReviewForSeal, 80);
  }

  function jumpToSuccessScreen() {
    if (!window.LvVaultState || !window.LvVaultState.session) {
      goScenario("five", { jump: "success" });
      return;
    }
    var slot = pickDemoSlot() || makeSlot(1, { sealed: true });
    var dateEl = document.getElementById("success-date");
    var idEl = document.getElementById("success-letter-id");
    if (dateEl) {
      dateEl.textContent = formatDemoSuccessDate(
        slot.delivery_at || futureIso(120),
      );
    }
    if (idEl) idEl.textContent = slot.public_letter_id || DEMO_LETTER_ID;
    var ret = document.getElementById("btn-return-collection");
    if (ret) ret.hidden = !window.LvVaultState.inCollection;
    if (window.LvManage && typeof LvManage.renderSuccessDeliveryBlock === "function") {
      LvManage.renderSuccessDeliveryBlock({
        public_letter_id: idEl ? idEl.textContent : DEMO_LETTER_ID,
        has_delivery_email: true,
        delivery_email_masked: "m***@example.test",
        delivery_email_mode: "surprise",
      });
    }
    var inbox = document.querySelector("#step-success .success-inbox-note");
    if (inbox) {
      inbox.innerHTML =
        currentLang() === "hr"
          ? "Demo način<br>E-mail se ne šalje. U stvarnoj verziji potvrda pečaćenja i ID pisma stižu na e-mail s kupnje."
          : "Demo mode<br>No email is sent. In the real app, seal confirmation and Letter ID go to your purchase email.";
    }
    showVaultStepLocal("step-success");
    if (window.LvI18n && typeof LvI18n.apply === "function") {
      LvI18n.apply(document.getElementById("step-success") || document);
      // Keep the demo inbox note (LvI18n.apply would restore the production copy).
      if (inbox) {
        inbox.innerHTML =
          currentLang() === "hr"
            ? "Demo način<br>E-mail se ne šalje. U stvarnoj verziji potvrda pečaćenja i ID pisma stižu na e-mail s kupnje."
            : "Demo mode<br>No email is sent. In the real app, seal confirmation and Letter ID go to your purchase email.";
      }
    }
  }

  function runJumpIfRequested() {
    if (jumpTarget === "review") {
      jumpToReviewScreen();
      jumpTarget = "";
      return;
    }
    if (jumpTarget === "success") {
      jumpToSuccessScreen();
      jumpTarget = "";
    }
  }

  function mountChrome() {
    if (document.getElementById("lv-demo-badge")) return;

    var style = document.createElement("style");
    style.textContent =
      "#lv-demo-badge{position:fixed;top:12px;left:12px;z-index:10000;font:600 11px/1.2 'Segoe UI',system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#5c4a32;background:rgba(255,248,235,.92);border:1px solid rgba(92,74,50,.25);padding:6px 10px;border-radius:4px;pointer-events:none}" +
      "#lv-demo-panel{position:fixed;right:12px;bottom:12px;z-index:10000;max-width:min(220px,46vw);max-height:min(70vh,520px);overflow:auto;font:13px/1.35 Georgia,'Times New Roman',serif;color:#3a2f24;background:rgba(255,252,246,.96);border:1px solid rgba(92,74,50,.22);padding:12px 12px 10px;box-shadow:0 8px 24px rgba(40,30,20,.12)}" +
      "#lv-demo-panel.is-collapsed{max-height:none;overflow:visible;padding-bottom:8px}" +
      "#lv-demo-panel.is-collapsed .lv-demo-body{display:none}" +
      "#lv-demo-panel h2{margin:0;font:600 11px/1.2 'Segoe UI',system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#5c4a32;display:flex;align-items:center;justify-content:space-between;gap:8px}" +
      "#lv-demo-toggle{flex:0 0 auto;border:1px solid rgba(92,74,50,.28);background:#fffaf2;color:#3a2f24;font:600 11px/1 'Segoe UI',system-ui,sans-serif;padding:4px 7px;cursor:pointer}" +
      "#lv-demo-panel p{margin:0 0 8px;font-size:12px;opacity:.85}" +
      "#lv-demo-panel button.lv-demo-nav{display:block;width:100%;margin:0 0 6px;padding:7px 8px;border:1px solid rgba(92,74,50,.28);background:#fffaf2;color:#3a2f24;font:600 11px/1.2 'Segoe UI',system-ui,sans-serif;letter-spacing:.04em;cursor:pointer;text-align:left}" +
      "#lv-demo-panel button.lv-demo-nav:hover{background:#f3eadc}" +
      "@media (max-width:640px){#lv-demo-panel{right:8px;bottom:8px;max-width:min(200px,42vw);font-size:12px}#lv-demo-badge{top:8px;left:8px;font-size:10px}}" +
      "#lv-demo-panel button[aria-current='true']{background:#ebe0ce;border-color:rgba(92,74,50,.45)}" +
      "#lv-demo-panel .lv-demo-hint{margin-top:4px;font-size:11px;opacity:.7}";
    document.head.appendChild(style);

    var badge = document.createElement("div");
    badge.id = "lv-demo-badge";
    badge.setAttribute("aria-live", "polite");
    badge.textContent = "Demo review";
    document.body.appendChild(badge);

    var panel = document.createElement("div");
    panel.id = "lv-demo-panel";
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "Demo review controls");
    panel.innerHTML =
      "<h2>Demo review <button type=\"button\" id=\"lv-demo-toggle\" aria-expanded=\"true\" aria-controls=\"lv-demo-body\">Hide</button></h2>" +
      '<div class="lv-demo-body" id="lv-demo-body">' +
      "<p>No API · no Stripe · no email</p>" +
      '<button type="button" class="lv-demo-nav" data-demo="five">5 letters vault</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="single">Single letter</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="init">Collection setup</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="manage">Manage sealed</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="recovery">Access recovery</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="promise">Purchaser promise</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="review">Review / seal screen</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="success">Success (sealed) screen</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="emails">Email previews</button>' +
      '<button type="button" class="lv-demo-nav" data-demo="legal">Legal pages</button>' +
      '<p class="lv-demo-hint">Seal needs email + surprise/verify + checkboxes</p>' +
      "</div>";
    document.body.appendChild(panel);
    if (window.matchMedia && window.matchMedia("(max-width: 640px)").matches) {
      panel.classList.add("is-collapsed");
      var toggleInit = document.getElementById("lv-demo-toggle");
      if (toggleInit) {
        toggleInit.textContent = "Show";
        toggleInit.setAttribute("aria-expanded", "false");
      }
    }

    panel.querySelectorAll("[data-demo]").forEach(function (btn) {
      var name = btn.getAttribute("data-demo");
      if (name === scenario || name === jumpTarget) {
        btn.setAttribute("aria-current", "true");
      }
    });

    panel.addEventListener("click", function (e) {
      if (e.target && e.target.id === "lv-demo-toggle") {
        var collapsed = panel.classList.toggle("is-collapsed");
        e.target.textContent = collapsed ? "Show" : "Hide";
        e.target.setAttribute("aria-expanded", collapsed ? "false" : "true");
        return;
      }
      var btn = e.target.closest("[data-demo]");
      if (!btn) return;
      var name = btn.getAttribute("data-demo");
      if (name === "recovery") {
        goScenario("recovery", { recovery_token: "demo-recovery-token" });
        return;
      }
      if (name === "manage") {
        goScenario("manage", { management_token: "demo-mgmt-token" });
        return;
      }
      if (name === "promise") {
        goScenario("five", { jump: "promise" });
        return;
      }
      if (name === "review") {
        if (window.LvVaultState && window.LvVaultState.session) {
          jumpToReviewScreen();
        } else {
          goScenario("five", { jump: "review" });
        }
        return;
      }
      if (name === "success") {
        if (window.LvVaultState && window.LvVaultState.session) {
          jumpToSuccessScreen();
        } else {
          goScenario("five", { jump: "success" });
        }
        return;
      }
      if (name === "emails") {
        window.location.href =
          "/demo-email-previews.html?lang=" + encodeURIComponent(currentLang());
        return;
      }
      if (name === "legal") {
        window.location.href =
          "/privacy-safety/?lang=" + encodeURIComponent(currentLang());
        return;
      }
      goScenario(name, {});
    });
  }

  function prefillEntry() {
    var code = document.getElementById("access-code");
    var email = document.getElementById("purchase-email");
    if (code) code.value = DEMO_CODE;
    if (email) email.value = DEMO_EMAIL;
    var manageId = document.getElementById("manage-letter-id");
    var manageEmail = document.getElementById("manage-email");
    if (manageId) manageId.value = DEMO_LETTER_ID;
    if (manageEmail) manageEmail.value = DEMO_EMAIL;
  }

  function keepDemoInUrl() {
    try {
      var u = new URL(window.location.href);
      var lang = currentLang();
      var dirty = false;
      if (u.searchParams.get("demo") !== "1") {
        u.searchParams.set("demo", "1");
        dirty = true;
      }
      if (!u.searchParams.get("scenario")) {
        u.searchParams.set("scenario", scenario);
        dirty = true;
      }
      if (u.searchParams.get("lang") !== lang) {
        u.searchParams.set("lang", lang);
        dirty = true;
      }
      if (dirty) {
        window.history.replaceState({}, "", u.pathname + u.search + u.hash);
      }
    } catch (e) {}
  }

  function activeStepId() {
    var el = document.querySelector(".vault-step.active");
    return el ? el.id : null;
  }

  function shouldAutoEnterVault() {
    if (hadRecoveryToken || hadManagementToken) return false;
    if (scenario === "manage" || scenario === "recovery") return false;
    return scenario === "five" || scenario === "single" || scenario === "init";
  }

  var autoEnterAttempts = 0;
  var autoEnterDone = false;

  function submitDemoEntry() {
    prefillEntry();
    var form = document.getElementById("form-entry");
    if (!form) return false;
    if (typeof form.requestSubmit === "function") {
      form.requestSubmit();
    } else {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
    return true;
  }

  function autoEnterVault() {
    if (autoEnterDone || !shouldAutoEnterVault()) return;
    autoEnterAttempts += 1;
    if (!window.LvVaultState || !document.getElementById("form-entry")) {
      if (autoEnterAttempts < 40) setTimeout(autoEnterVault, 50);
      return;
    }
    // Already inside a post-entry screen (session restore race).
    var step = activeStepId();
    if (
      window.LvVaultState.session &&
      step &&
      step !== "step-landing" &&
      step !== "step-packages" &&
      step !== "step-entry"
    ) {
      autoEnterDone = true;
      return;
    }
    autoEnterDone = true;
    submitDemoEntry();
    // Confirm we left the landing/entry screens; retry once if still stuck.
    setTimeout(function () {
      var after = activeStepId();
      if (
        after === "step-landing" ||
        after === "step-packages" ||
        after === "step-entry" ||
        !after
      ) {
        autoEnterDone = false;
        if (autoEnterAttempts < 40) {
          setTimeout(autoEnterVault, 100);
        }
        return;
      }
      if (
        jumpTarget === "review" ||
        jumpTarget === "success" ||
        jumpTarget === "promise"
      ) {
        // promise: vault enter already opens the gate when accepted=false; no extra jump.
        if (jumpTarget !== "promise") {
          setTimeout(runJumpIfRequested, 100);
        }
      }
    }, 250);
  }

  function boot() {
    mountChrome();
    prefillEntry();
    keepDemoInUrl();
    setInterval(keepDemoInUrl, 1500);
    document.addEventListener("lv:langchange", function () {
      keepDemoInUrl();
      prefillEntry();
    });
    // Wait for app.js listeners, then jump into the scenario screen.
    setTimeout(autoEnterVault, 0);
    window.addEventListener("load", function () {
      setTimeout(autoEnterVault, 0);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
