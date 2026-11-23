import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { Env } from "../src/env";
import type { RetrievedCheckoutSession } from "../src/lib/stripe-checkout-retrieve";
import {
  fulfillStripePurchase,
  type StripeEntitlementRow,
  type StripeFulfillmentResult,
  type StripeFulfillmentStore,
  type StripeNoticeStatus,
  type StripePurchaseRow,
} from "../src/lib/stripe-purchase-fulfillment";
import { handleStripeWebhook } from "../src/routes/stripe-webhook";

const TEST_PRICE_SINGLE = "price_TestSingleLetter01";

const SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";
const LIVE_SESSION_ID = "cs_live_b22ZZvgXRaOZ74aqR7RTOSRilVqWqi5XSn0X1aXKP3aoALeWvkA1O1T33v";
const EVENT_A = "evt_1WebhookEvent01";
const EVENT_B = "evt_1WebhookEvent02";
const WEBHOOK_SECRET = "whsec_test_letter_vault_not_a_real_secret";
const TEST_API_KEY = "sk_test_letter_vault_not_a_real_key";
const LIVE_API_KEY = "sk_live_letter_vault_not_a_real_key";
const BUYER = "buyer@example.com";
const cryptoProvider = Stripe.createSubtleCryptoProvider();

function stagingEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_SECRET_KEY: TEST_API_KEY,
    STRIPE_PRICE_SINGLE: TEST_PRICE_SINGLE,
    STRIPE_PRICE_FREE_COLLECTION: "price_TestFreeCollection01",
    STRIPE_PRICE_FIXED_MILESTONES: "price_TestFixedMilestones01",
    STRIPE_PRICE_RECURRING: "price_TestRecurringLetters01",
    ...overrides,
  };
}

