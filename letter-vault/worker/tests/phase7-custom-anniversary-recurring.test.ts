import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  formatAnniversaryLabel,
  formatWrittenDate,
  generateCollectionSlots,
  generateRecurringAnniversarySlotsFromSelection,
  isAnniversaryRecurring,
  ordinalSuffix,
  previewCustomerAnniversary,
  previewRecurringSlots,
  validateAnniversarySelection,
} from "../src/lib/collection-slots";

const now = new Date("2026-09-08T12:00:00.000Z");
const baseDate = "2007-03-15";
const anniversaryConfig = { recurring_type: "anniversary" as const };

describe("customer-defined RECURRING anniversary collections", () => {
  it("accepts five arbitrary future anniversary numbers", () => {
    const numbers = [20, 21, 25, 30, 40];
    const validation = validateAnniversarySelection(
      baseDate,
      numbers,
      5,
      now,
    );
    expect(validation.ok).toBe(true);

    const slots = generateRecurringAnniversarySlotsFromSelection(
      baseDate,
      numbers,
      { relationship: "My partner", recipient_name: "Sam" },
      now,
    );
    expect(slots).toHaveLength(5);
    expect(slots.map((s) => s.moment_label)).toEqual([
      "20th Anniversary",
      "21st Anniversary",
      "25th Anniversary",
      "30th Anniversary",
      "40th Anniversary",
    ]);
    expect(formatWrittenDate(slots[2].delivery_at!)).toBe("March 15, 2032");
  });

  it("preserves customer letter order in slot indices", () => {
    const numbers = [40, 25, 30, 21, 20];
    const slots = generateRecurringAnniversarySlotsFromSelection(
      baseDate,
      numbers,
      undefined,
      now,
    );
    expect(slots[0].moment_label).toBe("40th Anniversary");
    expect(slots[1].moment_label).toBe("25th Anniversary");
  });

  it("calculates exact delivery date from original anniversary date", () => {
    const preview = previewCustomerAnniversary(baseDate, 25, now);
    expect(preview?.moment_label).toBe("25th Anniversary");
    expect(preview?.delivery_written).toBe("March 15, 2032");
    expect(preview?.delivery_at).toBe("2032-03-15T12:00:00.000Z");
  });

  it("rejects duplicate anniversary numbers", () => {
    const validation = validateAnniversarySelection(
      baseDate,
      [20, 21, 25, 25, 40],
      5,
      now,
    );
    expect(validation.ok).toBe(false);
    expect(validation.code).toBe("duplicate_anniversaries");
  });

  it("rejects past anniversaries", () => {
    const validation = validateAnniversarySelection(
      baseDate,
      [10, 15, 20, 21, 25],
      5,
      now,
    );
    expect(validation.ok).toBe(false);
    expect(validation.code).toBe("anniversary_in_past");
  });

  it("requires explicit anniversary selection for anniversary recurring init", () => {
    expect(() =>
      generateCollectionSlots(
        "RECURRING",
        5,
        baseDate,
        undefined,
        anniversaryConfig,
      ),
    ).toThrow("selected_anniversary_numbers_required");
  });

  it("does not auto-generate consecutive anniversaries anymore", () => {
    expect(() =>
      previewRecurringSlots(baseDate, 5, anniversaryConfig, now),
    ).toThrow("anniversary_requires_customer_selection");
  });

  it("still allows birthday recurring consecutive preview", () => {
    const previews = previewRecurringSlots(
      "2015-03-20",
      5,
      { recurring_type: "birthday" },
      now,
    );
    expect(previews).toHaveLength(5);
  });

  it("uses correct ordinals in anniversary labels", () => {
    expect(formatAnniversaryLabel(21)).toBe("21st Anniversary");
    expect(formatAnniversaryLabel(22)).toBe("22nd Anniversary");
    expect(formatAnniversaryLabel(111)).toBe("111th Anniversary");
    expect(ordinalSuffix(111)).toBe("th");
  });
});

describe("RECURRING anniversary UI wiring", () => {
  it("app.js uses customer anniversary picker not auto preview list", () => {
    const appJs = readFileSync(join(process.cwd(), "..", "js", "app.js"), "utf8");
    expect(appJs).toContain("setupAnniversaryNumberPicker");
    expect(appJs).toContain("CHOOSE THE");
    expect(appJs).toContain("ANNIVERSARIES THESE LETTERS ARE FOR");
    expect(appJs).toContain("selected_anniversary_numbers");
    expect(isAnniversaryRecurring({ recurring_type: "anniversary" })).toBe(true);
  });
});
