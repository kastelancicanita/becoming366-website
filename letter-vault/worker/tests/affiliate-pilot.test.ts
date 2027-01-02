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
import { sha256Hex } from "../src/lib/affiliate-auth";
import {
  buildAffiliateLoginMessage,
  buildAffiliateLoginUrl,
  deliverAffiliateLoginLink,
} from "../src/lib/affiliate-login-email";
import {
  AFFILIATE_PAYOUT_MINIMUM_CENTS,
  AFFILIATE_PRODUCTION_TERMS_VERSION,
  AFFILIATE_TERMS_VERSION,
  affiliateTermsVersion,
  calculateCommission,
  commissionAmountTaxCents,
  commissionPayable,
  resolveCumulativeRefund,
} from "../src/lib/affiliate-commission";
import { handleAffiliateTermsAccept } from "../src/routes/affiliates";
import { handleAffiliateAdminPayoutExecute, handleAffiliateAdminPayoutRelease } from "../src/routes/affiliate-admin";
import { affiliatePilotEnabled } from "../src/lib/affiliate-pilot";
import {
  AFFILIATE_ADMIN_PREVIEW_ORIGIN,
  AFFILIATE_PARTNER_PREVIEW_ORIGIN,
  affiliateAdminCorsHeaders,
  affiliatePartnerCorsHeaders,
  corsHeaders,
} from "../src/lib/cors";
import { welcomeEmailIdempotencyKey } from "../src/lib/idempotency-keys";
import { getAccessPepper } from "../src/lib/env-secrets";
import {
  handleAffiliateAdminCreate,
  handleAffiliateAdminList,
  handleAffiliateAdminPayout,
  handleAffiliateAdminStatus,
} from "../src/routes/affiliate-admin";
import { handleManagementTestMintToken } from "../src/routes/management";
import {
  handleAffiliateChoice,
  handleAffiliateLoginConsume,
  handleAffiliateLoginRequest,
  handleAffiliateLogout,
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

async function allowReferrals(
  store: ReturnType<typeof createMemoryAffiliateStore>,
  affiliateId = "aff-1",
) {
  const accepted = await store.acceptTerms({ affiliateId, locale: "hr", acceptedAtMs: NOW });
  expect(accepted.ok).toBe(true);
  const opened = await store.setPartnerStatus({ id: affiliateId, status: "active" });
  expect(opened.ok).toBe(true);
}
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
    tax_calculation_complete: false,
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
  it("stays off unless the flag is exactly true", () => {
    expect(affiliatePilotEnabled({ VAULT_ENV: "staging" })).toBe(false);
    expect(affiliatePilotEnabled({ VAULT_ENV: "staging", AFFILIATE_PILOT_ENABLED: "yes" })).toBe(false);
    expect(affiliatePilotEnabled({ VAULT_ENV: "production" })).toBe(false);
    expect(affiliatePilotEnabled({ VAULT_ENV: "production", AFFILIATE_PILOT_ENABLED: "yes" })).toBe(false);
    expect(affiliatePilotEnabled({ VAULT_ENV: "production", AFFILIATE_PILOT_ENABLED: "true" })).toBe(true);
    expect(affiliatePilotEnabled(pilotEnv())).toBe(true);
    expect(affiliateTermsVersion("production")).toBe(AFFILIATE_PRODUCTION_TERMS_VERSION);
    expect(affiliateTermsVersion("staging")).toBe(AFFILIATE_TERMS_VERSION);
    expect(affiliateTermsVersion("development")).toBe(AFFILIATE_TERMS_VERSION);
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
    await allowReferrals(store);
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
    await allowReferrals(store);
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
    expect(
      resolveCumulativeRefund({
        status: "accrued",
        amountTotalCents: 490,
        amountTaxCents: 0,
        commissionCents: 98,
        originalCommissionCents: 98,
        storedRefundCents: null,
        cumulativeRefundCents: 245,
      }),
    ).toMatchObject({ action: "apply", nextStatus: "accrued", nextCommissionCents: 49 });
    expect(
      resolveCumulativeRefund({
        status: "accrued",
        amountTotalCents: 490,
        amountTaxCents: 98,
        commissionCents: 78,
        originalCommissionCents: 78,
        storedRefundCents: null,
        cumulativeRefundCents: 100,
      }).action === "apply" &&
        resolveCumulativeRefund({
          status: "accrued",
          amountTotalCents: 490,
          amountTaxCents: 98,
          commissionCents: 78,
          originalCommissionCents: 78,
          storedRefundCents: null,
          cumulativeRefundCents: 100,
        }),
    ).toMatchObject({ nextStatus: "refund_unresolved", nextCommissionCents: 78 });
    expect(AFFILIATE_PAYOUT_MINIMUM_CENTS).toBe(2000);
    expect(AFFILIATE_TERMS_VERSION).toBe("affiliate-terms-2026-12-b");
    expect(commissionPayable("accrued", NOW, NOW)).toBe(false);
    expect(commissionPayable("accrued", NOW - 15 * DAY, NOW)).toBe(true);
  });

  it("does not pay a 4.90 purchase while Stripe tax calculation is off", async () => {
    const opened = await checkout(pilotEnv(), checkoutBody());
    expect(opened.response.status).toBe(200);
    expect(opened.params).not.toHaveProperty("automatic_tax");

    const unknown = calculateCommission({
      amountTotalCents: 490,
      amountTaxCents: commissionAmountTaxCents({ amountTaxCents: 0, taxCalculationComplete: false }),
    });
    expect(unknown).toMatchObject({ status: "tax_unresolved", baseCents: null, commissionCents: null });
    expect(commissionPayable("tax_unresolved", NOW - 15 * DAY, NOW)).toBe(false);

    const reportedZero = calculateCommission({
      amountTotalCents: 490,
      amountTaxCents: commissionAmountTaxCents({ amountTaxCents: 0, taxCalculationComplete: true }),
    });
    expect(reportedZero).toMatchObject({
      status: "accrued",
      amountTaxCents: 0,
      baseCents: 490,
      commissionCents: 98,
    });
    expect(commissionPayable(reportedZero.status, NOW, NOW)).toBe(false);
    expect(commissionPayable(reportedZero.status, NOW - 14 * DAY, NOW)).toBe(true);

    const reportedVat = calculateCommission({
      amountTotalCents: 490,
      amountTaxCents: commissionAmountTaxCents({ amountTaxCents: 98, taxCalculationComplete: true }),
    });
    expect(reportedVat).toMatchObject({
      status: "accrued",
      amountTaxCents: 98,
      baseCents: 392,
      commissionCents: 78,
    });
    expect(commissionPayable(reportedVat.status, NOW - 14 * DAY, NOW)).toBe(true);

    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    await allowReferrals(store);
    const payload = JSON.stringify({
      id: "evt_taxOff490",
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
        affiliateStore: store,
        verify: async (raw, header, secret) =>
          Stripe.webhooks.constructEventAsync(raw, header, secret, undefined, cryptoProvider),
        retrieveSession: async () =>
          paidSession({
            metadata_affiliate_code: "salonana",
            amount_tax: 0,
            tax_calculation_complete: false,
            payment_intent_id: "pi_3MtwBwLkdIwHu7ix28a3tqPa",
          }),
        fulfill: async () => fulfilled(),
        markEventFulfilled: async () => undefined,
      },
    );
    expect(response.status).toBe(200);
    expect(store.commissions[0]).toMatchObject({ status: "tax_unresolved", commissionCents: null });
    expect(commissionPayable(store.commissions[0].status, NOW - 15 * DAY, NOW)).toBe(false);
  });

  it("records one commission after fulfillment and retries a failed insert without a second entitlement", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    await allowReferrals(store);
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
          tax_calculation_complete: true,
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
    await allowReferrals(affiliate);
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
          tax_calculation_complete: true,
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
    await allowReferrals(affiliate);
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
              tax_calculation_complete: true,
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
    await allowReferrals(store);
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
    expect(store.commissions[0].status).toBe("refund_unresolved");
    expect(store.commissions[0].commissionCents).toBeNull();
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
        body: JSON.stringify({
          affiliate_id: "aff-2",
          commission_ids: ["com-1"],
          amount_cents: 258,
          reason: "quarterly",
          details_confirmed: true,
        }),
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
    expect(await opened.json()).toEqual({ partners: [], payout_minimum_cents: 2000 });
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
    await allowReferrals(store);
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
          reason: "quarterly",
          details_confirmed: true,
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
          reason: "quarterly",
          details_confirmed: true,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(failed.status).toBe(500);
    expect(store.commissions[0].status).toBe("accrued");
    expect(store.payouts).toHaveLength(0);

    const prepared = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: "aff-1",
          commission_ids: ["com-1"],
          amount_cents: 78,
          reason: "quarterly",
          details_confirmed: true,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(prepared.status).toBe(200);
    expect(store.commissions.map((row) => row.status)).toEqual(["reserved", "accrued"]);
    expect(store.payouts).toEqual([
      {
        id: "pay-1",
        affiliateId: "aff-1",
        amountCents: 78,
        commissionIds: ["com-1"],
        reason: "quarterly",
        status: "prepared",
        executedAtMs: null,
      },
    ]);
    const executed = await handleAffiliateAdminPayoutExecute(
      new Request("https://example.com/v1/admin/affiliates/payouts/execute", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ payout_id: "pay-1", bank_transfer_confirmed: true }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(executed.status).toBe(200);
    expect(await executed.json()).toMatchObject({ status: "executed", amount_cents: 78 });
    expect(store.commissions.map((row) => row.status)).toEqual(["paid", "accrued"]);

    const again = await handleAffiliateAdminPayoutExecute(
      new Request("https://example.com/v1/admin/affiliates/payouts/execute", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ payout_id: "pay-1", bank_transfer_confirmed: true }),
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
    await allowReferrals(store);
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
    expect(store.commissions[0].status).toBe("refund_unresolved");
    expect(store.commissions[0].commissionCents).toBe(78);
    expect(store.commissions[0].originalCommissionCents).toBe(78);
    expect(commissionPayable("refund_unresolved", store.commissions[0].createdAtMs, NOW)).toBe(false);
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
    expect(store.commissions[0].status).toBe("refund_unresolved");
    expect(store.adjustments).toHaveLength(1);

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
    expect(store.commissions[0].status).toBe("refund_unresolved");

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
    expect(sent[0].subject).toBe("Prijava partnera — The Letter Vault");
    expect(sent[0].text).toContain("/letter-vault/affiliate/?token=");
    expect(sent[0].text).toContain("lang=hr");
    expect(sent[0].text).not.toContain("lang=en");
    expect(sent[0].text).not.toContain("/v1/affiliates/login/consume");
    const englishLogin = buildAffiliateLoginMessage({
      locale: "en",
      loginUrl: buildAffiliateLoginUrl("https://preview.example", "one-time", "en") ?? "",
    });
    expect(englishLogin.subject).toBe("Partner login — The Letter Vault");
    expect(englishLogin.text).toContain("lang=en");
    expect(englishLogin.text).not.toContain("lang=hr");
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

  it("pauses and restores a partner without changing recorded commissions", async () => {
    const store = createMemoryAffiliateStore();
    const env = pilotEnv();
    const created = await handleAffiliateAdminCreate(
      new Request("https://example.com/v1/admin/affiliates", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          code: "salonana",
          display_name: "Salon Ana",
          contact_email: "ana@example.com",
          locale: "hr",
        }),
      }),
      env,
      { store },
    );
    expect(created.status).toBe(201);
    const partner = (await created.json()) as { id: string };
    await allowReferrals(store, partner.id);
    await handleAffiliateAdminCreate(
      new Request("https://example.com/v1/admin/affiliates", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          code: "otherana",
          display_name: "Other Ana",
          contact_email: "other@example.com",
          locale: "en",
        }),
      }),
      env,
      { store },
    );
    const open = async (email: string) => {
      const issued: string[] = [];
      await handleAffiliateLoginRequest(
        new Request("https://example.com/v1/affiliates/login/request", {
          method: "POST",
          body: JSON.stringify({ email }),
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
      expect(opened.status).toBe(200);
      return ((await opened.json()) as { session_token: string }).session_token;
    };
    const first = await open("ana@example.com");
    const second = await open("ana@example.com");
    const other = await open("other@example.com");
    expect(
      await store.recordCheckout({
        affiliateCode: "salonana",
        checkoutSessionId: SESSION_ID,
        purchaseId: "purchase-1",
        paymentIntentId: "pi_pause_commission",
        amountTotalCents: 490,
        amountTaxCents: 0,
      }),
    ).toBe("inserted");
    const commissions = store.commissions.map((row) => ({ ...row }));
    const me = (token: string) =>
      handleAffiliateMe(
        new Request("https://example.com/v1/affiliates/me", { headers: { Authorization: `Bearer ${token}` } }),
        env,
        { store, nowMs: NOW },
      );
    const pause = (authorization?: string, current: Env = env) =>
      handleAffiliateAdminStatus(
        new Request("https://example.com/v1/admin/affiliates/status", {
          method: "POST",
          headers: authorization ? { Authorization: authorization } : {},
          body: JSON.stringify({ affiliate_id: partner.id, status: "paused" }),
        }),
        current,
        { store },
      );
    expect((await pause()).status).toBe(401);
    expect((await pause(`Bearer ${STAGING_ADMIN}`)).status).toBe(401);
    expect((await pause(`Bearer ${AFFILIATE_ADMIN}`, pilotEnv({ AFFILIATE_PILOT_ENABLED: undefined }))).status).toBe(404);
    expect((await me(first)).status).toBe(200);
    const paused = await pause(`Bearer ${AFFILIATE_ADMIN}`);
    expect(paused.status).toBe(200);
    expect(await paused.json()).toEqual({ id: partner.id, code: "salonana", status: "paused" });
    expect((await me(first)).status).toBe(401);
    expect((await me(second)).status).toBe(401);
    expect((await me(other)).status).toBe(200);
    const issuedAfterPause: string[] = [];
    const login = await handleAffiliateLoginRequest(
      new Request("https://example.com/v1/affiliates/login/request", {
        method: "POST",
        body: JSON.stringify({ email: "ana@example.com" }),
      }),
      env,
      {
        store,
        nowMs: NOW,
        notifyLogin: async ({ token }) => {
          issuedAfterPause.push(token);
        },
      },
    );
    expect(login.status).toBe(200);
    expect(issuedAfterPause).toEqual([]);
    const choice = await handleAffiliateChoice(
      new Request("https://example.com/v1/affiliates/choice", {
        method: "POST",
        body: JSON.stringify({ choice: "accept", code: "salonana" }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(await choice.json()).toEqual({ stored: false });
    expect(
      await store.recordCheckout({
        affiliateCode: "salonana",
        checkoutSessionId: "cs_test_pauseblocked00000000000000000000000000000000000000000000000001",
        purchaseId: "purchase-2",
        paymentIntentId: "pi_pause_blocked",
        amountTotalCents: 490,
        amountTaxCents: 0,
      }),
    ).toBe("skipped");
    expect(store.commissions.map((row) => ({ ...row }))).toEqual(commissions);
    const restored = await handleAffiliateAdminStatus(
      new Request("https://example.com/v1/admin/affiliates/status", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ affiliate_id: partner.id, status: "active" }),
      }),
      env,
      { store },
    );
    expect(await restored.json()).toMatchObject({ status: "active" });
    expect((await me(first)).status).toBe(401);
    const fresh = await open("ana@example.com");
    expect((await me(fresh)).status).toBe(200);
    const loggedOut = await handleAffiliateLogout(
      new Request("https://example.com/v1/affiliates/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${fresh}` },
      }),
      env,
      { store },
    );
    expect(loggedOut.status).toBe(200);
    expect(JSON.stringify(await loggedOut.json())).not.toContain(fresh);
    expect((await me(fresh)).status).toBe(401);
    expect((await me(other)).status).toBe(200);
    expect(store.commissions.map((row) => ({ ...row }))).toEqual(commissions);
    const worker = (await import("../src/index")).default;
    const routed = await worker.fetch(
      new Request("https://example.com/v1/admin/affiliates/status", {
        method: "POST",
        body: JSON.stringify({ affiliate_id: partner.id, status: "paused" }),
      }),
      env,
    );
    expect(routed.status).toBe(401);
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
      const el = {
        nodeType: 1,
        className: "",
        type: "",
        children: [],
        listeners: {},
        textContent: "",
        attributes: {} as Record<string, string>,
        style: {} as Record<string, string>,
        parentNode: null as ReturnType<typeof element> | null,
        setAttribute(name: string, value: string) {
          this.attributes[name] = value;
        },
        getAttribute(name: string) {
          return this.attributes[name];
        },
        appendChild(child) {
          child.parentNode = this;
          this.children.push(child);
          return child;
        },
        removeChild(child: ReturnType<typeof element>) {
          this.children = this.children.filter((item) => item !== child);
          child.parentNode = null;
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
      const doc = {
        activeElement: null as ReturnType<typeof element> | null,
        listeners: {} as Record<string, (event: { key?: string; shiftKey?: boolean; preventDefault?: () => void }) => void>,
        createElement: element,
        addEventListener(type: string, fn: (event: { key?: string; shiftKey?: boolean; preventDefault?: () => void }) => void) {
          this.listeners[type] = fn;
        },
        removeEventListener(type: string) {
          delete this.listeners[type];
        },
        body: null as ReturnType<typeof element> | null,
      };
      doc.body = element();
      const created = doc.createElement;
      doc.createElement = () => {
        const node = created();
        node.focus = () => {
          doc.activeElement = node;
        };
        return node;
      };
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
          setLang: (lang: string) => void;
        };
      };
    }

    function dialogButtons(page: { document: { body: ReturnType<typeof element> | null } }) {
      const overlay = page.document.body?.children[0];
      const dialog = overlay?.children[0];
      return { dialog, buttons: dialog?.children[2]?.children ?? [] };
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
    const offered = dialogButtons(first);
    expect(host.children).toHaveLength(0);
    expect(offered.dialog?.getAttribute("role")).toBe("dialog");
    expect(offered.dialog?.getAttribute("aria-modal")).toBe("true");
    expect(offered.dialog?.children[0].textContent).toBe("Partnerska preporuka");
    expect(offered.dialog?.children[1].textContent).toContain("30 dana");
    expect(offered.dialog?.children[1].textContent).toContain("proviziju");
    expect(offered.buttons.map((button) => button.textContent)).toEqual(["Prihvaćam", "Ne prihvaćam"]);
    first.LvAffiliateRef.setLang("en");
    expect(offered.dialog?.children[0].textContent).toBe("Partner recommendation");
    expect(offered.buttons.map((button) => button.textContent)).toEqual(["I accept", "I do not accept"]);
    first.LvAffiliateRef.setLang("hr");
    expect(offered.buttons.map((button) => button.textContent)).toEqual(["Prihvaćam", "Ne prihvaćam"]);
    offered.buttons[1].listeners.click();
    expect(first.document.body?.children).toHaveLength(0);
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
    dialogButtons(first).buttons[0].listeners.click();
    await settle();
    expect(requests).toBe(1);
    expect(writes).toHaveLength(0);
    first.LvAffiliateRef.mount({ lang: "en", host, nowMs: NOW });
    first.document.listeners.keydown({ key: "Escape", preventDefault() {} });
    expect(first.document.body?.children).toHaveLength(0);
    expect(writes).toHaveLength(0);

    first.LvAffiliateRef.mount({
      lang: "en",
      host,
      nowMs: NOW,
      request: async () => ({ stored: true, token: firstToken }),
    });
    const accepting = dialogButtons(first);
    expect(accepting.dialog?.children[1].textContent).toMatch(/commission/i);
    expect(accepting.buttons).toHaveLength(2);
    accepting.buttons[0].listeners.click();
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
    expect(reopened.document.body?.children).toHaveLength(0);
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
    dialogButtons(other).buttons[1].listeners.click();
    expect(other.document.body?.children).toHaveLength(0);
    expect(writes).toHaveLength(writesBeforeDecline);
    expect(other.LvAffiliateRef.readToken(clock.ms)).toBe(firstToken);
    other.LvAffiliateRef.mount({
      lang: "en",
      host: otherHost,
      nowMs: clock.ms,
      request: async () => ({ stored: true, token: secondToken }),
    });
    dialogButtons(other).buttons[0].listeners.click();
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
    dialogButtons(again).buttons[0].listeners.click();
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

const AFFILIATE_PREVIEW_HOST = "letter-vault-phase7-preview.becoming366-website.pages.dev";

function readQrDataBytes(modules: boolean[][]): number[] {
  const size = modules.length;
  const version = (size - 17) / 4;
  const reserved = modules.map((row) => row.map(() => false));
  const mark = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < size && y < size) reserved[y][x] = true;
  };
  for (const [fx, fy] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) mark(fx + dx, fy + dy);
    }
  }
  for (let i = 0; i < size; i += 1) {
    mark(i, 6);
    mark(6, i);
  }
  const align: Record<number, number[]> = {
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
  };
  for (const cy of align[version] ?? []) {
    for (const cx of align[version] ?? []) {
      if (reserved[cy][cx]) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) mark(cx + dx, cy + dy);
      }
    }
  }
  mark(8, 4 * version + 9);
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      mark(i, 8);
      mark(8, i);
    }
  }
  for (let i = 0; i < 8; i += 1) mark(size - 1 - i, 8);
  for (let i = 8; i < 15; i += 1) mark(8, size - 15 + i);
  const bytes: number[] = [];
  let cursor = 0;
  let current = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let col = 0; col < 2; col += 1) {
        const x = right - col;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (reserved[y][x]) continue;
        let dark = modules[y][x];
        if (((x + y) & 1) === 0) dark = !dark;
        current = (current << 1) | (dark ? 1 : 0);
        cursor += 1;
        if (cursor % 8 === 0) {
          bytes.push(current & 255);
          current = 0;
        }
      }
    }
  }
  return bytes;
}

