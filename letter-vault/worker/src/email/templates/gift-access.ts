import type { BrandedEmailContent } from "./branded-layout";

const FOOTER = "The Letter Vault · Becoming 366";
const CREAM = "#faf7f2";
const CHARCOAL = "#2a2826";
const CHARCOAL_SOFT = "#4a4744";
const GOLD = "#b8956a";
const CARD_BORDER = "#e6e4e1";
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "Arial, Helvetica, sans-serif";
const MONO = "Consolas, 'Courier New', Courier, monospace";

function escHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function entryFormUrl(vaultEntryUrl: string): string {
  const url = new URL(vaultEntryUrl);
  url.hash = "enter";
  return url.toString();
}

/**
 * Complimentary gift access — not a purchase confirmation.
 * Reuses the same visual language as the paid welcome email without refund copy.
 */
export function buildGiftAccessEmail(input: {
  accessCode: string;
  vaultEntryUrl: string;
  locale?: "en" | "hr";
}): BrandedEmailContent {
  const hr = input.locale === "hr";
  const code = escHtml(input.accessCode);
  const formUrl = entryFormUrl(input.vaultEntryUrl);
  const entryUrl = escHtml(formUrl);
  const supportEmail = "hello@becoming366.com";
  const tagline = hr
    ? "Napiši danas. Neka tvoje riječi stignu u pravom trenutku."
    : "Write today. Deliver someday.";
  const ready = hr ? "Poklonjen ti je pristup Vaultu." : "You've been gifted Vault access.";
  const confirmed = hr
    ? "Ovo je poklon — jedno The Letter Vault pismo, bez naplate. Uđi u Vault s pristupnim kodom ispod i e-mail adresom na koju je ova poruka poslana."
    : "This is a gift — one Letter Vault letter, with no charge. Enter the Vault with the access code below and the email address this message was sent to.";
  const accessLabel = hr ? "Pristupni kod" : "Access code";
  const cta = hr ? "UDI U SVOJ VAULT →" : "ENTER YOUR VAULT →";
  const store = hr
    ? "Spremi ovaj pristupni kod na sigurno. Ako poruka ne stigne ili izgubiš kod, otvori stranicu The Letter Vaulta i zatraži poništavanje pristupa za isti e-mail."
    : "Store this access code somewhere safe. If this message does not arrive, or you lose the code, open the Letter Vault page and request an access reset for this same email.";
  const note = hr
    ? "Ovo nije potvrda kupnje. Nema Stripe naplate za ovaj pristup."
    : "This is not a purchase confirmation. There is no Stripe charge for this access.";
  const questions = hr ? "Pitanja" : "Questions";
  const subject = hr
    ? "Poklonjen ti je pristup The Letter Vaultu"
    : "You've been gifted Letter Vault access";

  const text = [
    "The Letter Vault",
    tagline,
    "",
    ready,
    "",
    confirmed,
    "",
    accessLabel,
    input.accessCode,
    "",
    cta,
    formUrl,
    "",
    store,
    "",
    note,
    `${questions}: ${supportEmail}`,
    "",
    FOOTER,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="${hr ? "hr" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:${CREAM};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${CREAM}" style="background-color:${CREAM};margin:0;padding:0;">
  <tr>
    <td align="center" style="padding:28px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
        <tr>
          <td align="center" style="padding:0 8px 22px;font-family:${SERIF};font-size:36px;line-height:1.15;font-weight:normal;letter-spacing:0.02em;color:${CHARCOAL};">
            The Letter Vault
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:0 8px 28px;font-family:${SERIF};font-size:22px;line-height:1.35;font-style:italic;color:${GOLD};">
            ${escHtml(tagline)}
          </td>
        </tr>
        <tr>
          <td bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid ${CARD_BORDER};border-radius:12px;padding:28px 24px;">
            <h1 style="margin:0 0 12px;font-family:${SERIF};font-size:28px;line-height:1.25;font-weight:normal;color:${CHARCOAL};">${escHtml(ready)}</h1>
            <p style="margin:0 0 18px;font-family:${SANS};font-size:16px;line-height:1.6;color:${CHARCOAL_SOFT};">${escHtml(confirmed)}</p>
            <p style="margin:0 0 8px;font-family:${SANS};font-size:12px;line-height:1.4;letter-spacing:0.08em;text-transform:uppercase;color:${CHARCOAL_SOFT};">${escHtml(accessLabel)}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td align="center" bgcolor="${CREAM}" style="background-color:${CREAM};border:1px solid ${GOLD};border-radius:12px;padding:16px 12px;font-family:${MONO};font-size:20px;line-height:1.45;letter-spacing:0.03em;color:${CHARCOAL};word-break:break-all;">
                  ${code}
                </td>
              </tr>
            </table>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;">
              <tr>
                <td align="center" bgcolor="${CHARCOAL}" style="background-color:${CHARCOAL};border-radius:999px;">
                  <a href="${entryUrl}" target="_blank" style="display:inline-block;padding:16px 28px;font-family:${SANS};font-size:14px;line-height:1.2;font-weight:bold;letter-spacing:0.04em;color:#ffffff;text-decoration:none;border-radius:999px;">${escHtml(cta)}</a>
                </td>
              </tr>
            </table>
            <p style="margin:22px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">${escHtml(store)}</p>
            <p style="margin:16px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">${escHtml(note)}</p>
            <p style="margin:12px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">${escHtml(questions)}: <a href="mailto:${escHtml(supportEmail)}" style="color:${GOLD};">${escHtml(supportEmail)}</a></p>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:18px 8px 0;font-family:${SANS};font-size:12px;line-height:1.5;color:${CHARCOAL_SOFT};">
            ${escHtml(FOOTER)}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject, text, html };
}
