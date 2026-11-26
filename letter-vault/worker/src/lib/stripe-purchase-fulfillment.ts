import { STRIPE_CHECKOUT_SOURCE } from "./stripe-checkout-identity";
import type { StripeCheckoutPaymentResult } from "./stripe-checkout-payment";
import {
  stripeAccessRecoveryIdempotencyKey,
  welcomeEmailIdempotencyKey,
} from "./idempotency-keys";
import { mapStripePriceToLetterVaultProduct, type StripePriceCatalog } from "./stripe-price-catalog";

/**
 * Resumable fulfillment for one verified paid Checkout Session.
 *
 * Each store call is its own database commit. A later call re-reads those
 * rows. Unique keys stop a second purchase, event, or entitlement.
 * The access code exists only in the process that inserted the entitlement.
 * A retry that finds the row does not mint another code.
 * Success requires the welcome email, or the access-recovery notice, to be
 * recorded as sent or delivered. A send call by itself is not enough.
 */

export type VerifiedStripePayment = Extract<StripeCheckoutPaymentResult, { eligible: true }>;

export type StripePurchaseRow = {
  id: string;
  checkout_session_id: string;
  processing_status: "received" | "fulfilled" | "failed";
  entitlement_id: string | null;
  price_id: string;
  product_type: string;
  collection_mechanism: string;
  letters_allowed: number;
  customer_email: string | null;
};

export type StripeEntitlementRow = {
  id: string;
  purchaser_email: string;
  product_type: string;
  collection_mechanism: string | null;
  letters_allowed: number;
};

export type StripeFulfillmentStore = {
  insertPurchase(row: {
    checkout_session_id: string;
    livemode: boolean;
    price_id: string;
    product_type: string;
    collection_mechanism: string;
    letters_allowed: number;
    amount_subtotal: number;
    amount_total: number;
    amount_tax: number | null;
    presentment_currency: string | null;
    presentment_amount: number | null;
    customer_email: string;
    event_type: string;
  }): Promise<{ ok: true; purchase: StripePurchaseRow } | { ok: false; reason: "duplicate" }>;
  getPurchase(checkoutSessionId: string): Promise<StripePurchaseRow | null>;
  insertEvent(row: {
    stripe_event_id: string;
    purchase_id: string;
    event_type: string;
  }): Promise<{ ok: true } | { ok: false; reason: "duplicate" }>;
  markEventFulfilled(stripeEventId: string): Promise<void>;
  insertEntitlement(row: {
    purchaser_email: string;
    external_order_ref: string;
    access_code_hash: string;
    letters_allowed: number;
    product_type: string;
    collection_mechanism: string;
  }): Promise<{ ok: true; entitlement: StripeEntitlementRow } | { ok: false; reason: "duplicate" }>;
  getEntitlement(externalOrderRef: string): Promise<StripeEntitlementRow | null>;
  linkAndFulfill(checkoutSessionId: string, entitlementId: string): Promise<"fulfilled" | "already_fulfilled">;
};

/** Outbound states this flow can act on. Bounces and complaints count as failed. */
export type StripeNoticeStatus = "queued" | "sending" | "sent" | "delivered" | "failed";

export type StripeWelcomeSend = (input: {
  entitlementId: string;
  purchaserEmail: string;
  accessCode: string;
  idempotencyKey: string;
  emailLocale?: "en" | "hr";
}) => Promise<"sent" | "failed" | "skipped">;

export type StripeAccessRecoverySend = (input: {
  entitlementId: string;
  purchaserEmail: string;
  idempotencyKey: string;
  emailLocale?: "en" | "hr";
}) => Promise<StripeNoticeStatus>;

export type StripeFulfillmentInput = {
  payment: VerifiedStripePayment;
  event_id: string;
  purchaser_email: string;
  price_catalog?: StripePriceCatalog;
  /** Purchaser UI language from checkout metadata / Stripe locale. */
  email_locale?: "en" | "hr";
  /**
   * When an affiliate code must be recorded, leave the webhook event received
   * until that write succeeds. The caller marks it fulfilled afterwards.
   */
  deferEventFulfillment?: boolean;
};

export type StripeFulfillmentResult =
  | {
      ok: true;
      outcome: "fulfilled" | "already_fulfilled";
      entitlement_id: string;
      checkout_session_id: string;
      welcome_email: StripeNoticeStatus | "skipped";
      recovery_email: StripeNoticeStatus | "not_needed";
      access_code_in_response: false;
    }
  | {
      ok: false;
      reason:
        | "stripe_fulfillment_not_paid"
        | "stripe_fulfillment_email_missing"
        | "stripe_fulfillment_package_mismatch"
        | "stripe_fulfillment_identity_mismatch"
        | "stripe_fulfillment_entitlement_unreadable";
    }
  | {
      ok: false;
      reason: "stripe_fulfillment_notice_unrecorded";
      entitlement_id: string;
      checkout_session_id: string;
      welcome_email: StripeNoticeStatus | "skipped";
      recovery_email: StripeNoticeStatus;
    };

const EVENT_ID = /^evt_[A-Za-z0-9]+$/;

