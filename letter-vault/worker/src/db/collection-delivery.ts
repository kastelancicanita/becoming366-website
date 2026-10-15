import { createClient } from "@supabase/supabase-js";
import {
  DELIVERY_EMAIL_VERIFY_TTL_MS,
  expiresAtFromNow,
  hashToken,
  isExpired,
  maskEmail,
} from "../crypto/management-token";
import type { Env } from "../env";
import { getAccessPepper } from "../lib/env-secrets";
import { COLLECTION_EMAIL_PROPAGATE_STATUSES } from "../lib/predefined-collection";
import { auditDeliveryEmail } from "./management";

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

export interface CollectionDeliveryRow {
  id: string;
  entitlement_id: string;
  collection_mechanism: string;
  shared_recipient_context: Record<string, unknown> | null;
  delivery_email: string | null;
  delivery_email_mode: string | null;
  delivery_email_verified_at: string | null;
  surprise_declaration_accepted_at: string | null;
}

export async function updateCollectionSharedRecipient(
  env: Env,
  collectionId: string,
  sharedRecipient: Record<string, unknown>,
): Promise<void> {
  const now = new Date().toISOString();
  const { error: collErr } = await client(env)
    .from("letter_vault_collections")
    .update({
      shared_recipient_context: sharedRecipient,
      updated_at: now,
    })
    .eq("id", collectionId);

  if (collErr) throw new Error(collErr.message);

  const { error: slotErr } = await client(env)
    .from("letter_vault_letter_slots")
    .update({
      recipient_context: sharedRecipient,
      updated_at: now,
    })
    .eq("collection_id", collectionId)
    .eq("slot_status", "UNWRITTEN");

  if (slotErr) throw new Error(slotErr.message);
}

export async function propagateCollectionDeliveryToUndeliveredLetters(
  env: Env,
  collectionId: string,
  entitlementId: string,
  email: string,
  mode: "surprise" | "verified",
  verifiedAt: string | null,
): Promise<number> {
  const { data: slots, error: slotErr } = await client(env)
    .from("letter_vault_letter_slots")
    .select("letter_id")
    .eq("collection_id", collectionId)
    .eq("slot_status", "SEALED")
    .not("letter_id", "is", null);

  if (slotErr) throw new Error(slotErr.message);

  const letterIds = (slots ?? [])
    .map((s) => s.letter_id as string)
    .filter(Boolean);

  if (letterIds.length === 0) return 0;

  const now = new Date().toISOString();
  const { data, error } = await client(env)
    .from("letter_vault_letters")
    .update({
      recipient_email: email,
      delivery_email_mode: mode,
      delivery_email_verified_at: verifiedAt,
      updated_at: now,
      status: "SEALED",
    })
    .in("id", letterIds)
    .in("status", [...COLLECTION_EMAIL_PROPAGATE_STATUSES])
    .select("id");

  if (error) throw new Error(error.message);

  for (const row of data ?? []) {
    await auditDeliveryEmail(
      env,
      row.id as string,
      "collection_delivery_email_propagated",
      email,
    );
  }

  return (data ?? []).length;
}

export async function updateCollectionDeliveryEmail(
  env: Env,
  collectionId: string,
  email: string,
  mode: "surprise" | "verified",
  verifiedAt: string | null,
  surpriseDeclarationAcceptedAt: string | null,
): Promise<CollectionDeliveryRow> {
  const now = new Date().toISOString();
  const { data, error } = await client(env)
    .from("letter_vault_collections")
    .update({
      delivery_email: email,
      delivery_email_mode: mode,
      delivery_email_verified_at: verifiedAt,
      surprise_declaration_accepted_at: surpriseDeclarationAcceptedAt,
      updated_at: now,
    })
    .eq("id", collectionId)
    .select(
      "id, entitlement_id, collection_mechanism, shared_recipient_context, delivery_email, delivery_email_mode, delivery_email_verified_at, surprise_declaration_accepted_at",
    )
    .single();

  if (error || !data) throw new Error(error?.message ?? "collection_update_failed");
  return data as CollectionDeliveryRow;
}