function eventBody(input?: {
  id?: string;
  type?: string;
  livemode?: boolean;
  sessionId?: string;
}): string {
  return JSON.stringify({
    id: input?.id ?? EVENT_A,
    object: "event",
    type: input?.type ?? "checkout.session.completed",
    livemode: input?.livemode ?? false,
    data: {
      object: {
        id: input?.sessionId ?? SESSION_ID,
        object: "checkout.session",
        payment_status: "paid",
        customer_email: "attacker@example.com",
        metadata: { letters_allowed: "10", price_id: "price_from_the_request" },
        line_items: {
          data: [
            {
              quantity: 9,
              price: { id: "price_from_the_event_body" },
            },
          ],
        },
      },
    },
  });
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
    customer_email: BUYER,
    line_items: {
      data: [
        {
          quantity: 1,
          currency: "eur",
          amount_subtotal: 490,
          amount_total: 490,
          amount_discount: 0,
          price: {
            id: TEST_PRICE_SINGLE,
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

async function sign(payload: string, timestamp = Math.floor(Date.now() / 1000), secret = WEBHOOK_SECRET) {
  return Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret,
    timestamp,
    cryptoProvider,
  });
}

async function post(
  env: Env,
  payload: string,
  signature: string,
  deps?: Parameters<typeof handleStripeWebhook>[2],
): Promise<Response> {
  return handleStripeWebhook(
    new Request("https://example.com/v1/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }),
    env,
    deps,
  );
}

function memoryFulfillment() {
  const purchases = new Map<string, StripePurchaseRow>();
  const events = new Map<string, { status: "received" | "fulfilled" }>();
  const entitlements = new Map<string, StripeEntitlementRow>();
  const notices = new Map<string, StripeNoticeStatus>();
  const created: string[] = [];
  const sent: string[] = [];
  const recoveryCalls: string[] = [];
  let welcomeResult: "sent" | "failed" = "sent";
  let recoveryResult: StripeNoticeStatus = "sent";
  let purchaseSeq = 0;
  let entitlementSeq = 0;

  const store: StripeFulfillmentStore = {
    async insertPurchase(row) {
      const existing = [...purchases.values()].find(
        (item) => item.checkout_session_id === row.checkout_session_id,
      );
      if (existing) return { ok: false, reason: "duplicate" };
      const purchase: StripePurchaseRow = {
        id: `purchase-${++purchaseSeq}`,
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
      const entitlement: StripeEntitlementRow = {
        id: `entitlement-${++entitlementSeq}`,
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
      const purchase = [...purchases.values()].find(
        (item) => item.checkout_session_id === checkoutSessionId,
      );
      if (!purchase) throw new Error("purchase_missing");
      if (purchase.processing_status === "fulfilled") return "already_fulfilled";
      purchase.entitlement_id = entitlementId;
      purchase.processing_status = "fulfilled";
      return "fulfilled";
    },
  };

  return {
    created,
    sent,
    recoveryCalls,
    entitlements,
    failWelcome() {
      welcomeResult = "failed";
    },
    setRecovery(result: StripeNoticeStatus) {
      recoveryResult = result;
    },
    fulfill(input: Parameters<typeof fulfillStripePurchase>[1]): Promise<StripeFulfillmentResult> {
      return fulfillStripePurchase(
        {
          store,
          createAccessCode: () => {
            const code = `LV-CODE-${created.length + 1}`;
            created.push(code);
            return code;
          },
          hashAccessCode: async (accessCode) => `hash:${accessCode}`,
          sendWelcome: async (welcome) => {
            sent.push(welcome.accessCode);
            notices.set(welcome.idempotencyKey, welcomeResult);
            return welcomeResult;
          },
          readNotice: async (key) => notices.get(key) ?? null,
          sendAccessRecovery: async (notice) => {
            recoveryCalls.push(notice.idempotencyKey);
            notices.set(notice.idempotencyKey, recoveryResult);
            return recoveryResult;
          },
        },
        input,
      );
    },
  };
}

describe("POST /v1/webhooks/stripe", () => {
  it("rejects an invalid signature before retrieval or fulfillment", async () => {
    const payload = eventBody();
    const signature = await sign(payload);
    const retrieveCalls: string[] = [];
    const response = await post(stagingEnv(), `${payload} `, signature, {
      retrieveSession: async (sessionId) => {
        retrieveCalls.push(sessionId);
        return paidSession();
      },
      fulfill: async () => {
        throw new Error("fulfill_must_not_run");
      },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_signature_invalid" });
    expect(retrieveCalls).toEqual([]);
  });

  it("rejects a stale signature timestamp", async () => {
    const payload = eventBody();
    const signature = await sign(payload, Math.floor(Date.now() / 1000) - 3600);
    let retrieved = false;
    const response = await post(stagingEnv(), payload, signature, {
      retrieveSession: async () => {
        retrieved = true;
        return paidSession();
      },
      fulfill: async () => {
        throw new Error("fulfill_must_not_run");
      },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_signature_timestamp_expired" });
    expect(retrieved).toBe(false);
  });

  it("rejects an unpaid retrieved session without issuing access", async () => {
    const payload = eventBody();
    const signature = await sign(payload);
    let fulfilled = false;
    const response = await post(stagingEnv(), payload, signature, {
      retrieveSession: async () => paidSession({ payment_status: "unpaid" }),
      fulfill: async () => {
        fulfilled = true;
        throw new Error("fulfill_must_not_run");
      },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_payment_not_paid" });
    expect(fulfilled).toBe(false);
  });

  it("rejects an unknown price id from the retrieved session", async () => {
    const payload = eventBody();
    const signature = await sign(payload);
    const session = paidSession();
    const line = session.line_items as { data: Array<{ price: { id: string } }> };
    line.data[0]!.price.id = "price_not_in_the_catalog";
    let fulfilled = false;
    const response = await post(stagingEnv(), payload, signature, {
      retrieveSession: async () => session,
      fulfill: async () => {
        fulfilled = true;
        throw new Error("fulfill_must_not_run");
      },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_price_id_unknown" });
    expect(fulfilled).toBe(false);
  });

  it("rejects a live event on staging and a test event on production", async () => {
    const livePayload = eventBody({ livemode: true, sessionId: LIVE_SESSION_ID });
    const liveSignature = await sign(livePayload);
    let retrieved = false;
    const staging = await post(stagingEnv(), livePayload, liveSignature, {
      retrieveSession: async () => {
        retrieved = true;
        return paidSession({ id: LIVE_SESSION_ID, livemode: true });
      },
      fulfill: async () => {
        throw new Error("fulfill_must_not_run");
      },
    });

    const testPayload = eventBody();
    const testSignature = await sign(testPayload);
    const production = await post(
      stagingEnv({ VAULT_ENV: "production", STRIPE_SECRET_KEY: LIVE_API_KEY }),
      testPayload,
      testSignature,
      {
        retrieveSession: async () => {
          retrieved = true;
          return paidSession();
        },
        fulfill: async () => {
          throw new Error("fulfill_must_not_run");
        },
      },
    );

    expect(staging.status).toBe(400);
    expect(await staging.json()).toEqual({ error: "stripe_environment_mismatch" });
    expect(production.status).toBe(400);
    expect(await production.json()).toEqual({ error: "stripe_environment_mismatch" });
    expect(retrieved).toBe(false);
  });

  it("fulfills one paid session from the retrieved price and ignores the event body", async () => {
    const tools = memoryFulfillment();
    const payload = eventBody();
    const signature = await sign(payload);
    const response = await post(stagingEnv(), payload, signature, {
      retrieveSession: async (sessionId) => {
        expect(sessionId).toBe(SESSION_ID);
        return paidSession();
      },
      fulfill: (input) => {
        expect(input.payment.price_id).toBe(TEST_PRICE_SINGLE);
        expect(input.payment.letters_allowed).toBe(1);
        expect(input.purchaser_email).toBe(BUYER);
        expect(input.event_id).toBe(EVENT_A);
        return tools.fulfill(input);
      },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(body)).toEqual({ received: true });
    expect(tools.entitlements.size).toBe(1);
    expect(tools.created).toHaveLength(1);
    expect(tools.sent).toHaveLength(1);
    expect(tools.recoveryCalls).toHaveLength(0);
    expect(body).not.toContain(WEBHOOK_SECRET);
    expect(body).not.toContain(TEST_API_KEY);
    expect(body).not.toContain(BUYER);
    expect(body).not.toContain("LV-CODE");
    expect(body).not.toContain("attacker@example.com");
    expect(body).not.toContain("price_from_the_event_body");
  });

  it("does not issue a second entitlement for a repeated event or another event on the same session", async () => {
    const tools = memoryFulfillment();
    const deps = {
      retrieveSession: async () => paidSession(),
      fulfill: tools.fulfill.bind(tools),
    };
    const firstPayload = eventBody();
    const first = await post(stagingEnv(), firstPayload, await sign(firstPayload), deps);
    const repeat = await post(stagingEnv(), firstPayload, await sign(firstPayload), deps);
    const secondPayload = eventBody({
      id: EVENT_B,
      type: "checkout.session.async_payment_succeeded",
    });
    const second = await post(stagingEnv(), secondPayload, await sign(secondPayload), deps);

    expect(first.status).toBe(200);
    expect(repeat.status).toBe(200);
    expect(second.status).toBe(200);
    expect(tools.entitlements.size).toBe(1);
    expect(tools.created).toHaveLength(1);
    expect(tools.sent).toHaveLength(1);
    expect(tools.recoveryCalls).toHaveLength(0);
  });

  it("returns 500 when fulfillment has not recorded delivery, then accepts a safe retry", async () => {
    const tools = memoryFulfillment();
    tools.failWelcome();
    tools.setRecovery("failed");
    const payload = eventBody();
    const signature = await sign(payload);
    const deps = {
      retrieveSession: async () => paidSession(),
      fulfill: tools.fulfill.bind(tools),
    };

    const failed = await post(stagingEnv(), payload, signature, deps);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "stripe_fulfillment_notice_unrecorded" });
    expect(tools.entitlements.size).toBe(1);
    expect(tools.created).toHaveLength(1);
    expect(tools.sent).toHaveLength(1);

    tools.setRecovery("sent");
    const retried = await post(stagingEnv(), payload, await sign(payload), deps);
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({ received: true });
    expect(tools.created).toHaveLength(1);
    expect(tools.sent).toHaveLength(1);
    expect(tools.recoveryCalls).toEqual([
      `ACCESS-RECOVERY-stripe-${SESSION_ID}`,
      `ACCESS-RECOVERY-stripe-${SESSION_ID}`,
    ]);
  });

  it("returns 500 when the Checkout Session cannot be retrieved", async () => {
    const payload = eventBody();
    const signature = await sign(payload);
    let fulfilled = false;
    const response = await post(stagingEnv(), payload, signature, {
      retrieveSession: async () => {
        throw new Error("stripe network down sk_test_letter_vault_not_a_real_key");
      },
      fulfill: async () => {
        fulfilled = true;
        throw new Error("fulfill_must_not_run");
      },
    });
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toEqual({ error: "stripe_checkout_retrieve_failed" });
    expect(fulfilled).toBe(false);
    expect(body).not.toContain(TEST_API_KEY);
    expect(body).not.toContain("stripe network down");
  });

  it("routes POST /v1/webhooks/stripe and stays unconfigured without secrets", async () => {
    const worker = (await import("../src/index")).default;
    const response = await worker.fetch(
      new Request("https://example.com/v1/webhooks/stripe", {
        method: "POST",
        body: "{}",
      }),
      { VAULT_ENV: "staging" },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "stripe_webhook_not_configured" });
  });
});
