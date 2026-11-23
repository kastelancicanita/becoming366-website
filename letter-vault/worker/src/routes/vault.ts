import { hashAccessCode, normalizePurchaserEmail } from "../crypto/access-code";
import { encryptPayload } from "../crypto/envelope";
import {
  countSlotsForEntitlement,
  createVaultSession,
  fetchCollectionByEntitlement,
  fetchEntitlementProduct,
  fetchSlotById,
  fetchSlotsForEntitlement,
  findEntitlementByCredentialsExtended,
  initCollectionAtomic,
  insertSlots,
  isPostgresUniqueViolation,
  sealSlotAtomic,
  updateSlotDraftMetadata,
  validateVaultSession,
} from "../db/vault";
import { insertOutboundQueued, markOutboundSendResult, markOutboundSending } from "../db/email-store";
import {
  buildSealConfirmationHtml,
  buildSealConfirmationSubject,
  buildSealConfirmationText,
} from "../email/templates/seal-confirmation";
import { sendViaResend } from "../email/resend-client";
import type { Env } from "../env";
import {
  resolveEmailLocale,
  withEmailLocaleOnRecipientContext,
} from "../lib/email-locale";
import type { LetterStatus } from "../delivery/status";
import {
  formatRecipientDisplayLabel,
  generateCollectionSlots,
  isAnniversaryRecurring,
  previewRecurringSlots,
  validateAnniversarySelection,
  validateLetterLength,
  validateMilestoneSelection,
  type RecipientContext,
  type TemplateConfig,
} from "../lib/collection-slots";
import {
  assertProductionEntitlement,
  customerApiEnvironmentGuard,
  validateCustomerDeliveryEmail,
  validateCustomerPurchaserEmail,
} from "../lib/production-data-guard";
import { getAccessPepper } from "../lib/env-secrets";
import { getVaultEnvironment } from "../env";
import {
  applyDeliveryEmailUpdate,
  customerDeliveryEmailCapabilities,
} from "../lib/delivery-email-update";
import {
  clientIp,
  hashBucketKey,
  isRateLimited,
  recordAuthAttempt,
} from "../lib/rate-limit";
import { stagingOnlyResponse } from "../lib/staging-guard";
import { jsonResponse } from "../lib/management-response";
import {
  fetchLetterByPublicIdForEntitlement,
} from "../db/letters";
import {
  fetchCollectionForEntitlement,
  fetchPendingCollectionDeliveryChange,
  propagateCollectionDeliveryToUndeliveredLetters,
  updateCollectionSharedRecipient,
} from "../db/collection-delivery";
import { recordSurpriseDeclaration } from "../db/surprise-declaration";
import {
  applyCollectionDeliveryEmailUpdate,
  publicCollectionDeliveryStatus,
} from "../lib/collection-delivery-email-update";
import {
  isMyselfRelationship,
  isPredefinedCollectionMechanism,
  recipientContextsMatch,
  resolvePredefinedSealDeliveryAt,
  sharedRecipientComplete,
  validateSharedRecipientForPredefinedCollection,
} from "../lib/predefined-collection";
import {
  normalizeSenderDisplayName,
  resolveSenderDisplayNameAtSeal,
  validateSenderDisplayName,
} from "../lib/sender-display-name";
import { isLetterCancellable } from "../lib/letter-cancellation";
import { parseLetterDesignKey } from "../lib/letter-design-key";
import {
  atomicCancelEligibleLettersForEntitlement,
  atomicCancelLetter,
  fetchEntitlementLetterByPublicId,
} from "../db/letters";
import { maskEmail } from "../crypto/management-token";
import { assertDummyPurchaserEmail } from "../lib/dummy-guard";
import { fetchPrivacyStatusForEntitlement } from "./privacy";
import {
  hasPurchaserPolicyAcceptance,
  listMinorGuardianScopesAccepted,
} from "../db/privacy-acceptance";
import {
  PURCHASER_POLICY_BODY,
  PURCHASER_POLICY_TITLE,
  PURCHASER_POLICY_VERSION,
  PRIVACY_SAFETY_BASE_PATH,
} from "../lib/privacy-policy-constants";
import {
  COLLECTION_INIT_IN_PROGRESS_CODE,
  COLLECTION_INIT_IN_PROGRESS_MESSAGE,
  collectionSlotsAreComplete,
} from "../lib/collection-init";
import {
  requireGuardianForCollectionInit,
  requireGuardianForSlotOperation,
  requirePurchaserPolicyAcceptance,
} from "../lib/privacy-enforcement";

export const VAULT_SESSION_HEADER = "X-Letter-Vault-Session";

const VAULT_DENIED = {
  status: "error",
  message:
    "We couldn't verify those details. Check your access code and purchase email and try again.",
} as const;

const VAULT_SESSION_EXPIRED = {
  status: "error",
  code: "vault_session_expired",
  message: "Your session expired. Enter your access code again to continue.",
} as const;

function pepper(env: Env): string {
  return getAccessPepper(env);
}

async function guardVaultAttempt(
  request: Request,
  env: Env,
  endpoint: string,
): Promise<Response | null> {
  const bucket = await hashBucketKey(`${clientIp(request)}:${endpoint}`);
  if (await isRateLimited(env, bucket)) {
    return jsonResponse({ status: "error", message: "Too many attempts. Try again later." }, 429);
  }
  await recordAuthAttempt(env, bucket);
  return null;
}

function sessionFromRequest(request: Request): string | null {
  return request.headers.get(VAULT_SESSION_HEADER)?.trim() ?? null;
}

export async function requireVaultSession(
  request: Request,
  env: Env,
): Promise<{ entitlement_id: string } | Response> {
  const raw = sessionFromRequest(request);
  if (!raw) return jsonResponse(VAULT_SESSION_EXPIRED, 401);
  const valid = await validateVaultSession(env, raw);
  if (!valid) return jsonResponse(VAULT_SESSION_EXPIRED, 401);
  return valid;
}