function failed(
  reason:
    | "stripe_fulfillment_not_paid"
    | "stripe_fulfillment_email_missing"
    | "stripe_fulfillment_package_mismatch"
    | "stripe_fulfillment_identity_mismatch"
    | "stripe_fulfillment_entitlement_unreadable",
): StripeFulfillmentResult {
  return { ok: false, reason };
}

function noticeDelivered(status: StripeNoticeStatus | null): boolean {
  return status === "sent" || status === "delivered";
}

function delivered(input: {
  outcome: "fulfilled" | "already_fulfilled";
  entitlementId: string;
  checkoutSessionId: string;
  welcome: StripeNoticeStatus | "skipped";
  recovery: StripeNoticeStatus | "not_needed";
}): StripeFulfillmentResult {
  return {
    ok: true,
    outcome: input.outcome,
    entitlement_id: input.entitlementId,
    checkout_session_id: input.checkoutSessionId,
    welcome_email: input.welcome,
    recovery_email: input.recovery,
    access_code_in_response: false,
  };
}

function samePackage(
  row: {
    product_type: string;
    collection_mechanism: string | null;
    letters_allowed: number;
  },
  expected: { product_type: string; collection_mechanism: string; letters_allowed: number },
): boolean {
  return (
    row.product_type === expected.product_type &&
    row.collection_mechanism === expected.collection_mechanism &&
    row.letters_allowed === expected.letters_allowed
  );
}

export async function fulfillStripePurchase(
  deps: {
    store: StripeFulfillmentStore;
    createAccessCode: () => string;
    hashAccessCode: (accessCode: string) => Promise<string>;
    sendWelcome: StripeWelcomeSend;
    readNotice: (idempotencyKey: string) => Promise<StripeNoticeStatus | null>;
    sendAccessRecovery: StripeAccessRecoverySend;
  },
  input: StripeFulfillmentInput,
): Promise<StripeFulfillmentResult> {
  const payment = input.payment;
  if (!payment.eligible || payment.source !== STRIPE_CHECKOUT_SOURCE) {
    return failed("stripe_fulfillment_not_paid");
  }

  const purchaserEmail = input.purchaser_email.trim().toLowerCase();
  if (!purchaserEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchaserEmail)) {
    return failed("stripe_fulfillment_email_missing");
  }
  if (!EVENT_ID.test(input.event_id)) {
    return failed("stripe_fulfillment_identity_mismatch");
  }

  let catalog;
  try {
    catalog = mapStripePriceToLetterVaultProduct(payment.price_id, input.price_catalog);
  } catch (err) {
    if (err instanceof Error && err.message === "stripe_price_id_unknown") {
      return failed("stripe_fulfillment_package_mismatch");
    }
    throw err;
  }

  const welcomeKey = welcomeEmailIdempotencyKey(STRIPE_CHECKOUT_SOURCE, payment.checkout_session_id);
  if (
    payment.external_order_ref !== payment.checkout_session_id ||
    payment.welcome_idempotency_key !== welcomeKey ||
    payment.product_type !== catalog.product_type ||
    payment.collection_mechanism !== catalog.collection_mechanism ||
    payment.letters_allowed !== catalog.letters_allowed ||
    payment.paid_amount_cents !== catalog.unit_amount_cents ||
    payment.currency !== "eur" ||
    payment.paid_currency !== "eur"
  ) {
    return failed("stripe_fulfillment_package_mismatch");
  }

  const insertedPurchase = await deps.store.insertPurchase({
    checkout_session_id: payment.checkout_session_id,
    livemode: payment.livemode,
    price_id: payment.price_id,
    product_type: catalog.product_type,
    collection_mechanism: catalog.collection_mechanism,
    letters_allowed: catalog.letters_allowed,
    amount_subtotal: catalog.unit_amount_cents,
    amount_total: payment.paid_amount_cents,
    amount_tax: null,
    presentment_currency: payment.presentment?.currency ?? null,
    presentment_amount: payment.presentment?.amount ?? null,
    customer_email: purchaserEmail,
    event_type: payment.event_type,
  });
  const purchase = insertedPurchase.ok
    ? insertedPurchase.purchase
    : await deps.store.getPurchase(payment.checkout_session_id);
  if (!purchase) return failed("stripe_fulfillment_entitlement_unreadable");
  if (!samePackage(purchase, catalog) || purchase.price_id !== payment.price_id) {
    return failed("stripe_fulfillment_package_mismatch");
  }

  if (purchase.processing_status === "fulfilled" && purchase.entitlement_id) {
    await deps.store.insertEvent({
      stripe_event_id: input.event_id,
      purchase_id: purchase.id,
      event_type: payment.event_type,
    });
    return settleCustomerNotice(deps, {
      outcome: "already_fulfilled",
      entitlementId: purchase.entitlement_id,
      checkoutSessionId: payment.checkout_session_id,
      purchaserEmail,
      eventId: input.event_id,
      welcomeKey,
      welcomeAttempt: "skipped",
      emailLocale: input.email_locale,
      deferEventFulfillment: input.deferEventFulfillment === true,
    });
  }

  await deps.store.insertEvent({
    stripe_event_id: input.event_id,
    purchase_id: purchase.id,
    event_type: payment.event_type,
  });

  let entitlement = await deps.store.getEntitlement(payment.checkout_session_id);
  let holder = false;
  let accessCode: string | null = null;
  if (!entitlement) {
    accessCode = deps.createAccessCode();
    const accessCodeHash = await deps.hashAccessCode(accessCode);
    const insertedEntitlement = await deps.store.insertEntitlement({
      purchaser_email: purchaserEmail,
      external_order_ref: payment.checkout_session_id,
      access_code_hash: accessCodeHash,
      letters_allowed: catalog.letters_allowed,
      product_type: catalog.product_type,
      collection_mechanism: catalog.collection_mechanism,
    });
    if (insertedEntitlement.ok) {
      holder = true;
      entitlement = insertedEntitlement.entitlement;
    } else {
      accessCode = null;
      entitlement = await deps.store.getEntitlement(payment.checkout_session_id);
    }
  }
  if (!entitlement) return failed("stripe_fulfillment_entitlement_unreadable");
  if (!samePackage(entitlement, catalog)) {
    return failed("stripe_fulfillment_package_mismatch");
  }

  await deps.store.linkAndFulfill(payment.checkout_session_id, entitlement.id);

  let welcomeAttempt: "sent" | "failed" | "skipped" = "skipped";
  if (holder && accessCode) {
    try {
      welcomeAttempt = await deps.sendWelcome({
        entitlementId: entitlement.id,
        purchaserEmail,
        accessCode,
        idempotencyKey: welcomeKey,
        emailLocale: input.email_locale,
      });
    } catch {
      welcomeAttempt = "failed";
    }
  }

  return settleCustomerNotice(deps, {
    outcome: "fulfilled",
    entitlementId: entitlement.id,
    checkoutSessionId: payment.checkout_session_id,
    purchaserEmail,
    emailLocale: input.email_locale,
    eventId: input.event_id,
    welcomeKey,
    welcomeAttempt,
    deferEventFulfillment: input.deferEventFulfillment === true,
  });
}

