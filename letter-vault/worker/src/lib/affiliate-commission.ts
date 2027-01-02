/** Reviewable payout defaults. They are not a final tax opinion. */
export const AFFILIATE_COMMISSION_BPS = 2000;
export const AFFILIATE_PAYOUT_HOLD_DAYS = 14;
export const AFFILIATE_PAYOUT_MINIMUM_CENTS = 2000;
/** Staging and development record the unpublished draft. */
export const AFFILIATE_TERMS_VERSION = "affiliate-terms-2026-12-b";
/** Production records version e. The owner approved publication. The flat-rate start date stays unset. */
export const AFFILIATE_PRODUCTION_TERMS_VERSION = "affiliate-terms-2026-12-e";

export function affiliateTermsVersion(environment: string): string {
  return environment === "production" ? AFFILIATE_PRODUCTION_TERMS_VERSION : AFFILIATE_TERMS_VERSION;
}

export type CommissionStatus =
  | "tax_unresolved"
  | "accrued"
  | "voided"
  | "disputed"
  | "payable"
  | "paid"
  | "reversed"
  | "reserved"
  | "refund_unresolved";

export type PayoutReason = "regular" | "quarterly" | "final";

export type CommissionCalculation =
  | {
      taxStatus: "unresolved";
      status: "tax_unresolved";
      amountTaxCents: null;
      baseCents: null;
      commissionCents: null;
    }
  | {
      taxStatus: "reported";
      status: "accrued";
      amountTaxCents: number;
      baseCents: number;
      commissionCents: number;
    };

export type RefundAdjustmentKind = "refund_reduction" | "refund_void" | "refund_unresolved";

export type RefundEffect =
  | { action: "ignore" }
  | {
      action: "apply";
      cumulativeRefundCents: number;
      nextStatus: CommissionStatus;
      nextCommissionCents: number | null;
      originalCommissionCents: number | null;
      preservePaid: boolean;
      adjustment: {
        kind: RefundAdjustmentKind;
        remainingCommissionCents: number | null;
      };
    };

function halfUpDiv(numerator: number, denominator: number): number {
  return Math.trunc((numerator + Math.trunc(denominator / 2)) / denominator);
}

/**
 * Base is the paid euro cents minus the VAT Stripe reported.
 * Null tax is unresolved. Zero tax is a reported zero. No rate is assumed.
 * Commission cents use half-up rounding: (base * 2000 + 5000) / 10000.
 */
export function calculateCommission(input: {
  amountTotalCents: number;
  amountTaxCents: number | null;
}): CommissionCalculation {
  const total = input.amountTotalCents;
  const tax = input.amountTaxCents;
  if (!Number.isSafeInteger(total) || total < 0) {
    return {
      taxStatus: "unresolved",
      status: "tax_unresolved",
      amountTaxCents: null,
      baseCents: null,
      commissionCents: null,
    };
  }
  if (tax == null || !Number.isSafeInteger(tax) || tax < 0 || tax > total) {
    return {
      taxStatus: "unresolved",
      status: "tax_unresolved",
      amountTaxCents: null,
      baseCents: null,
      commissionCents: null,
    };
  }
  const baseCents = total - tax;
  const commissionCents = halfUpDiv(baseCents * AFFILIATE_COMMISSION_BPS, 10_000);
  return {
    taxStatus: "reported",
    status: "accrued",
    amountTaxCents: tax,
    baseCents,
    commissionCents,
  };
}

/**
 * A completed Stripe Tax calculation may report zero. The same zero, while
 * tax calculation is off, is not a known VAT amount.
 */
export function commissionAmountTaxCents(input: {
  amountTaxCents: number | null | undefined;
  taxCalculationComplete: boolean;
}): number | null {
  if (input.taxCalculationComplete !== true) return null;
  return typeof input.amountTaxCents === "number" ? input.amountTaxCents : null;
}

export function sameNormalizedEmail(left: string | null | undefined, right: string | null | undefined): boolean {
  const first = (left ?? "").trim().toLowerCase();
  const second = (right ?? "").trim().toLowerCase();
  return first.includes("@") && first === second;
}