function entitlementActive(row: { status: string; letters_used: number; letters_allowed: number }): boolean {
  return row.status === "active" && row.letters_used <= row.letters_allowed;
}

async function buildCollectionPublicPayload(
  env: Env,
  entitlementId: string,
  mechanism: string | null,
) {
  if (!isPredefinedCollectionMechanism(mechanism)) {
    return null;
  }
  const collection = await fetchCollectionForEntitlement(env, entitlementId);
  if (!collection) return null;
  const pending = await fetchPendingCollectionDeliveryChange(env, collection.id);
  const base = publicCollectionDeliveryStatus(collection);
  const { letterDeliveryEmailPublicFields } = await import(
    "../lib/letter-delivery-display"
  );
  const deliveryFields = letterDeliveryEmailPublicFields(
    {
      recipient_email: collection.delivery_email,
      delivery_email_verified_at: collection.delivery_email_verified_at,
      delivery_email_mode: collection.delivery_email_mode,
    },
    pending?.new_email,
  );
  return {
    ...base,
    delivery_email_masked: deliveryFields.delivery_email_masked,
    pending_delivery_email_masked: deliveryFields.pending_delivery_email_masked,
    has_delivery_email: deliveryFields.has_delivery_email,
    delivery_email_pending_verification:
      deliveryFields.delivery_email_pending_verification,
    delivery_email_mode: deliveryFields.delivery_email_mode,
  };
}

function slotsForClientResponse(
  slots: Awaited<ReturnType<typeof fetchSlotsForEntitlement>>,
  mechanism: string | null,
) {
  const predefined = isPredefinedCollectionMechanism(mechanism);
  return slots.map((slot) => {
    const view = publicSlotView(slot);
    if (predefined) {
      return {
        ...view,
        delivery_email_masked: null,
        has_delivery_email: false,
        delivery_email_mode: null,
        delivery_email_pending_verification: false,
        uses_collection_delivery: true,
      };
    }
    return view;
  });
}

function sealDeliveryEmailFromCollection(collection: {
  delivery_email: string | null;
  delivery_email_mode: string | null;
  delivery_email_verified_at: string | null;
} | null): string | null {
  if (!collection?.delivery_email) return null;
  if (collection.delivery_email_mode === "surprise") {
    return collection.delivery_email;
  }
  if (
    collection.delivery_email_mode === "verified" &&
    collection.delivery_email_verified_at
  ) {
    return collection.delivery_email;
  }
  return null;
}

/** POST /v1/vault/enter — verify access code; does NOT consume. */
export async function handleVaultEnter(request: Request, env: Env): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const limited = await guardVaultAttempt(request, env, "vault_enter");
  if (limited) return limited;

  let body: { access_code?: string; purchaser_email?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse(VAULT_DENIED, 401);
  }

  const accessCode = body.access_code?.trim() ?? "";
  const emailRaw = body.purchaser_email?.trim() ?? "";
  if (!accessCode || !emailRaw) return jsonResponse(VAULT_DENIED, 401);

  const emailError = validateCustomerPurchaserEmail(env, emailRaw);
  if (emailError) return jsonResponse(VAULT_DENIED, 401);

  try {
    const hash = await hashAccessCode(pepper(env), accessCode);
    const email = normalizePurchaserEmail(emailRaw);
    const row = await findEntitlementByCredentialsExtended(env, email, hash);

    if (!row || !entitlementActive(row)) {
      return jsonResponse(VAULT_DENIED, 401);
    }

    const testEntitlementError =
      getVaultEnvironment(env) === "production"
        ? assertProductionEntitlement(row)
        : null;
    if (testEntitlementError) {
      return jsonResponse(VAULT_DENIED, 401);
    }

    const session = await createVaultSession(env, row.id);
    const slots = await fetchSlotsForEntitlement(env, row.id);
    const collection = await fetchCollectionByEntitlement(env, row.id);

    const collectionInitInProgress = collection
      ? !collectionSlotsAreComplete(collection.slot_count, slots, collection.id)
      : false;

    const needsInit =
      row.product_type === "COLLECTION" &&
      row.collection_mechanism !== "SINGLE" &&
      (!collection || collectionInitInProgress);

    const needsSingleSlot =
      row.product_type === "SINGLE" && slots.length === 0;

    const collectionPublic = await buildCollectionPublicPayload(
      env,
      row.id,
      row.collection_mechanism,
    );

    const purchaserPolicyAccepted = await hasPurchaserPolicyAcceptance(
      env,
      row.id,
    );
    const minorGuardianScopes = await listMinorGuardianScopesAccepted(
      env,
      row.id,
    );

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      vault_session_token: session.session_token,
      session_expires_at: session.expires_at,
      entitlement_id: row.id,
      product_type: row.product_type,
      collection_mechanism: row.collection_mechanism,
      display_title: row.display_title,
      template_config: row.template_config ?? null,
      letters_allowed: row.letters_allowed,
      letters_used: row.letters_used,
      letters_remaining: row.letters_allowed - row.letters_used,
      needs_collection_init: needsInit,
      needs_single_slot: needsSingleSlot,
      needs_recipient_setup: collectionPublic?.needs_recipient_setup ?? false,
      collection_initialized:
        Boolean(collection?.initialized_at) && !collectionInitInProgress,
      collection_init_in_progress: collectionInitInProgress,
      collection: collectionPublic,
      slots: slotsForClientResponse(slots, row.collection_mechanism),
      ...customerDeliveryEmailCapabilities(env),
      purchaser_policy_accepted: purchaserPolicyAccepted,
      purchaser_policy_version: PURCHASER_POLICY_VERSION,
      purchaser_policy_title: PURCHASER_POLICY_TITLE,
      purchaser_policy_body: PURCHASER_POLICY_BODY,
      minor_guardian_scopes_accepted: minorGuardianScopes,
      recipient_age_question: "Is this person under 18?",
      privacy_safety_path: PRIVACY_SAFETY_BASE_PATH,
      letter_body_in_response: false,
      raw_access_code_in_response: false,
    });
  } catch {
    return jsonResponse(VAULT_DENIED, 401);
  }
}

