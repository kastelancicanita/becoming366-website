import type { Env } from "../env";
import { AFFILIATE_LOGIN_TTL_MINUTES } from "./affiliate-auth";
import { letterVaultPublicBaseUrl } from "./letter-vault-public-url";
import { sendViaResend, type ResendSendResult } from "../email/resend-client";

export type AffiliateLoginSend = (
  env: Env,
  input: { to: string; subject: string; html: string; text: string },
) => Promise<ResendSendResult>;

export function buildAffiliateLoginUrl(
  uiBaseUrl: string | undefined,
  token: string,
  locale: "en" | "hr" = "hr",
): string | null {
  const raw = (uiBaseUrl ?? "").trim();
  if (!raw || token.trim() === "") return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const page = new URL(`${letterVaultPublicBaseUrl(raw)}/affiliate/`);
  page.searchParams.set("token", token.trim());
  page.searchParams.set("lang", locale === "en" ? "en" : "hr");
  return page.toString();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildAffiliateLoginMessage(input: { locale: "en" | "hr"; loginUrl: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const minutes = String(AFFILIATE_LOGIN_TTL_MINUTES);
  if (input.locale === "hr") {
    const text = [
      "Otvorite ovu stranicu i pritisnite Otvori da biste vidjeli svoje partnerske provizije.",
      `Poveznica vrijedi ${minutes} minuta i može se iskoristiti jednom.`,
      input.loginUrl,
    ].join("\n\n");
    return {
      subject: "Prijava partnera — The Letter Vault",
      text,
      html: `<p>Otvorite ovu stranicu i pritisnite Otvori da biste vidjeli svoje partnerske provizije.</p><p>Poveznica vrijedi ${minutes} minuta i može se iskoristiti jednom.</p><p><a href="${escapeHtml(input.loginUrl)}">Otvori partnersku ploču</a></p>`,
    };
  }
  const text = [
    "Open this page and press Open to see your partner commissions.",
    `The link works for ${minutes} minutes and can be used once.`,
    input.loginUrl,
  ].join("\n\n");
  return {
    subject: "Partner login — The Letter Vault",
    text,
    html: `<p>Open this page and press Open to see your partner commissions.</p><p>The link works for ${minutes} minutes and can be used once.</p><p><a href="${escapeHtml(input.loginUrl)}">Open the partner dashboard</a></p>`,
  };
}

/** Sends the one-time page link. Without a Resend key, sendViaResend does not call the network. */
export async function deliverAffiliateLoginLink(
  env: Env,
  input: { to: string; locale: "en" | "hr"; token: string },
  send: AffiliateLoginSend = sendViaResend,
): Promise<{ ok: boolean }> {
  const loginUrl = buildAffiliateLoginUrl(env.LETTER_VAULT_UI_BASE_URL, input.token, input.locale);
  if (!loginUrl) return { ok: false };
  const message = buildAffiliateLoginMessage({ locale: input.locale, loginUrl });
  const result = await send(env, { to: input.to, ...message });
  return { ok: result.ok };
}
