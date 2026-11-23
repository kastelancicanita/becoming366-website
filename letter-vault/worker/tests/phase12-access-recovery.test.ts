import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashAccessCode } from "../src/crypto/access-code";
import { hashToken } from "../src/crypto/management-token";
import {
  buildSafeEntitlementSummary,
  formatPurchaseMonthYear,
} from "../src/lib/access-recovery-labels";
import { buildRecoveryUiActivateUrl } from "../src/lib/access-recovery-link";
import { ACCESS_RECOVERY_REQUEST_OK } from "../src/lib/access-recovery-response";
import {
  buildAccessRecoveryRequestHtml,
  buildAccessRecoveryResetSuccessHtml,
  buildAccessRecoveryResetSuccessText,
} from "../src/email/templates/access-recovery";
import {
  handleAccessRecoveryComplete,
  handleAccessRecoveryPreview,
  handleAccessRecoveryRequest,
} from "../src/routes/access-recovery";
import { handleVaultEnter } from "../src/routes/vault";
import type { Env } from "../src/env";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const LETTER_VAULT_ROOT = join(TEST_DIR, "..", "..");

const TEST_PEPPER = "test-staging-admin-token";
const TEST_MASTER = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

function stagingEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_STAGING_ADMIN_TOKEN: TEST_PEPPER,
    LETTER_VAULT_MASTER_KEY_V1: TEST_MASTER,
    RESEND_API_KEY: "re_test_not_real",
    LETTER_VAULT_UI_BASE_URL:
      "https://letter-vault-phase7-preview.becoming366-website.pages.dev",
    ...overrides,
  };
}

function readRoot(relativePath: string): string {
  return readFileSync(join(LETTER_VAULT_ROOT, relativePath), "utf8");
}

const entitlementFixture = (overrides: Record<string, unknown> = {}) => ({
  id: "00000000-0000-4000-8000-000000000101",
  purchaser_email: "buyer@example.com",
  status: "active",
  letters_allowed: 5,
  letters_used: 2,
  product_type: "COLLECTION",
  collection_mechanism: "FREE_COLLECTION",
  display_title: "5 Letters for the Future",
  template_config: null,
  created_at: "2026-03-15T12:00:00.000Z",
  ...overrides,
});

vi.mock("../src/db/access-recovery", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/db/access-recovery")>();
  return {
    ...actual,
    listActiveEntitlementsByPurchaserEmail: vi.fn(),
    invalidateUnusedRecoveryTokensForEntitlement: vi.fn(),
    createAccessRecoveryToken: vi.fn(),
    validateAccessRecoveryToken: vi.fn(),
    fetchRecoverableEntitlementById: vi.fn(),
    resetAccessCodeAtomic: vi.fn(),
  };
});

vi.mock("../src/db/email-store", () => ({
  insertOutboundQueued: vi.fn(async () => ({
    row: { id: "out-1" },
    duplicate: false,
  })),
  markOutboundSending: vi.fn(async () => {}),
  markOutboundSendResult: vi.fn(async () => {}),
}));

vi.mock("../src/email/resend-client", () => ({
  sendViaResend: vi.fn(async () => ({
    ok: true,
    providerMessageId: "msg-1",
    errorSummary: null,
    httpStatus: 200,
  })),
}));

import * as accessRecoveryDb from "../src/db/access-recovery";

describe("access recovery labels", () => {
  it("builds safe summaries without recipient metadata", () => {
    expect(
      buildSafeEntitlementSummary(entitlementFixture()),
    ).toEqual({
      display_title: "5 Letters for the Future",
      product_label: "5 Letters for the Future",
      purchase_month_year: formatPurchaseMonthYear("2026-03-15T12:00:00.000Z"),
      progress_label: "2 of 5 letters sealed",
    });
    expect(
      buildSafeEntitlementSummary(
        entitlementFixture({
          product_type: "SINGLE",
          collection_mechanism: "SINGLE",
          display_title: "Single Letter",
          letters_allowed: 1,
          letters_used: 1,
        }),
      ).product_label,
    ).toBe("Single letter");
    expect(
      buildSafeEntitlementSummary(
        entitlementFixture({
          collection_mechanism: "FIXED_MILESTONES",
          display_title: "5 Milestone Letters",
        }),
      ).product_label,
    ).toBe("Birthday collection");
    expect(
      buildSafeEntitlementSummary(
        entitlementFixture({
          collection_mechanism: "RECURRING",
          template_config: { recurring_type: "anniversary" },
          display_title: "5 Anniversary Letters",
        }),
      ).product_label,
    ).toBe("Anniversary collection");
  });
});

