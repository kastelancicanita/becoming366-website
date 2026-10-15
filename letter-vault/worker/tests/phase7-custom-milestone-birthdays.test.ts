import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatMilestoneLabel,
  formatWrittenDate,
  generateFixedMilestoneSlotsFromSelection,
  isValidMilestoneAge,
  ordinalSuffix,
  previewCustomerMilestoneBirthday,
  validateMilestoneSelection,
} from "../src/lib/collection-slots";

const now = new Date("2026-09-08T12:00:00.000Z");
const dob = "1970-06-11";

/** Mirrors app.js isCurrentlyUnder18FromDob for Birthday init guardian gating. */
function isCurrentlyUnder18FromDob(dobStr: string, asOf = now) {
  const dobDate = new Date(
    dobStr.includes("T") ? dobStr : dobStr + "T12:00:00.000Z",
  );
  const today = new Date(asOf);
  today.setUTCHours(12, 0, 0, 0);
  let age = today.getUTCFullYear() - dobDate.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - dobDate.getUTCMonth();
  const dayDiff = today.getUTCDate() - dobDate.getUTCDate();
  if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) {
    age -= 1;
  }
  return age < 18;
}

describe("FIXED_MILESTONES guardian before milestone age selection", () => {
  it("reveals milestone picker only through DOB minor gate in app.js", () => {
    const appJs = readFileSync(
      join(__dirname, "..", "..", "js", "app.js"),
      "utf8",
    );
    expect(appJs).toContain("maybeRevealFixedMilestonesMilestonePicker");
    expect(appJs).toMatch(/onFixedMilestonesDobChange[\s\S]*maybeRevealFixedMilestonesMilestonePicker/);
    expect(appJs).toMatch(
      /hideFixedMilestonesMilestonePicker[\s\S]*showCollectionInitGuardianModal/,
    );
    expect(appJs).not.toContain("continueFixedMilestonesCollectionInit");
  });
});

describe("FIXED_MILESTONES minor status from date of birth", () => {
  const birthdayGateAsOf = new Date("2026-09-11T12:00:00.000Z");

  it("treats a 17-year-old as currently under 18", () => {
    expect(isCurrentlyUnder18FromDob("2008-09-12", birthdayGateAsOf)).toBe(true);
  });

  it("treats someone who turned 18 today as 18 or older", () => {
    expect(isCurrentlyUnder18FromDob("2008-09-11", birthdayGateAsOf)).toBe(false);
  });

  it("treats an adult DOB as not minor", () => {
    expect(isCurrentlyUnder18FromDob("1970-06-11", birthdayGateAsOf)).toBe(false);
  });
});

