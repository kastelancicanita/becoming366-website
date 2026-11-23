/**
 * Future delivery email — the ONLY place letter body may appear (in outbound payload).
 * Never persist plaintext from this template.
 */

import type { FutureDeliveryEnvelopeVariant } from "../../lib/future-delivery-envelope";
import { futureDeliveryCopy } from "../../lib/future-delivery-envelope";
import {
  scheduledForLabel,
  normalizeEmailLocale,
  type EmailLocale,
} from "../../lib/email-locale";
import {
  normalizeRecipientDeliveryLocale,
  recipientDeliveryPrivacyCopy,
  type RecipientDeliveryLocale,
} from "../../lib/privacy-policy-constants";
import { recipientDeliverySourceBody } from "../../lib/sender-display-name";
import letterDesign from "../../../../js/letter-design-preview.js";
import { isLetterDesignKey, type LetterDesignKey } from "../../lib/letter-design-key";

export interface FutureDeliveryTemplateInput {
  letterBodyPlaintext: string;
  deliveryDateFormatted: string;
  variant: FutureDeliveryEnvelopeVariant;
  /** Required for non-myself delivery — Article 14 recipient privacy layer. */
  recipientPrivacyNoticeUrl?: string | null;
  /** Authoritative sender-selected display name for non-myself delivery. */
  senderDisplayName?: string | null;
  /**
   * Saved visual design. Null and omission keep the original single template
   * used by letters sealed before a design was chosen.
   */
  letterDesignKey?: LetterDesignKey | null;
  /** Purchaser UI language sealed with the letter; defaults to English. */
  locale?: RecipientDeliveryLocale | EmailLocale | string | null;
}

function copyForVariant(
  variant: FutureDeliveryEnvelopeVariant,
  locale: string | null | undefined,
) {
  return futureDeliveryCopy(variant, locale);
}

