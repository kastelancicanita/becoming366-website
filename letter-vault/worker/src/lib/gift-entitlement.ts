/** Admin-issued complimentary single-letter access — not a Stripe sale. */

export const GIFT_SOURCE = "gift";
export const GIFT_REF_PREFIX = "GIFT-";
export const GIFT_DISPLAY_TITLE = "Gift — Single letter";

/** Stable gift keys: lowercase letters, digits, hyphen, underscore. */
const GIFT_KEY = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export function normalizeGiftKey(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  if (!GIFT_KEY.test(key)) return null;
  if (key.startsWith("gift-")) return null;
  return key;
}

export function buildGiftOrderRef(giftKey: string): string {
  const key = normalizeGiftKey(giftKey);
  if (!key) {
    throw new Error("gift_key_invalid");
  }
  return `${GIFT_REF_PREFIX}${key}`;
}

export function isGiftOrderRef(ref: string): boolean {
  return ref.trim().toUpperCase().startsWith(GIFT_REF_PREFIX);
}

export function isGiftEntitlement(row: {
  source?: string | null;
  external_order_ref?: string | null;
}): boolean {
  const source = row.source?.trim().toLowerCase() ?? "";
  return source === GIFT_SOURCE && isGiftOrderRef(row.external_order_ref ?? "");
}

/**
 * Vault enter guard — gift rows must be tagged consistently.
 * Returns null when the row is not gift-shaped or when gift tagging is valid.
 */
export function assertGiftEntitlementPolicy(row: {
  source?: string | null;
  external_order_ref?: string | null;
}): string | null {
  const source = row.source?.trim().toLowerCase() ?? "";
  const ref = row.external_order_ref?.trim() ?? "";

  if (source === GIFT_SOURCE) {
    return isGiftOrderRef(ref) ? null : "gift_entitlement_ref_invalid";
  }

  if (isGiftOrderRef(ref)) {
    return "gift_entitlement_source_invalid";
  }

  return null;
}
