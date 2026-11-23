import { letterVaultLegalUrls } from "../../lib/letter-vault-public-url";
import type { BrandedEmailContent } from "./branded-layout";

const FOOTER = "The Letter Vault · Becoming 366";

/**
 * Colors and type from letter-vault/css/vault.css.
 * Email clients rarely load Cormorant, DM Sans, or Great Vibes, so each stack
 * keeps a widely installed fallback.
 */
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

/** Opens the existing access-code form. The access code stays in the message body. */
function welcomeEntryFormUrl(vaultEntryUrl: string): string {
  const url = new URL(vaultEntryUrl);
  url.hash = "enter";
  return url.toString();
}

/**
 * Purchase welcome. Contains the access code, the vault entry URL, and a short
 * instruction. No letter body. The access code is plain text so it can be copied.
 */
export function buildWelcomeAccessEmail(input: {
  accessCode: string;
  vaultEntryUrl: string;
  /** UI language from checkout; defaults to English. */
  locale?: "en" | "hr";
}): BrandedEmailContent {
  const hr = input.locale === "hr";
  const code = escHtml(input.accessCode);
  const entryFormUrl = welcomeEntryFormUrl(input.vaultEntryUrl);
  const entryUrl = escHtml(entryFormUrl);
  const { termsUrl, refundUrl, privacySafetyUrl, withdrawalUrl } =
    letterVaultLegalUrls(input.vaultEntryUrl, input.locale);
  const supportEmail = "hello@becoming366.com";
  const tagline = hr
    ? "Napiši danas. Neka tvoje riječi stignu u pravom trenutku."
    : "Write today. Deliver someday.";
  const ready = hr ? "Tvoj Vault je spreman." : "Your Vault is ready.";
  const confirmed = hr
    ? "Kupnja je potvrđena. Uđi u Vault s pristupnim kodom ispod i e-mail adresom na koju je ova poruka poslana."
    : "Your purchase is confirmed. Enter the Vault with the access code below and the email address this message was sent to.";
  const accessLabel = hr ? "Pristupni kod" : "Access code";
  const cta = hr ? "UDI U SVOJ VAULT →" : "ENTER YOUR VAULT →";
  const store = hr
    ? "Spremi ovaj pristupni kod na sigurno mjesto. Ako poruka ne stigne ili izgubiš kod, otvori stranicu The Letter Vaulta i zatraži poništavanje pristupa za isti e-mail. Time se šalje novi kod. Ova narudžba ne izdaje drugi."
    : "Store this access code somewhere safe. If this message does not arrive, or you lose the code, open the Letter Vault page and request an access reset for this same email. That sends a new code. This order will not issue a second one.";
  const purchaseConfirm = hr
    ? "Ovaj e-mail potvrđuje kupnju The Letter Vaulta. The Letter Vault je digitalna usluga koja se prodaje na becoming366.com (nije Etsy preuzimanje). Nakon plaćanja pristup počinje kad pošaljemo pristupne podatke."
    : "This email confirms your Letter Vault purchase. The Letter Vault is a digital service sold on becoming366.com (not an Etsy download). After payment, access begins when we send your access credentials.";
  const rights = hr
    ? "Ako odustaneš u roku od 14 dana od kupnje, vraćamo 100 % plaćenog iznosa (bez odbitaka za djelomično korištenje), ručno putem Stripea. Slanje ovog pristupnog koda samo po sebi ne uklanja ta pravila. Nakon tog roka od 14 dana ne nudimo dobrovoljne povrate zbog promjene mišljenja; ostala zakonska prava ostaju."
    : "If you withdraw within 14 days of purchase, we refund 100% of what you paid (no deduction for partial use), manually through Stripe. Sending this access code does not, by itself, remove those terms. After that 14-day period we do not offer voluntary change-of-mind refunds; other statutory rights remain.";
  const linkTerms = hr ? "Uvjeti" : "Terms";
  const linkRefund = hr ? "Politika povrata" : "Refund Policy";
  const linkPrivacy = hr ? "Privatnost i sigurnost" : "Privacy & Safety";
  const linkWithdraw = hr ? "Odustanak od ugovora" : "Withdraw from this contract";
  const questions = hr ? "Pitanja ili zakonski zahtjevi" : "Questions or statutory requests";
  const subject = hr ? "Tvoj pristup The Letter Vaultu" : "Your Letter Vault access";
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
    entryFormUrl,
    "",
    store,
    "",
    hr ? "Detalji kupnje i tvoja prava" : "Purchase details and your rights",
    purchaseConfirm,
    rights,
    `${linkTerms}: ${termsUrl}`,
    `${linkRefund}: ${refundUrl}`,
    `${linkPrivacy}: ${privacySafetyUrl}`,
    `${linkWithdraw}: ${withdrawalUrl}`,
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
                  <!--[if mso]>
                  <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${entryUrl}" style="height:48px;v-text-anchor:middle;width:280px;" arcsize="50%" strokecolor="${CHARCOAL}" fillcolor="${CHARCOAL}">
                    <w:anchorlock/>
                    <center style="color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;">${escHtml(cta)}</center>
                  </v:roundrect>
                  <![endif]-->
                  <!--[if !mso]><!-->
                  <a href="${entryUrl}" target="_blank" style="display:inline-block;padding:16px 28px;font-family:${SANS};font-size:14px;line-height:1.2;font-weight:bold;letter-spacing:0.04em;color:#ffffff;text-decoration:none;border-radius:999px;">${escHtml(cta)}</a>
                  <!--<![endif]-->
                </td>
              </tr>
            </table>
            <p style="margin:22px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">${escHtml(store)}</p>
            <p style="margin:22px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};"><strong>${hr ? "Potvrda kupnje." : "Purchase confirmation."}</strong> ${escHtml(purchaseConfirm)}</p>
            <p style="margin:12px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">${escHtml(rights)}</p>
            <p style="margin:12px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">
              <a href="${escHtml(termsUrl)}" style="color:${GOLD};">${escHtml(linkTerms)}</a>
              ·
              <a href="${escHtml(refundUrl)}" style="color:${GOLD};">${escHtml(linkRefund)}</a>
              ·
              <a href="${escHtml(privacySafetyUrl)}" style="color:${GOLD};">${escHtml(linkPrivacy)}</a>
              ·
              <a href="${escHtml(withdrawalUrl)}" style="color:${GOLD};">${escHtml(linkWithdraw)}</a>
            </p>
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

  return {
    subject,
    text,
    html,
  };
}
