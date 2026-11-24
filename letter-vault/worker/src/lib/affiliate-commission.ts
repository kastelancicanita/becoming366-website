/** Reviewable payout defaults. They are not a final business or tax decision. */
export const AFFILIATE_COMMISSION_BPS = 2000;
export const AFFILIATE_PAYOUT_HOLD_DAYS = 14;
export const AFFILIATE_PAYOUT_MINIMUM_CENTS = 0;

export type CommissionStatus =
  | "tax_unresolved"
  | "accrued"
  | "voided"
  | "disputed"
  | "payable"
  | "paid"
  | "reversed";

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

export function commissionStatusAfterRefund(
  current: CommissionStatus,
  refundCents: number,
): CommissionStatus {
  if (!Number.isSafeInteger(refundCents) || refundCents <= 0) return current;
  if (current === "paid") return "reversed";
  if (current === "reversed" || current === "voided") return current;
  return "voided";
}

export function commissionStatusAfterDispute(
  current: CommissionStatus,
  outcome: "opened" | "won" | "lost",
): CommissionStatus {
  if (current === "paid" || current === "reversed" || current === "voided") return current;
  if (outcome === "lost") return "voided";
  if (outcome === "opened") return current === "tax_unresolved" ? current : "disputed";
  return current === "disputed" ? "accrued" : current;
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
