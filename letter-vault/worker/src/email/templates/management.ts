import {
  normalizeEmailLocale,
  type EmailLocale,
} from "../../lib/email-locale";

function lang(locale?: EmailLocale | string | null): EmailLocale {
  return normalizeEmailLocale(locale);
}

export function buildManagementLinkSubject(
  locale?: EmailLocale | string | null,
): string {
  return lang(locale) === "hr"
    ? "Upravljajte svojim pismom u The Letter Vaultu"
    : "Manage your Letter Vault letter";
}

export function buildManagementLinkHtml(
  magicLinkUrl: string,
  locale?: EmailLocale | string | null,
): string {
  const hr = lang(locale) === "hr";
  const cta = hr ? "Otvori upravljanje pismom" : "Open letter management";
  return `<!DOCTYPE html>
<html lang="${hr ? "hr" : "en"}"><body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p>${
    hr
      ? "Zatražili ste pristup za upravljanje svojim pismom u The Letter Vaultu."
      : "You requested access to manage your Letter Vault letter."
  }</p>
  <p>${
    hr
      ? "Ova poveznica vrijedi 20 minuta i može se iskoristiti samo jednom."
      : "This link expires in 20 minutes and works once."
  }</p>
  <p><a href="${magicLinkUrl}">${cta}</a></p>
  <p style="font-size: 14px; color: #666;">${
    hr
      ? "Ako niste zatražili ovaj pristup, zanemarite ovu poruku."
      : "If you did not request this, ignore this email."
  }</p>
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body></html>`;
}

export function buildManagementLinkText(
  magicLinkUrl: string,
  locale?: EmailLocale | string | null,
): string {
  const hr = lang(locale) === "hr";
  return [
    hr
      ? "Zatražili ste pristup za upravljanje svojim pismom u The Letter Vaultu."
      : "You requested access to manage your Letter Vault letter.",
    "",
    hr
      ? "Ova poveznica vrijedi 20 minuta i može se iskoristiti samo jednom."
      : "This link expires in 20 minutes and works once.",
    "",
    magicLinkUrl,
    "",
    hr
      ? "Ako niste zatražili ovaj pristup, zanemarite ovu poruku."
      : "If you did not request this, ignore this email.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}

export function buildDeliveryEmailVerifySubject(
  locale?: EmailLocale | string | null,
): string {
  return lang(locale) === "hr"
    ? "Potvrdite novu e-mail adresu za dostavu pisma"
    : "Confirm your new Letter Vault delivery email";
}

export function buildDeliveryEmailVerifyHtml(
  verifyUrl: string,
  locale?: EmailLocale | string | null,
): string {
  const hr = lang(locale) === "hr";
  const cta = hr
    ? "Potvrdi e-mail adresu za dostavu"
    : "Confirm delivery email";
  return `<!DOCTYPE html>
<html lang="${hr ? "hr" : "en"}"><body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p>${
    hr
      ? "Potvrdite ovu e-mail adresu za buduću dostavu pisma."
      : "Confirm this email address for future letter delivery."
  }</p>
  <p>${
    hr
      ? "Ova poveznica za potvrdu vrijedi 30 minuta."
      : "This verification link expires in 30 minutes."
  }</p>
  <p><a href="${verifyUrl}">${cta}</a></p>
  <p style="font-size: 14px; color: #666;">${
    hr
      ? "Ova poruka ne sadrži tekst pisma."
      : "No letter content is included in this message."
  }</p>
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body></html>`;
}

export function buildDeliveryEmailVerifyText(
  verifyUrl: string,
  locale?: EmailLocale | string | null,
): string {
  const hr = lang(locale) === "hr";
  return [
    hr
      ? "Potvrdite ovu e-mail adresu za buduću dostavu pisma."
      : "Confirm this email address for future letter delivery.",
    "",
    hr
      ? "Ova poveznica za potvrdu vrijedi 30 minuta."
      : "This verification link expires in 30 minutes.",
    "",
    verifyUrl,
    "",
    hr
      ? "Ova poruka ne sadrži tekst pisma."
      : "No letter content is included in this message.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}
