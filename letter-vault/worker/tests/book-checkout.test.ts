import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { Env } from "../src/env";
import { BOOK_DOWNLOAD_BUTTON, BOOK_SENDER } from "../src/email/templates/book-download";
import { sendViaResend, VAULT_SENDER } from "../src/email/resend-client";
import { BOOK_PRODUCT_ID, BOOK_SANDBOX_PRICE_ID } from "../src/lib/book-product";
import { prepareBookCheckoutSession } from "../src/lib/book-checkout-session";
import { SHOP_DIGITAL_CONSENT_TEXT } from "../src/lib/shop-catalog";
import { prepareStripeCheckoutSession } from "../src/lib/stripe-checkout-session";
import type { RetrievedCheckoutSession } from "../src/lib/stripe-checkout-retrieve";
import { handleBookCheckout } from "../src/routes/book-checkout";
import { handleBookDownload } from "../src/routes/book-download";
import { handleStripeWebhook } from "../src/routes/stripe-webhook";

const BOOK_PDF = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../private/books/The-Life-You-Havent-Lived-Yet-Ebook-Workbook.pdf",
);
const SESSION_ID = "cs_test_BookLife142PagePdf0001";
const WEBHOOK_SECRET = "whsec_test_letter_vault_not_a_real_secret";
const TEST_API_KEY = "sk_test_letter_vault_not_a_real_key";
const CREATED = 1_760_000_000;
const cryptoProvider = Stripe.createSubtleCryptoProvider();

function stagingEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_UI_BASE_URL: "https://preview.example",
    STRIPE_SECRET_KEY: TEST_API_KEY,
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_PRICE_BOOK_LIFE: BOOK_SANDBOX_PRICE_ID,
    STRIPE_PRICE_SINGLE: "price_TestSingleLetter01",
    STRIPE_PRICE_FREE_COLLECTION: "price_TestFreeCollection01",
    ...overrides,
  };
}

function bookSession(overrides?: Partial<RetrievedCheckoutSession>): RetrievedCheckoutSession {
  return {
    id: SESSION_ID,
    livemode: false,
    mode: "payment",
    payment_status: "paid",
    currency: "eur",
    amount_subtotal: 1900,
    amount_total: 1900,
    presentment_details: null,
    customer_email: "buyer@example.com",
    line_items: {
      data: [
        {
          quantity: 1,
          price: {
            id: BOOK_SANDBOX_PRICE_ID,
            currency: "eur",
            unit_amount: 1900,
            type: "one_time",
            recurring: null,
          },
        },
      ],
    },
    locale: "en",
    metadata_ui_locale: null,
    metadata_product: BOOK_PRODUCT_ID,
    created: CREATED,
    ...overrides,
  };
}

function eventBody(): string {
  return JSON.stringify({
    id: "evt_book_paid_01",
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: SESSION_ID, object: "checkout.session" } },
  });
}

async function sign(payload: string) {
  return Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: WEBHOOK_SECRET,
    timestamp: Math.floor(Date.now() / 1000),
    cryptoProvider,
  });
}

