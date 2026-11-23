import { describe, expect, it } from "vitest";
import { stripeAccessRecoveryIdempotencyKey } from "../src/lib/idempotency-keys";
import { STRIPE_FIXTURE_PRICE_SINGLE } from "../src/lib/stripe-price-catalog";
import {
  fulfillStripePurchase,
  type StripeEntitlementRow,
  type StripeFulfillmentStore,
  type StripeNoticeStatus,
  type StripePurchaseRow,
  type VerifiedStripePayment,
} from "../src/lib/stripe-purchase-fulfillment";

const SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";
const EVENT_A = "evt_1FirstEvent01";
const EVENT_B = "evt_1SecondEvent02";

function payment(overrides?: Partial<VerifiedStripePayment>): VerifiedStripePayment {
  return {
    eligible: true,
    environment: "staging",
    event_type: "checkout.session.completed",
    livemode: false,
    checkout_session_id: SESSION_ID,
    source: "stripe",
    external_order_ref: SESSION_ID,
    welcome_idempotency_key: `WELCOME-stripe-${SESSION_ID}`,
    price_id: STRIPE_FIXTURE_PRICE_SINGLE,
    product_type: "SINGLE",
    collection_mechanism: "SINGLE",
    letters_allowed: 1,
    currency: "eur",
    unit_amount_cents: 490,
    tax_behavior: "inclusive",
    price_type: "one_time",
    paid_currency: "eur",
    paid_amount_cents: 490,
    presentment: null,
    ...overrides,
  };
}

function memoryStore() {
  const purchases = new Map<string, StripePurchaseRow>();
  const events = new Map<string, { status: "received" | "fulfilled"; purchase_id: string }>();
  const entitlements = new Map<string, StripeEntitlementRow>();
  const hashes: string[] = [];
  let failLink = false;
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
      return (
        [...purchases.values()].find((item) => item.checkout_session_id === checkoutSessionId) ??
        null
      );
    },
    async insertEvent(row) {
      if (events.has(row.stripe_event_id)) return { ok: false, reason: "duplicate" };
      events.set(row.stripe_event_id, { status: "received", purchase_id: row.purchase_id });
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
      hashes.push(row.access_code_hash);
      return { ok: true, entitlement };
    },
    async getEntitlement(externalOrderRef) {
      return entitlements.get(externalOrderRef) ?? null;
    },
    async linkAndFulfill(checkoutSessionId, entitlementId) {
      if (failLink) {
        failLink = false;
        throw new Error("db_unavailable");
      }
      const purchase = [...purchases.values()].find(
        (item) => item.checkout_session_id === checkoutSessionId,
      );
      if (!purchase) throw new Error("purchase_missing");
      if (purchase.entitlement_id && purchase.entitlement_id !== entitlementId) {
        throw new Error("stripe_purchase_entitlement_locked");
      }
      if (purchase.processing_status === "fulfilled") return "already_fulfilled";
      purchase.entitlement_id = entitlementId;
      purchase.processing_status = "fulfilled";
      return "fulfilled";
    },
  };

  return {
    store,
    hashes,
    purchases,
    events,
    entitlements,
    failNextLink() {
      failLink = true;
    },
  };
}

const RECOVERY_KEY = `ACCESS-RECOVERY-stripe-${SESSION_ID}`;
const WELCOME_KEY = `WELCOME-stripe-${SESSION_ID}`;

function harness(state: ReturnType<typeof memoryStore>) {
  const sent: string[] = [];
  const created: string[] = [];
  const recoveryCalls: string[] = [];
  const notices = new Map<string, StripeNoticeStatus>();
  let welcomeResult: "sent" | "failed" | "skipped" = "sent";
  let recoveryResult: StripeNoticeStatus = "sent";
  return {
    sent,
    created,
    recoveryCalls,
    notices,
    failWelcome() {
      welcomeResult = "failed";
    },
    welcomeReturns(result: "sent" | "failed" | "skipped") {
      welcomeResult = result;
    },
    setRecovery(result: StripeNoticeStatus) {
      recoveryResult = result;
    },
    seedNotice(key: string, status: StripeNoticeStatus) {
      notices.set(key, status);
    },
    deps: {
      store: state.store,
      createAccessCode: () => {
        const code = `LV-CODE-${created.length + 1}`;
        created.push(code);
        return code;
      },
      hashAccessCode: async (accessCode: string) => `hash:${accessCode}`,
      sendWelcome: async (input: { accessCode: string; idempotencyKey: string }) => {
        sent.push(input.accessCode);
        expect(input.idempotencyKey).toBe(WELCOME_KEY);
        if (welcomeResult === "sent" || welcomeResult === "failed") {
          notices.set(input.idempotencyKey, welcomeResult);
        }
        return welcomeResult;
      },
      readNotice: async (idempotencyKey: string) => notices.get(idempotencyKey) ?? null,
      sendAccessRecovery: async (input: { idempotencyKey: string; purchaserEmail: string }) => {
        expect(input.idempotencyKey).toBe(RECOVERY_KEY);
        expect(input.purchaserEmail).toBe("buyer@example.com");
        recoveryCalls.push(input.idempotencyKey);
        notices.set(input.idempotencyKey, recoveryResult);
        return recoveryResult;
      },
    },
  };
}

