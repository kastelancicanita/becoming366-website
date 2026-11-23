import {
  mapStripePriceToLetterVaultProduct,
  type StripeCatalogProduct,
} from "./stripe-price-catalog";

/**
 * Structures an already parsed Checkout Session for a later manual Solo invoice.
 * It does not calculate VAT or an exchange rate, write a database row, call
 * Stripe, or send anything to Solo.
 *
 * Missing values stay null. A reported zero stays zero.
 * Stripe amounts are copied, not treated as a Croatian fiscal invoice.
 */

export type StripeInvoiceGapCode =
  | "stripe_not_a_fiscal_invoice"
  | "customer_email_missing"
  | "customer_name_missing"
  | "billing_address_missing"
  | "billing_country_missing"
  | "billing_address_incomplete"
  | "stripe_tax_amount_unknown"
  | "stripe_tax_id_unreadable"
  | "payment_intent_id_missing"
  | "stripe_event_id_unusable"
  | "presentment_not_converted"
  | "stripe_reported_amounts_differ"
  | "stripe_amount_differs_from_locked_price";

export type StripeInvoiceGap = {
  code: StripeInvoiceGapCode;
  needed: string;
};

export type StripeInvoiceFactsResult =
  | {
      ok: false;
      reason:
        | "stripe_invoice_session_incomplete"
        | "stripe_invoice_livemode_invalid"
        | "stripe_invoice_currency_invalid"
        | "stripe_invoice_amounts_invalid"
        | "stripe_invoice_presentment_invalid"
        | "stripe_invoice_package_mismatch"
        | "stripe_price_id_unknown";
    }
  | {
      ok: true;
      facts: StripeInvoiceFacts;
    };

export type StripeInvoiceFacts = {
  checkout_session_id: string;
  payment_intent_id: string | null;
  stripe_event_id: string | null;
  livemode: boolean;
  price_id: string;
  product_type: StripeCatalogProduct["product_type"];
  collection_mechanism: StripeCatalogProduct["collection_mechanism"];
  letters_allowed: StripeCatalogProduct["letters_allowed"];
  catalog_unit_amount_cents: StripeCatalogProduct["unit_amount_cents"];
  customer: {
    email: string | null;
    name: string | null;
    tax_ids: Array<{ type: string; value: string }> | null;
    address: StripeInvoiceAddress | null;
  };
  integration: {
    currency: "eur";
    amount_subtotal: number;
    amount_total: number;
    amount_tax: number | null;
  };
  presentment: { currency: string; amount: number } | null;
  fiscal: {
    suitable_as_croatian_fiscal_invoice: false;
    stripe_amounts_are_reported_not_calculated: true;
  };
  gaps: StripeInvoiceGap[];
};

export type StripeInvoiceAddress = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
};

export type StripeInvoiceFactsInput = {
  livemode: unknown;
  event_id?: unknown;
  package: {
    price_id: string;
    product_type: StripeCatalogProduct["product_type"];
    collection_mechanism: StripeCatalogProduct["collection_mechanism"];
    letters_allowed: number;
  };
  session: {
    id?: unknown;
    payment_intent?: unknown;
    currency?: unknown;
    amount_subtotal?: unknown;
    amount_total?: unknown;
    total_details?: unknown;
    presentment_details?: unknown;
    customer_details?: unknown;
  };
};

const FISCAL_GAP: StripeInvoiceGap = {
  code: "stripe_not_a_fiscal_invoice",
  needed:
    "Issue the invoice in Solo. These Stripe figures are not a fiscal invoice: they still need the seller's VAT decision, an invoice number, and fiscalization.",
};

