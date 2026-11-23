import type { Env } from "../env";
import { letterVaultAppUrl } from "./letter-vault-public-url";

/** Purchaser magic links open the preview UI; activation happens via POST (avoids email prefetch consuming one-time GET tokens). */
export function buildManagementUiActivateUrl(env: Env, rawToken: string): string {
  const url = new URL(letterVaultAppUrl(env.LETTER_VAULT_UI_BASE_URL));
  url.searchParams.set("management_token", rawToken);
  return url.toString();
}
