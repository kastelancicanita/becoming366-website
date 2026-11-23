import { describe, expect, it } from "vitest";
import {
  buildContractWithdrawalReceipt,
  validateContractWithdrawalInput,
} from "../src/lib/contract-withdrawal";

describe("contract withdrawal notice", () => {
  it("requires name and emails", () => {
    expect(
      validateContractWithdrawalInput({
        full_name: "A",
        confirmation_email: "a@example.com",
        purchase_email: "a@example.com",
      }),
    ).toMatch(/full name/i);
    expect(
      validateContractWithdrawalInput({
        full_name: "Anita Example",
        confirmation_email: "not-an-email",
        purchase_email: "a@example.com",
      }),
    ).toMatch(/confirmation/i);
    expect(
      validateContractWithdrawalInput({
        full_name: "Anita Example",
        confirmation_email: "a@example.com",
        purchase_email: "a@example.com",
        order_reference: "cs_live_example",
      }),
    ).toBeNull();
  });

  it("builds a receipt that does not claim automatic refund or letter cancel", () => {
    const receipt = buildContractWithdrawalReceipt({
      full_name: "Anita Example",
      confirmation_email: "anita@example.com",
      purchase_email: "anita@example.com",
      order_reference: "cs_live_example",
      submitted_at: "2026-10-21T18:00:00.000Z",
    });
    expect(receipt.subject.toLowerCase()).toContain("confirmation");
    expect(receipt.text).toContain("confirmation of receipt on a durable medium");
    expect(receipt.text).toContain("does not depend on a later approval");
    expect(receipt.text).toContain("Date and time of submission:");
    expect(receipt.text).toContain("100%");
    expect(receipt.text).toContain("14 days");
    expect(receipt.text.toLowerCase()).not.toContain("your refund has been");
    expect(receipt.text.toLowerCase()).toContain("does not by itself wipe letter content");
    expect(receipt.html).toContain("2026-10-21T18:00:00.000Z");
    expect(receipt.html).toContain("Anita Example");
  });
});
