import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildAccessRecoveryRequestHtml,
  buildAccessRecoveryRequestSubject,
  buildAccessRecoveryRequestText,
  buildAccessRecoveryResetSuccessHtml,
  buildAccessRecoveryResetSuccessSubject,
  buildAccessRecoveryResetSuccessText,
} from "../src/email/templates/access-recovery";
import {
  buildFutureDeliveryHtml,
  buildFutureDeliverySubject,
  buildFutureDeliveryText,
} from "../src/email/templates/future-delivery";
import {
  buildSealConfirmationHtml,
  buildSealConfirmationSubject,
  buildSealConfirmationText,
} from "../src/email/templates/seal-confirmation";
import { buildWelcomeAccessEmail } from "../src/email/templates/welcome";
import {
  EMAIL_LOCALE_CONTEXT_KEY,
  emailLocaleFromAcceptLanguage,
  emailLocaleFromStripeCheckout,
  normalizeEmailLocale,
  readEmailLocaleFromRecipientContext,
  resolveEmailLocale,
  withEmailLocaleOnRecipientContext,
} from "../src/lib/email-locale";
import { futureDeliveryCopy } from "../src/lib/future-delivery-envelope";
import { buildSafeEntitlementSummary } from "../src/lib/access-recovery-labels";
import { normalizeRecipientDeliveryLocale } from "../src/lib/privacy-policy-constants";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const WORKER_SRC = join(TEST_DIR, "..", "src");
const LETTER_VAULT_ROOT = join(TEST_DIR, "..", "..");

function readWorker(relativePath: string): string {
  return readFileSync(join(WORKER_SRC, relativePath), "utf8");
}

function readVaultJs(relativePath: string): string {
  return readFileSync(join(LETTER_VAULT_ROOT, relativePath), "utf8");
}

const LETTER_BODY = "Draga Ana,\n\nOstaješ ista.\n\nLjubav";

const summaryEn = buildSafeEntitlementSummary(
  {
    display_title: null,
    product_type: "SINGLE",
    collection_mechanism: "SINGLE",
    template_config: null,
    letters_used: 0,
    letters_allowed: 1,
    created_at: "2026-01-15T12:00:00Z",
  },
  "en",
);

const summaryHr = buildSafeEntitlementSummary(
  {
    display_title: null,
    product_type: "SINGLE",
    collection_mechanism: "SINGLE",
    template_config: null,
    letters_used: 0,
    letters_allowed: 1,
    created_at: "2026-01-15T12:00:00Z",
  },
  "hr",
);

describe("email locale helpers", () => {
  it("normalizes and resolves Accept-Language with explicit override", () => {
    expect(normalizeEmailLocale("HR")).toBe("hr");
    expect(normalizeEmailLocale("en-GB")).toBe("en");
    expect(emailLocaleFromAcceptLanguage("hr-HR,hr;q=0.9,en;q=0.8")).toBe("hr");
    expect(emailLocaleFromAcceptLanguage("en-US,en;q=0.9")).toBe("en");
    expect(
      resolveEmailLocale({
        explicit: "hr",
        acceptLanguage: "en-US",
      }),
    ).toBe("hr");
    expect(
      resolveEmailLocale({
        explicit: null,
        acceptLanguage: "hr,en;q=0.5",
      }),
    ).toBe("hr");
  });

  it("prefers Stripe checkout metadata ui_locale over session.locale", () => {
    expect(
      emailLocaleFromStripeCheckout({
        metadataUiLocale: "hr",
        sessionLocale: "en",
      }),
    ).toBe("hr");
    expect(
      emailLocaleFromStripeCheckout({
        metadataUiLocale: null,
        sessionLocale: "hr",
      }),
    ).toBe("hr");
    expect(
      emailLocaleFromStripeCheckout({
        metadataUiLocale: null,
        sessionLocale: "auto",
      }),
    ).toBe("en");
  });

  it("stamps and reads email_locale on recipient_context without dropping relationship", () => {
    const stamped = withEmailLocaleOnRecipientContext(
      { relationship: "Myself" },
      "hr",
    );
    expect(stamped?.relationship).toBe("Myself");
    expect(stamped?.[EMAIL_LOCALE_CONTEXT_KEY]).toBe("hr");
    expect(readEmailLocaleFromRecipientContext(stamped)).toBe("hr");
    expect(readEmailLocaleFromRecipientContext({ relationship: "Myself" })).toBe(
      null,
    );
  });
});

