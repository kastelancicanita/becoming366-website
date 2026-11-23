import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  buildLetterDeliveryTerminalAlert,
  buildSchedulerRunFailedAlert,
  buildUnconfirmedDeliveryAlert,
} from "../src/email/templates/ops-alert";
import {
  isTerminalDeliveryAlertStatus,
  OPS_ALERT_COOLDOWN_MS,
} from "../src/lib/ops-alert-constants";
import type { Env } from "../src/env";

const { sendViaResend } = vi.hoisted(() => ({
  sendViaResend: vi.fn(),
}));

vi.mock("../src/email/resend-client", () => ({
  sendViaResend,
  VAULT_SENDER: "test@example.com",
}));

import {
  alertUnconfirmedDelivery,
  isOpsAlertsEnabled,
  sendOpsAlertEmail,
} from "../src/db/ops-alerts";
import { notifyParkedUnconfirmedDeliveries } from "../src/delivery/scheduler";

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

  it("builds an unconfirmed-delivery alert with the public id only", () => {
    const email = buildUnconfirmedDeliveryAlert(stagingEnv, {
      publicLetterId: "LV-A20CDE2D",
      deliveryAtUtc: "2026-10-19T12:00:00+00:00",
    });
    expect(email.subject).toBe(
      "[STAGING] Letter Vault — delivery confirmation missing (LV-A20CDE2D)",
    );
    expect(email.text).toContain("LV-A20CDE2D");
    expect(email.text).toContain("2026-10-19T12:00:00+00:00");
    expect(email.text).toContain("delivery_confirmation_unconfirmed");
    expect(email.text).toContain("Do not automatically resend this letter.");
    expect(email.text).not.toContain("@");
    expect(email.html).not.toContain("@");
    expect(email.text).not.toContain("ciphertext");
    expect(email.text).not.toContain("Dear");
    expect(OPS_ALERT_COOLDOWN_MS.delivery_unconfirmed).toBe(24 * 60 * 60 * 1000);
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

type LetterFixture = {
  public_letter_id: string;
  delivery_at: string | null;
  status: string;
  last_error_category: string | null;
};

function unconfirmedAlertEnv(): Env {
  return {
    VAULT_ENV: "staging",
    SUPABASE_URL: "https://x.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "key",
    RESEND_API_KEY: "re_test",
  };
}

function mockLetterAndCooldown(letters: LetterFixture[]) {
  const cooldownKeys = new Set<string>();
  const writes: string[] = [];
  vi.mocked(createClient).mockImplementation(() => ({
    from(table: string) {
      if (table === "letter_vault_letters") {
        const filters: Array<[string, string]> = [];
        const builder = {
          select() {
            return builder;
          },
          eq(column: string, value: string) {
            filters.push([column, value]);
            return builder;
          },
          order() {
            return builder;
          },
          limit() {
            return builder;
          },
          update() {
            writes.push("letters.update");
            return builder;
          },
          then(
            onFulfilled: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) {
            const matched = letters.filter((row) =>
              filters.every(([column, value]) => row[column as keyof LetterFixture] === value),
            );
            return Promise.resolve({
              data: matched.map((row) => ({
                public_letter_id: row.public_letter_id,
                delivery_at: row.delivery_at,
              })),
              error: null,
            }).then(onFulfilled, onRejected);
          },
        };
        return builder;
      }
      if (table === "letter_vault_ops_alert_cooldown") {
        let key = "";
        return {
          select() {
            return this;
          },
          eq(_column: string, value: string) {
            key = value;
            return this;
          },
          gte() {
            return this;
          },
          async maybeSingle() {
            return {
              data: cooldownKeys.has(key) ? { alert_key: key } : null,
              error: null,
            };
          },
          async upsert(row: { alert_key: string }) {
            writes.push(`cooldown:${row.alert_key}`);
            cooldownKeys.add(row.alert_key);
            return { error: null };
          },
        };
      }
      writes.push(`unexpected:${table}`);
      return {};
    },
  }) as never);
  return { cooldownKeys, writes };
}

const resolvedLetter: LetterFixture = {
  public_letter_id: "LV-A20CDE2D",
  delivery_at: "2026-10-19T12:00:00+00:00",
  status: "DELIVERED",
  last_error_category: "delivery_confirmation_unconfirmed",
};

const parkedLetter: LetterFixture = {
  public_letter_id: "lv-b8548620",
  delivery_at: "2026-10-22T12:00:00+00:00",
  status: "PROCESSING",
  last_error_category: "delivery_confirmation_unconfirmed",
};

const otherCategoryLetter: LetterFixture = {
  public_letter_id: "LV-CCCCCCCC",
  delivery_at: "2026-10-22T12:00:00+00:00",
  status: "PROCESSING",
  last_error_category: "lease_expired",
};

const accessCodeShapedLetter: LetterFixture = {
  public_letter_id: "LV-abcdefghijklmnopqrstuvwx",
  delivery_at: "2026-10-22T12:00:00+00:00",
  status: "PROCESSING",
  last_error_category: "delivery_confirmation_unconfirmed",
};

describe("unconfirmed delivery admin alert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendViaResend.mockResolvedValue({
      ok: true,
      providerMessageId: "ops-unconfirmed",
      errorSummary: null,
      httpStatus: 200,
    });
  });

  it("alerts only a parked letter and skips a resolved one", async () => {
    const { cooldownKeys, writes } = mockLetterAndCooldown([
      resolvedLetter,
      parkedLetter,
      otherCategoryLetter,
      accessCodeShapedLetter,
    ]);

    await notifyParkedUnconfirmedDeliveries(unconfirmedAlertEnv());

    expect(sendViaResend).toHaveBeenCalledTimes(1);
    const payload = sendViaResend.mock.calls[0]?.[1] as {
      subject: string;
      text: string;
      html: string;
    };
    expect(payload.subject).toBe(
      "[STAGING] Letter Vault — delivery confirmation missing (LV-B8548620)",
    );
    expect(payload.text).toContain("LV-B8548620");
    expect(payload.text).toContain("2026-10-22T12:00:00+00:00");
    expect(payload.text).toContain("delivery_confirmation_unconfirmed");
    expect(payload.text).toContain("Do not automatically resend this letter.");
    expect(payload.text).not.toContain("LV-A20CDE2D");
    expect(payload.text).not.toContain("LV-CCCCCCCC");
    expect(payload.text).not.toContain("abcdefghijklmnopqrstuvwx");
    expect(payload.text).not.toContain("@");
    expect(payload.html).not.toContain("@");
    expect(cooldownKeys).toEqual(new Set(["delivery_unconfirmed:LV-B8548620"]));
    expect(writes).toEqual(["cooldown:delivery_unconfirmed:LV-B8548620"]);
  });

  it("does not send the same alert again inside the cooldown", async () => {
    mockLetterAndCooldown([parkedLetter]);

    await notifyParkedUnconfirmedDeliveries(unconfirmedAlertEnv());
    await notifyParkedUnconfirmedDeliveries(unconfirmedAlertEnv());

    expect(sendViaResend).toHaveBeenCalledTimes(1);
  });

  it("keeps going when the admin alert cannot be sent", async () => {
    const secondParked: LetterFixture = {
      ...parkedLetter,
      public_letter_id: "LV-D00D00D0",
      delivery_at: "2026-10-23T12:00:00+00:00",
    };
    const { cooldownKeys, writes } = mockLetterAndCooldown([parkedLetter, secondParked]);
    sendViaResend
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({
        ok: true,
        providerMessageId: "ops-next",
        errorSummary: null,
        httpStatus: 200,
      });

    await expect(
      notifyParkedUnconfirmedDeliveries(unconfirmedAlertEnv()),
    ).resolves.toBeUndefined();

    expect(sendViaResend).toHaveBeenCalledTimes(2);
    expect(cooldownKeys).toEqual(new Set(["delivery_unconfirmed:LV-D00D00D0"]));
    expect(writes).not.toContain("letters.update");
  });

  it("does not record cooldown when Resend refuses the alert", async () => {
    const { cooldownKeys, writes } = mockLetterAndCooldown([parkedLetter]);
    sendViaResend.mockResolvedValue({
      ok: false,
      providerMessageId: null,
      errorSummary: "send_failed",
      httpStatus: 500,
    });

    await expect(
      notifyParkedUnconfirmedDeliveries(unconfirmedAlertEnv()),
    ).resolves.toBeUndefined();

    expect(sendViaResend).toHaveBeenCalledTimes(1);
    expect(cooldownKeys.size).toBe(0);
    expect(writes).not.toContain("letters.update");
  });

  it("does not throw when the parked-letter read fails", async () => {
    vi.mocked(createClient).mockImplementation(() => {
      throw new Error("supabase down");
    });

    await expect(
      notifyParkedUnconfirmedDeliveries(unconfirmedAlertEnv()),
    ).resolves.toBeUndefined();
    expect(sendViaResend).not.toHaveBeenCalled();
  });

  it("rejects an access-code-shaped id and a delivery value that is not a timestamp", async () => {
    mockLetterAndCooldown([]);

    const rejected = await alertUnconfirmedDelivery(unconfirmedAlertEnv(), {
      publicLetterId: "LV-abcdefghijklmnopqrstuvwx",
      deliveryAtUtc: "2026-10-22T12:00:00+00:00",
    });
    expect(rejected).toEqual({ sent: false, reason: "invalid_public_letter_id" });
    expect(sendViaResend).not.toHaveBeenCalled();

    const sent = await alertUnconfirmedDelivery(unconfirmedAlertEnv(), {
      publicLetterId: "LV-A20CDE2D",
      deliveryAtUtc: "recipient@example.com",
    });
    expect(sent.sent).toBe(true);
    const payload = sendViaResend.mock.calls[0]?.[1] as { text: string; html: string; subject: string };
    expect(payload.subject.startsWith("[STAGING] ")).toBe(true);
    expect(payload.text).toContain("unknown");
    expect(payload.text).not.toContain("recipient@example.com");
    expect(payload.text).not.toContain("@");
    expect(payload.html).not.toContain("@");
  });
});
