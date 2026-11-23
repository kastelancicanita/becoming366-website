import type { VaultEnvironment } from "../env";
import {
  prepareStripeCheckoutAccessIdentity,
  STRIPE_CHECKOUT_SOURCE,
} from "./stripe-checkout-identity";
import {
  isFixtureStripePriceId,
  mapStripePriceToLetterVaultProduct,
  type StripeCatalogProduct,
  type StripePriceCatalog,
} from "./stripe-price-catalog";

/**
 * Decides whether an already parsed Checkout event may later issue access.
 * It does not verify a webhook signature, call Stripe, write a database row,
 * send email, or issue an entitlement.
 *
 * Since the 2025-03-31 Checkout change, amount_total and currency stay in the
 * integration currency. presentment_details is the amount shown in the
 * customer's local currency. Those minor units are not EUR cents and are not
 * converted here. A session whose integration currency is not EUR is rejected.
 */

const PAID_EVENT_TYPES = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
] as const;

export type StripeCheckoutPaidEventType = (typeof PAID_EVENT_TYPES)[number];

export type StripeCheckoutPaymentReason =
  | "stripe_event_not_supported"
  | "stripe_payment_not_paid"
  | "stripe_environment_mismatch"
  | "stripe_checkout_session_id_invalid"
  | "stripe_checkout_details_incomplete"
  | "stripe_line_item_not_singular"
  | "stripe_checkout_not_one_time"
  | "stripe_price_not_one_time"
  | "stripe_price_tax_behavior_mismatch"
  | "stripe_price_id_unknown"
  | "stripe_integration_currency_not_eur"
  | "stripe_presentment_details_incomplete"
  | "stripe_paid_amount_mismatch";

export type StripeCheckoutPresentment = {
  currency: string;
  amount: number;
};

export type StripeCheckoutPaymentResult =
  | {
      eligible: false;
      reason: StripeCheckoutPaymentReason;
    }
  | {
      eligible: true;
      environment: VaultEnvironment;
      event_type: StripeCheckoutPaidEventType;
      livemode: boolean;
      checkout_session_id: string;
      source: typeof STRIPE_CHECKOUT_SOURCE;
      external_order_ref: string;
      welcome_idempotency_key: string;
      price_id: string;
      product_type: StripeCatalogProduct["product_type"];
      collection_mechanism: StripeCatalogProduct["collection_mechanism"];
      letters_allowed: StripeCatalogProduct["letters_allowed"];
      currency: "eur";
      unit_amount_cents: StripeCatalogProduct["unit_amount_cents"];
      tax_behavior: "inclusive";
      price_type: "one_time";
      paid_currency: "eur";
      paid_amount_cents: number;
      presentment: StripeCheckoutPresentment | null;
    };

type PriceObject = {
  id?: unknown;
  currency?: unknown;
  unit_amount?: unknown;
  type?: unknown;
  tax_behavior?: unknown;
  recurring?: unknown;
  custom_unit_amount?: unknown;
};

type LineItem = {
  quantity?: unknown;
  price?: unknown;
  amount_subtotal?: unknown;
  amount_total?: unknown;
  amount_discount?: unknown;
  currency?: unknown;
};

export type StripeCheckoutPaymentInput = {
  environment: string;
  event_type: string;
  livemode: unknown;
  session: {
    id?: unknown;
    mode?: unknown;
    payment_status?: unknown;
    currency?: unknown;
    amount_subtotal?: unknown;
    amount_total?: unknown;
    presentment_details?: unknown;
    line_items?: unknown;
    metadata?: unknown;
  };
};

function reject(reason: StripeCheckoutPaymentReason): StripeCheckoutPaymentResult {
  return { eligible: false, reason };
}

function isVaultEnvironment(value: string): value is VaultEnvironment {
  return value === "production" || value === "staging" || value === "development";
}

function isPaidEventType(value: string): value is StripeCheckoutPaidEventType {
  return (PAID_EVENT_TYPES as readonly string[]).includes(value);
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function currencyCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toLowerCase();
  return /^[a-z]{3}$/.test(code) ? code : null;
}

function presentmentFromSession(
  value: unknown,
): { ok: true; presentment: StripeCheckoutPresentment | null } | { ok: false } {
  if (value == null) return { ok: true, presentment: null };
  if (typeof value !== "object") return { ok: false };
  const details = value as { presentment_amount?: unknown; presentment_currency?: unknown };
  const currency = currencyCode(details.presentment_currency);
  if (!currency || !isSafeInteger(details.presentment_amount) || details.presentment_amount < 1) {
    return { ok: false };
  }
  return { ok: true, presentment: { currency, amount: details.presentment_amount } };
}

function singleLineItem(
  lineItems: unknown,
): { ok: true; item: LineItem } | { ok: false; reason: StripeCheckoutPaymentReason } {
  if (lineItems == null || typeof lineItems !== "object") {
    return { ok: false, reason: "stripe_checkout_details_incomplete" };
  }
  const data = (lineItems as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    return { ok: false, reason: "stripe_checkout_details_incomplete" };
  }
  if (data.length !== 1 || data[0] == null || typeof data[0] !== "object") {
    return { ok: false, reason: "stripe_line_item_not_singular" };
  }
  return { ok: true, item: data[0] as LineItem };
}