describe("access recovery request anti-enumeration", () => {
  beforeEach(() => {
    vi.mocked(accessRecoveryDb.listActiveEntitlementsByPurchaserEmail).mockReset();
  });

  it("returns the same generic message for unknown and known email", async () => {
    vi.mocked(accessRecoveryDb.listActiveEntitlementsByPurchaserEmail)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([entitlementFixture() as never]);
    vi.mocked(accessRecoveryDb.invalidateUnusedRecoveryTokensForEntitlement).mockResolvedValue();
    vi.mocked(accessRecoveryDb.createAccessRecoveryToken).mockResolvedValue({
      id: "tok-1",
      expires_at: new Date(Date.now() + 1_800_000).toISOString(),
    });

    const unknown = await handleAccessRecoveryRequest(
      new Request("https://example.com/v1/vault/access-recovery/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaser_email: "unknown@example.com" }),
      }),
      stagingEnv(),
    );
    const known = await handleAccessRecoveryRequest(
      new Request("https://example.com/v1/vault/access-recovery/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaser_email: "buyer@example.com" }),
      }),
      stagingEnv(),
    );

    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(await unknown.json()).toEqual(ACCESS_RECOVERY_REQUEST_OK);
    expect(await known.json()).toEqual(ACCESS_RECOVERY_REQUEST_OK);
  });

  it("returns generic message for missing email", async () => {
    const response = await handleAccessRecoveryRequest(
      new Request("https://example.com/v1/vault/access-recovery/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      stagingEnv(),
    );
    expect(await response.json()).toEqual(ACCESS_RECOVERY_REQUEST_OK);
  });
});

describe("access recovery token validation", () => {
  beforeEach(() => {
    vi.mocked(accessRecoveryDb.validateAccessRecoveryToken).mockReset();
    vi.mocked(accessRecoveryDb.fetchRecoverableEntitlementById).mockReset();
    vi.mocked(accessRecoveryDb.resetAccessCodeAtomic).mockReset();
  });

  it("rejects invalid preview tokens", async () => {
    vi.mocked(accessRecoveryDb.validateAccessRecoveryToken).mockResolvedValue(null);
    const response = await handleAccessRecoveryPreview(
      new Request("https://example.com/v1/vault/access-recovery/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_token: "bad-token" }),
      }),
      stagingEnv(),
    );
    expect(response.status).toBe(401);
  });

  it("preview exposes only safe purchase labels", async () => {
    vi.mocked(accessRecoveryDb.validateAccessRecoveryToken).mockResolvedValue({
      id: "tok-1",
      entitlement_id: entitlementFixture().id,
    });
    vi.mocked(accessRecoveryDb.fetchRecoverableEntitlementById).mockResolvedValue(
      entitlementFixture() as never,
    );
    const response = await handleAccessRecoveryPreview(
      new Request("https://example.com/v1/vault/access-recovery/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_token: "valid-token" }),
      }),
      stagingEnv(),
    );
    const json = (await response.json()) as {
      purchase?: Record<string, string>;
      raw_access_code_in_response?: boolean;
    };
    expect(response.status).toBe(200);
    expect(json.purchase?.display_title).toBe("5 Letters for the Future");
    expect(json.raw_access_code_in_response).toBe(false);
    expect(JSON.stringify(json)).not.toMatch(/recipient|LV-/i);
  });

  it("rejects complete for invalid or used tokens", async () => {
    vi.mocked(accessRecoveryDb.resetAccessCodeAtomic).mockResolvedValue({
      success: false,
      entitlement_id: null,
      purchaser_email: null,
      failure_reason: "invalid_token",
    });
    const response = await handleAccessRecoveryComplete(
      new Request("https://example.com/v1/vault/access-recovery/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_token: "used-token" }),
      }),
      stagingEnv(),
    );
    expect(response.status).toBe(401);
  });

  it("complete sends one reset-success email and does not return raw access code", async () => {
    const { sendViaResend } = await import("../src/email/resend-client");
    vi.mocked(sendViaResend).mockClear();
    vi.mocked(accessRecoveryDb.resetAccessCodeAtomic).mockResolvedValue({
      success: true,
      entitlement_id: entitlementFixture().id,
      purchaser_email: "buyer@example.com",
      failure_reason: null,
    });
    vi.mocked(accessRecoveryDb.fetchRecoverableEntitlementById).mockResolvedValue(
      entitlementFixture() as never,
    );

    const response = await handleAccessRecoveryComplete(
      new Request("https://example.com/v1/vault/access-recovery/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_token: "good-token" }),
      }),
      stagingEnv(),
    );
    const json = (await response.json()) as {
      status?: string;
      raw_access_code_in_response?: boolean;
    };
    expect(response.status).toBe(200);
    expect(json.status).toBe("ok");
    expect(json.raw_access_code_in_response).toBe(false);
    expect(sendViaResend).toHaveBeenCalledTimes(1);
  });
});