function publicSlotView(slot: {
  id: string;
  slot_index: number;
  moment_label: string | null;
  delivery_at: string | null;
  slot_status: string;
  recipient_context: Record<string, unknown> | null;
  public_letter_id?: string | null;
  letter_status?: string | null;
  letter_cancelled_at?: string | null;
  delivery_email_masked?: string | null;
  pending_delivery_email_masked?: string | null;
  has_delivery_email?: boolean;
  delivery_email_mode?: string | null;
  delivery_email_pending_verification?: boolean;
}) {
  const letterStatus = slot.letter_status ?? null;
  return {
    slot_id: slot.id,
    slot_index: slot.slot_index,
    moment_label: slot.moment_label,
    delivery_at: slot.delivery_at,
    slot_status: slot.slot_status,
    recipient_context: slot.recipient_context,
    public_letter_id: slot.public_letter_id ?? null,
    letter_status: letterStatus,
    letter_cancelled_at: slot.letter_cancelled_at ?? null,
    cancellable:
      letterStatus != null &&
      isLetterCancellable(letterStatus as LetterStatus),
    delivery_email_masked: slot.delivery_email_masked ?? null,
    pending_delivery_email_masked: slot.pending_delivery_email_masked ?? null,
    has_delivery_email: slot.has_delivery_email ?? false,
    delivery_email_mode: slot.delivery_email_mode ?? null,
    delivery_email_pending_verification:
      slot.delivery_email_pending_verification ?? false,
    letter_body_in_response: false,
  };
}

/** GET /v1/vault/state */
export async function handleVaultState(request: Request, env: Env): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || !entitlementActive(row)) return jsonResponse(VAULT_DENIED, 401);

    const slots = await fetchSlotsForEntitlement(env, row.id);
    const collectionRow = await fetchCollectionByEntitlement(env, row.id);
    const collectionInitInProgress = collectionRow
      ? !collectionSlotsAreComplete(collectionRow.slot_count, slots, collectionRow.id)
      : false;
    const collectionPublic = await buildCollectionPublicPayload(
      env,
      row.id,
      row.collection_mechanism,
    );

    const privacyFields = await fetchPrivacyStatusForEntitlement(env, row.id);

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      product_type: row.product_type,
      collection_mechanism: row.collection_mechanism,
      display_title: row.display_title,
      template_config: row.template_config ?? null,
      letters_allowed: row.letters_allowed,
      letters_used: row.letters_used,
      letters_remaining: row.letters_allowed - row.letters_used,
      needs_recipient_setup: collectionPublic?.needs_recipient_setup ?? false,
      collection_init_in_progress: collectionInitInProgress,
      collection: collectionPublic,
      slots: slotsForClientResponse(slots, row.collection_mechanism),
      ...customerDeliveryEmailCapabilities(env),
      ...privacyFields,
      letter_body_in_response: false,
    });
  } catch {
    return jsonResponse(VAULT_DENIED, 401);
  }
}

/** POST /v1/vault/collection/milestone-options — letters count for customer-defined birthday ages */
export async function handleVaultCollectionMilestoneOptions(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: { base_date?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const baseDate = body.base_date?.slice(0, 10);
  if (!baseDate) {
    return jsonResponse({ status: "error", message: "Date of birth is required." }, 400);
  }

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || row.collection_mechanism !== "FIXED_MILESTONES") {
      return jsonResponse(VAULT_DENIED, 401);
    }

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      letters_required: row.letters_allowed,
      customer_defined_ages: true,
    });
  } catch {
    return jsonResponse({ status: "error", message: "Could not load milestone options." }, 500);
  }
}

/** POST /v1/vault/collection/recurring-preview — preview dates from customer base date */
export async function handleVaultCollectionRecurringPreview(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: { base_date?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const baseDate = body.base_date?.slice(0, 10);
  if (!baseDate) {
    return jsonResponse({
      status: "error",
      message: "Please enter your anniversary or birthday date.",
    }, 400);
  }

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || row.collection_mechanism !== "RECURRING") {
      return jsonResponse(VAULT_DENIED, 401);
    }

    const config = (row.template_config as TemplateConfig) ?? undefined;

    if (isAnniversaryRecurring(config)) {
      return jsonResponse({
        status: "ok",
        phase: "phase7",
        letters_required: row.letters_allowed,
        customer_defined_anniversaries: true,
      });
    }

    const previews = previewRecurringSlots(
      baseDate,
      row.letters_allowed,
      config,
    );

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      preview_slots: previews,
      letters_count: row.letters_allowed,
    });
  } catch {
    return jsonResponse({ status: "error", message: "Could not preview dates." }, 500);
  }
}

function collectionInitInProgressResponse(): Response {
  return jsonResponse(
    {
      status: "error",
      code: COLLECTION_INIT_IN_PROGRESS_CODE,
      message: COLLECTION_INIT_IN_PROGRESS_MESSAGE,
    },
    409,
  );
}

function isSlotsAlreadyExistError(err: unknown): boolean {
  return err instanceof Error && /slots_already_exist/i.test(err.message);
}

function isEntitlementInitRejected(err: unknown): boolean {
  return (
    err instanceof Error &&
    /entitlement_not_found|entitlement_inactive|product_not_collection|invalid_letter_count/i.test(
      err.message,
    )
  );
}
function isCollectionInitConflict(err: unknown): boolean {
  if (isPostgresUniqueViolation(err)) return true;
  if (!(err instanceof Error)) return false;
  return /duplicate key|23505|collection_already_exists/i.test(err.message);
}

