import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { Env } from "../src/env";
import { createMemoryAffiliateStore } from "../src/db/affiliates";
import {
  issueAttributionToken,
  readAttributionToken,
  referralChoiceEffect,
} from "../src/lib/affiliate-attribution";
import { deliverAffiliateLoginLink } from "../src/lib/affiliate-login-email";
import {
  calculateCommission,
  commissionPayable,
  commissionStatusAfterRefund,
} from "../src/lib/affiliate-commission";
import { affiliatePilotEnabled } from "../src/lib/affiliate-pilot";
import { welcomeEmailIdempotencyKey } from "../src/lib/idempotency-keys";
import { getAccessPepper } from "../src/lib/env-secrets";
import { handleAffiliateAdminCreate, handleAffiliateAdminList, handleAffiliateAdminPayout } from "../src/routes/affiliate-admin";
import { handleManagementTestMintToken } from "../src/routes/management";
import {
  handleAffiliateChoice,
  handleAffiliateLoginConsume,
  handleAffiliateLoginRequest,
  handleAffiliateMe,
} from "../src/routes/affiliates";
import { handleStripeCheckoutSession } from "../src/routes/stripe-checkout";
import type { RetrievedCheckoutSession } from "../src/lib/stripe-checkout-retrieve";
import { handleStripeWebhook } from "../src/routes/stripe-webhook";
import {
  fulfillStripePurchase,
  type StripeEntitlementRow,
  type StripeFulfillmentResult,
  type StripeFulfillmentStore,
  type StripePurchaseRow,
} from "../src/lib/stripe-purchase-fulfillment";

const SECRET = "affiliate_test_secret_not_real";
const AFFILIATE_ADMIN = "affiliate-admin-test";
const STAGING_ADMIN = "stage-admin-test";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-11-24T00:00:00.000Z");
const SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";
const WEBHOOK_SECRET = "whsec_test_letter_vault_not_a_real_secret";
const PRICE = "price_TestSingleLetter01";
const cryptoProvider = Stripe.createSubtleCryptoProvider();

function pilotEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    AFFILIATE_PILOT_ENABLED: "true",
    AFFILIATE_ATTRIBUTION_SECRET: SECRET,
    STRIPE_SECRET_KEY: "sk_test_letter_vault_not_a_real_key",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_PRICE_SINGLE: PRICE,
    STRIPE_PRICE_FREE_COLLECTION: "price_TestFreeCollection01",
    LETTER_VAULT_UI_BASE_URL: "https://preview.example",
    LETTER_VAULT_STAGING_ADMIN_TOKEN: STAGING_ADMIN,
    LETTER_VAULT_AFFILIATE_ADMIN_TOKEN: AFFILIATE_ADMIN,
    ...overrides,
  };
}

function checkoutBody(token?: string) {
  return {
    package: "single",
    immediate_service_requested: true,
    ...(token ? { affiliate_token: token } : {}),
  };
}

