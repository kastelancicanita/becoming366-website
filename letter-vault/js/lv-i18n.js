/**
 * Letter Vault locale: EN | HR switch, ?lang=, localStorage, dictionaries.
 * Does not change checkout, letters, or delivery. EN with empty HR dict = unchanged UI.
 */
(function (root) {
  "use strict";

  var STORAGE_KEY = "lv_lang";
  var SUPPORTED = { en: true, hr: true };
  var NEVER_TRANSLATE = {
    "The Letter Vault": true,
    "Becoming 366": true,
  };

  function normalize(lang) {
    var value = String(lang || "")
      .trim()
      .toLowerCase();
    return SUPPORTED[value] ? value : "en";
  }

  function readQueryLang() {
    try {
      var lang = new URLSearchParams(window.location.search || "").get("lang");
      return lang ? normalize(lang) : null;
    } catch (error) {
      return null;
    }
  }

  function readStoredLang() {
    try {
      var stored = window.localStorage.getItem(STORAGE_KEY);
      return stored ? normalize(stored) : null;
    } catch (error) {
      return null;
    }
  }

  function writeStoredLang(lang) {
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch (error) {
      /* ignore quota / private mode */
    }
  }

  function syncUrlLang(lang) {
    try {
      var url = new URL(window.location.href);
      url.searchParams.set("lang", lang);
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    } catch (error) {
      /* ignore */
    }
  }

  function dict(lang) {
    var pack = root.LV_I18N && root.LV_I18N[lang];
    return pack && typeof pack === "object" ? pack : {};
  }

  function t(key, fallback) {
    if (key == null || key === "") return fallback != null ? fallback : "";
    if (NEVER_TRANSLATE[key]) return key;
    var lang = api.getLang();
    if (lang === "en") return fallback != null ? fallback : key;
    var translated = dict("hr")[key];
    if (translated != null && String(translated) !== "") return translated;
    return fallback != null ? fallback : key;
  }

  function captureTextSource(el) {
    if (!el.hasAttribute("data-i18n-source")) {
      el.setAttribute("data-i18n-source", el.textContent || "");
    }
  }

  function applyTextElement(el, lang) {
    var key = el.getAttribute("data-i18n");
    if (!key || NEVER_TRANSLATE[key]) return;
    captureTextSource(el);
    var source = el.getAttribute("data-i18n-source") || "";
    if (lang === "en") {
      el.textContent = source;
      return;
    }
    var translated = dict("hr")[key];
    el.textContent =
      translated != null && String(translated) !== "" ? translated : source;
  }

  function applyHtmlElement(el, lang) {
    var key = el.getAttribute("data-i18n-html");
    if (!key || NEVER_TRANSLATE[key]) return;
    if (!el.hasAttribute("data-i18n-source-html")) {
      el.setAttribute("data-i18n-source-html", el.innerHTML);
    }
    var source = el.getAttribute("data-i18n-source-html") || "";
    if (lang === "en") {
      el.innerHTML = source;
      return;
    }
    var translated = dict("hr")[key];
    el.innerHTML =
      translated != null && String(translated) !== "" ? translated : source;
  }

  function applyLangHrefs(lang) {
    document.querySelectorAll("[data-lv-lang-href]").forEach(function (el) {
      var href = el.getAttribute("href");
      if (!href) return;
      try {
        /* Resolve against the current page so ../privacy-safety/ stays under /letter-vault/. */
        var url = new URL(href, window.location.href);
        url.searchParams.set("lang", lang);
        el.setAttribute(
          "href",
          url.pathname + url.search + (url.hash || ""),
        );
      } catch (error) {
        /* ignore */
      }
    });
  }

  function applyAttrElement(el, lang) {
    var spec = el.getAttribute("data-i18n-attr") || "";
    spec.split(";").forEach(function (part) {
      var trimmed = part.trim();
      if (!trimmed) return;
      var colon = trimmed.indexOf(":");
      if (colon < 1) return;
      var attr = trimmed.slice(0, colon).trim();
      var key = trimmed.slice(colon + 1).trim();
      if (!attr || !key || NEVER_TRANSLATE[key]) return;
      var sourceAttr = "data-i18n-source-" + attr;
      if (!el.hasAttribute(sourceAttr)) {
        el.setAttribute(sourceAttr, el.getAttribute(attr) || "");
      }
      var source = el.getAttribute(sourceAttr) || "";
      if (lang === "en") {
        el.setAttribute(attr, source);
        return;
      }
      var translated = dict("hr")[key];
      el.setAttribute(
        attr,
        translated != null && String(translated) !== "" ? translated : source,
      );
    });
  }

  function syncSwitcher(lang) {
    document.querySelectorAll("[data-lv-lang]").forEach(function (btn) {
      var active = btn.getAttribute("data-lv-lang") === lang;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
    });
  }

  function ensureHrFonts() {
    if (typeof document === "undefined") return;
    var existing = document.getElementById("lv-hr-fonts");
    if (api.getLang() !== "hr") {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    var link = document.createElement("link");
    link.id = "lv-hr-fonts";
    link.rel = "stylesheet";
    /* css2 serves latin-ext via unicode-range; no &subset= (breaks the URL) */
    link.href =
      "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&display=swap";
    document.head.appendChild(link);
  }

  function applyMatched(el, lang) {
    if (!el || !el.getAttribute) return;
    if (el.hasAttribute("data-i18n")) applyTextElement(el, lang);
    if (el.hasAttribute("data-i18n-html")) applyHtmlElement(el, lang);
    if (el.hasAttribute("data-i18n-attr")) applyAttrElement(el, lang);
  }

  function apply(rootEl) {
    var lang = api.getLang();
    var scope = rootEl || document;
    if (document.documentElement) {
      document.documentElement.lang = lang === "hr" ? "hr" : "en";
    }
    ensureHrFonts();
    /* Include the root itself — intro and other chrome sit outside .vault-step. */
    applyMatched(scope.nodeType === 1 ? scope : null, lang);
    scope.querySelectorAll("[data-i18n]").forEach(function (el) {
      applyTextElement(el, lang);
    });
    scope.querySelectorAll("[data-i18n-html]").forEach(function (el) {
      applyHtmlElement(el, lang);
    });
    scope.querySelectorAll("[data-i18n-attr]").forEach(function (el) {
      applyAttrElement(el, lang);
    });
    applyLangHrefs(lang);
    syncSwitcher(lang);
  }

  function setLang(lang) {
    var next = normalize(lang);
    writeStoredLang(next);
    syncUrlLang(next);
    api._lang = next;
    apply(document);
    try {
      document.dispatchEvent(
        new CustomEvent("lv:langchange", { detail: { lang: next } }),
      );
    } catch (error) {
      /* ignore */
    }
    return next;
  }

  function getLang() {
    return api._lang || "en";
  }

  function bindSwitcher(rootEl) {
    var scope = rootEl || document;
    scope.querySelectorAll("[data-lv-lang]").forEach(function (btn) {
      if (btn.getAttribute("data-lv-bound") === "1") return;
      btn.setAttribute("data-lv-bound", "1");
      btn.addEventListener("click", function () {
        setLang(btn.getAttribute("data-lv-lang"));
      });
    });
  }

  function resolveInitialLang() {
    var fromQuery = readQueryLang();
    var fromStore = readStoredLang();
    var lang = fromQuery || fromStore || "en";
    if (fromQuery) writeStoredLang(fromQuery);
    return lang;
  }

  function init() {
    var lang = resolveInitialLang();
    api._lang = lang;
    bindSwitcher(document);
    apply(document);
    /* Notify dynamic UIs (collection cards, etc.) that boot-time lang is ready.
       setLang already dispatches this; init previously did not — reload left
       English slot chrome when vault restore rendered before DOMContentLoaded. */
    try {
      document.dispatchEvent(
        new CustomEvent("lv:langchange", { detail: { lang: lang } }),
      );
    } catch (error) {
      /* ignore */
    }
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    NEVER_TRANSLATE: NEVER_TRANSLATE,
    t: t,
    getLang: getLang,
    setLang: setLang,
    apply: apply,
    bindSwitcher: bindSwitcher,
    init: init,
    /* Eager so getLang() is correct before DOMContentLoaded (session restore / demo enter). */
    _lang: resolveInitialLang(),
  };

  root.LvI18n = api;

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