export async function createCollectionDeliveryEmailChange(
  env: Env,
  collectionId: string,
  newEmail: string,
  rawToken: string,
  previousActiveEmail: string | null,
): Promise<{ id: string; expires_at: string }> {
  const tokenHash = await hashToken(pepper(env), rawToken);
  const expires_at = expiresAtFromNow(DELIVERY_EMAIL_VERIFY_TTL_MS);

  await client(env)
    .from("letter_vault_collection_delivery_email_changes")
    .update({ status: "cancelled" })
    .eq("collection_id", collectionId)
    .eq("status", "pending");

  const { data, error } = await client(env)
    .from("letter_vault_collection_delivery_email_changes")
    .insert({
      collection_id: collectionId,
      new_email: newEmail,
      token_hash: tokenHash,
      status: "pending",
      expires_at,
      previous_active_email: previousActiveEmail,
    })
    .select("id, expires_at")
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function verifyCollectionDeliveryEmailChange(
  env: Env,
  rawToken: string,
): Promise<{ collection_id: string; new_email: string; entitlement_id: string } | null> {
  const tokenHash = await hashToken(pepper(env), rawToken);
  const { data: change, error } = await client(env)
    .from("letter_vault_collection_delivery_email_changes")
    .select("id, collection_id, new_email, status, expires_at")
    .eq("token_hash", tokenHash)
    .eq("status", "pending")
    .maybeSingle();

  if (error || !change || isExpired(change.expires_at)) {
    if (change?.id) {
      await client(env)
        .from("letter_vault_collection_delivery_email_changes")
        .update({ status: "expired" })
        .eq("id", change.id);
    }
    return null;
  }

  const { data: activated, error: actErr } = await client(env)
    .from("letter_vault_collection_delivery_email_changes")
    .update({
      status: "verified",
      verified_at: new Date().toISOString(),
    })
    .eq("id", change.id)
    .eq("status", "pending")
    .select("collection_id, new_email")
    .maybeSingle();

  if (actErr || !activated) return null;

  const collection = await client(env)
    .from("letter_vault_collections")
    .select("id, entitlement_id")
    .eq("id", activated.collection_id)
    .maybeSingle();

  if (!collection.data) return null;

  const now = new Date().toISOString();
  await updateCollectionDeliveryEmail(
    env,
    activated.collection_id,
    activated.new_email,
    "verified",
    now,
    null,
  );

  await propagateCollectionDeliveryToUndeliveredLetters(
    env,
    activated.collection_id,
    collection.data.entitlement_id as string,
    activated.new_email,
    "verified",
    now,
  );

  return {
    collection_id: activated.collection_id,
    new_email: activated.new_email,
    entitlement_id: collection.data.entitlement_id as string,
  };
}

export function publicCollectionDeliveryFields(collection: CollectionDeliveryRow | null) {
  if (!collection) {
    return {
      delivery_email_masked: null,
      has_delivery_email: false,
      delivery_email_mode: null,
      delivery_email_pending_verification: false,
    };
  }
  const pending =
    Boolean(collection.delivery_email) &&
    collection.delivery_email_mode === "verified" &&
    !collection.delivery_email_verified_at;
  return {
    delivery_email_masked: collection.delivery_email
      ? maskEmail(collection.delivery_email)
      : null,
    has_delivery_email: Boolean(collection.delivery_email),
    delivery_email_mode: collection.delivery_email_mode,
    delivery_email_pending_verification: pending,
  };
}

export async function fetchPendingCollectionDeliveryChange(
  env: Env,
  collectionId: string,
): Promise<{ new_email: string } | null> {
  const { data, error } = await client(env)
    .from("letter_vault_collection_delivery_email_changes")
    .select("new_email, expires_at")
    .eq("collection_id", collectionId)
    .eq("status", "pending")
    .maybeSingle();

  if (error || !data || isExpired(data.expires_at)) return null;
  return { new_email: data.new_email as string };
}

export async function fetchCollectionForEntitlement(
  env: Env,
  entitlementId: string,
): Promise<CollectionDeliveryRow | null> {
  const { data, error } = await client(env)
    .from("letter_vault_collections")
    .select(
      "id, entitlement_id, collection_mechanism, shared_recipient_context, delivery_email, delivery_email_mode, delivery_email_verified_at, surprise_declaration_accepted_at",
    )
    .eq("entitlement_id", entitlementId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as CollectionDeliveryRow) ?? null;
}

export async function resolveLetterDeliveryFromCollection(
  env: Env,
  letter: {
    id: string;
    entitlement_ref: string | null;
    recipient_email: string | null;
    delivery_email_verified_at: string | null;
    delivery_email_mode?: string | null;
  },
  collectionMechanism: string | null | undefined,
): Promise<{
  recipient_email: string | null;
  delivery_email_verified_at: string | null;
  delivery_email_mode: string | null;
}> {
  if (!letter.entitlement_ref || !isPredefinedMechanism(collectionMechanism)) {
    return {
      recipient_email: letter.recipient_email,
      delivery_email_verified_at: letter.delivery_email_verified_at,
      delivery_email_mode: letter.delivery_email_mode ?? null,
    };
  }

  const collection = await fetchCollectionForEntitlement(env, letter.entitlement_ref);
  if (!collection?.delivery_email) {
    return {
      recipient_email: null,
      delivery_email_verified_at: null,
      delivery_email_mode: null,
    };
  }

  return {
    recipient_email: collection.delivery_email,
    delivery_email_verified_at: collection.delivery_email_verified_at,
    delivery_email_mode: collection.delivery_email_mode,
  };
}

function isPredefinedMechanism(mechanism: string | null | undefined): boolean {
  return mechanism === "FIXED_MILESTONES" || mechanism === "RECURRING";
}

/** Resolve effective delivery destination at send time (collection overrides for predefined). */
export async function resolveScheduledDeliveryRecipient(
  env: Env,
  letter: {
    id: string;
    entitlement_ref: string | null;
    recipient_email: string | null;
    delivery_email_verified_at: string | null;
    delivery_email_mode?: string | null;
  },
): Promise<{
  recipient_email: string | null;
  delivery_email_verified_at: string | null;
  delivery_email_mode: string | null;
}> {
  if (!letter.entitlement_ref) {
    return {
      recipient_email: letter.recipient_email,
      delivery_email_verified_at: letter.delivery_email_verified_at,
      delivery_email_mode: letter.delivery_email_mode ?? null,
    };
  }

  const { fetchEntitlementProduct } = await import("./vault");
  const entitlement = await fetchEntitlementProduct(env, letter.entitlement_ref);
  return resolveLetterDeliveryFromCollection(
    env,
    letter,
    entitlement?.collection_mechanism ?? null,
  );
}
