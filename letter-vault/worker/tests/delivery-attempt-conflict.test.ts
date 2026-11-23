import { describe, expect, it, vi, beforeEach } from "vitest";
import type { LetterRow } from "../src/db/letters";
import type { Env } from "../src/env";
import { decideDuplicateDeliveryAttempt } from "../src/lib/delivery-attempt-conflict";
import { PROCESSING_LEASE_SECONDS } from "../src/delivery/status";

const resendSend = vi.fn();
const insertOutboundQueued = vi.fn();
const startDeliveryAttempt = vi.fn();
const finishDeliveryAttempt = vi.fn(async () => {});
const updateLetterAfterDelivery = vi.fn(async () => {});
const findDeliveryAttempt = vi.fn();
const findOutboundByIdempotencyKey = vi.fn();
const noteUnconfirmedDelivery = vi.fn(async () => {});

vi.mock("../src/email/delivery-provider", () => ({
  getDeliveryProvider: () => ({
    id: "resend",
    sendFutureDelivery: (...args: unknown[]) => resendSend(...args),
  }),
}));

vi.mock("../src/crypto/envelope", () => ({
  verifyEnvelope: vi.fn(async () => true),
  decryptPayload: vi.fn(async () => new TextEncoder().encode("Dear Emma,\n\nYou are loved.")),
}));

vi.mock("../src/db/email-store", () => ({
  insertOutboundQueued: (...args: unknown[]) => insertOutboundQueued(...args),
  markOutboundSending: vi.fn(async () => {}),
  markOutboundSendResult: vi.fn(async () => {}),
  findOutboundByIdempotencyKey: (...args: unknown[]) => findOutboundByIdempotencyKey(...args),
}));

vi.mock("../src/db/letters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/db/letters")>();
  return {
    ...actual,
    startDeliveryAttempt: (...args: unknown[]) => startDeliveryAttempt(...args),
    finishDeliveryAttempt: (...args: unknown[]) => finishDeliveryAttempt(...args),
    updateLetterAfterDelivery: (...args: unknown[]) => updateLetterAfterDelivery(...args),
    findDeliveryAttempt: (...args: unknown[]) => findDeliveryAttempt(...args),
    noteUnconfirmedDelivery: (...args: unknown[]) => noteUnconfirmedDelivery(...args),
    letterToEnvelope: (letter: LetterRow) => letter,
  };
});

import { processClaimedLetter } from "../src/delivery/scheduler";

const UNIQUE =
  'duplicate key value violates unique constraint "letter_vault_delivery_attempts_unique"';

function stagingEnv(): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_MASTER_KEY_V1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    RESEND_API_KEY: "re_test_key",
  };
}

function baseLetter(overrides: Partial<LetterRow> = {}): LetterRow {
  return {
    id: "00000000-0000-4000-8000-000000000099",
    label: "test",
    purchaser_email: "buyer@example.com",
    recipient_email: "friend@example.com",
    delivery_at: new Date(Date.now() - 60_000).toISOString(),
    delivery_timezone: "UTC",
    status: "PROCESSING",
    delivery_email_verified_at: "2026-01-01T00:00:00.000Z",
    delivery_email_mode: "verified",
    ciphertext_b64: "x",
    ciphertext_nonce_b64: "x",
    wrapped_dek_b64: "x",
    wrap_nonce_b64: "x",
    master_key_version: "v1",
    content_hash: "x",
    processing_lease_until: null,
    processing_claimed_by: "worker",
    attempt_count: 0,
    max_attempts: 3,
    entitlement_ref: null,
    last_error_category: null,
    provider_message_id: null,
    sent_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    recipient_context: { relationship: "My friend" },
    cancelled_at: null,
    ...overrides,
  };
}

