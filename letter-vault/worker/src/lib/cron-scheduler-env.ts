import type { Env } from "../env";

/** Staging and production Workers may invoke the delivery scheduler from cron. */
export function isCronSchedulerEnvironment(env: Env): boolean {
  const vaultEnv = env.VAULT_ENV?.toLowerCase();
  return vaultEnv === "staging" || vaultEnv === "production";
}
