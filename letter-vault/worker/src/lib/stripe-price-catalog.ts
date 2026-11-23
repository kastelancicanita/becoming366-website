import type { VaultEnvironment } from "../env";

/**
 * Maps a fictional Stripe Price ID to one locked Letter Vault package.
 *
 * The IDs below are local fixtures. They are not Stripe products or prices,
 * and a match is not a confirmed payment. Staging and production never accept
 * them, including when someone copies them into the price configuration.
 *
 * SINGLE is the existing one-letter entitlement.
 * The three collection packages are the existing COLLECTION entitlement.
 * Letter counts are fixed here. They do not come from the caller.
 */

export const STRIPE_FIXTURE_PRICE_SINGLE = "price_fixture_letter_vault_single" as const;
export const STRIPE_FIXTURE_PRICE_FREE_COLLECTION =
  "price_fixture_letter_vault_free_collection" as const;
export const STRIPE_FIXTURE_PRICE_FIXED_MILESTONES =
  "price_fixture_letter_vault_fixed_milestones" as const;
export const STRIPE_FIXTURE_PRICE_RECURRING = "price_fixture_letter_vault_recurring" as const;

export type StripeCatalogProduct = {
  product_type: "SINGLE" | "COLLECTION";
  collection_mechanism: "SINGLE" | "FREE_COLLECTION" | "FIXED_MILESTONES" | "RECURRING";
  letters_allowed: 1 | 5;
  currency: "eur";
  unit_amount_cents: 490 | 1290 | 1690;
  tax_behavior: "inclusive";
  price_type: "one_time";
};

const FIXTURE_CATALOG: Record<string, StripeCatalogProduct> = {
  [STRIPE_FIXTURE_PRICE_SINGLE]: {
    product_type: "SINGLE",
    collection_mechanism: "SINGLE",
    letters_allowed: 1,
    currency: "eur",
    unit_amount_cents: 490,
    tax_behavior: "inclusive",
    price_type: "one_time",
  },
  [STRIPE_FIXTURE_PRICE_FREE_COLLECTION]: {
    product_type: "COLLECTION",
    collection_mechanism: "FREE_COLLECTION",
    letters_allowed: 5,
    currency: "eur",
    unit_amount_cents: 1290,
    tax_behavior: "inclusive",
    price_type: "one_time",
  },
  [STRIPE_FIXTURE_PRICE_FIXED_MILESTONES]: {
    product_type: "COLLECTION",
    collection_mechanism: "FIXED_MILESTONES",
    letters_allowed: 5,
    currency: "eur",
    unit_amount_cents: 1690,
    tax_behavior: "inclusive",
    price_type: "one_time",
  },
  [STRIPE_FIXTURE_PRICE_RECURRING]: {
    product_type: "COLLECTION",
    collection_mechanism: "RECURRING",
    letters_allowed: 5,
    currency: "eur",
    unit_amount_cents: 1690,
    tax_behavior: "inclusive",
    price_type: "one_time",
  },
};

export type StripePriceCatalog = Readonly<Record<string, StripeCatalogProduct>>;

export function mapStripePriceToLetterVaultProduct(
  priceId: string,
  catalog: StripePriceCatalog = FIXTURE_CATALOG,
): StripeCatalogProduct {
  if (!Object.hasOwn(catalog, priceId)) {
    throw new Error("stripe_price_id_unknown");
  }
  return catalog[priceId];
}

export function isFixtureStripePriceId(priceId: string): boolean {
  return Object.hasOwn(FIXTURE_CATALOG, priceId);
}

export type StripePriceEnv = {
  STRIPE_PRICE_SINGLE?: string;
  STRIPE_PRICE_FREE_COLLECTION?: string;
  STRIPE_PRICE_FIXED_MILESTONES?: string;
  STRIPE_PRICE_RECURRING?: string;
};

const PRICE_ENV_KEY = {
  single: "STRIPE_PRICE_SINGLE",
  free_collection: "STRIPE_PRICE_FREE_COLLECTION",
  fixed_milestones: "STRIPE_PRICE_FIXED_MILESTONES",
  recurring: "STRIPE_PRICE_RECURRING",
} as const satisfies Record<string, keyof StripePriceEnv>;

