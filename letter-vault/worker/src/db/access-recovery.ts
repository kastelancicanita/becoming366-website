import { createClient } from "@supabase/supabase-js";
import {
  expiresAtFromNow,
  hashToken,
  isExpired,
} from "../crypto/management-token";
import type { Env } from "../env";
import { getAccessPepper } from "../lib/env-secrets";

export const ACCESS_RECOVERY_TOKEN_TTL_MS = 30 * 60 * 1000;

function client(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function pepper(env: Env): string {
  return getAccessPepper(env);
}

export interface RecoverableEntitlementRow {
  id: string;
  purchaser_email: string;
  status: string;
  letters_allowed: number;
  letters_used: number;
  product_type: string;
  collection_mechanism: string | null;
  display_title: string | null;
  template_config: Record<string, unknown> | null;
  created_at: string;
}

export async function listActiveEntitlementsByPurchaserEmail(
  env: Env,
  purchaserEmail: string,
): Promise<RecoverableEntitlementRow[]> {
  const { data, error } = await client(env)
    .from("letter_vault_entitlements")
    .select(
      "id, purchaser_email, status, letters_allowed, letters_used, product_type, collection_mechanism, display_title, template_config, created_at",
    )
    .eq("purchaser_email", purchaserEmail.trim().toLowerCase())
    .eq("status", "active")
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data as RecoverableEntitlementRow[]) ?? [];
}

export async function invalidateUnusedRecoveryTokensForEntitlement(
  env: Env,
  entitlementId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await client(env)
    .from("letter_vault_access_recovery_tokens")
    .update({ used_at: now })
    .eq("entitlement_id", entitlementId)
    .is("used_at", null);

  if (error) throw new Error(error.message);
}

export async function createAccessRecoveryToken(
  env: Env,
  entitlementId: string,
  rawToken: string,
): Promise<{ id: string; expires_at: string }> {
  const tokenHash = await hashToken(pepper(env), rawToken);
  const expires_at = expiresAtFromNow(ACCESS_RECOVERY_TOKEN_TTL_MS);
  const { data, error } = await client(env)
    .from("letter_vault_access_recovery_tokens")
    .insert({
      entitlement_id: entitlementId,
      token_hash: tokenHash,
      expires_at,
    })
    .select("id, expires_at")
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function validateAccessRecoveryToken(
  env: Env,
  rawToken: string,
): Promise<{ id: string; entitlement_id: string } | null> {
  const tokenHash = await hashToken(pepper(env), rawToken);
  const { data: row, error } = await client(env)
    .from("letter_vault_access_recovery_tokens")
    .select("id, entitlement_id, expires_at, used_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error || !row || row.used_at || isExpired(row.expires_at)) return null;
  return { id: row.id, entitlement_id: row.entitlement_id };
}

export async function fetchRecoverableEntitlementById(
  env: Env,
  entitlementId: string,
): Promise<RecoverableEntitlementRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_entitlements")
    .select(
      "id, purchaser_email, status, letters_allowed, letters_used, product_type, collection_mechanism, display_title, template_config, created_at",
    )
    .eq("id", entitlementId)
    .eq("status", "active")
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as RecoverableEntitlementRow | null) ?? null;
}

export interface AccessCodeResetResult {
  success: boolean;
  entitlement_id: string | null;
  purchaser_email: string | null;
  failure_reason: string | null;
}

export async function resetAccessCodeAtomic(
  env: Env,
  rawToken: string,
  newAccessCodeHash: string,
): Promise<AccessCodeResetResult> {
  const tokenHash = await hashToken(pepper(env), rawToken);
  const { data, error } = await client(env).rpc(
    "letter_vault_reset_access_code_atomic",
    {
      p_token_hash: tokenHash,
      p_new_access_code_hash: newAccessCodeHash,
    },
  );

  if (error) throw new Error(error.message);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return {
      success: false,
      entitlement_id: null,
      purchaser_email: null,
      failure_reason: "invalid_token",
    };
  }

  return {
    success: Boolean(row.success),
    entitlement_id: row.entitlement_id ?? null,
    purchaser_email: row.purchaser_email ?? null,
    failure_reason: row.failure_reason ?? null,
  };
}
