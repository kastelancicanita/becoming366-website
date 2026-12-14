import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildWelcomeAccessEmail } from "../src/email/templates/welcome";
import type { Env } from "../src/env";
import { emailLocaleFromStripeCheckout } from "../src/lib/email-locale";
import { chargeableStripePriceCatalog } from "../src/lib/stripe-price-catalog";
import {
  STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
  STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
  STRIPE_FIXTURE_PRICE_RECURRING,
  STRIPE_FIXTURE_PRICE_SINGLE,
} from "../src/lib/stripe-price-catalog";
import { handleStripeCheckoutSession } from "../src/routes/stripe-checkout";
import type Stripe from "stripe";

const UI_BASE = "https://preview.example/ignored";
const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";
const SUCCESS_URL = "https://preview.example/letter-vault/checkout-success.html?lang=en";
const CANCEL_URL = "https://preview.example/letter-vault/checkout-cancelled.html?lang=en";

const TEST_PRICE = {
  single: "price_TestSingleLetter01",
  free_collection: "price_TestFreeCollection01",
  fixed_milestones: "price_TestFixedMilestones01",
  recurring: "price_TestRecurringLetters01",
} as const;

const PUBLIC_PACKAGES = [
  { id: "single", priceId: TEST_PRICE.single, cents: 490, letters: 1 },
  { id: "free_collection", priceId: TEST_PRICE.free_collection, cents: 1290, letters: 5 },
] as const;

const RETIRED_PACKAGES = [
  { id: "fixed_milestones", priceId: TEST_PRICE.fixed_milestones, cents: 1690, letters: 5 },
  { id: "recurring", priceId: TEST_PRICE.recurring, cents: 1690, letters: 5 },
] as const;

function env(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    STRIPE_SECRET_KEY: "sk_test_letter_vault_not_a_real_key",
    STRIPE_PRICE_SINGLE: TEST_PRICE.single,
    STRIPE_PRICE_FREE_COLLECTION: TEST_PRICE.free_collection,
    STRIPE_PRICE_FIXED_MILESTONES: TEST_PRICE.fixed_milestones,
    STRIPE_PRICE_RECURRING: TEST_PRICE.recurring,
    LETTER_VAULT_UI_BASE_URL: UI_BASE,
    ...overrides,
  };
}

