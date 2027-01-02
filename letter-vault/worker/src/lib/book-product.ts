/**
 * The Life You Haven't Lived Yet.
 * One sandbox product. It is not a Letter Vault package and must not grant letters.
 * The Price ID is the Stripe test price the seller confirmed. Production checkout refuses it.
 */
export const BOOK_PRODUCT_ID = "life_you_havent_lived_yet";

export const BOOK_SANDBOX_PRICE_ID = "price_1Ul4WHS2ZQXG53XXX4HW1FL0";

export const BOOK_AMOUNT_CENTS = 1900;

export const BOOK_CURRENCY = "eur";

export const BOOK_PAGE_COUNT = 142;

export const BOOK_TITLE = "The Life You Haven't Lived Yet";

export const BOOK_PDF_FILENAME = "The-Life-You-Havent-Lived-Yet-Ebook-Workbook.pdf";

/** Object key inside the private book bucket. Never a public Pages path. */
export const BOOK_PDF_OBJECT_KEY = BOOK_PDF_FILENAME;

export const BOOK_DOWNLOAD_TTL_SECONDS = 14 * 24 * 60 * 60;
