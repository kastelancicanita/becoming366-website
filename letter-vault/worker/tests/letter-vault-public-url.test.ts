import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import {
  letterVaultAppUrl,
  letterVaultLegalUrls,
  letterVaultPublicBaseUrl,
} from "../src/lib/letter-vault-public-url";
import { recipientPrivacyNoticeUrl } from "../src/lib/privacy-policy-constants";

describe("letterVaultPublicBaseUrl", () => {
  it("mounts under /letter-vault on the main site", () => {
    expect(letterVaultPublicBaseUrl("https://becoming366.com")).toBe(
      "https://becoming366.com/letter-vault",
    );
    expect(letterVaultAppUrl("https://becoming366.com")).toBe(
      "https://becoming366.com/letter-vault/app/",
    );
  });

  it("uses origin root on the dedicated LV Pages preview alias", () => {
    const preview =
      "https://letter-vault-phase7-preview.becoming366-website.pages.dev";
    expect(letterVaultPublicBaseUrl(preview)).toBe(preview);
    expect(letterVaultAppUrl(preview)).toBe(`${preview}/app/`);
  });
});

describe("letterVaultLegalUrls", () => {
  it("points Terms to LV Privacy & Safety #terms-of-service with locale", () => {
    const hr = letterVaultLegalUrls(
      "https://becoming366.com/letter-vault/app/",
      "hr",
    );
    expect(hr.termsUrl).toBe(
      "https://becoming366.com/letter-vault/privacy-safety/?lang=hr#terms-of-service",
    );
    expect(hr.privacySafetyUrl).toBe(
      "https://becoming366.com/letter-vault/privacy-safety/?lang=hr",
    );
    expect(hr.withdrawalUrl).toBe(
      "https://becoming366.com/letter-vault/contract-withdrawal.html?lang=hr",
    );
    expect(hr.refundUrl).toBe(
      "https://becoming366.com/refund-policy.html?lang=hr",
    );
  });

  it("uses preview-root paths when entry URL is on the alias", () => {
    const preview =
      "https://letter-vault-phase7-preview.becoming366-website.pages.dev";
    const en = letterVaultLegalUrls(`${preview}/app/`, "en");
    expect(en.termsUrl).toBe(
      `${preview}/privacy-safety/?lang=en#terms-of-service`,
    );
    expect(en.privacySafetyUrl).toBe(`${preview}/privacy-safety/?lang=en`);
    expect(en.withdrawalUrl).toBe(
      `${preview}/contract-withdrawal.html?lang=en`,
    );
    expect(en.refundUrl).toBe(`${preview}/refund-policy.html?lang=en`);
  });
});

describe("recipientPrivacyNoticeUrl", () => {
  it("includes /letter-vault on production UI base", () => {
    const env = {
      VAULT_ENV: "production",
      LETTER_VAULT_UI_BASE_URL: "https://becoming366.com",
    } as Env;
    expect(recipientPrivacyNoticeUrl(env, "hr")).toBe(
      "https://becoming366.com/letter-vault/privacy-safety/?lang=hr#recipient-privacy",
    );
  });

  it("uses preview root on the staging UI alias", () => {
    const preview =
      "https://letter-vault-phase7-preview.becoming366-website.pages.dev";
    const env = {
      VAULT_ENV: "staging",
      LETTER_VAULT_UI_BASE_URL: preview,
    } as Env;
    expect(recipientPrivacyNoticeUrl(env, "en")).toBe(
      `${preview}/privacy-safety/?lang=en#recipient-privacy`,
    );
  });
});
