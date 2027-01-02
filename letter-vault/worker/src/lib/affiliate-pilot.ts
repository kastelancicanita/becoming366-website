import type { Env } from "../env";
import { getVaultEnvironment } from "../env";

/** Missing, or any value other than the exact string "true", keeps the pilot off. */
export function affiliatePilotEnabled(env: Env): boolean {
  if (env.AFFILIATE_PILOT_ENABLED !== "true") return false;
  const name = getVaultEnvironment(env);
  return name === "staging" || name === "development" || name === "production";
}