describe("welcome email HR/EN", () => {
  it("uses English by default and Croatian when locale=hr", () => {
    const en = buildWelcomeAccessEmail({
      accessCode: "LV-test",
      vaultEntryUrl: "https://becoming366.com/letter-vault/app/",
    });
    expect(en.subject).toBe("Your Letter Vault access");
    expect(en.html).toContain("Your Vault is ready.");
    expect(en.html).toContain("ENTER YOUR VAULT →");
    expect(en.html).toContain(
      "https://becoming366.com/letter-vault/privacy-safety/?lang=en#terms-of-service",
    );

    const hr = buildWelcomeAccessEmail({
      accessCode: "LV-test",
      vaultEntryUrl: "https://becoming366.com/letter-vault/app/",
      locale: "hr",
    });
    expect(hr.subject).toBe("Tvoj pristup The Letter Vaultu");
    expect(hr.html).toContain("Tvoj Vault je spreman.");
    expect(hr.html).toContain("UDI U SVOJ VAULT →");
    expect(hr.html).toContain("LV-test");
    expect(hr.text).toContain("LV-test");
    expect(hr.html).toContain(
      "https://becoming366.com/letter-vault/privacy-safety/?lang=hr#terms-of-service",
    );
    expect(hr.html).toContain(
      "https://becoming366.com/letter-vault/privacy-safety/?lang=hr",
    );
    expect(hr.html).toContain(
      "https://becoming366.com/letter-vault/contract-withdrawal.html?lang=hr",
    );
    expect(hr.html).toContain(
      "https://becoming366.com/refund-policy.html?lang=hr",
    );
    expect(hr.html).not.toContain("https://becoming366.com/terms.html");
  });
});

describe("seal confirmation HR/EN", () => {
  it("localizes subject and body", () => {
    expect(buildSealConfirmationSubject()).toBe("Your letter is sealed");
    expect(buildSealConfirmationSubject("hr")).toBe("Tvoje pismo je zapečaćeno");
    const en = buildSealConfirmationHtml({ deliveryDateIso: "2028-06-15" });
    expect(en).toContain("Your letter is sealed.");
    const hr = buildSealConfirmationHtml({
      deliveryDateIso: "2028-06-15",
      locale: "hr",
    });
    expect(hr).toContain("Tvoje pismo je zapečaćeno.");
    expect(hr).toContain("Zakazana dostava");
    expect(buildSealConfirmationText({ deliveryDateIso: "2028-06-15", locale: "hr" })).toContain(
      "Čuvat ćemo ga do pravog trenutka.",
    );
  });
});

describe("access recovery HR/EN", () => {
  it("localizes request and reset-success emails; keeps code working until complete", () => {
    expect(buildAccessRecoveryRequestSubject()).toBe("Reset your Letter Vault access");
    expect(buildAccessRecoveryRequestSubject("hr")).toBe(
      "Poništi pristup The Letter Vaultu",
    );
    const enHtml = buildAccessRecoveryRequestHtml({
      recoveryLinks: [{ summary: summaryEn, url: "https://example.com/r" }],
    });
    expect(enHtml).toContain("Your current access code will keep working.");
    expect(enHtml).toContain("Reset access for this purchase");

    const hrHtml = buildAccessRecoveryRequestHtml({
      recoveryLinks: [{ summary: summaryHr, url: "https://example.com/r" }],
      locale: "hr",
    });
    expect(hrHtml).toContain("Trenutačni pristupni kod i dalje vrijedi.");
    expect(hrHtml).toContain("Poništi pristup za ovu kupnju");
    expect(hrHtml).toContain("Jedno pismo");
    expect(buildAccessRecoveryRequestText({
      recoveryLinks: [{ summary: summaryHr, url: "https://example.com/r" }],
      locale: "hr",
    })).toContain("Trenutačni pristupni kod i dalje vrijedi.");

    expect(buildAccessRecoveryResetSuccessSubject("hr")).toBe(
      "Tvoj pristupni kod The Letter Vaulta je poništen",
    );
    const resetHr = buildAccessRecoveryResetSuccessHtml({
      accessCode: "LV-new",
      vaultEntryUrl: "https://becoming366.com/letter-vault/",
      productLabel: "Jedno pismo",
      locale: "hr",
    });
    expect(resetHr).toContain("Tvoj novi pristupni kod:");
    expect(resetHr).toContain("LV-new");
    expect(resetHr).toContain("Uđi u Vault");
    expect(
      buildAccessRecoveryResetSuccessText({
        accessCode: "LV-new",
        vaultEntryUrl: "https://becoming366.com/letter-vault/",
        productLabel: "Jedno pismo",
        locale: "hr",
      }),
    ).toContain("LV-new");
  });
});

