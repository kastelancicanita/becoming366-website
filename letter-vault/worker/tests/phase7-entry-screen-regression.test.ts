import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(process.cwd(), "..");

function readVaultFile(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

/**
 * Locked Vault entry tagline + Screen 1 — approved QA 2026-09-10.
 * Global rule: tagline font/style must not change between flows.
 * Deploy must fail if these regress.
 */
describe("Global tagline — locked Great Vibes + gold everywhere", () => {
  const vaultCss = readVaultFile("css/vault.css");
  const indexHtml = readVaultFile("app/index.html");

  it("tagline appears only via vault-tagline class in customer HTML", () => {
    expect(indexHtml).toContain('class="vault-tagline"');
    expect(indexHtml).toContain("Write today. Deliver someday.");
    expect(indexHtml.match(/Write today\. Deliver someday\./g)?.length).toBe(2);
  });

  it("tagline styling is global and locked in vault.css", () => {
    expect(vaultCss).toContain('--font-script: "Great Vibes", cursive');
    const taglineBlock = vaultCss.match(/\.vault-tagline\s*\{[^}]+\}/)?.[0] ?? "";
    expect(taglineBlock).toContain("font-family: var(--font-script)");
    expect(taglineBlock).toContain("color: var(--gold)");
    expect(taglineBlock).not.toContain("#8f7044");
  });
});

describe("Screen 1 entry — locked approved styling and copy", () => {
  const vaultCss = readVaultFile("css/vault.css");
  const indexHtml = readVaultFile("app/index.html");

  it("loads self-contained Great Vibes for preview deploy", () => {
    expect(vaultCss).toContain('@import url("vault-fonts.css")');
    const vaultFonts = readVaultFile("css/vault-fonts.css");
    expect(vaultFonts).toContain("font-family: 'Great Vibes'");
    expect(vaultFonts).toContain("../fonts/RWmMoKWR9v4ksMfaWd_JN9XFiaQ.woff2");
  });

  it("entry copy and CTAs match approved Screen 1", () => {
    expect(indexHtml).toContain("MANAGE A SEALED LETTER →");
    expect(indexHtml).toContain("NEED HELP? CONTACT US →");
    expect(indexHtml).toContain("Your access code was included with your purchase.");
    expect(indexHtml).toContain("Forgot your access code?");
    expect(indexHtml).not.toContain("vault-entry-manage-note");
    expect(indexHtml).not.toContain("Continuing a letter collection?");
    expect(indexHtml).not.toContain("Manage a sealed letter's delivery email");
  });

  it("preview deploy has cache and redirect guards", () => {
    const headers = readVaultFile("_headers");
    const redirects = readVaultFile("_redirects");
    expect(headers).toContain("must-revalidate");
    expect(redirects).toContain("/letter-vault/");
  });
});
