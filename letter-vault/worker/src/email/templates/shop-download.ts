import { SHOP_CONSENT_EMAIL_LINE, SHOP_DOWNLOAD_HELP_LINE } from "../../lib/shop-catalog";
import { BOOK_SENDER } from "./book-download";

export { BOOK_SENDER as SHOP_SENDER };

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
export function shopDownloadEmail(
  productName: string,
  links: ShopDownloadLink[],
): { subject: string; html: string; text: string } {
  const subject = `Your download: ${productName}`;
  const textLines = [
    "Your payment is confirmed.",
    "",
    productName,
    "",
    "This download link works for 14 days.",
    SHOP_CONSENT_EMAIL_LINE,
    SHOP_DOWNLOAD_HELP_LINE,
  ];
  const htmlParts = [
    "<p>Your payment is confirmed.</p>",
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
  textLines.push("Becoming 366");
  htmlParts.push("<p>Becoming 366</p>");
  return { subject, html: htmlParts.join(""), text: textLines.join("\n") };
}