describe("duplicate delivery attempt", () => {
  beforeEach(() => {
    resendSend.mockReset();
    insertOutboundQueued.mockReset();
    startDeliveryAttempt.mockReset();
    finishDeliveryAttempt.mockClear();
    updateLetterAfterDelivery.mockClear();
    findDeliveryAttempt.mockReset();
    findOutboundByIdempotencyKey.mockReset();
    noteUnconfirmedDelivery.mockClear();
    resendSend.mockResolvedValue({
      ok: true,
      providerId: "resend",
      providerMessageId: "msg_new",
      errorSummary: null,
    });
    insertOutboundQueued.mockResolvedValue({
      row: { id: "out-1", provider_message_id: null, status: "queued" },
      duplicate: false,
    });
  });

  it("treats a recorded send as already delivered and does not send again", () => {
    const decision = decideDuplicateDeliveryAttempt({
      existingResultStatus: "sent",
      existingProviderMessageId: "msg_existing",
      existingStartedAt: new Date().toISOString(),
      outboundStatus: "sent",
      outboundProviderMessageId: "msg_existing",
      nowMs: Date.now(),
    });
    expect(decision).toEqual({
      action: "already_sent",
      providerMessageId: "msg_existing",
    });
  });

  it("leaves a fresh sending attempt alone instead of parking it", () => {
    const decision = decideDuplicateDeliveryAttempt({
      existingResultStatus: "processing",
      existingProviderMessageId: null,
      existingStartedAt: new Date().toISOString(),
      outboundStatus: "sending",
      outboundProviderMessageId: null,
      nowMs: Date.now(),
    });
    expect(decision.action).toBe("leave_in_progress");
  });

  it("leaves a fresh in-progress attempt alone", () => {
    const decision = decideDuplicateDeliveryAttempt({
      existingResultStatus: "processing",
      existingProviderMessageId: null,
      existingStartedAt: new Date().toISOString(),
      outboundStatus: "sending",
      outboundProviderMessageId: null,
      nowMs: Date.now(),
    });
    expect(decision.action).toBe("leave_in_progress");
  });

  it("retries a failed attempt with the next number", () => {
    const decision = decideDuplicateDeliveryAttempt({
      existingResultStatus: "failed",
      existingProviderMessageId: null,
      existingStartedAt: new Date(Date.now() - 60_000).toISOString(),
      outboundStatus: "failed",
      outboundProviderMessageId: null,
      nowMs: Date.now(),
    });
    expect(decision.action).toBe("retry_next");
  });

  it("does not retry when the provider was called but the confirmation was not stored", () => {
    const decision = decideDuplicateDeliveryAttempt({
      existingResultStatus: "processing",
      existingProviderMessageId: null,
      existingStartedAt: new Date(
        Date.now() - (PROCESSING_LEASE_SECONDS + 5) * 1000,
      ).toISOString(),
      outboundStatus: "sending",
      outboundProviderMessageId: null,
      nowMs: Date.now(),
    });
    expect(decision).toEqual({ action: "park_unconfirmed" });
  });

  it("retries an abandoned processing attempt after the lease", () => {
    const decision = decideDuplicateDeliveryAttempt({
      existingResultStatus: "processing",
      existingProviderMessageId: null,
      existingStartedAt: new Date(
        Date.now() - (PROCESSING_LEASE_SECONDS + 5) * 1000,
      ).toISOString(),
      outboundStatus: null,
      outboundProviderMessageId: null,
      nowMs: Date.now(),
    });
    expect(decision.action).toBe("retry_next");
  });

  it("does not send or fail the letter when the attempt was already sent", async () => {
    startDeliveryAttempt.mockRejectedValueOnce(new Error(UNIQUE));
    findDeliveryAttempt.mockResolvedValueOnce({
      id: "attempt-1",
      letter_id: baseLetter().id,
      attempt_number: 1,
      started_at: new Date().toISOString(),
      finished_at: new Date().toISOString(),
      provider_message_id: "msg_existing",
      result_status: "sent",
      error_category: null,
      error_code: null,
    });
    findOutboundByIdempotencyKey.mockResolvedValueOnce({
      id: "out-1",
      status: "sent",
      provider_message_id: "msg_existing",
    });

    const outcome = await processClaimedLetter(
      stagingEnv(),
      baseLetter(),
      stagingEnv().LETTER_VAULT_MASTER_KEY_V1!,
      "resend",
    );

    expect(outcome).toBe("sent");
    expect(resendSend).not.toHaveBeenCalled();
    expect(updateLetterAfterDelivery).toHaveBeenCalledWith(
      stagingEnv(),
      baseLetter().id,
      expect.objectContaining({
        status: "SENT",
        attempt_count: 1,
        provider_message_id: "msg_existing",
        clear_lease: true,
      }),
    );
  });

  it("opens the next attempt after a real failure and sends once", async () => {
    startDeliveryAttempt
      .mockRejectedValueOnce(new Error(UNIQUE))
      .mockResolvedValueOnce({ id: "attempt-2" });
    findDeliveryAttempt.mockResolvedValueOnce({
      id: "attempt-1",
      letter_id: baseLetter().id,
      attempt_number: 1,
      started_at: new Date(Date.now() - 60_000).toISOString(),
      finished_at: new Date().toISOString(),
      provider_message_id: null,
      result_status: "failed",
      error_category: "resend",
      error_code: "send_failed",
    });
    findOutboundByIdempotencyKey.mockResolvedValueOnce({
      id: "out-1",
      status: "failed",
      provider_message_id: null,
    });

    const outcome = await processClaimedLetter(
      stagingEnv(),
      baseLetter(),
      stagingEnv().LETTER_VAULT_MASTER_KEY_V1!,
      "resend",
    );

    expect(outcome).toBe("sent");
    expect(startDeliveryAttempt).toHaveBeenLastCalledWith(
      stagingEnv(),
      baseLetter().id,
      2,
    );
    expect(resendSend).toHaveBeenCalledOnce();
    expect(finishDeliveryAttempt).not.toHaveBeenCalledWith(
      stagingEnv(),
      "attempt-1",
      expect.anything(),
    );
  });

  it("does not send again when outbound is still sending and the confirmation id is missing", async () => {
    startDeliveryAttempt.mockRejectedValueOnce(new Error(UNIQUE));
    findDeliveryAttempt.mockResolvedValueOnce({
      id: "attempt-1",
      letter_id: baseLetter().id,
      attempt_number: 1,
      started_at: new Date(Date.now() - (PROCESSING_LEASE_SECONDS + 5) * 1000).toISOString(),
      finished_at: null,
      provider_message_id: null,
      result_status: "processing",
      error_category: null,
      error_code: null,
    });
    findOutboundByIdempotencyKey.mockResolvedValueOnce({
      id: "out-1",
      status: "sending",
      provider_message_id: null,
    });

    const outcome = await processClaimedLetter(
      stagingEnv(),
      baseLetter(),
      stagingEnv().LETTER_VAULT_MASTER_KEY_V1!,
      "resend",
    );

    expect(outcome).toBe("parked");
    expect(resendSend).not.toHaveBeenCalled();
    expect(startDeliveryAttempt).toHaveBeenCalledTimes(1);
    expect(updateLetterAfterDelivery).not.toHaveBeenCalled();
    expect(noteUnconfirmedDelivery).toHaveBeenCalledWith(
      stagingEnv(),
      baseLetter().id,
      "delivery_confirmation_unconfirmed",
    );
  });

  it("does not send when another attempt is still inside the lease", async () => {
    startDeliveryAttempt.mockRejectedValueOnce(new Error(UNIQUE));
    findDeliveryAttempt.mockResolvedValueOnce({
      id: "attempt-1",
      letter_id: baseLetter().id,
      attempt_number: 1,
      started_at: new Date().toISOString(),
      finished_at: null,
      provider_message_id: null,
      result_status: "processing",
      error_category: null,
      error_code: null,
    });
    findOutboundByIdempotencyKey.mockResolvedValueOnce(null);

    const outcome = await processClaimedLetter(
      stagingEnv(),
      baseLetter(),
      stagingEnv().LETTER_VAULT_MASTER_KEY_V1!,
      "resend",
    );

    expect(outcome).toBe("skipped");
    expect(resendSend).not.toHaveBeenCalled();
    expect(updateLetterAfterDelivery).not.toHaveBeenCalled();
  });

  it("still throws a non-constraint database error", async () => {
    startDeliveryAttempt.mockRejectedValueOnce(new Error("supabase_down"));
    await expect(
      processClaimedLetter(
        stagingEnv(),
        baseLetter(),
        stagingEnv().LETTER_VAULT_MASTER_KEY_V1!,
        "resend",
      ),
    ).rejects.toThrow("supabase_down");
    expect(resendSend).not.toHaveBeenCalled();
  });
});
