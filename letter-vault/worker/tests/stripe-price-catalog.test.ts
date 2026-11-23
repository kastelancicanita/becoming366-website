import { describe, expect, it } from "vitest";
import {
  STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
  STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
  STRIPE_FIXTURE_PRICE_RECURRING,
  STRIPE_FIXTURE_PRICE_SINGLE,
  mapStripePriceToLetterVaultProduct,
  type StripeCatalogProduct,
} from "../src/lib/stripe-price-catalog";

const LOCKED_PACKAGES: Array<{ priceId: string; product: StripeCatalogProduct }> = [
  {
    priceId: STRIPE_FIXTURE_PRICE_SINGLE,
    product: {
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      letters_allowed: 1,
      currency: "eur",
      unit_amount_cents: 490,
      tax_behavior: "inclusive",
      price_type: "one_time",
    },
  },
  {
    priceId: STRIPE_FIXTURE_PRICE_FREE_COLLECTION,
    product: {
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      letters_allowed: 5,
      currency: "eur",
      unit_amount_cents: 1290,
      tax_behavior: "inclusive",
      price_type: "one_time",
    },
  },
  {
    priceId: STRIPE_FIXTURE_PRICE_FIXED_MILESTONES,
    product: {
      product_type: "COLLECTION",
      collection_mechanism: "FIXED_MILESTONES",
      letters_allowed: 5,
      currency: "eur",
      unit_amount_cents: 1690,
      tax_behavior: "inclusive",
      price_type: "one_time",
    },
  },
  {
    priceId: STRIPE_FIXTURE_PRICE_RECURRING,
    product: {
      product_type: "COLLECTION",
      collection_mechanism: "RECURRING",
      letters_allowed: 5,
      currency: "eur",
      unit_amount_cents: 1690,
      tax_behavior: "inclusive",
      price_type: "one_time",
    },
  },
];

describe("mapStripePriceToLetterVaultProduct", () => {
  it("uses only fictional fixture price ids", () => {
    expect(STRIPE_FIXTURE_PRICE_SINGLE).toBe("price_fixture_letter_vault_single");
    expect(STRIPE_FIXTURE_PRICE_FREE_COLLECTION).toBe(
      "price_fixture_letter_vault_free_collection",
    );
    expect(STRIPE_FIXTURE_PRICE_FIXED_MILESTONES).toBe(
      "price_fixture_letter_vault_fixed_milestones",
    );
    expect(STRIPE_FIXTURE_PRICE_RECURRING).toBe("price_fixture_letter_vault_recurring");
  });

  it("maps each locked package to one technical product, mechanism, and letter count", () => {
    for (const entry of LOCKED_PACKAGES) {
      expect(mapStripePriceToLetterVaultProduct(entry.priceId)).toEqual(entry.product);
    }
  });

  it("keeps every package in EUR, one-time, and tax inclusive", () => {
    for (const entry of LOCKED_PACKAGES) {
      const product = mapStripePriceToLetterVaultProduct(entry.priceId);
      expect(product.currency).toBe("eur");
      expect(product.price_type).toBe("one_time");
      expect(product.tax_behavior).toBe("inclusive");
    }
  });

  it("locks the gross cent amounts and letter counts", () => {
    expect(mapStripePriceToLetterVaultProduct(STRIPE_FIXTURE_PRICE_SINGLE)).toMatchObject({
      letters_allowed: 1,
      unit_amount_cents: 490,
    });
    expect(
      mapStripePriceToLetterVaultProduct(STRIPE_FIXTURE_PRICE_FREE_COLLECTION),
    ).toMatchObject({
      letters_allowed: 5,
      unit_amount_cents: 1290,
    });
    expect(
      mapStripePriceToLetterVaultProduct(STRIPE_FIXTURE_PRICE_FIXED_MILESTONES),
    ).toMatchObject({
      letters_allowed: 5,
      unit_amount_cents: 1690,
    });
    expect(mapStripePriceToLetterVaultProduct(STRIPE_FIXTURE_PRICE_RECURRING)).toMatchObject({
      letters_allowed: 5,
      unit_amount_cents: 1690,
    });
  });

  it("returns the same package for the same price id", () => {
    for (const entry of LOCKED_PACKAGES) {
      expect(mapStripePriceToLetterVaultProduct(entry.priceId)).toEqual(
        mapStripePriceToLetterVaultProduct(entry.priceId),
      );
    }
  });

  it("rejects an empty or unknown price id", () => {
    const rejected = [
      "",
      "   ",
      "price_fixture_letter_vault_collection",
      "price_not_in_catalog",
      "price_fixture_letter_vault_single ",
      " price_fixture_letter_vault_single",
      "SINGLE",
      "FREE_COLLECTION",
      "FIXED_MILESTONES",
      "RECURRING",
      "10",
      "490",
      "1690",
    ];

    for (const priceId of rejected) {
      expect(() => mapStripePriceToLetterVaultProduct(priceId)).toThrow("stripe_price_id_unknown");
    }
  });
});
