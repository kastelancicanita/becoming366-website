import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildFutureDeliveryHtml,
  buildFutureDeliveryText,
} from "../src/email/templates/future-delivery";
import {
  RECIPIENT_DELIVERY_PRIVACY_HEADING,
  RECIPIENT_DELIVERY_SOURCE_HEADING,
} from "../src/lib/privacy-policy-constants";
import { isMyselfRelationship } from "../src/lib/predefined-collection";
import {
  normalizeSenderDisplayName,
  recipientDeliverySourceBody,
  resolveSenderDisplayNameAtSeal,
  SENDER_DISPLAY_NAME_MAX_LENGTH,
  validateSenderDisplayName,
} from "../src/lib/sender-display-name";

const letterVaultRoot = join(__dirname, "..", "..");
const UNICODE_NAME = "María-José O'Brien 李明";

describe("validateSenderDisplayName", () => {
  it("accepts Unicode names with punctuation and diacritics", () => {
    expect(validateSenderDisplayName(UNICODE_NAME)).toBeNull();
    expect(normalizeSenderDisplayName("  " + UNICODE_NAME + "  ")).toBe(
      UNICODE_NAME,
    );
  });

  it("rejects blank and whitespace-only values", () => {
    expect(validateSenderDisplayName("")).toBe("Please enter your name.");
    expect(validateSenderDisplayName("   ")).toBe("Please enter your name.");
    expect(validateSenderDisplayName(null)).toBe("Please enter your name.");
  });

  it("rejects names exceeding max length", () => {
    const tooLong = "a".repeat(SENDER_DISPLAY_NAME_MAX_LENGTH + 1);
    expect(validateSenderDisplayName(tooLong)).toBe("Name is too long.");
  });
});

describe("resolveSenderDisplayNameAtSeal", () => {
  it("does not require sender display name for Myself", () => {
    const result = resolveSenderDisplayNameAtSeal({
      recipientContext: { relationship: "Myself" },
      predefined: false,
      collectionSenderDisplayName: null,
      slotSenderDisplayName: null,
    });
    expect(result).toEqual({ ok: true, senderDisplayName: null });
    expect(isMyselfRelationship("Myself")).toBe(true);
  });

  it("requires sender display name for single non-Myself", () => {
    const missing = resolveSenderDisplayNameAtSeal({
      recipientContext: { relationship: "My daughter" },
      predefined: false,
      collectionSenderDisplayName: null,
      slotSenderDisplayName: null,
    });
    expect(missing.ok).toBe(false);

    const present = resolveSenderDisplayNameAtSeal({
      recipientContext: { relationship: "My daughter" },
      predefined: false,
      collectionSenderDisplayName: null,
      slotSenderDisplayName: "Anita",
    });
    expect(present).toEqual({ ok: true, senderDisplayName: "Anita" });
  });

  it("uses collection sender name once for predefined collections", () => {
    const result = resolveSenderDisplayNameAtSeal({
      recipientContext: { relationship: "My daughter" },
      predefined: true,
      collectionSenderDisplayName: "Mom",
      slotSenderDisplayName: null,
    });
    expect(result).toEqual({ ok: true, senderDisplayName: "Mom" });
  });

  it("stores FREE_COLLECTION sender names per slot not from collection", () => {
    const slotA = resolveSenderDisplayNameAtSeal({
      recipientContext: { relationship: "Someone else" },
      predefined: false,
      collectionSenderDisplayName: "Collection Name",
      slotSenderDisplayName: "Slot A Name",
    });
    const slotB = resolveSenderDisplayNameAtSeal({
      recipientContext: { relationship: "Someone else" },
      predefined: false,
      collectionSenderDisplayName: "Collection Name",
      slotSenderDisplayName: "Slot B Name",
    });
    expect(slotA).toEqual({ ok: true, senderDisplayName: "Slot A Name" });
    expect(slotB).toEqual({ ok: true, senderDisplayName: "Slot B Name" });
  });
});

