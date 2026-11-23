import { describe, expect, it } from "vitest";
import { welcomeEmailIdempotencyKey } from "../src/lib/idempotency-keys";
import { prepareStripeCheckoutAccessIdentity } from "../src/lib/stripe-checkout-identity";

const TEST_SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";
const LIVE_SESSION_ID = "cs_live_b22ZZvgXRaOZ74aqR7RTOSRilVqWqi5XSn0X1aXKP3aoALeWvkA1O1T33v";

describe("prepareStripeCheckoutAccessIdentity", () => {
  it("prepares stripe identifiers for a valid test Checkout Session id", () => {
    const identity = prepareStripeCheckoutAccessIdentity(TEST_SESSION_ID);

    expect(identity).toEqual({
      source: "stripe",
      external_order_ref: TEST_SESSION_ID,
      welcome_idempotency_key: `WELCOME-stripe-${TEST_SESSION_ID}`,
    });
    expect(identity.welcome_idempotency_key).toBe(
      welcomeEmailIdempotencyKey("stripe", TEST_SESSION_ID),
    );
    expect(identity.welcome_idempotency_key).not.toContain("manual_staging");
    expect(identity.welcome_idempotency_key).not.toBe(
      welcomeEmailIdempotencyKey("manual_staging", "DUMMY-ORDER-001"),
    );
  });

  it("accepts a live-mode id shape without treating it as a confirmed payment", () => {
    const identity = prepareStripeCheckoutAccessIdentity(LIVE_SESSION_ID);

    expect(identity.source).toBe("stripe");
    expect(identity.external_order_ref).toBe(LIVE_SESSION_ID);
    expect(identity.welcome_idempotency_key).toBe(`WELCOME-stripe-${LIVE_SESSION_ID}`);
    expect(identity.welcome_idempotency_key).toBe(
      welcomeEmailIdempotencyKey("stripe", LIVE_SESSION_ID),
    );
  });

  it("rejects an empty, blank, or malformed id", () => {
    const rejected = [
      "",
      "   ",
      ` ${TEST_SESSION_ID}`,
      `${TEST_SESSION_ID} `,
      "cs_test_short",
      "cs_test_",
      "cs_live_",
      "cs_test_has space",
      "CS_TEST_a11YYufWQzNY63zp",
      "pi_test_a11YYufWQzNY63zp",
      "DUMMY-ORDER-001",
      "manual_staging",
    ];

    for (const id of rejected) {
      expect(() => prepareStripeCheckoutAccessIdentity(id)).toThrow(
        "stripe_checkout_session_id_invalid",
      );
    }
  });

  it("returns the same identifiers for the same id", () => {
    const first = prepareStripeCheckoutAccessIdentity(TEST_SESSION_ID);
    const second = prepareStripeCheckoutAccessIdentity(TEST_SESSION_ID);

    expect(second).toEqual(first);
    expect(prepareStripeCheckoutAccessIdentity(LIVE_SESSION_ID)).not.toEqual(first);
  });
});

describe("welcomeEmailIdempotencyKey", () => {
  it("builds the same stripe welcome key the checkout identity stores", () => {
    expect(welcomeEmailIdempotencyKey("stripe", TEST_SESSION_ID)).toBe(
      `WELCOME-stripe-${TEST_SESSION_ID}`,
    );
    expect(welcomeEmailIdempotencyKey(" stripe ", LIVE_SESSION_ID)).toBe(
      prepareStripeCheckoutAccessIdentity(LIVE_SESSION_ID).welcome_idempotency_key,
    );
  });

  it("rejects an invalid stripe checkout session id", () => {
    const rejected = [
      "",
      "   ",
      ` ${TEST_SESSION_ID}`,
      `${TEST_SESSION_ID} `,
      "cs_test_short",
      "cs_test_",
      "DUMMY-ORDER-001",
      "manual_staging",
    ];

    for (const id of rejected) {
      expect(() => welcomeEmailIdempotencyKey("stripe", id)).toThrow(
        "stripe_checkout_session_id_invalid",
      );
    }
  });

  it("keeps the manual staging key and trims that order reference", () => {
    expect(welcomeEmailIdempotencyKey("manual_staging", "DUMMY-ORDER-001")).toBe(
      "WELCOME-manual_staging-DUMMY-ORDER-001",
    );
    expect(welcomeEmailIdempotencyKey(" manual_staging ", "  DUMMY-ORDER-001  ")).toBe(
      "WELCOME-manual_staging-DUMMY-ORDER-001",
    );
  });

  it("still rejects an empty manual staging reference and unsupported sources", () => {
    expect(() => welcomeEmailIdempotencyKey("manual_staging", "   ")).toThrow(
      "order_ref_required_for_welcome_idempotency",
    );
    for (const source of ["", "etsy", "Stripe", "production"]) {
      expect(() => welcomeEmailIdempotencyKey(source, TEST_SESSION_ID)).toThrow(
        "welcome_source_not_supported",
      );
    }
  });
});
