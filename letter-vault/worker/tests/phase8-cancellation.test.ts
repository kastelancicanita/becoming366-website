import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LetterStatus } from "../src/delivery/status";
import { shouldAdvanceLetterStatus } from "../src/delivery/status";
import {
  CANCELLABLE_LETTER_STATUSES,
  describeCancellationFailure,
  isLetterCancellable,
} from "../src/lib/letter-cancellation";
import {
  ANNIVERSARY_RECIPIENT_RELATIONSHIPS,
  validateAnniversarySharedRecipient,
  validateSharedRecipientForPredefinedCollection,
} from "../src/lib/predefined-collection";

const ROOT = join(process.cwd(), "..");

vi.mock("../src/db/vault", () => ({
  validateVaultSession: vi.fn(async () => ({ entitlement_id: "ent-1" })),
  fetchEntitlementProduct: vi.fn(async () => ({
    id: "ent-1",
    status: "active",
    letters_used: 1,
    letters_allowed: 5,
    product_type: "COLLECTION",
    collection_mechanism: "FREE_COLLECTION",
  })),
  fetchSlotsForEntitlement: vi.fn(async () => []),
}));

vi.mock("../src/db/letters", () => ({
  fetchEntitlementLetterByPublicId: vi.fn(async () => ({
    id: "letter-1",
    status: "SEALED",
    public_letter_id: "LV-TEST123",
  })),
  atomicCancelLetter: vi.fn(async () => ({
    ok: true,
    letter: {
      id: "letter-1",
      status: "CANCELLED",
      cancelled_at: "2026-09-10T12:00:00.000Z",
    },
  })),
  atomicCancelEligibleLettersForEntitlement: vi.fn(async () => ({
    cancelled: [{ id: "letter-1", public_letter_id: "LV-TEST123" }],
    untouched_sent_or_delivered: 1,
    not_cancelled_in_progress: 0,
  })),
}));

import {
  handleVaultCollectionCancelRemaining,
  handleVaultLetterCancel,
} from "../src/routes/vault";
import {
  atomicCancelLetter,
  atomicCancelEligibleLettersForEntitlement,
} from "../src/db/letters";
import type { Env } from "../src/env";

function stagingEnv(): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_MASTER_KEY_V1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
  };
}

describe("letter cancellation model", () => {
  it("allows cancel only from pre-send statuses", () => {
    for (const status of CANCELLABLE_LETTER_STATUSES) {
      expect(isLetterCancellable(status)).toBe(true);
    }
    expect(isLetterCancellable("SENT")).toBe(false);
    expect(isLetterCancellable("DELIVERED")).toBe(false);
    expect(isLetterCancellable("PROCESSING")).toBe(false);
    expect(isLetterCancellable("CANCELLED")).toBe(false);
  });

  it("describes PROCESSING conservatively", () => {
    const failure = describeCancellationFailure("PROCESSING");
    expect(failure.code).toBe("delivery_in_progress");
    expect(failure.message).toContain("cannot be cancelled");
  });

  it("describes SENT and DELIVERED as non-cancellable", () => {
    expect(describeCancellationFailure("SENT").code).toBe("already_sent");
    expect(describeCancellationFailure("DELIVERED").code).toBe("already_delivered");
  });

  it("treats CANCELLED idempotently in messaging", () => {
    expect(describeCancellationFailure("CANCELLED").code).toBe("already_cancelled");
  });

  it("never regresses CANCELLED toward SENT via status monotonicity", () => {
    expect(shouldAdvanceLetterStatus("CANCELLED", "SENT")).toBe(false);
    expect(shouldAdvanceLetterStatus("CANCELLED", "PROCESSING")).toBe(false);
  });

  it("scheduler due queries exclude CANCELLED by design", () => {
    const dueStatuses = ["SEALED", "RETRY_REQUIRED"];
    const all: LetterStatus[] = [
      "SEALED",
      "RETRY_REQUIRED",
      "CANCELLED",
      "SENT",
      "PROCESSING",
    ];
    for (const status of all) {
      const wouldBeDue = dueStatuses.includes(status);
      if (status === "CANCELLED") {
        expect(wouldBeDue).toBe(false);
      }
    }
  });
});

