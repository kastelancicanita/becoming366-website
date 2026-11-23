import {
  hasMinorGuardianDeclaration,
  hasPurchaserPolicyAcceptance,
} from "../db/privacy-acceptance";
import type { Env } from "../env";
import {
  isAnniversaryRecurring,
  type TemplateConfig,
} from "./collection-slots";
import { jsonResponse } from "./management-response";
import { isMyselfRelationship } from "./predefined-collection";
import {
  isExplicitMinorRecipientContext,
  MINOR_GUARDIAN_SCOPE_COLLECTION,
  minorGuardianScopeForSlot,
  RECIPIENT_IS_MINOR_FIELD,
} from "./privacy-policy-constants";

export const PURCHASER_POLICY_REQUIRED_CODE = "purchaser_policy_required";
export const MINOR_GUARDIAN_REQUIRED_CODE = "minor_guardian_required";
export const ANNIVERSARY_PARTNER_UNDER_18_CODE = "anniversary_partner_under_18";

/** Current age from DOB; minor when age is under 18 (matches client FIXED_MILESTONES gate). */
export function isCurrentlyUnder18FromDob(
  dobIso: string,
  asOf: Date = new Date(),
): boolean {
  const datePart = dobIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return false;
  const dob = new Date(`${datePart}T12:00:00.000Z`);
  const today = new Date(asOf);
  today.setUTCHours(12, 0, 0, 0);
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - dob.getUTCMonth();
  const dayDiff = today.getUTCDate() - dob.getUTCDate();
  if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) age -= 1;
  return age < 18;
}

function relationshipFrom(
  ctx: Record<string, unknown> | null | undefined,
): string | null {
  const rel = ctx?.relationship;
  return typeof rel === "string" ? rel.trim() : null;
}

function purchaserPolicyRequiredResponse(): Response {
  return jsonResponse(
    {
      status: "error",
      code: PURCHASER_POLICY_REQUIRED_CODE,
      message: "Please confirm you are 18 or older before continuing.",
    },
    403,
  );
}

function minorGuardianRequiredResponse(): Response {
  return jsonResponse(
    {
      status: "error",
      code: MINOR_GUARDIAN_REQUIRED_CODE,
      message: "Please confirm you are the parent or legal guardian.",
    },
    403,
  );
}

/** Birthday collections and fixed milestones both schedule from a date of birth. */
function guardianUsesDateOfBirth(
  mechanism: string | null | undefined,
  templateConfig: TemplateConfig | Record<string, unknown> | null | undefined,
  baseDate: string | null | undefined,
): baseDate is string {
  if (!baseDate) return false;
  if (mechanism === "FIXED_MILESTONES") return true;
  return (
    mechanism === "RECURRING" &&
    !isAnniversaryRecurring(templateConfig as TemplateConfig | undefined)
  );
}

function anniversaryPartnerUnder18Response(): Response {
  return jsonResponse(
    {
      status: "error",
      code: ANNIVERSARY_PARTNER_UNDER_18_CODE,
      message:
        "The Letter Vault cannot create an Anniversary delivery for a partner who is under 18.",
    },
    403,
  );
}

export async function requirePurchaserPolicyAcceptance(
  env: Env,
  entitlementId: string,
): Promise<Response | null> {
  const accepted = await hasPurchaserPolicyAcceptance(env, entitlementId);
  if (!accepted) return purchaserPolicyRequiredResponse();
  return null;
}

async function requireGuardianScope(
  env: Env,
  entitlementId: string,
  scopeKey: string,
): Promise<Response | null> {
  const ok = await hasMinorGuardianDeclaration(env, entitlementId, scopeKey);
  if (!ok) return minorGuardianRequiredResponse();
  return null;
}

/**
 * Anniversary My partner must explicitly confirm 18+ (recipient_is_minor === false).
 * No guardian workaround — under-18 or missing confirmation is blocked.
 */
export function isAnniversaryPartnerAgeBlocked(
  templateConfig: TemplateConfig | Record<string, unknown> | null | undefined,
  recipientContext: Record<string, unknown> | null | undefined,
): boolean {
  if (!isAnniversaryRecurring(templateConfig as TemplateConfig | undefined)) {
    return false;
  }
  if (relationshipFrom(recipientContext) !== "My partner") return false;
  return recipientContext?.[RECIPIENT_IS_MINOR_FIELD] !== false;
}

export async function requireGuardianForCollectionInit(
  env: Env,
  entitlementId: string,
  params: {
    mechanism: "FIXED_MILESTONES" | "RECURRING" | "FREE_COLLECTION";
    templateConfig?: TemplateConfig | Record<string, unknown> | null;
    baseDate?: string | null;
    sharedRecipientContext?: Record<string, unknown> | null;
  },
): Promise<Response | null> {
  const ctx = params.sharedRecipientContext;
  const relationship = relationshipFrom(ctx);

  if (isMyselfRelationship(relationship)) return null;

  if (
    params.mechanism === "RECURRING" &&
    isAnniversaryRecurring(params.templateConfig as TemplateConfig | undefined)
  ) {
    if (isAnniversaryPartnerAgeBlocked(params.templateConfig, ctx)) {
      return anniversaryPartnerUnder18Response();
    }
    return null;
  }

  let needsGuardian = false;

  if (
    guardianUsesDateOfBirth(
      params.mechanism,
      params.templateConfig,
      params.baseDate,
    )
  ) {
    needsGuardian = isCurrentlyUnder18FromDob(params.baseDate);
  } else if (isExplicitMinorRecipientContext(ctx ?? undefined)) {
    needsGuardian = true;
  }

  if (!needsGuardian) return null;
  return requireGuardianScope(
    env,
    entitlementId,
    MINOR_GUARDIAN_SCOPE_COLLECTION,
  );
}

export async function requireGuardianForSlotOperation(
  env: Env,
  entitlementId: string,
  params: {
    slotId: string;
    collectionMechanism: string | null | undefined;
    templateConfig?: TemplateConfig | Record<string, unknown> | null;
    recipientContext: Record<string, unknown> | null | undefined;
    collectionBaseDate?: string | null;
  },
): Promise<Response | null> {
  const ctx = params.recipientContext;
  const relationship = relationshipFrom(ctx);

  if (isMyselfRelationship(relationship)) return null;

  const mechanism = params.collectionMechanism;
  const templateConfig = params.templateConfig as TemplateConfig | undefined;

  if (mechanism === "RECURRING" && isAnniversaryRecurring(templateConfig)) {
    if (isAnniversaryPartnerAgeBlocked(templateConfig, ctx)) {
      return anniversaryPartnerUnder18Response();
    }
    return null;
  }

  let needsGuardian = false;
  let scopeKey = minorGuardianScopeForSlot(params.slotId);

  if (
    guardianUsesDateOfBirth(
      mechanism,
      templateConfig,
      params.collectionBaseDate,
    )
  ) {
    needsGuardian = isCurrentlyUnder18FromDob(params.collectionBaseDate);
    scopeKey = MINOR_GUARDIAN_SCOPE_COLLECTION;
  } else if (
    mechanism === "RECURRING" ||
    mechanism === "FIXED_MILESTONES"
  ) {
    if (isExplicitMinorRecipientContext(ctx ?? undefined)) {
      needsGuardian = true;
      scopeKey = MINOR_GUARDIAN_SCOPE_COLLECTION;
    }
  } else if (isExplicitMinorRecipientContext(ctx ?? undefined)) {
    needsGuardian = true;
    scopeKey = minorGuardianScopeForSlot(params.slotId);
  }

  if (!needsGuardian) return null;
  return requireGuardianScope(env, entitlementId, scopeKey);
}
