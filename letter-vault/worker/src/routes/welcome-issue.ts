import {
  generateAccessCode,
  hashAccessCode,
  normalizePurchaserEmail,
} from "../crypto/access-code";
import {
  EntitlementWriteError,
  findEntitlementBySourceOrderRef,
  insertEntitlementExtended,
  isSourceOrderRefConflict,
  type EntitlementOrderRow,
  type EntitlementProductRow,
} from "../db/vault";
import {
  insertOutboundQueued,
  markOutboundSendResult,
  markOutboundSending,
} from "../db/email-store";
import { sendViaResend } from "../email/resend-client";
import { buildWelcomeAccessEmail } from "../email/templates/welcome";
import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { vaultEntryUrl } from "../lib/access-recovery-link";
import { assertDummyOrderRef, assertWelcomeSinkEmail } from "../lib/dummy-guard";
import { welcomeEmailIdempotencyKey } from "../lib/idempotency-keys";
import { normalizeEmailLocale } from "../lib/email-locale";
import { stagingOnlyResponse } from "../lib/staging-guard";

const WELCOME_SOURCE = "manual_staging";

function requireStagingAdmin(request: Request, env: Env): boolean {
  const token = env.LETTER_VAULT_STAGING_ADMIN_TOKEN;
  if (!token) return false;
  const header = request.headers.get("X-Letter-Vault-Staging-Admin");
  return header === token;
}

function issuedBody(input: {
  row: { id: string; purchaser_email: string; letters_allowed: number; product_type: string };
  externalOrderRef: string;
  idempotencyKey: string;
  emailSent: boolean;
  welcomeEmail: "sent" | "failed" | "skipped";
}) {
  const emailFailed = input.welcomeEmail !== "sent";
  return {
    status: "ok",
    outcome: "issued",
    entitlement_id: input.row.id,
    source: WELCOME_SOURCE,
    external_order_ref: input.externalOrderRef,
    purchaser_email: input.row.purchaser_email,
    letters_allowed: input.row.letters_allowed,
    product_type: input.row.product_type,
    idempotency_key: input.idempotencyKey,
    email_sent: input.emailSent,
    welcome_email: input.welcomeEmail,
    access_code_in_response: false,
    raw_code_in_db: false,
    recovery: emailFailed ? "access_recovery" : null,
    message: emailFailed
      ? "The access code was stored only as a hash and was not sent. Use Letter Vault access recovery for this purchase email. Do not issue this order again."
      : "One entitlement was issued and one welcome email was sent.",
  };
}

function alreadyIssuedBody(row: EntitlementOrderRow, idempotencyKey: string) {
  return {
    status: "ok",
    outcome: "already_issued",
    entitlement_id: row.id,
    source: row.source,
    external_order_ref: row.external_order_ref,
    purchaser_email: row.purchaser_email,
    letters_allowed: row.letters_allowed,
    product_type: row.product_type,
    idempotency_key: idempotencyKey,
    email_sent: false,
    welcome_email: "skipped",
    access_code_in_response: false,
    raw_code_in_db: false,
    recovery: "access_recovery",
    message:
      "This order already has an entitlement. No second access code was issued and no second welcome email was sent. If the first email did not arrive, use Letter Vault access recovery for the purchase email.",
  };
}

async function sendWelcomeOnce(
  env: Env,
  input: {
    row: EntitlementProductRow;
    purchaserEmail: string;
    externalOrderRef: string;
    accessCode: string;
    idempotencyKey: string;
    locale?: "en" | "hr";
  },
): Promise<"sent" | "failed" | "skipped"> {
  const today = new Date().toISOString().slice(0, 10);
  const { row: outbound, duplicate } = await insertOutboundQueued(env, {
    idempotency_key: input.idempotencyKey,
    recipient_email: input.purchaserEmail,
    delivery_date: today,
    entitlement_ref: input.row.id,
    email_type: "welcome",
    provider: "resend",
  });

  if (duplicate || !outbound) {
    return "skipped";
  }

  const content = buildWelcomeAccessEmail({
    accessCode: input.accessCode,
    vaultEntryUrl: vaultEntryUrl(env),
    locale: input.locale,
  });

  try {
    await markOutboundSending(env, outbound.id);
    const sendResult = await sendViaResend(env, {
      to: input.purchaserEmail,
      subject: content.subject,
      html: content.html,
      text: content.text,
    });
    await markOutboundSendResult(env, outbound.id, {
      ok: sendResult.ok,
      providerMessageId: sendResult.providerMessageId,
      errorSummary: sendResult.errorSummary,
    });
    return sendResult.ok ? "sent" : "failed";
  } catch {
    await markOutboundSendResult(env, outbound.id, {
      ok: false,
      providerMessageId: null,
      errorSummary: "welcome_send_failed",
    }).catch(() => undefined);
    return "failed";
  }
}