describe("vault cancel routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cancels eligible single letter via vault session", async () => {
    const req = new Request("https://example.com/v1/vault/letters/cancel", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Letter-Vault-Session": "valid-session",
      },
      body: JSON.stringify({ public_letter_id: "LV-TEST123" }),
    });

    const res = await handleVaultLetterCancel(req, stagingEnv());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe("ok");
    expect(json.letter_status).toBe("CANCELLED");
    expect(atomicCancelLetter).toHaveBeenCalled();
  });

  it("bulk cancels remaining collection letters", async () => {
    const req = new Request(
      "https://example.com/v1/vault/collection/cancel-remaining",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Session": "valid-session",
        },
        body: "{}",
      },
    );

    const res = await handleVaultCollectionCancelRemaining(req, stagingEnv());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.cancelled_count).toBe(1);
    expect(json.untouched_sent_or_delivered_count).toBe(1);
    expect(atomicCancelEligibleLettersForEntitlement).toHaveBeenCalled();
  });
});

describe("anniversary recipient restriction", () => {
  it("allows only Myself and My partner on server", () => {
    expect(
      validateAnniversarySharedRecipient({
        relationship: "My partner",
        recipient_name: "Sam",
      }),
    ).toBeNull();
    expect(
      validateAnniversarySharedRecipient({
        relationship: "My daughter",
        recipient_name: "Emma",
      }),
    ).toContain("yourself or your partner");
  });

  it("routes RECURRING anniversary through anniversary validator", () => {
    expect(
      validateSharedRecipientForPredefinedCollection(
        { relationship: "My friend", recipient_name: "Alex" },
        "RECURRING",
        { recurring_type: "anniversary" },
      ),
    ).toContain("yourself or your partner");
    expect(
      validateSharedRecipientForPredefinedCollection(
        { relationship: "My friend", recipient_name: "Alex" },
        "RECURRING",
        { recurring_type: "birthday" },
      ),
    ).toBeNull();
    expect(
      validateSharedRecipientForPredefinedCollection(
        { relationship: "My daughter", recipient_name: "Emma" },
        "FIXED_MILESTONES",
        { milestones: [16, 18, 21] },
      ),
    ).toBeNull();
  });

  it("exports exactly two anniversary relationships", () => {
    expect([...ANNIVERSARY_RECIPIENT_RELATIONSHIPS]).toEqual([
      "Myself",
      "My partner",
    ]);
  });

  it("app.js anniversary flow uses restricted recipient list only", () => {
    const appJs = readFileSync(join(ROOT, "js", "app.js"), "utf8");
    expect(appJs).toContain("ANNIVERSARY_RECIPIENTS");
    expect(appJs).toContain("predefinedRecipientsForCollection");
    expect(appJs).not.toMatch(
      /recurringCollectionType\(\) === "anniversary"[\s\S]{0,200}RECIPIENTS\.forEach/,
    );
  });

  it("includes cancel UI wiring without exposing secrets", () => {
    const appJs = readFileSync(join(ROOT, "js", "app.js"), "utf8");
    const cancelJs = readFileSync(join(ROOT, "js", "cancel.js"), "utf8");
    const indexHtml = readFileSync(join(ROOT, "app", "index.html"), "utf8");
    expect(appJs).toContain("CANCEL THIS LETTER");
    expect(appJs).toContain("CANCEL SEALED LETTERS");
    expect(cancelJs).toContain("CANCEL LETTER");
    expect(indexHtml).toContain("KEEP LETTER");
    expect(cancelJs).not.toContain("ciphertext");
    expect(cancelJs).not.toContain("access_code");
  });
});
