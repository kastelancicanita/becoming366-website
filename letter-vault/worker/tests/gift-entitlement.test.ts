import { describe, expect, it, vi, afterEach } from "vitest";
import type { Env } from "../src/env";
import {
  GIFT_DISPLAY_TITLE,
  GIFT_SOURCE,
  assertGiftEntitlementPolicy,
  buildGiftOrderRef,
  isGiftEntitlement,
  normalizeGiftKey,
} from "../src/lib/gift-entitlement";
import { welcomeEmailIdempotencyKey } from "../src/lib/idempotency-keys";
import { assertProductionEntitlement } from "../src/lib/production-data-guard";

const productionEnv = (overrides: Partial<Env> = {}): Env => ({
  VAULT_ENV: "production",
  LETTER_VAULT_ACCESS_PEPPER: "test-pepper-32-chars-minimum!!",
  LETTER_VAULT_PRODUCTION_ADMIN_TOKEN: "admin-token-test",
  LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  RESEND_API_KEY: "re_test_key",
  ...overrides,
});

describe("gift entitlement policy", () => {
  it("builds and validates gift order refs", () => {
    expect(normalizeGiftKey("IG-Giveaway-Maria")).toBe("ig-giveaway-maria");
    expect(normalizeGiftKey("gift-already-prefixed")).toBeNull();
    expect(normalizeGiftKey("Bad Key!")).toBeNull();
    expect(buildGiftOrderRef("ig-giveaway-maria")).toBe("GIFT-ig-giveaway-maria");
  });

  it("allows properly tagged gift rows in production vault", () => {
    expect(
      assertProductionEntitlement({
        source: "gift",
        external_order_ref: "GIFT-ig-giveaway-maria",
      }),
    ).toBeNull();
    expect(
      isGiftEntitlement({
        source: "gift",
        external_order_ref: "GIFT-ig-giveaway-maria",
      }),
    ).toBe(true);
  });

  it("blocks mismatched gift tagging", () => {
    expect(
      assertGiftEntitlementPolicy({
        source: "gift",
        external_order_ref: "STRIPE-cs_live_x",
      }),
    ).toBe("gift_entitlement_ref_invalid");
    expect(
      assertGiftEntitlementPolicy({
        source: "stripe",
        external_order_ref: "GIFT-ig-giveaway-maria",
      }),
    ).toBe("gift_entitlement_source_invalid");
  });

  it("keeps gift distinct from internal_test and dummy rows", () => {
    expect(
      assertProductionEntitlement({
        source: "internal_test",
        external_order_ref: "INTERNAL_TEST-abc",
      }),
    ).toBeNull();
    expect(
      assertProductionEntitlement({
        source: "manual_staging",
        external_order_ref: "DUMMY-123",
      }),
    ).toBeTruthy();
    expect(
      isGiftEntitlement({
        source: "internal_test",
        external_order_ref: "INTERNAL_TEST-abc",
      }),
    ).toBe(false);
  });

  it("builds a stable welcome idempotency key for gifts", () => {
    expect(welcomeEmailIdempotencyKey("gift", "GIFT-ig-giveaway-maria")).toBe(
      "WELCOME-gift-GIFT-ig-giveaway-maria",
    );
  });
});

