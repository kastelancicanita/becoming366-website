export const PREVIEW_HOST = "letter-vault-phase7-preview.becoming366-website.pages.dev";
export const TERMS_VERSION = "affiliate-terms-2026-12-b";

function escapeText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function draftLanguageBody(source, lang) {
  const bodyMatch = String(source).match(/<body>([\s\S]*)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : String(source);
  const marker = "<h2>English</h2>";
  const splitAt = body.indexOf(marker);
  const croatian = splitAt >= 0 ? body.slice(0, splitAt) : body;
  const english = splitAt >= 0 ? body.slice(splitAt + marker.length) : "";
  return lang === "en" ? english : croatian;
}

export function renderDraftPage(source, lang) {
  const chosen = lang === "en" ? "en" : "hr";
  const title = chosen === "en"
    ? "DRAFT — Affiliate programme terms"
    : "NACRT — Uvjeti partnerskog programa";
  const banner = chosen === "en"
    ? "STAGING TEST. This draft is not a published contract. Acceptance on the partner dashboard records a trial only."
    : "STAGING TEST. Ovaj nacrt nije objavljeni ugovor. Prihvat na partnerskoj ploči bilježi se samo kao proba.";
  const back = chosen === "en" ? "Back to the partner dashboard" : "Natrag na partnersku ploču";
  return `<!DOCTYPE html>
<html lang="${chosen}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>${escapeText(title)}</title>
  <style>
    body { margin: 0; background: #faf7f2; color: #2a2826; font: 1rem/1.55 "DM Sans", system-ui, sans-serif; }
    main { max-width: 46rem; margin: 0 auto; padding: 1.25rem 1.25rem 4rem; }
    .banner { margin: 0 0 1.25rem; padding: 0.9rem 1rem; background: #efe4c6; border: 1px solid rgba(184, 149, 106, 0.45); border-radius: 12px; }
    h1, h2 { font-family: Georgia, serif; font-weight: 500; line-height: 1.2; }
    a { color: #2a2826; }
    a:focus-visible { outline: 2px solid #78969f; outline-offset: 2px; }
  </style>
</head>
<body>
  <main>
    <p class="banner"><strong>${escapeText(banner)}</strong><br>${chosen === "en" ? "Version" : "Inačica"} ${escapeText(TERMS_VERSION)}</p>
    <h1>${escapeText(title)}</h1>
    <p><a href="/affiliate/?lang=${chosen}">${escapeText(back)}</a></p>
    ${draftLanguageBody(source, chosen)}
  </main>
</body>
</html>`;
}