async function settleCustomerNotice(
  deps: {
    store: StripeFulfillmentStore;
    readNotice: (idempotencyKey: string) => Promise<StripeNoticeStatus | null>;
    sendAccessRecovery: StripeAccessRecoverySend;
  },
  input: {
    outcome: "fulfilled" | "already_fulfilled";
    entitlementId: string;
    checkoutSessionId: string;
    purchaserEmail: string;
    eventId: string;
    welcomeKey: string;
    welcomeAttempt: "sent" | "failed" | "skipped";
    emailLocale?: "en" | "hr";
    deferEventFulfillment?: boolean;
  },
): Promise<StripeFulfillmentResult> {
  const finish = async () => {
    if (!input.deferEventFulfillment) await deps.store.markEventFulfilled(input.eventId);
  };
  const recordedWelcome = await deps.readNotice(input.welcomeKey);
  const welcomeStatus: StripeNoticeStatus | "skipped" = noticeDelivered(recordedWelcome)
    ? recordedWelcome!
    : input.welcomeAttempt === "sent"
      ? "sent"
      : (recordedWelcome ?? (input.welcomeAttempt === "failed" ? "failed" : "skipped"));

  if (noticeDelivered(welcomeStatus === "skipped" ? null : welcomeStatus)) {
    await finish();
    return delivered({
      outcome: input.outcome,
      entitlementId: input.entitlementId,
      checkoutSessionId: input.checkoutSessionId,
      welcome: welcomeStatus,
      recovery: "not_needed",
    });
  }

  const recoveryKey = stripeAccessRecoveryIdempotencyKey(input.checkoutSessionId);
  const recordedRecovery = await deps.readNotice(recoveryKey);
  if (noticeDelivered(recordedRecovery)) {
    await finish();
    return delivered({
      outcome: input.outcome,
      entitlementId: input.entitlementId,
      checkoutSessionId: input.checkoutSessionId,
      welcome: welcomeStatus,
      recovery: recordedRecovery!,
    });
  }

  let recoveryStatus: StripeNoticeStatus = "failed";
  try {
    recoveryStatus = await deps.sendAccessRecovery({
      entitlementId: input.entitlementId,
      purchaserEmail: input.purchaserEmail,
      idempotencyKey: recoveryKey,
      emailLocale: input.emailLocale,
    });
  } catch {
    recoveryStatus = "failed";
  }

  if (!noticeDelivered(recoveryStatus)) {
    return {
      ok: false,
      reason: "stripe_fulfillment_notice_unrecorded",
      entitlement_id: input.entitlementId,
      checkout_session_id: input.checkoutSessionId,
      welcome_email: welcomeStatus,
      recovery_email: recoveryStatus,
    };
  }

  await finish();
  return delivered({
    outcome: input.outcome,
    entitlementId: input.entitlementId,
    checkoutSessionId: input.checkoutSessionId,
    welcome: welcomeStatus,
    recovery: recoveryStatus,
  });
}