describe("POST /v1/production/ops/issue-gift-entitlement", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("returns 403 outside production", async () => {
    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const res = await handleProductionIssueGiftEntitlement(
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purchaser_email: "friend@gmail.com",
          gift_key: "ig-giveaway-maria",
        }),
      }),
      { VAULT_ENV: "staging" },
    );
    expect(res.status).toBe(403);
  });

  it("requires admin token and gift_key", async () => {
    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const noAdmin = await handleProductionIssueGiftEntitlement(
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purchaser_email: "friend@gmail.com",
          gift_key: "ig-giveaway-maria",
        }),
      }),
      productionEnv(),
    );
    expect(noAdmin.status).toBe(401);

    const noKey = await handleProductionIssueGiftEntitlement(
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "admin-token-test",
        },
        body: JSON.stringify({ purchaser_email: "friend@gmail.com" }),
      }),
      productionEnv(),
    );
    expect(noKey.status).toBe(400);
  });

  it("issues a single-letter gift with access code and gift email", async () => {
    const insertEntitlementExtended = vi.fn().mockResolvedValue({
      id: "ent-gift-1",
      purchaser_email: "friend@gmail.com",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      display_title: GIFT_DISPLAY_TITLE,
    });
    const insertOutboundQueued = vi.fn().mockResolvedValue({
      row: { id: "out-1" },
      duplicate: false,
    });
    const markOutboundSending = vi.fn().mockResolvedValue(undefined);
    const markOutboundSendResult = vi.fn().mockResolvedValue(undefined);
    const sendViaResend = vi.fn().mockResolvedValue({
      ok: true,
      providerMessageId: "re_123",
      errorSummary: null,
      httpStatus: 200,
    });

    vi.doMock("../src/db/vault", async () => {
      const actual = await vi.importActual<typeof import("../src/db/vault")>(
        "../src/db/vault",
      );
      return {
        ...actual,
        insertEntitlementExtended,
        findEntitlementBySourceOrderRef: vi.fn(),
      };
    });
    vi.doMock("../src/db/email-store", () => ({
      insertOutboundQueued,
      markOutboundSending,
      markOutboundSendResult,
    }));
    vi.doMock("../src/email/resend-client", () => ({
      sendViaResend,
    }));

    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const res = await handleProductionIssueGiftEntitlement(
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "admin-token-test",
        },
        body: JSON.stringify({
          purchaser_email: "friend@gmail.com",
          gift_key: "ig-giveaway-maria",
          locale: "hr",
        }),
      }),
      productionEnv(),
    );
    const body = (await res.json()) as {
      status: string;
      kind: string;
      access_code: string;
      external_order_ref: string;
      stripe_charge: boolean;
      affiliate_commission: boolean;
      email_sent: boolean;
      email_status: string;
      display_title: string;
    };

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.kind).toBe("gift");
    expect(body.access_code).toMatch(/^LV-/);
    expect(body.external_order_ref).toBe("GIFT-ig-giveaway-maria");
    expect(body.stripe_charge).toBe(false);
    expect(body.affiliate_commission).toBe(false);
    expect(body.email_sent).toBe(true);
    expect(body.email_status).toBe("sent");
    expect(body.display_title).toBe(GIFT_DISPLAY_TITLE);
    expect(insertEntitlementExtended).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        source: GIFT_SOURCE,
        external_order_ref: "GIFT-ig-giveaway-maria",
        product_type: "SINGLE",
        letters_allowed: 1,
        display_title: GIFT_DISPLAY_TITLE,
      }),
    );
    expect(insertOutboundQueued).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        idempotency_key: "WELCOME-gift-GIFT-ig-giveaway-maria",
        email_type: "welcome",
        provider: "resend",
      }),
    );
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    const sendArg = sendViaResend.mock.calls[0][1] as {
      subject: string;
      text: string;
    };
    expect(sendArg.subject).toMatch(/poklonjen/i);
    expect(sendArg.text).toMatch(/nije potvrda kupnje/i);
  });

  it("lets only one of two concurrent same gift_key requests create an entitlement", async () => {
    let started = 0;
    let releaseBoth: () => void = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const insertEntitlementExtended = vi.fn().mockImplementation(async () => {
      started += 1;
      const mine = started;
      if (started === 2) releaseBoth();
      await bothStarted;
      if (mine === 1) {
        return {
          id: "ent-gift-race-winner",
          purchaser_email: "friend@gmail.com",
          status: "active",
          letters_allowed: 1,
          letters_used: 0,
          product_type: "SINGLE",
          collection_mechanism: "SINGLE",
          display_title: GIFT_DISPLAY_TITLE,
        };
      }
      const actual = await vi.importActual<typeof import("../src/db/vault")>(
        "../src/db/vault",
      );
      throw new actual.EntitlementWriteError(
        `duplicate key value violates unique constraint "${actual.ENTITLEMENT_SOURCE_ORDER_REF_INDEX}"`,
        "23505",
        null,
      );
    });
    const findEntitlementBySourceOrderRef = vi.fn().mockResolvedValue({
      id: "ent-gift-race-winner",
      source: GIFT_SOURCE,
      external_order_ref: "GIFT-ig-giveaway-race",
      purchaser_email: "friend@gmail.com",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      display_title: GIFT_DISPLAY_TITLE,
    });
    const sendViaResend = vi.fn().mockResolvedValue({
      ok: true,
      providerMessageId: "re_race",
      errorSummary: null,
      httpStatus: 200,
    });

    vi.doMock("../src/db/vault", async () => {
      const actual = await vi.importActual<typeof import("../src/db/vault")>(
        "../src/db/vault",
      );
      return {
        ...actual,
        insertEntitlementExtended,
        findEntitlementBySourceOrderRef,
      };
    });
    vi.doMock("../src/db/email-store", () => ({
      insertOutboundQueued: vi.fn().mockResolvedValue({
        row: { id: "out-race" },
        duplicate: false,
      }),
      markOutboundSending: vi.fn().mockResolvedValue(undefined),
      markOutboundSendResult: vi.fn().mockResolvedValue(undefined),
    }));
    vi.doMock("../src/email/resend-client", () => ({ sendViaResend }));

    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const requestBody = {
      purchaser_email: "friend@gmail.com",
      gift_key: "ig-giveaway-race",
      send_email: false,
    };
    const makeRequest = () =>
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "admin-token-test",
        },
        body: JSON.stringify(requestBody),
      });

    const [first, second] = await Promise.all([
      handleProductionIssueGiftEntitlement(makeRequest(), productionEnv()),
      handleProductionIssueGiftEntitlement(makeRequest(), productionEnv()),
    ]);
    const bodies = [
      (await first.json()) as Record<string, unknown>,
      (await second.json()) as Record<string, unknown>,
    ];
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winner = bodies.find((body) => body.status === "ok");
    const loser = bodies.find((body) => body.error === "duplicate_gift_key");
    expect(winner?.entitlement_id).toBe("ent-gift-race-winner");
    expect(winner?.access_code).toMatch(/^LV-/);
    expect(loser?.entitlement_id).toBe("ent-gift-race-winner");
    expect(loser).not.toHaveProperty("access_code");
    expect(loser?.access_code_in_response).toBe(false);
    expect(insertEntitlementExtended).toHaveBeenCalledTimes(2);
    expect(findEntitlementBySourceOrderRef).toHaveBeenCalledTimes(1);

    const raw = JSON.stringify(bodies);
    expect(raw).not.toContain("access_code_hash");
    const winnerCode = String(winner?.access_code ?? "");
    expect(JSON.stringify(loser)).not.toContain(winnerCode);
  });

  it("keeps the issued access code when Resend fails and blocks a second entitlement on retry", async () => {
    const insertEntitlementExtended = vi
      .fn()
      .mockResolvedValueOnce({
        id: "ent-gift-email-fail",
        purchaser_email: "friend@gmail.com",
        status: "active",
        letters_allowed: 1,
        letters_used: 0,
        product_type: "SINGLE",
        collection_mechanism: "SINGLE",
        display_title: GIFT_DISPLAY_TITLE,
      })
      .mockImplementationOnce(async () => {
        const actual = await vi.importActual<typeof import("../src/db/vault")>(
          "../src/db/vault",
        );
        throw new actual.EntitlementWriteError(
          `duplicate key value violates unique constraint "${actual.ENTITLEMENT_SOURCE_ORDER_REF_INDEX}"`,
          "23505",
          null,
        );
      });
    const findEntitlementBySourceOrderRef = vi.fn().mockResolvedValue({
      id: "ent-gift-email-fail",
      source: GIFT_SOURCE,
      external_order_ref: "GIFT-ig-giveaway-email-fail",
      purchaser_email: "friend@gmail.com",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      display_title: GIFT_DISPLAY_TITLE,
    });
    const insertOutboundQueued = vi.fn().mockResolvedValue({
      row: { id: "out-fail" },
      duplicate: false,
    });
    const markOutboundSendResult = vi.fn().mockResolvedValue(undefined);
    const sendViaResend = vi.fn().mockResolvedValue({
      ok: false,
      providerMessageId: null,
      errorSummary: "validation_error",
      httpStatus: 422,
    });
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    vi.doMock("../src/db/vault", async () => {
      const actual = await vi.importActual<typeof import("../src/db/vault")>(
        "../src/db/vault",
      );
      return {
        ...actual,
        insertEntitlementExtended,
        findEntitlementBySourceOrderRef,
      };
    });
    vi.doMock("../src/db/email-store", () => ({
      insertOutboundQueued,
      markOutboundSending: vi.fn().mockResolvedValue(undefined),
      markOutboundSendResult,
    }));
    vi.doMock("../src/email/resend-client", () => ({ sendViaResend }));

    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const makeRequest = () =>
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "admin-token-test",
        },
        body: JSON.stringify({
          purchaser_email: "friend@gmail.com",
          gift_key: "ig-giveaway-email-fail",
          locale: "en",
        }),
      });

    const first = await handleProductionIssueGiftEntitlement(
      makeRequest(),
      productionEnv(),
    );
    const issued = (await first.json()) as {
      status: string;
      access_code: string;
      email_sent: boolean;
      email_status: string;
      recovery: string;
      delivery_instructions: string;
    };

    expect(first.status).toBe(200);
    expect(issued.status).toBe("ok");
    expect(issued.email_sent).toBe(false);
    expect(issued.email_status).toBe("failed");
    expect(issued.access_code).toMatch(/^LV-/);
    expect(issued.recovery).toBe("access_recovery");
    expect(issued.delivery_instructions).toMatch(/access recovery/i);
    expect(markOutboundSendResult).toHaveBeenCalledWith(
      expect.anything(),
      "out-fail",
      expect.objectContaining({ ok: false, errorSummary: "validation_error" }),
    );

    const logged = infoSpy.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("gift_entitlement_issued");
    expect(logged).not.toContain(issued.access_code);
    expect(logged).not.toContain("access_code");
    infoSpy.mockRestore();

    const second = await handleProductionIssueGiftEntitlement(
      makeRequest(),
      productionEnv(),
    );
    const replay = (await second.json()) as {
      error: string;
      entitlement_id: string;
      access_code?: string;
      recovery: string;
    };

    expect(second.status).toBe(409);
    expect(replay.error).toBe("duplicate_gift_key");
    expect(replay.entitlement_id).toBe("ent-gift-email-fail");
    expect(replay.access_code).toBeUndefined();
    expect(replay.recovery).toBe("access_recovery");
    expect(insertEntitlementExtended).toHaveBeenCalledTimes(2);
    expect(sendViaResend).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(replay)).not.toContain(issued.access_code);
  });

  it("rejects a repeated gift_key without issuing a second code", async () => {
    vi.doMock("../src/db/vault", async () => {
      const actual = await vi.importActual<typeof import("../src/db/vault")>(
        "../src/db/vault",
      );
      return {
        ...actual,
        insertEntitlementExtended: vi.fn().mockRejectedValue(
          new actual.EntitlementWriteError(
            `duplicate key value violates unique constraint "${actual.ENTITLEMENT_SOURCE_ORDER_REF_INDEX}"`,
            "23505",
            null,
          ),
        ),
        findEntitlementBySourceOrderRef: vi.fn().mockResolvedValue({
          id: "ent-existing",
          source: GIFT_SOURCE,
          external_order_ref: "GIFT-ig-giveaway-maria",
          purchaser_email: "friend@gmail.com",
          status: "active",
          letters_allowed: 1,
          letters_used: 0,
          product_type: "SINGLE",
          collection_mechanism: "SINGLE",
          display_title: GIFT_DISPLAY_TITLE,
        }),
      };
    });
    vi.doMock("../src/db/email-store", () => ({
      insertOutboundQueued: vi.fn(),
      markOutboundSending: vi.fn(),
      markOutboundSendResult: vi.fn(),
    }));
    vi.doMock("../src/email/resend-client", () => ({
      sendViaResend: vi.fn(),
    }));

    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const res = await handleProductionIssueGiftEntitlement(
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "admin-token-test",
        },
        body: JSON.stringify({
          purchaser_email: "friend@gmail.com",
          gift_key: "ig-giveaway-maria",
        }),
      }),
      productionEnv(),
    );
    const body = (await res.json()) as {
      error: string;
      entitlement_id: string;
      access_code?: string;
      access_code_in_response: boolean;
    };

    expect(res.status).toBe(409);
    expect(body.error).toBe("duplicate_gift_key");
    expect(body.entitlement_id).toBe("ent-existing");
    expect(body.access_code).toBeUndefined();
    expect(body.access_code_in_response).toBe(false);
  });

  it("can skip email and still return the access code once", async () => {
    vi.doMock("../src/db/vault", async () => {
      const actual = await vi.importActual<typeof import("../src/db/vault")>(
        "../src/db/vault",
      );
      return {
        ...actual,
        insertEntitlementExtended: vi.fn().mockResolvedValue({
          id: "ent-gift-2",
          purchaser_email: "friend@gmail.com",
          status: "active",
          letters_allowed: 1,
          letters_used: 0,
          product_type: "SINGLE",
          collection_mechanism: "SINGLE",
          display_title: GIFT_DISPLAY_TITLE,
        }),
        findEntitlementBySourceOrderRef: vi.fn(),
      };
    });
    const insertOutboundQueued = vi.fn();
    vi.doMock("../src/db/email-store", () => ({
      insertOutboundQueued,
      markOutboundSending: vi.fn(),
      markOutboundSendResult: vi.fn(),
    }));
    vi.doMock("../src/email/resend-client", () => ({
      sendViaResend: vi.fn(),
    }));

    const { handleProductionIssueGiftEntitlement } = await import(
      "../src/routes/production-gifts"
    );
    const res = await handleProductionIssueGiftEntitlement(
      new Request("https://example.com/v1/production/ops/issue-gift-entitlement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "admin-token-test",
        },
        body: JSON.stringify({
          purchaser_email: "friend@gmail.com",
          gift_key: "partner-ana-demo",
          send_email: false,
        }),
      }),
      productionEnv(),
    );
    const body = (await res.json()) as {
      access_code: string;
      email_status: string;
      email_sent: boolean;
    };

    expect(res.status).toBe(200);
    expect(body.access_code).toMatch(/^LV-/);
    expect(body.email_sent).toBe(false);
    expect(body.email_status).toBe("not_requested");
    expect(insertOutboundQueued).not.toHaveBeenCalled();
  });
});
