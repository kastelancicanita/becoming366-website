import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import {
  handleProductionInternalTestLetterStatus,
  handleProductionTriggerInternalTestSurpriseDelivery,
} from "../src/routes/production-surprise-ops";

const productionEnv = (overrides: Partial<Env> = {}): Env => ({
  VAULT_ENV: "production",
  LETTER_VAULT_ACCESS_PEPPER: "test-pepper-32-chars-minimum!!",
  LETTER_VAULT_PRODUCTION_ADMIN_TOKEN: "admin-token-test",
  SURPRISE_DELIVERY_ENABLED: "true",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  ...overrides,
});

describe("8B surprise production ops routes", () => {
  it("status returns 403 outside production", async () => {
    const res = await handleProductionInternalTestLetterStatus(
      new Request(
        "https://example.com/v1/production/ops/internal-test-letter-status?public_letter_id=LV-TEST",
      ),
      { VAULT_ENV: "staging", LETTER_VAULT_STAGING_ADMIN_TOKEN: "x" },
    );
    expect(res.status).toBe(403);
  });

  it("status returns 403 without admin header", async () => {
    const res = await handleProductionInternalTestLetterStatus(
      new Request(
        "https://example.com/v1/production/ops/internal-test-letter-status?public_letter_id=LV-TEST",
      ),
      productionEnv(),
    );
    expect(res.status).toBe(401);
  });

  it("trigger returns 503 when surprise flag is off", async () => {
    const res = await handleProductionTriggerInternalTestSurpriseDelivery(
      new Request(
        "https://example.com/v1/production/ops/trigger-internal-test-surprise-delivery",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Letter-Vault-Staging-Admin": "admin-token-test",
          },
          body: JSON.stringify({ public_letter_id: "LV-TEST" }),
        },
      ),
      productionEnv({ SURPRISE_DELIVERY_ENABLED: undefined }),
    );
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toBe("surprise_disabled");
  });
});
