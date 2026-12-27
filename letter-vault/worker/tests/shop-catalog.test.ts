import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { Env } from "../src/env";
import { BOOK_PRODUCT_ID, BOOK_SANDBOX_PRICE_ID, BOOK_PDF_OBJECT_KEY } from "../src/lib/book-product";
import {
  SHOP_CONSENT_EMAIL_LINE,
  SHOP_DIGITAL_CONSENT_TEXT,
  SHOP_DOWNLOAD_HELP_LINE,
  type ShopCatalogStore,
  type ShopOrder,
  type ShopProduct,
} from "../src/lib/shop-catalog";

const CONSENT = {
  consent_given: true,
  consent_text: SHOP_DIGITAL_CONSENT_TEXT,
};
const CONSENT_AT = "2026-12-27T12:00:00.000Z";
import type { RetrievedCheckoutSession } from "../src/lib/stripe-checkout-retrieve";
import { handleBookCheckout } from "../src/routes/book-checkout";
import { handleShopCheckout } from "../src/routes/shop-checkout";
import { handleShopDownload } from "../src/routes/shop-download";
import { handleShopProducts } from "../src/routes/shop-products";
import { handleStripeWebhook } from "../src/routes/stripe-webhook";
import { BOOK_SENDER } from "../src/email/templates/book-download";
import { SHOP_EMAIL_SIGNOFF, SHOP_SENDER } from "../src/email/templates/shop-download";
import { VAULT_SENDER } from "../src/email/resend-client";

const BOOK_NOTE =
  "Thank you for buying my book. It's the most personal thing I've made. Take your time with it, and use the workbook as you go. If something in it makes you stop and think, that's exactly where to stay a little longer.";
const PLANNER_NOTE =
  "Thank you for buying the planner. Start with the read-me, pick the format that suits you, and give Day 1 a go. It's undated on purpose, so if life gets in the way, you just turn the page and keep going.";
const BUNDLE_NOTE =
  "Thank you for getting both. My honest suggestion: read the first chapter of the book tonight, open the planner tomorrow morning. The book gives you the why, the planner gives you somewhere to actually do it.";

const WEBHOOK_SECRET = "whsec_test_letter_vault_not_a_real_secret";
const TEST_API_KEY = "sk_test_letter_vault_not_a_real_key";
const CREATED = 1_760_000_000;
const SESSION_ID = "cs_test_ShopCatalogPdf0001";
const cryptoProvider = Stripe.createSubtleCryptoProvider();

function stagingEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_UI_BASE_URL: "https://preview.example",
    STRIPE_SECRET_KEY: TEST_API_KEY,
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_PRICE_BOOK_LIFE: BOOK_SANDBOX_PRICE_ID,
    BOOK_DOWNLOAD_SECRET: "download-secret-for-test",
    ...overrides,
  };
}

function bookProduct(overrides: Partial<ShopProduct> = {}): ShopProduct {
  return {
    id: BOOK_PRODUCT_ID,
    name: "The Life You Haven't Lived Yet",
    short_description: "The book and the workbook together, in one PDF of 142 pages.",
    price_eur: 19,
    stripe_price_id: BOOK_SANDBOX_PRICE_ID,
    type: "single",
    file_keys: [{ key: BOOK_PDF_OBJECT_KEY, label: "Book and workbook PDF" }],
    includes: [],
    active: true,
    sort_order: 10,
    email_note: BOOK_NOTE,
    email_subject: "Your book is here: The Life You Haven't Lived Yet",
    ...overrides,
  };
}

function memoryStore(products: ShopProduct[]): ShopCatalogStore & { orders: ShopOrder[] } {
  const orders: ShopOrder[] = [];
  return {
    orders,
    async listActiveProducts() {
      return products.filter((product) => product.active).sort((a, b) => a.sort_order - b.sort_order);
    },
    async getProduct(id: string) {
      return products.find((product) => product.id === id) ?? null;
    },
    async getOrderBySession(sessionId: string) {
      return orders.find((order) => order.stripe_session_id === sessionId) ?? null;
    },
    async insertPaidOrder(order) {
      const existing = orders.find((row) => row.stripe_session_id === order.stripe_session_id);
      if (existing) return existing;
      const saved: ShopOrder = {
        id: `order_${orders.length + 1}`,
        status: "paid",
        ...order,
      };
      orders.push(saved);
      return saved;
    },
    async markOrderFulfilled(sessionId: string) {
      const order = orders.find((row) => row.stripe_session_id === sessionId);
      if (order && order.status === "paid") order.status = "fulfilled";
    },
  };
}

