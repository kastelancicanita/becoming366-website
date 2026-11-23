import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSupportEmailText,
  SUPPORT_DESTINATION_EMAIL,
  SUPPORT_MESSAGE_MAX,
  validateSupportContactInput,
} from "../src/lib/support-contact";
import { handleVaultSupportContact } from "../src/routes/support";
import type { Env } from "../src/env";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const LETTER_VAULT_ROOT = join(TEST_DIR, "..", "..");

vi.mock("../src/email/resend-client", () => ({
  sendViaResend: vi.fn(async () => ({
    ok: true,
    providerMessageId: "msg-support-1",
    errorSummary: null,
    httpStatus: 200,
  })),
}));

vi.mock("../src/lib/rate-limit", () => ({
  clientIp: vi.fn(() => "127.0.0.1"),
  hashBucketKey: vi.fn(async () => "bucket-support"),
  isBucketRateLimited: vi.fn(async () => false),
  recordAuthAttempt: vi.fn(async () => undefined),
}));

vi.mock("../src/db/vault", () => ({
  validateVaultSession: vi.fn(async () => null),
}));

vi.mock("../src/db/management", () => ({
  validateManagementSession: vi.fn(async () => null),
}));

describe("support contact validation", () => {
  it("rejects invalid email and short message", () => {
    expect(validateSupportContactInput("bad", "hi")).toMatch(/valid email/i);
    expect(validateSupportContactInput("a@b.com", "short")).toMatch(/little more/i);
  });

  it("rejects messages over max length", () => {
    expect(
      validateSupportContactInput("a@example.com", "x".repeat(SUPPORT_MESSAGE_MAX + 1)),
    ).toMatch(/too long/i);
  });

  it("accepts valid input", () => {
    expect(
      validateSupportContactInput(
        "customer@example.com",
        "I cannot find my collection after entering my code.",
      ),
    ).toBeNull();
  });
});

describe("support email content", () => {
  it("uses fixed destination and excludes letter body fields", () => {
    expect(SUPPORT_DESTINATION_EMAIL).toBe("hello@becoming366.com");
    const text = buildSupportEmailText(
      "customer@example.com",
      "Need help sealing.",
      {
        timestamp: "2026-09-10T18:00:00.000Z",
        vault_screen: "step-write",
        public_letter_id: "LV-ABC12345",
        entitlement_id: "ent-1",
        collection_id: "col-1",
        product_mechanism: "FREE_COLLECTION",
        product_type: "COLLECTION",
        purchaser_email: "buyer@example.com",
        session_type: "vault",
      },
    );
    expect(text).toContain("Need help sealing.");
    expect(text).toContain("LV-ABC12345");
    expect(text).not.toMatch(/ciphertext/i);
    expect(text).not.toMatch(/letter body/i);
    expect(text).not.toMatch(/access code/i);
  });
});

describe("handleVaultSupportContact", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns ok on production worker with valid payload", async () => {
    const res = await handleVaultSupportContact(
      new Request("https://example.com/v1/vault/support/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_email: "a@example.com",
          message: "I need help with my vault session please.",
        }),
      }),
      { VAULT_ENV: "production", RESEND_API_KEY: "re_test" } as Env,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status?: string };
    expect(json.status).toBe("ok");
  });

  it("returns ok on staging with valid payload", async () => {
    const res = await handleVaultSupportContact(
      new Request("https://example.com/v1/vault/support/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_email: "customer@example.com",
          message: "The review screen will not let me seal my letter.",
          vault_screen: "step-review",
        }),
      }),
      { VAULT_ENV: "staging", RESEND_API_KEY: "re_test" } as Env,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status?: string };
    expect(json.status).toBe("ok");
  });

  it("returns generic error when send fails", async () => {
    const { sendViaResend } = await import("../src/email/resend-client");
    vi.mocked(sendViaResend).mockResolvedValueOnce({
      ok: false,
      providerMessageId: null,
      errorSummary: "provider_down",
      httpStatus: 503,
    });
    const res = await handleVaultSupportContact(
      new Request("https://example.com/v1/vault/support/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_email: "customer@example.com",
          message: "Something went wrong on the success screen.",
        }),
      }),
      { VAULT_ENV: "staging", RESEND_API_KEY: "re_test" } as Env,
    );
    expect(res.status).toBe(500);
    const json = (await res.json()) as { message?: string };
    expect(json.message).not.toContain("provider_down");
  });
});

describe("support UI", () => {
  it("registers support modal and link injection on all vault screens", () => {
    const html = readFileSync(join(LETTER_VAULT_ROOT, "app", "index.html"), "utf8");
    const supportJs = readFileSync(join(LETTER_VAULT_ROOT, "js", "support.js"), "utf8");
    expect(html).toContain('id="support-modal"');
    expect(supportJs).toContain("NEED HELP? CONTACT US →");
    expect(html).toContain("vault-support-open");
    expect(html).toContain("NEED HELP? CONTACT US →");
    expect(supportJs).toContain("/v1/vault/support/contact");
    expect(supportJs).not.toContain('LETTER_VAULT_UI_ENV === "production"');
  });

  it("support route does not select letter ciphertext", () => {
    const supportRoute = readFileSync(
      join(TEST_DIR, "..", "src", "routes", "support.ts"),
      "utf8",
    );
    expect(supportRoute).toContain("public_letter_id, entitlement_ref, purchaser_email");
    expect(supportRoute).not.toContain("ciphertext");
    expect(supportRoute).not.toContain("letter_text");
  });
});