/**
 * Reads a collection that already existed before this request.
 * A concurrent atomic init does not leave a committed collection without slots.
 * Older rows can still be incomplete; those are not repaired or shown as ready.
 */
async function responseForStoredCollection(
  env: Env,
  row: { id: string; collection_mechanism: string | null },
  existing: { id: string; slot_count: number },
): Promise<Response> {
  const slots = await fetchSlotsForEntitlement(env, row.id);
  if (!collectionSlotsAreComplete(existing.slot_count, slots, existing.id)) {
    return collectionInitInProgressResponse();
  }
  const collectionPublic = await buildCollectionPublicPayload(
    env,
    row.id,
    row.collection_mechanism,
  );
  return jsonResponse({
    status: "ok",
    phase: "phase7",
    already_initialized: true,
    collection_id: existing.id,
    collection: collectionPublic,
    slots: slotsForClientResponse(slots, row.collection_mechanism),
  });
}

/** POST /v1/vault/collection/init */
export async function handleVaultCollectionInit(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: {
    base_date?: string;
    shared_recipient_context?: RecipientContext;
    sender_display_name?: string;
    selected_milestone_ages?: number[];
    selected_anniversary_numbers?: number[];
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  try {
    const policyBlock = await requirePurchaserPolicyAcceptance(
      env,
      session.entitlement_id,
    );
    if (policyBlock) return policyBlock;

    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || row.product_type !== "COLLECTION" || !row.collection_mechanism) {
      return jsonResponse(VAULT_DENIED, 401);
    }

    const existing = await fetchCollectionByEntitlement(env, row.id);
    if (existing) {
      return responseForStoredCollection(env, row, existing);
    }

    const existingSlotCount = await countSlotsForEntitlement(env, row.id);
    if (existingSlotCount > 0) {
      const appeared = await fetchCollectionByEntitlement(env, row.id);
      if (appeared) return responseForStoredCollection(env, row, appeared);
      return jsonResponse({ status: "error", message: "Slots already exist." }, 409);
    }

    const mechanism = row.collection_mechanism as
      | "FIXED_MILESTONES"
      | "RECURRING"
      | "FREE_COLLECTION";

    const templateConfig = (row.template_config as TemplateConfig) ?? undefined;

    if (isPredefinedCollectionMechanism(mechanism)) {
      const recipientError = validateSharedRecipientForPredefinedCollection(
        body.shared_recipient_context,
        mechanism,
        templateConfig,
      );
      if (recipientError) {
        return jsonResponse({ status: "error", message: recipientError }, 400);
      }
      const relationship = body.shared_recipient_context?.relationship?.trim();
      if (!isMyselfRelationship(relationship)) {
        const senderError = validateSenderDisplayName(body.sender_display_name);
        if (senderError) {
          return jsonResponse({ status: "error", message: senderError }, 400);
        }
      }
    }

    if (mechanism === "RECURRING") {
      const baseDate = body.base_date?.slice(0, 10);
      if (!baseDate) {
        return jsonResponse({
          status: "error",
          message: "Please enter your anniversary or birthday date.",
        }, 400);
      }
      if (isAnniversaryRecurring(templateConfig)) {
        const selected = body.selected_anniversary_numbers ?? [];
        const validation = validateAnniversarySelection(
          baseDate,
          selected,
          row.letters_allowed,
        );
        if (!validation.ok) {
          return jsonResponse(
            {
              status: "error",
              code: validation.code,
              message: validation.message,
              required_count: validation.required_count ?? row.letters_allowed,
            },
            400,
          );
        }
      }
    }

    if (mechanism === "FIXED_MILESTONES") {
      const baseDate = body.base_date?.slice(0, 10);
      if (!baseDate) {
        return jsonResponse({ status: "error", message: "Date of birth is required." }, 400);
      }
      const selected = body.selected_milestone_ages ?? [];
      const validation = validateMilestoneSelection(
        baseDate,
        selected,
        row.letters_allowed,
        templateConfig,
      );
      if (!validation.ok) {
        return jsonResponse(
          {
            status: "error",
            code: validation.code,
            message: validation.message,
            future_valid_count: validation.future_valid_count,
            required_count: validation.required_count ?? row.letters_allowed,
          },
          400,
        );
      }
    }

    const guardianBlock = await requireGuardianForCollectionInit(
      env,
      session.entitlement_id,
      {
        mechanism,
        templateConfig: row.template_config as TemplateConfig | null,
        baseDate: body.base_date?.slice(0, 10) ?? null,
        sharedRecipientContext: (body.shared_recipient_context ?? null) as Record<
          string,
          unknown
        > | null,
      },
    );
    if (guardianBlock) return guardianBlock;

    const slotDrafts = generateCollectionSlots(
      mechanism,
      row.letters_allowed,
      body.base_date ?? null,
      body.shared_recipient_context,
      templateConfig,
      mechanism === "FIXED_MILESTONES" ? body.selected_milestone_ages : undefined,
      mechanism === "RECURRING" && isAnniversaryRecurring(templateConfig)
        ? body.selected_anniversary_numbers
        : undefined,
    );

    const collectionSenderName =
      isPredefinedCollectionMechanism(mechanism) &&
      !isMyselfRelationship(body.shared_recipient_context?.relationship)
        ? normalizeSenderDisplayName(body.sender_display_name ?? "")
        : null;

    if (slotDrafts.length !== row.letters_allowed) {
      return jsonResponse(
        { status: "error", message: "Could not create collection. Please try again." },
        500,
      );
    }

    try {
      await initCollectionAtomic(env, {
        entitlementId: row.id,
        senderDisplayName: collectionSenderName,
        baseDate: body.base_date?.slice(0, 10) ?? null,
        sharedRecipientContext: (body.shared_recipient_context ?? null) as Record<
          string,
          unknown
        > | null,
        slots: slotDrafts.map((s) => ({
          slot_index: s.slot_index,
          moment_label: s.moment_label,
          delivery_at: s.delivery_at,
          recipient_context: (s.recipient_context ??
            body.shared_recipient_context ??
            null) as Record<string, unknown> | null,
        })),
      });
    } catch (err) {
      if (isSlotsAlreadyExistError(err)) {
        return jsonResponse({ status: "error", message: "Slots already exist." }, 409);
      }
      if (isCollectionInitConflict(err)) {
        const winner = await fetchCollectionByEntitlement(env, row.id);
        if (!winner) return collectionInitInProgressResponse();
        return responseForStoredCollection(env, row, winner);
      }
      if (isEntitlementInitRejected(err)) {
        return jsonResponse(VAULT_DENIED, 401);
      }
      return jsonResponse(
        { status: "error", message: "Could not create collection. Please try again." },
        500,
      );
    }

    const collection = await fetchCollectionByEntitlement(env, row.id);
    const slots = await fetchSlotsForEntitlement(env, row.id);
    if (
      !collection ||
      !collectionSlotsAreComplete(collection.slot_count, slots, collection.id)
    ) {
      return collectionInitInProgressResponse();
    }

    const collectionPublic = await buildCollectionPublicPayload(
      env,
      row.id,
      row.collection_mechanism,
    );

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      collection_id: collection.id,
      collection: collectionPublic,
      needs_recipient_setup: collectionPublic?.needs_recipient_setup ?? false,
      slots: slotsForClientResponse(slots, row.collection_mechanism),
      letter_body_in_response: false,
    });
  } catch (err) {
    if (isCollectionInitConflict(err)) return collectionInitInProgressResponse();
    const message = err instanceof Error ? err.message : "init_failed";
    const status = message.includes("milestone") || message.includes("required") ? 400 : 500;
    return jsonResponse({ status: "error", message }, status);
  }
}