describe("customer-defined FIXED_MILESTONES birthday ages", () => {
  it("accepts five arbitrary future birthday ages for an older recipient", () => {
    const ages = [57, 63, 70, 80, 100];
    const validation = validateMilestoneSelection(dob, ages, 5, undefined, now);
    expect(validation.ok).toBe(true);

    const slots = generateFixedMilestoneSlotsFromSelection(
      dob,
      ages,
      { relationship: "My partner", recipient_name: "Alex" },
      undefined,
      now,
    );
    expect(slots).toHaveLength(5);
    expect(slots.map((s) => s.moment_label)).toEqual([
      "Their 57th Birthday",
      "Their 63rd Birthday",
      "Their 70th Birthday",
      "Their 80th Birthday",
      "Their 100th Birthday",
    ]);
    expect(formatWrittenDate(slots[2].delivery_at!)).toBe("June 11, 2040");
  });

  it("preserves customer letter order in slot indices", () => {
    const ages = [85, 70, 100, 57, 63];
    const slots = generateFixedMilestoneSlotsFromSelection(
      dob,
      ages,
      { relationship: "My daughter" },
      undefined,
      now,
    );
    expect(slots.map((s) => s.slot_index)).toEqual([1, 2, 3, 4, 5]);
    expect(slots[0].moment_label).toBe("Her 85th Birthday");
    expect(slots[1].moment_label).toBe("Her 70th Birthday");
    expect(slots[4].moment_label).toBe("Her 63rd Birthday");
  });

  it("calculates exact delivery date from DOB plus age", () => {
    const preview = previewCustomerMilestoneBirthday(
      "2010-06-15",
      70,
      undefined,
      { relationship: "My son" },
      now,
    );
    expect(preview?.moment_label).toBe("His 70th Birthday");
    expect(preview?.delivery_written).toBe("June 15, 2080");
    expect(preview?.delivery_at).toBe("2080-06-15T12:00:00.000Z");
  });

  it("rejects duplicate ages", () => {
    const validation = validateMilestoneSelection(
      dob,
      [57, 63, 70, 70, 85],
      5,
      undefined,
      now,
    );
    expect(validation.ok).toBe(false);
    expect(validation.code).toBe("duplicate_milestones");
  });

  it("rejects past birthdays", () => {
    const validation = validateMilestoneSelection(
      dob,
      [50, 55, 57, 63, 70],
      5,
      undefined,
      now,
    );
    expect(validation.ok).toBe(false);
    expect(validation.code).toBe("milestone_in_past");
  });

  it("rejects non-integer or non-positive ages", () => {
    expect(
      validateMilestoneSelection(dob, [57, 63.5, 70, 80, 100], 5, undefined, now)
        .code,
    ).toBe("invalid_milestone_age");
    expect(
      validateMilestoneSelection(dob, [0, 63, 70, 80, 100], 5, undefined, now)
        .code,
    ).toBe("invalid_milestone_age");
  });

  it("never returns insufficient_future_milestone_options", () => {
    const validation = validateMilestoneSelection(dob, [], 5, undefined, now);
    expect(validation.code).not.toBe("insufficient_future_milestone_options");
    expect(validation.code).toBe("milestone_count_mismatch");
  });

  it("allows high future ages without an arbitrary upper cap", () => {
    const validation = validateMilestoneSelection(
      dob,
      [90, 95, 100, 105, 110],
      5,
      undefined,
      now,
    );
    expect(validation.ok).toBe(true);
  });
});

describe("ordinal formatting for milestone labels", () => {
  const cases: Array<[number, string]> = [
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [4, "4th"],
    [11, "11th"],
    [12, "12th"],
    [13, "13th"],
    [21, "21st"],
    [22, "22nd"],
    [23, "23rd"],
    [31, "31st"],
    [42, "42nd"],
    [73, "73rd"],
    [100, "100th"],
    [111, "111th"],
    [112, "112th"],
    [113, "113th"],
    [121, "121st"],
  ];

  it.each(cases)("age %i uses %s suffix", (age, expectedSuffix) => {
    expect(ordinalSuffix(age)).toBe(expectedSuffix.slice(-2));
    expect(formatMilestoneLabel(age, undefined, { relationship: "My daughter" })).toBe(
      `Her ${age}${ordinalSuffix(age)} Birthday`,
    );
  });

  it("isValidMilestoneAge accepts positive integers only", () => {
    expect(isValidMilestoneAge(57)).toBe(true);
    expect(isValidMilestoneAge(100)).toBe(true);
    expect(isValidMilestoneAge(0)).toBe(false);
    expect(isValidMilestoneAge(-1)).toBe(false);
    expect(isValidMilestoneAge(1.5)).toBe(false);
  });
});

describe("predefined collection routing preserved", () => {
  it("app.js uses customer age picker not preset milestone grid", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const appJs = readFileSync(
      join(process.cwd(), "..", "js", "app.js"),
      "utf8",
    );
    expect(appJs).toContain("setupMilestoneAgePicker");
    expect(appJs).toContain("CHOOSE THE");
    expect(appJs).toContain("LETTER ");
    expect(appJs).not.toContain("insufficient_future_milestone_options");
    expect(appJs).not.toContain(
      "Additional supported milestones may need to be added",
    );
    expect(appJs).toContain("slotUsesPredefinedFlow");
    expect(appJs).toContain("openPredefinedSlot");
  });
});
