import { BOOK_PAGE_COUNT, BOOK_TITLE } from "../../lib/book-product";
import { SHOP_CONSENT_EMAIL_LINE, SHOP_DOWNLOAD_HELP_LINE } from "../../lib/shop-catalog";

/** Display name for the book email only. The mailbox stays on the verified vault domain. */
export const BOOK_SENDER = "Becoming 366 <letters@vault.becoming366.com>" as const;

export const BOOK_DOWNLOAD_BUTTON = "Download your book & workbook";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function bookDownloadEmail(downloadUrl: string): { subject: string; html: string; text: string } {
  const subject = `Your download: ${BOOK_TITLE}`;
  const href = escapeHtml(downloadUrl);
  const text = [
    "Your payment is confirmed.",
    "",
    `${BOOK_TITLE} — the book and the workbook together, ${BOOK_PAGE_COUNT} pages, one PDF.`,
    "",
    "This download link works for 14 days.",
    SHOP_CONSENT_EMAIL_LINE,
    SHOP_DOWNLOAD_HELP_LINE,
    `${BOOK_DOWNLOAD_BUTTON}:`,
    downloadUrl,
    "",
    "Becoming 366",
  ].join("\n");
  const html = [
    "<p>Your payment is confirmed.</p>",
    `<p>${BOOK_TITLE} — the book and the workbook together, ${BOOK_PAGE_COUNT} pages, one PDF.</p>`,
    "<p>This download link works for 14 days.</p>",
    `<p>${SHOP_CONSENT_EMAIL_LINE}</p>`,
    `<p>${SHOP_DOWNLOAD_HELP_LINE}</p>`,
    `<p><a href="${href}" style="display:inline-block;background:#2a2826;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;">${escapeHtml(BOOK_DOWNLOAD_BUTTON)}</a></p>`,
    "<p>Becoming 366</p>",
  ].join("");
  return { subject, html, text };
}
