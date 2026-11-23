/**
 * The four letter designs. Used by the seal preview and, unchanged, by the
 * delivery email. This file does not contact the server.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.LvLetterDesign = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var DESIGNS = [
    { key: "timeless", label: "Timeless" },
    { key: "minimal", label: "Minimal" },
    { key: "romantic", label: "Romantic" },
    { key: "midnight", label: "Midnight" },
  ];

  var PRIVACY_COPY = {
    en: {
      whyHeading: "WHY ARE YOU RECEIVING THIS?",
      whyBody:
        "Someone who personally knows you used The Letter Vault to write a private message for future delivery.\nThe Letter Vault processed limited information about you in order to securely store and deliver that message.\nYou were not contacted beforehand because the sender chose a Surprise delivery and revealing the existence of the letter earlier would have defeated that purpose.",
      sourceHeading: "SOURCE OF YOUR INFORMATION",
      sourceWithName:
        "The information used to arrange this delivery was provided by {senderName}, who used The Letter Vault to create this future delivery for you.",
      sourceFallback:
        "The information used to arrange this delivery was provided by the person who created this Letter Vault delivery.",
      noticeLink: "Recipient Privacy Notice →",
    },
    hr: {
      whyHeading: "ZAŠTO PRIMAŠ OVO PISMO?",
      whyBody:
        "Netko tko te osobno poznaje napisao ti je privatno pismo putem The Letter Vaulta i odabrao datum njegove dostave.\nThe Letter Vault obradio je ograničene podatke o tebi kako bi sigurno pohranio i dostavio ovu poruku.\nNismo te ranije kontaktirali jer je pošiljatelj odabrao dostavu iznenađenja, a ranija obavijest otkrila bi postojanje pisma.",
      sourceHeading: "ODAKLE NAM TVOJI PODACI?",
      sourceWithName:
        "Podatke potrebne za dostavu dao nam je pošiljatelj pisma, {senderName}, putem The Letter Vaulta.",
      sourceFallback:
        "Podatke potrebne za dostavu dao nam je pošiljatelj pisma putem The Letter Vaulta.",
      noticeLink: "Obavijest o privatnosti za primatelje →",
    },
  };

  function normalizeLang(lang) {
    var value = String(lang || "")
      .trim()
      .toLowerCase();
    return value === "hr" ? "hr" : "en";
  }

  function privacyCopy(lang) {
    return PRIVACY_COPY[normalizeLang(lang)];
  }

  function escapeHtml(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function br(text) {
    return escapeHtml(text).replace(/\n/g, "<br>");
  }

  function bodyAlreadyStartsWithOpening(opening, letter) {
    var trimmed = String(letter).replace(/^\s+/, "");
    if (!trimmed) return false;
    if (trimmed === opening) return true;
    if (trimmed.slice(0, opening.length) !== opening) return false;
    return trimmed.charAt(opening.length) === "\n";
  }

  /**
   * Opening line is free text the buyer writes in full (any language).
   * Empty means no greeting. Never adds "Dear", commas, or other words.
   */
  function composeLetterText(openingLine, body) {
    var letter = String(body == null ? "" : body);
    var opening = String(openingLine == null ? "" : openingLine).trim();
    if (!opening) return letter;
    if (bodyAlreadyStartsWithOpening(opening, letter)) return letter;
    return opening + "\n\n" + letter;
  }

  function normalizeDesign(design) {
    var key = String(design || "").trim();
    for (var i = 0; i < DESIGNS.length; i++) {
      if (DESIGNS[i].key === key) return key;
    }
    return "timeless";
  }

  function formatScheduled(iso, lang) {
    if (!iso) return "";
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    var locale = normalizeLang(lang) === "hr" ? "hr-HR" : "en-US";
    var formatted = date
      .toLocaleDateString(locale, {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })
      .replace(/\.\s*$/, "")
      .replace(/\.\./g, ".");
    var prefix =
      normalizeLang(lang) === "hr" ? "Zakazano za: " : "Scheduled for: ";
    return prefix + formatted;
  }

  function sourceSentence(senderName, lang) {
    var copy = privacyCopy(lang);
    var name = String(senderName || "").trim();
    if (!name) return copy.sourceFallback;
    return copy.sourceWithName.replace("{senderName}", name);
  }

  /**
   * Recipient Privacy Notice lives at vault-root /privacy-safety/#recipient-privacy.
   * From /app/ a bare "privacy-safety/..." resolves to /app/privacy-safety (404).
   */
  function privacyNoticePathForLocation(pathname) {
    var path = String(pathname || "");
    if (/\/app(\/|$)/.test(path)) return "../privacy-safety/";
    return "privacy-safety/";
  }

  function defaultPrivacyNoticeUrl(lang, pathname) {
    var base = privacyNoticePathForLocation(
      pathname != null
        ? pathname
        : typeof window !== "undefined" && window.location
          ? window.location.pathname
          : "",
    );
    return (
      base +
      "?lang=" +
      encodeURIComponent(normalizeLang(lang)) +
      "#recipient-privacy"
    );
  }

  function intro(myself, lang) {
    var hr = normalizeLang(lang) === "hr";
    if (myself) {
      return {
        lead: hr
          ? "Jedno pismo. Sačuvano za ovaj dan."
          : "A letter. Saved for this day.",
        body: "",
      };
    }
    return {
      lead: hr
        ? "Netko je napisao ovo pismo za tebe."
        : "Someone wrote this letter for you.",
      body: "",
    };
  }

  function privacyBlock(design, senderName, noticeUrl, lang) {
    var copy = privacyCopy(lang);
    var body = br(copy.whyBody);
    var source = br(sourceSentence(senderName, lang));
    var noticeHref = escapeHtml(noticeUrl || defaultPrivacyNoticeUrl(lang));
    var whyHeading = escapeHtml(copy.whyHeading);
    var sourceHeading = escapeHtml(copy.sourceHeading);
    var noticeLink = escapeHtml(copy.noticeLink);
    if (design === "minimal") {
      return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:32px 0 0;"><tr><td height="24" style="height:24px;border-top:1px solid #e4e4e4;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>' +
        '<p style="margin:0 0 6px;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:1.35;font-weight:600;letter-spacing:0.04em;color:#6a6a6a;">' +
        whyHeading +
        "</p>" +
        '<p style="margin:0 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.55;color:#5c5c5c;">' +
        body +
        "</p>" +
        '<p style="margin:0 0 6px;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:1.35;font-weight:600;letter-spacing:0.04em;color:#6a6a6a;">' +
        sourceHeading +
        "</p>" +
        '<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.55;color:#5c5c5c;">' +
        source +
        "</p>" +
        '<p style="margin:0 0 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;"><a href="' +
        noticeHref +
        '" style="color:#5c5c5c;text-decoration:underline;">' +
        noticeLink +
        "</a></p>"
      );
    }
    if (design === "romantic") {
      return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:28px 0 16px;"><tr><td height="1" style="height:1px;border-top:1px solid #e4b7c2;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>' +
        '<p style="margin:0 0 6px;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:10px;font-weight:600;letter-spacing:0.04em;line-height:1.35;color:#a05668;">' +
        whyHeading +
        "</p>" +
        '<p style="margin:0 0 12px;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:12px;line-height:1.55;color:#7a5a60;">' +
        body +
        "</p>" +
        '<p style="margin:0 0 6px;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:10px;font-weight:600;letter-spacing:0.04em;line-height:1.35;color:#a05668;">' +
        sourceHeading +
        "</p>" +
        '<p style="margin:0 0 10px;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:12px;line-height:1.55;color:#7a5a60;">' +
        source +
        "</p>" +
        '<p style="margin:0;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:12px;line-height:1.5;"><a href="' +
        noticeHref +
        '" style="color:#a05668;text-decoration:underline;">' +
        noticeLink +
        "</a></p>"
      );
    }
    if (design === "midnight") {
      return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:28px 0 16px;"><tr>' +
        '<td align="left" width="24" style="font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:11px;line-height:1;color:#d4bc86;">&#9733;</td>' +
        '<td align="center" style="border-bottom:1px solid #8d7344;font-size:1px;line-height:1px;">&nbsp;</td>' +
        '<td align="right" width="24" style="font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:11px;line-height:1;color:#d4bc86;">&#9733;</td>' +
        "</tr></table>" +
        '<p style="margin:0 0 6px;font-family:Georgia,\'Times New Roman\',serif;font-size:10px;font-weight:600;letter-spacing:0.05em;line-height:1.35;color:#c4b8a0;">' +
        whyHeading +
        "</p>" +
        '<p style="margin:0 0 12px;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.55;color:#d4cfc4;">' +
        body +
        "</p>" +
        '<p style="margin:0 0 6px;font-family:Georgia,\'Times New Roman\',serif;font-size:10px;font-weight:600;letter-spacing:0.05em;line-height:1.35;color:#c4b8a0;">' +
        sourceHeading +
        "</p>" +
        '<p style="margin:0 0 10px;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.55;color:#d4cfc4;">' +
        source +
        "</p>" +
        '<p style="margin:0;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.5;"><a href="' +
        noticeHref +
        '" style="color:#c4b8a0;text-decoration:underline;">' +
        noticeLink +
        "</a></p>"
      );
    }
    return (
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:22px 0 16px;"><tr>' +
      '<td width="38%" valign="middle" style="border-bottom:1px solid #6b5434;font-size:1px;line-height:1px;">&nbsp;</td>' +
      '<td width="24%" align="center" valign="middle" style="font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1;color:#6b5434;padding:0 6px;">&#10022;</td>' +
      '<td width="38%" valign="middle" style="border-bottom:1px solid #6b5434;font-size:1px;line-height:1px;">&nbsp;</td>' +
      "</tr></table>" +
      '<p style="margin:0 0 6px;font-family:Georgia,\'Times New Roman\',serif;font-size:10px;font-weight:600;letter-spacing:0.06em;line-height:1.35;color:#8a7350;text-align:left;">' +
      whyHeading +
      "</p>" +
      '<p style="margin:0 0 12px;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.55;color:#6b5f4e;text-align:left;">' +
      body +
      "</p>" +
      '<p style="margin:0 0 6px;font-family:Georgia,\'Times New Roman\',serif;font-size:10px;font-weight:600;letter-spacing:0.06em;line-height:1.35;color:#8a7350;text-align:left;">' +
      sourceHeading +
      "</p>" +
      '<p style="margin:0 0 10px;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.55;color:#6b5f4e;text-align:left;">' +
      source +
      "</p>" +
      '<p style="margin:0;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.5;text-align:left;"><a href="' +
      noticeHref +
      '" style="color:#8a7350;text-decoration:underline;">' +
      noticeLink +
      "</a></p>"
    );
  }

  function letterHtml(design, text) {
    var safe = br(text);
    if (design === "minimal") {
      return (
        '<div style="margin:36px 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:1.75;color:#111111;text-align:left;">' +
        safe +
        "</div>"
      );
    }
    if (design === "romantic") {
      return (
        '<div style="margin:36px 0 8px;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:18px;line-height:1.8;color:#3c2a2a;text-align:left;">' +
        safe +
        "</div>"
      );
    }
    if (design === "midnight") {
      return (
        '<div style="margin:36px 0 8px;font-family:Georgia,\'Times New Roman\',serif;font-size:18px;line-height:1.8;color:#f7f4ee;text-align:left;">' +
        safe +
        "</div>"
      );
    }
    return (
      '<div style="margin:36px 0 8px;font-family:Georgia,\'Times New Roman\',serif;font-size:18px;line-height:1.8;color:#2c2416;text-align:left;">' +
      safe +
      "</div>"
    );
  }

  function shell(design, copy, dateLine, letter, notice) {
    var lead = escapeHtml(copy.lead || "");
    var date = escapeHtml(dateLine || "");
    var leadBlock = lead
      ? '<p style="margin:0;font-family:inherit;font-size:16px;line-height:1.45;color:inherit;text-align:center;">' +
        lead +
        "</p>"
      : "";
    var dateBlock = date
      ? '<p style="margin:10px 0 0;font-family:inherit;font-size:12px;line-height:1.45;color:inherit;text-align:center;opacity:0.9;">' +
        date +
        "</p>"
      : "";
    if (design === "minimal") {
      return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:560px;margin:0 auto;background-color:#ffffff;"><tr>' +
        '<td width="6" bgcolor="#111111" style="width:6px;background-color:#111111;font-size:1px;line-height:1px;">&nbsp;</td>' +
        '<td bgcolor="#ffffff" style="padding:28px 18px 32px 16px;background-color:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#111111;">' +
        '<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.4;font-weight:600;letter-spacing:0.14em;color:#111111;text-align:center;">THE LETTER VAULT</p>' +
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:10px auto 0;"><tr><td width="48" height="1" bgcolor="#111111" style="width:48px;height:1px;background-color:#111111;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>' +
        '<div style="margin:22px 0 0;font-family:Arial,Helvetica,sans-serif;color:#111111;">' +
        leadBlock.replace(
          'font-size:16px',
          "font-size:15px;font-weight:400;color:#222222",
        ) +
        dateBlock.replace(
          'opacity:0.9;',
          "color:#5c5c5c;opacity:1;",
        ) +
        "</div>" +
        letter +
        notice +
        '<p style="margin:20px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.4;font-weight:bold;color:#111111;text-align:center;">THE LETTER VAULT</p>' +
        '<p style="margin:4px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.4;color:#5c5c5c;text-align:center;">Becoming366</p>' +
        "</td></tr></table>"
      );
    }
    if (design === "romantic") {
      return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fbf6f1" style="width:100%;max-width:560px;margin:0 auto;background-color:#fbf6f1;">' +
        "<tr><td height=\"4\" bgcolor=\"#7a3040\" style=\"height:4px;background-color:#7a3040;font-size:1px;line-height:1px;\">&nbsp;</td></tr>" +
        "<tr><td height=\"3\" bgcolor=\"#f3d5dc\" style=\"height:3px;background-color:#f3d5dc;font-size:1px;line-height:1px;\">&nbsp;</td></tr>" +
        '<tr><td bgcolor="#fbf6f1" align="center" style="padding:22px 18px 0;background-color:#fbf6f1;text-align:center;">' +
        '<p style="margin:0;font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:14px;line-height:1;color:#e4b7c2;">&#10022;&nbsp;&nbsp;&#10022;</p>' +
        '<p style="margin:6px 0 0;font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:26px;line-height:1;color:#7a3040;">&#10047;</p>' +
        '<p style="margin:14px 0 0;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:12px;letter-spacing:0.12em;line-height:1.4;color:#7a3040;">THE LETTER VAULT</p>' +
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:10px auto 0;"><tr><td width="56" height="1" bgcolor="#e4b7c2" style="width:56px;height:1px;background-color:#e4b7c2;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>' +
        '<div style="margin:18px 0 0;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;color:#7a3040;">' +
        leadBlock.replace(
          'font-size:16px',
          "font-size:17px;font-style:italic;color:#7a3040",
        ) +
        dateBlock.replace(
          'opacity:0.9;',
          "color:#a05668;opacity:1;",
        ) +
        "</div></td></tr>" +
        '<tr><td bgcolor="#fbf6f1" style="padding:8px 20px 8px;background-color:#fbf6f1;">' +
        letter +
        "</td></tr>" +
        '<tr><td bgcolor="#fbf6f1" style="padding:8px 20px 8px;background-color:#fbf6f1;">' +
        notice +
        "</td></tr>" +
        '<tr><td bgcolor="#fbf6f1" align="center" style="padding:14px 16px 22px;background-color:#fbf6f1;text-align:center;">' +
        '<p style="margin:0 0 8px;font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:14px;line-height:1;color:#7a3040;">&#10047;</p>' +
        '<p style="margin:0;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:15px;font-style:italic;line-height:1.4;color:#7a3040;">The Letter Vault</p>' +
        '<p style="margin:4px 0 0;font-family:\'Palatino Linotype\',Palatino,\'Book Antiqua\',Georgia,serif;font-size:12px;line-height:1.4;color:#a05668;">Becoming366</p>' +
        "</td></tr>" +
        "<tr><td height=\"3\" bgcolor=\"#f3d5dc\" style=\"height:3px;background-color:#f3d5dc;font-size:1px;line-height:1px;\">&nbsp;</td></tr>" +
        "<tr><td height=\"4\" bgcolor=\"#7a3040\" style=\"height:4px;background-color:#7a3040;font-size:1px;line-height:1px;\">&nbsp;</td></tr>" +
        "</table>"
      );
    }
    if (design === "midnight") {
      return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#10243f" style="width:100%;max-width:560px;margin:0 auto;background-color:#10243f;border:1px solid #d4bc86;"><tr>' +
        '<td bgcolor="#10243f" style="padding:8px;background-color:#10243f;border:1px solid #8d7344;">' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td align="left" width="24" style="padding:10px 8px 0;font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:12px;line-height:1;color:#d4bc86;">&#9733;</td>' +
        '<td align="center" style="padding:10px 0 0;font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:11px;line-height:1;color:#d4bc86;">&#9734;&nbsp;&nbsp;&#9734;&nbsp;&nbsp;&#9734;</td>' +
        '<td align="right" width="24" style="padding:10px 8px 0;font-family:\'Segoe UI Symbol\',\'Apple Symbols\',Georgia,serif;font-size:12px;line-height:1;color:#d4bc86;">&#9733;</td>' +
        "</tr></table>" +
        '<div style="padding:12px 14px 8px;font-family:Georgia,\'Times New Roman\',serif;color:#f7f4ee;">' +
        '<p style="margin:8px 0 0;font-family:Georgia,\'Times New Roman\',serif;font-size:11px;letter-spacing:0.14em;line-height:1.4;color:#d4bc86;text-align:center;">THE LETTER VAULT</p>' +
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:10px auto 0;"><tr><td width="56" height="1" bgcolor="#8d7344" style="width:56px;height:1px;background-color:#8d7344;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>' +
        '<div style="margin:18px 0 0;color:#f7f4ee;">' +
        leadBlock.replace('font-size:16px', "font-size:16px;color:#f7f4ee") +
        dateBlock.replace(
          'opacity:0.9;',
          "color:#f0e6c8;opacity:1;",
        ) +
        "</div>" +
        letter +
        notice +
        "</div>" +
        '<div style="padding:8px 10px 14px;">' +
        '<p style="margin:16px 0 4px;font-family:Georgia,\'Times New Roman\',serif;font-size:13px;line-height:1.5;color:#f0e6c8;text-align:center;">The Letter Vault · Becoming366</p>' +
        "</div></td></tr></table>"
      );
    }
    return (
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4efe4" style="width:100%;max-width:560px;margin:0 auto;background-color:#f4efe4;"><tr>' +
      '<td bgcolor="#f4efe4" style="padding:14px 10px;background-color:#f4efe4;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f7f3ea" style="width:100%;background-color:#f7f3ea;border:2px solid #6b5434;"><tr>' +
      '<td bgcolor="#f7f3ea" style="padding:8px;background-color:#f7f3ea;border:1px solid #c4a56a;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fbf7ef" style="width:100%;background-color:#fbf7ef;border:1px solid #6b5434;"><tr>' +
      '<td bgcolor="#fbf7ef" style="padding:24px 16px 22px;background-color:#fbf7ef;font-family:Georgia,\'Times New Roman\',serif;color:#2c2416;">' +
      '<p style="margin:0;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;letter-spacing:0.12em;line-height:1.4;color:#6b5434;text-align:center;">THE LETTER VAULT</p>' +
      '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:10px auto 0;"><tr><td width="56" height="1" bgcolor="#6b5434" style="width:56px;height:1px;background-color:#6b5434;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>' +
      '<div style="margin:18px 0 0;color:#2c2416;">' +
      leadBlock.replace('font-size:16px', "font-size:16px;color:#2c2416") +
      dateBlock.replace(
        'opacity:0.9;',
        "color:#6b5434;opacity:1;",
      ) +
      "</div>" +
      letter +
      notice +
      '<p style="margin:18px 0 0;font-family:Georgia,\'Times New Roman\',serif;font-size:12px;line-height:1.5;color:#6b5434;text-align:center;">The Letter Vault · Becoming366</p>' +
      "</td></tr></table></td></tr></table></td></tr></table>"
    );
  }

  function renderPreview(input) {
    var options = input || {};
    var design = normalizeDesign(options.design);
    var lang = normalizeLang(options.lang || options.locale);
    var myself = options.myself === true;
    var text = composeLetterText(options.dear, options.body);
    var dateLine =
      typeof options.dateLine === "string"
        ? options.dateLine
        : formatScheduled(options.deliveryAt, lang);
    var notice = myself
      ? ""
      : privacyBlock(design, options.senderName, options.noticeUrl, lang);
    var defaults = intro(myself, lang);
    var copy = {
      lead:
        typeof options.lead === "string" && options.lead
          ? options.lead
          : defaults.lead,
      body: "",
    };
    return shell(design, copy, dateLine, letterHtml(design, text), notice);
  }

  return {
    DESIGNS: DESIGNS,
    DEFAULT_DESIGN: "timeless",
    escapeHtml: escapeHtml,
    composeLetterText: composeLetterText,
    normalizeDesign: normalizeDesign,
    normalizeLang: normalizeLang,
    privacyCopy: privacyCopy,
    sourceSentence: sourceSentence,
    privacyNoticePathForLocation: privacyNoticePathForLocation,
    defaultPrivacyNoticeUrl: defaultPrivacyNoticeUrl,
    renderPreview: renderPreview,
  };
});
