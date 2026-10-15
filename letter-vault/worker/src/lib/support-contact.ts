/** Fixed support inbox — never accept destination from client. */
export const SUPPORT_DESTINATION_EMAIL = "hello@becoming366.com";

export const SUPPORT_MESSAGE_MIN = 10;
export const SUPPORT_MESSAGE_MAX = 2000;
export const SUPPORT_RATE_LIMIT_MAX = 5;
export const SUPPORT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeSupportEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateSupportContactInput(
  customerEmail: string,
  message: string,
): string | null {
  const email = normalizeSupportEmail(customerEmail);
  if (!email || !EMAIL_RE.test(email)) {
    return "Please enter a valid email address.";
  }
  const trimmed = message.trim();
  if (trimmed.length < SUPPORT_MESSAGE_MIN) {
    return "Please tell us a little more so we can help.";
  }
  if (trimmed.length > SUPPORT_MESSAGE_MAX) {
    return "Your message is too long. Please shorten it and try again.";
  }
  return null;
}

export interface SupportEmailMetadata {
  timestamp: string;
  vault_screen: string | null;
  public_letter_id: string | null;
  entitlement_id: string | null;
  collection_id: string | null;
  product_mechanism: string | null;
  product_type: string | null;
  purchaser_email: string | null;
  session_type: "vault" | "management" | "none";
}

export function buildSupportEmailSubject(metadata: SupportEmailMetadata): string {
  const screen = metadata.vault_screen ?? "unknown";
  if (screen === "privacy_request" || screen.startsWith("privacy_")) {
    return "Letter Vault Privacy Request";
  }
  return `Letter Vault Support — ${screen}`;
}

export function buildSupportEmailText(
  customerEmail: string,
  message: string,
  metadata: SupportEmailMetadata,
): string {
  const lines = [
    "Letter Vault customer support request",
    "",
    "From (reply-to): " + customerEmail,
    "",
    "— Customer message —",
    message.trim(),
    "",
    "— Automatic context (no letter content) —",
    "Timestamp (UTC): " + metadata.timestamp,
    "Vault screen: " + (metadata.vault_screen ?? "—"),
    "Session type: " + metadata.session_type,
    "Public Letter ID: " + (metadata.public_letter_id ?? "—"),
    "Entitlement ID: " + (metadata.entitlement_id ?? "—"),
    "Collection ID: " + (metadata.collection_id ?? "—"),
    "Product type: " + (metadata.product_type ?? "—"),
    "Collection mechanism: " + (metadata.product_mechanism ?? "—"),
    "Purchaser email (Vault): " + (metadata.purchaser_email ?? "—"),
  ];
  return lines.join("\n");
}

export function buildSupportEmailHtml(
  customerEmail: string,
  message: string,
  metadata: SupportEmailMetadata,
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const metaRows = [
    ["Timestamp (UTC)", metadata.timestamp],
    ["Vault screen", metadata.vault_screen ?? "—"],
    ["Session type", metadata.session_type],
    ["Public Letter ID", metadata.public_letter_id ?? "—"],
    ["Entitlement ID", metadata.entitlement_id ?? "—"],
    ["Collection ID", metadata.collection_id ?? "—"],
    ["Product type", metadata.product_type ?? "—"],
    ["Collection mechanism", metadata.product_mechanism ?? "—"],
    ["Purchaser email (Vault)", metadata.purchaser_email ?? "—"],
  ]
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#666;">${esc(k)}</td><td>${esc(v)}</td></tr>`,
    )
    .join("");

  return `<!DOCTYPE html><html><body style="font-family:sans-serif;color:#2a2826;">
<p><strong>Letter Vault customer support request</strong></p>
<p>Reply to: ${esc(customerEmail)}</p>
<hr>
<p><strong>Customer message</strong></p>
<p style="white-space:pre-wrap;">${esc(message.trim())}</p>
<hr>
<p><strong>Automatic context</strong> (no letter body or secrets)</p>
<table>${metaRows}</table>
</body></html>`;
}
