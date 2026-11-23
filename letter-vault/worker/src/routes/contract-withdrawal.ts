import type { Env } from "../env";
import { sendViaResend } from "../email/resend-client";
import { jsonResponse } from "../lib/access-response";
import {
  clientIp,
  hashBucketKey,
  isBucketRateLimited,
  recordAuthAttempt,
} from "../lib/rate-limit";
import { SUPPORT_DESTINATION_EMAIL } from "../lib/support-contact";
import {
  buildContractWithdrawalOpsNotice,
  buildContractWithdrawalReceipt,
  normalizeWithdrawalEmail,
  validateContractWithdrawalInput,
} from "../lib/contract-withdrawal";

const RATE_MAX = 5;
const RATE_WINDOW_MS = 15 * 60 * 1000;

/**
 * POST /v1/contract-withdrawal
 * Art. 81.a ZZP: accept a unilateral withdrawal notice and email a durable-medium
 * receipt. Does not cancel letters, revoke access, or create Stripe refunds.
 */
export async function handleContractWithdrawal(
  request: Request,
  env: Env,
): Promise<Response> {
  let body: {
    full_name?: string;
    confirmation_email?: string;
    purchase_email?: string;
    order_reference?: string;
    confirm_withdrawal?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  if (body.confirm_withdrawal !== true) {
    return jsonResponse(
      {
        status: "error",
        message: "Please confirm that you want to submit the withdrawal notice.",
      },
      400,
    );
  }

  const validationError = validateContractWithdrawalInput(body);
  if (validationError) {
    return jsonResponse({ status: "error", message: validationError }, 400);
  }

  const ip = clientIp(request);
  const bucket = await hashBucketKey(`contract-withdrawal:${ip}`);
  if (await isBucketRateLimited(env, bucket, RATE_MAX, RATE_WINDOW_MS)) {
    return jsonResponse(
      {
        status: "error",
        message: "Too many requests. Please wait a while and try again.",
      },
      429,
    );
  }

  const submittedAt = new Date().toISOString();
  const payload = {
    full_name: body.full_name!.trim(),
    confirmation_email: normalizeWithdrawalEmail(body.confirmation_email!),
    purchase_email: normalizeWithdrawalEmail(body.purchase_email!),
    order_reference: (body.order_reference ?? "").trim(),
    submitted_at: submittedAt,
  };

  const receipt = buildContractWithdrawalReceipt(payload);
  const ops = buildContractWithdrawalOpsNotice(payload);

  const receiptSend = await sendViaResend(env, {
    to: payload.confirmation_email,
    subject: receipt.subject,
    html: receipt.html,
    text: receipt.text,
  });
  if (!receiptSend.ok) {
    return jsonResponse(
      {
        status: "error",
        message: "We could not send the confirmation email. Please try again.",
      },
      500,
    );
  }

  await sendViaResend(env, {
    to: SUPPORT_DESTINATION_EMAIL,
    replyTo: payload.confirmation_email,
    subject: ops.subject,
    html: ops.html,
    text: ops.text,
  }).catch(() => undefined);

  await recordAuthAttempt(env, bucket);

  return jsonResponse({
    status: "ok",
    message:
      "We received your withdrawal notice and emailed a confirmation of receipt to you (including the date and time of submission). If the notice is within 14 days of purchase, we refund 100% manually through Stripe (no automatic refund). This step does not by itself wipe letter content, send cancelled letters, or revoke access.",
    submitted_at: submittedAt,
  });
}