describe("future delivery HR/EN + letter body preserved", () => {
  it("localizes envelope copy and never translates the letter body", () => {
    expect(buildFutureDeliverySubject("myself")).toBe(
      futureDeliveryCopy("myself", "en").subject,
    );
    expect(buildFutureDeliverySubject("myself", "hr")).toBe(
      "Jedno pismo. Sačuvano za ovaj dan",
    );
    expect(buildFutureDeliverySubject("other", "hr")).toBe(
      "Netko je napisao ovo pismo za tebe",
    );

    const hrHtml = buildFutureDeliveryHtml({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "15. lipnja 2028.",
      variant: "myself",
      locale: "hr",
    });
    expect(hrHtml).toContain("Jedno pismo. Sačuvano za ovaj dan.");
    expect(hrHtml).toContain("Zakazano za: 15. lipnja 2028");
    expect(hrHtml).toContain("Draga Ana");
    expect(hrHtml).toContain("Ostaješ ista.");
    expect(hrHtml).not.toContain("You asked us");
    expect(hrHtml).not.toContain("Ovo smo trebali");

    const otherHr = buildFutureDeliveryHtml({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "15. lipnja 2028.",
      variant: "other",
      locale: "hr",
      recipientPrivacyNoticeUrl:
        "https://becoming366.com/letter-vault/privacy-safety/?lang=hr#recipient-privacy",
      senderDisplayName: "Mama",
    });
    expect(otherHr).toContain("Netko je napisao ovo pismo za tebe.");
    expect(otherHr).toContain("ZAŠTO PRIMAŠ OVO PISMO?");
    expect(otherHr).toContain("Draga Ana");
    expect(otherHr).toContain("Ostaješ ista.");
    expect(otherHr).toContain("Mama");

    const text = buildFutureDeliveryText({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "15. lipnja 2028.",
      variant: "myself",
      locale: "hr",
    });
    expect(text).toContain(LETTER_BODY);
    expect(text).toContain("Jedno pismo. Sačuvano za ovaj dan.");
  });

  it("designed delivery keeps HR intro and original body", () => {
    const html = buildFutureDeliveryHtml({
      letterBodyPlaintext: LETTER_BODY,
      deliveryDateFormatted: "15. lipnja 2028.",
      variant: "myself",
      locale: "hr",
      letterDesignKey: "timeless",
    });
    expect(html).toContain("Jedno pismo. Sačuvano za ovaj dan.");
    expect(html).toContain("Draga Ana");
    expect(html).toContain("Ostaješ ista.");
    expect(html).toContain("Zakazano za:");
  });

  it("treats hr-HR tags the same for privacy and envelope locale", () => {
    expect(normalizeRecipientDeliveryLocale("hr-HR")).toBe("hr");
    expect(normalizeEmailLocale("hr-HR")).toBe("hr");
  });
});

describe("real send paths pass locale (source wiring)", () => {
  it("stamps email_locale at seal and reads it at scheduled delivery", () => {
    const vault = readWorker("routes/vault.ts");
    const scheduler = readWorker("delivery/scheduler.ts");
    expect(vault).toContain("withEmailLocaleOnRecipientContext");
    expect(vault).toContain("sealLocale");
    expect(vault).toContain("buildSealConfirmationSubject(sealLocale)");
    expect(vault).toContain("locale: sealLocale");
    expect(scheduler).toContain("readEmailLocaleFromRecipientContext");
    expect(scheduler).toContain("deliveryLocale");
    expect(scheduler).toContain(
      "buildFutureDeliverySubject(envelopeVariant, deliveryLocale)",
    );
    expect(scheduler).toContain("locale: deliveryLocale");
  });

  it("welcome and Stripe recovery use checkout email_locale", () => {
    const webhook = readWorker("routes/stripe-webhook.ts");
    const purchases = readWorker("db/stripe-purchases.ts");
    const fulfillment = readWorker("lib/stripe-purchase-fulfillment.ts");
    const welcomeIssue = readWorker("routes/welcome-issue.ts");
    expect(webhook).toContain("emailLocaleFromStripeCheckout");
    expect(webhook).toContain("email_locale:");
    expect(fulfillment).toContain("emailLocale: input.email_locale");
    expect(purchases).toContain("buildWelcomeAccessEmail");
    expect(purchases).toContain("locale,");
    expect(purchases).toContain("buildAccessRecoveryRequestSubject(locale)");
    expect(welcomeIssue).toContain("normalizeEmailLocale(body.locale)");
  });

  it("access recovery request/complete localize emails; code resets only on complete", () => {
    const routes = readWorker("routes/access-recovery.ts");
    expect(routes).toContain("resolveEmailLocale");
    expect(routes).toContain("buildAccessRecoveryRequestSubject(locale)");
    expect(routes).toContain("buildAccessRecoveryResetSuccessSubject(locale)");
    expect(routes).toContain("resetAccessCodeAtomic");
    const requestHandler = routes.slice(
      routes.indexOf("handleAccessRecoveryRequest"),
      routes.indexOf("handleAccessRecoveryPreview"),
    );
    expect(requestHandler).not.toContain("resetAccessCodeAtomic");
    const completeHandler = routes.slice(
      routes.indexOf("handleAccessRecoveryComplete"),
    );
    expect(completeHandler).toContain("resetAccessCodeAtomic");
  });

  it("client seal/recovery/checkout send purchaser UI locale", () => {
    const appJs = readVaultJs("js/app.js");
    const checkout = readVaultJs("js/checkout-start.js");
    expect(appJs).toContain("/seal");
    expect(appJs).toContain("LvI18n.getLang()");
    expect(appJs).toMatch(/\/seal[\s\S]*?locale:\s*[\s\S]*?LvI18n\.getLang\(\)/);
    expect(appJs).toMatch(
      /access-recovery\/request[\s\S]*?locale:\s*[\s\S]*?LvI18n\.getLang\(\)/,
    );
    expect(appJs).toMatch(
      /access-recovery\/complete[\s\S]*?locale:\s*[\s\S]*?LvI18n\.getLang\(\)/,
    );
    expect(checkout).toContain("ui_locale: uiLocale");
  });
});
