import {
  renderBrandedEmail,
  type BrandedEmailContent,
} from "./branded-layout";

const FOOTER = "The Letter Vault · Becoming366";

/**
 * Purchase welcome. Contains the access code, the vault entry URL, and a short
 * instruction. No letter body.
 */
export function buildWelcomeAccessEmail(input: {
  accessCode: string;
  vaultEntryUrl: string;
}): BrandedEmailContent {
  return renderBrandedEmail({
    subject: "Your Letter Vault access",
    title: "Your Letter Vault is ready",
    blocks: [
      {
        text: "Your purchase is confirmed. Enter the Vault with the access code below and the email address this message was sent to.",
      },
      { heading: "Access code", text: input.accessCode },
      {
        heading: "Enter the Vault",
        text: input.vaultEntryUrl,
        href: input.vaultEntryUrl,
      },
      {
        text: "Store this access code somewhere safe. If this message does not arrive, or you lose the code, open the Letter Vault page and request an access reset for this same email. That sends a new code. This order will not issue a second one.",
      },
    ],
    footer: FOOTER,
  });
}