function fail(
  reason: Extract<StripeInvoiceFactsResult, { ok: false }>["reason"],
): StripeInvoiceFactsResult {
  return { ok: false, reason };
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function currencyCode(value: unknown): string | null {
  const code = text(value)?.toLowerCase() ?? null;
  return code && /^[a-z]{3}$/.test(code) ? code : null;
}

function countryCode(value: unknown): string | null {
  const code = text(value)?.toUpperCase() ?? null;
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

function paymentIntentId(value: unknown): string | null {
  const candidate =
    typeof value === "string" ? value : value != null && typeof value === "object"
      ? (value as { id?: unknown }).id
      : null;
  return typeof candidate === "string" && /^pi_(test|live)_[A-Za-z0-9]+$/.test(candidate)
    ? candidate
    : null;
}

function eventId(value: unknown): string | null {
  return typeof value === "string" && /^evt_[A-Za-z0-9]+$/.test(value) ? value : null;
}

function customerEmail(value: unknown): string | null {
  const email = text(value);
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function taxIds(
  value: unknown,
): { ids: Array<{ type: string; value: string }> | null; unreadable: boolean } {
  if (value == null) return { ids: null, unreadable: false };
  if (!Array.isArray(value)) return { ids: null, unreadable: true };
  const ids: Array<{ type: string; value: string }> = [];
  let unreadable = false;
  for (const entry of value) {
    if (entry == null || typeof entry !== "object") {
      unreadable = true;
      continue;
    }
    const type = text((entry as { type?: unknown }).type);
    const idValue = text((entry as { value?: unknown }).value);
    if (!type || !idValue) {
      unreadable = true;
      continue;
    }
    ids.push({ type, value: idValue });
  }
  return { ids, unreadable };
}

function addressFrom(value: unknown): StripeInvoiceAddress | null {
  if (value == null || typeof value !== "object") return null;
  const address = value as Record<string, unknown>;
  return {
    line1: text(address.line1),
    line2: text(address.line2),
    city: text(address.city),
    state: text(address.state),
    postal_code: text(address.postal_code),
    country: countryCode(address.country),
  };
}

export function collectStripeInvoiceFacts(
  input: StripeInvoiceFactsInput,
): StripeInvoiceFactsResult {
  if (typeof input.livemode !== "boolean") {
    return fail("stripe_invoice_livemode_invalid");
  }
  const checkoutSessionId = text(input.session.id);
  if (!checkoutSessionId || checkoutSessionId !== input.session.id) {
    return fail("stripe_invoice_session_incomplete");
  }

  let catalog: StripeCatalogProduct;
  try {
    catalog = mapStripePriceToLetterVaultProduct(input.package.price_id);
  } catch (err) {
    if (err instanceof Error && err.message === "stripe_price_id_unknown") {
      return fail("stripe_price_id_unknown");
    }
    throw err;
  }
  if (
    input.package.product_type !== catalog.product_type ||
    input.package.collection_mechanism !== catalog.collection_mechanism ||
    input.package.letters_allowed !== catalog.letters_allowed
  ) {
    return fail("stripe_invoice_package_mismatch");
  }

  const currency = currencyCode(input.session.currency);
  if (currency == null) return fail("stripe_invoice_currency_invalid");
  if (currency !== "eur") return fail("stripe_invoice_currency_invalid");

  const amountSubtotal = input.session.amount_subtotal;
  const amountTotal = input.session.amount_total;
  if (!isSafeInteger(amountSubtotal) || amountSubtotal < 1) {
    return fail("stripe_invoice_amounts_invalid");
  }
  if (!isSafeInteger(amountTotal) || amountTotal < 1) {
    return fail("stripe_invoice_amounts_invalid");
  }

  let amountTax: number | null = null;
  if (input.session.total_details != null) {
    if (typeof input.session.total_details !== "object") {
      return fail("stripe_invoice_amounts_invalid");
    }
    const reportedTax = (input.session.total_details as { amount_tax?: unknown }).amount_tax;
    if (reportedTax != null) {
      if (!isSafeInteger(reportedTax) || reportedTax < 0) {
        return fail("stripe_invoice_amounts_invalid");
      }
      amountTax = reportedTax;
    }
  }

  let presentment: { currency: string; amount: number } | null = null;
  if (input.session.presentment_details != null) {
    if (typeof input.session.presentment_details !== "object") {
      return fail("stripe_invoice_presentment_invalid");
    }
    const details = input.session.presentment_details as {
      presentment_currency?: unknown;
      presentment_amount?: unknown;
    };
    const presentmentCurrency = currencyCode(details.presentment_currency);
    if (
      !presentmentCurrency ||
      !isSafeInteger(details.presentment_amount) ||
      details.presentment_amount < 1
    ) {
      return fail("stripe_invoice_presentment_invalid");
    }
    presentment = { currency: presentmentCurrency, amount: details.presentment_amount };
  }

  const customer =
    input.session.customer_details != null && typeof input.session.customer_details === "object"
      ? (input.session.customer_details as Record<string, unknown>)
      : null;
  const email = customer ? customerEmail(customer.email) : null;
  const name = customer ? text(customer.name) : null;
  const address = customer ? addressFrom(customer.address) : null;
  const taxes = customer ? taxIds(customer.tax_ids) : { ids: null, unreadable: false };

  const gaps: StripeInvoiceGap[] = [FISCAL_GAP];
  if (!email) {
    gaps.push({
      code: "customer_email_missing",
      needed: "Collect customer_details.email from the Checkout Session. Do not copy it from metadata.",
    });
  }
  if (!name) {
    gaps.push({
      code: "customer_name_missing",
      needed: "Collect customer_details.name. Do not substitute the email address.",
    });
  }
  if (!address) {
    gaps.push({
      code: "billing_address_missing",
      needed: "Collect customer_details.address before entering the buyer on the Solo invoice.",
    });
    gaps.push({
      code: "billing_country_missing",
      needed:
        "Collect customer_details.address.country. It is needed to decide the VAT treatment, which this function does not calculate.",
    });
  } else {
    if (!address.country) {
      gaps.push({
        code: "billing_country_missing",
        needed:
          "Collect a two-letter customer_details.address.country. A city or free-text country is not a substitute.",
      });
    }
    if (!address.line1 || !address.city || !address.postal_code) {
      gaps.push({
        code: "billing_address_incomplete",
        needed: "Collect line1, city, and postal_code from customer_details.address.",
      });
    }
  }
  if (amountTax == null) {
    gaps.push({
      code: "stripe_tax_amount_unknown",
      needed:
        "Retrieve total_details.amount_tax from the Checkout Session. Do not substitute zero and do not calculate VAT.",
    });
  }
  if (taxes.unreadable) {
    gaps.push({
      code: "stripe_tax_id_unreadable",
      needed: "Retrieve customer_details.tax_ids as type and value pairs. Do not invent a tax number.",
    });
  }
  const paymentId = paymentIntentId(input.session.payment_intent);
  if (!paymentId) {
    gaps.push({
      code: "payment_intent_id_missing",
      needed:
        "Retrieve the Checkout Session payment_intent id for reconciliation. Do not store card details.",
    });
  }
  if (input.event_id != null && eventId(input.event_id) == null) {
    gaps.push({
      code: "stripe_event_id_unusable",
      needed: "Pass the Stripe event id (evt_…). A missing id can stay unknown; an unreadable one is not stored.",
    });
  }
  if (presentment && presentment.currency !== "eur") {
    gaps.push({
      code: "presentment_not_converted",
      needed:
        "The presentment amount is what the customer saw in local currency. Do not convert it to EUR and do not enter it as the Solo tax base.",
    });
  }
  if (amountSubtotal !== amountTotal) {
    gaps.push({
      code: "stripe_reported_amounts_differ",
      needed:
        "Stripe reported different amount_subtotal and amount_total. Copy them as reported; do not derive a VAT base from the difference.",
    });
  }
  if (amountTotal !== catalog.unit_amount_cents) {
    gaps.push({
      code: "stripe_amount_differs_from_locked_price",
      needed:
        "Stripe amount_total differs from the locked EUR package. Do not replace either figure. A person must reconcile them before Solo.",
    });
  }

  return {
    ok: true,
    facts: {
      checkout_session_id: checkoutSessionId,
      payment_intent_id: paymentId,
      stripe_event_id: eventId(input.event_id),
      livemode: input.livemode,
      price_id: input.package.price_id,
      product_type: catalog.product_type,
      collection_mechanism: catalog.collection_mechanism,
      letters_allowed: catalog.letters_allowed,
      catalog_unit_amount_cents: catalog.unit_amount_cents,
      customer: {
        email,
        name,
        tax_ids: taxes.ids,
        address,
      },
      integration: {
        currency: "eur",
        amount_subtotal: amountSubtotal,
        amount_total: amountTotal,
        amount_tax: amountTax,
      },
      presentment,
      fiscal: {
        suitable_as_croatian_fiscal_invoice: false,
        stripe_amounts_are_reported_not_calculated: true,
      },
      gaps,
    },
  };
}