/** POST /v1/vault/single/prepare — create single slot if needed */
export async function handleVaultSinglePrepare(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  try {
    const policyBlock = await requirePurchaserPolicyAcceptance(
      env,
      session.entitlement_id,
    );
    if (policyBlock) return policyBlock;

    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || row.product_type !== "SINGLE") {
      return jsonResponse(VAULT_DENIED, 401);
    }

    let slots = await fetchSlotsForEntitlement(env, row.id);
    if (slots.length === 0) {
      slots = await insertSlots(env, [
        {
          entitlement_id: row.id,
          slot_index: 1,
          moment_label: "Your letter",
          delivery_at: new Date(Date.now() + 365 * 86400000).toISOString(),
        },
      ]);
    }

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      slot: publicSlotView(slots[0]),
    });
  } catch {
    return jsonResponse({ status: "error", message: "Could not prepare letter." }, 500);
  }
}

/** PATCH /v1/vault/slots/:id — update UNWRITTEN slot metadata */
export async function handleVaultSlotUpdate(
  request: Request,
  env: Env,
  slotId: string,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: {
    moment_label?: string;
    delivery_at?: string;
    recipient_context?: RecipientContext;
    sender_display_name?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  try {
    const slot = await fetchSlotById(env, slotId, session.entitlement_id);
    if (!slot || slot.slot_status !== "UNWRITTEN") {
      return jsonResponse({ status: "error", message: "Slot not available." }, 404);
    }

    const product = await fetchEntitlementProduct(env, session.entitlement_id);
    if (
      body.sender_display_name !== undefined &&
      product &&
      isPredefinedCollectionMechanism(product.collection_mechanism)
    ) {
      return jsonResponse(
        {
          status: "error",
          message: "Sender name is set once for this entire collection.",
        },
        400,
      );
    }

    if (body.sender_display_name !== undefined) {
      const recipientContextForSender =
        (body.recipient_context as Record<string, unknown> | undefined) ??
        slot.recipient_context;
      const relationship =
        typeof recipientContextForSender?.relationship === "string"
          ? recipientContextForSender.relationship
          : null;
      if (!isMyselfRelationship(relationship)) {
        const senderError = validateSenderDisplayName(body.sender_display_name);
        if (senderError) {
          return jsonResponse({ status: "error", message: senderError }, 400);
        }
      }
    }
    let recipientContextForSlot = body.recipient_context as
      | Record<string, unknown>
      | undefined;

    if (product && isPredefinedCollectionMechanism(product.collection_mechanism)) {
      const collection = await fetchCollectionForEntitlement(env, session.entitlement_id);
      if (collection?.shared_recipient_context) {
        recipientContextForSlot = collection.shared_recipient_context as Record<
          string,
          unknown
        >;
      } else if (body.recipient_context) {
        return jsonResponse(
          {
            status: "error",
            message: "Please complete collection recipient setup first.",
          },
          400,
        );
      }
    }

    const deliveryAtForSlot =
      product && isPredefinedCollectionMechanism(product.collection_mechanism)
        ? slot.delivery_at
        : body.delivery_at;

    const slotUpdate: Parameters<typeof updateSlotDraftMetadata>[2] = {
      moment_label: body.moment_label,
      delivery_at: deliveryAtForSlot,
      recipient_context: recipientContextForSlot,
    };
    if (body.sender_display_name !== undefined) {
      slotUpdate.sender_display_name = normalizeSenderDisplayName(
        body.sender_display_name,
      );
    }
    await updateSlotDraftMetadata(env, slotId, slotUpdate);

    return jsonResponse({ status: "ok", phase: "phase7" });
  } catch {
    return jsonResponse({ status: "error", message: "Update failed." }, 500);
  }
}

/** POST /v1/vault/slots/:id/seal */
export async function handleVaultSlotSeal(
  request: Request,
  env: Env,
  slotId: string,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: {
    letter_text?: string;
    delivery_at?: string;
    recipient_context?: RecipientContext;
    moment_label?: string;
    recipient_email?: string;
    letter_design_key?: unknown;
    /** Purchaser UI language (en|hr); sealed onto the letter for future delivery. */
    locale?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const sealLocale = resolveEmailLocale({
    explicit: body.locale,
    acceptLanguage: request.headers.get("Accept-Language"),
  });
  const letterText = body.letter_text ?? "";
  const designChoice = parseLetterDesignKey(body.letter_design_key);
  if (!designChoice.ok) {
    return jsonResponse(
      { status: "error", message: "Please choose a letter design." },
      400,
    );
  }
  if (!validateLetterLength(letterText)) {
    return jsonResponse(
      { status: "error", message: "Letter exceeds 15,000 characters." },
      400,
    );
  }

  const masterKey = env.LETTER_VAULT_MASTER_KEY_V1;
  if (!masterKey) {
    return jsonResponse({ status: "error", message: "Vault unavailable." }, 503);
  }

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || !entitlementActive(row)) return jsonResponse(VAULT_DENIED, 401);

    const slot = await fetchSlotById(env, slotId, session.entitlement_id);
    if (!slot || slot.slot_status !== "UNWRITTEN") {
      return jsonResponse(
        { status: "error", message: "This letter is already sealed or unavailable." },
        409,
      );
    }

    const policyBlock = await requirePurchaserPolicyAcceptance(
      env,
      session.entitlement_id,
    );
    if (policyBlock) return policyBlock;

    const predefined = isPredefinedCollectionMechanism(row.collection_mechanism);
    const deliveryAt = predefined
      ? resolvePredefinedSealDeliveryAt(slot.delivery_at)
      : body.delivery_at ?? slot.delivery_at;
    if (!deliveryAt) {
      return jsonResponse(
        {
          status: "error",
          message: predefined
            ? "This letter does not have a scheduled delivery date yet."
            : "Delivery date must be in the future.",
        },
        400,
      );
    }
    if (!predefined && new Date(deliveryAt).getTime() <= Date.now()) {
      return jsonResponse(
        { status: "error", message: "Delivery date must be in the future." },
        400,
      );
    }
    const collectionRow = predefined
      ? await fetchCollectionForEntitlement(env, row.id)
      : null;

    if (predefined && body.recipient_email?.trim()) {
      return jsonResponse(
        {
          status: "error",
          message: "Delivery email is managed once for this entire collection.",
        },
        400,
      );
    }

    if (
      predefined &&
      collectionRow &&
      !sharedRecipientComplete(collectionRow.shared_recipient_context)
    ) {
      return jsonResponse(
        {
          status: "error",
          message: "Please complete collection recipient setup first.",
        },
        400,
      );
    }

    let deliveryEmail = body.recipient_email?.trim().toLowerCase() ?? null;
    if (predefined) {
      deliveryEmail = sealDeliveryEmailFromCollection(collectionRow);
    } else if (deliveryEmail) {
      const emailErr = assertDummyPurchaserEmail(deliveryEmail);
      if (emailErr) {
        return jsonResponse({ status: "error", message: emailErr }, 400);
      }
    }

    const sealRecipientContextBase = predefined
      ? (collectionRow?.shared_recipient_context as Record<string, unknown> | null)
      : ((body.recipient_context ??
          slot.recipient_context) as Record<string, unknown> | null);
    const sealRecipientContext = withEmailLocaleOnRecipientContext(
      sealRecipientContextBase,
      sealLocale,
    );

    const guardianBlock = await requireGuardianForSlotOperation(
      env,
      session.entitlement_id,
      {
        slotId,
        collectionMechanism: row.collection_mechanism,
        templateConfig: row.template_config as TemplateConfig | null,
        recipientContext: sealRecipientContext,
        collectionBaseDate: collectionRow?.base_date ?? null,
      },
    );
    if (guardianBlock) return guardianBlock;

    const senderResolution = resolveSenderDisplayNameAtSeal({
      recipientContext: sealRecipientContext,
      predefined,
      collectionSenderDisplayName: collectionRow?.sender_display_name,
      slotSenderDisplayName: slot.sender_display_name,
    });
    if (!senderResolution.ok) {
      return jsonResponse(
        { status: "error", message: senderResolution.message },
        400,
      );
    }

    const envelope = await encryptPayload(masterKey, letterText);

    const sealed = await sealSlotAtomic(env, {
      slot_id: slotId,
      entitlement_id: row.id,
      purchaser_email: row.purchaser_email,
      label: `vault-${slot.slot_index}`,
      delivery_at: deliveryAt,
      delivery_timezone: slot.delivery_timezone ?? "UTC",
      recipient_context: sealRecipientContext,
      moment_label: body.moment_label ?? slot.moment_label,
      envelope,
      recipient_email: deliveryEmail,
      sender_display_name: senderResolution.senderDisplayName,
      letter_design_key: designChoice.key,
    });

    if (predefined && collectionRow?.delivery_email && collectionRow.id) {
      await propagateCollectionDeliveryToUndeliveredLetters(
        env,
        collectionRow.id,
        row.id,
        collectionRow.delivery_email,
        collectionRow.delivery_email_mode === "surprise" ? "surprise" : "verified",
        collectionRow.delivery_email_verified_at,
      );
      if (
        collectionRow.delivery_email_mode === "surprise" &&
        collectionRow.surprise_declaration_accepted_at
      ) {
        await recordSurpriseDeclaration(
          env,
          sealed.letter_id,
          collectionRow.surprise_declaration_accepted_at,
        );
      }
    }

    const idempotencyKey = `SEAL-CONFIRM-${sealed.letter_id}`;
    const { row: outbound, duplicate } = await insertOutboundQueued(env, {
      idempotency_key: idempotencyKey,
      recipient_email: row.purchaser_email,
      delivery_date: deliveryAt.slice(0, 10),
      letter_ref: sealed.letter_id,
      entitlement_ref: row.id,
      email_type: "seal_confirmation",
    });

    if (!duplicate && outbound) {
      await markOutboundSending(env, outbound.id);
      const recipientContext = sealRecipientContext as RecipientContext | null;
      const sealTemplateInput = {
        deliveryDateIso: deliveryAt.slice(0, 10),
        publicLetterId: sealed.public_letter_id,
        collectionSlotIndex:
          row.product_type === "COLLECTION" && row.letters_allowed > 1
            ? slot.slot_index
            : undefined,
        collectionSlotTotal:
          row.product_type === "COLLECTION" && row.letters_allowed > 1
            ? row.letters_allowed
            : undefined,
        recipientLabel: formatRecipientDisplayLabel(recipientContext),
        locale: sealLocale,
      };
      const html = buildSealConfirmationHtml(sealTemplateInput);
      const text = buildSealConfirmationText(sealTemplateInput);
      const sendResult = await sendViaResend(env, {
        to: row.purchaser_email,
        subject: buildSealConfirmationSubject(sealLocale),
        html,
        text,
      });
      await markOutboundSendResult(env, outbound.id, {
        ok: sendResult.ok,
        providerMessageId: sendResult.providerMessageId,
        errorSummary: sendResult.errorSummary,
      });
    }

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      public_letter_id: sealed.public_letter_id,
      letter_id: sealed.letter_id,
      delivery_at: deliveryAt,
      letters_used: sealed.letters_used,
      letters_remaining: sealed.letters_allowed - sealed.letters_used,
      delivery_email_added: Boolean(deliveryEmail),
      letter_body_in_response: false,
      plaintext_in_response: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "seal_failed";
    if (message.includes("allocation_exhausted") || message.includes("slot_already_sealed")) {
      return jsonResponse(
        { status: "error", message: "No letter slots remaining or slot already sealed." },
        409,
      );
    }
    return jsonResponse(
      { status: "error", message: "We couldn't seal your letter. Please try again." },
      500,
    );
  }
}

