import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  resolvePredefinedSealDeliveryAt,
  validateAnniversarySharedRecipient,
  validatePredefinedSharedRecipient,
} from "../src/lib/predefined-collection";

const LETTER_VAULT_ROOT = join(process.cwd(), "..");

describe("release integrity — Myself recipient", () => {
  it("server accepts Myself without recipient_name", () => {
    expect(validatePredefinedSharedRecipient({ relationship: "Myself" })).toBeNull();
    expect(
      validateAnniversarySharedRecipient({ relationship: "Myself" }),
    ).toBeNull();
  });

  it("server still requires name for non-Myself recipients", () => {
    expect(
      validatePredefinedSharedRecipient({ relationship: "My partner" }),
    ).toMatch(/name/i);
  });

  it("client allows Myself without name in shared recipient read", () => {
    const appJs = readFileSync(join(LETTER_VAULT_ROOT, "js", "app.js"), "utf8");
    expect(appJs).toContain('relInput !== "Myself" && !name');
  });
});

describe("release integrity — predefined seal delivery date", () => {
  const slotDate = "2031-06-15T12:00:00.000Z";

  it("resolvePredefinedSealDeliveryAt returns slot date only", () => {
    expect(resolvePredefinedSealDeliveryAt(slotDate)).toBe(slotDate);
    expect(resolvePredefinedSealDeliveryAt(null)).toBeNull();
  });

  it("seal handler ignores client body delivery_at for predefined collections", () => {
    const vaultRoutes = readFileSync(
      join(process.cwd(), "src", "routes", "vault.ts"),
      "utf8",
    );
    expect(vaultRoutes).toContain("resolvePredefinedSealDeliveryAt(slot.delivery_at)");
    expect(vaultRoutes).toMatch(
      /const deliveryAt = predefined[\s\S]*resolvePredefinedSealDeliveryAt\(slot\.delivery_at\)/,
    );
  });

  it("slot PATCH ignores client delivery_at for predefined collections", () => {
    const vaultRoutes = readFileSync(
      join(process.cwd(), "src", "routes", "vault.ts"),
      "utf8",
    );
    expect(vaultRoutes).toContain("deliveryAtForSlot");
    expect(vaultRoutes).toMatch(
      /isPredefinedCollectionMechanism\(product\.collection_mechanism\)[\s\S]*\? slot\.delivery_at/,
    );
  });
});