describe("fulfillStripePurchase", () => {
  it("fulfills one paid session and sends one welcome", async () => {
    const state = memoryStore();
    const tools = harness(state);
    const result = await fulfillStripePurchase(tools.deps, {
      payment: payment(),
      event_id: EVENT_A,
      purchaser_email: "Buyer@Example.com",
    });

    expect(result).toMatchObject({
      ok: true,
      outcome: "fulfilled",
      welcome_email: "sent",
      recovery_email: "not_needed",
      access_code_in_response: false,
      checkout_session_id: SESSION_ID,
    });
    expect(tools.recoveryCalls).toHaveLength(0);
    expect(state.entitlements.size).toBe(1);
    expect(state.purchases.size).toBe(1);
    expect(tools.sent).toEqual(["LV-CODE-1"]);
    expect(JSON.stringify(result)).not.toContain("LV-CODE-1");
    expect([...state.purchases.values()][0]?.processing_status).toBe("fulfilled");
    expect(state.events.get(EVENT_A)?.status).toBe("fulfilled");
  });

  it("does not issue a second code for a repeated event", async () => {
    const state = memoryStore();
    const tools = harness(state);
    const input = { payment: payment(), event_id: EVENT_A, purchaser_email: "buyer@example.com" };
    await fulfillStripePurchase(tools.deps, input);
    const repeat = await fulfillStripePurchase(tools.deps, input);

    expect(repeat).toMatchObject({
      ok: true,
      outcome: "already_fulfilled",
      welcome_email: "sent",
      recovery_email: "not_needed",
    });
    expect(state.entitlements.size).toBe(1);
    expect(state.hashes).toHaveLength(1);
    expect(tools.sent).toHaveLength(1);
    expect(tools.recoveryCalls).toHaveLength(0);
    expect(state.events.size).toBe(1);
  });

  it("keeps one entitlement when a second event arrives for the same session", async () => {
    const state = memoryStore();
    const tools = harness(state);
    const first = await fulfillStripePurchase(tools.deps, {
      payment: payment(),
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });
    const second = await fulfillStripePurchase(tools.deps, {
      payment: payment({ event_type: "checkout.session.async_payment_succeeded" }),
      event_id: EVENT_B,
      purchaser_email: "buyer@example.com",
    });

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.entitlement_id).toBe(first.entitlement_id);
    expect(second.outcome).toBe("already_fulfilled");
    expect(state.entitlements.size).toBe(1);
    expect(state.purchases.size).toBe(1);
    expect(state.events.size).toBe(2);
    expect(tools.sent).toHaveLength(1);
    expect(tools.recoveryCalls).toHaveLength(0);
  });

  it("lets only one of two parallel calls store an access code", async () => {
    const state = memoryStore();
    const tools = harness(state);
    const input = { payment: payment(), event_id: EVENT_A, purchaser_email: "buyer@example.com" };
    const [first, second] = await Promise.all([
      fulfillStripePurchase(tools.deps, input),
      fulfillStripePurchase(tools.deps, input),
    ]);

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.entitlement_id).toBe(second.entitlement_id);
    expect(state.entitlements.size).toBe(1);
    expect(state.hashes).toHaveLength(1);
    expect(tools.sent).toHaveLength(1);
    expect(state.hashes[0]).toBe(`hash:${tools.sent[0]}`);
    expect(tools.recoveryCalls.every((key) => key === RECOVERY_KEY)).toBe(true);
  });

  it("continues after a failed link without minting another code", async () => {
    const state = memoryStore();
    const tools = harness(state);
    state.failNextLink();
    const input = { payment: payment(), event_id: EVENT_A, purchaser_email: "buyer@example.com" };

    await expect(fulfillStripePurchase(tools.deps, input)).rejects.toThrow("db_unavailable");
    expect(state.entitlements.size).toBe(1);
    expect([...state.purchases.values()][0]?.processing_status).toBe("received");
    expect(tools.sent).toHaveLength(0);

    const resumed = await fulfillStripePurchase(tools.deps, input);
    expect(resumed).toMatchObject({
      ok: true,
      outcome: "fulfilled",
      welcome_email: "skipped",
      recovery_email: "sent",
    });
    expect(tools.recoveryCalls).toEqual([RECOVERY_KEY]);
    expect(state.hashes).toHaveLength(1);
    expect(tools.created).toHaveLength(1);
    expect(tools.sent).toHaveLength(0);
    expect([...state.purchases.values()][0]?.processing_status).toBe("fulfilled");
  });

  it("keeps the entitlement when the welcome email fails", async () => {
    const state = memoryStore();
    const tools = harness(state);
    tools.failWelcome();
    const result = await fulfillStripePurchase(tools.deps, {
      payment: payment(),
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });

    expect(result).toMatchObject({
      ok: true,
      outcome: "fulfilled",
      welcome_email: "failed",
      recovery_email: "sent",
    });
    expect(tools.recoveryCalls).toEqual([RECOVERY_KEY]);
    expect(state.entitlements.size).toBe(1);
    expect(state.events.get(EVENT_A)?.status).toBe("fulfilled");
    expect([...state.purchases.values()][0]?.entitlement_id).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain("LV-CODE");
  });

  it("does not confirm fulfillment when the recovery fallback fails", async () => {
    const state = memoryStore();
    const tools = harness(state);
    tools.failWelcome();
    tools.setRecovery("failed");
    const input = { payment: payment(), event_id: EVENT_A, purchaser_email: "buyer@example.com" };

    const failed = await fulfillStripePurchase(tools.deps, input);
    expect(failed).toMatchObject({
      ok: false,
      reason: "stripe_fulfillment_notice_unrecorded",
      welcome_email: "failed",
      recovery_email: "failed",
      checkout_session_id: SESSION_ID,
    });
    expect(state.entitlements.size).toBe(1);
    expect(state.hashes).toHaveLength(1);
    expect([...state.purchases.values()][0]?.processing_status).toBe("fulfilled");
    expect(state.events.get(EVENT_A)?.status).toBe("received");
    expect(JSON.stringify(failed)).not.toContain("LV-CODE");

    tools.setRecovery("sent");
    const recovered = await fulfillStripePurchase(tools.deps, input);
    expect(recovered).toMatchObject({
      ok: true,
      outcome: "already_fulfilled",
      welcome_email: "failed",
      recovery_email: "sent",
    });
    expect(tools.created).toHaveLength(1);
    expect(tools.recoveryCalls).toEqual([RECOVERY_KEY, RECOVERY_KEY]);
    expect(state.events.get(EVENT_A)?.status).toBe("fulfilled");

    const repeat = await fulfillStripePurchase(tools.deps, input);
    expect(repeat).toMatchObject({
      ok: true,
      outcome: "already_fulfilled",
      recovery_email: "sent",
    });
    expect(tools.recoveryCalls).toHaveLength(2);
    expect(state.entitlements.size).toBe(1);
  });

  it("records a queued recovery notice without treating it as delivered", async () => {
    const state = memoryStore();
    const tools = harness(state);
    tools.failWelcome();
    tools.setRecovery("queued");

    const queued = await fulfillStripePurchase(tools.deps, {
      payment: payment(),
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });

    expect(queued).toMatchObject({
      ok: false,
      reason: "stripe_fulfillment_notice_unrecorded",
      welcome_email: "failed",
      recovery_email: "queued",
    });
    expect(state.events.get(EVENT_A)?.status).toBe("received");
    expect(tools.recoveryCalls).toEqual([RECOVERY_KEY]);
  });

  it("does not treat a welcome send call as proof the customer was notified", async () => {
    const state = memoryStore();
    const tools = harness(state);
    tools.welcomeReturns("skipped");
    tools.setRecovery("failed");

    const calledOnly = await fulfillStripePurchase(tools.deps, {
      payment: payment(),
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });

    expect(tools.sent).toHaveLength(1);
    expect(calledOnly).toMatchObject({
      ok: false,
      reason: "stripe_fulfillment_notice_unrecorded",
      welcome_email: "skipped",
      recovery_email: "failed",
    });
  });

  it("skips recovery when a previous welcome was already sent", async () => {
    const state = memoryStore();
    const tools = harness(state);
    tools.welcomeReturns("skipped");
    tools.seedNotice(WELCOME_KEY, "sent");

    const result = await fulfillStripePurchase(tools.deps, {
      payment: payment(),
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });

    expect(result).toMatchObject({
      ok: true,
      welcome_email: "sent",
      recovery_email: "not_needed",
    });
    expect(tools.recoveryCalls).toHaveLength(0);
  });

  it("uses one stable recovery key for the checkout session", () => {
    expect(stripeAccessRecoveryIdempotencyKey(SESSION_ID)).toBe(RECOVERY_KEY);
    expect(() => stripeAccessRecoveryIdempotencyKey(` ${SESSION_ID}`)).toThrow(
      "stripe_checkout_session_id_invalid",
    );
    expect(() => stripeAccessRecoveryIdempotencyKey("cs_test_short")).toThrow(
      "stripe_checkout_session_id_invalid",
    );
  });

  it("rejects an unverified or tampered package before writing", async () => {
    const state = memoryStore();
    const tools = harness(state);
    const unpaid = await fulfillStripePurchase(tools.deps, {
      payment: { ...payment(), eligible: false } as unknown as VerifiedStripePayment,
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });
    const tampered = await fulfillStripePurchase(tools.deps, {
      payment: payment({ letters_allowed: 10 as 1 }),
      event_id: EVENT_A,
      purchaser_email: "buyer@example.com",
    });

    expect(unpaid).toEqual({ ok: false, reason: "stripe_fulfillment_not_paid" });
    expect(tampered).toEqual({ ok: false, reason: "stripe_fulfillment_package_mismatch" });
    expect(state.purchases.size).toBe(0);
    expect(state.entitlements.size).toBe(0);
  });
});
