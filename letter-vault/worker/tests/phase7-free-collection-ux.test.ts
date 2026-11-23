import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const LETTER_VAULT_ROOT = join(TEST_DIR, "..", "..");

function read(relativePath: string): string {
  return readFileSync(join(LETTER_VAULT_ROOT, relativePath), "utf8");
}

/** Mirrors js/app.js normalizeUserEnteredDisplayText for regression coverage. */
function normalizeUserEnteredDisplayText(value: string | null | undefined) {
  if (value == null || typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return "";
  const idx = trimmed.search(/\S/);
  if (idx < 0) return trimmed;
  return (
    trimmed.slice(0, idx) +
    trimmed.charAt(idx).toUpperCase() +
    trimmed.slice(idx + 1)
  );
}

describe("FREE_COLLECTION sealed letter card actions layout", () => {
  const appJs = read("js/app.js");
  const vaultCss = read("css/vault.css");

  it("wraps sealed FREE_COLLECTION email and cancel actions in a vertical stack", () => {
    expect(appJs).toContain("function sealedSlotActionParent");
    expect(appJs).toContain('wrap.className = "slot-sealed-actions"');
    expect(appJs).toContain(
      'state.mechanism === "FREE_COLLECTION" && slot.slot_status === "SEALED"',
    );
    expect(appJs).toContain("sealedSlotActionParent(li, slot).appendChild(emailBtn)");
    expect(appJs).toContain("sealedSlotActionParent(li, slot).appendChild(cancelBtn)");
  });

  it("styles sealed actions column as right-aligned", () => {
    expect(vaultCss).toContain(".slot-sealed-actions");
    expect(vaultCss).toMatch(/\.slot-sealed-actions[\s\S]*flex-direction:\s*column/);
    expect(vaultCss).toMatch(/\.slot-sealed-actions[\s\S]*align-items:\s*flex-end/);
    expect(vaultCss).toContain(".slot-sealed-actions .slot-cancel-action");
    expect(vaultCss).toContain(".link-btn-destructive");
  });
});

describe("user-entered recipient display text capitalization", () => {
  const appJs = read("js/app.js");

  it("normalizes only the first non-space character", () => {
    expect(normalizeUserEnteredDisplayText("toni")).toBe("Toni");
    expect(normalizeUserEnteredDisplayText("my son")).toBe("My son");
    expect(normalizeUserEnteredDisplayText("sis")).toBe("Sis");
    expect(normalizeUserEnteredDisplayText("my BFF")).toBe("My BFF");
    expect(normalizeUserEnteredDisplayText("  toni")).toBe("Toni");
  });

  it("does not title-case every word or alter remaining characters", () => {
    expect(normalizeUserEnteredDisplayText("my BFF")).toBe("My BFF");
    expect(normalizeUserEnteredDisplayText("eMa")).toBe("EMa");
    expect(normalizeUserEnteredDisplayText("")).toBe("");
  });

  it("app.js applies normalization at store and display paths", () => {
    expect(appJs).toContain("function normalizeUserEnteredDisplayText");
    expect(appJs).toContain("CANONICAL_RECIPIENT_LABELS");
    expect(appJs).toContain("normalizeUserEnteredDisplayText(rel)");
    expect(appJs).toContain("normalizeUserEnteredDisplayText(name)");
    expect(appJs).toMatch(
      /function formatRecipientDisplay[\s\S]*normalizeUserEnteredDisplayText/,
    );
    expect(appJs).toMatch(
      /function readSharedRecipientContext[\s\S]*normalizeUserEnteredDisplayText/,
    );
  });
});

describe("FREE_COLLECTION date choices simplification", () => {
  const appJs = read("js/app.js");

  it("defines a two-option FREE_MOMENT_DATE_OPTIONS list", () => {
    expect(appJs).toContain("const FREE_MOMENT_DATE_OPTIONS");
    expect(appJs).toMatch(/FREE_MOMENT_DATE_OPTIONS[\s\S]*one_year/);
    expect(appJs).toMatch(/FREE_MOMENT_DATE_OPTIONS[\s\S]*action: "pick"/);
    expect(appJs).toContain(
      "Pick any future date — a birthday, anniversary, milestone, or simply a day that matters.",
    );
    expect(appJs).not.toMatch(
      /FREE_MOMENT_DATE_OPTIONS[\s\S]*ON A BIRTHDAY/,
    );
    expect(appJs).not.toMatch(
      /FREE_MOMENT_DATE_OPTIONS[\s\S]*ON AN ANNIVERSARY/,
    );
  });

  it("uses dateOptionsForCurrentFlow in resetDateStep for FREE_COLLECTION only", () => {
    expect(appJs).toContain("function dateOptionsForCurrentFlow");
    expect(appJs).toContain("return FREE_MOMENT_DATE_OPTIONS");
    expect(appJs).toContain("dateOptionsForCurrentFlow().forEach");
    expect(appJs).toMatch(
      /function resetDateStep[\s\S]*dateOptionsForCurrentFlow\(\)/,
    );
  });

  it("keeps birthday and anniversary handlers for non-free flows", () => {
    expect(appJs).toContain('action: "birthday"');
    expect(appJs).toContain('action: "anniversary"');
    expect(appJs).toContain('if (action === "birthday")');
    expect(appJs).toContain('if (action === "anniversary")');
  });
});

describe("collection heading is not repeated as the subtitle", () => {
  const appJs = read("js/app.js");

  it("hides a subtitle that only repeats Your Letter Collection", () => {
    expect(appJs).toContain("function collectionSubtitleText");
    expect(appJs).toContain('const COLLECTION_HEADING = "Your Letter Collection"');
    expect(appJs).not.toContain('state.displayTitle || "Your Letter Collection"');
    expect(appJs).toContain("showCollectionSubtitle($(\"collection-title-display\"), state.displayTitle || \"\")");
    expect(appJs).toContain("predefinedCollectionHeadline(relationship)");
  });
});
