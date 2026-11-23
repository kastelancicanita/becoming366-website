import { generateSecureToken, maskEmail } from "../crypto/management-token";
import type { CollectionDeliveryRow } from "../db/collection-delivery";
import {
  createCollectionDeliveryEmailChange,
  propagateCollectionDeliveryToUndeliveredLetters,
  updateCollectionDeliveryEmail,
} from "../db/collection-delivery";
import { auditDeliveryEmail } from "../db/management";
import { recordSurpriseDeclaration } from "../db/surprise-declaration";
import {
  buildDeliveryEmailVerifyHtml,
  buildDeliveryEmailVerifySubject,
  buildDeliveryEmailVerifyText,
} from "../email/templates/management";
import { sendViaResend } from "../email/resend-client";
import type { Env } from "../env";
import { resolveManagementEmailLocale } from "./email-locale";
import {
  evaluateSurpriseSaveSafeguards,
  isSurpriseSaveRateLimited,
  recordSurpriseSaveAttempt,
  surpriseDeclarationAuditMetadata,
  surpriseSaveRateLimitBucket,
} from "./surprise-anti-abuse";
import { SURPRISE_PERSONAL_DECLARATION_TEXT } from "./surprise-declaration";
import {
  isSurpriseDeliveryEmailChoiceAllowed,
  surpriseDeliveryUnavailableMessage,
  surpriseRecipientDeliveryStatus,
} from "./surprise-delivery-policy";
import { collectionDeliveryPendingVerification } from "./predefined-collection";
import { jsonResponse } from "./management-response";
import type { DeliveryEmailRequestMode, DeliveryEmailUpdateOptions } from "./delivery-email-update";

