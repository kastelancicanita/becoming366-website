import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import letterDesign from "../../js/letter-design-preview.js";
import { buildFutureDeliveryHtml } from "../src/email/templates/future-delivery";
import {
  isLetterDesignKey,
  parseLetterDesignKey,
} from "../src/lib/letter-design-key";

const here = dirname(fileURLToPath(import.meta.url));
const NOTICE = "https://becoming366.com/privacy-safety/#recipient-privacy";
const DESIGNS = ["timeless", "minimal", "romantic", "midnight"] as const;

function previewHtml(design: (typeof DESIGNS)[number], body: string): string {
  return letterDesign.renderPreview({
    design,
    dear: "",
    body,
    dateLine: "Scheduled for: June 15, 2027",
    myself: false,
    senderName: "Mom",
    noticeUrl: NOTICE,
  });
}

function deliveryHtml(
  design: (typeof DESIGNS)[number] | null,
  body: string,
  variant: "myself" | "other" = "other",
): string {
  return buildFutureDeliveryHtml({
    letterBodyPlaintext: body,
    deliveryDateFormatted: "June 15, 2027",
    variant,
    recipientPrivacyNoticeUrl: NOTICE,
    senderDisplayName: "Mom",
    letterDesignKey: design,
  });
}

describe("letter design delivery", () => {
  it("accepts the four designs and rejects anything else", () => {
    for (const design of DESIGNS) {
      expect(parseLetterDesignKey(design)).toEqual({ ok: true, key: design });
      expect(parseLetterDesignKey(design.toUpperCase())).toEqual({
        ok: true,
        key: design,
      });
    }
    expect(parseLetterDesignKey(undefined)).toEqual({ ok: true, key: null });
    expect(parseLetterDesignKey("")).toEqual({ ok: true, key: null });
    expect(parseLetterDesignKey("   ")).toEqual({ ok: true, key: null });
    expect(parseLetterDesignKey("gold")).toEqual({ ok: false });
    expect(parseLetterDesignKey(4)).toEqual({ ok: false });
    expect(isLetterDesignKey("timeless")).toBe(true);
    expect(isLetterDesignKey(null)).toBe(false);
  });

  it("keeps an old letter on the original template", () => {
    const html = deliveryHtml(null, "Dear Emma,\n\nHello from before.");
    expect(html).toContain("font-family: Georgia, 'Times New Roman', serif");
    expect(html).toContain("THE LETTER VAULT");
    expect(html.indexOf("Hello from before.")).toBeLessThan(
      html.indexOf("WHY ARE YOU RECEIVING THIS?"),
    );
    expect(html).not.toContain("background-color:#10243f");
    expect(html).not.toContain("background-color:#fbf6f1");
  });

  it("uses the same design card in the preview and the delivered email", () => {
    const body = "Dear Emma,\n\nI will be there.\n\nLove, Mom";
    for (const design of DESIGNS) {
      const preview = previewHtml(design, body);
      const email = deliveryHtml(design, body);
      expect(email).toContain("<!DOCTYPE html>");
      expect(email).toContain('charset="utf-8"');
      expect(email).toContain(preview);
      expect(email.indexOf("I will be there.")).toBeLessThan(
        email.indexOf("WHY ARE YOU RECEIVING THIS?"),
      );
      expect(email).toContain(NOTICE);
      expect(email.match(/Dear Emma,/g)).toHaveLength(1);
      expect(email.match(/Love, Mom/g)).toHaveLength(1);
    }
  });

  it("keeps a long multilingual letter intact, including emoji", () => {
    const body = `Dear Ana,\n\n${"Život je dar. 🌷 ".repeat(936)}Kraj.`;
    expect([...body].length).toBeLessThanOrEqual(15000);
    const email = deliveryHtml("romantic", body);
    expect(email).toContain("Život je dar. 🌷");
    expect(email).toContain("Kraj.");
    expect(email.match(/Dear Ana,/g)).toHaveLength(1);
    expect(email).toContain("WHY ARE YOU RECEIVING THIS?");
  });

  it("does not add a second greeting when the sealed text already has one", () => {
    const email = deliveryHtml(
      "minimal",
      "Dear Emma,\n\nThis is the whole letter.\n\n— Dad",
    );
    expect(email.match(/Dear Emma,/g)).toHaveLength(1);
    expect(email).toContain("— Dad");
  });

  it("delivers a free opening line exactly as sealed, without adding Dear", () => {
    const body = "Draga mama,\n\nHvala ti.\n\nTvoja kći";
    const email = deliveryHtml("romantic", body);
    expect(email.match(/Draga mama,/g)).toHaveLength(1);
    expect(email).toContain("Hvala ti.");
    expect(email).not.toContain("Dear Draga");
    expect(letterDesign.composeLetterText("Draga mama,", "Hvala ti.")).toBe(
      "Draga mama,\n\nHvala ti.",
    );
    expect(letterDesign.composeLetterText("", "Samo tijelo pisma.")).toBe(
      "Samo tijelo pisma.",
    );
  });

  it("keeps already-sealed Dear greetings unchanged at delivery", () => {
    const sealedLegacy = "Dear Emma,\n\nHello from before.";
    expect(letterDesign.composeLetterText("", sealedLegacy)).toBe(sealedLegacy);
    const email = deliveryHtml("timeless", sealedLegacy);
    expect(email.match(/Dear Emma,/g)).toHaveLength(1);
    expect(email).toContain("Hello from before.");
  });

  it("omits the recipient privacy notice from a letter to myself", () => {
    const email = deliveryHtml("midnight", "Note to myself.", "myself");
    expect(email).not.toContain("WHY ARE YOU RECEIVING THIS?");
    expect(email).toContain("Note to myself.");
    expect(email).toContain("background-color:#10243f");
  });

  it("gives each of five letters its own saved design", () => {
    const choices = ["timeless", "minimal", "romantic", "midnight", "minimal"] as const;
    const markers = choices.map((design) => deliveryHtml(design, `Letter ${design}`));
    expect(markers[0]).toContain("background-color:#f4efe4");
    expect(markers[1]).toContain("width:6px;background-color:#111111");
    expect(markers[2]).toContain("background-color:#fbf6f1");
    expect(markers[3]).toContain("background-color:#10243f");
    expect(markers[4]).toContain("width:6px;background-color:#111111");
    expect(new Set(choices).size).toBe(4);
  });

  it("does not assign a design inside the migration", () => {
    const sql = readFileSync(
      join(here, "../../migrations/027_letter_design_key.sql"),
      "utf8",
    );
    expect(sql).toContain("Existing rows keep a null letter_design_key");
    expect(sql).not.toMatch(/set\s+letter_design_key/i);
    expect(sql).toContain("p_letter_design_key text default null");
  });
});
