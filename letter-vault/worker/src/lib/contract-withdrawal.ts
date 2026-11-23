import { SUPPORT_DESTINATION_EMAIL } from "./support-contact";

/** Art. 81.a ZZP — receipt of a unilateral withdrawal notice (durable medium). */
export const CONTRACT_WITHDRAWAL_CONFIRM_LABEL = "Confirm contract withdrawal" as const;

export type ContractWithdrawalInput = {
  full_name: string;
  confirmation_email: string;
  purchase_email: string;
  order_reference: string;
  submitted_at: string;
};

export function normalizeWithdrawalEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function validateContractWithdrawalInput(input: {
  full_name?: string;
  confirmation_email?: string;
  purchase_email?: string;
  order_reference?: string;
}): string | null {
  const name = input.full_name?.trim() ?? "";
  if (name.length < 2 || name.length > 120) {
    return "Please enter your full name.";
  }
  const confirmation = normalizeWithdrawalEmail(input.confirmation_email ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(confirmation)) {
    return "Please enter a valid email address for the confirmation.";
  }
  const purchase = normalizeWithdrawalEmail(input.purchase_email ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchase)) {
    return "Please enter the email address used for the purchase.";
  }
  const orderRef = input.order_reference?.trim() ?? "";
  if (orderRef.length > 200) {
    return "Order reference is too long.";
  }
  return null;
}

function formatSubmittedAt(iso: string): { iso: string; readable: string } {
  const isoTrim = iso.trim();
  try {
    const d = new Date(isoTrim);
    if (Number.isNaN(d.getTime())) {
      return { iso: isoTrim, readable: isoTrim };
    }
    return {
      iso: isoTrim,
      readable: d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC"),
    };
  } catch {
    return { iso: isoTrim, readable: isoTrim };
  }
}

export function buildContractWithdrawalReceipt(input: ContractWithdrawalInput): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = "Confirmation: we received your contract withdrawal notice";
  const when = formatSubmittedAt(input.submitted_at);
  const lines = [
    "We confirm receipt of your notice of withdrawal from a Letter Vault purchase contract.",
    "",
    "This email is a confirmation of receipt on a durable medium. By submitting the online form you gave notice of withdrawal. Your notice does not depend on a later approval by us before it is treated as given.",
    "",
    "What happens next",
    "If your notice was given within 14 days of purchase, we refund 100% of the amount paid, with no deduction for partial use. The refund is processed manually through Stripe (Stripe Dashboard) within the period required by applicable law. There is no automatic refund.",
    "After that 14-day period we do not offer voluntary refunds merely for a change of mind. Other statutory rights remain, including remedies for a defective or non-conforming service.",
    "This confirmation does not by itself wipe letter content, send cancelled letters, revoke Vault access, or complete the Stripe refund. After a valid withdrawal we securely stop access and future deliveries and handle related personal data separately.",
    "",
    "This form is for withdrawing from the purchase contract. It is not the same as cancelling a sealed letter inside the Vault, and it is not the same as reporting that the service is defective or does not conform to the contract (contact hello@becoming366.com for service problems).",
    "",
    "Submitted details",
    `Name: ${input.full_name}`,
    `Confirmation email: ${input.confirmation_email}`,
    `Purchase email: ${input.purchase_email}`,
    `Order / purchase reference: ${input.order_reference || "(not provided)"}`,
    `Date and time of submission: ${when.readable}`,
    `Submitted (ISO-8601 UTC): ${when.iso}`,
    "",
    `If you have questions, contact ${SUPPORT_DESTINATION_EMAIL}.`,
    "",
    "The Letter Vault · Becoming 366",
  ];
  const text = lines.join("\n");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${subject}</title></head><body>
<p>We confirm receipt of your notice of withdrawal from a Letter Vault purchase contract.</p>
<p><strong>This email is a confirmation of receipt on a durable medium.</strong> By submitting the online form you gave notice of withdrawal. Your notice does not depend on a later approval by us before it is treated as given.</p>
<p><strong>What happens next.</strong> If your notice was given within 14 days of purchase, we refund 100% of the amount paid, with no deduction for partial use. The refund is processed manually through Stripe within the period required by applicable law. There is no automatic refund. After that 14-day period we do not offer voluntary refunds merely for a change of mind; other statutory rights (including service problems) remain.</p>
<p>This confirmation does not by itself wipe letter content, send cancelled letters, revoke Vault access, or complete the Stripe refund. After a valid withdrawal we securely stop access and future deliveries and handle related personal data separately.</p>
<p>This form is for withdrawing from the purchase contract. It is not the same as cancelling a sealed letter inside the Vault, and it is not the same as reporting a defective or non-conforming service.</p>
<ul>
<li><strong>Name:</strong> ${escapeHtml(input.full_name)}</li>
<li><strong>Confirmation email:</strong> ${escapeHtml(input.confirmation_email)}</li>
<li><strong>Purchase email:</strong> ${escapeHtml(input.purchase_email)}</li>
<li><strong>Order / purchase reference:</strong> ${escapeHtml(input.order_reference || "(not provided)")}</li>
<li><strong>Date and time of submission:</strong> ${escapeHtml(when.readable)}</li>
<li><strong>Submitted (ISO-8601 UTC):</strong> ${escapeHtml(when.iso)}</li>
</ul>
<p>Questions: <a href="mailto:${SUPPORT_DESTINATION_EMAIL}">${SUPPORT_DESTINATION_EMAIL}</a></p>
<p>The Letter Vault · Becoming 366</p>
</body></html>`;
  return { subject, text, html };
}

export function buildContractWithdrawalOpsNotice(input: ContractWithdrawalInput): {
  subject: string;
  text: string;
  html: string;
} {
  const when = formatSubmittedAt(input.submitted_at);
  const subject = "Letter Vault — contract withdrawal notice received";
  const text = [
    "A consumer submitted a contract withdrawal notice via the Letter Vault web form.",
    "No automatic letter wipe, cancelled-letter send, access revocation, or Stripe refund was performed.",
    "Follow letter-vault/scripts/ops-withdrawal-refund-playbook.md: within 14 days of purchase → manual 100% Stripe refund (no partial-use deduction) in the legal deadline; then securely stop access and future deliveries; do not auto-delete content or send cancelled letters.",
    "",
    `Name: ${input.full_name}`,
    `Confirmation email: ${input.confirmation_email}`,
    `Purchase email: ${input.purchase_email}`,
    `Order reference: ${input.order_reference || "(not provided)"}`,
    `Submitted: ${when.readable} (${when.iso})`,
  ].join("\n");
  const html = `<pre style="font-family:monospace;white-space:pre-wrap;">${escapeHtml(text)}</pre>`;
  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
