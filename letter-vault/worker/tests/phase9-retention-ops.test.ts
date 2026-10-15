import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";

const {
  purgeLetterContent,
  atomicCancelLetter,
  closeLetterUndeliverable,
  fetchRetentionLetterSnapshot,
  runRetentionCleanupJob,
} = vi.hoisted(() => ({
  purgeLetterContent: vi.fn(),
  atomicCancelLetter: vi.fn(),
  closeLetterUndeliverable: vi.fn(),
  fetchRetentionLetterSnapshot: vi.fn(),
  runRetentionCleanupJob: vi.fn(),
}));

vi.mock("../src/db/retention", () => ({
  purgeLetterContent,
  closeLetterUndeliverable,
  fetchRetentionLetterSnapshot,
  runRetentionCleanupJob,
  backdateContentPurgeDue: vi.fn(),
  markLetterSentForRetentionTest: vi.fn(),
}));

vi.mock("../src/db/letters", () => ({
  fetchLetterByPublicId: vi.fn(async () => ({
    id: "letter-1",
    status: "CANCELLED",
    public_letter_id: "LV-RETTEST",
  })),
  atomicCancelLetter,
}));

vi.mock("../src/db/management", () => ({
  findLetterByPublicIdAndPurchaser: vi.fn(async () => ({
    id: "letter-1",
    status: "SEALED",
    public_letter_id: "LV-RETTEST",
  })),
}));

import {
  handleStagingRetentionCloseUndeliverable,
  handleStagingRetentionExpeditedPurge,
  handleStagingRetentionRunCleanup,
} from "../src/routes/staging-retention-ops";
import {
  handleProductionCloseUndeliverable,
  handleProductionExpeditedPurge,
} from "../src/routes/production-retention-ops";

function stagingEnv(): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_STAGING_ADMIN_TOKEN: "test-admin-token",
  };
}

function productionEnv(): Env {
  return {
    VAULT_ENV: "production",
    LETTER_VAULT_PRODUCTION_ADMIN_TOKEN: "prod-admin-token",
  };
}

function adminHeaders(token: string): HeadersInit {
  return {
    "Content-Type": "application/json",
    "X-Letter-Vault-Staging-Admin": token,
  };
}

describe("staging retention ops", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    purgeLetterContent.mockResolvedValue({ purged: true, suppressions_redacted: 0 });
    atomicCancelLetter.mockResolvedValue({
      ok: true,
      letter: { id: "letter-1", status: "CANCELLED" },
    });
    fetchRetentionLetterSnapshot.mockResolvedValue({
      id: "letter-1",
      content_hash: "purged",
      content_purged_at: "2026-09-11T10:00:00.000Z",
      recipient_email: null,
      has_ciphertext: false,
    });
    closeLetterUndeliverable.mockResolvedValue({
      ok: true,
      content_purge_due_at: "2026-10-11T10:00:00.000Z",
    });
    runRetentionCleanupJob.mockResolvedValue({
      run_id: "run-1",
      status: "completed",
      letters_purged: 2,
      auth_rows_deleted: 0,
      session_rows_deleted: 0,
      token_rows_deleted: 0,
      email_change_rows_deleted: 0,
      suppressions_redacted: 0,
    });
  });

  it("rejects expedited purge without confirm_irreversible", async () => {
    const res = await handleStagingRetentionExpeditedPurge(
      new Request("http://localhost/v1/staging/retention/expedited-purge", {
        method: "POST",
        headers: adminHeaders("test-admin-token"),
        body: JSON.stringify({ public_letter_id: "LV-RETTEST" }),
      }),
      stagingEnv(),
    );
    expect(res.status).toBe(400);
    expect(purgeLetterContent).not.toHaveBeenCalled();
  });

  it("cancels then force-purges pending letter when confirmed", async () => {
    const res = await handleStagingRetentionExpeditedPurge(
      new Request("http://localhost/v1/staging/retention/expedited-purge", {
        method: "POST",
        headers: adminHeaders("test-admin-token"),
        body: JSON.stringify({
          public_letter_id: "LV-RETTEST",
          purchaser_email: "dummy@example.com",
          confirm_irreversible: true,
          support_reference: "SR-123",
        }),
      }),
      stagingEnv(),
    );
    expect(res.status).toBe(200);
    expect(atomicCancelLetter).toHaveBeenCalled();
    expect(purgeLetterContent).toHaveBeenCalledWith(expect.anything(), "letter-1", {
      force: true,
    });
  });

  it("closes undeliverable letter via admin route", async () => {
    const res = await handleStagingRetentionCloseUndeliverable(
      new Request("http://localhost/v1/staging/retention/close-undeliverable", {
        method: "POST",
        headers: adminHeaders("test-admin-token"),
        body: JSON.stringify({
          public_letter_id: "LV-RETTEST",
          support_reference: "SR-456",
        }),
      }),
      stagingEnv(),
    );
    expect(res.status).toBe(200);
    expect(closeLetterUndeliverable).toHaveBeenCalledWith(expect.anything(), "letter-1");
  });

  it("runs manual cleanup job", async () => {
    const res = await handleStagingRetentionRunCleanup(
      new Request("http://localhost/v1/staging/retention/run-cleanup", {
        method: "POST",
        headers: adminHeaders("test-admin-token"),
      }),
      stagingEnv(),
    );
    expect(res.status).toBe(200);
    expect(runRetentionCleanupJob).toHaveBeenCalledWith(expect.anything(), "manual_staging");
  });
});

describe("production retention ops (code only — not deployed)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    purgeLetterContent.mockResolvedValue({ purged: true });
    fetchRetentionLetterSnapshot.mockResolvedValue({
      content_purged_at: "2026-09-11T10:00:00.000Z",
      has_ciphertext: false,
    });
    closeLetterUndeliverable.mockResolvedValue({ ok: true, content_purge_due_at: "x" });
  });

  it("blocks production expedited purge outside production env", async () => {
    const res = await handleProductionExpeditedPurge(
      new Request("http://localhost/v1/production/ops/privacy/expedited-purge", {
        method: "POST",
        headers: adminHeaders("prod-admin-token"),
        body: JSON.stringify({
          public_letter_id: "LV-X",
          confirm_irreversible: true,
        }),
      }),
      stagingEnv(),
    );
    expect(res.status).toBe(403);
  });

  it("accepts production expedited purge with admin header", async () => {
    const res = await handleProductionExpeditedPurge(
      new Request("http://localhost/v1/production/ops/privacy/expedited-purge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "prod-admin-token",
        },
        body: JSON.stringify({
          public_letter_id: "LV-RETTEST",
          confirm_irreversible: true,
        }),
      }),
      productionEnv(),
    );
    expect(res.status).toBe(200);
  });

  it("accepts production close-undeliverable", async () => {
    const res = await handleProductionCloseUndeliverable(
      new Request("http://localhost/v1/production/ops/letters/close-undeliverable", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Letter-Vault-Staging-Admin": "prod-admin-token",
        },
        body: JSON.stringify({ public_letter_id: "LV-RETTEST" }),
      }),
      productionEnv(),
    );
    expect(res.status).toBe(200);
  });
});
