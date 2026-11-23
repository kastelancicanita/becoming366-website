/**
 * Seal confirmation email — operational content only.
 * NEVER include letter body, preview, excerpt, subject, or private content.
 */

export interface SealConfirmationTemplateInput {
  deliveryDateIso: string;
  publicLetterId?: string;
  collectionSlotIndex?: number;
  collectionSlotTotal?: number;
  recipientLabel?: string;
  /** UI language from purchase/session; defaults to English for backward compatibility. */
  locale?: "en" | "hr";
}

function isHr(input: { locale?: "en" | "hr" }): boolean {
  return input.locale === "hr";
}

export function formatDeliveryDate(
  isoDate: string,
  locale: "en" | "hr" = "en",
): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  return date.toLocaleDateString(locale === "hr" ? "hr-HR" : "en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function buildCollectionHeadline(input: SealConfirmationTemplateInput): string {
  const hr = isHr(input);
  if (
    input.collectionSlotIndex != null &&
    input.collectionSlotTotal != null &&
    input.collectionSlotTotal > 1
  ) {
    return hr
      ? `Pismo ${input.collectionSlotIndex} od ${input.collectionSlotTotal} u tvojoj kolekciji zapečaćeno je.`
      : `Letter ${input.collectionSlotIndex} of ${input.collectionSlotTotal} in your collection has been sealed.`;
  }
  return hr ? "Tvoje pismo je zapečaćeno." : "Your letter is sealed.";
}

function buildContextHtml(input: SealConfirmationTemplateInput): string {
  const hr = isHr(input);
  const parts: string[] = [];
  if (input.recipientLabel?.trim()) {
    parts.push(
      `<p><strong>${hr ? "Za" : "For"}:</strong> ${input.recipientLabel.trim()}</p>`,
    );
  }
  parts.push(
    `<p><strong>${hr ? "Zakazana dostava" : "Scheduled delivery"}:</strong> ${formatDeliveryDate(input.deliveryDateIso, hr ? "hr" : "en")}</p>`,
  );
  if (input.publicLetterId?.trim()) {
    parts.push(
      `<p><strong>${hr ? "Tvoj ID pisma" : "Your Letter ID"}:</strong> ${input.publicLetterId.trim()}</p>`,
    );
  }
  return parts.join("\n  ");
}

function buildContextTextLines(input: SealConfirmationTemplateInput): string[] {
  const hr = isHr(input);
  const lines: string[] = [];
  if (input.recipientLabel?.trim()) {
    lines.push(`${hr ? "Za" : "For"}: ${input.recipientLabel.trim()}`);
  }
  lines.push(
    `${hr ? "Zakazana dostava" : "Scheduled delivery"}: ${formatDeliveryDate(input.deliveryDateIso, hr ? "hr" : "en")}`,
  );
  if (input.publicLetterId?.trim()) {
    lines.push(
      `${hr ? "Tvoj ID pisma" : "Your Letter ID"}: ${input.publicLetterId.trim()}`,
    );
  }
  return lines;
}

export function buildSealConfirmationSubject(
  locale: "en" | "hr" = "en",
): string {
  return locale === "hr" ? "Tvoje pismo je zapečaćeno" : "Your letter is sealed";
}

export function buildSealConfirmationHtml(
  input: SealConfirmationTemplateInput,
): string {
  const hr = isHr(input);
  const headline = buildCollectionHeadline(input);
  const contextHtml = buildContextHtml(input);
  const subject = buildSealConfirmationSubject(hr ? "hr" : "en");

  return `<!DOCTYPE html>
<html lang="${hr ? "hr" : "en"}">
<head><meta charset="utf-8"><title>${subject}</title></head>
<body style="font-family: Georgia, 'Times New Roman', serif; color: #1a1a1a; line-height: 1.6; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p style="font-size: 18px;">${headline}</p>
  <p>${hr ? "Čuvat ćemo ga do pravog trenutka." : "We'll keep it safe until its moment arrives."}</p>
  ${contextHtml}
  <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
  <p style="font-size: 14px; color: #444;">
    <strong>${hr ? "Dodaj" : "Please add"}</strong> <a href="mailto:letters@vault.becoming366.com">letters@vault.becoming366.com</a>
    ${hr ? "u kontakte kako bi buduće poruke Vaulta stigle u sandučić." : "to your contacts so future Vault messages reach your inbox."}
  </p>
  <p style="font-size: 14px; color: #444;">
    ${hr ? "Ako je ova poruka završila u Spam ili Junk mapi, označi je kao <strong>Nije spam</strong>." : "If this message landed in Spam or Junk, mark it as <strong>Not Spam</strong>."}
  </p>
  <p style="font-size: 14px; color: #444;">
    ${hr ? "Pristupne podatke Vaulta čuvaj na sigurnom. E-mail primatelja možeš kasnije ažurirati." : "Keep your Vault access information safe. You can update your delivery email later."}
  </p>
  <p style="font-size: 12px; color: #888; margin-top: 32px;">
    The Letter Vault · Becoming366
  </p>
</body>
</html>`;
}

export function buildSealConfirmationText(
  input: SealConfirmationTemplateInput,
): string {
  const hr = isHr(input);
  const headline = buildCollectionHeadline(input);
  const contextLines = buildContextTextLines(input);

  return [
    headline,
    "",
    hr
      ? "Čuvat ćemo ga do pravog trenutka."
      : "We'll keep it safe until its moment arrives.",
    "",
    ...contextLines,
    "",
    hr
      ? "Dodaj letters@vault.becoming366.com u kontakte."
      : "Please add letters@vault.becoming366.com to your contacts.",
    hr
      ? "Ako je poruka u Spam/Junk mapi, označi je kao Nije spam."
      : "If this message is in Spam/Junk, mark it as Not Spam.",
    hr
      ? "Pristupne podatke Vaulta čuvaj na sigurnom. E-mail primatelja možeš kasnije ažurirati."
      : "Keep your Vault access information safe. You can update your delivery email later.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}

/** Guard: template must never contain letter-content placeholders. */
export function templateContainsPrivateLetterContent(html: string): boolean {
  const forbidden = [
    "{{letter_body",
    "{{letter_subject",
    "{{letter_preview",
    "{{excerpt",
    "PRIVATE LETTER",
  ];
  const lower = html.toLowerCase();
  return forbidden.some((f) => lower.includes(f.toLowerCase()));
}
