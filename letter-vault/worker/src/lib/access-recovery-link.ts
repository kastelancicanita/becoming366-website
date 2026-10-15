import type { Env } from "../env";

/** Recovery links open the UI; activation happens via POST (avoids email prefetch consuming tokens). */
export function buildRecoveryUiActivateUrl(env: Env, rawToken: string): string {
  const uiBase =
    env.LETTER_VAULT_UI_BASE_URL?.replace(/\/$/, "") ??
    "https://becoming366-website.pages.dev";
  const url = new URL(`${uiBase}/letter-vault/index.html`);
  url.searchParams.set("recovery_token", rawToken);
  return url.toString();
}

export function vaultEntryUrl(env: Env): string {
  const uiBase =
    env.LETTER_VAULT_UI_BASE_URL?.replace(/\/$/, "") ??
    "https://becoming366-website.pages.dev";
  return `${uiBase}/letter-vault/index.html`;
}
