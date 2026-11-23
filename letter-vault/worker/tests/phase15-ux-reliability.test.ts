import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const LETTER_VAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function read(relativePath: string): string {
  return readFileSync(join(LETTER_VAULT_ROOT, relativePath), "utf8");
}

describe("collection refresh and repeated actions", () => {
  const appJs = read("js/app.js");

  it("reopens collection setup when a refresh finds no collection yet", () => {
    const route = appJs.slice(
      appJs.indexOf("function routeAfterVaultSessionReady"),
      appJs.indexOf("async function tryRestoreVaultSession"),
    );
    expect(route.indexOf("collectionAwaitingInit()")).toBeGreaterThan(-1);
    expect(route.indexOf("setupCollectionInit()")).toBeGreaterThan(
      route.indexOf("collectionAwaitingInit()"),
    );
    expect(route.indexOf("collectionAwaitingInit()")).toBeLessThan(
      route.indexOf('showStep("step-collection")'),
    );
  });

  it("ignores a second create or seal click while the first request is pending", () => {
    expect(appJs).toContain("if (state.collectionInitPending) return;");
    expect(appJs).toContain("if (state.sealPending) return;");
    expect(appJs).toContain('btn.textContent = "CREATING…"');
    expect(appJs).toContain('btn.textContent = "SEALING…"');
  });

  it("does not treat a lost seal response as success or as a second letter", () => {
    expect(appJs).toContain("Sealing again will not create a second letter.");
    expect(appJs).toContain("res.status === 409");
    const seal = appJs.slice(
      appJs.indexOf('$("btn-seal").addEventListener'),
      appJs.indexOf('$("btn-copy-id")'),
    );
    expect(seal).toContain("networkError");
    expect(seal).toContain("isSessionExpiredResponse(res)");
    expect(seal).toContain('slot.slot_status === "SEALED"');
    expect(seal).toContain("minor_guardian_required");
  });
});

describe("session expiry stays distinct from a wrong access code", () => {
  const vault = read("worker/src/routes/vault.ts");

  it("uses a session-expired response only for the vault session", () => {
    expect(vault).toContain('code: "vault_session_expired"');
    const sessionFn = vault.slice(
      vault.indexOf("export async function requireVaultSession"),
      vault.indexOf("function entitlementActive"),
    );
    expect(sessionFn).toContain("VAULT_SESSION_EXPIRED");
    expect(sessionFn).not.toContain("VAULT_DENIED");
    expect(vault).toContain(
      "We couldn't verify those details. Check your access code and purchase email and try again.",
    );
  });
});

describe("copy, progress, and delivery warning", () => {
  const appJs = read("js/app.js");
  const html = read("app/index.html");

  it("uses the purchased letter count instead of a fixed five", () => {
    expect(appJs).toContain("function futureOccasionPhrase(");
    expect(appJs).not.toContain("the five future");
    expect(appJs).toContain("plannedLetterCount()");
  });

  it("shows milestone and anniversary problems beside the inputs", () => {
    expect(appJs).toContain("milestone-selection-error");
    expect(appJs).toContain("anniversary-selection-error");
    expect(appJs).toContain("function describeMilestoneInputProblem(");
    expect(appJs).toContain("function describeAnniversaryInputProblem(");
  });

  it("can return to the previous step without rebuilding it", () => {
    expect(html).toContain('id="btn-back-from-sender"');
    expect(html).toContain('id="btn-back-from-date"');
    expect(html).toContain('id="btn-back-from-write"');
    expect(appJs).toContain("function backFromWriteStep()");
    expect(appJs).toContain('showStep("step-date")');
    expect(appJs).toContain('showStep("step-collection-init")');
  });

  it("counts only the steps the current letter actually shows", () => {
    const progress = appJs.slice(
      appJs.indexOf("function updateProgress"),
      appJs.indexOf("function openPredefinedSlot"),
    );
    expect(progress).toContain("needsSenderDisplayNameForCurrentFlow()");
    expect(progress).not.toContain("of 5");
  });

  it("matches the visible character limit to the seal limit", () => {
    expect(html).toContain('id="letter-body" maxlength="15000"');
    expect(html).not.toContain("150000");
  });

  it("warns before sealing when no delivery email is saved and still allows later", () => {
    expect(html).toContain('id="review-delivery-missing-warning"');
    expect(appJs).toContain("No delivery email yet.");
    expect(appJs).toContain("add the address later");
    const sealState = appJs.slice(
      appJs.indexOf("function updateSealButtonState"),
      appJs.indexOf("function selectReviewDeliveryChoice"),
    );
    expect(sealState).toContain("syncDeliveryMissingWarning()");
  });
});
