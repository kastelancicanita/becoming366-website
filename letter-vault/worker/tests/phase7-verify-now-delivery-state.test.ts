import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { letterDeliveryEmailPublicFields } from "../src/lib/letter-delivery-display";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const LETTER_VAULT_ROOT = join(TEST_DIR, "..", "..");

describe("letterDeliveryEmailPublicFields lifecycle", () => {
  it("NO EMAIL → no active or pending flags", () => {
    expect(
      letterDeliveryEmailPublicFields(
        {
          recipient_email: null,
          delivery_email_verified_at: null,
          delivery_email_mode: null,
        },
        null,
      ),
    ).toEqual({
      has_delivery_email: false,
      delivery_email_masked: null,
      pending_delivery_email_masked: null,
      delivery_email_pending_verification: false,
      delivery_email_mode: null,
    });
  });

  it("Verify Now pending (no letter row email yet) → PENDING VERIFICATION only", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: null,
        delivery_email_verified_at: null,
        delivery_email_mode: null,
      },
      "child@example.com",
    );
    expect(fields.has_delivery_email).toBe(false);
    expect(fields.delivery_email_pending_verification).toBe(true);
    expect(fields.pending_delivery_email_masked).toBe("c***@example.com");
    expect(fields.delivery_email_masked).toBeNull();
  });

  it("Verify Now after confirmation → ADDED with masked active email", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: "child@example.com",
        delivery_email_verified_at: "2026-09-10T12:00:00.000Z",
        delivery_email_mode: "verified",
      },
      null,
    );
    expect(fields.has_delivery_email).toBe(true);
    expect(fields.delivery_email_pending_verification).toBe(false);
    expect(fields.delivery_email_masked).toBe("c***@example.com");
    expect(fields.pending_delivery_email_masked).toBeNull();
  });

  it("Surprise → ADDED without verification timestamp", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: "child@example.com",
        delivery_email_verified_at: null,
        delivery_email_mode: "surprise",
      },
      null,
    );
    expect(fields.has_delivery_email).toBe(true);
    expect(fields.delivery_email_pending_verification).toBe(false);
    expect(fields.delivery_email_masked).toBe("c***@example.com");
  });

  it("does not treat unverified letter-row email as Added when mode is verified", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: "child@example.com",
        delivery_email_verified_at: null,
        delivery_email_mode: "verified",
      },
      null,
    );
    expect(fields.has_delivery_email).toBe(false);
    expect(fields.delivery_email_pending_verification).toBe(true);
  });

  it("pending change takes precedence over stale unverified letter row", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: "old@example.com",
        delivery_email_verified_at: "2026-01-01T00:00:00.000Z",
        delivery_email_mode: "verified",
      },
      "new@example.com",
    );
    expect(fields.has_delivery_email).toBe(true);
    expect(fields.delivery_email_pending_verification).toBe(true);
    expect(fields.pending_delivery_email_masked).toBe("n***@example.com");
    expect(fields.delivery_email_masked).toBe("o***@example.com");
  });
});

describe("Verify Now UI regression (pending before has_delivery_email)", () => {
  it("manage.js checks pending verification before Not added yet", () => {
    const manageJs = readFileSync(
      join(LETTER_VAULT_ROOT, "js", "manage.js"),
      "utf8",
    );
    const fnStart = manageJs.indexOf("function deliveryEmailDashboardStatus");
    const fnBody = manageJs.slice(fnStart, fnStart + 600);
    expect(fnBody.indexOf("delivery_email_pending_verification")).toBeGreaterThan(-1);
    expect(fnBody.indexOf("delivery_email_pending_verification")).toBeLessThan(
      fnBody.indexOf("!slot.has_delivery_email"),
    );
    expect(manageJs).toContain("pending_delivery_email_masked");
    expect(manageJs).toContain("deliveryEmailMetadataStatus");
  });

  it("app.js collection dashboard checks pending before Not added yet", () => {
    const appJs = readFileSync(join(LETTER_VAULT_ROOT, "js", "app.js"), "utf8");
    const fnStart = appJs.indexOf("function collectionDeliveryDashboardStatus");
    const fnBody = appJs.slice(fnStart, fnStart + 500);
    expect(fnBody.indexOf("delivery_email_pending_verification")).toBeGreaterThan(-1);
    expect(fnBody.indexOf("delivery_email_pending_verification")).toBeLessThan(
      fnBody.indexOf("!c.has_delivery_email"),
    );
  });

  it("vault public slot view exposes pending_delivery_email_masked", () => {
    const vaultRoutes = readFileSync(
      join(TEST_DIR, "..", "src", "routes", "vault.ts"),
      "utf8",
    );
    expect(vaultRoutes).toContain("pending_delivery_email_masked");
  });

  it("fetchSlotsForEntitlement joins pending delivery email changes", () => {
    const vaultDb = readFileSync(
      join(TEST_DIR, "..", "src", "db", "vault.ts"),
      "utf8",
    );
    expect(vaultDb).toContain("fetchPendingDeliveryEmailChangesByLetterIds");
    expect(vaultDb).toContain("letterDeliveryEmailPublicFields");
  });
});