function paidSession(productId: string, priceId: string, amount: number, overrides?: Partial<RetrievedCheckoutSession>): RetrievedCheckoutSession {
  return {
    id: SESSION_ID,
    livemode: false,
    mode: "payment",
    payment_status: "paid",
    currency: "eur",
    amount_subtotal: amount,
    amount_total: amount,
    presentment_details: null,
    customer_email: "buyer@example.com",
    line_items: {
      data: [
        {
          quantity: 1,
          price: {
            id: priceId,
            currency: "eur",
            unit_amount: amount,
            type: "one_time",
            recurring: null,
          },
        },
      ],
    },
    locale: "en",
    metadata_ui_locale: null,
    metadata_product: productId,
    metadata_consent_given: "true",
    metadata_consent_text: SHOP_DIGITAL_CONSENT_TEXT,
    metadata_consent_at: CONSENT_AT,
    created: CREATED,
    ...overrides,
  };
}

async function sign(payload: string) {
  return Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret: WEBHOOK_SECRET,
    timestamp: Math.floor(Date.now() / 1000),
    cryptoProvider,
  });
}

function eventBody(sessionId = SESSION_ID): string {
  return JSON.stringify({
    id: "evt_shop_paid_01",
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: sessionId, object: "checkout.session" } },
  });
}

