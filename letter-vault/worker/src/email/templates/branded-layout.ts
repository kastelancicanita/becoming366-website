/**
 * Thin shared shell for Letter Vault customer email.
 * Title, body blocks, and footer stay stable so the visual design can change later
 * without rewriting each template. Letter plaintext does not belong in this shell.
 */

export interface BrandedEmailBlock {
  heading?: string;
  text: string;
  href?: string;
}

export interface BrandedEmailContent {
  subject: string;
  text: string;
  html: string;
}

function escHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderBlockHtml(block: BrandedEmailBlock): string {
  const heading = block.heading
    ? `<h2 style="margin:20px 0 8px;font-size:14px;font-weight:normal;letter-spacing:0.04em;text-transform:uppercase;">${escHtml(block.heading)}</h2>`
    : "";
  const body = block.href
    ? `<p style="margin:0 0 12px;"><a href="${escHtml(block.href)}">${escHtml(block.text)}</a></p>`
    : `<p style="margin:0 0 12px;white-space:pre-wrap;">${escHtml(block.text)}</p>`;
  return `${heading}${body}`;
}

export function renderBrandedEmail(input: {
  subject: string;
  title: string;
  blocks: BrandedEmailBlock[];
  footer: string;
}): BrandedEmailContent {
  const text = [
    input.title,
    "",
    ...input.blocks.flatMap((block) => {
      const lines = block.heading ? [block.heading, block.text] : [block.text];
      return [...lines, ""];
    }),
    "—",
    input.footer,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en"><body style="font-family:Georgia,serif;color:#2a2826;max-width:560px;margin:0 auto;padding:24px;">
<p style="margin:0 0 8px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;">The Letter Vault</p>
<h1 style="margin:0 0 16px;font-size:22px;font-weight:normal;">${escHtml(input.title)}</h1>
${input.blocks.map(renderBlockHtml).join("\n")}
<hr style="border:none;border-top:1px solid #ddd;margin:24px 0;">
<p style="margin:0;font-size:12px;color:#888;">${escHtml(input.footer)}</p>
</body></html>`;

  return { subject: input.subject, text, html };
}
