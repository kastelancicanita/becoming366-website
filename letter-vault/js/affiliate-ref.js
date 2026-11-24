/**
 * Referral choice for The Letter Vault.
 * Storage happens only after the visitor chooses accept.
 * Without ?ref= this script does not change the page.
 */
(function (root) {
  var STORAGE_KEY = "lv_aff_token";

  function choiceEffect(choice) {
    return choice === "accept" ? "store" : "skip";
  }

  function rememberChoice(storage, choice, token) {
    if (choiceEffect(choice) !== "store") {
      storage.removeItem(STORAGE_KEY);
      return "skip";
    }
    storage.setItem(STORAGE_KEY, token);
    return "store";
  }

  function currentRef() {
    try {
      return new URL(window.location.href).searchParams.get("ref");
    } catch (error) {
      return null;
    }
  }

  function copy(lang, key) {
    var text = {
      en: {
        title: "Partner recommendation",
        body: "This page was opened from a partner link. Do you want this purchase linked to that recommendation?",
        accept: "Yes, link this purchase",
        decline: "No, continue without it",
        close: "Close",
      },
      hr: {
        title: "Preporuka partnera",
        body: "Ova je stranica otvorena preko partnerske poveznice. Želite li da se kupnja poveže s tom preporukom?",
        accept: "Da, poveži kupnju",
        decline: "Ne, nastavi bez povezivanja",
        close: "Zatvori",
      },
    };
    var pack = text[lang] || text.en;
    return pack[key];
  }

  function mount(options) {
    var ref = currentRef();
    if (!ref) return;
    var lang = options && options.lang === "hr" ? "hr" : "en";
    var storage = options && options.storage ? options.storage : window.sessionStorage;
    var request = options && options.request;
    var host = options && options.host;
    if (!host || host.nodeType !== 1) return;
    host.textContent = "";
    var title = document.createElement("p");
    title.textContent = copy(lang, "title");
    var body = document.createElement("p");
    body.textContent = copy(lang, "body");
    var accept = document.createElement("button");
    accept.type = "button";
    accept.className = "btn btn-primary";
    accept.textContent = copy(lang, "accept");
    var decline = document.createElement("button");
    decline.type = "button";
    decline.className = "btn";
    decline.textContent = copy(lang, "decline");
    var close = document.createElement("button");
    close.type = "button";
    close.className = "btn";
    close.setAttribute("aria-label", copy(lang, "close"));
    close.textContent = copy(lang, "close");
    function dismiss() {
      rememberChoice(storage, "decline");
      host.textContent = "";
    }
    decline.addEventListener("click", dismiss);
    close.addEventListener("click", dismiss);
    accept.addEventListener("click", function () {
      if (typeof request !== "function") return;
      request({ choice: "accept", code: ref }).then(function (result) {
        if (result && result.stored && result.token) {
          rememberChoice(storage, "accept", result.token);
        } else {
          rememberChoice(storage, "decline");
        }
        host.textContent = "";
      });
    });
    host.appendChild(title);
    host.appendChild(body);
    host.appendChild(accept);
    host.appendChild(decline);
    host.appendChild(close);
  }

  root.LvAffiliateRef = {
    choiceEffect: choiceEffect,
    rememberChoice: rememberChoice,
    mount: mount,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