describe("shop catalog", () => {
  it("lists only active products and hides stripe ids and file keys", async () => {
    const store = memoryStore([
      bookProduct(),
      bookProduct({
        id: "daily_reminders_366",
        name: "366 Daily Reminders",
        active: false,
        price_eur: null,
        stripe_price_id: null,
        file_keys: [],
        sort_order: 40,
      }),
    ]);
    const response = await handleShopProducts(stagingEnv(), { shopStore: store });
    expect(response.status).toBe(200);
    const body = await response.json() as { products: Array<Record<string, unknown>> };
    expect(body.products).toEqual([
      {
        id: BOOK_PRODUCT_ID,
        name: "The Life You Haven't Lived Yet",
        short_description: "The book and the workbook together, in one PDF of 142 pages.",
        price_eur: 19,
        type: "single",
      },
    ]);
    expect(JSON.stringify(body)).not.toContain("stripe_price_id");
    expect(JSON.stringify(body)).not.toContain(BOOK_SANDBOX_PRICE_ID);
    expect(JSON.stringify(body)).not.toContain(BOOK_PDF_OBJECT_KEY);
    expect(JSON.stringify(body)).not.toContain("email_note");
    expect(JSON.stringify(body)).not.toContain(BOOK_NOTE);
    expect(JSON.stringify(body)).not.toContain("email_subject");
  });

  it("creates checkout from the catalog price and keeps the book endpoint", async () => {
    const store = memoryStore([
      bookProduct(),
      bookProduct({
        id: "daily_reminders_366",
        name: "366 Daily Reminders",
        price_eur: 9,
        stripe_price_id: "price_TestDailyReminders01",
        file_keys: [{ key: "daily-reminders.pdf", label: "Daily reminders PDF" }],
        sort_order: 40,
      }),
      bookProduct({
        id: "planner_366_days_becoming_her",
        name: "366 Days of Becoming Her",
        active: false,
        price_eur: null,
        stripe_price_id: null,
        file_keys: [],
      }),
    ]);

    const inactive = await handleShopCheckout(
      new Request("https://api.example/v1/shop/checkout", {
        method: "POST",
        body: JSON.stringify({ product_id: "planner_366_days_becoming_her", ...CONSENT }),
      }),
      stagingEnv(),
      { shopStore: store, createSession: async () => ({ url: "https://checkout.stripe.com/c/pay/cs_test_no" }) },
    );
    expect(inactive.status).toBe(400);

    const withPrice = await handleShopCheckout(
      new Request("https://api.example/v1/shop/checkout", {
        method: "POST",
        body: JSON.stringify({ product_id: "daily_reminders_366", price: "price_TestDailyReminders01", ...CONSENT }),
      }),
      stagingEnv(),
      { shopStore: store },
    );
    expect(withPrice.status).toBe(400);

    const withoutConsent = await handleShopCheckout(
      new Request("https://api.example/v1/shop/checkout", {
        method: "POST",
        body: JSON.stringify({ product_id: "daily_reminders_366" }),
      }),
      stagingEnv(),
      { shopStore: store },
    );
    expect(withoutConsent.status).toBe(400);
    expect(await withoutConsent.json()).toEqual({ error: "shop_checkout_consent_required" });

    let usedPrice = "";
    const created = await handleShopCheckout(
      new Request("https://api.example/v1/shop/checkout", {
        method: "POST",
        body: JSON.stringify({ product_id: "daily_reminders_366", ...CONSENT }),
      }),
      stagingEnv(),
      {
        shopStore: store,
        createSession: async (params) => {
          usedPrice = String((params.line_items?.[0] as { price?: string }).price ?? "");
          expect(params.metadata?.product).toBe("daily_reminders_366");
          expect(params.metadata?.consent_given).toBe("true");
          expect(params.metadata?.consent_text).toBe(SHOP_DIGITAL_CONSENT_TEXT);
          expect(String(params.metadata?.consent_at ?? "")).toMatch(/^\d{4}-\d{2}-\d{2}T/);
          return { url: "https://checkout.stripe.com/c/pay/cs_test_shop" };
        },
      },
    );
    expect(created.status).toBe(200);
    expect(usedPrice).toBe("price_TestDailyReminders01");
    expect(await created.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_shop" });

    const book = await handleBookCheckout(
      new Request("https://api.example/v1/shop/book/checkout", {
        method: "POST",
        body: JSON.stringify({ product: BOOK_PRODUCT_ID, ...CONSENT }),
      }),
      stagingEnv(),
      {
        shopStore: store,
        createSession: async (params) => {
          expect(params.line_items).toEqual([{ price: BOOK_SANDBOX_PRICE_ID, quantity: 1 }]);
          return { url: "https://checkout.stripe.com/c/pay/cs_test_book" };
        },
      },
    );
    expect(book.status).toBe(200);
  });

  it("records one order, emails bundle files, and ignores a repeated session", async () => {
    const store = memoryStore([
      bookProduct(),
      bookProduct({
        id: "planner_366_days_becoming_her",
        name: "366 Days of Becoming Her",
        price_eur: 12,
        stripe_price_id: "price_TestPlanner01",
        file_keys: [
          { key: "planner-letter.pdf", label: "US Letter printable" },
          { key: "planner-a4.pdf", label: "A4 printable" },
        ],
        active: true,
      }),
      bookProduct({
        id: "bundle_planner_book",
        name: "Planner and book",
        short_description: "Planner and book together.",
        price_eur: 27,
        stripe_price_id: "price_TestBundle01",
        type: "bundle",
        file_keys: [],
        includes: ["planner_366_days_becoming_her", BOOK_PRODUCT_ID],
        active: true,
        sort_order: 30,
        email_note: BUNDLE_NOTE,
        email_subject: "Your planner and book are here",
      }),
    ]);

    const payload = eventBody();
    const emails: string[] = [];
    let letterCalls = 0;
    const first = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv(),
      {
        shopStore: store,
        retrieveSession: async () => paidSession("bundle_planner_book", "price_TestBundle01", 2700),
        fulfill: async () => {
          letterCalls += 1;
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          emails.push(input.text);
          expect(input.from).toBe(SHOP_SENDER);
          expect(input.from).toBe(BOOK_SENDER);
          expect(input.from).not.toBe(VAULT_SENDER);
          expect(input.subject).toBe("Your planner and book are here");
          return { ok: true };
        },
      },
    );
    expect(first.status).toBe(200);
    expect(letterCalls).toBe(0);
    expect(store.orders).toHaveLength(1);
    expect(store.orders[0]?.status).toBe("fulfilled");
    expect(store.orders[0]?.product_id).toBe("bundle_planner_book");
    expect(store.orders[0]?.consent_given).toBe(true);
    expect(store.orders[0]?.consent_text).toBe(SHOP_DIGITAL_CONSENT_TEXT);
    expect(store.orders[0]?.consent_at).toBe(CONSENT_AT);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toContain(SHOP_CONSENT_EMAIL_LINE);
    expect(emails[0]).toContain(SHOP_DOWNLOAD_HELP_LINE);
    expect(emails[0]).toContain("Your payment is confirmed.");
    expect(emails[0]).toContain(BUNDLE_NOTE);
    expect(emails[0].indexOf(BUNDLE_NOTE)).toBeGreaterThan(emails[0].indexOf("Your payment is confirmed."));
    expect(emails[0]).toContain("This download link works for 14 days.");
    expect(emails[0]).toContain(SHOP_EMAIL_SIGNOFF);
    expect(emails[0].trim().endsWith(SHOP_EMAIL_SIGNOFF)).toBe(true);
    expect(emails[0]).toContain("US Letter printable:");
    expect(emails[0]).toContain("A4 printable:");
    expect(emails[0]).toContain("Book and workbook PDF:");
    const plannerLinks = [...emails[0].matchAll(/https:\/\/api\.example\/v1\/shop\/download\?token=\S+/g)].map((match) => match[0]);
    const bookLinks = [...emails[0].matchAll(/https:\/\/api\.example\/v1\/shop\/book\/download\?token=\S+/g)].map((match) => match[0]);
    expect(plannerLinks).toHaveLength(2);
    expect(bookLinks).toHaveLength(1);

    const file = new TextEncoder().encode("%PDF-shop");
    const download = await handleShopDownload(new Request(plannerLinks[0]!), stagingEnv(), {
      now: CREATED + 60,
      readFile: async (key) => {
        expect(["planner-letter.pdf", "planner-a4.pdf"]).toContain(key);
        return file;
      },
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("Cache-Control")).toContain("private");

    const second = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv(),
      {
        shopStore: store,
        retrieveSession: async () => paidSession("bundle_planner_book", "price_TestBundle01", 2700),
        fulfill: async () => {
          letterCalls += 1;
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          emails.push(input.text);
          return { ok: true };
        },
      },
    );
    expect(second.status).toBe(200);
    expect(store.orders).toHaveLength(1);
    expect(emails).toHaveLength(1);
    expect(letterCalls).toBe(0);
  });

  it("emails the book with its file label and the existing book download link", async () => {
    const store = memoryStore([bookProduct()]);
    const payload = eventBody();
    let text = "";
    let html = "";
    const response = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv(),
      {
        shopStore: store,
        retrieveSession: async () => paidSession(BOOK_PRODUCT_ID, BOOK_SANDBOX_PRICE_ID, 1900),
        fulfill: async () => {
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          text = input.text;
          html = input.html;
          expect(input.from).toBe(SHOP_SENDER);
          expect(input.subject).toBe("Your book is here: The Life You Haven't Lived Yet");
          return { ok: true };
        },
      },
    );
    expect(response.status).toBe(200);
    expect(store.orders).toHaveLength(1);
    expect(text).toContain("Your payment is confirmed.");
    expect(text).toContain(BOOK_NOTE);
    expect(text.indexOf(BOOK_NOTE)).toBeGreaterThan(text.indexOf("Your payment is confirmed."));
    expect(text).toContain(SHOP_CONSENT_EMAIL_LINE);
    expect(text).toContain(SHOP_DOWNLOAD_HELP_LINE);
    expect(text).toContain("This download link works for 14 days.");
    expect(text.trim().endsWith(SHOP_EMAIL_SIGNOFF)).toBe(true);
    expect(store.orders[0]?.consent_given).toBe(true);
    expect(text).toContain("Book and workbook PDF:");
    expect(text).toContain("/v1/shop/book/download?token=");
    expect(text).not.toContain("/v1/shop/download?token=");
    expect(html).toContain(">Book and workbook PDF</a>");
    expect(text).not.toContain("142 pages");
  });

  it("emails each labeled file for a single product with several files", async () => {
    const store = memoryStore([
      bookProduct({
        id: "planner_366_days_becoming_her",
        name: "366 Days of Becoming Her",
        price_eur: 12,
        stripe_price_id: "price_TestPlanner01",
        file_keys: [
          { key: "planner-letter.pdf", label: "US Letter printable" },
          { key: "planner-a4.pdf", label: "A4 printable" },
          { key: "planner-ipad.pdf", label: "iPad / digital version" },
        ],
        active: true,
        email_note: PLANNER_NOTE,
        email_subject: null,
      }),
    ]);
    const payload = eventBody();
    let text = "";
    let html = "";
    const response = await handleStripeWebhook(
      new Request("https://api.example/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(payload) },
        body: payload,
      }),
      stagingEnv(),
      {
        shopStore: store,
        retrieveSession: async () => paidSession("planner_366_days_becoming_her", "price_TestPlanner01", 1200),
        fulfill: async () => {
          throw new Error("letter fulfillment must not run");
        },
        sendBookEmail: async (input) => {
          text = input.text;
          html = input.html;
          expect(input.subject).toBe("Your 366 Days of Becoming Her is here");
          return { ok: true };
        },
      },
    );
    expect(response.status).toBe(200);
    expect(text).toContain(PLANNER_NOTE);
    expect(text).toContain("US Letter printable:");
    expect(text).toContain("A4 printable:");
    expect(text).toContain("iPad / digital version:");
    expect(html).toContain(">US Letter printable</a>");
    expect(html).toContain(">A4 printable</a>");
    expect(html).toContain(">iPad / digital version</a>");
    expect([...text.matchAll(/\/v1\/shop\/download\?token=/g)]).toHaveLength(3);
  });
});