const CHARGEABLE_PRICE_ID = /^price_[A-Za-z0-9]+$/;

export type StripePriceConfigReason =
  | "stripe_price_not_configured"
  | "stripe_price_fixture_not_chargeable"
  | "stripe_price_package_conflict";

export function configuredStripePriceId(
  env: StripePriceEnv,
  packageId: StripeCheckoutPackageId,
): string | null {
  const value = env[PRICE_ENV_KEY[packageId]];
  if (typeof value !== "string") return null;
  const priceId = value.trim();
  if (!/^price_[A-Za-z0-9_]+$/.test(priceId)) return null;
  return priceId;
}

/**
 * Chargeable catalog from configured Price IDs (staging test or production live).
 * Public Checkout packages (single, free_collection) are required.
 * Birthday packages are included when their Price IDs are set; omitted slots stay closed.
 * Fixture IDs and duplicates fail closed. Development keeps FIXTURE_CATALOG separately.
 */
export function chargeableStripePriceCatalog(
  env: StripePriceEnv,
): { ok: true; catalog: StripePriceCatalog } | { ok: false; reason: StripePriceConfigReason } {
  const catalog: Record<string, StripeCatalogProduct> = {};
  for (const packageId of Object.keys(PRICE_ENV_KEY) as StripeCheckoutPackageId[]) {
    const priceId = configuredStripePriceId(env, packageId);
    if (!priceId) continue;
    if (isFixtureStripePriceId(priceId) || !CHARGEABLE_PRICE_ID.test(priceId)) {
      return { ok: false, reason: "stripe_price_fixture_not_chargeable" };
    }
    if (Object.hasOwn(catalog, priceId)) {
      return { ok: false, reason: "stripe_price_package_conflict" };
    }
    const locked = FIXTURE_CATALOG[STRIPE_CHECKOUT_PACKAGES[packageId]];
    if (!locked) return { ok: false, reason: "stripe_price_not_configured" };
    catalog[priceId] = locked;
  }
  for (const packageId of PUBLIC_CHECKOUT_PACKAGE_IDS) {
    if (!configuredStripePriceId(env, packageId)) {
      return { ok: false, reason: "stripe_price_not_configured" };
    }
  }
  if (Object.keys(catalog).length === 0) {
    return { ok: false, reason: "stripe_price_not_configured" };
  }
  return { ok: true, catalog };
}

export function stripePriceCatalogForEnvironment(
  env: StripePriceEnv,
  environment: VaultEnvironment,
): { ok: true; catalog: StripePriceCatalog } | { ok: false; reason: StripePriceConfigReason } {
  if (environment === "development") return { ok: true, catalog: FIXTURE_CATALOG };
  if (environment === "staging" || environment === "production") {
    return chargeableStripePriceCatalog(env);
  }
  return { ok: false, reason: "stripe_price_not_configured" };
}

/**
 * Public package ids the browser may send. They are not Stripe Price IDs.
 * Each id points at the existing locked package. Prices and letter counts are unchanged.
 */
export const STRIPE_CHECKOUT_PACKAGES = {
  single: STRIPE_FIXTURE_PRICE_SINGLE,
  free_collection: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
  fixed_milestones: STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
  recurring: STRIPE_FIXTURE_PRICE_RECURRING,
} as const;

export type StripeCheckoutPackageId = keyof typeof STRIPE_CHECKOUT_PACKAGES;

/** New Checkout sessions. Existing birthday purchases stay in the price catalog. */
export const PUBLIC_CHECKOUT_PACKAGE_IDS = ["single", "free_collection"] as const;

export type PublicCheckoutPackageId = (typeof PUBLIC_CHECKOUT_PACKAGE_IDS)[number];

export function isPublicCheckoutPackage(packageId: string): packageId is PublicCheckoutPackageId {
  return (PUBLIC_CHECKOUT_PACKAGE_IDS as readonly string[]).includes(packageId);
}

export function lockedStripePackage(packageId: string): StripeCatalogProduct | null {
  if (!Object.hasOwn(STRIPE_CHECKOUT_PACKAGES, packageId)) return null;
  const fixtureId = STRIPE_CHECKOUT_PACKAGES[packageId as StripeCheckoutPackageId];
  return FIXTURE_CATALOG[fixtureId] ?? null;
}