function managementBaseUrl(request: Request): string {
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

async function undeliveredLetterIdsForCollection(
  env: Env,
  collectionId: string,
): Promise<string[]> {
  const { createClient } = await import("@supabase/supabase-js");
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await sb
    .from("letter_vault_letter_slots")
    .select("letter_id")
    .eq("collection_id", collectionId)
    .eq("slot_status", "SEALED")
    .not("letter_id", "is", null);
  return (data ?? []).map((r) => r.letter_id as string).filter(Boolean);
}

export async function applyCollectionDeliveryEmailUpdate(
  env: Env,
  request: Request,
  collection: CollectionDeliveryRow,
  newEmail: string,
  mode: DeliveryEmailRequestMode,
  options: DeliveryEmailUpdateOptions = {},
): Promise<Response> {
  if (
    collection.delivery_email === newEmail &&
    collection.delivery_email_verified_at &&
    collection.delivery_email_mode === "verified"
  ) {
    return jsonResponse({
      status: "ok",
      phase: "phase7",
      message: "This delivery email is already active for your collection.",
      pending_verification: false,
      active_delivery_email_masked: maskEmail(newEmail),
      delivery_email_mode: collection.delivery_email_mode,
      collection_wide: true,
    });
  }

  const resolvedMode = mode === "surprise" ? "surprise" : "verify_now";

  if (resolvedMode === "surprise") {
    if (!isSurpriseDeliveryEmailChoiceAllowed(env)) {
      return jsonResponse(
        {
          status: "error",
          error: "surprise_unavailable",
          message: surpriseDeliveryUnavailableMessage(),
        },
        400,
      );
    }

    const { checkSurpriseDeliverySchema } = await import("./surprise-schema");
    const schema = await checkSurpriseDeliverySchema(env);
    if (!schema.ready) {
      return jsonResponse(
        {
          status: "error",
          error: "surprise_schema_not_ready",
          message: schema.migration_hint ?? "Surprise delivery schema not ready.",
        },
        503,
      );
    }

    const saveSafeguard = evaluateSurpriseSaveSafeguards({
      env,
      email: newEmail,
      declarationAccepted: options.surprisePersonalDeclarationAccepted,
    });
    if (!saveSafeguard.ok) {
      return jsonResponse(
        {
          status: "error",
          error: saveSafeguard.code,
          message:
            saveSafeguard.code === "surprise_declaration_required"
              ? "Please confirm the personal delivery declaration."
              : "Invalid delivery email.",
          surprise_declaration_text: SURPRISE_PERSONAL_DECLARATION_TEXT,
        },
        saveSafeguard.code === "surprise_save_rate_limited" ? 429 : 400,
      );
    }

    const rateBucket = await surpriseSaveRateLimitBucket(
      request,
      `collection-${collection.id}`,
    );
    if (await isSurpriseSaveRateLimited(env, rateBucket)) {
      return jsonResponse(
        {
          status: "error",
          error: "surprise_save_rate_limited",
          message: "Too many attempts. Please wait and try again.",
        },
        429,
      );
    }

    await recordSurpriseSaveAttempt(env, rateBucket);
    const acceptedAt = new Date().toISOString();

    await updateCollectionDeliveryEmail(
      env,
      collection.id,
      saveSafeguard.email,
      "surprise",
      null,
      acceptedAt,
    );

    await propagateCollectionDeliveryToUndeliveredLetters(
      env,
      collection.id,
      collection.entitlement_id,
      saveSafeguard.email,
      "surprise",
      null,
    );

    const letterIds = await undeliveredLetterIdsForCollection(env, collection.id);
    for (const letterId of letterIds) {
      await recordSurpriseDeclaration(env, letterId, acceptedAt);
      await auditDeliveryEmail(
        env,
        letterId,
        "collection_surprise_declaration_propagated",
        saveSafeguard.email,
      );
    }

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      message:
        "Collection delivery email saved. The recipient will not be contacted until each letter's delivery day.",
      pending_verification: false,
      delivery_email_mode: "surprise",
      active_delivery_email_masked: maskEmail(saveSafeguard.email),
      collection_wide: true,
      recipient_delivery_status: surpriseRecipientDeliveryStatus(env, "surprise"),
      surprise_declaration: surpriseDeclarationAuditMetadata(),
    });
  }

  const rawVerifyToken = generateSecureToken();
  const previousActive = collection.delivery_email;

  await createCollectionDeliveryEmailChange(
    env,
    collection.id,
    newEmail,
    rawVerifyToken,
    previousActive,
  );

  const verifyUrl = `${managementBaseUrl(request)}/v1/staging/management/delivery-email/confirm?token=${encodeURIComponent(rawVerifyToken)}`;
  const locale = resolveManagementEmailLocale({
    explicit: options.locale,
    recipientContext: collection.shared_recipient_context,
  });
  await sendViaResend(env, {
    to: newEmail,
    subject: buildDeliveryEmailVerifySubject(locale),
    html: buildDeliveryEmailVerifyHtml(verifyUrl, locale),
    text: buildDeliveryEmailVerifyText(verifyUrl, locale),
  });

  return jsonResponse({
    status: "ok",
    phase: "phase7",
    message:
      "Verification sent to the new address. The current collection delivery email remains active until verification succeeds.",
    pending_verification: true,
    pending_delivery_email_masked: maskEmail(newEmail),
    active_delivery_email_masked: previousActive ? maskEmail(previousActive) : null,
    delivery_email_mode: "verified",
    collection_wide: true,
  });
}

export function publicCollectionDeliveryStatus(collection: CollectionDeliveryRow | null) {
  if (!collection) {
    return {
      shared_recipient_display: null,
      needs_recipient_setup: false,
      ...collectionDeliveryFieldsEmpty(),
    };
  }

  const shared = collection.shared_recipient_context;
  const relationship =
    typeof shared?.relationship === "string" ? shared.relationship.trim() : "";
  const name =
    typeof shared?.recipient_name === "string" ? shared.recipient_name.trim() : "";
  const sharedDisplay =
    relationship && name ? `${name} · ${relationship}` : relationship || null;

  return {
    shared_recipient_display: sharedDisplay,
    shared_recipient_context: shared,
    needs_recipient_setup: !relationship || !name,
    delivery_email_masked: collection.delivery_email
      ? maskEmail(collection.delivery_email)
      : null,
    has_delivery_email: Boolean(collection.delivery_email),
    delivery_email_mode: collection.delivery_email_mode,
    delivery_email_pending_verification:
      collectionDeliveryPendingVerification(collection),
    collection_wide_delivery: true,
  };
}

function collectionDeliveryFieldsEmpty() {
  return {
    delivery_email_masked: null,
    has_delivery_email: false,
    delivery_email_mode: null,
    delivery_email_pending_verification: false,
    collection_wide_delivery: true,
  };
}