function post(body: unknown, current = env(), createSession?: (params: Stripe.Checkout.SessionCreateParams) => Promise<{ url: string | null }>) {
  return handleStripeCheckoutSession(
    new Request("https://example.com/v1/checkout/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    current,
    createSession ? { createSession } : undefined,
  );
}

describe("POST /v1/checkout/session", () => {
  it("creates one hosted payment session for each public package", async () => {
    for (const entry of PUBLIC_PACKAGES) {
      let params: Stripe.Checkout.SessionCreateParams | null = null;
      const response = await post(
        { package: entry.id, immediate_service_requested: true },
        env(),
        async (received) => {
          params = received;
          return { url: CHECKOUT_URL };
        },
      );
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(JSON.parse(body)).toEqual({ url: CHECKOUT_URL });
      expect(params).toMatchObject({
        mode: "payment",
        locale: "en",
        adaptive_pricing: { enabled: true },
        billing_address_collection: "required",
        name_collection: { individual: { enabled: true, optional: false } },
        allow_promotion_codes: false,
        success_url: SUCCESS_URL,
        cancel_url: CANCEL_URL,
        line_items: [{ price: entry.priceId, quantity: 1 }],
        metadata: {
          immediate_service_requested: "true",
          package_id: entry.id,
          ui_locale: "en",
        },
      });
      expect(params!.metadata?.immediate_service_requested_at).toMatch(
        /^\d{4}-\d{2}-\d{2}T/,
      );
      expect(params!.currency).toBeUndefined();
      expect(params!.automatic_tax).toBeUndefined();
      expect(params!.line_items?.[0]?.price_data).toBeUndefined();
      expect(params!.line_items?.[0]?.adjustable_quantity).toBeUndefined();
      const catalog = chargeableStripePriceCatalog(env());
      expect(catalog.ok).toBe(true);
      if (catalog.ok) {
        expect(catalog.catalog[entry.priceId]).toMatchObject({
          letters_allowed: entry.letters,
          unit_amount_cents: entry.cents,
          currency: "eur",
          price_type: "one_time",
        });
      }
      expect(body).not.toContain(entry.priceId);
      expect(body).not.toContain("sk_test_");
    }
  });

  it("keeps birthday prices in the catalog and refuses new checkout for them", async () => {
    const catalog = chargeableStripePriceCatalog(env());
    expect(catalog.ok).toBe(true);
    if (catalog.ok) {
      for (const entry of RETIRED_PACKAGES) {
        expect(catalog.catalog[entry.priceId]).toMatchObject({
          letters_allowed: entry.letters,
          unit_amount_cents: entry.cents,
        });
      }
    }

    for (const entry of RETIRED_PACKAGES) {
      let called = false;
      const response = await post(
        { package: entry.id, immediate_service_requested: true },
        env(),
        async () => {
          called = true;
          return { url: CHECKOUT_URL };
        },
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "stripe_checkout_package_unknown" });
      expect(called).toBe(false);
    }
  });

  it("rejects an unknown package before creating a session", async () => {
    let called = false;
    const response = await post(
      { package: "premium", immediate_service_requested: true },
      env(),
      async () => {
        called = true;
        return { url: CHECKOUT_URL };
      },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_checkout_package_unknown" });
    expect(called).toBe(false);
  });

  it("rejects checkout when immediate service was not requested", async () => {
    let called = false;
    const response = await post({ package: "single" }, env(), async () => {
      called = true;
      return { url: CHECKOUT_URL };
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_checkout_request_invalid" });
    expect(called).toBe(false);
  });

  it("stores purchaser ui_locale on Checkout Session metadata for welcome email language", async () => {
    let params: Stripe.Checkout.SessionCreateParams | null = null;
    const response = await post(
      { package: "single", immediate_service_requested: true, ui_locale: "hr" },
      env(),
      async (received) => {
        params = received;
        return { url: CHECKOUT_URL };
      },
    );
    expect(response.status).toBe(200);
    expect(params!.locale).toBe("hr");
    expect(params!.metadata?.ui_locale).toBe("hr");
    expect(params!.success_url).toBe("https://preview.example/letter-vault/checkout-success.html?lang=hr");
    expect(params!.cancel_url).toBe("https://preview.example/letter-vault/checkout-cancelled.html?lang=hr");
    expect(params!.line_items).toEqual([{ price: TEST_PRICE.single, quantity: 1 }]);
    expect(params!.automatic_tax).toBeUndefined();
    expect(params!.currency).toBeUndefined();
    expect(params!.allow_promotion_codes).toBe(false);
    const hrMail = buildWelcomeAccessEmail({
      accessCode: "VAULT-TEST",
      vaultEntryUrl: "https://preview.example/letter-vault/app/",
      locale: emailLocaleFromStripeCheckout({
        metadataUiLocale: params!.metadata?.ui_locale,
        sessionLocale: params!.locale,
      }),
    });
    expect(hrMail.subject).toBe("Tvoj pristup The Letter Vaultu");
    expect(hrMail.text).toContain("Tvoj Vault je spreman.");

    let english: Stripe.Checkout.SessionCreateParams | null = null;
    const englishResponse = await post(
      { package: "single", immediate_service_requested: true, ui_locale: "en" },
      env(),
      async (received) => {
        english = received;
        return { url: CHECKOUT_URL };
      },
    );
    expect(englishResponse.status).toBe(200);
    expect(english!.locale).toBe("en");
    expect(english!.success_url).toBe(SUCCESS_URL);
    expect(english!.cancel_url).toBe(CANCEL_URL);
    expect(english!.line_items).toEqual(params!.line_items);
    expect(english!.adaptive_pricing).toEqual(params!.adaptive_pricing);
    expect(english!.billing_address_collection).toBe(params!.billing_address_collection);
    const enMail = buildWelcomeAccessEmail({
      accessCode: "VAULT-TEST",
      vaultEntryUrl: "https://preview.example/letter-vault/app/",
      locale: emailLocaleFromStripeCheckout({
        metadataUiLocale: english!.metadata?.ui_locale,
        sessionLocale: english!.locale,
      }),
    });
    expect(enMail.subject).toBe("Your Letter Vault access");
    expect(enMail.text).toContain("Your Vault is ready.");

    const success = readFileSync(new URL("../../checkout-success.html", import.meta.url), "utf8");
    const cancelled = readFileSync(new URL("../../checkout-cancelled.html", import.meta.url), "utf8");
    const dictionary = readFileSync(new URL("../../js/i18n/hr.js", import.meta.url), "utf8");
    expect(success).toContain('data-i18n="Payment confirmed"');
    expect(success).toContain("js/i18n/hr.js");
    expect(success).toContain("js/lv-i18n.js");
    expect(cancelled).toContain('data-i18n="Checkout cancelled"');
    expect(dictionary).toContain('"Payment confirmed": "Plaćanje je potvrđeno"');
    expect(dictionary).toContain('"Checkout cancelled": "Plaćanje je otkazano"');
  });

  it("rejects a browser attempt to change the price or quantity", async () => {
    let called = false;
    const response = await post(
      {
        package: "single",
        price_id: "price_from_the_browser",
        quantity: 9,
        unit_amount_cents: 100,
        letters_allowed: 10,
        success_url: "https://evil.example/paid",
        cancel_url: "https://evil.example/cancel",
      },
      env(),
      async () => {
        called = true;
        return { url: CHECKOUT_URL };
      },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "stripe_checkout_client_override" });
    expect(called).toBe(false);
  });

  it("does not create a session when the Stripe key does not match the worker environment", async () => {
    let called = false;
    const createSession = async () => {
      called = true;
      return { url: CHECKOUT_URL };
    };
    const production = await post(
      { package: "single", immediate_service_requested: true },
      env({ VAULT_ENV: "production", STRIPE_SECRET_KEY: "sk_test_letter_vault_not_a_real_key" }),
      createSession,
    );
    const staging = await post(
      { package: "single", immediate_service_requested: true },
      env({ VAULT_ENV: "staging", STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key" }),
      createSession,
    );

    expect(production.status).toBe(503);
    expect(await production.json()).toEqual({ error: "stripe_checkout_not_configured" });
    expect(staging.status).toBe(503);
    expect(await staging.json()).toEqual({ error: "stripe_checkout_not_configured" });
    expect(called).toBe(false);
  });

  it("does not create a session from fixture price ids on staging", async () => {
    let called = false;
    const response = await post(
      { package: "single", immediate_service_requested: true },
      env({
        STRIPE_PRICE_SINGLE: STRIPE_FIXTURE_PRICE_SINGLE,
        STRIPE_PRICE_FREE_COLLECTION: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
        STRIPE_PRICE_FIXED_MILESTONES: STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
        STRIPE_PRICE_RECURRING: STRIPE_FIXTURE_PRICE_RECURRING,
      }),
      async () => {
        called = true;
        return { url: CHECKOUT_URL };
      },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "stripe_checkout_not_configured" });
    expect(called).toBe(false);
  });

  it("uses fixture price ids only for a local development session", async () => {
    let priceId: string | undefined;
    const local = await post(
      { package: "single", immediate_service_requested: true },
      env({
        VAULT_ENV: "development",
        STRIPE_PRICE_SINGLE: STRIPE_FIXTURE_PRICE_SINGLE,
        STRIPE_PRICE_FREE_COLLECTION: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
        STRIPE_PRICE_FIXED_MILESTONES: STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
        STRIPE_PRICE_RECURRING: STRIPE_FIXTURE_PRICE_RECURRING,
      }),
      async (received) => {
        priceId = received.line_items?.[0]?.price as string;
        return { url: CHECKOUT_URL };
      },
    );
    const realLooking = await post(
      { package: "single", immediate_service_requested: true },
      env({ VAULT_ENV: "development" }),
      async () => ({ url: CHECKOUT_URL }),
    );

    expect(local.status).toBe(200);
    expect(priceId).toBe(STRIPE_FIXTURE_PRICE_SINGLE);
    expect(realLooking.status).toBe(503);
  });

  it("rejects production Checkout with a test secret key", async () => {
    let called = false;
    const response = await post(
      { package: "single", immediate_service_requested: true },
      env({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_test_letter_vault_not_a_real_key",
        STRIPE_PRICE_SINGLE: "price_1USxo0S2ZQXG53XXG0JrfcpE",
        STRIPE_PRICE_FREE_COLLECTION: "price_1USxokS2ZQXG53XXGnMAeYA9",
        STRIPE_PRICE_FIXED_MILESTONES: undefined,
        STRIPE_PRICE_RECURRING: undefined,
      }),
      async () => {
        called = true;
        return { url: CHECKOUT_URL };
      },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "stripe_checkout_not_configured" });
    expect(called).toBe(false);
  });

  it("creates a production session only with a live secret key and live public prices", async () => {
    let priceId: string | undefined;
    const response = await post(
      { package: "single", immediate_service_requested: true },
      env({
        VAULT_ENV: "production",
        STRIPE_SECRET_KEY: "sk_live_letter_vault_not_a_real_key",
        STRIPE_PRICE_SINGLE: "price_1USxo0S2ZQXG53XXG0JrfcpE",
        STRIPE_PRICE_FREE_COLLECTION: "price_1USxokS2ZQXG53XXGnMAeYA9",
        STRIPE_PRICE_FIXED_MILESTONES: undefined,
        STRIPE_PRICE_RECURRING: undefined,
        LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
      }),
      async (received) => {
        priceId = received.line_items?.[0]?.price as string;
        return { url: "https://checkout.stripe.com/c/pay/cs_live_letter_vault_fixture" };
      },
    );

    expect(response.status).toBe(200);
    expect(priceId).toBe("price_1USxo0S2ZQXG53XXG0JrfcpE");
    expect(await response.json()).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_live_letter_vault_fixture",
    });
  });

  it("does not create a session when two packages share one price id", async () => {
    let called = false;
    const response = await post(
      { package: "single", immediate_service_requested: true },
      env({ STRIPE_PRICE_FREE_COLLECTION: TEST_PRICE.single }),
      async () => {
        called = true;
        return { url: CHECKOUT_URL };
      },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "stripe_checkout_not_configured" });
    expect(called).toBe(false);
  });

  it("does not create a session when the configured price belongs to another package", async () => {
    let called = false;
    const response = await post(
      { package: "single", immediate_service_requested: true },
      env({ STRIPE_PRICE_SINGLE: STRIPE_FIXTURE_PRICE_FREE_COLLECTION }),
      async () => {
        called = true;
        return { url: CHECKOUT_URL };
      },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "stripe_checkout_not_configured" });
    expect(called).toBe(false);
  });

  it("builds only the fixed return pages and ignores a misleading site path", async () => {
    let params: Stripe.Checkout.SessionCreateParams | null = null;
    const response = await post({ package: "single", immediate_service_requested: true }, env(), async (received) => {
      params = received;
      return { url: CHECKOUT_URL };
    });
    const insecure = await post(
      { package: "single", immediate_service_requested: true },
      env({ LETTER_VAULT_UI_BASE_URL: "http://preview.example" }),
      async () => ({ url: CHECKOUT_URL }),
    );
    expect(response.status).toBe(200);
    expect(params!.success_url).toBe(SUCCESS_URL);
    expect(params!.cancel_url).toBe(CANCEL_URL);
    expect(params!.success_url).not.toContain("CHECKOUT_SESSION_ID");
    expect(params!.cancel_url).not.toContain("CHECKOUT_SESSION_ID");
    expect(insecure.status).toBe(503);
  });

  it("routes POST /v1/checkout/session and stays unconfigured without Stripe settings", async () => {
    const worker = (await import("../src/index")).default;
    const response = await worker.fetch(
      new Request("https://example.com/v1/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          package: "single",
          immediate_service_requested: true,
        }),
      }),
      { VAULT_ENV: "staging" },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "stripe_checkout_not_configured" });
  });
});
