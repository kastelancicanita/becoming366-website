import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  VAULT_SESSION_STORE_KEY,
  parseVaultSession,
  serializeVaultSession,
} from "../src/lib/vault-session-client";

const LETTER_VAULT_ROOT = join(process.cwd(), "..");

describe("vault session client", () => {
  it("uses a stable sessionStorage key", () => {
    expect(VAULT_SESSION_STORE_KEY).toBe("lv_vault_session_v1");
  });

  it("round-trips sessionStorage payload", () => {
    const raw = serializeVaultSession({
      session: "vault-session-token",
      entitlementId: "ent-123",
      purchaserEmail: "qa@example.com",
      lastStep: "step-collection",
      currentSlotId: null,
      lastPublicLetterId: null,
      flowMode: null,
    });
    expect(parseVaultSession(raw)).toEqual({
      session: "vault-session-token",
      entitlementId: "ent-123",
      purchaserEmail: "qa@example.com",
      lastStep: "step-collection",
      currentSlotId: null,
      lastPublicLetterId: null,
      flowMode: null,
    });
  });

  it("rejects invalid payloads", () => {
    expect(parseVaultSession(null)).toBeNull();
    expect(parseVaultSession('{"session":"x"}')).toBeNull();
    expect(parseVaultSession('{"entitlementId":"x"}')).toBeNull();
  });
});

describe("app.js vault session restore regression", () => {
  it("persists and restores vault session across refresh", () => {
    const appJs = readFileSync(join(LETTER_VAULT_ROOT, "js", "app.js"), "utf8");
    expect(appJs).toContain('VAULT_STORE_KEY = "lv_vault_session_v1"');
    expect(appJs).toContain("persistVaultSession(");
    expect(appJs).toContain("tryRestoreVaultSession(");
    expect(appJs).toContain("clearVaultSessionStorage(");
    expect(appJs).toContain("/v1/vault/state");
    expect(appJs).toContain("function collectionAwaitingInit()");
    expect(appJs).toContain("setupCollectionInit()");
  });
});
