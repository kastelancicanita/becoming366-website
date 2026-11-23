import { generateAccessCode, hashAccessCode, normalizePurchaserEmail } from "../crypto/access-code";
import { generateSecureToken } from "../crypto/management-token";
import {
  createAccessRecoveryToken,
  fetchRecoverableEntitlementById,
  invalidateUnusedRecoveryTokensForEntitlement,
  listActiveEntitlementsByPurchaserEmail,
  resetAccessCodeAtomic,
  validateAccessRecoveryToken,
} from "../db/access-recovery";
import {
  insertOutboundQueued,
  markOutboundSendResult,
  markOutboundSending,
} from "../db/email-store";
import {
  buildAccessRecoveryRequestHtml,
  buildAccessRecoveryRequestSubject,
  buildAccessRecoveryRequestText,
  buildAccessRecoveryResetSuccessHtml,
  buildAccessRecoveryResetSuccessSubject,
  buildAccessRecoveryResetSuccessText,
} from "../email/templates/access-recovery";
import { sendViaResend } from "../email/resend-client";
import type { Env } from "../env";
import { buildSafeEntitlementSummary } from "../lib/access-recovery-labels";
import {
  buildRecoveryUiActivateUrl,
  vaultEntryUrl,
} from "../lib/access-recovery-link";
import {
  accessRecoveryDeniedResponse,
  accessRecoveryRequestResponse,
} from "../lib/access-recovery-response";
import {
  customerApiEnvironmentGuard,
  validateCustomerPurchaserEmail,
} from "../lib/production-data-guard";
import {
  clientIp,
  hashBucketKey,
  isBucketRateLimited,
  recordAuthAttempt,
} from "../lib/rate-limit";
import { jsonResponse } from "../lib/management-response";
import { getAccessPepper } from "../lib/env-secrets";
import { resolveEmailLocale } from "../lib/email-locale";

const RECOVERY_REQUEST_IP_MAX = 20;
const RECOVERY_REQUEST_IP_WINDOW_MS = 15 * 60 * 1000;
const RECOVERY_REQUEST_EMAIL_HOUR_MAX = 5;
const RECOVERY_REQUEST_EMAIL_HOUR_WINDOW_MS = 60 * 60 * 1000;
const RECOVERY_REQUEST_EMAIL_DAY_MAX = 3;
const RECOVERY_REQUEST_EMAIL_DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const RECOVERY_MIN_RESPONSE_MS = 400;
const MAX_RECOVERY_LINKS_PER_EMAIL = 10;

async function guardRecoveryAttempt(
  request: Request,
  env: Env,
  endpoint: string,
): Promise<Response | null> {
  const bucket = await hashBucketKey(`${clientIp(request)}:${endpoint}`);
  if (
    await isBucketRateLimited(
      env,
      bucket,
      RECOVERY_REQUEST_IP_MAX,
      RECOVERY_REQUEST_IP_WINDOW_MS,
    )
  ) {
    return jsonResponse(
      { status: "error", message: "Too many attempts. Try again later." },
      429,
    );
  }
  await recordAuthAttempt(env, bucket);
  return null;
}

async function guardRecoveryEmailBuckets(
  env: Env,
  purchaserEmail: string,
): Promise<boolean> {
  const emailBucket = await hashBucketKey(`recovery_email:${purchaserEmail}`);
  const hourLimited = await isBucketRateLimited(
    env,
    emailBucket,
    RECOVERY_REQUEST_EMAIL_HOUR_MAX,
    RECOVERY_REQUEST_EMAIL_HOUR_WINDOW_MS,
  );
  if (hourLimited) return true;

  const dayBucket = await hashBucketKey(`recovery_email_day:${purchaserEmail}`);
  const dayLimited = await isBucketRateLimited(
    env,
    dayBucket,
    RECOVERY_REQUEST_EMAIL_DAY_MAX,
    RECOVERY_REQUEST_EMAIL_DAY_WINDOW_MS,
  );
  return dayLimited;
}

async function recordRecoveryEmailBuckets(
  env: Env,
  purchaserEmail: string,
): Promise<void> {
  const emailBucket = await hashBucketKey(`recovery_email:${purchaserEmail}`);
  const dayBucket = await hashBucketKey(`recovery_email_day:${purchaserEmail}`);
  await recordAuthAttempt(env, emailBucket);
  await recordAuthAttempt(env, dayBucket);
}

