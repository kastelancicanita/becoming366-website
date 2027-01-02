/**
 * Recommendation choice for The Letter Vault.
 * A first-party cookie is written only after an explicit accept.
 * Decline leaves an earlier acceptance in place. Withdrawal deletes it.
 */
(function (root) {
  var COOKIE = "lv_aff_token";
  var MAX_AGE = 30 * 24 * 60 * 60;
  var WINDOW_MS = MAX_AGE * 1000;

  function choiceEffect(choice) {
    return choice === "accept" ? "store" : "skip";
  }

  function pageHref() {
    try {
      return window.location.href;
    } catch (error) {
      return "";
    }
  }

  function cookiePath(href) {
    try {
      var path = new URL(href).pathname || "/";
      return path.indexOf("/letter-vault") === 0 ? "/letter-vault" : "/";
    } catch (error) {
      return "/";
    }
  }

  function currentRef() {
    try {
      return new URL(pageHref()).searchParams.get("ref");
    } catch (error) {
      return null;
    }
  }

  function decodeBase64Url(value) {
    var map = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
    if (normalized.length % 4 === 1 || /[^A-Za-z0-9+/=]/.test(normalized)) return null;
    var pad = (4 - (normalized.length % 4)) % 4;
    normalized += "====".slice(0, pad);
    var out = "";
    for (var i = 0; i < normalized.length; i += 4) {
      var a = map.indexOf(normalized.charAt(i));
      var b = map.indexOf(normalized.charAt(i + 1));
      var c = map.indexOf(normalized.charAt(i + 2));
      var d = map.indexOf(normalized.charAt(i + 3));
      if (a < 0 || b < 0) return null;
      out += String.fromCharCode((a << 2) | (b >> 4));
      if (normalized.charAt(i + 2) !== "=" && c >= 0) out += String.fromCharCode(((b & 15) << 4) | (c >> 2));
      if (normalized.charAt(i + 3) !== "=" && d >= 0 && c >= 0) {
        out += String.fromCharCode(((c & 3) << 6) | d);
      }
    }
    return out;
  }

  function issuedAt(token) {
    var part = String(token).split(".")[0];
    var json = decodeBase64Url(part);
    if (!json) return null;
    try {
      var payload = JSON.parse(json);
      return payload && payload.v === 1 && typeof payload.iat === "number" ? payload.iat : null;
    } catch (error) {
      return null;
    }
  }

  function readCookie(doc) {
    var raw = doc && typeof doc.cookie === "string" ? doc.cookie : "";
    var parts = raw.split(";");
    for (var i = 0; i < parts.length; i += 1) {
      var piece = parts[i].trim();
      var eq = piece.indexOf("=");
      if (eq <= 0 || piece.slice(0, eq) !== COOKIE) continue;
      try {
        return decodeURIComponent(piece.slice(eq + 1));
      } catch (error) {
        return "";
      }
    }
    return "";
  }

  function writeCookie(doc, href, token) {
    doc.cookie =
      COOKIE +
      "=" +
      encodeURIComponent(token) +
      "; Max-Age=" +
      String(MAX_AGE) +
      "; Path=" +
      cookiePath(href) +
      "; Secure; SameSite=Lax";
  }

  function clearCookie(doc, href) {
    doc.cookie = COOKIE + "=; Max-Age=0; Path=" + cookiePath(href) + "; Secure; SameSite=Lax";
  }

  function readStored(doc, href, nowMs) {
    var token = readCookie(doc);
    if (!token) return "";
    var iat = issuedAt(token);
    if (iat === null || nowMs - iat > WINDOW_MS) {
      clearCookie(doc, href);
      return "";
    }
    return token;
  }

  function copy(lang, key) {
    var text = {
      en: {
        title: "Partner recommendation",
        body: "You arrived through a partner recommendation. The partner may earn a commission from a purchase. If you accept, we remember the recommendation for 30 days. You can remove it before you buy.",
        accept: "I accept",
        decline: "I do not accept",
        remembered: "This partner recommendation is remembered for 30 days.",
        withdraw: "Remove recommendation",
      },
      hr: {
        title: "Partnerska preporuka",
        body: "Na ovu ste stranicu došli putem partnerske preporuke. Partner može ostvariti proviziju od kupnje. Ako prihvatite, preporuku pamtimo 30 dana. Možete je ukloniti prije kupnje.",
        accept: "Prihvaćam",
        decline: "Ne prihvaćam",
        remembered: "Partnerska preporuka je zapamćena 30 dana.",
        withdraw: "Ukloni preporuku",
      },
    };
    var pack = text[lang] || text.en;
    return pack[key];
  }

  var view = {
    lang: "en",
    title: null,
    body: null,
    accept: null,
    decline: null,
    note: null,
    remove: null,
  };

  function paint() {
    var lang = view.lang === "hr" ? "hr" : "en";
    if (view.title) view.title.textContent = copy(lang, "title");
    if (view.body) view.body.textContent = copy(lang, "body");
    if (view.accept) view.accept.textContent = copy(lang, "accept");
    if (view.decline) view.decline.textContent = copy(lang, "decline");
    if (view.note) view.note.textContent = copy(lang, "remembered");
    if (view.remove) view.remove.textContent = copy(lang, "withdraw");
  }

  function setLang(lang) {
    view.lang = lang === "hr" ? "hr" : "en";
    paint();
  }

  function button(label, primary) {
    var control = document.createElement("button");
    control.type = "button";
    control.className = primary ? "btn btn-primary" : "btn";
    control.textContent = label;
    return control;
  }

  function showRemembered(host, lang, doc, href) {
    host.textContent = "";
    view.note = null;
    view.remove = null;
    var note = document.createElement("p");
    note.textContent = copy(lang, "remembered");
    var remove = button(copy(lang, "withdraw"), false);
    view.note = note;
    view.remove = remove;
    remove.addEventListener("click", function () {
      clearCookie(doc, href);
      view.note = null;
      view.remove = null;
      host.textContent = "";
    });
    host.appendChild(note);
    host.appendChild(remove);
  }

  function showSettled(host, _lang, doc, href, nowMs) {
    var current = view.lang === "hr" ? "hr" : "en";
    if (readStored(doc, href, nowMs)) showRemembered(host, current, doc, href);
    else {
      view.note = null;
      view.remove = null;
      host.textContent = "";
    }
  }

  function openModal(lang, doc, onAccept, onDecline) {
    var overlay = document.createElement("div");
    overlay.className = "lv-aff-modal";
    var dialog = document.createElement("div");
    dialog.className = "lv-aff-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "lv-aff-title");
    dialog.setAttribute("aria-describedby", "lv-aff-body");
    dialog.tabIndex = -1;
    var title = document.createElement("h2");
    title.className = "lv-aff-title";
    title.setAttribute("id", "lv-aff-title");
    title.textContent = copy(lang, "title");
    var body = document.createElement("p");
    body.className = "lv-aff-body";
    body.setAttribute("id", "lv-aff-body");
    body.textContent = copy(lang, "body");
    var actions = document.createElement("div");
    actions.className = "lv-aff-actions";
    var accept = button(copy(lang, "accept"), true);
    var decline = button(copy(lang, "decline"), false);
    var previousOverflow = doc.body && doc.body.style ? doc.body.style.overflow : "";
    var previousFocus = doc.activeElement && doc.activeElement.focus ? doc.activeElement : null;
    var closed = false;
    function cleanup() {
      if (closed) return;
      closed = true;
      view.title = null;
      view.body = null;
      view.accept = null;
      view.decline = null;
      if (doc.removeEventListener) doc.removeEventListener("keydown", onKey);
      if (overlay.parentNode && overlay.parentNode.removeChild) overlay.parentNode.removeChild(overlay);
      if (doc.body && doc.body.style) doc.body.style.overflow = previousOverflow;
      if (previousFocus) previousFocus.focus();
    }
    function onKey(event) {
      if (!event) return;
      if (event.key === "Escape") {
        if (event.preventDefault) event.preventDefault();
        cleanup();
        onDecline();
        return;
      }
      if (event.key !== "Tab" || !event.preventDefault) return;
      var active = doc.activeElement;
      if (event.shiftKey && active === accept) {
        event.preventDefault();
        decline.focus();
      } else if (!event.shiftKey && active === decline) {
        event.preventDefault();
        accept.focus();
      }
    }
    accept.addEventListener("click", function () {
      cleanup();
      onAccept();
    });
    decline.addEventListener("click", function () {
      cleanup();
      onDecline();
    });
    view.title = title;
    view.body = body;
    view.accept = accept;
    view.decline = decline;
    actions.appendChild(accept);
    actions.appendChild(decline);
    dialog.appendChild(title);
    dialog.appendChild(body);
    dialog.appendChild(actions);
    overlay.appendChild(dialog);
    if (!doc.body || !doc.body.appendChild) return;
    if (doc.body.style) doc.body.style.overflow = "hidden";
    doc.body.appendChild(overlay);
    if (doc.addEventListener) doc.addEventListener("keydown", onKey);
    dialog.focus();
  }

  function mount(options) {
    var lang = options && options.lang === "hr" ? "hr" : "en";
    view.lang = lang;
    var host = options && options.host;
    var doc = options && options.document ? options.document : document;
    var href = pageHref();
    var nowMs = options && typeof options.nowMs === "number" ? options.nowMs : Date.now();
    if (!host || host.nodeType !== 1) return;
    var ref = currentRef();
    var existing = readStored(doc, href, nowMs);
    if (!ref) {
      if (existing) showRemembered(host, lang, doc, href);
      else host.textContent = "";
      return;
    }
    if (existing) showRemembered(host, lang, doc, href);
    else host.textContent = "";
    openModal(lang, doc, function () {
      var request = options && options.request;
      if (typeof request !== "function") return;
      request({ choice: "accept", code: ref }).then(function (result) {
        if (result && result.stored && result.token) writeCookie(doc, href, result.token);
        showSettled(host, lang, doc, href, nowMs);
      });
    }, function () {
      showSettled(host, lang, doc, href, nowMs);
    });
  }

  root.LvAffiliateRef = {
    choiceEffect: choiceEffect,
    readToken: function (nowMs) {
      var when = typeof nowMs === "number" ? nowMs : Date.now();
      return readStored(document, pageHref(), when);
    },
    mount: mount,
    setLang: setLang,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
