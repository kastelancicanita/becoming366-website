/**
 * Future delivery email — the ONLY place letter body may appear (in outbound payload).
 * Never persist plaintext from this template.
 */

import type { FutureDeliveryEnvelopeVariant } from "../../lib/future-delivery-envelope";
import { FUTURE_DELIVERY_COPY } from "../../lib/future-delivery-envelope";
import {
  RECIPIENT_DELIVERY_PRIVACY_BODY,
  RECIPIENT_DELIVERY_PRIVACY_HEADING,
  RECIPIENT_DELIVERY_SOURCE_BODY,
  RECIPIENT_DELIVERY_SOURCE_HEADING,
  RECIPIENT_PRIVACY_NOTICE_LINK_LABEL,
} from "../../lib/privacy-policy-constants";
import { recipientDeliverySourceBody } from "../../lib/sender-display-name";

export interface FutureDeliveryTemplateInput {
  letterBodyPlaintext: string;
  deliveryDateFormatted: string;
  variant: FutureDeliveryEnvelopeVariant;
  /** Required for non-myself delivery — Article 14 recipient privacy layer. */
  recipientPrivacyNoticeUrl?: string | null;
  /** Authoritative sender-selected display name for non-myself delivery. */
  senderDisplayName?: string | null;
}

function copyForVariant(variant: FutureDeliveryEnvelopeVariant) {
  return FUTURE_DELIVERY_COPY[variant];
}

export function buildFutureDeliverySubject(
  variant: FutureDeliveryEnvelopeVariant,
): string {
  return copyForVariant(variant).subject;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveSourceBody(senderDisplayName: string | null | undefined): string {
  const trimmed = senderDisplayName?.trim();
  if (trimmed) {
    return recipientDeliverySourceBody(trimmed);
  }
  return RECIPIENT_DELIVERY_SOURCE_BODY;
}

function recipientPrivacyHtmlBlock(
  noticeUrl: string,
  senderDisplayName: string | null | undefined,
): string {
  const whyHtml = RECIPIENT_DELIVERY_PRIVACY_BODY.replace(/\n/g, "<br>");
  const sourceBody = resolveSourceBody(senderDisplayName);
  const sourceHtml = escapeHtml(sourceBody).replace(/\n/g, "<br>");
  return `
  <div style="margin: 24px 0; padding: 16px 18px; background: #faf7f2; border: 1px solid #e8e2d9; border-radius: 8px;">
    <p style="font-size: 13px; font-weight: 600; letter-spacing: 0.06em; margin: 0 0 10px; color: #2a2826;">${RECIPIENT_DELIVERY_PRIVACY_HEADING}</p>
    <p style="font-size: 14px; margin: 0 0 16px; color: #4a4744; line-height: 1.55;">${whyHtml}</p>
    <p style="font-size: 13px; font-weight: 600; letter-spacing: 0.06em; margin: 0 0 8px; color: #2a2826;">${RECIPIENT_DELIVERY_SOURCE_HEADING}</p>
    <p style="font-size: 14px; margin: 0 0 12px; color: #4a4744; line-height: 1.55;">${sourceHtml}</p>
    <p style="margin: 0;"><a href="${noticeUrl}" style="color: #78969f; font-size: 14px; text-decoration: underline;">${RECIPIENT_PRIVACY_NOTICE_LINK_LABEL}</a></p>
  </div>`;
}

function recipientPrivacyTextBlock(
  noticeUrl: string,
  senderDisplayName: string | null | undefined,
): string[] {
  return [
    RECIPIENT_DELIVERY_PRIVACY_HEADING,
    "",
    RECIPIENT_DELIVERY_PRIVACY_BODY,
    "",
    RECIPIENT_DELIVERY_SOURCE_HEADING,
    resolveSourceBody(senderDisplayName),
    "",
    `${RECIPIENT_PRIVACY_NOTICE_LINK_LABEL} ${noticeUrl}`,
    "",
  ];
}

export function buildFutureDeliveryHtml(
  input: FutureDeliveryTemplateInput,
): string {
  const copy = copyForVariant(input.variant);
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
        )
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${copy.subject}</title></head>
<body style="font-family: Georgia, 'Times New Roman', serif; color: #1a1a1a; line-height: 1.6; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p style="font-size: 18px;">${copy.introLead}</p>
  <p>${copy.introBody}</p>
  <p style="font-size: 14px; color: #666;">Scheduled for: ${input.deliveryDateFormatted}</p>
  ${privacyBlock}
  <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
  <div style="font-size: 16px; white-space: pre-wrap;">${escaped}</div>
  <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body>
</html>`;
}

export function buildFutureDeliveryText(
  input: FutureDeliveryTemplateInput,
): string {
  const copy = copyForVariant(input.variant);
  const lines = [
    copy.introLead,
    "",
    copy.introBody,
    "",
    `Scheduled for: ${input.deliveryDateFormatted}`,
    "",
  ];

  if (input.variant === "other" && input.recipientPrivacyNoticeUrl) {
    lines.push(
      ...recipientPrivacyTextBlock(
        input.recipientPrivacyNoticeUrl,
        input.senderDisplayName,
      ),
    );
    lines.push("---", "");
  }

  lines.push(input.letterBodyPlaintext, "", "---", "", "The Letter Vault · Becoming366");
  return lines.join("\n");
}
