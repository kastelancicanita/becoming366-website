import { normalizeEmailLocale } from "./email-locale";

/**
 * Absolute base for Letter Vault static pages and /app/.
 * Production mounts LV under /letter-vault; the dedicated Pages preview alias mounts it at origin root.
 */
export function letterVaultPublicBaseUrl(uiBaseUrl: string | undefined): string {
  const fallback = "https://becoming366.com/letter-vault";
  const raw = (uiBaseUrl ?? "").trim().replace(/\/$/, "");
  if (!raw) return fallback;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return fallback;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return fallback;
  const path = u.pathname.replace(/\/$/, "");
  if (path === "/letter-vault" || path.endsWith("/letter-vault")) {
    return `${u.origin}${path}`;
  }
  // letter-vault-*-preview.*.pages.dev hosts the LV package at /
  if (u.hostname.endsWith(".pages.dev") && /letter-vault/i.test(u.hostname)) {
    return u.origin;
  }
  return `${u.origin}/letter-vault`;
}

export function letterVaultAppUrl(uiBaseUrl: string | undefined): string {
  return `${letterVaultPublicBaseUrl(uiBaseUrl)}/app/`;
}

/** Site origin for shared policies (refund) that live next to the main site or preview root. */
export function siteOriginFromUiBase(uiBaseUrl: string | undefined): string {
  const raw = (uiBaseUrl ?? "https://becoming366.com").trim();
  try {
    return new URL(raw).origin;
  } catch {
    return "https://becoming366.com";
  }
}

/**
 * Derive the LV public base from a vault entry /app/ URL
 * (…/letter-vault/app/ on the main site, …/app/ on the preview alias).
 */
export function letterVaultPublicBaseFromEntryUrl(vaultEntryUrl: string): string {
  try {
    const u = new URL(vaultEntryUrl);
    let path = u.pathname.replace(/\/$/, "");
    if (path.endsWith("/app")) path = path.slice(0, -"/app".length);
    path = path.replace(/\/$/, "");
    if (path === "/letter-vault" || path.endsWith("/letter-vault")) {
      return `${u.origin}${path}`;
    }
    return u.origin;
  } catch {
    return "https://becoming366.com/letter-vault";
  }
}

export type LetterVaultLegalUrls = {
  termsUrl: string;
  refundUrl: string;
  privacySafetyUrl: string;
  withdrawalUrl: string;
};

/** Purchaser-facing legal links for welcome (and similar) emails. */
export function letterVaultLegalUrls(
  vaultEntryUrl: string,
  locale: string | null | undefined,
): LetterVaultLegalUrls {
  const lang = normalizeEmailLocale(locale);
  const lv = letterVaultPublicBaseFromEntryUrl(vaultEntryUrl);
  let siteOrigin: string;
  try {
    siteOrigin = new URL(vaultEntryUrl).origin;
  } catch {
    siteOrigin = "https://becoming366.com";
  }
  return {
    termsUrl: `${lv}/privacy-safety/?lang=${lang}#terms-of-service`,
    refundUrl: `${siteOrigin}/refund-policy.html?lang=${lang}`,
    privacySafetyUrl: `${lv}/privacy-safety/?lang=${lang}`,
    withdrawalUrl: `${lv}/contract-withdrawal.html?lang=${lang}`,
  };
}
