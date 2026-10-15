import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLetterDeliveryTerminalAlert,
  buildSchedulerRunFailedAlert,
} from "../src/email/templates/ops-alert";
import { isTerminalDeliveryAlertStatus } from "../src/lib/ops-alert-constants";
import type { Env } from "../src/env";

const { sendViaResend } = vi.hoisted(() => ({
  sendViaResend: vi.fn(),
}));

vi.mock("../src/email/resend-client", () => ({
  sendViaResend,
  VAULT_SENDER: "test@example.com",
}));

import {
  isOpsAlertsEnabled,
  sendOpsAlertEmail,
} from "../src/db/ops-alerts";

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          gte: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: null, error: null })),
          })),
        })),
      })),
      upsert: vi.fn(async () => ({ error: null })),
    })),
  })),
}));

describe("ops alert templates", () => {
  const prodEnv = { VAULT_ENV: "production" } as Env;
  const stagingEnv = { VAULT_ENV: "staging" } as Env;

  it("includes four required sections for scheduler failure", () => {
    const email = buildSchedulerRunFailedAlert(prodEnv, "master_key_not_configured");
    expect(email.subject).toBe("Letter Vault — delivery scheduler failed");
    expect(email.text).toContain("1. What failed");
    expect(email.text).toContain("4. What you need to do next");
    expect(email.text).toContain("master_key_not_configured");
    expect(email.text).not.toContain("ciphertext");
  });

  it("prefixes staging subjects", () => {
    const email = buildSchedulerRunFailedAlert(stagingEnv, "test");
    expect(email.subject.startsWith("[STAGING]")).toBe(true);
  });

  it("builds terminal delivery alert with letter id", () => {
    const email = buildLetterDeliveryTerminalAlert(prodEnv, {
      publicLetterId: "LV-ABC12345",
      status: "BOUNCED",
      errorHint: "hard_bounce",
    });
    expect(email.text).toContain("LV-ABC12345");
    expect(email.text).toContain("Customer / recipient action needed?");
    expect(email.text).not.toContain("@");
  });

  it("identifies terminal alert statuses", () => {
    expect(isTerminalDeliveryAlertStatus("BOUNCED")).toBe(true);
    expect(isTerminalDeliveryAlertStatus("FAILED")).toBe(true);
    expect(isTerminalDeliveryAlertStatus("BLOCKED")).toBe(true);
    expect(isTerminalDeliveryAlertStatus("RETRY_REQUIRED")).toBe(false);
    expect(isTerminalDeliveryAlertStatus("DELIVERED")).toBe(false);
  });
});

describe("ops alert sending", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendViaResend.mockResolvedValue({
      ok: true,
      providerMessageId: "ops-1",
      errorSummary: null,
      httpStatus: 200,
    });
  });

  it("is enabled on production by default", () => {
    expect(isOpsAlertsEnabled({ VAULT_ENV: "production" })).toBe(true);
  });

  it("is disabled when OPS_ALERTS_ENABLED=false", () => {
    expect(
      isOpsAlertsEnabled({
        VAULT_ENV: "production",
        OPS_ALERTS_ENABLED: "false",
      }),
    ).toBe(false);
  });

  it("sends to hello@becoming366.com via Resend", async () => {
    const result = await sendOpsAlertEmail(
      {
        VAULT_ENV: "production",
        SUPABASE_URL: "https://x.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "key",
        RESEND_API_KEY: "re_key",
      },
      {
        kind: "scheduler_run_failed",
        alertKey: "test_scheduler",
        subject: "Test",
        text: "Test body",
        html: "<p>Test</p>",
        cooldownMs: 1000,
      },
    );
    expect(result.sent).toBe(true);
    expect(sendViaResend).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        to: "hello@becoming366.com",
        subject: "Test",
      }),
    );
  });

  it("respects cooldown and skips duplicate send", async () => {
    const { createClient } = await import("@supabase/supabase-js");
    vi.mocked(createClient).mockReturnValueOnce({
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            gte: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({
                data: { alert_key: "test_scheduler" },
                error: null,
              })),
            })),
          })),
        })),
      })),
    } as never);

    const result = await sendOpsAlertEmail(
      {
        VAULT_ENV: "production",
        SUPABASE_URL: "https://x.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "key",
      },
      {
        kind: "scheduler_run_failed",
        alertKey: "test_scheduler",
        subject: "Test",
        text: "Test",
        html: "<p>Test</p>",
      },
    );
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("cooldown_active");
    expect(sendViaResend).not.toHaveBeenCalled();
  });
});