describe("book checkout stays off the Letter Vault path", () => {
  it("uses Becoming 366 only when the book mail passes a sender", async () => {
    const sentFrom: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init && "body" in init ? init.body : "{}")) as { from?: string };
      sentFrom.push(body.from ?? "");
      return new Response(JSON.stringify({ id: "msg_book_sender_test" }), { status: 200 });
    };
    try {
      const env = stagingEnv({ RESEND_API_KEY: "re_test_not_a_real_key" });
      const letter = await sendViaResend(env, {
        to: "buyer@example.com",
        subject: "Letter",
        html: "<p>Letter</p>",
        text: "Letter",
      });
      const book = await sendViaResend(env, {
        to: "buyer@example.com",
        subject: "Book",
        html: "<p>Book</p>",
        text: "Book",
        from: BOOK_SENDER,
        shop: true,
      });
      expect(letter.ok).toBe(true);
      expect(book.ok).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
    expect(sentFrom).toEqual([VAULT_SENDER, BOOK_SENDER]);
    expect(VAULT_SENDER).toBe("The Letter Vault <letters@vault.becoming366.com>");
  });

  it("sends shop mail with the shop Resend key and leaves Letter Vault on the vault key", async () => {
    const auths: string[] = [];
    const sentFrom: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      const headers = new Headers(init && "headers" in init ? init.headers : undefined);
      auths.push(headers.get("Authorization") ?? "");
      const body = JSON.parse(String(init && "body" in init ? init.body : "{}")) as { from?: string };
      sentFrom.push(body.from ?? "");
      return new Response(JSON.stringify({ id: "msg_shop_key_test" }), { status: 200 });
    };
    try {
      const env = stagingEnv({
        RESEND_API_KEY: "re_vault_test_not_a_real_key",
        RESEND_SHOP_API_KEY: "re_shop_test_not_a_real_key",
      });
      const shop = await sendViaResend(env, {
        to: "buyer@example.com",
        subject: "Shop",
        html: "<p>Shop</p>",
        text: "Shop",
        from: BOOK_SENDER,
        shop: true,
      });
      const letter = await sendViaResend(env, {
        to: "buyer@example.com",
        subject: "Letter",
        html: "<p>Letter</p>",
        text: "Letter",
      });
      expect(shop.ok).toBe(true);
      expect(letter.ok).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
    expect(auths).toEqual([
      "Bearer re_shop_test_not_a_real_key",
      "Bearer re_vault_test_not_a_real_key",
    ]);
    expect(sentFrom).toEqual([BOOK_SENDER, VAULT_SENDER]);
    expect(BOOK_SENDER).toBe("Anita at Becoming 366 <hello@becoming366.com>");
    expect(VAULT_SENDER).toBe("The Letter Vault <letters@vault.becoming366.com>");
  });

  it("falls back to the vault Resend key when the shop key is missing", async () => {
    const auths: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      const headers = new Headers(init && "headers" in init ? init.headers : undefined);
      auths.push(headers.get("Authorization") ?? "");
      return new Response(JSON.stringify({ id: "msg_shop_fallback_test" }), { status: 200 });
    };
    try {
      const missing = await sendViaResend(
        stagingEnv({ RESEND_API_KEY: "re_vault_test_not_a_real_key" }),
        {
          to: "buyer@example.com",
          subject: "Shop",
          html: "<p>Shop</p>",
          text: "Shop",
          from: BOOK_SENDER,
          shop: true,
        },
      );
      const blank = await sendViaResend(
        stagingEnv({
          RESEND_API_KEY: "re_vault_test_not_a_real_key",
          RESEND_SHOP_API_KEY: "   ",
        }),
        {
          to: "buyer@example.com",
          subject: "Shop",
          html: "<p>Shop</p>",
          text: "Shop",
          from: BOOK_SENDER,
          shop: true,
        },
      );
      expect(missing.ok).toBe(true);
      expect(blank.ok).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
    expect(auths).toEqual([
      "Bearer re_vault_test_not_a_real_key",
      "Bearer re_vault_test_not_a_real_key",
    ]);
  });

  it("rejects the book as a letter package and ignores a client price", () => {
    const env = stagingEnv();
    const asPackage = prepareStripeCheckoutSession(env, "staging", {
      package: BOOK_PRODUCT_ID,
      immediate_service_requested: true,
    });
    expect(asPackage.ok).toBe(false);
    if (!asPackage.ok) expect(asPackage.reason).toBe("stripe_checkout_package_unknown");

    const withPrice = prepareBookCheckoutSession(env, "staging", {
      product: BOOK_PRODUCT_ID,
      price: BOOK_SANDBOX_PRICE_ID,
    });
    expect(withPrice.ok).toBe(false);
    if (!withPrice.ok) expect(withPrice.reason).toBe("book_checkout_request_invalid");

    const withoutConsent = prepareBookCheckoutSession(env, "staging", { product: BOOK_PRODUCT_ID });
    expect(withoutConsent.ok).toBe(false);
    if (!withoutConsent.ok) expect(withoutConsent.reason).toBe("book_checkout_request_invalid");
  });

  it("uses the sandbox price only outside production", () => {
    const prepared = prepareBookCheckoutSession(stagingEnv(), "staging", { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.params.line_items).toEqual([{ price: BOOK_SANDBOX_PRICE_ID, quantity: 1 }]);
    expect(prepared.params.metadata?.product).toBe(BOOK_PRODUCT_ID);
    expect(prepared.params.metadata?.consent_given).toBe("true");
    expect(prepared.params.metadata?.consent_text).toBe(SHOP_DIGITAL_CONSENT_TEXT);
    expect(String(prepared.params.metadata?.consent_at ?? "")).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(prepared.params.success_url).toBe(
      "https://preview.example/shop/the-life-you-havent-lived-yet.html?checkout=success",
    );
    const bookPage = prepareBookCheckoutSession(
      stagingEnv({ BOOK_UI_BASE_URL: "https://book-sandbox.example" }),
      "staging",
      { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(bookPage.ok).toBe(true);
    if (bookPage.ok) {
      expect(bookPage.params.success_url).toBe(
        "https://book-sandbox.example/shop/the-life-you-havent-lived-yet.html?checkout=success",
      );
    }
    expect(JSON.stringify(prepared.params)).not.toContain("immediate_service_requested");
    expect(JSON.stringify(prepared.params)).not.toContain("package_id");

    const production = prepareBookCheckoutSession(
      stagingEnv({ VAULT_ENV: "production", STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key" }),
      "production",
      { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(production.ok).toBe(false);
    if (!production.ok) expect(production.reason).toBe("book_checkout_not_configured");

    const explicitOff = prepareBookCheckoutSession(
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_BOOK_LIFE: "price_1Ul7bVS2ZQXG53XXH8IhRhGi",
        BOOK_SALES_ENABLED: "false",
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      "production",
      { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(explicitOff.ok).toBe(false);
    if (!explicitOff.ok) expect(explicitOff.reason).toBe("book_checkout_not_configured");

    const retiredReviewLink = prepareBookCheckoutSession(
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_BOOK_LIFE: "price_1Ul7bVS2ZQXG53XXH8IhRhGi",
        BOOK_SALES_ENABLED: "false",
        BOOK_PURCHASE_REVIEW_TOKEN: "review-token-for-test-only",
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      "production",
      { product: BOOK_PRODUCT_ID, review_token: "review-token-for-test-only", consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(retiredReviewLink.ok).toBe(false);
    if (!retiredReviewLink.ok) expect(retiredReviewLink.reason).toBe("book_checkout_not_configured");
    const wrongReview = prepareBookCheckoutSession(
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_BOOK_LIFE: "price_1Ul7bVS2ZQXG53XXH8IhRhGi",
        BOOK_SALES_ENABLED: "false",
        BOOK_PURCHASE_REVIEW_TOKEN: "review-token-for-test-only",
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      "production",
      { product: BOOK_PRODUCT_ID, review_token: "wrong", consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(wrongReview.ok).toBe(false);

    const livePriceHeld = prepareBookCheckoutSession(
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_BOOK_LIFE: "price_1Ul7bVS2ZQXG53XXH8IhRhGi",
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      "production",
      { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(livePriceHeld.ok).toBe(false);
    if (!livePriceHeld.ok) expect(livePriceHeld.reason).toBe("book_checkout_not_configured");

    const armedWithSandboxPrice = prepareBookCheckoutSession(
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        BOOK_SALES_ENABLED: "true",
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      "production",
      { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(armedWithSandboxPrice.ok).toBe(false);

    const liveReady = prepareBookCheckoutSession(
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_BOOK_LIFE: "price_LiveBook19Eur0001",
        BOOK_SALES_ENABLED: "true",
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      "production",
      { product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT },
    );
    expect(liveReady.ok).toBe(true);
    if (liveReady.ok) {
      expect(liveReady.params.line_items).toEqual([{ price: "price_LiveBook19Eur0001", quantity: 1 }]);
      expect(liveReady.params.success_url).toBe(
        "https://becoming366.com/shop/the-life-you-havent-lived-yet.html?checkout=success",
      );
      expect(JSON.stringify(liveReady.params)).not.toContain("package_id");
    }
  });

  it("does not grant letters when a live book payment arrives before public sales are on", async () => {
    const sessionId = "cs_live_BookLife142PageLive0001";
    const payload = JSON.stringify({
      id: "evt_book_live_off",
      object: "event",
      type: "checkout.session.completed",
      livemode: true,
      data: { object: { id: sessionId, object: "checkout.session" } },
    });
    let letterCalls = 0;
    const response = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
      }),
      {
        retrieveSession: async () =>
          bookSession({
            id: sessionId,
            livemode: true,
          }),
        fulfill: async () => {
          letterCalls += 1;
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async () => ({ ok: true }),
      },
    );
    expect(response.status).toBe(400);
    expect(letterCalls).toBe(0);
    expect(await response.json()).toEqual({ error: "book_checkout_not_configured" });
  });

  it("emails a paid live book while the public button stays off", async () => {
    const price = "price_1Ul7bVS2ZQXG53XXH8IhRhGi";
    const sessionId = "cs_live_BookLife142PagePdf0001";
    const payload = JSON.stringify({
      id: "evt_book_paid_live_01",
      object: "event",
      type: "checkout.session.completed",
      livemode: true,
      data: { object: { id: sessionId, object: "checkout.session" } },
    });
    let letterCalls = 0;
    let link = "";
    const response = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_BOOK_LIFE: price,
        BOOK_SALES_ENABLED: "false",
        BOOK_DOWNLOAD_SECRET: "download-secret-for-test",
      }),
      {
        retrieveSession: async () =>
          bookSession({
            id: sessionId,
            livemode: true,
            line_items: {
              data: [
                {
                  quantity: 1,
                  price: {
                    id: price,
                    currency: "eur",
                    unit_amount: 1900,
                    type: "one_time",
                    recurring: null,
                  },
                },
              ],
            },
          }),
        fulfill: async () => {
          letterCalls += 1;
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          link = input.text;
          return { ok: true };
        },
      },
    );
    expect(response.status).toBe(200);
    expect(letterCalls).toBe(0);
    expect(link).toContain("/v1/shop/book/download?token=");
    const pdf = readFileSync(BOOK_PDF);
    const download = await handleBookDownload(new Request(link.match(/https\S+/)?.[0] ?? ""), stagingEnv({
      VAULT_ENV: "production",
      BOOK_SALES_ENABLED: "false",
      BOOK_DOWNLOAD_SECRET: "download-secret-for-test",
      STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
    }), {
      now: CREATED + 60,
      readPdf: async () => new Uint8Array(pdf),
    });
    expect(download.status).toBe(200);
  });

  it("returns a hosted checkout url and nothing else", async () => {
    const response = await handleBookCheckout(
      new Request("https://api.example/v1/shop/book/checkout", {
        method: "POST",
        body: JSON.stringify({ product: BOOK_PRODUCT_ID, consent_given: true, consent_text: SHOP_DIGITAL_CONSENT_TEXT }),
      }),
      stagingEnv(),
      {
        createSession: async (params) => {
          expect(params.line_items).toEqual([{ price: BOOK_SANDBOX_PRICE_ID, quantity: 1 }]);
          return { url: "https://checkout.stripe.com/c/pay/cs_test_book" };
        },
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_book" });
  });

  it("emails one stable download link and does not grant letters", async () => {
    const payload = eventBody();
    const header = await sign(payload);
    let letterCalls = 0;
    const emails: Array<{ text: string; html: string; from: string }> = [];
    const response = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": header },
        body: payload,
      }),
      stagingEnv(),
      {
        retrieveSession: async () => bookSession(),
        fulfill: async () => {
          letterCalls += 1;
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          emails.push({ text: input.text, html: input.html, from: input.from });
          return { ok: true };
        },
      },
    );
    expect(response.status).toBe(200);
    expect(letterCalls).toBe(0);
    expect(emails).toHaveLength(1);
    expect(emails[0].from).toBe(BOOK_SENDER);
    expect(emails[0].from).toBe("Anita at Becoming 366 <hello@becoming366.com>");
    expect(VAULT_SENDER).toBe("The Letter Vault <letters@vault.becoming366.com>");
    expect(emails[0].text).toContain("142 pages");
    expect(emails[0].text).toContain("This download link works for 14 days.");
    expect(emails[0].text.trim().endsWith("Anita, Becoming 366")).toBe(true);
    expect(emails[0].html).toContain("This download link works for 14 days.");
    expect(emails[0].html).toContain(">Download your book &amp; workbook</a>");
    expect(emails[0].text).toContain(BOOK_DOWNLOAD_BUTTON);
    expect(emails[0].html).not.toContain(">https://");
    const link = emails[0].text.split("\n").find((line) => line.includes("/v1/shop/book/download?token="));
    expect(link).toBeTruthy();

    const again = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv(),
      {
        retrieveSession: async () => bookSession(),
        fulfill: async () => {
          letterCalls += 1;
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          emails.push({ text: input.text, html: input.html, from: input.from });
          return { ok: true };
        },
      },
    );
    expect(again.status).toBe(200);
    expect(emails[1]).toEqual(emails[0]);

    const pdf = readFileSync(BOOK_PDF);
    const download = await handleBookDownload(
      new Request(link!),
      stagingEnv(),
      {
        now: CREATED + 60,
        readPdf: async () => new Uint8Array(pdf),
      },
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Type")).toBe("application/pdf");
    expect(download.headers.get("Cache-Control")).toContain("private");
    const body = new Uint8Array(await download.arrayBuffer());
    expect(body.byteLength).toBe(pdf.byteLength);
    expect(Buffer.from(body).equals(pdf)).toBe(true);
    const text = Buffer.from(body).toString("latin1");
    expect((text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length).toBe(142);

    const tampered = await handleBookDownload(
      new Request(link!.replace("token=", "token=x")),
      stagingEnv(),
      { now: CREATED + 60, readPdf: async () => new Uint8Array(pdf) },
    );
    expect(tampered.status).toBe(403);

    const production = await handleBookDownload(new Request(link!), stagingEnv({ VAULT_ENV: "production" }));
    expect(production.status).toBe(503);
    const hidden = await handleBookDownload(
      new Request("https://api.example/v1/shop/book/download"),
      stagingEnv({ VAULT_ENV: "production" }),
    );
    expect(hidden.status).toBe(404);
  });
});
