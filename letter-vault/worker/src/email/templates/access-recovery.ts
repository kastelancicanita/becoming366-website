import type { SafeEntitlementSummary } from "../../lib/access-recovery-labels";
import {
  normalizeEmailLocale,
  type EmailLocale,
} from "../../lib/email-locale";

function lang(locale?: EmailLocale | string | null): EmailLocale {
  return normalizeEmailLocale(locale);
}

export function buildAccessRecoveryRequestSubject(
  locale?: EmailLocale | string | null,
): string {
  return lang(locale) === "hr"
    ? "Poništi pristup The Letter Vaultu"
    : "Reset your Letter Vault access";
}

function recoveryLinkAnchor(locale: EmailLocale): string {
  return locale === "hr"
    ? "Poništi pristup za ovu kupnju"
    : "Reset access for this purchase";
}

function recoveryLinkBlock(
  label: string,
  url: string,
  locale: EmailLocale,
): string {
  return `<p><strong>${label}</strong><br><a href="${url}">${recoveryLinkAnchor(locale)}</a></p>`;
}

function recoveryLinkText(label: string, url: string): string {
  return `${label}\n${url}`;
}

export function buildAccessRecoveryRequestHtml(input: {
  recoveryLinks: Array<{ summary: SafeEntitlementSummary; url: string }>;
  locale?: EmailLocale | string | null;
}): string {
  const locale = lang(input.locale);
  const hr = locale === "hr";
  const intro =
    input.recoveryLinks.length === 1
      ? hr
        ? "<p>Zatražio/la si poništavanje pristupnog koda The Letter Vaulta.</p>"
        : "<p>You requested to reset your Letter Vault access code.</p>"
      : hr
        ? "<p>Zatražio/la si poništavanje pristupnog koda The Letter Vaulta. Na ovom e-mailu imaš više od jedne kupnje — odaberi onu koju želiš poništiti:</p>"
        : "<p>You requested to reset your Letter Vault access code. You have more than one Letter Vault purchase on this email — choose the one you want to reset:</p>";

  const linksHtml = input.recoveryLinks
    .map(({ summary, url }) => {
      const label = `${summary.display_title} · ${hr ? "Kupljeno" : "Purchased"} ${summary.purchase_month_year} · ${summary.progress_label}`;
      return recoveryLinkBlock(label, url, locale);
    })
    .join("\n  ");

  const expiry = hr
    ? "<p>Svaki link vrijedi 30 minuta i može se iskoristiti samo jednom.</p>"
    : "<p>Each link expires in 30 minutes and works once.</p>";
  const ignore = hr
    ? '<p style="font-size: 14px; color: #666;">Ako nisi zatražio/la ovo, zanemari ovaj e-mail. Trenutačni pristupni kod i dalje vrijedi.</p>'
    : '<p style="font-size: 14px; color: #666;">If you did not request this, ignore this email. Your current access code will keep working.</p>';

  return `<!DOCTYPE html>
<html lang="${locale}"><body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  ${intro}
  ${expiry}
  ${linksHtml}
  ${ignore}
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body></html>`;
}