/** POST /v1/vault/delivery-email — add/change delivery email during active Vault session. */
export async function handleVaultDeliveryEmailRequest(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: {
    public_letter_id?: string;
    delivery_email?: string;
    delivery_email_mode?: "surprise" | "verify_now";
    surprise_personal_declaration_accepted?: boolean;
    locale?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const publicLetterId = body.public_letter_id?.trim() ?? "";
  const email = body.delivery_email?.trim().toLowerCase() ?? "";
  const emailError = validateCustomerDeliveryEmail(env, email);
  if (!publicLetterId || emailError) {
    return jsonResponse(
      { status: "error", message: emailError || "Invalid request." },
      400,
    );
  }

  try {
    const letter = await fetchLetterByPublicIdForEntitlement(
      env,
      publicLetterId,
      session.entitlement_id,
    );
    if (!letter) {
      return jsonResponse({ status: "error", message: "Invalid request." }, 404);
    }

    const entitlement = await fetchEntitlementProduct(env, session.entitlement_id);
    if (isPredefinedCollectionMechanism(entitlement?.collection_mechanism ?? null)) {
      return jsonResponse(
        {
          status: "error",
          message:
            "Delivery email is managed once for this entire collection. Use the collection delivery settings.",
          error: "predefined_collection_delivery_email",
        },
        400,
      );
    }

    const mode =
      body.delivery_email_mode === "surprise" ? "surprise" : "verify_now";

    if (mode === "surprise" && getVaultEnvironment(env) === "staging") {
      const { checkSurpriseDeliverySchema } = await import("../lib/surprise-schema");
      const schema = await checkSurpriseDeliverySchema(env);
      if (!schema.ready) {
        return jsonResponse(
          {
            status: "error",
            error: "surprise_schema_not_ready",
            message:
              "Surprise delivery is not set up on staging yet. Run migrations 009 and 010 in Supabase SQL Editor, then try again.",
            migration_hint: schema.migration_hint,
          },
          503,
        );
      }
    }

    return await applyDeliveryEmailUpdate(env, request, letter, email, mode, {
      surprisePersonalDeclarationAccepted:
        body.surprise_personal_declaration_accepted,
      locale: body.locale,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "delivery_email_save_failed";
    const surpriseTableMissing =
      detail.includes("letter_vault_surprise_declarations") ||
      detail.includes("surprise_declarations");
    return jsonResponse(
      {
        status: "error",
        message: surpriseTableMissing
          ? "Surprise delivery needs migration 010 on the production Supabase project (letter_vault_surprise_declarations)."
          : "We couldn't save that address. Please try again.",
        error: surpriseTableMissing
          ? "surprise_declaration_table_missing"
          : "delivery_email_save_failed",
      },
      500,
    );
  }
}

/** POST /v1/vault/collection/recipient-setup — backfill shared recipient on existing predefined collections */
export async function handleVaultCollectionRecipientSetup(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: { shared_recipient_context?: RecipientContext };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || !isPredefinedCollectionMechanism(row.collection_mechanism)) {
      return jsonResponse(VAULT_DENIED, 401);
    }

    const recipientError = validateSharedRecipientForPredefinedCollection(
      body.shared_recipient_context,
      row.collection_mechanism as "FIXED_MILESTONES" | "RECURRING",
      row.template_config as TemplateConfig | null,
    );
    if (recipientError) {
      return jsonResponse({ status: "error", message: recipientError }, 400);
    }

    const collection = await fetchCollectionForEntitlement(env, row.id);
    if (!collection) {
      return jsonResponse({ status: "error", message: "Collection not initialized." }, 404);
    }

    await updateCollectionSharedRecipient(
      env,
      collection.id,
      body.shared_recipient_context as Record<string, unknown>,
    );

    const collectionPublic = await buildCollectionPublicPayload(
      env,
      row.id,
      row.collection_mechanism,
    );
    const slots = await fetchSlotsForEntitlement(env, row.id);

    return jsonResponse({
      status: "ok",
      phase: "phase7",
      collection: collectionPublic,
      needs_recipient_setup: false,
      slots: slotsForClientResponse(slots, row.collection_mechanism),
    });
  } catch {
    return jsonResponse({ status: "error", message: "Could not save recipient." }, 500);
  }
}

/** POST /v1/vault/collection/delivery-email — collection-wide delivery email (predefined only) */
export async function handleVaultCollectionDeliveryEmail(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: {
    delivery_email?: string;
    delivery_email_mode?: "surprise" | "verify_now";
    surprise_personal_declaration_accepted?: boolean;
    locale?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const email = body.delivery_email?.trim().toLowerCase() ?? "";
  const emailError = validateCustomerDeliveryEmail(env, email);
  if (!email || emailError) {
    return jsonResponse(
      { status: "error", message: emailError || "Invalid request." },
      400,
    );
  }

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || !isPredefinedCollectionMechanism(row.collection_mechanism)) {
      return jsonResponse(
        {
          status: "error",
          message: "Collection delivery email applies to milestone and recurring collections only.",
          error: "not_predefined_collection",
        },
        400,
      );
    }

    const collection = await fetchCollectionForEntitlement(env, row.id);
    if (!collection) {
      return jsonResponse({ status: "error", message: "Collection not initialized." }, 404);
    }

    if (!sharedRecipientComplete(collection.shared_recipient_context)) {
      return jsonResponse(
        {
          status: "error",
          message: "Please set who this collection is for before adding a delivery email.",
        },
        400,
      );
    }

    const mode =
      body.delivery_email_mode === "surprise" ? "surprise" : "verify_now";

    if (mode === "surprise" && getVaultEnvironment(env) === "staging") {
      const { checkSurpriseDeliverySchema } = await import("../lib/surprise-schema");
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
    }

    return await applyCollectionDeliveryEmailUpdate(
      env,
      request,
      collection,
      email,
      mode,
      {
        surprisePersonalDeclarationAccepted:
          body.surprise_personal_declaration_accepted,
        locale: body.locale,
      },
    );
  } catch {
    return jsonResponse(
      { status: "error", message: "We couldn't save that address. Please try again." },
      500,
    );
  }
}

