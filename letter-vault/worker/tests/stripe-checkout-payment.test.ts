import { describe, expect, it } from "vitest";
import { assessStripeCheckoutPayment } from "../src/lib/stripe-checkout-payment";
import {
  lockedStripePackage,
  STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
  STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
  STRIPE_FIXTURE_PRICE_RECURRING,
  STRIPE_FIXTURE_PRICE_SINGLE,
} from "../src/lib/stripe-price-catalog";

const TEST_SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";
const LIVE_SESSION_ID = "cs_live_b22ZZvgXRaOZ74aqR7RTOSRilVqWqi5XSn0X1aXKP3aoALeWvkA1O1T33v";

const PACKAGES = [
  { priceId: STRIPE_FIXTURE_PRICE_SINGLE, letters: 1, cents: 490, mechanism: "SINGLE" },
  {
    priceId: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
    letters: 5,
    cents: 1290,
    mechanism: "FREE_COLLECTION",
  },
  {
    priceId: STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
    letters: 5,
    cents: 1690,
    mechanism: "FIXED_MILESTONES",
  },
  { priceId: STRIPE_FIXTURE_PRICE_RECURRING, letters: 5, cents: 1690, mechanism: "RECURRING" },
] as const;

function paidInput(overrides?: {
  environment?: string;
  event_type?: string;
  livemode?: unknown;
  session?: Record<string, unknown>;
  priceId?: string;
  cents?: number;
}) {
  const cents = overrides?.cents ?? 490;
  const priceId = overrides?.priceId ?? STRIPE_FIXTURE_PRICE_SINGLE;
  const session = {
    id: TEST_SESSION_ID,
    mode: "payment",
    payment_status: "paid",
    currency: "eur",
    amount_subtotal: cents,
    amount_total: cents,
    presentment_details: null,
    metadata: {
      letters_allowed: "10",
      unit_amount_cents: "1",
      product_type: "COLLECTION",
    },
    line_items: {
      data: [
        {
          quantity: 1,
          currency: "eur",
          amount_subtotal: cents,
          amount_total: cents,
          amount_discount: 0,
          price: {
            id: priceId,
            currency: "eur",
            unit_amount: cents,
            type: "one_time",
            tax_behavior: "inclusive",
            recurring: null,
          },
        },
      ],
    },
    ...overrides?.session,
  };
  return {
    environment: overrides?.environment ?? "development",
    event_type: overrides?.event_type ?? "checkout.session.completed",
    livemode: overrides?.livemode ?? false,
    session,
  };
}

