import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderBrandedEmail } from "../src/email/templates/branded-layout";
import { buildWelcomeAccessEmail } from "../src/email/templates/welcome";
import {
  EntitlementWriteError,
  ENTITLEMENT_SOURCE_ORDER_REF_INDEX,
} from "../src/db/vault";
import type { Env } from "../src/env";
import { welcomeEmailIdempotencyKey } from "../src/lib/idempotency-keys";

const TEST_PEPPER = "test-staging-admin-pepper-not-real";
const SINK = "delivered+lv-welcome-e2e-20261015@resend.dev";
const ORDER_REF = "DUMMY-WELCOME-001";
const ENTITLEMENT_ID = "826af841-26fd-4a14-b761-ea996c615845";
const ENTRY_URL =
  "https://letter-vault-phase7-preview.becoming366-website.pages.dev/app/";

function stagingEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_STAGING_ADMIN_TOKEN: TEST_PEPPER,
    LETTER_VAULT_MASTER_KEY_V1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    RESEND_API_KEY: "re_test_not_real",
    LETTER_VAULT_UI_BASE_URL:
      "https://letter-vault-phase7-preview.becoming366-website.pages.dev",
    ...overrides,
  };
}

function welcomeRequest(
  env: Env,
  body: Record<string, string> = {},
): Request {
  return new Request("https://example.com/v1/staging/entitlements/issue-welcome", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Letter-Vault-Staging-Admin": env.LETTER_VAULT_STAGING_ADMIN_TOKEN ?? "",
    },
    body: JSON.stringify({
      purchaser_email: SINK,
      external_order_ref: ORDER_REF,
      ...body,
    }),
  });
}

function issuedRow() {
  return {
    id: ENTITLEMENT_ID,
    purchaser_email: SINK,
    status: "active",
    letters_allowed: 1,
    letters_used: 0,
    product_type: "SINGLE",
    collection_mechanism: "SINGLE",
    display_title: null,
    template_key: null,
    template_config: null,
  };
}

function existingOrderRow() {
  return {
    id: ENTITLEMENT_ID,
    source: "manual_staging",
    external_order_ref: ORDER_REF,
    purchaser_email: SINK,
    status: "active",
    letters_allowed: 1,
    letters_used: 0,
    product_type: "SINGLE",
    collection_mechanism: "SINGLE",
    display_title: null,
  };
}

function orderConflict(): EntitlementWriteError {
  return new EntitlementWriteError(
    `duplicate key value violates unique constraint "${ENTITLEMENT_SOURCE_ORDER_REF_INDEX}"`,
    "23505",
    `Key (source, external_order_ref)=(manual_staging, ${ORDER_REF}) already exists.`,
  );
}

vi.mock("../src/db/vault", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/db/vault")>();
  return {
    ...actual,
    insertEntitlementExtended: vi.fn(),
    findEntitlementBySourceOrderRef: vi.fn(),
  };
});

vi.mock("../src/db/email-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/db/email-store")>();
  return {
    ...actual,
    insertOutboundQueued: vi.fn(async () => ({
      row: { id: "out-welcome-1" },
      duplicate: false,
    })),
    markOutboundSending: vi.fn(async () => {}),
    markOutboundSendResult: vi.fn(async () => ({})),
  };
});

vi.mock("../src/email/resend-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/email/resend-client")>();
  return {
    ...actual,
    sendViaResend: vi.fn(async () => ({
      ok: true,
      providerMessageId: "msg-welcome-1",
      errorSummary: null,
      httpStatus: 200,
    })),
  };
});

import * as emailStore from "../src/db/email-store";
import * as vaultDb from "../src/db/vault";
import { sendViaResend } from "../src/email/resend-client";
import { handleStagingWelcomeIssue } from "../src/routes/welcome-issue";

function sentAccessCode(): string {
  const input = vi.mocked(sendViaResend).mock.calls[0]?.[1] as
    | { text?: string }
    | undefined;
  const match = input?.text?.match(/LV-[A-Za-z0-9_-]+/);
  if (!match) throw new Error("welcome email did not contain an access code");
  return match[0];
}

