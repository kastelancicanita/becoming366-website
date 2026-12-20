import { describe, expect, it } from "vitest";
import { assessStripeCheckoutPayment } from "../src/lib/stripe-checkout-payment";
import {
  STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
  STRIPE_FIXTURE_PRICE_SINGLE,
  chargeableStripePriceCatalog,
  mapStripePriceToLetterVaultProduct,
  stripePriceCatalogForEnvironment,
  type StripePriceEnv,
} from "../src/lib/stripe-price-catalog";

const TEST_PRICE = {
  single: "price_TestSingleLetter01",
  free_collection: "price_TestFreeCollection01",
  fixed_milestones: "price_TestFixedMilestones01",
  recurring: "price_TestRecurringLetters01",
} as const;

const SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";

function stagingPrices(overrides: StripePriceEnv = {}): StripePriceEnv {
  return {
    STRIPE_PRICE_SINGLE: TEST_PRICE.single,
    STRIPE_PRICE_FREE_COLLECTION: TEST_PRICE.free_collection,
    STRIPE_PRICE_FIXED_MILESTONES: TEST_PRICE.fixed_milestones,
    STRIPE_PRICE_RECURRING: TEST_PRICE.recurring,
    ...overrides,
  };
}

function paidSession(priceId: string, cents: number) {
  return {
    environment: "staging",
    event_type: "checkout.session.completed",
    livemode: false,
    session: {
      id: SESSION_ID,
      mode: "payment",
      payment_status: "paid",
      currency: "eur",
      amount_subtotal: cents,
      amount_total: cents,
      presentment_details: null,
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
    },
  };
}

describe("staging Stripe Price ID configuration", () => {
  it("maps each configured test price id to one locked package", () => {
    const built = chargeableStripePriceCatalog(stagingPrices());
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(built.catalog[TEST_PRICE.single]).toMatchObject({
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      letters_allowed: 1,
      unit_amount_cents: 490,
    });
    expect(built.catalog[TEST_PRICE.free_collection]).toMatchObject({
      collection_mechanism: "FREE_COLLECTION",
      letters_allowed: 5,
      unit_amount_cents: 1290,
    });
    expect(built.catalog[TEST_PRICE.fixed_milestones]).toMatchObject({
      collection_mechanism: "FIXED_MILESTONES",
      letters_allowed: 5,
      unit_amount_cents: 1690,
    });
    expect(built.catalog[TEST_PRICE.recurring]).toMatchObject({
      collection_mechanism: "RECURRING",
      letters_allowed: 5,
      unit_amount_cents: 1690,
    });
    expect(Object.keys(built.catalog)).toHaveLength(4);

    const payment = assessStripeCheckoutPayment(paidSession(TEST_PRICE.single, 490), built.catalog);
    expect(payment).toMatchObject({
      eligible: true,
      price_id: TEST_PRICE.single,
      letters_allowed: 1,
      unit_amount_cents: 490,
    });
  });

  it("rejects an unknown price id", () => {
    const built = chargeableStripePriceCatalog(stagingPrices());
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(() => mapStripePriceToLetterVaultProduct("price_UnknownLetter01", built.catalog)).toThrow(
      "stripe_price_id_unknown",
    );
    expect(
      assessStripeCheckoutPayment(paidSession("price_UnknownLetter01", 490), built.catalog),
    ).toEqual({ eligible: false, reason: "stripe_price_id_unknown" });
  });

  it("rejects a price id shared by two packages", () => {
    const built = chargeableStripePriceCatalog(
      stagingPrices({ STRIPE_PRICE_FREE_COLLECTION: TEST_PRICE.single }),
    );

    expect(built).toEqual({ ok: false, reason: "stripe_price_package_conflict" });
  });

  it("rejects a paid amount that belongs to a different package", () => {
    const built = chargeableStripePriceCatalog(stagingPrices());
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const swappedAmount = assessStripeCheckoutPayment(
      paidSession(TEST_PRICE.free_collection, 490),
      built.catalog,
    );
    const correct = assessStripeCheckoutPayment(
      paidSession(TEST_PRICE.free_collection, 1290),
      built.catalog,
    );

    expect(swappedAmount).toEqual({ eligible: false, reason: "stripe_paid_amount_mismatch" });
    expect(correct).toMatchObject({
      eligible: true,
      collection_mechanism: "FREE_COLLECTION",
      letters_allowed: 5,
      unit_amount_cents: 1290,
    });
  });

  it("keeps fixture ids local and accepts production chargeable prices", () => {
    const fixtures: StripePriceEnv = {
      STRIPE_PRICE_SINGLE: STRIPE_FIXTURE_PRICE_SINGLE,
      STRIPE_PRICE_FREE_COLLECTION: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
      STRIPE_PRICE_FIXED_MILESTONES: "price_TestFixedMilestones01",
      STRIPE_PRICE_RECURRING: "price_TestRecurringLetters01",
    };

    expect(stripePriceCatalogForEnvironment(fixtures, "staging")).toEqual({
      ok: false,
      reason: "stripe_price_fixture_not_chargeable",
    });

    const productionPublicOnly: StripePriceEnv = {
      STRIPE_PRICE_SINGLE: "price_1USxo0S2ZQXG53XXG0JrfcpE",
      STRIPE_PRICE_FREE_COLLECTION: "price_1USxokS2ZQXG53XXGnMAeYA9",
    };
    const productionBuilt = stripePriceCatalogForEnvironment(productionPublicOnly, "production");
    expect(productionBuilt.ok).toBe(true);
    if (!productionBuilt.ok) return;
    expect(Object.keys(productionBuilt.catalog)).toHaveLength(2);
    expect(productionBuilt.catalog["price_1USxo0S2ZQXG53XXG0JrfcpE"]).toMatchObject({
      product_type: "SINGLE",
      letters_allowed: 1,
    });
    expect(productionBuilt.catalog["price_1USxokS2ZQXG53XXGnMAeYA9"]).toMatchObject({
      collection_mechanism: "FREE_COLLECTION",
      letters_allowed: 5,
    });

    expect(
      stripePriceCatalogForEnvironment(
        { STRIPE_PRICE_SINGLE: "price_TestSingleLetter01" },
        "production",
      ),
    ).toEqual({ ok: false, reason: "stripe_price_not_configured" });

    const local = stripePriceCatalogForEnvironment({}, "development");
    expect(local.ok).toBe(true);
    if (!local.ok) return;
    expect(mapStripePriceToLetterVaultProduct(STRIPE_FIXTURE_PRICE_SINGLE, local.catalog)).toMatchObject({
      letters_allowed: 1,
      unit_amount_cents: 490,
    });
    expect(
      assessStripeCheckoutPayment(paidSession(STRIPE_FIXTURE_PRICE_SINGLE, 490), local.catalog),
    ).toEqual({ eligible: false, reason: "stripe_price_id_unknown" });
  });
});
