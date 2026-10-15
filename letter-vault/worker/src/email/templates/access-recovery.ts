import type { SafeEntitlementSummary } from "../../lib/access-recovery-labels";

export function buildAccessRecoveryRequestSubject(): string {
  return "Reset your Letter Vault access";
}

function recoveryLinkBlock(label: string, url: string): string {
  return `<p><strong>${label}</strong><br><a href="${url}">Reset access for this purchase</a></p>`;
}

function recoveryLinkText(label: string, url: string): string {
  return `${label}\n${url}`;
}

export function buildAccessRecoveryRequestHtml(input: {
  recoveryLinks: Array<{ summary: SafeEntitlementSummary; url: string }>;
}): string {
  const intro =
    input.recoveryLinks.length === 1
      ? "<p>You requested to reset your Letter Vault access code.</p>"
      : "<p>You requested to reset your Letter Vault access code. You have more than one Letter Vault purchase on this email — choose the one you want to reset:</p>";

  const linksHtml = input.recoveryLinks
    .map(({ summary, url }) => {
      const label = `${summary.display_title} · Purchased ${summary.purchase_month_year} · ${summary.progress_label}`;
      return recoveryLinkBlock(label, url);
    })
    .join("\n  ");

  return `<!DOCTYPE html>
<html lang="en"><body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  ${intro}
  <p>Each link expires in 30 minutes and works once.</p>
  ${linksHtml}
  <p style="font-size: 14px; color: #666;">If you did not request this, ignore this email. Your current access code will keep working.</p>
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body></html>`;
}

export function buildAccessRecoveryRequestText(input: {
  recoveryLinks: Array<{ summary: SafeEntitlementSummary; url: string }>;
}): string {
  const intro =
    input.recoveryLinks.length === 1
      ? "You requested to reset your Letter Vault access code."
      : "You requested to reset your Letter Vault access code. You have more than one Letter Vault purchase on this email — choose the one you want to reset:";

  const linkLines = input.recoveryLinks.flatMap(({ summary, url }) => {
    const label = `${summary.display_title} · Purchased ${summary.purchase_month_year} · ${summary.progress_label}`;
    return ["", recoveryLinkText(label, url)];
  });

  return [
    intro,
    "",
    "Each link expires in 30 minutes and works once.",
    ...linkLines,
    "",
    "If you did not request this, ignore this email. Your current access code will keep working.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}

export function buildAccessRecoveryResetSuccessSubject(): string {
  return "Your Letter Vault access code has been reset";
}

export function buildAccessRecoveryResetSuccessHtml(input: {
  accessCode: string;
  vaultEntryUrl: string;
  productLabel: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en"><body style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  <p>Your Letter Vault access code has been reset for <strong>${input.productLabel}</strong>.</p>
  <p><strong>Your new access code:</strong><br><code style="font-size: 16px;">${input.accessCode}</code></p>
  <p><a href="${input.vaultEntryUrl}">Enter the Vault</a></p>
  <p>Store this access code somewhere safe. You will need it with the same purchase email to open your Vault again.</p>
  <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
  <p style="font-size: 14px; color: #444;"><strong>Security notice:</strong> Your Letter Vault access was reset. If you didn&rsquo;t request this, contact us immediately at <a href="mailto:hello@becoming366.com">hello@becoming366.com</a>.</p>
  <p style="font-size: 12px; color: #888;">The Letter Vault · Becoming366</p>
</body></html>`;
}

export function buildAccessRecoveryResetSuccessText(input: {
  accessCode: string;
  vaultEntryUrl: string;
  productLabel: string;
}): string {
  return [
    `Your Letter Vault access code has been reset for ${input.productLabel}.`,
    "",
    `Your new access code: ${input.accessCode}`,
    "",
    `Enter the Vault: ${input.vaultEntryUrl}`,
    "",
    "Store this access code somewhere safe. You will need it with the same purchase email to open your Vault again.",
    "",
    "Security notice: Your Letter Vault access was reset. If you didn't request this, contact us immediately at hello@becoming366.com.",
    "",
    "The Letter Vault · Becoming366",
  ].join("\n");
}
