import {
  generateAccessCode,
  hashAccessCode,
  normalizePurchaserEmail,
} from "../crypto/access-code";
import {
  insertOutboundQueued,
  markOutboundSendResult,
  markOutboundSending,
} from "../db/email-store";
import {
  EntitlementWriteError,
  findEntitlementBySourceOrderRef,
  insertEntitlementExtended,
  isSourceOrderRefConflict,
} from "../db/vault";
import { buildGiftAccessEmail } from "../email/templates/gift-access";
import { sendViaResend } from "../email/resend-client";
import type { Env } from "../env";
import { accessDeniedResponse, jsonResponse } from "../lib/access-response";
import { vaultEntryUrl } from "../lib/access-recovery-link";
import { normalizeEmailLocale } from "../lib/email-locale";
import { getAccessPepper, requireProductionAdmin } from "../lib/env-secrets";
import {
  GIFT_DISPLAY_TITLE,
  GIFT_SOURCE,
  buildGiftOrderRef,
  normalizeGiftKey,
} from "../lib/gift-entitlement";
import { welcomeEmailIdempotencyKey } from "../lib/idempotency-keys";
import {
  assertProductionPurchaserEmail,
  productionOnlyResponse,
} from "../lib/production-data-guard";

async function sendGiftAccessEmail(
  env: Env,
  input: {
    entitlementId: string;
    purchaserEmail: string;
    externalOrderRef: string;
    accessCode: string;
    locale: "en" | "hr";
  },
): Promise<"sent" | "failed" | "skipped"> {
  const idempotencyKey = welcomeEmailIdempotencyKey(
    GIFT_SOURCE,
    input.externalOrderRef,
  );
  const today = new Date().toISOString().slice(0, 10);
  const { row: outbound, duplicate } = await insertOutboundQueued(env, {
    idempotency_key: idempotencyKey,
    recipient_email: input.purchaserEmail,
    delivery_date: today,
    entitlement_ref: input.entitlementId,
    email_type: "welcome",
    provider: "resend",
  });
  if (duplicate || !outbound) return "skipped";

  const content = buildGiftAccessEmail({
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
      errorSummary: "gift_welcome_send_failed",
    }).catch(() => undefined);
    return "failed";
  }
}

/**
 * POST /v1/production/ops/issue-gift-entitlement
 * Admin-only complimentary SINGLE letter. No Stripe purchase, no affiliate commission.
 */
export async function handleProductionIssueGiftEntitlement(
  request: Request,
  env: Env,
): Promise<Response> {
  const blocked = productionOnlyResponse(env);
  if (blocked) return blocked;
  if (!requireProductionAdmin(request, env)) return accessDeniedResponse();

  let body: {
    purchaser_email?: string;
    gift_key?: string;
    locale?: string;
    send_email?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const emailError = assertProductionPurchaserEmail(body.purchaser_email ?? "");
  if (emailError) {
    return jsonResponse(
      {
        error: "validation_failed",
        message: "Recipient email must be a real address (not a test domain).",
      },
      400,
    );
  }

  const giftKey = normalizeGiftKey(body.gift_key ?? "");
  if (!giftKey) {
    return jsonResponse(
      {
        error: "validation_failed",
        message:
          "gift_key is required (lowercase letters, digits, hyphen, underscore; max 63). Example: ig-giveaway-maria-2026-03",
      },
      400,
    );
  }

  let externalOrderRef: string;
  try {
    externalOrderRef = buildGiftOrderRef(giftKey);
  } catch {
    return jsonResponse(
      {
        error: "validation_failed",
        message: "gift_key is invalid.",
      },
      400,
    );
  }

  const locale = normalizeEmailLocale(body.locale);
  const sendEmail = body.send_email !== false;
  const purchaserEmail = normalizePurchaserEmail(body.purchaser_email!);

  try {
    let pepper: string;
    try {
      pepper = getAccessPepper(env);
    } catch {
      return jsonResponse({ error: "access_pepper_not_configured" }, 503);
    }

    const accessCode = generateAccessCode();
    const accessCodeHash = await hashAccessCode(pepper, accessCode);

    const row = await insertEntitlementExtended(env, {
      source: GIFT_SOURCE,
      external_order_ref: externalOrderRef,
      access_code_hash: accessCodeHash,
      purchaser_email: purchaserEmail,
      status: "active",
      letters_allowed: 1,
      product_type: "SINGLE",
      collection_mechanism: "SINGLE",
      display_title: GIFT_DISPLAY_TITLE,
      template_key: null,
      template_config: null,
    });

    let emailStatus: "sent" | "failed" | "skipped" | "not_requested" =
      "not_requested";
    if (sendEmail) {
      emailStatus = await sendGiftAccessEmail(env, {
        entitlementId: row.id,
        purchaserEmail,
        externalOrderRef,
        accessCode,
        locale,
      });
    }

    console.info(
      JSON.stringify({
        event: "gift_entitlement_issued",
        entitlement_id: row.id,
        external_order_ref: externalOrderRef,
        purchaser_email: purchaserEmail,
        email_status: emailStatus,
      }),
    );

    return jsonResponse({
      status: "ok",
      kind: "gift",
      entitlement_id: row.id,
      external_order_ref: externalOrderRef,
      gift_key: giftKey,
      purchaser_email: row.purchaser_email,
      letters_allowed: 1,
      product_type: "SINGLE",
      display_title: GIFT_DISPLAY_TITLE,
      entitlement_status: row.status,
      access_code: accessCode,
      access_code_shown_once: true,
      raw_code_in_db: false,
      email_sent: emailStatus === "sent",
      email_status: emailStatus,
      stripe_charge: false,
      affiliate_commission: false,
      entry_url: vaultEntryUrl(env),
      delivery_instructions:
        emailStatus === "sent"
          ? "Gift email sent via Resend. Access code is also shown once above — copy it for your records."
          : emailStatus === "failed"
            ? "Gift email failed. Copy the access code now — it is shown once and is not stored in plaintext. Retrying this gift_key will not return the code or create another entitlement. If the code is lost, use Letter Vault access recovery for the recipient email (issues a new code on the same entitlement)."
            : "Copy the access code now and send it to the recipient. Enter at https://becoming366.com/letter-vault/app/",
      recovery: "access_recovery",
    });
  } catch (err) {
    if (isSourceOrderRefConflict(err)) {
      const existing = await findEntitlementBySourceOrderRef(
        env,
        GIFT_SOURCE,
        externalOrderRef,
      ).catch(() => null);
      return jsonResponse(
        {
          error: "duplicate_gift_key",
          message:
            "This gift_key was already issued. No second access code was created and the original code is not returned. Use Letter Vault access recovery for the recipient email to send a new code on the same entitlement, or choose a new gift_key for a different gift.",
          external_order_ref: externalOrderRef,
          gift_key: giftKey,
          entitlement_id: existing?.id ?? null,
          purchaser_email: existing?.purchaser_email ?? null,
          access_code_in_response: false,
          recovery: "access_recovery",
        },
        409,
      );
    }

    const message = err instanceof Error ? err.message : "insert_failed";
    if (message.includes("duplicate") || message.includes("unique")) {
      return jsonResponse(
        {
          error: "duplicate_gift_key",
          message:
            "This gift_key was already issued. No second access code was created.",
          external_order_ref: externalOrderRef,
          gift_key: giftKey,
          access_code_in_response: false,
        },
        409,
      );
    }

    if (!(err instanceof EntitlementWriteError)) {
      console.error("gift_entitlement_issue_failed", message);
    }
    return jsonResponse({ error: "insert_failed", message: "internal_error" }, 500);
  }
}
