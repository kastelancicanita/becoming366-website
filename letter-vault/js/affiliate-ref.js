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
        title: "Recommendation",
        body: "You arrived from a recommendation. If you accept, we will remember it for 30 days so a purchase can be linked to the source of that recommendation. You can remove it before you buy.",
        accept: "I accept",
        decline: "I do not accept",
        close: "Close",
        remembered: "This recommendation is remembered for 30 days so a purchase can be linked to its source.",
        withdraw: "Remove recommendation",
      },
      hr: {
        title: "Preporuka",
        body: "Na ovu ste stranicu došli preko preporuke. Ako prihvatite, zapamtit ćemo je 30 dana kako bismo eventualnu kupnju mogli povezati s izvorom te preporuke. Preporuku možete ukloniti prije kupnje.",
        accept: "Prihvaćam",
        decline: "Ne prihvaćam",
        close: "Zatvori",
        remembered: "Preporuka je zapamćena 30 dana kako bi se eventualna kupnja mogla povezati s izvorom preporuke.",
        withdraw: "Ukloni preporuku",
      },
    };
    var pack = text[lang] || text.en;
    return pack[key];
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
    var note = document.createElement("p");
    note.textContent = copy(lang, "remembered");
    var remove = button(copy(lang, "withdraw"), false);
    remove.addEventListener("click", function () {
      clearCookie(doc, href);
      host.textContent = "";
    });
    host.appendChild(note);
    host.appendChild(remove);
  }

  function showSettled(host, lang, doc, href, nowMs) {
    if (readStored(doc, href, nowMs)) showRemembered(host, lang, doc, href);
    else host.textContent = "";
  }

  function mount(options) {
    var lang = options && options.lang === "hr" ? "hr" : "en";
    var host = options && options.host;
    var doc = options && options.document ? options.document : document;
    var href = pageHref();
    var nowMs = options && typeof options.nowMs === "number" ? options.nowMs : Date.now();
    if (!host || host.nodeType !== 1) return;
    var ref = currentRef();
    var existing = readStored(doc, href, nowMs);
    if (!ref) {
      if (existing) showRemembered(host, lang, doc, href);
      return;
    }
    host.textContent = "";
    var title = document.createElement("p");
    title.textContent = copy(lang, "title");
    var body = document.createElement("p");
    body.textContent = copy(lang, "body");
    var accept = button(copy(lang, "accept"), true);
    var decline = button(copy(lang, "decline"), false);
    var close = button(copy(lang, "close"), false);
    close.setAttribute("aria-label", copy(lang, "close"));
    function dismiss() {
      showSettled(host, lang, doc, href, nowMs);
    }
    decline.addEventListener("click", dismiss);
    close.addEventListener("click", dismiss);
    accept.addEventListener("click", function () {
      var request = options && options.request;
      if (typeof request !== "function") return;
      request({ choice: "accept", code: ref }).then(function (result) {
        if (result && result.stored && result.token) writeCookie(doc, href, result.token);
        showSettled(host, lang, doc, href, nowMs);
      });
    });
    host.appendChild(title);
    host.appendChild(body);
    host.appendChild(accept);
    host.appendChild(decline);
    host.appendChild(close);
    if (existing) {
      var remove = button(copy(lang, "withdraw"), false);
      remove.addEventListener("click", function () {
        clearCookie(doc, href);
        host.textContent = "";
      });
      host.appendChild(remove);
    }
  }

  root.LvAffiliateRef = {
    choiceEffect: choiceEffect,
    readToken: function (nowMs) {
      var when = typeof nowMs === "number" ? nowMs : Date.now();
      return readStored(document, pageHref(), when);
    },
    mount: mount,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