export function buildFutureDeliverySubject(
  variant: FutureDeliveryEnvelopeVariant,
  locale?: EmailLocale | string | null,
): string {
  return copyForVariant(variant, locale).subject;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveSourceBody(
  senderDisplayName: string | null | undefined,
  locale: string | null | undefined,
): string {
  const trimmed = senderDisplayName?.trim();
  const copy = recipientDeliveryPrivacyCopy(locale);
  if (trimmed) {
    return recipientDeliverySourceBody(trimmed, locale);
  }
  return copy.sourceFallback;
}

function recipientPrivacyHtmlBlock(
  noticeUrl: string,
  senderDisplayName: string | null | undefined,
  locale: string | null | undefined,
): string {
  const copy = recipientDeliveryPrivacyCopy(locale);
  const whyHtml = copy.whyBody.replace(/\n/g, "<br>");
  const sourceBody = resolveSourceBody(senderDisplayName, locale);
  const sourceHtml = escapeHtml(sourceBody).replace(/\n/g, "<br>");
  return `
  <div style="margin: 24px 0; padding: 16px 18px; background: #faf7f2; border: 1px solid #e8e2d9; border-radius: 8px;">
    <p style="font-size: 13px; font-weight: 600; letter-spacing: 0.06em; margin: 0 0 10px; color: #2a2826;">${copy.whyHeading}</p>
    <p style="font-size: 14px; margin: 0 0 16px; color: #4a4744; line-height: 1.55;">${whyHtml}</p>
    <p style="font-size: 13px; font-weight: 600; letter-spacing: 0.06em; margin: 0 0 8px; color: #2a2826;">${copy.sourceHeading}</p>
    <p style="font-size: 14px; margin: 0 0 12px; color: #4a4744; line-height: 1.55;">${sourceHtml}</p>
    <p style="margin: 0;"><a href="${noticeUrl}" style="color: #78969f; font-size: 14px; text-decoration: underline;">${copy.noticeLink}</a></p>
  </div>`;
}

function recipientPrivacyTextBlock(
  noticeUrl: string,
  senderDisplayName: string | null | undefined,
  locale: string | null | undefined,
): string[] {
  const copy = recipientDeliveryPrivacyCopy(locale);
  return [
    copy.whyHeading,
    "",
    copy.whyBody,
    "",
    copy.sourceHeading,
    resolveSourceBody(senderDisplayName, locale),
    "",
    `${copy.noticeLink} ${noticeUrl}`,
    "",
  ];
}

function scheduledDateLine(
  deliveryDateFormatted: string,
  locale: EmailLocale,
): string {
  if (!deliveryDateFormatted) return "";
  return `${scheduledForLabel(locale)}: ${deliveryDateFormatted}`;
}

function buildDesignedFutureDeliveryHtml(input: FutureDeliveryTemplateInput): string {
  const key = input.letterDesignKey;
  if (!key || !isLetterDesignKey(key)) {
    throw new Error("letter_design_key_invalid");
  }
  const locale = normalizeRecipientDeliveryLocale(input.locale);
  const copy = copyForVariant(input.variant, locale);
  const dateLine = scheduledDateLine(input.deliveryDateFormatted, locale);
  const card = letterDesign.renderPreview({
    design: key,
    dear: "",
    body: input.letterBodyPlaintext,
    dateLine,
    myself: input.variant === "myself",
    senderName: input.senderDisplayName,
    noticeUrl: input.recipientPrivacyNoticeUrl,
    lang: locale,
    // Same envelope lead as subject / legacy HTML (FUTURE_DELIVERY_COPY_*).
    lead: copy.introLead,
  });
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(copy.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#faf7f2;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#faf7f2" style="background-color:#faf7f2;margin:0;padding:0;">
  <tr>
    <td align="center" style="padding:24px 12px;">
      ${card}
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function buildFutureDeliveryHtml(
  input: FutureDeliveryTemplateInput,
): string {
  if (isLetterDesignKey(input.letterDesignKey)) {
    return buildDesignedFutureDeliveryHtml(input);
  }
  const locale = normalizeRecipientDeliveryLocale(input.locale);
  const copy = copyForVariant(input.variant, locale);
  const escaped = input.letterBodyPlaintext
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");

  const privacyBlock =
    input.variant === "other" && input.recipientPrivacyNoticeUrl
      ? recipientPrivacyHtmlBlock(
          input.recipientPrivacyNoticeUrl,
          input.senderDisplayName,
          locale,
        )
      : "";

  return `<!DOCTYPE html>
<html lang="${locale}">
<head><meta charset="utf-8"><title>${copy.subject}</title></head>
<body style="font-family: Georgia, 'Times New Roman', serif; color: #1a1a1a; line-height: 1.6; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p style="margin:0;font-size:12px;letter-spacing:0.12em;text-align:center;color:#666;">THE LETTER VAULT</p>
  <hr style="border:none;border-top:1px solid #ddd;width:48px;margin:10px auto 18px;">
  <p style="margin:0;font-size:16px;text-align:center;">${copy.introLead}</p>
  <p style="margin:10px 0 0;font-size:12px;text-align:center;color:#666;">${scheduledDateLine(input.deliveryDateFormatted, locale)}</p>
  <div style="margin:36px 0 8px;font-size:18px;line-height:1.75;white-space:pre-wrap;">${escaped}</div>
  ${privacyBlock}
  <p style="margin:24px 0 0;font-size:12px;color:#888;text-align:center;">The Letter Vault · Becoming366</p>
</body>
</html>`;
}

export function buildFutureDeliveryText(
  input: FutureDeliveryTemplateInput,
): string {
  const locale = normalizeRecipientDeliveryLocale(input.locale);
  const copy = copyForVariant(input.variant, locale);
  const lines = [
    "THE LETTER VAULT",
    "",
    copy.introLead,
    "",
    scheduledDateLine(input.deliveryDateFormatted, locale),
    "",
    input.letterBodyPlaintext,
    "",
  ];

  if (input.variant === "other" && input.recipientPrivacyNoticeUrl) {
    lines.push(
      "---",
      "",
      ...recipientPrivacyTextBlock(
        input.recipientPrivacyNoticeUrl,
        input.senderDisplayName,
        locale,
      ),
    );
  }

  lines.push("---", "", "The Letter Vault · Becoming366");
  return lines.join("\n");
}