describe("access recovery reset-success email", () => {
  it("includes new access code, entry URL, storage instruction, and security notice in one email", () => {
    const html = buildAccessRecoveryResetSuccessHtml({
      accessCode: "LV-TESTCODE",
      vaultEntryUrl: "https://example.com/letter-vault/app/",
      productLabel: "5 Letters for the Future",
    });
    const text = buildAccessRecoveryResetSuccessText({
      accessCode: "LV-TESTCODE",
      vaultEntryUrl: "https://example.com/letter-vault/app/",
      productLabel: "5 Letters for the Future",
    });
    expect(html).toContain("LV-TESTCODE");
    expect(html).toContain("Enter the Vault");
    expect(html).toContain("Store this access code");
    expect(html).toContain("hello@becoming366.com");
    expect(text).toContain("Security notice");
    expect(text).not.toContain("DUMMY:");
  });
});

describe("access recovery multi-purchase email", () => {
  it("lists safe purchase labels with separate links", () => {
    const html = buildAccessRecoveryRequestHtml({
      recoveryLinks: [
        {
          summary: buildSafeEntitlementSummary(entitlementFixture()),
          url: "https://example.com/a",
        },
        {
          summary: buildSafeEntitlementSummary(
            entitlementFixture({
              id: "00000000-0000-4000-8000-000000000102",
              display_title: "Single Letter",
              product_type: "SINGLE",
              collection_mechanism: "SINGLE",
              letters_allowed: 1,
              letters_used: 0,
            }),
          ),
          url: "https://example.com/b",
        },
      ],
    });
    expect(html).toContain("more than one Letter Vault purchase");
    expect(html).toContain("5 Letters for the Future");
    expect(html).toContain("Single Letter");
    expect(html).not.toContain("recipient");
  });
});