/** POST /v1/vault/letters/cancel — cancel one sealed future letter (vault session). */
export async function handleVaultLetterCancel(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  let body: { public_letter_id?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const publicLetterId = body.public_letter_id?.trim().toUpperCase() ?? "";
  if (!publicLetterId) {
    return jsonResponse({ status: "error", message: "Letter ID is required." }, 400);
  }

  try {
    const letter = await fetchEntitlementLetterByPublicId(
      env,
      publicLetterId,
      session.entitlement_id,
    );
    if (!letter) {
      return jsonResponse({ status: "error", message: "Letter not found." }, 404);
    }

    const result = await atomicCancelLetter(env, letter.id);
    if (!result.ok) {
      return jsonResponse(
        {
          status: "error",
          code: result.code,
          message: result.message,
          letter_status: result.letter?.status ?? null,
        },
        result.code === "delivery_in_progress" ? 409 : 400,
      );
    }

    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    const slots = row
      ? await fetchSlotsForEntitlement(env, row.id)
      : [];

    return jsonResponse({
      status: "ok",
      phase: "phase8_cancellation",
      already_cancelled: result.already_cancelled ?? false,
      public_letter_id: publicLetterId,
      letter_status: "CANCELLED",
      cancelled_at: result.letter?.cancelled_at ?? null,
      slots: row
        ? slotsForClientResponse(slots, row.collection_mechanism)
        : [],
      letter_body_in_response: false,
    });
  } catch {
    return jsonResponse(
      { status: "error", message: "Could not cancel this letter." },
      500,
    );
  }
}

/** POST /v1/vault/collection/cancel-remaining — bulk cancel eligible collection letters. */
export async function handleVaultCollectionCancelRemaining(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const session = await requireVaultSession(request, env);
  if (session instanceof Response) return session;

  try {
    const row = await fetchEntitlementProduct(env, session.entitlement_id);
    if (!row || row.product_type !== "COLLECTION") {
      return jsonResponse(VAULT_DENIED, 401);
    }

    const bulk = await atomicCancelEligibleLettersForEntitlement(
      env,
      session.entitlement_id,
    );
    const slots = await fetchSlotsForEntitlement(env, row.id);

    return jsonResponse({
      status: "ok",
      phase: "phase8_cancellation",
      cancelled_count: bulk.cancelled.length,
      cancelled_public_letter_ids: bulk.cancelled.map(
        (l) => l.public_letter_id,
      ),
      untouched_sent_or_delivered_count: bulk.untouched_sent_or_delivered,
      not_cancelled_in_progress_count: bulk.not_cancelled_in_progress,
      slots: slotsForClientResponse(slots, row.collection_mechanism),
      letter_body_in_response: false,
    });
  } catch {
    return jsonResponse(
      { status: "error", message: "Could not cancel remaining letters." },
      500,
    );
  }
}

/** POST /v1/vault/unicode-test — staging roundtrip (no auth; staging guard only) */
export async function handleVaultUnicodeTest(request: Request, env: Env): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;

  const masterKey = env.LETTER_VAULT_MASTER_KEY_V1;
  if (!masterKey) return jsonResponse({ error: "no_key" }, 503);

  let body: { sample?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const sample = body.sample ?? "";
  const envelope = await encryptPayload(masterKey, sample);
  const { decryptPayload, verifyEnvelope } = await import("../crypto/envelope");
  const ok = await verifyEnvelope(masterKey, envelope);
  const decrypted = new TextDecoder().decode(await decryptPayload(masterKey, envelope));
  const exactMatch = decrypted === sample;

  return jsonResponse({
    status: "ok",
    verify_ok: ok,
    exact_match: exactMatch,
    input_length: [...sample].length,
    output_length: [...decrypted].length,
    plaintext_in_response: false,
    sample_in_response: false,
  });
}