describe("future delivery sender display name disclosure", () => {
  const base = {
    letterBodyPlaintext: "Private letter body",
    deliveryDateFormatted: "January 1, 2027",
    recipientPrivacyNoticeUrl:
      "https://preview.example.com/privacy-safety/#recipient-privacy",
  };

  it("uses authoritative sender display name in SOURCE block", () => {
    const sender = "Anita K.";
    const html = buildFutureDeliveryHtml({
      ...base,
      variant: "other",
      senderDisplayName: sender,
    });
    const text = buildFutureDeliveryText({
      ...base,
      variant: "other",
      senderDisplayName: sender,
    });
    const expected = recipientDeliverySourceBody(sender);
    expect(html).toContain(expected.replace(/&/g, "&amp;"));
    expect(text).toContain(expected);
    expect(html).not.toContain("purchaser@");
    expect(text).not.toContain("purchaser@");
  });

  it("keeps privacy layer after letter body and omits marketing", () => {
    const html = buildFutureDeliveryHtml({
      ...base,
      variant: "other",
      senderDisplayName: "Sam",
    });
    const bodyIdx = html.indexOf("Private letter body");
    const whyIdx = html.indexOf(RECIPIENT_DELIVERY_PRIVACY_HEADING);
    const sourceIdx = html.indexOf(RECIPIENT_DELIVERY_SOURCE_HEADING);
    expect(whyIdx).toBeGreaterThan(-1);
    expect(sourceIdx).toBeGreaterThan(-1);
    // Approved delivery hierarchy: letter body first, privacy notice below.
    expect(whyIdx).toBeGreaterThan(bodyIdx);
    expect(sourceIdx).toBeGreaterThan(bodyIdx);
    expect(html).not.toMatch(/utm_|tracking|newsletter|discount/i);
  });

  it("omits privacy block for myself delivery", () => {
    const html = buildFutureDeliveryHtml({ ...base, variant: "myself" });
    expect(html).not.toContain(RECIPIENT_DELIVERY_PRIVACY_HEADING);
  });
});

describe("vault UI sender display name step", () => {
  it("includes YOUR NAME step with required copy", () => {
    const indexHtml = readFileSync(
      join(letterVaultRoot, "app", "index.html"),
      "utf8",
    );
    expect(indexHtml).toContain('id="step-sender-name"');
    expect(indexHtml).toContain("YOUR NAME");
    expect(indexHtml).toContain(
      "How should your name appear to this recipient?",
    );
    expect(indexHtml).toContain(
      "This is the name they&rsquo;ll see when their letter is delivered.",
    );
  });

  it("skips sender name for Myself and predefined collection write", () => {
    const appJs = readFileSync(join(letterVaultRoot, "js", "app.js"), "utf8");
    expect(appJs).toContain("needsSenderDisplayNameForCurrentFlow");
    expect(appJs).toContain('state.recipient === "Myself"');
    expect(appJs).toContain("collection-write");
    expect(appJs).toContain("promptSenderNameForCollectionInit");
    expect(appJs).not.toContain("legal name");
  });
});

describe("privacy documentation sender display name", () => {
  it("documents sender-selected display name and private purchaser email", () => {
    const privacyHtml = readFileSync(
      join(letterVaultRoot, "privacy-safety", "index.html"),
      "utf8",
    );
    expect(privacyHtml).toContain("sender-selected display name");
    expect(privacyHtml).toContain("not necessarily the purchaser");
    expect(privacyHtml).toContain(
      "email address is not disclosed to recipients",
    );
  });
});

describe("unchanged privacy safeguards", () => {
  it("surprise declaration copy remains in app", () => {
    const appJs = readFileSync(join(letterVaultRoot, "js", "app.js"), "utf8");
    expect(appJs).toContain("review-surprise-declaration");
    expect(appJs).toContain("surprise_personal_declaration_accepted");
  });

  it("minor guardian explicit age question unchanged", () => {
    const appJs = readFileSync(join(letterVaultRoot, "js", "app.js"), "utf8");
    expect(appJs).toContain("Is this person under 18?");
    expect(appJs).toContain("recipient_is_minor");
  });
});