export function payoutReason(value: unknown): PayoutReason | null {
  if (value === "regular" || value === "quarterly" || value === "final") return value;
  return null;
}

export function payoutMeetsMinimum(reason: PayoutReason, amountCents: number): boolean {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) return false;
  if (reason === "quarterly" || reason === "final") return true;
  return amountCents >= AFFILIATE_PAYOUT_MINIMUM_CENTS;
}

/**
 * Cumulative refunds are recomputed from the original base.
 * A repeated total does not reduce the commission again.
 * Partial refunds with unknown VAT block the whole commission.
 */
export function resolveCumulativeRefund(input: {
  status: CommissionStatus;
  amountTotalCents: number;
  amountTaxCents: number | null;
  commissionCents: number | null;
  originalCommissionCents: number | null;
  storedRefundCents: number | null;
  cumulativeRefundCents: number;
}): RefundEffect {
  const cumulative = input.cumulativeRefundCents;
  if (!Number.isSafeInteger(cumulative) || cumulative <= 0) return { action: "ignore" };
  if (!Number.isSafeInteger(input.amountTotalCents) || input.amountTotalCents <= 0) return { action: "ignore" };
  if (cumulative > input.amountTotalCents) return { action: "ignore" };
  if (input.storedRefundCents != null && cumulative <= input.storedRefundCents) return { action: "ignore" };

  const originalCommission = input.originalCommissionCents ?? input.commissionCents;
  const paid = input.status === "paid" || input.status === "reversed";
  const full = cumulative === input.amountTotalCents;
  if (full) {
    return {
      action: "apply",
      cumulativeRefundCents: cumulative,
      nextStatus: paid ? input.status : "voided",
      nextCommissionCents: paid ? input.commissionCents : 0,
      originalCommissionCents: originalCommission,
      preservePaid: paid,
      adjustment: { kind: "refund_void", remainingCommissionCents: 0 },
    };
  }

  const taxKnownZero = input.amountTaxCents === 0;
  if (!taxKnownZero) {
    return {
      action: "apply",
      cumulativeRefundCents: cumulative,
      nextStatus: paid ? input.status : "refund_unresolved",
      nextCommissionCents: input.commissionCents,
      originalCommissionCents: originalCommission,
      preservePaid: paid,
      adjustment: { kind: "refund_unresolved", remainingCommissionCents: null },
    };
  }

  const remainingBase = input.amountTotalCents - cumulative;
  const remainingCommission = halfUpDiv(remainingBase * AFFILIATE_COMMISSION_BPS, 10_000);
  return {
    action: "apply",
    cumulativeRefundCents: cumulative,
    nextStatus: paid ? input.status : remainingCommission === 0 ? "voided" : input.status === "disputed" ? "disputed" : "accrued",
    nextCommissionCents: paid ? input.commissionCents : remainingCommission,
    originalCommissionCents: originalCommission,
    preservePaid: paid,
    adjustment: {
      kind: remainingCommission === 0 ? "refund_void" : "refund_reduction",
      remainingCommissionCents: remainingCommission,
    },
  };
}

export function commissionStatusAfterDispute(
  current: CommissionStatus,
  outcome: "opened" | "won" | "lost",
): CommissionStatus {
  if (current === "paid" || current === "reversed" || current === "voided" || current === "refund_unresolved") {
    return current;
  }
  if (outcome === "lost") return "voided";
  if (outcome === "opened") return current === "tax_unresolved" ? current : "disputed";
  return current === "disputed" || current === "reserved" ? "accrued" : current;
}

export function commissionPayable(
  status: CommissionStatus,
  createdAtMs: number,
  nowMs: number,
): boolean {
  if (status !== "accrued" && status !== "payable") return false;
  const ageMs = nowMs - createdAtMs;
  return ageMs >= AFFILIATE_PAYOUT_HOLD_DAYS * 24 * 60 * 60 * 1000;
}
