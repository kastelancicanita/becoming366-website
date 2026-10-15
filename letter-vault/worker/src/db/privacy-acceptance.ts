import { createClient } from "@supabase/supabase-js";
import type { Env } from "../env";
import {
  MINOR_GUARDIAN_DECLARATION_VERSION,
  PURCHASER_POLICY_VERSION,
} from "../lib/privacy-policy-constants";

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function hasPurchaserPolicyAcceptance(
  env: Env,
  entitlementId: string,
): Promise<boolean> {
  const { data, error } = await client(env)
    .from("letter_vault_purchaser_policy_acceptances")
    .select("entitlement_id")
    .eq("entitlement_id", entitlementId)
    .maybeSingle();

  if (error) {
    if (error.message.includes("does not exist")) return false;
    throw new Error(error.message);
  }
  return Boolean(data);
}

export async function recordPurchaserPolicyAcceptance(
  env: Env,
  entitlementId: string,
  acceptedAt: string = new Date().toISOString(),
): Promise<void> {
  const { error } = await client(env)
    .from("letter_vault_purchaser_policy_acceptances")
    .upsert(
      {
        entitlement_id: entitlementId,
        policy_version: PURCHASER_POLICY_VERSION,
        accepted_at: acceptedAt,
      },
      { onConflict: "entitlement_id" },
    );

  if (error) throw new Error(error.message);
}

export async function hasMinorGuardianDeclaration(
  env: Env,
  entitlementId: string,
  scopeKey: string,
): Promise<boolean> {
  const key = scopeKey.trim();
  if (!key) return false;

  const { data, error } = await client(env)
    .from("letter_vault_minor_guardian_declarations")
    .select("id")
    .eq("entitlement_id", entitlementId)
    .eq("scope_key", key)
    .maybeSingle();

  if (error) {
    if (
      error.message.includes("does not exist") ||
      error.message.includes("scope_key")
    ) {
      return false;
    }
    throw new Error(error.message);
  }
  return Boolean(data);
}

export async function recordMinorGuardianDeclaration(
  env: Env,
  entitlementId: string,
  scopeKey: string,
  acceptedAt: string = new Date().toISOString(),
): Promise<void> {
  const key = scopeKey.trim();
  if (!key) throw new Error("scope_key_required");

  const row: Record<string, unknown> = {
    entitlement_id: entitlementId,
    scope_key: key,
    declaration_version: MINOR_GUARDIAN_DECLARATION_VERSION,
    accepted_at: acceptedAt,
  };

  const { error } = await client(env)
    .from("letter_vault_minor_guardian_declarations")
    .upsert(row, { onConflict: "entitlement_id,scope_key" });

  if (error) throw new Error(error.message);
}

export async function listMinorGuardianScopesAccepted(
  env: Env,
  entitlementId: string,
): Promise<string[]> {
  const { data, error } = await client(env)
    .from("letter_vault_minor_guardian_declarations")
    .select("scope_key")
    .eq("entitlement_id", entitlementId);

  if (error) {
    if (error.message.includes("does not exist")) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map((r) => r.scope_key as string);
}