async function withMinimumResponseDelay<T>(
  startedAt: number,
  fn: () => Promise<T>,
): Promise<T> {
  const result = await fn();
  const elapsed = Date.now() - startedAt;
  if (elapsed < RECOVERY_MIN_RESPONSE_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, RECOVERY_MIN_RESPONSE_MS - elapsed),
    );
  }
  return result;
}

async function generateUniqueAccessCodeHash(env: Env): Promise<{
  accessCode: string;
  accessCodeHash: string;
}> {
  const pepper = getAccessPepper(env);
  for (let attempt = 0; attempt < 5; attempt++) {
    const accessCode = generateAccessCode();
    const accessCodeHash = await hashAccessCode(pepper, accessCode);
    return { accessCode, accessCodeHash };
  }
  throw new Error("access_code_generation_failed");
}

/** POST /v1/vault/access-recovery/request */
export async function handleAccessRecoveryRequest(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const startedAt = Date.now();
  const limited = await guardRecoveryAttempt(
    request,
    env,
    "access_recovery_request",
  );
  if (limited) return limited;

  let body: { purchaser_email?: string; locale?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return accessRecoveryRequestResponse();
  }

  const emailRaw = body.purchaser_email?.trim() ?? "";
  if (!emailRaw) {
    return accessRecoveryRequestResponse();
  }

  const emailError = validateCustomerPurchaserEmail(env, emailRaw);
  if (emailError) {
    return accessRecoveryRequestResponse();
  }

  const purchaserEmail = normalizePurchaserEmail(emailRaw);
  const locale = resolveEmailLocale({
    explicit: body.locale,
    acceptLanguage: request.headers.get("Accept-Language"),
  });

  return withMinimumResponseDelay(startedAt, async () => {
    try {
      if (await guardRecoveryEmailBuckets(env, purchaserEmail)) {
        return accessRecoveryRequestResponse();
      }

      const entitlements = await listActiveEntitlementsByPurchaserEmail(
        env,
        purchaserEmail,
      );
      const eligible = entitlements.slice(0, MAX_RECOVERY_LINKS_PER_EMAIL);

      if (eligible.length > 0) {
        await recordRecoveryEmailBuckets(env, purchaserEmail);

        const recoveryLinks: Array<{
          summary: ReturnType<typeof buildSafeEntitlementSummary>;
          url: string;
          tokenId: string;
        }> = [];

        for (const entitlement of eligible) {
          const rawToken = generateSecureToken();
          await invalidateUnusedRecoveryTokensForEntitlement(
            env,
            entitlement.id,
          );
          const tokenRow = await createAccessRecoveryToken(
            env,
            entitlement.id,
            rawToken,
          );
          recoveryLinks.push({
            summary: buildSafeEntitlementSummary(entitlement, locale),
            url: buildRecoveryUiActivateUrl(env, rawToken),
            tokenId: tokenRow.id,
          });
        }

        const idempotencyKey = `ACCESS-RECOVERY-REQ-${purchaserEmail}-${recoveryLinks.map((l) => l.tokenId).join("-")}`;
        const { row: outbound, duplicate } = await insertOutboundQueued(env, {
          idempotency_key: idempotencyKey,
          recipient_email: purchaserEmail,
          delivery_date: new Date().toISOString().slice(0, 10),
          entitlement_ref: eligible[0]?.id ?? null,
          email_type: "access_recovery_request",
        });

        if (!duplicate && outbound) {
          await markOutboundSending(env, outbound.id);
          const sendResult = await sendViaResend(env, {
            to: purchaserEmail,
            subject: buildAccessRecoveryRequestSubject(locale),
            html: buildAccessRecoveryRequestHtml({ recoveryLinks, locale }),
            text: buildAccessRecoveryRequestText({ recoveryLinks, locale }),
          });
          await markOutboundSendResult(env, outbound.id, {
            ok: sendResult.ok,
            providerMessageId: sendResult.providerMessageId,
            errorSummary: sendResult.errorSummary,
          });
        }
      }
    } catch {
      /* generic response regardless */
    }

    return accessRecoveryRequestResponse();
  });
}