export function assessStripeCheckoutPayment(
  input: StripeCheckoutPaymentInput,
  catalog?: StripePriceCatalog,
): StripeCheckoutPaymentResult {
  if (!isPaidEventType(input.event_type)) {
    return reject("stripe_event_not_supported");
  }
  if (input.session.payment_status !== "paid") {
    return reject("stripe_payment_not_paid");
  }
  if (!isVaultEnvironment(input.environment) || typeof input.livemode !== "boolean") {
    return reject("stripe_environment_mismatch");
  }
  if (typeof input.session.id !== "string") {
    return reject("stripe_checkout_session_id_invalid");
  }

  let identity: ReturnType<typeof prepareStripeCheckoutAccessIdentity>;
  try {
    identity = prepareStripeCheckoutAccessIdentity(input.session.id);
  } catch (err) {
    if (err instanceof Error && err.message === "stripe_checkout_session_id_invalid") {
      return reject("stripe_checkout_session_id_invalid");
    }
    throw err;
  }

  const liveId = input.session.id.startsWith("cs_live_");
  const testId = input.session.id.startsWith("cs_test_");
  const environmentMatches =
    input.environment === "production" ? input.livemode && liveId : !input.livemode && testId;
  if (!environmentMatches) {
    return reject("stripe_environment_mismatch");
  }

  if (input.session.mode == null) {
    return reject("stripe_checkout_details_incomplete");
  }
  if (input.session.mode !== "payment") {
    return reject("stripe_checkout_not_one_time");
  }

  const line = singleLineItem(input.session.line_items);
  if (!line.ok) return reject(line.reason);
  if (line.item.quantity !== 1) {
    return reject("stripe_line_item_not_singular");
  }

  const price = line.item.price;
  if (price == null || typeof price !== "object") {
    return reject("stripe_checkout_details_incomplete");
  }
  const priceObject = price as PriceObject;
  if (typeof priceObject.id !== "string" || priceObject.id.trim() === "") {
    return reject("stripe_checkout_details_incomplete");
  }
  if (priceObject.type == null || priceObject.tax_behavior == null || priceObject.unit_amount == null) {
    return reject("stripe_checkout_details_incomplete");
  }
  if (priceObject.type !== "one_time" || priceObject.recurring != null) {
    return reject("stripe_price_not_one_time");
  }
  if (priceObject.custom_unit_amount != null) {
    return reject("stripe_paid_amount_mismatch");
  }
  if (priceObject.tax_behavior !== "inclusive") {
    return reject("stripe_price_tax_behavior_mismatch");
  }

  if (input.environment !== "development" && isFixtureStripePriceId(priceObject.id)) {
    return reject("stripe_price_id_unknown");
  }
  const activeCatalog = catalog ?? (input.environment === "development" ? undefined : null);
  if (activeCatalog === null) {
    return reject("stripe_price_id_unknown");
  }

  let product: StripeCatalogProduct;
  try {
    product = mapStripePriceToLetterVaultProduct(priceObject.id, activeCatalog);
  } catch (err) {
    if (err instanceof Error && err.message === "stripe_price_id_unknown") {
      return reject("stripe_price_id_unknown");
    }
    throw err;
  }

  const integrationCurrency = currencyCode(input.session.currency);
  const priceCurrency = currencyCode(priceObject.currency);
  const lineCurrency = currencyCode(line.item.currency);
  if (integrationCurrency == null || priceCurrency == null || lineCurrency == null) {
    return reject("stripe_checkout_details_incomplete");
  }
  if (integrationCurrency !== "eur" || priceCurrency !== "eur" || lineCurrency !== "eur") {
    return reject("stripe_integration_currency_not_eur");
  }

  const presentment = presentmentFromSession(input.session.presentment_details);
  if (!presentment.ok) {
    return reject("stripe_presentment_details_incomplete");
  }

  const expected = product.unit_amount_cents;
  const amounts = [
    input.session.amount_subtotal,
    input.session.amount_total,
    priceObject.unit_amount,
    line.item.amount_subtotal,
    line.item.amount_total,
  ];
  if (amounts.some((amount) => !isSafeInteger(amount))) {
    return reject("stripe_checkout_details_incomplete");
  }
  if (!isSafeInteger(line.item.amount_discount)) {
    return reject("stripe_checkout_details_incomplete");
  }
  if (
    amounts.some((amount) => amount !== expected) ||
    line.item.amount_discount !== 0 ||
    (presentment.presentment?.currency === "eur" && presentment.presentment.amount !== expected)
  ) {
    return reject("stripe_paid_amount_mismatch");
  }

  return {
    eligible: true,
    environment: input.environment,
    event_type: input.event_type,
    livemode: input.livemode,
    checkout_session_id: input.session.id,
    source: identity.source,
    external_order_ref: identity.external_order_ref,
    welcome_idempotency_key: identity.welcome_idempotency_key,
    price_id: priceObject.id,
    product_type: product.product_type,
    collection_mechanism: product.collection_mechanism,
    letters_allowed: product.letters_allowed,
    currency: product.currency,
    unit_amount_cents: product.unit_amount_cents,
    tax_behavior: product.tax_behavior,
    price_type: product.price_type,
    paid_currency: "eur",
    paid_amount_cents: expected,
    presentment: presentment.presentment,
  };
}