/**
 * POST /v1/staging/entitlements/issue-welcome
 * Staging admin only. One order creates one entitlement and at most one welcome email.
 * A repeated or concurrent call with the same (source, external_order_ref) loses on
 * the migration 024 unique index and does not send another code.
 */
export async function handleStagingWelcomeIssue(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = stagingOnlyResponse(env);
  if (blocked) return blocked;

  if (!requireStagingAdmin(request, env)) {
    return accessDeniedResponse();
  }

  const pepper = env.LETTER_VAULT_STAGING_ADMIN_TOKEN;
  if (!pepper) {
    return jsonResponse(
      {
        error: "staging_admin_not_configured",
        message: "LETTER_VAULT_STAGING_ADMIN_TOKEN secret is not set.",
      },
      503,
    );
  }

  let body: {
    purchaser_email?: string;
    external_order_ref?: string;
    source?: string;
    locale?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  if (body.source !== undefined && body.source !== WELCOME_SOURCE) {
    return jsonResponse(
      {
        error: "validation_failed",
        message: "Welcome issuance uses source manual_staging.",
      },
      400,
    );
  }

  const emailError = assertWelcomeSinkEmail(body.purchaser_email ?? "");
  if (emailError) {
    return jsonResponse({ error: "validation_failed", message: emailError }, 400);
  }

  const orderError = assertDummyOrderRef(body.external_order_ref ?? "");
  if (orderError) {
    return jsonResponse({ error: "validation_failed", message: orderError }, 400);
  }

  const purchaserEmail = normalizePurchaserEmail(body.purchaser_email!);
  const externalOrderRef = body.external_order_ref!.trim();
  const idempotencyKey = welcomeEmailIdempotencyKey(WELCOME_SOURCE, externalOrderRef);
  const accessCode = generateAccessCode();
  const accessCodeHash = await hashAccessCode(pepper, accessCode);

  try {
    const row = await insertEntitlementExtended(env, {
      source: WELCOME_SOURCE,
      external_order_ref: externalOrderRef,
      access_code_hash: accessCodeHash,
      purchaser_email: purchaserEmail,
      status: "active",
      letters_allowed: 1,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      display_title: null,
      template_key: null,
      template_config: null,
    });

    let welcomeEmail: "sent" | "failed" | "skipped";
    try {
      welcomeEmail = await sendWelcomeOnce(env, {
        row,
        purchaserEmail,
        externalOrderRef,
        accessCode,
        idempotencyKey,
        locale: normalizeEmailLocale(body.locale),
      });
    } catch {
      welcomeEmail = "failed";
    }

    return jsonResponse(
      issuedBody({
        row,
        externalOrderRef,
        idempotencyKey,
        emailSent: welcomeEmail === "sent",
        welcomeEmail,
      }),
    );
  } catch (err) {
    if (!isSourceOrderRefConflict(err)) {
      const message = err instanceof Error ? err.message : "issue_failed";
      if (message.includes("letter_vault_entitlements") && !(err instanceof EntitlementWriteError)) {
        return jsonResponse(
          {
            error: "entitlements_table_missing",
            message: "Run migration 003_phase3_entitlements.sql in Supabase.",
          },
          503,
        );
      }
      return jsonResponse({ error: "issue_failed", message: "internal_error" }, 500);
    }

    try {
      const existing = await findEntitlementBySourceOrderRef(
        env,
        WELCOME_SOURCE,
        externalOrderRef,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: "already_issued",
            message:
              "This order is already issued, but the existing entitlement could not be read. Do not create another order reference.",
            access_code_in_response: false,
            recovery: "access_recovery",
          },
          409,
        );
      }
      return jsonResponse(alreadyIssuedBody(existing, idempotencyKey));
    } catch {
      return jsonResponse(
        {
          error: "already_issued",
          message:
            "This order is already issued. No second access code was created. Use access recovery if the welcome email did not arrive.",
          access_code_in_response: false,
          recovery: "access_recovery",
        },
        409,
      );
    }
  }
}
