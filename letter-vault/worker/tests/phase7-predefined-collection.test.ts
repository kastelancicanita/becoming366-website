import { describe, expect, it } from "vitest";
import {
  formatMilestoneLabel,
  generateFixedMilestoneSlotsFromSelection,
  listFutureValidMilestoneOptions,
  milestoneLabelPrefixFromRelationship,
} from "../src/lib/collection-slots";
import {
  collectionDeliveryPendingVerification,
  isPredefinedCollectionMechanism,
  recipientContextsMatch,
  sharedRecipientComplete,
  validatePredefinedSharedRecipient,
} from "../src/lib/predefined-collection";

describe("predefined collection mechanism", () => {
  it("recognizes FIXED_MILESTONES and RECURRING only", () => {
    expect(isPredefinedCollectionMechanism("FIXED_MILESTONES")).toBe(true);
    expect(isPredefinedCollectionMechanism("RECURRING")).toBe(true);
    expect(isPredefinedCollectionMechanism("FREE_COLLECTION")).toBe(false);
    expect(isPredefinedCollectionMechanism("SINGLE")).toBe(false);
    expect(isPredefinedCollectionMechanism(null)).toBe(false);
  });
});

describe("predefined shared recipient validation", () => {
  it("requires relationship and recipient name except Myself", () => {
    expect(validatePredefinedSharedRecipient(null)).toMatch(/who these letters/i);
    expect(
      validatePredefinedSharedRecipient({ relationship: "My daughter" }),
    ).toMatch(/name/i);
    expect(
      validatePredefinedSharedRecipient({
        relationship: "My daughter",
        recipient_name: "Emma",
      }),
    ).toBeNull();
    expect(validatePredefinedSharedRecipient({ relationship: "Myself" })).toBeNull();
    expect(
      validatePredefinedSharedRecipient({
        relationship: "Myself",
        recipient_name: "Ana",
      }),
    ).toBeNull();
  });

  it("sharedRecipientComplete matches validation", () => {
    expect(sharedRecipientComplete({ relationship: "My son" })).toBe(false);
    expect(sharedRecipientComplete({ relationship: "Myself" })).toBe(true);
    expect(
      sharedRecipientComplete({
        relationship: "My son",
        recipient_name: "Leo",
      }),
    ).toBe(true);
  });

  it("recipientContextsMatch compares relationship and name", () => {
    expect(
      recipientContextsMatch(
        { relationship: "My daughter", recipient_name: "Emma" },
        { relationship: "My daughter", recipient_name: "Emma" },
      ),
    ).toBe(true);
    expect(
      recipientContextsMatch(
        { relationship: "My daughter", recipient_name: "Emma" },
        { relationship: "My daughter", recipient_name: "Anna" },
      ),
    ).toBe(false);
  });
});

describe("milestone labels follow collection recipient", () => {
  const now = new Date("2026-09-08T12:00:00.000Z");
  const config = { milestones: [16, 18, 21], milestone_label_prefix: "Her" };

  it("uses His for My son even when product template prefix is Her", () => {
    expect(milestoneLabelPrefixFromRelationship("My son", config)).toBe("His");
    expect(
      formatMilestoneLabel(18, config, { relationship: "My son" }),
    ).toBe("His 18th Birthday");
  });

  it("listFutureValidMilestoneOptions respects recipient relationship", () => {
    const options = listFutureValidMilestoneOptions(
      "2010-06-15",
      config,
      now,
      { relationship: "My son" },
    );
    expect(options[0]?.moment_label).toMatch(/^His /);
  });

  it("generateFixedMilestoneSlotsFromSelection uses recipient pronouns", () => {
    const slots = generateFixedMilestoneSlotsFromSelection(
      "2010-06-15",
      [18, 21],
      { relationship: "My son", recipient_name: "Leo" },
      config,
      now,
    );
    expect(slots.map((s) => s.moment_label)).toEqual([
      "His 18th Birthday",
      "His 21st Birthday",
    ]);
  });
});

describe("collection delivery pending verification", () => {
  it("detects unverified verified-mode collection email", () => {
    expect(
      collectionDeliveryPendingVerification({
        delivery_email: "child@example.com",
        delivery_email_mode: "verified",
        delivery_email_verified_at: null,
      }),
    ).toBe(true);
    expect(
      collectionDeliveryPendingVerification({
        delivery_email: "child@example.com",
        delivery_email_mode: "verified",
        delivery_email_verified_at: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      collectionDeliveryPendingVerification({
        delivery_email: "child@example.com",
        delivery_email_mode: "surprise",
        delivery_email_verified_at: null,
      }),
    ).toBe(false);
  });
});