async function checkout(env: Env, body: unknown, partnerActive?: (code: string) => Promise<boolean>) {
  let params: Stripe.Checkout.SessionCreateParams | null = null;
  const response = await handleStripeCheckoutSession(
    new Request("https://example.com/v1/checkout/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    env,
    {
      partnerActive,
      nowMs: NOW,
      createSession: async (received) => {
        params = received;
        return { url: "https://checkout.stripe.com/c/pay/cs_test_affiliate" };
      },
    },
  );
  return { response, params };
}

function paidSession(overrides?: Partial<RetrievedCheckoutSession>): RetrievedCheckoutSession {
  return {
    id: SESSION_ID,
    livemode: false,
    mode: "payment",
    payment_status: "paid",
    currency: "eur",
    amount_subtotal: 490,
    amount_total: 490,
    presentment_details: null,
    customer_email: "buyer@example.com",
    locale: "auto",
    metadata_ui_locale: "hr",
    line_items: {
      data: [
        {
          quantity: 1,
          currency: "eur",
          amount_subtotal: 490,
          amount_total: 490,
          amount_discount: 0,
          price: {
            id: PRICE,
            currency: "eur",
            unit_amount: 490,
            type: "one_time",
            tax_behavior: "inclusive",
            recurring: null,
          },
        },
      ],
    },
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

function trackedFulfillment() {
  const purchases = new Map<string, StripePurchaseRow>();
  const entitlements = new Map<string, StripeEntitlementRow>();
  const events = new Map<string, { status: "received" | "fulfilled" }>();
  const notices = new Map<string, "sent">();
  const counts = { entitlements: 0, welcomes: 0, recoveries: 0, accessCodes: 0 };
  const store: StripeFulfillmentStore = {
    async insertPurchase(row) {
      const existing = [...purchases.values()].find((item) => item.checkout_session_id === row.checkout_session_id);
      if (existing) return { ok: false, reason: "duplicate" };
      const purchase: StripePurchaseRow = {
        id: "purchase-1",
        checkout_session_id: row.checkout_session_id,
        processing_status: "received",
        entitlement_id: null,
        price_id: row.price_id,
        product_type: row.product_type,
        collection_mechanism: row.collection_mechanism,
        letters_allowed: row.letters_allowed,
        customer_email: row.customer_email,
      };
      purchases.set(purchase.id, purchase);
      return { ok: true, purchase };
    },
    async getPurchase(checkoutSessionId) {
      return [...purchases.values()].find((item) => item.checkout_session_id === checkoutSessionId) ?? null;
    },
    async insertEvent(row) {
      if (events.has(row.stripe_event_id)) return { ok: false, reason: "duplicate" };
      events.set(row.stripe_event_id, { status: "received" });
      return { ok: true };
    },
    async markEventFulfilled(stripeEventId) {
      const event = events.get(stripeEventId);
      if (!event) throw new Error("event_missing");
      event.status = "fulfilled";
    },
    async insertEntitlement(row) {
      if (entitlements.has(row.external_order_ref)) return { ok: false, reason: "duplicate" };
      counts.entitlements += 1;
      const entitlement: StripeEntitlementRow = {
        id: "entitlement-1",
        purchaser_email: row.purchaser_email,
        product_type: row.product_type,
        collection_mechanism: row.collection_mechanism,
        letters_allowed: row.letters_allowed,
      };
      entitlements.set(row.external_order_ref, entitlement);
      return { ok: true, entitlement };
    },
    async getEntitlement(externalOrderRef) {
      return entitlements.get(externalOrderRef) ?? null;
    },
    async linkAndFulfill(checkoutSessionId, entitlementId) {
      const purchase = [...purchases.values()].find((item) => item.checkout_session_id === checkoutSessionId);
      if (!purchase) throw new Error("purchase_missing");
      if (purchase.processing_status === "fulfilled" && purchase.entitlement_id === entitlementId) {
        return "already_fulfilled";
      }
      purchase.processing_status = "fulfilled";
      purchase.entitlement_id = entitlementId;
      return "fulfilled";
    },
  };
  return {
    counts,
    events,
    notices,
    purchases,
    entitlements,
    fulfill: (input: Parameters<typeof fulfillStripePurchase>[1]) =>
      fulfillStripePurchase(
        {
          store,
          createAccessCode: () => {
            counts.accessCodes += 1;
            return "access-code";
          },
          hashAccessCode: async (accessCode) => `hash:${accessCode}`,
          sendWelcome: async (welcome) => {
            counts.welcomes += 1;
            notices.set(welcome.idempotencyKey, "sent");
            return "sent";
          },
          readNotice: async (idempotencyKey) => notices.get(idempotencyKey) ?? null,
          sendAccessRecovery: async () => {
            counts.recoveries += 1;
            return "sent";
          },
        },
        input,
      ),
  };
}

function fulfilled(): StripeFulfillmentResult {
  return {
    ok: true,
    outcome: "fulfilled",
    entitlement_id: "ent-1",
    checkout_session_id: SESSION_ID,
    welcome_email: "sent",
    recovery_email: "not_needed",
    access_code_in_response: false,
  };
}

describe("affiliate pilot", () => {
  it("stays off unless staging or development explicitly enables it", () => {
    expect(affiliatePilotEnabled({ VAULT_ENV: "staging" })).toBe(false);
    expect(affiliatePilotEnabled({ VAULT_ENV: "staging", AFFILIATE_PILOT_ENABLED: "yes" })).toBe(false);
    expect(affiliatePilotEnabled({ VAULT_ENV: "production", AFFILIATE_PILOT_ENABLED: "true" })).toBe(false);
    expect(affiliatePilotEnabled(pilotEnv())).toBe(true);
  });

  it("stores a referral only after an explicit accept", async () => {
    expect(referralChoiceEffect("decline")).toBe("skip");
    expect(referralChoiceEffect("later")).toBe("skip");
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    const declined = await handleAffiliateChoice(
      new Request("https://example.com/v1/affiliates/choice", {
        method: "POST",
        body: JSON.stringify({ choice: "decline", code: "salonana" }),
      }),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    expect(await declined.json()).toEqual({ stored: false });

    const accepted = await handleAffiliateChoice(
      new Request("https://example.com/v1/affiliates/choice", {
        method: "POST",
        body: JSON.stringify({ choice: "accept", code: "salonana" }),
      }),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    const body = (await accepted.json()) as { stored: boolean; token: string };
    expect(body.stored).toBe(true);
    expect(await readAttributionToken(SECRET, body.token, NOW)).toBe("salonana");

    const context = {} as { LvAffiliateRef: { choiceEffect: (choice: string) => string } };
    runInNewContext(readFileSync(new URL("../../js/affiliate-ref.js", import.meta.url), "utf8"), context);
    expect(context.LvAffiliateRef.choiceEffect("accept")).toBe("store");
    expect(context.LvAffiliateRef.choiceEffect("decline")).toBe("skip");
    expect(context.LvAffiliateRef.choiceEffect("close")).toBe("skip");
  });

  it("expires the signed referral after 30 days", async () => {
    const token = await issueAttributionToken(SECRET, "salonana", NOW);
    expect(token).toBeTruthy();
    expect(await readAttributionToken(SECRET, token!, NOW + 30 * DAY)).toBe("salonana");
    expect(await readAttributionToken(SECRET, token!, NOW + 30 * DAY + 1)).toBeNull();
    expect(await readAttributionToken(SECRET, `${token}x`, NOW)).toBeNull();
  });

  it("leaves checkout unchanged while the pilot is off", async () => {
    const off = await checkout(pilotEnv({ AFFILIATE_PILOT_ENABLED: undefined }), checkoutBody("signed-token"));
    expect(off.response.status).toBe(200);
    expect(off.params?.metadata?.affiliate_code).toBeUndefined();
    expect(off.params?.metadata).toMatchObject({ package_id: "single", ui_locale: "en" });

    const rejected = await checkout(pilotEnv({ AFFILIATE_PILOT_ENABLED: undefined }), {
      package: "single",
      immediate_service_requested: true,
      price_id: "price_from_browser",
    });
    expect(rejected.response.status).toBe(400);
  });

  it("adds only a verified partner code when the pilot is on", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    const token = await issueAttributionToken(SECRET, "salonana", NOW);
    const accepted = await checkout(pilotEnv(), checkoutBody(token!), async (code) => store.isActiveCode(code));
    expect(accepted.response.status).toBe(200);
    expect(accepted.params?.metadata?.affiliate_code).toBe("salonana");

    const stale = await checkout(pilotEnv(), checkoutBody("not-a-token"), async () => true);
    expect(stale.response.status).toBe(200);
    expect(stale.params?.metadata?.affiliate_code).toBeUndefined();
  });

  it("rounds commission half-up and refuses to guess missing VAT", () => {
    expect(calculateCommission({ amountTotalCents: 490, amountTaxCents: 98 })).toMatchObject({
      baseCents: 392,
      commissionCents: 78,
      status: "accrued",
    });
    expect(calculateCommission({ amountTotalCents: 490, amountTaxCents: 0 })).toMatchObject({
      baseCents: 490,
      commissionCents: 98,
    });
    expect(calculateCommission({ amountTotalCents: 5, amountTaxCents: 0 }).commissionCents).toBe(1);
    expect(calculateCommission({ amountTotalCents: 3, amountTaxCents: 0 }).commissionCents).toBe(1);
    expect(calculateCommission({ amountTotalCents: 2, amountTaxCents: 0 }).commissionCents).toBe(0);
    expect(calculateCommission({ amountTotalCents: 490, amountTaxCents: null })).toMatchObject({
      status: "tax_unresolved",
      baseCents: null,
      commissionCents: null,
    });
    expect(commissionStatusAfterRefund("accrued", 1)).toBe("voided");
    expect(commissionStatusAfterRefund("paid", 490)).toBe("reversed");
    expect(commissionPayable("accrued", NOW, NOW)).toBe(false);
    expect(commissionPayable("accrued", NOW - 15 * DAY, NOW)).toBe(true);
  });

  it("records one commission after fulfillment and retries a failed insert without a second entitlement", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    store.failInserts = 1;
    let entitlements = 0;
    let eventMarks = 0;
    const payload = JSON.stringify({
      id: "evt_affiliatePaid01",
      object: "event",
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { id: SESSION_ID, object: "checkout.session" } },
    });
    const signature = await sign(payload);
    const deps = {
      affiliateStore: store,
      verify: async (raw: string, header: string, secret: string) =>
        Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
      retrieveSession: async () =>
        paidSession({
          metadata_affiliate_code: "salonana",
          amount_tax: 98,
          payment_intent_id: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
        }),
      fulfill: async (): Promise<StripeFulfillmentResult> => {
        entitlements += entitlements === 0 ? 1 : 0;
        return fulfilled();
      },
      markEventFulfilled: async () => {
        eventMarks += 1;
      },
    };
    const first = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
      pilotEnv(),
      deps,
    );
    expect(first.status).toBe(500);
    expect(eventMarks).toBe(0);
    expect(store.commissions).toHaveLength(0);
    const second = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
      pilotEnv(),
      deps,
    );
    expect(second.status).toBe(200);
    expect(eventMarks).toBe(1);
    expect(entitlements).toBe(1);
    expect(store.commissions).toHaveLength(1);
    expect(store.commissions[0]).toMatchObject({
      commissionCents: 78,
      status: "accrued",
      paymentIntentId: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
    });
    const third = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
      pilotEnv(),
      deps,
    );
    expect(third.status).toBe(200);
    expect(store.commissions).toHaveLength(1);
    expect(entitlements).toBe(1);
  });

  it("finishes a missing commission on a repeated paid event without another letter", async () => {
    const affiliate = createMemoryAffiliateStore();
    await affiliate.createPartner({
      code: "pilot01",
      displayName: "Staging Pilot",
      contactEmail: "pilot01@example.com",
      locale: "hr",
    });
    affiliate.failInserts = 1;
    const tracked = trackedFulfillment();
    const payload = JSON.stringify({
      id: "evt_affiliateRetry01",
      object: "event",
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { id: SESSION_ID, object: "checkout.session" } },
    });
    const signature = await sign(payload);
    const deps = {
      affiliateStore: affiliate,
      verify: async (raw: string, header: string, secret: string) =>
        Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
      retrieveSession: async () =>
        paidSession({
          metadata_affiliate_code: "pilot01",
          amount_tax: 0,
          payment_intent_id: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
        }),
      fulfill: tracked.fulfill,
      markEventFulfilled: async (eventId: string) => {
        const event = tracked.events.get(eventId);
        if (!event) throw new Error("event_missing");
        event.status = "fulfilled";
      },
    };
    const request = () =>
      handleStripeWebhook(
        new Request("https://example.com/v1/webhooks/stripe", {
          method: "POST",
          headers: { "stripe-signature": signature },
          body: payload,
        }),
        pilotEnv(),
        deps,
      );
    const failed = await request();
    expect(failed.status).toBe(500);
    expect(tracked.events.get("evt_affiliateRetry01")?.status).toBe("received");
    expect(tracked.counts).toEqual({ entitlements: 1, welcomes: 1, recoveries: 0, accessCodes: 1 });
    expect(affiliate.commissions).toHaveLength(0);

    const completed = await request();
    expect(completed.status).toBe(200);
    expect(tracked.events.get("evt_affiliateRetry01")?.status).toBe("fulfilled");
    expect(tracked.counts).toEqual({ entitlements: 1, welcomes: 1, recoveries: 0, accessCodes: 1 });
    expect(affiliate.commissions).toHaveLength(1);
    expect(affiliate.commissions[0]).toMatchObject({
      status: "accrued",
      commissionCents: 98,
      paymentIntentId: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
    });
  });

  it("fulfills an ordinary purchase without waiting for an affiliate commission", async () => {
    const affiliate = createMemoryAffiliateStore();
    const tracked = trackedFulfillment();
    let commissionMarks = 0;
    const payload = JSON.stringify({
      id: "evt_ordinaryPaid01",
      object: "event",
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { id: SESSION_ID, object: "checkout.session" } },
    });
    const signature = await sign(payload);
    const response = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
      pilotEnv(),
      {
        affiliateStore: affiliate,
        verify: async (raw, header, secret) =>
          Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
        retrieveSession: async () => paidSession(),
        fulfill: tracked.fulfill,
        markEventFulfilled: async () => {
          commissionMarks += 1;
        },
      },
    );
    expect(response.status).toBe(200);
    expect(commissionMarks).toBe(0);
    expect(tracked.events.get("evt_ordinaryPaid01")?.status).toBe("fulfilled");
    expect(tracked.counts).toEqual({ entitlements: 1, welcomes: 1, recoveries: 0, accessCodes: 1 });
    expect(affiliate.commissions).toHaveLength(0);
  });

  it("records the missing commission when the purchase and webhook are already fulfilled", async () => {
    const affiliate = createMemoryAffiliateStore();
    await affiliate.createPartner({
      code: "pilot01",
      displayName: "Staging Pilot",
      contactEmail: "pilot01@example.com",
      locale: "hr",
    });
    const tracked = trackedFulfillment();
    const eventId = "evt_existingFulfilled01";
    tracked.purchases.set("purchase-1", {
      id: "purchase-1",
      checkout_session_id: SESSION_ID,
      processing_status: "fulfilled",
      entitlement_id: "entitlement-1",
      price_id: PRICE,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      letters_allowed: 1,
      customer_email: "buyer@example.com",
    });
    tracked.entitlements.set(SESSION_ID, {
      id: "entitlement-1",
      purchaser_email: "buyer@example.com",
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      letters_allowed: 1,
    });
    tracked.events.set(eventId, { status: "fulfilled" });
    tracked.notices.set(welcomeEmailIdempotencyKey("stripe", SESSION_ID), "sent");
    const payload = JSON.stringify({
      id: eventId,
      object: "event",
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { id: SESSION_ID, object: "checkout.session" } },
    });
    const signature = await sign(payload);
    const request = () =>
      handleStripeWebhook(
        new Request("https://example.com/v1/webhooks/stripe", {
          method: "POST",
          headers: { "stripe-signature": signature },
          body: payload,
        }),
        pilotEnv(),
        {
          affiliateStore: affiliate,
          verify: async (raw, header, secret) =>
            Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
          retrieveSession: async () =>
            paidSession({
              metadata_affiliate_code: "pilot01",
              amount_tax: 0,
              payment_intent_id: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
            }),
          fulfill: tracked.fulfill,
          markEventFulfilled: async (id: string) => {
            const event = tracked.events.get(id);
            if (!event) throw new Error("event_missing");
            event.status = "fulfilled";
          },
        },
      );

    const completed = await request();
    expect(completed.status).toBe(200);
    expect(affiliate.commissions).toHaveLength(1);
    expect(affiliate.commissions[0]).toMatchObject({
      status: "accrued",
      commissionCents: 98,
      paymentIntentId: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
    });
    expect(tracked.entitlements.size).toBe(1);
    expect(tracked.counts).toEqual({ entitlements: 0, welcomes: 0, recoveries: 0, accessCodes: 0 });
    expect(tracked.events.get(eventId)?.status).toBe("fulfilled");

    const repeated = await request();
    expect(repeated.status).toBe(200);
    expect(affiliate.commissions).toHaveLength(1);
    expect(tracked.entitlements.size).toBe(1);
    expect(tracked.counts.welcomes).toBe(0);
    expect(tracked.counts.recoveries).toBe(0);
  });

  it("voids the full commission on a partial refund and ignores refunds while disabled", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    await store.recordCheckout({
      affiliateCode: "salonana",
      checkoutSessionId: SESSION_ID,
      purchaseId: "purchase-1",
      paymentIntentId: "pi_test_affiliate01",
      amountTotalCents: 490,
      amountTaxCents: null,
    });
    expect(store.commissions[0].status).toBe("tax_unresolved");
    const payload = JSON.stringify({
      id: "evt_affiliateRefund01",
      object: "event",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          object: "charge",
          payment_intent: "pi_test_affiliate01",
          amount: 490,
          amount_refunded: 100,
        },
      },
    });
    const signature = await sign(payload);
    let fulfilledCalls = 0;
    const disabled = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
      pilotEnv({ AFFILIATE_PILOT_ENABLED: undefined }),
      {
        affiliateStore: store,
        verify: async (raw, header, secret) =>
          Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
        retrieveSession: async () => paidSession(),
        fulfill: async () => {
          fulfilledCalls += 1;
          return fulfilled();
        },
      },
    );
    expect(disabled.status).toBe(400);
    expect(fulfilledCalls).toBe(0);
    expect(store.commissions[0].status).toBe("tax_unresolved");

    const enabled = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: payload,
      }),
      pilotEnv(),
      {
        affiliateStore: store,
        verify: async (raw, header, secret) =>
          Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
        retrieveSession: async () => paidSession(),
        fulfill: async () => {
          fulfilledCalls += 1;
          return fulfilled();
        },
      },
    );
    expect(enabled.status).toBe(200);
    expect(fulfilledCalls).toBe(0);
    expect(store.commissions[0].status).toBe("voided");
  });

  it("keeps partner records separate and requires the server-side admin token", async () => {
    const store = createMemoryAffiliateStore();
    const env = pilotEnv();
    const missing = await handleAffiliateAdminCreate(
      new Request("https://example.com/v1/admin/affiliates", {
        method: "POST",
        body: JSON.stringify({ code: "salonana", display_name: "Salon Ana", contact_email: "ana@example.com" }),
      }),
      env,
      { store },
    );
    expect(missing.status).toBe(401);
    const created = await handleAffiliateAdminCreate(
      new Request("https://example.com/v1/admin/affiliates", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ code: "salonana", display_name: "Salon Ana", contact_email: "ana@example.com" }),
      }),
      env,
      { store },
    );
    expect(created.status).toBe(201);
    await store.createPartner({
      code: "otherana",
      displayName: "Other",
      contactEmail: "other@example.com",
      locale: "en",
    });
    const issued: string[] = [];
    await handleAffiliateLoginRequest(
      new Request("https://example.com/v1/affiliates/login/request", {
        method: "POST",
        body: JSON.stringify({ email: "ana@example.com" }),
      }),
      env,
      {
        store,
        nowMs: NOW,
        notifyLogin: async ({ token }) => {
          issued.push(token);
        },
      },
    );
    expect(issued).toHaveLength(1);
    const opened = await handleAffiliateLoginConsume(
      new Request(`https://example.com/v1/affiliates/login/consume?token=${issued[0]}`),
      env,
      { store, nowMs: NOW },
    );
    const session = ((await opened.json()) as { session_token: string }).session_token;
    await store.recordCheckout({
      affiliateCode: "otherana",
      checkoutSessionId: "cs_test_b22ZZvgXRaOZ74aqR7RTOSRilVqWqi5XSn0X1aXKP3aoALeWvkA1O1T33v",
      purchaseId: "purchase-2",
      paymentIntentId: "pi_test_other01",
      amountTotalCents: 1290,
      amountTaxCents: 0,
    });
    const me = await handleAffiliateMe(
      new Request("https://example.com/v1/affiliates/me", {
        headers: { Authorization: `Bearer ${session}` },
      }),
      env,
      { store, nowMs: NOW },
    );
    const view = (await me.json()) as { code: string; commissions: Array<{ commission_cents: number | null }> };
    expect(view.code).toBe("salonana");
    expect(view.commissions).toEqual([]);
    const closed = await handleAffiliateChoice(
      new Request("https://example.com/v1/affiliates/choice", {
        method: "POST",
        body: JSON.stringify({ choice: "accept", code: "salonana" }),
      }),
      pilotEnv({ AFFILIATE_PILOT_ENABLED: undefined }),
      { store },
    );
    expect(closed.status).toBe(404);
    const tooSoon = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ affiliate_id: "aff-2", commission_ids: ["com-1"], amount_cents: 258 }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(tooSoon.status).toBe(409);
  });

  it("keeps affiliate admin authorization separate from staging administration", async () => {
    const store = createMemoryAffiliateStore();
    const env = pilotEnv();
    const list = (authorization: string | undefined, current: Env = env) =>
      handleAffiliateAdminList(
        new Request("https://example.com/v1/admin/affiliates", {
          headers: authorization ? { Authorization: authorization } : {},
        }),
        current,
        { store },
      );
    const reject = async (route: "create" | "payout", authorization: string, current: Env = env) => {
      const path = route === "create" ? "/v1/admin/affiliates" : "/v1/admin/affiliates/payouts";
      const handler = route === "create" ? handleAffiliateAdminCreate : handleAffiliateAdminPayout;
      const response = await handler(
        new Request(`https://example.com${path}`, {
          method: "POST",
          headers: { Authorization: authorization },
          body: "{}",
        }),
        current,
        { store },
      );
      expect(response.status).toBe(401);
      expect(store.partners).toHaveLength(0);
      expect(store.payouts).toHaveLength(0);
    };

    expect((await list(undefined)).status).toBe(401);
    expect((await list(`Bearer ${STAGING_ADMIN}`)).status).toBe(401);
    expect((await list("Bearer wrong-token")).status).toBe(401);
    expect((await list(AFFILIATE_ADMIN, pilotEnv({ LETTER_VAULT_AFFILIATE_ADMIN_TOKEN: undefined }))).status).toBe(401);
    expect((await list(`Bearer ${AFFILIATE_ADMIN}`, pilotEnv({ LETTER_VAULT_AFFILIATE_ADMIN_TOKEN: "  " }))).status).toBe(401);
    await reject("create", `Bearer ${STAGING_ADMIN}`);
    await reject("payout", `Bearer ${STAGING_ADMIN}`);
    await reject("create", `Bearer ${AFFILIATE_ADMIN}`, pilotEnv({ LETTER_VAULT_AFFILIATE_ADMIN_TOKEN: undefined }));

    const opened = await list(`Bearer ${AFFILIATE_ADMIN}`);
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({ partners: [], payout_minimum_cents: 0 });
    expect((await list(AFFILIATE_ADMIN)).status).toBe(200);

    expect(getAccessPepper(env)).toBe(STAGING_ADMIN);
    expect(getAccessPepper(pilotEnv({ LETTER_VAULT_AFFILIATE_ADMIN_TOKEN: "different-affiliate-admin" }))).toBe(STAGING_ADMIN);
    expect(() => getAccessPepper(pilotEnv({ LETTER_VAULT_STAGING_ADMIN_TOKEN: undefined }))).toThrow(
      "access_pepper_not_configured",
    );

    const blocked = await handleManagementTestMintToken(
      new Request("https://example.com/v1/staging/management/test/mint-token", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}`, "Content-Type": "application/json" },
        body: "{}",
      }),
      env,
    );
    expect(blocked.status).toBe(401);
    expect(await blocked.json()).toMatchObject({ error: "access_denied" });

    const stillOpen = await handleManagementTestMintToken(
      new Request("https://example.com/v1/staging/management/test/mint-token", {
        method: "POST",
        headers: { Authorization: `Bearer ${STAGING_ADMIN}`, "Content-Type": "application/json" },
        body: "{}",
      }),
      env,
    );
    expect(stillOpen.status).toBe(400);
  });

  it("pays only the selected commissions when the amount matches exactly", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    await store.recordCheckout({
      affiliateCode: "salonana",
      checkoutSessionId: SESSION_ID,
      purchaseId: "purchase-1",
      paymentIntentId: "pi_test_affiliate01",
      amountTotalCents: 490,
      amountTaxCents: 98,
    });
    await store.recordCheckout({
      affiliateCode: "salonana",
      checkoutSessionId: "cs_test_b22ZZvgXRaOZ74aqR7RTOSRilVqWqi5XSn0X1aXKP3aoALeWvkA1O1T33v",
      purchaseId: "purchase-2",
      paymentIntentId: "pi_test_affiliate02",
      amountTotalCents: 1290,
      amountTaxCents: 0,
    });
    const readyAt = NOW - 15 * DAY;
    store.commissions[0].createdAtMs = readyAt;
    store.commissions[1].createdAtMs = readyAt;
    const env = pilotEnv();
    const mismatch = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: "aff-1",
          commission_ids: ["com-1", "com-2"],
          amount_cents: 78,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(mismatch.status).toBe(409);
    expect(store.commissions.map((row) => row.status)).toEqual(["accrued", "accrued"]);
    expect(store.payouts).toHaveLength(0);

    store.failPayouts = 1;
    const failed = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: "aff-1",
          commission_ids: ["com-1"],
          amount_cents: 78,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(failed.status).toBe(500);
    expect(store.commissions[0].status).toBe("accrued");
    expect(store.payouts).toHaveLength(0);

    const paid = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: "aff-1",
          commission_ids: ["com-1"],
          amount_cents: 78,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(paid.status).toBe(200);
    expect(store.commissions.map((row) => row.status)).toEqual(["paid", "accrued"]);
    expect(store.payouts).toEqual([{ affiliateId: "aff-1", amountCents: 78, commissionIds: ["com-1"] }]);

    const again = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: "aff-1",
          commission_ids: ["com-1"],
          amount_cents: 78,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(again.status).toBe(409);
    expect(store.payouts).toHaveLength(1);
    expect(store.commissions[1].status).toBe("accrued");
  });

  it("acknowledges an unlinkable refund without retrying or changing a commission", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    await store.recordCheckout({
      affiliateCode: "salonana",
      checkoutSessionId: SESSION_ID,
      purchaseId: "purchase-1",
      paymentIntentId: "pi_test_affiliate01",
      amountTotalCents: 490,
      amountTaxCents: 98,
    });
    let refunds = 0;
    let fulfilledCalls = 0;
    const original = store.applyRefund.bind(store);
    store.applyRefund = async (input) => {
      refunds += 1;
      return original(input);
    };
    const deps = {
      affiliateStore: store,
      verify: async (raw: string, header: string, secret: string) =>
        Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
      retrieveSession: async () => paidSession(),
      fulfill: async () => {
        fulfilledCalls += 1;
        return fulfilled();
      },
    };
    const missingIntent = JSON.stringify({
      id: "evt_affiliateRefundMissing",
      object: "event",
      type: "charge.refunded",
      livemode: false,
      data: { object: { object: "charge", amount: 490, amount_refunded: 100 } },
    });
    const acknowledged = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(missingIntent) },
        body: missingIntent,
      }),
      pilotEnv(),
      deps,
    );
    expect(acknowledged.status).toBe(200);
    expect(refunds).toBe(0);
    expect(fulfilledCalls).toBe(0);
    expect(store.commissions[0].status).toBe("accrued");

    const expanded = JSON.stringify({
      id: "evt_affiliateRefundExpanded",
      object: "event",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          object: "charge",
          payment_intent: { id: "pi_test_affiliate01", object: "payment_intent" },
          amount_refunded: 50,
        },
      },
    });
    const applied = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(expanded) },
        body: expanded,
      }),
      pilotEnv(),
      deps,
    );
    expect(applied.status).toBe(200);
    expect(refunds).toBe(1);
    expect(store.commissions[0].status).toBe("voided");
    const repeated = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(expanded) },
        body: expanded,
      }),
      pilotEnv(),
      deps,
    );
    expect(repeated.status).toBe(200);
    expect(store.commissions[0].status).toBe("voided");

    store.applyRefund = async () => {
      throw new Error("affiliate_store_down");
    };
    const retryable = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(expanded) },
        body: expanded,
      }),
      pilotEnv(),
      deps,
    );
    expect(retryable.status).toBe(500);
    expect((await retryable.json()) as { error: string }).toMatchObject({
      error: "affiliate_adjustment_unrecorded",
    });
    expect(store.commissions[0].status).toBe("voided");

    const unsupported = JSON.stringify({
      id: "evt_affiliateUnsupported",
      object: "event",
      type: "customer.created",
      livemode: false,
      data: { object: { object: "customer", id: "cus_test" } },
    });
    const rejected = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "t=1,v1=deadbeef" },
        body: unsupported,
      }),
      pilotEnv(),
      deps,
    );
    expect(rejected.status).toBe(400);
    const unknown = await handleStripeWebhook(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": await sign(unsupported) },
        body: unsupported,
      }),
      pilotEnv(),
      deps,
    );
    expect(unknown.status).toBe(400);
    expect(fulfilledCalls).toBe(0);
  });

  it("sends the partner login link through the injected mailer and keeps it out of the response", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    const sent: Array<{ to: string; subject: string; text: string; html: string }> = [];
    const response = await handleAffiliateLoginRequest(
      new Request("https://example.com/v1/affiliates/login/request", {
        method: "POST",
        body: JSON.stringify({ email: "ana@example.com" }),
      }),
      pilotEnv(),
      {
        store,
        nowMs: NOW,
        sendLogin: async (_env, message) => {
          sent.push(message);
          return { ok: true, providerMessageId: "mock", errorSummary: null, httpStatus: 200 };
        },
      },
    );
    const body = await response.json();
    expect(body).toEqual({ ok: true });
    expect(JSON.stringify(body)).not.toContain("token");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("ana@example.com");
    expect(sent[0].text).toContain("/letter-vault/affiliate/?token=");
    expect(sent[0].text).not.toContain("/v1/affiliates/login/consume");
    const silent = await deliverAffiliateLoginLink(
      pilotEnv({ RESEND_API_KEY: undefined }),
      { to: "ana@example.com", locale: "en", token: "one-time" },
    );
    expect(silent.ok).toBe(false);
    const closed = await handleAffiliateLoginRequest(
      new Request("https://example.com/v1/affiliates/login/request", {
        method: "POST",
        body: JSON.stringify({ email: "ana@example.com" }),
      }),
      pilotEnv({ AFFILIATE_PILOT_ENABLED: undefined, VAULT_ENV: "production" }),
      {
        store,
        sendLogin: async () => {
          throw new Error("mailer must not run");
        },
      },
    );
    expect(closed.status).toBe(404);
  });
});

describe("purchase page referral consent", () => {
  it("leaves an ordinary checkout request unchanged until a referral was accepted", async () => {
    const page = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    const entrance = readFileSync(new URL("../../js/entrance.js", import.meta.url), "utf8");
    expect(page).toContain('id="affiliate-referral"');
    expect(page.indexOf('src="js/affiliate-ref.js"')).toBeLessThan(page.indexOf('src="js/entrance.js'));
    expect(entrance).not.toContain("sessionStorage");
    expect(entrance).toContain("LvAffiliateRef.readToken");
    expect(entrance).toContain("if (acceptedToken) checkoutOptions.affiliateToken = acceptedToken");

    const checkout = createRequire(import.meta.url)(
      fileURLToPath(new URL("../../js/checkout-start.js", import.meta.url)),
    ) as {
      startHostedCheckout: (options: Record<string, unknown>) => Promise<{ ok: boolean }>;
    };
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return {
        status: 200,
        json: async () => ({ url: "https://checkout.stripe.com/c/pay/cs_test_page" }),
      };
    };
    const base = {
      envName: "staging",
      packageId: "single",
      apiBase: "https://staging.example",
      immediateServiceRequested: true,
      uiLocale: "en",
      fetchImpl,
    };
    await checkout.startHostedCheckout(base);
    expect(bodies[0]).toEqual({
      package: "single",
      immediate_service_requested: true,
      ui_locale: "en",
    });
    await checkout.startHostedCheckout({ ...base, affiliateToken: " signed-token " });
    expect(bodies[1].affiliate_token).toBe("signed-token");
  });

  it("keeps the signed token for 30 days and rejects it afterwards", async () => {
    const token = await issueAttributionToken(SECRET, "pilot01", NOW);
    expect(await readAttributionToken(SECRET, token, NOW + 10 * DAY)).toBe("pilot01");
    expect(await readAttributionToken(SECRET, token, NOW + 30 * DAY)).toBe("pilot01");
    expect(await readAttributionToken(SECRET, token, NOW + 30 * DAY + 1)).toBeNull();
  });

  it("remembers an accepted recommendation across browser sessions and withdrawals", async () => {
    const referralSource = readFileSync(new URL("../../js/affiliate-ref.js", import.meta.url), "utf8");
    expect(referralSource).not.toContain("sessionStorage");
    expect(referralSource).not.toContain("localStorage");
    expect(referralSource).toContain("; Secure; SameSite=Lax");
    expect(referralSource).not.toMatch(/gtag|analytics|fbq/);

    function element() {
      const el: {
        nodeType: number;
        className: string;
        type: string;
        children: Array<ReturnType<typeof element>>;
        listeners: Record<string, () => void>;
        textContent: string;
        setAttribute: () => void;
        appendChild: (child: ReturnType<typeof element>) => ReturnType<typeof element>;
        addEventListener: (type: string, fn: () => void) => void;
      } = {
        nodeType: 1,
        className: "",
        type: "",
        children: [],
        listeners: {},
        textContent: "",
        setAttribute() {},
        appendChild(child) {
          this.children.push(child);
          return child;
        },
        addEventListener(type, fn) {
          this.listeners[type] = fn;
        },
      };
      let text = "";
      Object.defineProperty(el, "textContent", {
        get() {
          return text;
        },
        set(value: string) {
          text = value;
          el.children = [];
        },
      });
      return el;
    }

    type CookieRecord = {
      name: string;
      value: string;
      path: string;
      expires: number;
      secure: boolean;
      sameSite: string;
    };
    const records: CookieRecord[] = [];
    const writes: string[] = [];
    const clock = { ms: NOW };
    function pathMatches(requestPath: string, cookiePath: string) {
      if (cookiePath === "/") return requestPath.startsWith("/");
      if (requestPath === cookiePath) return true;
      const prefix = cookiePath.endsWith("/") ? cookiePath : `${cookiePath}/`;
      return requestPath.startsWith(prefix);
    }
    function documentFor(location: { href: string }) {
      const doc = { createElement: element };
      Object.defineProperty(doc, "cookie", {
        configurable: true,
        get() {
          const path = new URL(location.href).pathname;
          return records
            .filter((item) => item.expires > clock.ms && pathMatches(path, item.path))
            .map((item) => `${item.name}=${item.value}`)
            .join("; ");
        },
        set(line: string) {
          writes.push(line);
          const parts = line.split(";").map((part) => part.trim());
          const eq = parts[0].indexOf("=");
          const name = parts[0].slice(0, eq);
          const value = parts[0].slice(eq + 1);
          let path = "/";
          let maxAge = 0;
          let secure = false;
          let sameSite = "";
          for (const part of parts.slice(1)) {
            const split = part.indexOf("=");
            const key = (split === -1 ? part : part.slice(0, split)).toLowerCase();
            const attr = split === -1 ? "" : part.slice(split + 1);
            if (key === "path") path = attr;
            if (key === "max-age") maxAge = Number(attr);
            if (key === "secure") secure = true;
            if (key === "samesite") sameSite = attr;
          }
          const index = records.findIndex((item) => item.name === name && item.path === path);
          if (index >= 0) records.splice(index, 1);
          if (maxAge > 0) {
            records.push({ name, value, path, expires: clock.ms + maxAge * 1000, secure, sameSite });
          }
        },
      });
      return doc;
    }

    function openPage(href: string) {
      const location = { href };
      const context = {
        URL,
        document: documentFor(location),
        window: { location },
        sessionStorage: new Proxy(
          {},
          { get() { throw new Error("sessionStorage used"); } },
        ),
      };
      runInNewContext(referralSource, context);
      return context as typeof context & {
        LvAffiliateRef: {
          readToken: (nowMs?: number) => string;
          mount: (options: {
            lang: string;
            host: ReturnType<typeof element>;
            nowMs?: number;
            request?: (body: { choice: string; code: string }) => Promise<{ stored?: boolean; token?: string }>;
          }) => void;
        };
      };
    }

    async function settle() {
      for (let step = 0; step < 5; step += 1) await Promise.resolve();
    }

    const firstToken = await issueAttributionToken(SECRET, "pilot01", NOW);
    const secondToken = await issueAttributionToken(SECRET, "pilot02", NOW);
    let requests = 0;
    const plain = openPage("https://preview.example/letter-vault/");
    const quiet = element();
    plain.LvAffiliateRef.mount({ lang: "hr", host: quiet, nowMs: NOW });
    expect(quiet.children).toHaveLength(0);
    expect(writes).toHaveLength(0);

    const first = openPage("https://preview.example/letter-vault/?ref=pilot01");
    const host = element();
    first.LvAffiliateRef.mount({
      lang: "hr",
      host,
      nowMs: NOW,
      request: async () => {
        requests += 1;
        return { stored: true, token: firstToken };
      },
    });
    expect(host.children[0].textContent).toBe("Preporuka");
    expect(host.children[1].textContent).toContain("30 dana");
    expect(host.children[1].textContent).toContain("izvorom te preporuke");
    host.children[3].listeners.click();
    expect(requests).toBe(0);
    expect(writes).toHaveLength(0);
    expect(first.LvAffiliateRef.readToken(NOW)).toBe("");

    first.LvAffiliateRef.mount({
      lang: "en",
      host,
      nowMs: NOW,
      request: async () => {
        requests += 1;
        return { stored: false };
      },
    });
    expect(host.children[4].textContent).toBe("Close");
    host.children[2].listeners.click();
    await settle();
    expect(requests).toBe(1);
    expect(writes).toHaveLength(0);
    first.LvAffiliateRef.mount({ lang: "en", host, nowMs: NOW });
    host.children[4].listeners.click();
    expect(writes).toHaveLength(0);

    first.LvAffiliateRef.mount({
      lang: "en",
      host,
      nowMs: NOW,
      request: async () => ({ stored: true, token: firstToken }),
    });
    expect(host.children.map((child) => child.textContent).join(" ")).not.toMatch(/partner|commission|proviz/i);
    host.children[2].listeners.click();
    await settle();
    expect(writes.at(-1)).toContain("Max-Age=2592000");
    expect(writes.at(-1)).toContain("Path=/letter-vault");
    expect(writes.at(-1)).toContain("Secure");
    expect(writes.at(-1)).toContain("SameSite=Lax");
    expect(writes.at(-1)).toContain(encodeURIComponent(firstToken));
    expect(records).toHaveLength(1);
    expect(records[0].secure).toBe(true);
    expect(records[0].sameSite).toBe("Lax");

    const reopened = openPage("https://preview.example/letter-vault/");
    clock.ms = NOW + 10 * DAY;
    expect(reopened.LvAffiliateRef.readToken(clock.ms)).toBe(firstToken);
    const returned = element();
    reopened.LvAffiliateRef.mount({ lang: "hr", host: returned, nowMs: clock.ms });
    expect(returned.children[0].textContent).toContain("zapamćena 30 dana");
    expect(returned.children[1].textContent).toBe("Ukloni preporuku");

    const other = openPage("https://preview.example/letter-vault/?ref=pilot02");
    const otherHost = element();
    other.LvAffiliateRef.mount({
      lang: "en",
      host: otherHost,
      nowMs: clock.ms,
      request: async () => ({ stored: true, token: secondToken }),
    });
    const writesBeforeDecline = writes.length;
    otherHost.children[3].listeners.click();
    expect(writes).toHaveLength(writesBeforeDecline);
    expect(other.LvAffiliateRef.readToken(clock.ms)).toBe(firstToken);
    other.LvAffiliateRef.mount({
      lang: "en",
      host: otherHost,
      nowMs: clock.ms,
      request: async () => ({ stored: true, token: secondToken }),
    });
    otherHost.children[2].listeners.click();
    await settle();
    expect(other.LvAffiliateRef.readToken(clock.ms)).toBe(secondToken);

    clock.ms = NOW + 30 * DAY + 1;
    expect(reopened.LvAffiliateRef.readToken(clock.ms)).toBe("");
    expect(records).toHaveLength(0);

    const fresh = await issueAttributionToken(SECRET, "pilot01", NOW);
    clock.ms = NOW;
    const again = openPage("https://preview.example/?ref=pilot01");
    const rootHost = element();
    again.LvAffiliateRef.mount({
      lang: "en",
      host: rootHost,
      nowMs: NOW,
      request: async () => ({ stored: true, token: fresh }),
    });
    rootHost.children[2].listeners.click();
    await settle();
    expect(writes.at(-1)).toContain("Path=/;");
    const withdrawal = element();
    again.window.location.href = "https://preview.example/";
    again.LvAffiliateRef.mount({ lang: "en", host: withdrawal, nowMs: NOW });
    expect(withdrawal.children[1].textContent).toBe("Remove recommendation");
    withdrawal.children[1].listeners.click();
    expect(again.LvAffiliateRef.readToken(NOW)).toBe("");
    expect(records.filter((item) => item.path === "/")).toHaveLength(0);
  });
});
