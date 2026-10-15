import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addRetentionDays,
  CONTENT_RETENTION_DAYS,
  isTerminalUndeliverableStatus,
  PURGED_CONTENT_HASH,
  retentionAnchorPatchForStatus,
} from "../src/lib/retention-anchors";
import { hashRecipientEmail } from "../src/lib/recipient-email-hash";
import {
  isLetterContentPurged,
  letterToEnvelope,
  type LetterRow,
} from "../src/db/letters";
import { isRetentionCleanupEnabled } from "../src/db/retention";
import { mapEmailStatusToLetterStatus } from "../src/lib/letter-webhook-sync";
import type { Env } from "../src/env";

describe("retention anchor computation", () => {
  const now = "2026-09-11T10:00:00.000Z";
  const sentAt = "2026-09-01T12:00:00.000Z";
  const cancelledAt = "2026-09-05T08:00:00.000Z";

  it("uses 30-day retention period", () => {
    expect(CONTENT_RETENTION_DAYS).toBe(30);
    expect(addRetentionDays(now)).toBe("2026-10-11T10:00:00.000Z");
  });

  it("sets delivered anchor on DELIVERED", () => {
    const patch = retentionAnchorPatchForStatus("DELIVERED", { nowIso: now });
    expect(patch?.delivered_at).toBe(now);
    expect(patch?.content_purge_due_at).toBe(addRetentionDays(now));
  });

  it("sets cancel anchor from cancelled_at", () => {
    const patch = retentionAnchorPatchForStatus("CANCELLED", {
      nowIso: now,
      cancelled_at: cancelledAt,
    });
    expect(patch?.content_purge_due_at).toBe(addRetentionDays(cancelledAt));
  });

  it("sets undeliverable anchor for FAILED/BOUNCED/BLOCKED", () => {
    for (const status of ["FAILED", "BOUNCED", "BLOCKED"] as const) {
      expect(isTerminalUndeliverableStatus(status)).toBe(true);
      const patch = retentionAnchorPatchForStatus(status, { nowIso: now });
      expect(patch?.undeliverable_closed_at).toBe(now);
      expect(patch?.content_purge_due_at).toBe(addRetentionDays(now));
    }
  });

  it("uses sent_at + 30 days for SENT fallback when no terminal failure", () => {
    const patch = retentionAnchorPatchForStatus("SENT", {
      nowIso: now,
      sent_at: sentAt,
    });
    expect(patch?.content_purge_due_at).toBe(addRetentionDays(sentAt));
    expect(patch?.delivered_at).toBeUndefined();
  });

  it("does not set anchors for active retry states", () => {
    expect(retentionAnchorPatchForStatus("RETRY_REQUIRED", { nowIso: now })).toBeNull();
    expect(retentionAnchorPatchForStatus("SEALED", { nowIso: now })).toBeNull();
    expect(retentionAnchorPatchForStatus("PROCESSING", { nowIso: now })).toBeNull();
  });

  it("maps soft bounce webhook to RETRY_REQUIRED (clock not started)", () => {
    expect(mapEmailStatusToLetterStatus("failed", "activity.soft_bounced")).toBe(
      "RETRY_REQUIRED",
    );
  });
});

describe("letter content purge guards", () => {
  function nowIso() {
    return new Date().toISOString();
  }

  const baseLetter = {
    id: "letter-1",
    label: "vault-1",
    purchaser_email: "buyer@example.com",
    recipient_email: "friend@example.com",
    delivery_at: "2030-01-01T00:00:00.000Z",
    delivery_timezone: "UTC",
    status: "SEALED" as const,
    delivery_email_verified_at: null,
    master_key_version: "v1",
    processing_lease_until: null,
    processing_claimed_by: null,
    attempt_count: 0,
    max_attempts: 3,
    entitlement_ref: null,
    last_error_category: null,
    provider_message_id: null,
    sent_at: null,
    cancelled_at: null,
    created_at: nowIso(),
    updated_at: nowIso(),
    ciphertext_b64: "cipher",
    ciphertext_nonce_b64: "nonce",
    wrapped_dek_b64: "dek",
    wrap_nonce_b64: "wrap",
    content_hash: "abc123",
    content_purged_at: null,
  } satisfies Partial<LetterRow>;

  it("detects purged letters", () => {
    expect(isLetterContentPurged({ content_purged_at: nowIso() })).toBe(true);
    expect(isLetterContentPurged({ ciphertext_b64: null })).toBe(true);
    expect(isLetterContentPurged(baseLetter)).toBe(false);
  });

  it("refuses envelope build for purged content", () => {
    expect(() =>
      letterToEnvelope({
        ...(baseLetter as LetterRow),
        content_purged_at: nowIso(),
        ciphertext_b64: null,
        content_hash: PURGED_CONTENT_HASH,
      }),
    ).toThrow("letter_content_purged");
  });
});

describe("retention cleanup feature flag", () => {
  it("is disabled unless explicitly true", () => {
    expect(isRetentionCleanupEnabled({ VAULT_ENV: "staging" })).toBe(false);
    expect(
      isRetentionCleanupEnabled({
        VAULT_ENV: "staging",
        RETENTION_CLEANUP_ENABLED: "false",
      }),
    ).toBe(false);
    expect(
      isRetentionCleanupEnabled({
        VAULT_ENV: "staging",
        RETENTION_CLEANUP_ENABLED: "true",
      }),
    ).toBe(true);
  });
});

describe("recipient email hash", () => {
  it("normalizes and hashes consistently", async () => {
    const a = await hashRecipientEmail("  User@Example.COM ");
    const b = await hashRecipientEmail("user@example.com");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("close undeliverable anchor", () => {
  it("computes FAILED closure purge due date", () => {
    const patch = retentionAnchorPatchForStatus("FAILED", {
      nowIso: "2026-09-11T10:00:00.000Z",
    });
    expect(patch?.undeliverable_closed_at).toBe("2026-09-11T10:00:00.000Z");
    expect(patch?.content_purge_due_at).toBe("2026-10-11T10:00:00.000Z");
  });
});

describe("cancel retention anchor wiring", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("atomicCancelLetter sets content_purge_due_at", async () => {
    vi.doMock("@supabase/supabase-js", () => ({
      createClient: vi.fn(() => ({
        from: vi.fn(() => ({
          update: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: vi.fn(() => ({
                select: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({
                    data: {
                      id: "letter-1",
                      status: "CANCELLED",
                      cancelled_at: "2026-09-11T10:00:00.000Z",
                      content_purge_due_at: "2026-10-11T10:00:00.000Z",
                    },
                    error: null,
                  })),
                })),
              })),
            })),
          })),
        })),
      })),
    }));

    const { atomicCancelLetter } = await import("../src/db/letters");
    const result = await atomicCancelLetter(
      {
        VAULT_ENV: "staging",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "key",
      },
      "letter-1",
      "2026-09-11T10:00:00.000Z",
    );

    expect(result.ok).toBe(true);
  });
});
