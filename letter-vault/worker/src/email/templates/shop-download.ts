import { SHOP_CONSENT_EMAIL_LINE, SHOP_DOWNLOAD_HELP_LINE } from "../../lib/shop-catalog";

/** Shop download mail only. Letter Vault keeps The Letter Vault sender. */
export const SHOP_SENDER = "Anita at Becoming 366 <hello@becoming366.com>" as const;

export const SHOP_EMAIL_SIGNOFF = "Anita, Becoming 366";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export type ShopDownloadLink = {
  label: string;
  url: string;
};

/** Same plain confirmation style as the book email. One message, one link per file. */
export function shopEmailSubject(productName: string, emailSubject?: string | null): string {
  const custom = emailSubject?.trim() ?? "";
  return custom || `Your ${productName} is here`;
}

export function shopDownloadEmail(
  productName: string,
  links: ShopDownloadLink[],
  emailNote?: string | null,
  emailSubject?: string | null,
): { subject: string; html: string; text: string } {
  const subject = shopEmailSubject(productName, emailSubject);
  const note = emailNote?.trim() ?? "";
  const textLines = [
    "Your payment is confirmed.",
    "",
    ...(note ? [note, ""] : []),
    productName,
    "",
    "This download link works for 14 days.",
    SHOP_CONSENT_EMAIL_LINE,
    SHOP_DOWNLOAD_HELP_LINE,
  ];
  const htmlParts = [
    "<p>Your payment is confirmed.</p>",
    ...(note ? [`<p>${escapeHtml(note)}</p>`] : []),
    `<p>${escapeHtml(productName)}</p>`,
    "<p>This download link works for 14 days.</p>",
    `<p>${SHOP_CONSENT_EMAIL_LINE}</p>`,
    `<p>${SHOP_DOWNLOAD_HELP_LINE}</p>`,
  ];
  for (const link of links) {
    textLines.push(`${link.label}:`);
    textLines.push(link.url);
    textLines.push("");
    const href = escapeHtml(link.url);
    htmlParts.push(
      `<p><a href="${href}" style="display:inline-block;background:#2a2826;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;">${escapeHtml(link.label)}</a></p>`,
    );
  }
  textLines.push(SHOP_EMAIL_SIGNOFF);
  htmlParts.push(`<p>${SHOP_EMAIL_SIGNOFF}</p>`);
  return { subject, html: htmlParts.join(""), text: textLines.join("\n") };
}
