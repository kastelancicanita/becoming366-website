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
const SCRIPT = "'Segoe Script', 'Brush Script MT', cursive";
const MONO = "Consolas, 'Courier New', Courier, monospace";

function escHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Purchase welcome. Contains the access code, the vault entry URL, and a short
 * instruction. No letter body. The access code is plain text so it can be copied.
 */
export function buildWelcomeAccessEmail(input: {
  accessCode: string;
  vaultEntryUrl: string;
}): BrandedEmailContent {
  const code = escHtml(input.accessCode);
  const entryUrl = escHtml(input.vaultEntryUrl);
  const text = [
    "The Letter Vault",
    "Write today. Deliver someday.",
    "",
    "Your Vault is ready.",
    "",
    "Your purchase is confirmed. Enter the Vault with the access code below and the email address this message was sent to.",
    "",
    "Access code",
    input.accessCode,
    "",
    "ENTER YOUR VAULT →",
    input.vaultEntryUrl,
    "",
    "Store this access code somewhere safe. If this message does not arrive, or you lose the code, open the Letter Vault page and request an access reset for this same email. That sends a new code. This order will not issue a second one.",
    "",
    FOOTER,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Your Letter Vault access</title>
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
          <td align="center" style="padding:0 8px 28px;font-family:${SCRIPT};font-size:26px;line-height:1.2;color:${GOLD};">
            Write today. Deliver someday.
          </td>
        </tr>
        <tr>
          <td bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid ${CARD_BORDER};border-radius:12px;padding:28px 24px;">
            <h1 style="margin:0 0 12px;font-family:${SERIF};font-size:28px;line-height:1.25;font-weight:normal;color:${CHARCOAL};">Your Vault is ready.</h1>
            <p style="margin:0 0 18px;font-family:${SANS};font-size:16px;line-height:1.6;color:${CHARCOAL_SOFT};">Your purchase is confirmed. Enter the Vault with the access code below and the email address this message was sent to.</p>
            <p style="margin:0 0 8px;font-family:${SANS};font-size:12px;line-height:1.4;letter-spacing:0.08em;text-transform:uppercase;color:${CHARCOAL_SOFT};">Access code</p>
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
                    <center style="color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;">ENTER YOUR VAULT &#8594;</center>
                  </v:roundrect>
                  <![endif]-->
                  <!--[if !mso]><!-->
                  <a href="${entryUrl}" target="_blank" style="display:inline-block;padding:16px 28px;font-family:${SANS};font-size:14px;line-height:1.2;font-weight:bold;letter-spacing:0.04em;color:#ffffff;text-decoration:none;border-radius:999px;">ENTER YOUR VAULT →</a>
                  <!--<![endif]-->
                </td>
              </tr>
            </table>
            <p style="margin:22px 0 0;font-family:${SANS};font-size:13px;line-height:1.55;color:${CHARCOAL_SOFT};">Store this access code somewhere safe. If this message does not arrive, or you lose the code, open the Letter Vault page and request an access reset for this same email. That sends a new code. This order will not issue a second one.</p>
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
    subject: "Your Letter Vault access",
    text,
    html,
  };
}
