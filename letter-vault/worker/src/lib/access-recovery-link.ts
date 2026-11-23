import type { Env } from "../env";
import { letterVaultAppUrl } from "./letter-vault-public-url";

/** Recovery links open the UI; activation happens via POST (avoids email prefetch consuming tokens). */
export function buildRecoveryUiActivateUrl(env: Env, rawToken: string): string {
  const url = new URL(letterVaultAppUrl(env.LETTER_VAULT_UI_BASE_URL));
  url.searchParams.set("recovery_token", rawToken);
  return url.toString();
}

export function vaultEntryUrl(env: Env): string {
  return letterVaultAppUrl(env.LETTER_VAULT_UI_BASE_URL);
}