/** POST /v1/vault/access-recovery/preview */
export async function handleAccessRecoveryPreview(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const limited = await guardRecoveryAttempt(
    request,
    env,
    "access_recovery_preview",
  );
  if (limited) return limited;

  let body: { recovery_token?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return accessRecoveryDeniedResponse();
  }

  const rawToken = body.recovery_token?.trim() ?? "";
  if (!rawToken) return accessRecoveryDeniedResponse();

  try {
    const validated = await validateAccessRecoveryToken(env, rawToken);
    if (!validated) return accessRecoveryDeniedResponse();

    const entitlement = await fetchRecoverableEntitlementById(
      env,
      validated.entitlement_id,
    );
    if (!entitlement) return accessRecoveryDeniedResponse();

    const summary = buildSafeEntitlementSummary(entitlement);
    return jsonResponse({
      status: "ok",
      purchase: summary,
      letter_body_in_response: false,
      raw_access_code_in_response: false,
      raw_recovery_token_in_response: false,
    });
  } catch {
    return accessRecoveryDeniedResponse();
  }
}

/** POST /v1/vault/access-recovery/complete */
export async function handleAccessRecoveryComplete(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = customerApiEnvironmentGuard(env);
  if (blocked) return blocked;

  const limited = await guardRecoveryAttempt(
    request,
    env,
    "access_recovery_complete",
  );
  if (limited) return limited;

  let body: { recovery_token?: string; locale?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return accessRecoveryDeniedResponse();
  }

  const rawToken = body.recovery_token?.trim() ?? "";
  if (!rawToken) return accessRecoveryDeniedResponse();

  const locale = resolveEmailLocale({
    explicit: body.locale,
    acceptLanguage: request.headers.get("Accept-Language"),
  });

  try {
    const { accessCode, accessCodeHash } = await generateUniqueAccessCodeHash(env);
    const reset = await resetAccessCodeAtomic(env, rawToken, accessCodeHash);

    if (!reset.success || !reset.entitlement_id || !reset.purchaser_email) {
      return accessRecoveryDeniedResponse();
    }

    const entitlement = await fetchRecoverableEntitlementById(
      env,
      reset.entitlement_id,
    );
    const summary = entitlement
      ? buildSafeEntitlementSummary(entitlement, locale)
      : {
          display_title:
            locale === "hr" ? "Kupnja The Letter Vaulta" : "Letter Vault purchase",
          product_label:
            locale === "hr" ? "Kupnja The Letter Vaulta" : "Letter Vault purchase",
          purchase_month_year: "",
          progress_label: "",
        };

    const resetIdempotencySuffix = (
      await hashBucketKey(`access_recovery_reset:${rawToken}`)
    ).slice(0, 16);
    const idempotencyKey = `ACCESS-RECOVERY-RESET-${reset.entitlement_id}-${resetIdempotencySuffix}`;
    const { row: outbound, duplicate } = await insertOutboundQueued(env, {
      idempotency_key: idempotencyKey,
      recipient_email: reset.purchaser_email,
      delivery_date: new Date().toISOString().slice(0, 10),
      entitlement_ref: reset.entitlement_id,
      email_type: "access_recovery_reset",
    });

    if (!duplicate && outbound) {
      await markOutboundSending(env, outbound.id);
      const entryUrl = vaultEntryUrl(env);
      const sendResult = await sendViaResend(env, {
        to: reset.purchaser_email,
        subject: buildAccessRecoveryResetSuccessSubject(locale),
        html: buildAccessRecoveryResetSuccessHtml({
          accessCode,
          vaultEntryUrl: entryUrl,
          productLabel: summary.display_title,
          locale,
        }),
        text: buildAccessRecoveryResetSuccessText({
          accessCode,
          vaultEntryUrl: entryUrl,
          productLabel: summary.display_title,
          locale,
        }),
      });
      await markOutboundSendResult(env, outbound.id, {
        ok: sendResult.ok,
        providerMessageId: sendResult.providerMessageId,
        errorSummary: sendResult.errorSummary,
      });
    }

    return jsonResponse({
      status: "ok",
      message:
        "Your access code has been reset. We emailed your new access code to the purchase email on file.",
      letter_body_in_response: false,
      raw_access_code_in_response: false,
      raw_recovery_token_in_response: false,
    });
  } catch {
    return accessRecoveryDeniedResponse();
  }
}