describe("assessStripeCheckoutPayment", () => {
  it("accepts a paid test session and takes the package only from the catalog", () => {
    const result = assessStripeCheckoutPayment(paidInput());

    expect(result).toMatchObject({
      eligible: true,
      environment: "development",
      event_type: "checkout.session.completed",
      livemode: false,
      checkout_session_id: TEST_SESSION_ID,
      source: "stripe",
      external_order_ref: TEST_SESSION_ID,
      welcome_idempotency_key: `WELCOME-stripe-${TEST_SESSION_ID}`,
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
    });
  });

  it("accepts async payment success in development and rejects fixture prices on staging", () => {
    const asyncResult = assessStripeCheckoutPayment(
      paidInput({ event_type: "checkout.session.async_payment_succeeded" }),
    );
    const stagingFixture = assessStripeCheckoutPayment(paidInput({ environment: "staging" }));

    expect(asyncResult).toMatchObject({ eligible: true, letters_allowed: 1 });
    expect(stagingFixture).toEqual({ eligible: false, reason: "stripe_price_id_unknown" });
  });

  it("maps each locked price id to its own letter count and cent amount", () => {
    for (const entry of PACKAGES) {
      const result = assessStripeCheckoutPayment(
        paidInput({ priceId: entry.priceId, cents: entry.cents }),
      );
      expect(result).toMatchObject({
        eligible: true,
        price_id: entry.priceId,
        collection_mechanism: entry.mechanism,
        letters_allowed: entry.letters,
        unit_amount_cents: entry.cents,
        paid_amount_cents: entry.cents,
      });
    }
  });

  it("accepts a live production session only when a non-fixture catalog is supplied", () => {
    const livePriceId = "price_LiveSingleLetter01";
    const single = lockedStripePackage("single");
    const result = assessStripeCheckoutPayment(
      paidInput({
        environment: "production",
        livemode: true,
        priceId: livePriceId,
        session: { id: LIVE_SESSION_ID },
      }),
      { [livePriceId]: single! },
    );

    expect(result).toMatchObject({
      eligible: true,
      environment: "production",
      livemode: true,
      checkout_session_id: LIVE_SESSION_ID,
      external_order_ref: LIVE_SESSION_ID,
    });
  });

  it("records local presentment without treating it as EUR cents", () => {
    const result = assessStripeCheckoutPayment(
      paidInput({
        session: {
          presentment_details: { presentment_amount: 490, presentment_currency: "usd" },
        },
      }),
    );

    expect(result).toMatchObject({
      eligible: true,
      paid_currency: "eur",
      paid_amount_cents: 490,
      letters_allowed: 1,
      presentment: { currency: "usd", amount: 490 },
    });
    if (result.eligible) {
      expect(result.presentment?.amount).not.toBe(result.letters_allowed);
      expect(result.paid_currency).not.toBe(result.presentment?.currency);
    }
  });

  it("rejects unsupported, unpaid, and incomplete events", () => {
    expect(
      assessStripeCheckoutPayment(paidInput({ event_type: "payment_intent.succeeded" })),
    ).toEqual({ eligible: false, reason: "stripe_event_not_supported" });
    expect(
      assessStripeCheckoutPayment(paidInput({ session: { payment_status: "unpaid" } })),
    ).toEqual({ eligible: false, reason: "stripe_payment_not_paid" });
    expect(
      assessStripeCheckoutPayment(paidInput({ session: { payment_status: "no_payment_required" } })),
    ).toEqual({ eligible: false, reason: "stripe_payment_not_paid" });
    expect(assessStripeCheckoutPayment(paidInput({ session: { mode: "subscription" } }))).toEqual({
      eligible: false,
      reason: "stripe_checkout_not_one_time",
    });
    expect(assessStripeCheckoutPayment(paidInput({ session: { line_items: null } }))).toEqual({
      eligible: false,
      reason: "stripe_checkout_details_incomplete",
    });
  });

  it("rejects the wrong environment and an invalid session id", () => {
    expect(
      assessStripeCheckoutPayment(
        paidInput({ environment: "production", livemode: true, session: { id: TEST_SESSION_ID } }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_environment_mismatch" });
    expect(
      assessStripeCheckoutPayment(
        paidInput({ environment: "staging", livemode: false, session: { id: LIVE_SESSION_ID } }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_environment_mismatch" });
    expect(assessStripeCheckoutPayment(paidInput({ livemode: true }))).toEqual({
      eligible: false,
      reason: "stripe_environment_mismatch",
    });
    expect(assessStripeCheckoutPayment(paidInput({ session: { id: "cs_test_short" } }))).toEqual({
      eligible: false,
      reason: "stripe_checkout_session_id_invalid",
    });
  });

  it("rejects an unknown price, extra items, and a changed amount", () => {
    expect(
      assessStripeCheckoutPayment(
        paidInput({
          session: {
            line_items: {
              data: [
                {
                  quantity: 1,
                  currency: "eur",
                  amount_subtotal: 490,
                  amount_total: 490,
                  amount_discount: 0,
                  price: {
                    id: "price_not_in_catalog",
                    currency: "eur",
                    unit_amount: 490,
                    type: "one_time",
                    tax_behavior: "inclusive",
                    recurring: null,
                  },
                },
              ],
            },
          },
        }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_price_id_unknown" });

    const single = paidInput().session.line_items as { data: unknown[] };
    expect(
      assessStripeCheckoutPayment(
        paidInput({
          session: { line_items: { data: [single.data[0], single.data[0]] } },
        }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_line_item_not_singular" });

    expect(
      assessStripeCheckoutPayment(paidInput({ session: { amount_total: 980 } })),
    ).toEqual({ eligible: false, reason: "stripe_paid_amount_mismatch" });
    expect(
      assessStripeCheckoutPayment(
        paidInput({ session: { currency: "usd", amount_subtotal: 490, amount_total: 490 } }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_integration_currency_not_eur" });
  });

  it("rejects an incomplete presentment and a non-inclusive or recurring price", () => {
    expect(
      assessStripeCheckoutPayment(
        paidInput({
          session: { presentment_details: { presentment_currency: "usd" } },
        }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_presentment_details_incomplete" });

    const base = paidInput();
    const item = (base.session.line_items as { data: Array<{ price: Record<string, unknown> }> })
      .data[0];
    expect(
      assessStripeCheckoutPayment(
        paidInput({
          session: {
            line_items: { data: [{ ...item, price: { ...item.price, tax_behavior: "exclusive" } }] },
          },
        }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_price_tax_behavior_mismatch" });
    expect(
      assessStripeCheckoutPayment(
        paidInput({
          session: {
            line_items: {
              data: [{ ...item, price: { ...item.price, type: "recurring", recurring: { interval: "month" } } }],
            },
          },
        }),
      ),
    ).toEqual({ eligible: false, reason: "stripe_price_not_one_time" });
  });
});
