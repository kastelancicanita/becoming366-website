import { describe, expect, it, vi } from "vitest";
import { collectStripeInvoiceFacts } from "../src/lib/stripe-invoice-facts";
import {
  STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
  STRIPE_FIXTURE_PRICE_SINGLE,
} from "../src/lib/stripe-price-catalog";

const SESSION_ID = "cs_test_a11YYufWQzNY63zpQ6QSNRQhkUpVph4WRmzW0zWJO2znZKdVujZ0N0S22u";

function euInput() {
  return {
    livemode: false,
    event_id: "evt_1TestInvoice01",
    package: {
      price_id: STRIPE_FIXTURE_PRICE_SINGLE,
      product_type: "SINGLE" as const,
      collection_mechanism: "SINGLE" as const,
      letters_allowed: 1,
    },
    session: {
      id: SESSION_ID,
      payment_intent: "pi_3InvoiceLetterVault01",
      currency: "eur",
      amount_subtotal: 490,
      amount_total: 490,
      total_details: { amount_tax: 86 },
      presentment_details: null,
      customer_details: {
        email: "buyer@example.com",
        name: "Buyer Example",
        tax_ids: [{ type: "eu_vat", value: "HR12345678901" }],
        address: {
          line1: "Ilica 1",
          line2: null,
          city: "Zagreb",
          state: null,
          postal_code: "10000",
          country: "HR",
        },
      },
    },
  };
}

describe("collectStripeInvoiceFacts", () => {
  it("records an EU buyer from Stripe fields without calculating VAT", () => {
    const result = collectStripeInvoiceFacts(euInput());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.facts).toMatchObject({
      checkout_session_id: SESSION_ID,
      payment_intent_id: "pi_3InvoiceLetterVault01",
      stripe_event_id: "evt_1TestInvoice01",
      livemode: false,
      price_id: STRIPE_FIXTURE_PRICE_SINGLE,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      letters_allowed: 1,
      catalog_unit_amount_cents: 490,
      customer: {
        email: "buyer@example.com",
        name: "Buyer Example",
        tax_ids: [{ type: "eu_vat", value: "HR12345678901" }],
        address: {
          line1: "Ilica 1",
          city: "Zagreb",
          postal_code: "10000",
          country: "HR",
        },
      },
      integration: {
        currency: "eur",
        amount_subtotal: 490,
        amount_total: 490,
        amount_tax: 86,
      },
      presentment: null,
      fiscal: { suitable_as_croatian_fiscal_invoice: false },
    });
    expect(result.facts.gaps.map((gap) => gap.code)).toEqual(["stripe_not_a_fiscal_invoice"]);
    expect(result.facts).not.toHaveProperty("vat_rate");
    expect(result.facts).not.toHaveProperty("fx_rate");
    expect(result.facts.integration).not.toHaveProperty("amount_net");
  });

  it("keeps a US Adaptive Pricing presentment separate from the EUR amount", () => {
    const input = euInput();
    input.package = {
      price_id: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      letters_allowed: 5,
    };
    input.session.currency = "EUR";
    input.session.amount_subtotal = 1290;
    input.session.amount_total = 1290;
    input.session.total_details = { amount_tax: 0 };
    input.session.presentment_details = {
      presentment_amount: 1498,
      presentment_currency: "usd",
    };
    input.session.customer_details = {
      email: "buyer@example.com",
      name: "Buyer Example",
      tax_ids: [],
      address: {
        line1: "1 Market Street",
        city: "San Francisco",
        state: "CA",
        postal_code: "94105",
        country: "US",
      },
    };

    const result = collectStripeInvoiceFacts(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.facts.integration).toEqual({
      currency: "eur",
      amount_subtotal: 1290,
      amount_total: 1290,
      amount_tax: 0,
    });
    expect(result.facts.presentment).toEqual({ currency: "usd", amount: 1498 });
    expect(result.facts.letters_allowed).toBe(5);
    expect(result.facts.collection_mechanism).toBe("FREE_COLLECTION");
    expect(result.facts.customer.tax_ids).toEqual([]);
    expect(result.facts.gaps.map((gap) => gap.code)).toEqual([
      "stripe_not_a_fiscal_invoice",
      "presentment_not_converted",
    ]);
    expect(JSON.stringify(result.facts)).not.toContain("1498 /");
  });

  it("leaves a missing name and address unknown", () => {
    const input = euInput();
    input.session.customer_details = { email: "buyer@example.com" };

    const result = collectStripeInvoiceFacts(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.facts.customer.name).toBeNull();
    expect(result.facts.customer.address).toBeNull();
    expect(result.facts.customer.email).toBe("buyer@example.com");
    expect(result.facts.gaps.map((gap) => gap.code)).toEqual([
      "stripe_not_a_fiscal_invoice",
      "customer_name_missing",
      "billing_address_missing",
      "billing_country_missing",
    ]);
  });

  it("does not turn an absent tax amount into zero", () => {
    const input = euInput();
    delete (input.session as { total_details?: unknown }).total_details;

    const result = collectStripeInvoiceFacts(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.facts.integration.amount_tax).toBeNull();
    expect(result.facts.integration.amount_tax).not.toBe(0);
    expect(result.facts.gaps.map((gap) => gap.code)).toContain("stripe_tax_amount_unknown");
  });

  it("rejects invalid amounts and a non-EUR integration currency", () => {
    const fractional = euInput();
    fractional.session.amount_total = 4.9 as unknown as number;
    expect(collectStripeInvoiceFacts(fractional)).toEqual({
      ok: false,
      reason: "stripe_invoice_amounts_invalid",
    });

    const taxAsText = euInput();
    taxAsText.session.total_details = { amount_tax: "0" as unknown as number };
    expect(collectStripeInvoiceFacts(taxAsText)).toEqual({
      ok: false,
      reason: "stripe_invoice_amounts_invalid",
    });

    const dollars = euInput();
    dollars.session.currency = "usd";
    dollars.session.amount_total = 490;
    expect(collectStripeInvoiceFacts(dollars)).toEqual({
      ok: false,
      reason: "stripe_invoice_currency_invalid",
    });

    const presentmentOnly = euInput();
    presentmentOnly.session.presentment_details = {
      presentment_currency: "usd",
    } as unknown as null;
    expect(collectStripeInvoiceFacts(presentmentOnly)).toEqual({
      ok: false,
      reason: "stripe_invoice_presentment_invalid",
    });
  });

  it("does not copy card data or write a log", () => {
    const input = euInput();
    const withCard = {
      ...input,
      session: {
        ...input.session,
        payment_method_details: { card: { number: "4242424242424242", cvc: "314" } },
        payment_intent: {
          id: "pi_3InvoiceLetterVault01",
          charges: { data: [{ payment_method_details: { card: { last4: "4242" } } }] },
        },
      },
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = collectStripeInvoiceFacts(withCard);
    const serialized = JSON.stringify(result);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.facts.payment_intent_id).toBe("pi_3InvoiceLetterVault01");
    expect(serialized).not.toContain("4242424242424242");
    expect(serialized).not.toContain("4242");
    expect(serialized).not.toContain("314");
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    log.mockRestore();
    error.mockRestore();
  });
});
