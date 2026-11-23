/**
 * Purchaser UI language for transactional emails (EN | HR).
 * Future delivery reads the locale sealed onto the letter so the
 * envelope language does not depend on the browser years later.
 */

export type EmailLocale = "en" | "hr";

/** Stored on letter.recipient_context at seal time (no dedicated DB column yet). */
export const EMAIL_LOCALE_CONTEXT_KEY = "email_locale";

export function normalizeEmailLocale(
  value: string | null | undefined,
): EmailLocale {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-")
    .split("-")[0] === "hr"
    ? "hr"
    : "en";
}

/** Prefer an explicit client value, then Accept-Language, then English. */
export function resolveEmailLocale(input: {
  explicit?: string | null;
  acceptLanguage?: string | null;
}): EmailLocale {
  if (input.explicit != null && String(input.explicit).trim() !== "") {
    return normalizeEmailLocale(input.explicit);
  }
  return emailLocaleFromAcceptLanguage(input.acceptLanguage);
}

export function emailLocaleFromAcceptLanguage(
  header: string | null | undefined,
): EmailLocale {
  const raw = String(header || "").trim();
  if (!raw) return "en";
  for (const part of raw.split(",")) {
    const tag = part.trim().split(";")[0]?.trim() ?? "";
    if (!tag) continue;
    if (normalizeEmailLocale(tag) === "hr") return "hr";
  }
  return "en";
}

/** Stripe Checkout Session.locale or metadata.ui_locale → EmailLocale. */
export function emailLocaleFromStripeCheckout(input: {
  metadataUiLocale?: string | null;
  sessionLocale?: string | null;
}): EmailLocale {
  if (input.metadataUiLocale != null && String(input.metadataUiLocale).trim()) {
    return normalizeEmailLocale(input.metadataUiLocale);
  }
  const session = String(input.sessionLocale || "")
    .trim()
    .toLowerCase();
  if (!session || session === "auto") return "en";
  return normalizeEmailLocale(session);
}

export function readEmailLocaleFromRecipientContext(
  ctx: Record<string, unknown> | null | undefined,
): EmailLocale | null {
  if (!ctx || typeof ctx !== "object") return null;
  const raw = ctx[EMAIL_LOCALE_CONTEXT_KEY];
  if (typeof raw !== "string" || !raw.trim()) return null;
  return normalizeEmailLocale(raw);
}

/** Clone recipient_context and stamp email_locale for durable delivery copy. */
export function withEmailLocaleOnRecipientContext(
  ctx: Record<string, unknown> | null | undefined,
  locale: EmailLocale,
): Record<string, unknown> | null {
  const base =
    ctx && typeof ctx === "object" && !Array.isArray(ctx) ? { ...ctx } : {};
  base[EMAIL_LOCALE_CONTEXT_KEY] = locale;
  return base;
}

export function scheduledForLabel(locale: EmailLocale): string {
  return locale === "hr" ? "Zakazano za" : "Scheduled for";
}

/**
 * Management transactional emails: prefer explicit request locale,
 * then sealed letter/collection recipient_context.email_locale, else EN.
 */
export function resolveManagementEmailLocale(input: {
  explicit?: string | null;
  recipientContext?: Record<string, unknown> | null;
}): EmailLocale {
  if (input.explicit != null && String(input.explicit).trim() !== "") {
    return normalizeEmailLocale(input.explicit);
  }
  return readEmailLocaleFromRecipientContext(input.recipientContext) ?? "en";
}