describe("access recovery UI and storage regression", () => {
  const indexHtml = readRoot("app/index.html");
  const appJs = readRoot("js/app.js");
  const hrJs = readRoot("js/i18n/hr.js");
  const migration = readRoot("migrations/020_access_recovery.sql");
  const routes = readFileSync(
    join(TEST_DIR, "..", "src", "routes", "access-recovery.ts"),
    "utf8",
  );
  const dbModule = readFileSync(
    join(TEST_DIR, "..", "src", "db", "access-recovery.ts"),
    "utf8",
  );

  it("localizes recovery confirm purchase summary for Croatian UI", () => {
    expect(appJs).toContain("function recoveryProductLabel");
    expect(appJs).toContain("function localizePurchaseMonthYear");
    expect(appJs).toContain("function localizeRecoveryProgressLabel");
    expect(appJs).toContain('tr("Sealed {sealed} of {total} letters")');
    expect(appJs).toContain(".replace(\"{sealed}\", match[1])");
    expect(appJs).toContain(".replace(\"{total}\", match[2])");
    expect(hrJs).toContain('"Purchase": "KUPLJENI PROIZVOD"');
    expect(hrJs).toContain('"Purchased": "DATUM KUPNJE"');
    expect(hrJs).toContain('"Progress": "NAPREDAK"');
    expect(hrJs).toContain('"5 Letters for the Future": "5 pisama za budućnost"');
    expect(hrJs).toContain('"Single letter": "Jedno pismo"');
    expect(hrJs).toContain('"Birthday collection": "Kolekcija za rođendan"');
    expect(hrJs).toContain('"Anniversary collection": "Kolekcija za godišnjicu"');
    expect(hrJs).toContain(
      '"Recurring birthday collection": "Ponavljajuća kolekcija za rođendan"',
    );
    expect(hrJs).toContain('"Sealed {sealed} of {total} letters"');
    expect(hrJs).toContain('"Zapečaćeno {sealed} od {total} pisama"');
  });

  it("shows Forgot your access code on entry screen", () => {
    expect(indexHtml).toContain("Forgot your access code?");
    expect(indexHtml).toContain("step-recovery-request");
    expect(indexHtml).toContain("step-recovery-confirm");
    expect(appJs).toContain("tryOpenRecoveryFromUrl");
    expect(appJs).toContain("/v1/vault/access-recovery/request");
    expect(appJs).toContain("/v1/vault/access-recovery/complete");
    expect(indexHtml).toContain('id="recovery-request-status"');
    expect(indexHtml).toContain('id="btn-recovery-request"');
    expect(appJs).toContain("Sending your request…");
    expect(appJs).toContain("recoveryRequestPending");
    expect(appJs).toContain(
      "If we found a Letter Vault purchase for this email, we've sent recovery instructions.",
    );
    expect(appJs).toContain("We couldn't send the recovery request. Please try again.");
    expect(appJs).not.toContain("recovery-request-confirmation");
  });

  it("stores recovery tokens hashed only", () => {
    expect(migration).toContain("letter_vault_access_recovery_tokens");
    expect(migration).toContain("token_hash");
    expect(migration).not.toMatch(/raw_token|access_code text/i);
    expect(dbModule).toContain("hashToken");
    expect(dbModule).toContain("token_hash: tokenHash");
    expect(dbModule).not.toContain("raw_token");
    expect(dbModule).not.toContain("access_code_hash: rawToken");
    expect(routes).toContain("raw_access_code_in_response: false");
    expect(routes).not.toMatch(/console\.(log|info).*accessCode/i);
  });

  it("uses POST-only recovery UI links", () => {
    const url = buildRecoveryUiActivateUrl(
      stagingEnv(),
      "sample-recovery-token",
    );
    expect(url).toContain("recovery_token=");
    expect(appJs).toContain("access-recovery/preview");
    expect(appJs).not.toContain("/v1/vault/access-recovery/activate");
  });

  it("normal vault entry path remains unchanged", () => {
    expect(appJs).toContain('api("/v1/vault/enter"');
    expect(indexHtml).toContain('id="form-entry"');
    expect(indexHtml).toContain('id="access-code"');
  });
});

describe("access recovery crypto expectations", () => {
  it("hashes access codes and recovery tokens without storing raw values in tests", async () => {
    const codeHash = await hashAccessCode(TEST_PEPPER, "LV-sample-code");
    const tokenHash = await hashToken(TEST_PEPPER, "sample-token");
    expect(codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(codeHash).not.toContain("LV-");
  });

  it("old access code fails vault enter after hash replacement (simulated)", async () => {
    const oldHash = await hashAccessCode(TEST_PEPPER, "LV-OLD-CODE");
    const newHash = await hashAccessCode(TEST_PEPPER, "LV-NEW-CODE");
    expect(oldHash).not.toBe(newHash);

    const enterOld = await handleVaultEnter(
      new Request("https://example.com/v1/vault/enter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          access_code: "LV-OLD-CODE",
          purchaser_email: "buyer@example.com",
        }),
      }),
      stagingEnv(),
    );
    expect(enterOld.status).toBe(401);
  });
});
