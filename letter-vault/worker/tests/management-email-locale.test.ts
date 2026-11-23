import { describe, expect, it } from "vitest";
import {
  buildDeliveryEmailVerifyHtml,
  buildDeliveryEmailVerifySubject,
  buildDeliveryEmailVerifyText,
  buildManagementLinkHtml,
  buildManagementLinkSubject,
  buildManagementLinkText,
} from "../src/email/templates/management";
import {
  EMAIL_LOCALE_CONTEXT_KEY,
  resolveManagementEmailLocale,
} from "../src/lib/email-locale";

const ACTIVATE = "https://example.com/manage?management_token=abc";
const VERIFY = "https://example.com/confirm?token=xyz";

describe("resolveManagementEmailLocale", () => {
  it("prefers explicit hr over stored locale", () => {
    expect(
      resolveManagementEmailLocale({
        explicit: "hr",
        recipientContext: { [EMAIL_LOCALE_CONTEXT_KEY]: "en" },
      }),
    ).toBe("hr");
  });

  it("falls back to recipient_context.email_locale when explicit missing", () => {
    expect(
      resolveManagementEmailLocale({
        recipientContext: { [EMAIL_LOCALE_CONTEXT_KEY]: "hr" },
      }),
    ).toBe("hr");
  });

  it("defaults to en when locale unavailable", () => {
    expect(resolveManagementEmailLocale({})).toBe("en");
    expect(resolveManagementEmailLocale({ explicit: "" })).toBe("en");
    expect(resolveManagementEmailLocale({ explicit: "de" })).toBe("en");
    expect(
      resolveManagementEmailLocale({ recipientContext: { other: true } }),
    ).toBe("en");
  });

  it("normalizes hr-HR explicit values", () => {
    expect(resolveManagementEmailLocale({ explicit: "hr-HR" })).toBe("hr");
  });
});

describe("management link email HR/EN", () => {
  it("keeps English copy unchanged by default", () => {
    expect(buildManagementLinkSubject()).toBe("Manage your Letter Vault letter");
    expect(buildManagementLinkSubject("en")).toBe(
      "Manage your Letter Vault letter",
    );
    const html = buildManagementLinkHtml(ACTIVATE);
    expect(html).toContain('lang="en"');
    expect(html).toContain("You requested access to manage your Letter Vault letter.");
    expect(html).toContain("This link expires in 20 minutes and works once.");
    expect(html).toContain(`<a href="${ACTIVATE}">Open letter management</a>`);
    expect(html).toContain("If you did not request this, ignore this email.");
    expect(html).toContain("The Letter Vault · Becoming366");
    const text = buildManagementLinkText(ACTIVATE);
    expect(text).toContain("You requested access to manage your Letter Vault letter.");
    expect(text).toContain(ACTIVATE);
    expect(text).toContain("If you did not request this, ignore this email.");
  });

  it("uses approved Croatian copy for hr", () => {
    expect(buildManagementLinkSubject("hr")).toBe(
      "Upravljajte svojim pismom u The Letter Vaultu",
    );
    const html = buildManagementLinkHtml(ACTIVATE, "hr");
    expect(html).toContain('lang="hr"');
    expect(html).toContain(
      "Zatražili ste pristup za upravljanje svojim pismom u The Letter Vaultu.",
    );
    expect(html).toContain(
      "Ova poveznica vrijedi 20 minuta i može se iskoristiti samo jednom.",
    );
    expect(html).toContain(
      `<a href="${ACTIVATE}">Otvori upravljanje pismom</a>`,
    );
    expect(html).toContain(
      "Ako niste zatražili ovaj pristup, zanemarite ovu poruku.",
    );
    const text = buildManagementLinkText(ACTIVATE, "hr");
    expect(text).toContain(
      "Zatražili ste pristup za upravljanje svojim pismom u The Letter Vaultu.",
    );
    expect(text).toContain(ACTIVATE);
    expect(text).toContain(
      "Ako niste zatražili ovaj pristup, zanemarite ovu poruku.",
    );
  });
});

describe("delivery email verify HR/EN", () => {
  it("keeps English copy unchanged by default", () => {
    expect(buildDeliveryEmailVerifySubject()).toBe(
      "Confirm your new Letter Vault delivery email",
    );
    const html = buildDeliveryEmailVerifyHtml(VERIFY);
    expect(html).toContain('lang="en"');
    expect(html).toContain(
      "Confirm this email address for future letter delivery.",
    );
    expect(html).toContain("This verification link expires in 30 minutes.");
    expect(html).toContain(`<a href="${VERIFY}">Confirm delivery email</a>`);
    expect(html).toContain("No letter content is included in this message.");
    const text = buildDeliveryEmailVerifyText(VERIFY);
    expect(text).toContain(VERIFY);
    expect(text).toContain("No letter content is included in this message.");
  });

  it("uses approved Croatian copy for hr", () => {
    expect(buildDeliveryEmailVerifySubject("hr")).toBe(
      "Potvrdite novu e-mail adresu za dostavu pisma",
    );
    const html = buildDeliveryEmailVerifyHtml(VERIFY, "hr");
    expect(html).toContain('lang="hr"');
    expect(html).toContain(
      "Potvrdite ovu e-mail adresu za buduću dostavu pisma.",
    );
    expect(html).toContain("Ova poveznica za potvrdu vrijedi 30 minuta.");
    expect(html).toContain(
      `<a href="${VERIFY}">Potvrdi e-mail adresu za dostavu</a>`,
    );
    expect(html).toContain("Ova poruka ne sadrži tekst pisma.");
    const text = buildDeliveryEmailVerifyText(VERIFY, "hr");
    expect(text).toContain(VERIFY);
    expect(text).toContain("Ova poruka ne sadrži tekst pisma.");
  });
});
