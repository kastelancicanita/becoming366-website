import { describe, expect, it, vi } from "vitest";
import {
  buildFutureDeliveryHtml,
  buildFutureDeliverySubject,
  buildFutureDeliveryText,
} from "../src/email/templates/future-delivery";
import {
  futureDeliveryEnvelopeVariantFromContext,
  FUTURE_DELIVERY_COPY,
  resolveAuthoritativeRecipientContext,
  resolveFutureDeliveryEnvelopeVariant,
} from "../src/lib/future-delivery-envelope";

const LETTER_BODY = "Dear Emma,\n\nYou are loved.\n\nLove, Mom";

vi.mock("../src/db/collection-delivery", () => ({
  fetchCollectionForEntitlement: vi.fn(async () => null),
}));

describe("future delivery envelope variant from recipient_context", () => {
  it("Myself receives existing You asked us template", () => {
    const variant = futureDeliveryEnvelopeVariantFromContext({
      relationship: "Myself",
    });
    expect(variant).toBe("myself");
    expect(buildFutureDeliverySubject(variant)).toBe(
      FUTURE_DELIVERY_COPY.myself.subject,
    );
    const html = buildFutureDeliveryHtml({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "June 15, 2028",
      variant,
    });
    expect(html).toContain(FUTURE_DELIVERY_COPY.myself.introLead);
    expect(html).toContain(FUTURE_DELIVERY_COPY.myself.introBody);
    expect(html).not.toContain(FUTURE_DELIVERY_COPY.other.subject);
    expect(html).toContain("Dear Emma");
  });

  it("My daughter receives Someone wrote this for you template", () => {
    const variant = futureDeliveryEnvelopeVariantFromContext({
      relationship: "My daughter",
      recipient_name: "Emma",
    });
    expect(variant).toBe("other");
    expect(buildFutureDeliverySubject(variant)).toBe(
      FUTURE_DELIVERY_COPY.other.subject,
    );
    const html = buildFutureDeliveryHtml({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "June 15, 2028",
      variant,
    });
    expect(html).toContain(FUTURE_DELIVERY_COPY.other.introLead);
    expect(html).toContain(FUTURE_DELIVERY_COPY.other.introBody);
    expect(html).not.toContain("You wrote a letter");
    expect(html).toContain("Dear Emma");
  });

  it("My partner receives non-Myself template", () => {
    const variant = futureDeliveryEnvelopeVariantFromContext({
      relationship: "My partner",
      recipient_name: "Sam",
    });
    expect(variant).toBe("other");
    const text = buildFutureDeliveryText({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "June 15, 2028",
      variant,
    });
    expect(text).toContain(FUTURE_DELIVERY_COPY.other.subject);
    expect(text).toContain(LETTER_BODY);
  });

  it("Someone else receives non-Myself template", () => {
    const variant = futureDeliveryEnvelopeVariantFromContext({
      relationship: "Someone else",
      custom_label: "My mentor",
    });
    expect(variant).toBe("other");
    expect(buildFutureDeliverySubject(variant)).toBe(
      "Someone wrote this for you a long time ago",
    );
  });

  it("letter body remains unchanged in both templates", () => {
    for (const variant of ["myself", "other"] as const) {
      const text = buildFutureDeliveryText({
        letterBodyPlaintext: LETTER_BODY,
        deliveryDateFormatted: "June 15, 2028",
        variant,
      });
      expect(text).toContain(LETTER_BODY);
    }
  });
});

describe("authoritative recipient context resolution", () => {
  it("prefers letter recipient_context over collection", async () => {
    const { fetchCollectionForEntitlement } = await import(
      "../src/db/collection-delivery"
    );
    vi.mocked(fetchCollectionForEntitlement).mockResolvedValueOnce({
      id: "col-1",
      entitlement_id: "ent-1",
      collection_mechanism: "FIXED_MILESTONES",
      shared_recipient_context: { relationship: "My daughter", recipient_name: "Emma" },
      delivery_email: null,
      delivery_email_mode: null,
      delivery_email_verified_at: null,
      surprise_declaration_accepted_at: null,
    });

    const ctx = await resolveAuthoritativeRecipientContext(
      {} as never,
      {
        recipient_context: { relationship: "Myself" },
        entitlement_ref: "ent-1",
      },
    );
    expect(ctx?.relationship).toBe("Myself");

    const variant = await resolveFutureDeliveryEnvelopeVariant({} as never, {
      recipient_context: { relationship: "Myself" },
      entitlement_ref: "ent-1",
    });
    expect(variant).toBe("myself");
  });

  it("falls back to collection shared recipient when letter context missing", async () => {
    const { fetchCollectionForEntitlement } = await import(
      "../src/db/collection-delivery"
    );
    vi.mocked(fetchCollectionForEntitlement).mockResolvedValueOnce({
      id: "col-1",
      entitlement_id: "ent-1",
      collection_mechanism: "RECURRING",
      shared_recipient_context: { relationship: "My partner", recipient_name: "Sam" },
      delivery_email: null,
      delivery_email_mode: null,
      delivery_email_verified_at: null,
      surprise_declaration_accepted_at: null,
    });

    const variant = await resolveFutureDeliveryEnvelopeVariant({} as never, {
      recipient_context: null,
      entitlement_ref: "ent-1",
    });
    expect(variant).toBe("other");
  });
});