export function buildAccessRecoveryRequestText(input: {
  recoveryLinks: Array<{ summary: SafeEntitlementSummary; url: string }>;
  locale?: EmailLocale | string | null;
}): string {
  const locale = lang(input.locale);
  const hr = locale === "hr";
  const intro =
    input.recoveryLinks.length === 1
      ? hr
        ? "Zatražio/la si poništavanje pristupnog koda The Letter Vaulta."
        : "You requested to reset your Letter Vault access code."
      : hr
        ? "Zatražio/la si poništavanje pristupnog koda The Letter Vaulta. Na ovom e-mailu imaš više od jedne kupnje — odaberi onu koju želiš poništiti:"
        : "You requested to reset your Letter Vault access code. You have more than one Letter Vault purchase on this email — choose the one you want to reset:";

  const linkLines = input.recoveryLinks.flatMap(({ summary, url }) => {
    const label = `${summary.display_title} · ${hr ? "Kupljeno" : "Purchased"} ${summary.purchase_month_year} · ${summary.progress_label}`;
    return ["", recoveryLinkText(label, url)];
  });

  return [
    intro,
    "",
    hr
      ? "Svaki link vrijedi 30 minuta i može se iskoristiti samo jednom."
      : "Each link expires in 30 minutes and works once.",
    ...linkLines,
    "",
    hr
      ? "Ako nisi zatražio/la ovo, zanemari ovaj e-mail. Trenutačni pristupni kod i dalje vrijedi."
      : "If you did not request this, ignore this email. Your current access code will keep working.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}

export function buildAccessRecoveryResetSuccessSubject(
  locale?: EmailLocale | string | null,
): string {
  return lang(locale) === "hr"
    ? "Tvoj pristupni kod The Letter Vaulta je poništen"
    : "Your Letter Vault access code has been reset";
}

export function buildAccessRecoveryResetSuccessHtml(input: {
  accessCode: string;
  vaultEntryUrl: string;
  productLabel: string;
  locale?: EmailLocale | string | null;
}): string {
  const locale = lang(input.locale);
  const hr = locale === "hr";
  return `<!DOCTYPE html>
<html lang="${locale}"><body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p>${hr ? "Tvoj pristupni kod The Letter Vaulta poništen je za" : "Your Letter Vault access code has been reset for"} <strong>${input.productLabel}</strong>.</p>
  <p><strong>${hr ? "Tvoj novi pristupni kod:" : "Your new access code:"}</strong><br><code style="font-size: 16px;">${input.accessCode}</code></p>
  <p><a href="${input.vaultEntryUrl}">${hr ? "Uđi u Vault" : "Enter the Vault"}</a></p>
  <p>${hr ? "Spremi ovaj pristupni kod na sigurno. Trebat će ti zajedno s istim e-mailom kupnje da ponovno otvoriš Vault." : "Store this access code somewhere safe. You will need it with the same purchase email to open your Vault again."}</p>
  <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
  <p style="font-size: 14px; color: #444;"><strong>${hr ? "Sigurnosna napomena:" : "Security notice:"}</strong> ${hr ? "Pristup The Letter Vaultu je poništen. Ako to nisi zatražio/la, odmah nas kontaktiraj na" : "Your Letter Vault access was reset. If you didn&rsquo;t request this, contact us immediately at"} <a href="mailto:hello@becoming366.com">hello@becoming366.com</a>.</p>
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body></html>`;
}

export function buildAccessRecoveryResetSuccessText(input: {
  accessCode: string;
  vaultEntryUrl: string;
  productLabel: string;
  locale?: EmailLocale | string | null;
}): string {
  const locale = lang(input.locale);
  const hr = locale === "hr";
  return [
    hr
      ? `Tvoj pristupni kod The Letter Vaulta poništen je za ${input.productLabel}.`
      : `Your Letter Vault access code has been reset for ${input.productLabel}.`,
    "",
    hr
      ? `Tvoj novi pristupni kod: ${input.accessCode}`
      : `Your new access code: ${input.accessCode}`,
    "",
    hr
      ? `Uđi u Vault: ${input.vaultEntryUrl}`
      : `Enter the Vault: ${input.vaultEntryUrl}`,
    "",
    hr
      ? "Spremi ovaj pristupni kod na sigurno. Trebat će ti zajedno s istim e-mailom kupnje da ponovno otvoriš Vault."
      : "Store this access code somewhere safe. You will need it with the same purchase email to open your Vault again.",
    "",
    hr
      ? "Sigurnosna napomena: Pristup The Letter Vaultu je poništen. Ako to nisi zatražio/la, odmah nas kontaktiraj na hello@becoming366.com."
      : "Security notice: Your Letter Vault access was reset. If you didn't request this, contact us immediately at hello@becoming366.com.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}