describe("welcome email template", () => {
  it("renders the site-matched welcome html and a plain-text copy", () => {
    const content = buildWelcomeAccessEmail({
      accessCode: "LV-example-code",
      vaultEntryUrl: ENTRY_URL,
    });
    expect(content.subject).toBe("Your Letter Vault access");
    expect(content.html).toContain("The Letter Vault");
    expect(content.html).toContain("Write today. Deliver someday.");
    expect(content.html).toContain("Your Vault is ready.");
    expect(content.html).toContain("#faf7f2");
    expect(content.html).toContain("#b8956a");
    expect(content.html).toContain("#2a2826");
    const entryFormUrl = `${ENTRY_URL}#enter`;
    const siteRoot = new URL(ENTRY_URL).origin;
    const hrefs = [...content.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    expect(hrefs[0]).toBe(entryFormUrl);
    expect(hrefs[1]).toBe(entryFormUrl);
    expect(hrefs).toContain(
      `${siteRoot}/privacy-safety/?lang=en#terms-of-service`,
    );
    expect(hrefs).toContain(`${siteRoot}/refund-policy.html?lang=en`);
    expect(hrefs).toContain(`${siteRoot}/privacy-safety/?lang=en`);
    expect(hrefs).toContain(`${siteRoot}/contract-withdrawal.html?lang=en`);
    expect(hrefs).not.toContain(`${siteRoot}/terms.html`);
    expect(hrefs).toContain("mailto:hello@becoming366.com");
    expect(hrefs.every((href) => !href.includes("LV-example-code"))).toBe(true);
    expect(content.html).toContain("ENTER YOUR VAULT →");
    expect(content.html).toContain("LV-example-code");
    expect(content.html).toContain("Purchase confirmation");
    expect(content.html).not.toContain("<img");
    expect(content.text).toContain("LV-example-code");
    expect(content.text).toContain(entryFormUrl);
    expect(content.text).toContain("hello@becoming366.com");
    expect(content.text).toContain("Withdraw from this contract");
    expect(content.text).toContain("The Letter Vault · Becoming 366");
    expect(content.html.toLowerCase()).not.toContain("letter body");
    expect(content.text.toLowerCase()).not.toContain("letter body");
  });

  it("keeps the access code as escaped plain text", () => {
    const content = buildWelcomeAccessEmail({
      accessCode: "LV-<copy>",
      vaultEntryUrl: ENTRY_URL,
    });
    expect(content.html).toContain("LV-&lt;copy&gt;");
    expect(content.html).not.toContain("LV-<copy>");
    expect(content.text).toContain("LV-<copy>");
  });

  it("escapes title and body in the shared shell", () => {
    const content = renderBrandedEmail({
      subject: "Subject",
      title: "<script>",
      blocks: [{ text: "a < b" }],
      footer: "Footer & co",
    });
    expect(content.html).toContain("&lt;script&gt;");
    expect(content.html).toContain("a &lt; b");
    expect(content.html).toContain("Footer &amp; co");
    expect(content.html).not.toContain("<script>");
  });
});

describe("staging welcome issuance", () => {
  beforeEach(() => {
    vi.mocked(vaultDb.insertEntitlementExtended).mockReset();
    vi.mocked(vaultDb.findEntitlementBySourceOrderRef).mockReset();
    vi.mocked(emailStore.insertOutboundQueued).mockReset();
    vi.mocked(emailStore.markOutboundSending).mockReset();
    vi.mocked(emailStore.markOutboundSendResult).mockReset();
    vi.mocked(sendViaResend).mockReset();

    vi.mocked(vaultDb.insertEntitlementExtended).mockResolvedValue(issuedRow());
    vi.mocked(emailStore.insertOutboundQueued).mockResolvedValue({
      row: { id: "out-welcome-1" } as never,
      duplicate: false,
    });
    vi.mocked(emailStore.markOutboundSending).mockResolvedValue();
    vi.mocked(emailStore.markOutboundSendResult).mockResolvedValue({} as never);
    vi.mocked(sendViaResend).mockResolvedValue({
      ok: true,
      providerMessageId: "msg-welcome-1",
      errorSummary: null,
      httpStatus: 200,
    });
  });

  it("rejects the route outside staging and without the admin header", async () => {
    const production = await handleStagingWelcomeIssue(
      welcomeRequest(stagingEnv({ VAULT_ENV: "production" })),
      stagingEnv({ VAULT_ENV: "production" }),
    );
    expect(production.status).toBe(403);

    const missingHeader = await handleStagingWelcomeIssue(
      new Request("https://example.com/v1/staging/entitlements/issue-welcome", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purchaser_email: SINK,
          external_order_ref: ORDER_REF,
        }),
      }),
      stagingEnv(),
    );
    expect(missingHeader.status).toBe(401);
    expect(sendViaResend).not.toHaveBeenCalled();
    expect(vaultDb.insertEntitlementExtended).not.toHaveBeenCalled();
  });

  it("accepts only an isolated delivered+ address", async () => {
    const sharedSink = await handleStagingWelcomeIssue(
      welcomeRequest(stagingEnv(), { purchaser_email: "delivered@resend.dev" }),
      stagingEnv(),
    );
    expect(sharedSink.status).toBe(400);

    const example = await handleStagingWelcomeIssue(
      welcomeRequest(stagingEnv(), { purchaser_email: "buyer@example.com" }),
      stagingEnv(),
    );
    expect(example.status).toBe(400);
    expect(vaultDb.insertEntitlementExtended).not.toHaveBeenCalled();
    expect(sendViaResend).not.toHaveBeenCalled();
  });

  it("issues one entitlement and sends one welcome email", async () => {
    const env = stagingEnv();
    const response = await handleStagingWelcomeIssue(welcomeRequest(env), env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;

    expect(body.outcome).toBe("issued");
    expect(body.entitlement_id).toBe(ENTITLEMENT_ID);
    expect(body.email_sent).toBe(true);
    expect(body.welcome_email).toBe("sent");
    expect(body.access_code_in_response).toBe(false);
    expect(body.raw_code_in_db).toBe(false);
    expect(body).not.toHaveProperty("access_code");
    expect(body.idempotency_key).toBe(
      welcomeEmailIdempotencyKey("manual_staging", ORDER_REF),
    );

    expect(vaultDb.insertEntitlementExtended).toHaveBeenCalledTimes(1);
    expect(vaultDb.insertEntitlementExtended).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        source: "manual_staging",
        external_order_ref: ORDER_REF,
        purchaser_email: SINK,
        letters_allowed: 1,
        product_type: "SINGLE",
        status: "active",
      }),
    );
    const storedHash = vi.mocked(vaultDb.insertEntitlementExtended).mock.calls[0][1]
      .access_code_hash;
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);

    expect(emailStore.insertOutboundQueued).toHaveBeenCalledTimes(1);
    expect(emailStore.insertOutboundQueued).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        idempotency_key: "WELCOME-manual_staging-DUMMY-WELCOME-001",
        recipient_email: SINK,
        email_type: "welcome",
        entitlement_ref: ENTITLEMENT_ID,
      }),
    );
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(sendViaResend).mock.calls[0][1];
    expect(sent.to).toBe(SINK);
    expect(sent.html).toContain(sentAccessCode());
    expect(sent.text).toContain(sentAccessCode());
    expect(sent.html).toContain("The Letter Vault");
    expect(JSON.stringify(body)).not.toContain(sentAccessCode());
    expect(storedHash).not.toContain(sentAccessCode());
  });

  it("returns the existing entitlement on a repeated order without a second email", async () => {
    const env = stagingEnv();
    await handleStagingWelcomeIssue(welcomeRequest(env), env);

    vi.mocked(vaultDb.insertEntitlementExtended).mockRejectedValueOnce(orderConflict());
    vi.mocked(vaultDb.findEntitlementBySourceOrderRef).mockResolvedValue(existingOrderRow());

    const response = await handleStagingWelcomeIssue(welcomeRequest(env), env);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.outcome).toBe("already_issued");
    expect(body.entitlement_id).toBe(ENTITLEMENT_ID);
    expect(body.email_sent).toBe(false);
    expect(body.welcome_email).toBe("skipped");
    expect(body.recovery).toBe("access_recovery");
    expect(body).not.toHaveProperty("access_code");
    expect(JSON.stringify(body)).not.toContain(sentAccessCode());

    expect(vaultDb.insertEntitlementExtended).toHaveBeenCalledTimes(2);
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    expect(emailStore.insertOutboundQueued).toHaveBeenCalledTimes(1);
  });

  it("lets only one of two concurrent requests send the welcome email", async () => {
    const env = stagingEnv();
    let started = 0;
    let releaseBoth: () => void = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });

    vi.mocked(vaultDb.insertEntitlementExtended).mockImplementation(async () => {
      started += 1;
      const mine = started;
      if (started === 2) releaseBoth();
      await bothStarted;
      if (mine === 1) return issuedRow();
      throw orderConflict();
    });
    vi.mocked(vaultDb.findEntitlementBySourceOrderRef).mockResolvedValue(existingOrderRow());

    const [first, second] = await Promise.all([
      handleStagingWelcomeIssue(welcomeRequest(env), env),
      handleStagingWelcomeIssue(welcomeRequest(env), env),
    ]);
    const bodies = [
      (await first.json()) as { outcome: string },
      (await second.json()) as { outcome: string },
    ];
    expect(bodies.map((body) => body.outcome).sort()).toEqual([
      "already_issued",
      "issued",
    ]);
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    expect(emailStore.insertOutboundQueued).toHaveBeenCalledTimes(1);
    expect(vaultDb.insertEntitlementExtended).toHaveBeenCalledTimes(2);
    const raw = JSON.stringify(bodies);
    expect(raw).not.toContain(sentAccessCode());
    expect(raw).not.toContain("access_code_hash");
  });

  it("does not issue a second code when the welcome send fails", async () => {
    const env = stagingEnv();
    vi.mocked(sendViaResend).mockResolvedValueOnce({
      ok: false,
      providerMessageId: null,
      errorSummary: "validation_error",
      httpStatus: 422,
    });

    const first = await handleStagingWelcomeIssue(welcomeRequest(env), env);
    expect(first.status).toBe(200);
    const failed = (await first.json()) as Record<string, unknown>;
    expect(failed.outcome).toBe("issued");
    expect(failed.email_sent).toBe(false);
    expect(failed.welcome_email).toBe("failed");
    expect(failed.recovery).toBe("access_recovery");
    expect(failed).not.toHaveProperty("access_code");
    expect(emailStore.markOutboundSendResult).toHaveBeenCalledWith(
      env,
      "out-welcome-1",
      expect.objectContaining({ ok: false, errorSummary: "validation_error" }),
    );

    vi.mocked(vaultDb.insertEntitlementExtended).mockRejectedValueOnce(orderConflict());
    vi.mocked(vaultDb.findEntitlementBySourceOrderRef).mockResolvedValue(existingOrderRow());

    const second = await handleStagingWelcomeIssue(welcomeRequest(env), env);
    const replay = (await second.json()) as Record<string, unknown>;
    expect(replay.outcome).toBe("already_issued");
    expect(replay.email_sent).toBe(false);
    expect(replay).not.toHaveProperty("access_code");
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    expect(emailStore.insertOutboundQueued).toHaveBeenCalledTimes(1);
    expect(vaultDb.insertEntitlementExtended).toHaveBeenCalledTimes(2);
  });
});

describe("worker router welcome issue", () => {
  it("routes POST /v1/staging/entitlements/issue-welcome", async () => {
    const worker = (await import("../src/index")).default;
    const response = await worker.fetch(
      new Request("https://example.com/v1/staging/entitlements/issue-welcome", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purchaser_email: "delivered@resend.dev",
          external_order_ref: ORDER_REF,
        }),
      }),
      stagingEnv(),
    );
    expect(response.status).toBe(401);
  });
});