describe("staging affiliate admin preview", () => {
  it("allows admin CORS on the production site and the preview, and still requires the admin token", async () => {
    const preview = new Request("https://letter-vault-api-staging.example/v1/admin/affiliates", {
      headers: { Origin: AFFILIATE_ADMIN_PREVIEW_ORIGIN },
    });
    expect(affiliateAdminCorsHeaders(preview)?.["Access-Control-Allow-Origin"]).toBe(
      AFFILIATE_ADMIN_PREVIEW_ORIGIN,
    );
    expect(affiliateAdminCorsHeaders(preview)?.["Access-Control-Allow-Headers"]).toContain("Authorization");
    for (const origin of ["https://becoming366.com", "https://www.becoming366.com"]) {
      const request = new Request("https://letter-vault-api-staging.example/v1/admin/affiliates", {
        headers: { Origin: origin },
      });
      expect(affiliateAdminCorsHeaders(request)?.["Access-Control-Allow-Origin"]).toBe(origin);
    }
    for (const origin of [
      "https://other.becoming366-website.pages.dev",
      "https://evil.pages.dev",
      "null",
    ]) {
      const request = new Request("https://letter-vault-api-staging.example/v1/admin/affiliates", {
        headers: { Origin: origin },
      });
      expect(affiliateAdminCorsHeaders(request)).toBeNull();
    }
    expect(corsHeaders(preview)["Access-Control-Allow-Headers"]).not.toContain("Authorization");

    const worker = (await import("../src/index")).default;
    const env = { AFFILIATE_PILOT_ENABLED: "true", VAULT_ENV: "staging" } as Env;
    const opened = await worker.fetch(
      new Request("https://letter-vault-api-staging.example/v1/admin/affiliates", {
        headers: { Origin: AFFILIATE_ADMIN_PREVIEW_ORIGIN },
      }),
      env,
    );
    expect(opened.status).toBe(401);
    expect(await opened.json()).toEqual({ error: "affiliate_admin_unauthorized" });
    expect(opened.headers.get("Access-Control-Allow-Origin")).toBe(AFFILIATE_ADMIN_PREVIEW_ORIGIN);

    const preflight = await worker.fetch(
      new Request("https://letter-vault-api-staging.example/v1/admin/affiliates", {
        method: "OPTIONS",
        headers: { Origin: "https://becoming366.com" },
      }),
      env,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("https://becoming366.com");
    const foreign = await worker.fetch(
      new Request("https://letter-vault-api-staging.example/v1/admin/affiliates", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.pages.dev" },
      }),
      env,
    );
    expect(foreign.status).toBe(204);
    expect(foreign.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("records version e for a production store and stays closed until the flag is true", async () => {
    const store = createMemoryAffiliateStore(AFFILIATE_PRODUCTION_TERMS_VERSION);
    const created = await store.createPartner({
      code: "prodana1",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const accepted = await store.acceptTerms({
      affiliateId: created.partner.id,
      locale: "hr",
      acceptedAtMs: NOW,
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.acceptance.termsVersion).toBe("affiliate-terms-2026-12-e");
    const opened = await store.setPartnerStatus({ id: created.partner.id, status: "active" });
    expect(opened.ok).toBe(true);
    const closed = await handleAffiliateTermsAccept(
      new Request("https://letter-vault-api-production.example/v1/affiliates/terms", {
        method: "POST",
        body: "{}",
      }),
      { VAULT_ENV: "production" } as Env,
      { store, nowMs: NOW },
    );
    expect(closed.status).toBe(404);
    const enabled = await handleAffiliateTermsAccept(
      new Request("https://letter-vault-api-production.example/v1/affiliates/terms", {
        method: "POST",
        body: "{}",
      }),
      { VAULT_ENV: "production", AFFILIATE_PILOT_ENABLED: "true" } as Env,
      { store, nowMs: NOW },
    );
    expect(enabled.status).toBe(401);
  });

  it("keeps terms history, blocks unpaid unknown VAT, and separates payout confirmation", async () => {
    const store = createMemoryAffiliateStore();
    const created = await store.createPartner({
      code: "salonana",
      displayName: "Salon Ana",
      contactEmail: "ana@example.com",
      locale: "hr",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const blocked = await store.setPartnerStatus({ id: created.partner.id, status: "active" });
    expect(blocked).toMatchObject({ ok: false, reason: "terms_required" });
    await store.acceptTerms({
      affiliateId: created.partner.id,
      locale: "en",
      acceptedAtMs: NOW,
      termsVersion: "affiliate-terms-old",
    });
    const session = "session-terms-token";
    await store.saveSession({
      affiliateId: created.partner.id,
      tokenHash: await sha256Hex(session),
      expiresAtMs: NOW + DAY,
    });
    const accepted = await handleAffiliateTermsAccept(
      new Request("https://example.com/v1/affiliates/terms", {
        method: "POST",
        headers: { Authorization: `Bearer ${session}` },
        body: JSON.stringify({ locale: "hr" }),
      }),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    expect(accepted.status).toBe(200);
    expect(store.acceptances.map((row) => row.termsVersion)).toEqual([
      "affiliate-terms-old",
      AFFILIATE_TERMS_VERSION,
    ]);
    const again = await handleAffiliateTermsAccept(
      new Request("https://example.com/v1/affiliates/terms", {
        method: "POST",
        headers: { Authorization: `Bearer ${session}` },
        body: JSON.stringify({ locale: "en" }),
      }),
      pilotEnv(),
      { store, nowMs: NOW + 1000 },
    );
    expect(again.status).toBe(200);
    expect(store.acceptances).toHaveLength(2);
    expect((await store.setPartnerStatus({ id: created.partner.id, status: "active" })).ok).toBe(true);

    expect(
      await store.recordCheckout({
        affiliateCode: "salonana",
        checkoutSessionId: "cs_self_purchase",
        purchaseId: "purchase-self",
        paymentIntentId: "pi_self",
        amountTotalCents: 490,
        amountTaxCents: 0,
        customerEmail: "ANA@example.com",
      }),
    ).toBe("self");
    expect(store.commissions).toHaveLength(0);

    await store.recordCheckout({
      affiliateCode: "salonana",
      checkoutSessionId: SESSION_ID,
      purchaseId: "purchase-1",
      paymentIntentId: "pi_partial_zero",
      amountTotalCents: 490,
      amountTaxCents: 0,
      customerEmail: "buyer@example.com",
    });
    await store.applyRefund({ paymentIntentId: "pi_partial_zero", refundCents: 245 });
    await store.applyRefund({ paymentIntentId: "pi_partial_zero", refundCents: 245 });
    expect(store.commissions[0].commissionCents).toBe(49);
    expect(store.commissions[0].originalCommissionCents).toBe(98);
    expect(store.adjustments).toHaveLength(1);

    store.commissions[0].status = "paid";
    await store.applyRefund({ paymentIntentId: "pi_partial_zero", refundCents: 490 });
    expect(store.commissions[0].status).toBe("paid");
    expect(store.commissions[0].commissionCents).toBe(49);
    expect(store.adjustments.some((row) => row.kind === "refund_void")).toBe(true);

    const env = pilotEnv();
    store.commissions[0].status = "accrued";
    store.commissions[0].createdAtMs = NOW - 15 * DAY;
    const early = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: created.partner.id,
          commission_ids: [store.commissions[0].id],
          amount_cents: 49,
          reason: "regular",
          details_confirmed: true,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(early.status).toBe(409);
    const finalPayout = await handleAffiliateAdminPayout(
      new Request("https://example.com/v1/admin/affiliates/payouts", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({
          affiliate_id: created.partner.id,
          commission_ids: [store.commissions[0].id],
          amount_cents: 49,
          reason: "final",
          details_confirmed: true,
        }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(finalPayout.status).toBe(200);
    expect(store.commissions[0].status).toBe("reserved");
    const withoutBank = await handleAffiliateAdminPayoutExecute(
      new Request("https://example.com/v1/admin/affiliates/payouts/execute", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ payout_id: "pay-1", bank_transfer_confirmed: false }),
      }),
      env,
      { store, nowMs: NOW },
    );
    expect(withoutBank.status).toBe(400);
    expect(store.commissions[0].status).toBe("reserved");

    const ended = await handleAffiliateAdminStatus(
      new Request("https://example.com/v1/admin/affiliates/status", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ affiliate_id: created.partner.id, status: "terminated" }),
      }),
      env,
      { store },
    );
    expect(ended.status).toBe(200);
    expect(store.commissions[0].status).toBe("reserved");
    expect(store.commissions[0].originalCommissionCents).toBe(98);
    const released = await handleAffiliateAdminPayoutRelease(
      new Request("https://example.com/v1/admin/affiliates/payouts/release", {
        method: "POST",
        headers: { Authorization: `Bearer ${AFFILIATE_ADMIN}` },
        body: JSON.stringify({ payout_id: "pay-1" }),
      }),
      env,
      { store },
    );
    expect(released.status).toBe(200);
    expect(store.commissions[0].status).toBe("accrued");
    expect(store.payouts[0].status).toBe("cancelled");
  });

  it("keeps the admin page on the preview host and out of storage, payouts, and production", () => {
    const page = readFileSync(new URL("../../admin/affiliates.html", import.meta.url), "utf8");
    const qr = readFileSync(new URL("../../js/affiliate-admin-qr.js", import.meta.url), "utf8");
    expect(page).toContain(AFFILIATE_PREVIEW_HOST);
    expect(page).toContain("https://letter-vault-api-staging.kastelancic-anita.workers.dev");
    expect(page).not.toContain("letter-vault-api-production");
    expect(page).not.toContain("localStorage");
    expect(page).not.toContain("sessionStorage");
    expect(page).not.toContain("document.cookie");
    expect(page).toContain("/v1/admin/affiliates/payouts/execute");
    expect(page).toContain("bank_transfer_confirmed");
    expect(page).not.toContain("referral_path");
    expect(page).toContain('fetch(STAGING_API + "/v1/admin/affiliates"');
    expect(page).toContain("Pripremi isplatu");
    expect(page).toContain("Potvrdi bankovnu uplatu");
    expect(page).toContain('"/v1/admin/affiliates/status"');
    expect(page).toContain("Pauziraj");
    expect(page).toContain("Aktiviraj");
    expect(page).toContain('id="locale"');
    expect(page).toContain('value === "en" ? "en" : "hr"');
    expect(page).toContain('return "https://" + PREVIEW_HOST + "/?ref=" + code;');
    expect(page).toContain('location.hostname !== PREVIEW_HOST');
    expect(qr).not.toContain("fetch(");
    expect(qr).not.toContain("http://");
    expect(qr).not.toContain("https://");
    expect(qr).not.toContain("localStorage");
  });

  it("draws a local QR code for the preview referral link", () => {
    const qr = createRequire(import.meta.url)(
      fileURLToPath(new URL("../../js/affiliate-admin-qr.js", import.meta.url)),
    ) as { matrix: (text: string) => boolean[][] };
    const link = `https://${AFFILIATE_PREVIEW_HOST}/?ref=pilot01`;
    const grid = qr.matrix(link);
    expect(grid.length).toBe(grid[0].length);
    expect(grid.length).toBeGreaterThanOrEqual(21);
    expect(grid[0][0]).toBe(true);
    expect(grid[0][8]).toBe(false);
    expect(grid[1][8]).toBe(true);
    const sample = qr.matrix("AB");
    expect(sample).toHaveLength(21);
    expect(readQrDataBytes(sample).slice(0, 4)).toEqual([0x40, 0x24, 0x14, 0x20]);
    const longer = qr.matrix("A".repeat(63));
    expect(longer).toHaveLength(37);
    const interleaved = readQrDataBytes(longer);
    const sequential: number[] = [];
    for (let block = 0; block < 2; block += 1) {
      for (let col = 0; col < 43; col += 1) sequential.push(interleaved[col * 2 + block]);
    }
    expect(sequential.slice(0, 4)).toEqual([0x43, 0xf4, 0x14, 0x14]);
    expect(JSON.stringify(grid)).not.toContain("admin-token");
  });
});

describe("staging affiliate partner preview", () => {
  const partnerPaths = [
    "/v1/affiliates/login/request",
    "/v1/affiliates/login/consume",
    "/v1/affiliates/me",
    "/v1/affiliates/terms",
  ];

  it("limits partner CORS to the preview without widening the shared rules", async () => {
    const preview = new Request("https://letter-vault-api-staging.example/v1/affiliates/me", {
      headers: { Origin: AFFILIATE_PARTNER_PREVIEW_ORIGIN },
    });
    expect(AFFILIATE_PARTNER_PREVIEW_ORIGIN).toBe(AFFILIATE_ADMIN_PREVIEW_ORIGIN);
    expect(affiliatePartnerCorsHeaders(preview)?.["Access-Control-Allow-Origin"]).toBe(
      AFFILIATE_PARTNER_PREVIEW_ORIGIN,
    );
    expect(affiliatePartnerCorsHeaders(preview)?.["Access-Control-Allow-Headers"]).toBe(
      "Content-Type, Authorization",
    );
    for (const origin of [
      "https://becoming366.com",
      "https://www.becoming366.com",
      "https://other.becoming366-website.pages.dev",
      "https://evil.pages.dev",
      "null",
    ]) {
      expect(
        affiliatePartnerCorsHeaders(
          new Request("https://letter-vault-api-staging.example/v1/affiliates/me", {
            headers: { Origin: origin },
          }),
        ),
      ).toBeNull();
    }
    expect(corsHeaders(preview)["Access-Control-Allow-Headers"]).not.toContain("Authorization");

    const worker = (await import("../src/index")).default;
    const env = { AFFILIATE_PILOT_ENABLED: "true", VAULT_ENV: "staging" } as Env;
    for (const path of partnerPaths) {
      const opened = await worker.fetch(
        new Request(`https://letter-vault-api-staging.example${path}`, {
          method: "OPTIONS",
          headers: {
            Origin: AFFILIATE_PARTNER_PREVIEW_ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
          },
        }),
        env,
      );
      expect(opened.status).toBe(204);
      expect(opened.headers.get("Access-Control-Allow-Origin")).toBe(AFFILIATE_PARTNER_PREVIEW_ORIGIN);
      expect(opened.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");

      const foreign = await worker.fetch(
        new Request(`https://letter-vault-api-staging.example${path}`, {
          method: "OPTIONS",
          headers: { Origin: "https://becoming366.com" },
        }),
        env,
      );
      expect(foreign.status).toBe(204);
      expect(foreign.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }

    const choice = await worker.fetch(
      new Request("https://letter-vault-api-staging.example/v1/affiliates/choice", {
        method: "OPTIONS",
        headers: { Origin: AFFILIATE_PARTNER_PREVIEW_ORIGIN },
      }),
      env,
    );
    expect(choice.headers.get("Access-Control-Allow-Headers")).not.toContain("Authorization");

    const dashboard = await worker.fetch(
      new Request("https://letter-vault-api-staging.example/v1/affiliates/me", {
        headers: { Origin: AFFILIATE_PARTNER_PREVIEW_ORIGIN },
      }),
      env,
    );
    expect(dashboard.status).toBe(401);
    expect(await dashboard.json()).toEqual({ error: "affiliate_unauthorized" });
    expect(dashboard.headers.get("Access-Control-Allow-Origin")).toBe(AFFILIATE_PARTNER_PREVIEW_ORIGIN);
  });

  it("keeps the partner page on the staging preview, in both languages, and out of storage", () => {
    const page = readFileSync(new URL("../../affiliate/index.html", import.meta.url), "utf8");
    const qr = readFileSync(new URL("../../js/affiliate-admin-qr.js", import.meta.url), "utf8");
    const stripAt = page.indexOf('id="strip-login"');
    const styleAt = page.indexOf("../css/fonts.css");
    const fetchAt = page.indexOf("fetch(");
    expect(stripAt).toBeGreaterThan(-1);
    expect(stripAt).toBeLessThan(styleAt);
    expect(stripAt).toBeLessThan(fetchAt);
    expect(page).toContain('content="no-referrer"');
    expect(page).toContain("history.replaceState");
    expect(page).toContain(AFFILIATE_PREVIEW_HOST);
    expect(page).toContain('affiliateFetch("/v1/affiliates/login/request"');
    expect(page).toContain('affiliateFetch("/v1/affiliates/login/consume?token="');
    expect(page).toContain('affiliateFetch("/v1/affiliates/me")');
    expect(page).toContain('affiliateFetch("/v1/affiliates/logout"');
    expect(page).toContain('credentials = "same-origin"');
    expect(page).toContain("else loadMe()");
    expect(page).toContain('location.hostname !== PREVIEW_HOST');
    expect(page).toContain("Partnerska ploča");
    expect(page).toContain("Partner dashboard");
    expect(page).toContain("Kopiraj poveznicu");
    expect(page).toContain("Copy link");
    expect(page).toContain("Preuzmi QR kod");
    expect(page).toContain("Download QR code");
    expect(page).toContain("Evidentirano");
    expect(page).toContain("Recorded");
    expect(page).toContain("Isplata nije dostupna");
    expect(page).toContain("Payouts are not available");
    expect(page).toContain("Nema zabilježenih kupnji");
    expect(page).toContain("No recorded purchases");
    expect(page).toContain('id="login-panel"');
    expect(page).toContain('getElementById("login-panel").hidden = true');
    expect(page).toContain('getElementById("login-panel").hidden = false');
    expect(page).toContain("Aktiviraj partnersku poveznicu");
    expect(page).toContain("Activate referral link");
    expect(page).toContain("Pročitao/la sam i prihvaćam Uvjete partnerskog programa.");
    expect(page).toContain("I have read and accept the Affiliate Programme Terms.");
    expect(page).toContain("Pročitaj cijeli nacrt");
    expect(page).toContain("Read the full draft");
    expect(page).toContain("affiliate-terms-2026-12-b");
    expect(page).toContain('id="accept-terms" disabled');
    expect(page).toContain('id="terms-confirm"');
    expect(page).toContain('"/affiliate/terms-draft?lang="');
    expect(page).toContain("terms_accepted !== true");
    expect(page).toContain("testni prihvat nacrta");
    expect(page).toContain("not acceptance of published legal terms");
    expect(page).toContain("Prijava je istekla");
    expect(page).toContain("The session has expired");
    expect(page).toContain("Odjavi se");
    expect(page).toContain("Log out");
    expect(page).toContain('var AFFILIATE_LANG_KEY = "lv_affiliate_lang"');
    expect(page).toContain('return "https://" + PREVIEW_HOST + "/?ref=" + code;');
    expect(page).not.toContain("lv_lang");
    expect(page).not.toContain("sessionStorage");
    expect(page).toContain("../js/affiliate-admin-qr.js");
    expect(page).toContain("letterVaultAffiliateQr.matrix(url)");
    expect(page).not.toContain("letter-vault-api-staging");
    expect(page).not.toContain("letter-vault-api-production");
    expect(page).not.toContain("session_token");
    expect(page).not.toContain("Authorization");
    expect(page).not.toContain("sessionStorage");
    expect(page).not.toContain("document.cookie");
    expect(page).not.toContain("console.log");
    expect(page).not.toContain("/v1/admin/affiliates");
    expect(page).not.toContain("item.id");
    expect(page).not.toContain("payment_intent");
    expect(page).not.toContain("checkout_session");
    expect(page).not.toContain("contact_email");
    expect(page).not.toContain("Nije važeći ugovor");
    expect(qr).not.toContain("fetch(");
    expect(qr).not.toContain("http://");
    expect(qr).not.toContain("https://");
    expect(qr).not.toContain("localStorage");
  });

  it("hides login during a session and gates the referral link on the draft acceptance", async () => {
    const page = readFileSync(new URL("../../affiliate/index.html", import.meta.url), "utf8");
    const script = page.slice(page.lastIndexOf("<script>") + "<script>".length, page.lastIndexOf("</script>"));
    const previewHost = "letter-vault-phase7-preview.becoming366-website.pages.dev";

    async function openBoard(initial: Record<string, unknown>, status = 200) {
      const elements = new Map<string, Record<string, any>>();
      const make = (id: string) => {
        const node: Record<string, any> = {
          id,
          hidden: false,
          disabled: id === "accept-terms",
          checked: false,
          textContent: "",
          href: "",
          value: "",
          style: {},
          children: [] as unknown[],
          listeners: {} as Record<string, (event?: { preventDefault: () => void }) => void>,
          setAttribute() {},
          appendChild(child: unknown) {
            node.children.push(child);
            return child;
          },
          removeChild(child: unknown) {
            node.children = node.children.filter((item: unknown) => item !== child);
          },
          addEventListener(type: string, fn: (event?: { preventDefault: () => void }) => void) {
            node.listeners[type] = fn;
          },
          select() {},
        };
        return node;
      };
      for (const id of [
        "app", "title", "lede", "login-title", "login-hint", "email-label", "send", "banner-note",
        "terms-title", "terms-note", "terms-version", "read-terms", "terms-confirm-label", "accept-terms",
        "ref-label", "copy", "save", "logout", "list-title", "list-hint", "lang", "notice", "login-panel",
        "board", "board-notice", "partner-name", "next-step", "terms-panel", "referral", "terms-confirm",
        "partner-code", "ref-link", "qr", "rows", "email", "login",
      ]) elements.set(id, make(id));
      elements.get("board")!.hidden = true;
      const state = { me: initial, status, termsStatus: 200 };
      const requests: Array<{ path: string; method: string; body: string }> = [];
      const storage = new Map<string, string>();
      runInNewContext(script, {
        location: { hostname: previewHost, search: "" },
        window: {
          location: { search: "" },
          localStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
          },
        },
        document: {
          documentElement: { lang: "hr" },
          body: make("body"),
          getElementById: (id: string) => elements.get(id),
          createElement: (tag: string) => make(tag),
          createElementNS: () => make("svg"),
          execCommand: () => false,
        },
        navigator: { clipboard: { writeText: async () => undefined } },
        URLSearchParams,
        fetch: async (path: string, init?: { method?: string; body?: string }) => {
          requests.push({ path, method: init?.method ?? "GET", body: init?.body ?? "" });
          if (path === "/v1/affiliates/me") {
            return { status: state.status, ok: state.status === 200, json: async () => state.me };
          }
          if (path === "/v1/affiliates/terms") {
            return { status: state.termsStatus, ok: state.termsStatus === 200, json: async () => ({ ok: true }) };
          }
          return { status: 200, ok: true, json: async () => ({ ok: true }) };
        },
        letterVaultAffiliateQr: { matrix: () => [[true]] },
        setTimeout,
        URL,
        encodeURIComponent,
      }, { timeout: 2000 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { elements, requests, state };
    }

    const pending = await openBoard({
      code: "pilot01",
      display_name: "Ana",
      status: "active",
      terms_accepted: false,
      locale: "hr",
      commissions: [],
    });
    const pendingView = pending.elements;
    expect(pendingView.get("login-panel")!.hidden).toBe(true);
    expect(pendingView.get("board")!.hidden).toBe(false);
    expect(pendingView.get("partner-name")!.textContent).toBe("Ana");
    expect(pendingView.get("next-step")!.textContent).toContain("Sljedeći korak");
    expect(pendingView.get("terms-panel")!.hidden).toBe(false);
    expect(pendingView.get("referral")!.hidden).toBe(true);
    expect(pendingView.get("accept-terms")!.disabled).toBe(true);
    expect(pendingView.get("terms-version")!.textContent).toContain("affiliate-terms-2026-12-b");
    expect(pendingView.get("read-terms")!.href).toBe("/affiliate/terms-draft?lang=hr");
    pendingView.get("accept-terms")!.listeners.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pending.requests.some((request) => request.path === "/v1/affiliates/terms")).toBe(false);

    pendingView.get("terms-confirm")!.checked = true;
    pendingView.get("terms-confirm")!.listeners.change();
    expect(pendingView.get("accept-terms")!.disabled).toBe(false);
    pendingView.get("lang")!.listeners.click();
    expect(pendingView.get("login-panel")!.hidden).toBe(true);
    expect(pendingView.get("accept-terms")!.disabled).toBe(true);
    expect(pendingView.get("accept-terms")!.textContent).toBe("Activate referral link");
    expect(pendingView.get("terms-confirm-label")!.textContent).toBe("I have read and accept the Affiliate Programme Terms.");
    expect(pendingView.get("read-terms")!.href).toBe("/affiliate/terms-draft?lang=en");
    expect(pendingView.get("terms-note")!.textContent).toContain("not acceptance of published legal terms");

    pendingView.get("terms-confirm")!.checked = true;
    pendingView.get("terms-confirm")!.listeners.change();
    pending.state.me.terms_accepted = true;
    pendingView.get("accept-terms")!.listeners.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const acceptance = pending.requests.find((request) => request.path === "/v1/affiliates/terms");
    expect(acceptance).toMatchObject({ method: "POST", body: '{"locale":"en"}' });
    expect(pendingView.get("terms-panel")!.hidden).toBe(true);
    expect(pendingView.get("referral")!.hidden).toBe(false);
    expect(pendingView.get("ref-link")!.textContent).toBe(`https://${previewHost}/?ref=pilot01`);
    expect(pendingView.get("login-panel")!.hidden).toBe(true);
    expect(pendingView.get("next-step")!.textContent).toBe("Your referral link is active.");

    pending.state.me.terms_accepted = false;
    pendingView.get("lang")!.listeners.click();
    expect(pendingView.get("terms-panel")!.hidden).toBe(false);
    expect(pendingView.get("referral")!.hidden).toBe(true);
    expect(pendingView.get("accept-terms")!.disabled).toBe(true);

    pendingView.get("logout")!.listeners.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pendingView.get("login-panel")!.hidden).toBe(false);
    expect(pendingView.get("board")!.hidden).toBe(true);
    expect(pendingView.get("notice")!.textContent).toContain("Odjavljeni ste");

    const expired = await openBoard({ error: "affiliate_unauthorized" }, 401);
    expect(expired.elements.get("login-panel")!.hidden).toBe(false);
    expect(expired.elements.get("board")!.hidden).toBe(true);
    expect(expired.elements.get("notice")!.textContent).toContain("Prijava je istekla");

    const accepted = await openBoard({
      code: "pilot01",
      display_name: "Ana",
      status: "active",
      terms_accepted: true,
      locale: "hr",
      commissions: [],
    });
    expect(accepted.elements.get("login-panel")!.hidden).toBe(true);
    expect(accepted.elements.get("terms-panel")!.hidden).toBe(true);
    expect(accepted.elements.get("referral")!.hidden).toBe(false);
    expect(accepted.elements.get("next-step")!.textContent).toBe("Partnerska poveznica je aktivna.");
  });

  it("opens one partner dashboard from the email link and rejects a second use", async () => {
    const store = createMemoryAffiliateStore();
    await store.createPartner({
      code: "pilot01",
      displayName: "Staging Pilot",
      contactEmail: "pilot@example.com",
      locale: "hr",
    });
    await allowReferrals(store, "aff-1");
    await store.createPartner({
      code: "test02",
      displayName: "Test Partner 02",
      contactEmail: "other@example.com",
      locale: "en",
    });
    await allowReferrals(store, "aff-2");
    await store.recordCheckout({
      affiliateCode: "pilot01",
      checkoutSessionId: "cs_partner_pilot",
      purchaseId: "purchase-pilot",
      paymentIntentId: "pi_partner_pilot",
      amountTotalCents: 490,
      amountTaxCents: 0,
    });
    await store.recordCheckout({
      affiliateCode: "test02",
      checkoutSessionId: "cs_partner_other",
      purchaseId: "purchase-other",
      paymentIntentId: "pi_partner_other",
      amountTotalCents: 1000,
      amountTaxCents: 0,
    });
    const issued: string[] = [];
    const requested = await handleAffiliateLoginRequest(
      new Request("https://example.com/v1/affiliates/login/request", {
        method: "POST",
        body: JSON.stringify({ email: "pilot@example.com" }),
      }),
      pilotEnv({ LETTER_VAULT_UI_BASE_URL: `https://${AFFILIATE_PREVIEW_HOST}` }),
      {
        store,
        nowMs: NOW,
        notifyLogin: async ({ token }) => {
          issued.push(token);
        },
      },
    );
    expect(requested.status).toBe(200);
    expect(await requested.json()).toEqual({ ok: true });
    expect(issued).toHaveLength(1);

    const pageUrl = buildAffiliateLoginUrl(`https://${AFFILIATE_PREVIEW_HOST}`, issued[0], "hr");
    expect(pageUrl).toBe(`https://${AFFILIATE_PREVIEW_HOST}/affiliate/?token=${issued[0]}&lang=hr`);
    const page = readFileSync(new URL("../../affiliate/index.html", import.meta.url), "utf8");
    const script = page.match(/<script id="strip-login">([\s\S]*?)<\/script>/)?.[1] ?? "";
    const browser: {
      window: { location: { href: string }; __lvAffiliateLoginToken?: string };
      history: { url: string; replaceState(state: unknown, title: string, next: string): void };
    } = {
      window: { location: { href: pageUrl ?? "" } },
      history: {
        url: "",
        replaceState(_state: unknown, _title: string, next: string) {
          this.url = next;
        },
      },
    };
    runInNewContext(script, { window: browser.window, history: browser.history, URL });
    expect(browser.history.url).toBe("/affiliate/?lang=hr");
    expect(browser.history.url).not.toContain(issued[0]);
    const token = browser.window.__lvAffiliateLoginToken ?? "";
    delete browser.window.__lvAffiliateLoginToken;
    expect(token).toBe(issued[0]);
    expect(browser.window.__lvAffiliateLoginToken).toBeUndefined();

    const opened = await handleAffiliateLoginConsume(
      new Request(`https://example.com/v1/affiliates/login/consume?token=${token}`),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    expect(opened.status).toBe(200);
    const session = ((await opened.json()) as { session_token: string }).session_token;
    const reused = await handleAffiliateLoginConsume(
      new Request(`https://example.com/v1/affiliates/login/consume?token=${token}`),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    expect(reused.status).toBe(400);
    expect(await reused.json()).toEqual({ error: "affiliate_login_invalid" });

    const expiredToken = "expired-login-token";
    await store.saveLoginToken({
      affiliateId: "aff-1",
      tokenHash: await sha256Hex(expiredToken),
      expiresAtMs: NOW + 15 * 60 * 1000,
    });
    const expired = await handleAffiliateLoginConsume(
      new Request(`https://example.com/v1/affiliates/login/consume?token=${expiredToken}`),
      pilotEnv(),
      { store, nowMs: NOW + 15 * 60 * 1000 + 1 },
    );
    expect(expired.status).toBe(400);

    const me = await handleAffiliateMe(
      new Request("https://example.com/v1/affiliates/me", {
        headers: { Authorization: `Bearer ${session}` },
      }),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    expect(me.status).toBe(200);
    const view = (await me.json()) as {
      code: string;
      display_name: string;
      locale?: string;
      contact_email?: string;
      commissions: Array<Record<string, unknown>>;
    };
    expect(view.code).toBe("pilot01");
    expect(view.locale).toBe("hr");
    expect(view.display_name).toBe("Staging Pilot");
    expect(view.contact_email).toBeUndefined();
    expect(view.commissions).toHaveLength(1);
    expect(view.commissions[0]).toMatchObject({
      status: "accrued",
      amount_total_cents: 490,
      amount_tax_cents: 0,
      base_cents: 490,
      commission_cents: 98,
    });
    expect(view.commissions[0]).not.toHaveProperty("payment_intent_id");
    expect(view.commissions[0]).not.toHaveProperty("checkout_session_id");
    expect(view.commissions[0]).not.toHaveProperty("purchase_id");
    const packed = JSON.stringify(view);
    expect(packed).not.toContain("test02");
    expect(packed).not.toContain("other@example.com");
    expect(packed).not.toContain("pi_partner");

    const otherIssued: string[] = [];
    await handleAffiliateLoginRequest(
      new Request("https://example.com/v1/affiliates/login/request", {
        method: "POST",
        body: JSON.stringify({ email: "other@example.com" }),
      }),
      pilotEnv({ LETTER_VAULT_UI_BASE_URL: `https://${AFFILIATE_PREVIEW_HOST}` }),
      {
        store,
        nowMs: NOW,
        notifyLogin: async ({ token }) => {
          otherIssued.push(token);
        },
      },
    );
    const otherUrl = buildAffiliateLoginUrl(
      `https://${AFFILIATE_PREVIEW_HOST}`,
      otherIssued[0] ?? "",
      "en",
    );
    expect(otherUrl).toBe(`https://${AFFILIATE_PREVIEW_HOST}/affiliate/?token=${otherIssued[0]}&lang=en`);
    const otherOpened = await handleAffiliateLoginConsume(
      new Request(`https://example.com/v1/affiliates/login/consume?token=${otherIssued[0]}`),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    const otherSession = ((await otherOpened.json()) as { session_token: string }).session_token;
    const otherMe = await handleAffiliateMe(
      new Request("https://example.com/v1/affiliates/me", {
        headers: { Authorization: `Bearer ${otherSession}` },
      }),
      pilotEnv(),
      { store, nowMs: NOW },
    );
    const otherView = (await otherMe.json()) as { code: string; locale: string; commissions: unknown[] };
    expect(otherView).toMatchObject({ code: "test02", locale: "en" });
    expect(otherView.commissions).toHaveLength(1);
    expect(JSON.stringify(otherView)).not.toContain("pilot01");
    expect(JSON.stringify(otherView)).not.toContain("pilot@example.com");
  });
});
