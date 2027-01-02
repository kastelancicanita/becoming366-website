import type { Env } from "./env";
import { affiliateAdminCorsHeaders, affiliatePartnerCorsHeaders, handleCorsPreflight, withCors } from "./lib/cors";
import { runDeliveryScheduler } from "./delivery/scheduler";
import { handleHealth } from "./routes/health";
import {
  handleLetterStatus,
  handleProcessLetter,
  handleSchedulerRun,
  handleSchedulerStatus,
  handleSealScheduledLetter,
  handleSimulateStaleLease,
  handleStagingForceSurpriseDelivery,
  handleStagingBackdateDelivery,
  handleStagingLetterByPublicId,
} from "./routes/delivery";
import {
  handleEmailIdempotencyCheck,
  handleEmailOutboundStatus,
  handleSendSealConfirmation,
} from "./routes/email";
import {
  handleEntitlementConsume,
  handleEntitlementIssue,
  handleEntitlementStatus,
  handleEntitlementVerify,
} from "./routes/entitlements";
import { handleStagingWelcomeIssue } from "./routes/welcome-issue";
import {
  handlePocRoundtrip,
  handlePocSeal,
  handlePocVerify,
} from "./routes/poc";
import {
  handleDeliveryEmailChangeRequest,
  handleDeliveryEmailConfirmGet,
  handleDeliveryEmailConfirmPost,
  handleManagementActivateGet,
  handleManagementActivatePost,
  handleManagementRequest,
  handleManagementLetterCancel,
  handleManagementSessionView,
  handleManagementTestAudit,
  handleManagementTestMintToken,
  handleManagementTestMintDeliveryVerify,
  handleManagementTestNoBodyAccess,
  handleManagementTestTokenStorage,
} from "./routes/management";
import {
  handleAccessRecoveryComplete,
  handleAccessRecoveryPreview,
  handleAccessRecoveryRequest,
} from "./routes/access-recovery";
import {
  handleVaultCollectionCancelRemaining,
  handleVaultCollectionDeliveryEmail,
  handleVaultCollectionInit,
  handleVaultCollectionMilestoneOptions,
  handleVaultCollectionRecipientSetup,
  handleVaultCollectionRecurringPreview,
  handleVaultDeliveryEmailRequest,
  handleVaultEnter,
  handleVaultLetterCancel,
  handleVaultSinglePrepare,
  handleVaultSlotSeal,
  handleVaultSlotUpdate,
  handleVaultState,
  handleVaultUnicodeTest,
} from "./routes/vault";
import {
  handleProductionIssueInternalTestEntitlement,
  handleProductionRevokeInternalTestEntitlement,
  handleProductionSurpriseE2ePrecheck,
} from "./routes/production-entitlements";
import { handleProductionIssueGiftEntitlement } from "./routes/production-gifts";
import {
  handleProductionCloseUndeliverable,
  handleProductionExpeditedPurge,
} from "./routes/production-retention-ops";
import { handleProductionRecipientObjection } from "./routes/production-privacy-ops";
import {
  handleVaultAcceptMinorGuardian,
  handleVaultAcceptPurchaserPolicy,
  handleVaultPrivacyStatus,
} from "./routes/privacy";
import { handleStagingRecipientObjection } from "./routes/staging-privacy-ops";
import { handleStagingOpsTestAlert } from "./routes/staging-ops-alerts";
import {
  handleStagingRetentionBackdatePurgeDue,
  handleStagingRetentionCloseUndeliverable,
  handleStagingRetentionExpeditedPurge,
  handleStagingRetentionLetterSnapshot,
  handleStagingRetentionMarkSentForTest,
  handleStagingRetentionRunCleanup,
} from "./routes/staging-retention-ops";
import {
  handleProductionInternalTestLetterStatus,
  handleProductionTriggerInternalTestSurpriseDelivery,
} from "./routes/production-surprise-ops";
import {
  handleMailerSendWebhook,
  handleResendWebhook,
  handleStagingWebhookSimulate,
} from "./routes/webhooks";
import { handleStripeWebhook } from "./routes/stripe-webhook";
import { handleStripeCheckoutSession } from "./routes/stripe-checkout";
import { handleBookCheckout } from "./routes/book-checkout";
import { handleBookDownload } from "./routes/book-download";
import { handleShopCheckout } from "./routes/shop-checkout";
import { handleShopDownload } from "./routes/shop-download";
import { handleShopProducts } from "./routes/shop-products";
import {
  handleAffiliateChoice,
  handleAffiliateLoginConsume,
  handleAffiliateLoginRequest,
  handleAffiliateLogout,
  handleAffiliateMe,
  handleAffiliateTermsAccept,
} from "./routes/affiliates";
import {
  handleAffiliateAdminCreate,
  handleAffiliateAdminList,
  handleAffiliateAdminPayout,
  handleAffiliateAdminPayoutExecute,
  handleAffiliateAdminPayoutRelease,
  handleAffiliateAdminStatus,
} from "./routes/affiliate-admin";
import { handleContractWithdrawal } from "./routes/contract-withdrawal";
import { isCronSchedulerEnvironment } from "./lib/cron-scheduler-env";
import { runRetentionCleanupJob } from "./retention/cleanup";

function notFound(): Response {
  return Response.json(
    { error: "not_found", service: "letter-vault-api" },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

function withExactCors(
  response: Response,
  request: Request,
  headersFor: (request: Request) => Record<string, string> | null,
): Response {
  const extra = headersFor(request);
  if (!extra) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function withAffiliateAdminCors(response: Response, request: Request): Response {
  return withExactCors(response, request, affiliateAdminCorsHeaders);
}

function withAffiliatePartnerCors(response: Response, request: Request): Response {
  return withExactCors(response, request, affiliatePartnerCorsHeaders);
}

const AFFILIATE_PARTNER_PATHS = new Set([
  "/v1/affiliates/login/request",
  "/v1/affiliates/login/consume",
  "/v1/affiliates/me",
  "/v1/affiliates/terms",
]);

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (
      request.method === "OPTIONS" &&
      (pathname === "/v1/admin/affiliates" ||
        pathname === "/v1/admin/affiliates/payouts" ||
        pathname === "/v1/admin/affiliates/payouts/execute" ||
        pathname === "/v1/admin/affiliates/payouts/release" ||
        pathname === "/v1/admin/affiliates/status")
    ) {
      const headers = affiliateAdminCorsHeaders(request);
      return new Response(null, { status: 204, headers: headers ?? { Vary: "Origin" } });
    }
    if (request.method === "OPTIONS" && AFFILIATE_PARTNER_PATHS.has(pathname)) {
      const headers = affiliatePartnerCorsHeaders(request);
      return new Response(null, { status: 204, headers: headers ?? { Vary: "Origin" } });
    }

    const preflight = handleCorsPreflight(request);
    if (preflight) return preflight;

    const isVaultPath =
      pathname.startsWith("/v1/vault/") ||
      pathname.startsWith("/v1/staging/management/");

    async function respond(handler: Promise<Response>): Promise<Response> {
      const response = await handler;
      return isVaultPath ? withCors(response, request) : response;
    }

    if (request.method === "GET" && pathname === "/v1/health") {
      return handleHealth(env);
    }

    if (
      pathname === "/v1/production/ops/issue-internal-test-entitlement" &&
      request.method === "POST"
    ) {
      return handleProductionIssueInternalTestEntitlement(request, env);
    }
    if (
      pathname === "/v1/production/ops/issue-gift-entitlement" &&
      request.method === "POST"
    ) {
      return handleProductionIssueGiftEntitlement(request, env);
    }
    if (
      pathname === "/v1/production/ops/revoke-internal-test-entitlement" &&
      request.method === "POST"
    ) {
      return handleProductionRevokeInternalTestEntitlement(request, env);
    }
    if (
      pathname === "/v1/production/ops/surprise-e2e-precheck" &&
      request.method === "GET"
    ) {
      return handleProductionSurpriseE2ePrecheck(request, env);
    }
    if (
      pathname === "/v1/production/ops/internal-test-letter-status" &&
      request.method === "GET"
    ) {
      return handleProductionInternalTestLetterStatus(request, env);
    }
    if (
      pathname === "/v1/production/ops/trigger-internal-test-surprise-delivery" &&
      request.method === "POST"
    ) {
      return handleProductionTriggerInternalTestSurpriseDelivery(request, env);
    }
    if (
      pathname === "/v1/production/ops/privacy/expedited-purge" &&
      request.method === "POST"
    ) {
      return handleProductionExpeditedPurge(request, env);
    }
    if (
      pathname === "/v1/production/ops/letters/close-undeliverable" &&
      request.method === "POST"
    ) {
      return handleProductionCloseUndeliverable(request, env);
    }
    if (
      pathname === "/v1/production/ops/privacy/recipient-objection" &&
      request.method === "POST"
    ) {
      return handleProductionRecipientObjection(request, env);
    }

    if (pathname === "/v1/webhooks/resend" && request.method === "POST") {
      return handleResendWebhook(request, env);
    }

    if (pathname === "/v1/webhooks/mailersend" && request.method === "POST") {
      return handleMailerSendWebhook(request, env);
    }

    if (pathname === "/v1/webhooks/stripe" && request.method === "POST") {
      return handleStripeWebhook(request, env);
    }

    if (pathname === "/v1/checkout/session" && request.method === "POST") {
      return withCors(await handleStripeCheckoutSession(request, env), request);
    }
    if (pathname === "/v1/shop/products" && request.method === "GET") {
      return withCors(await handleShopProducts(env), request);
    }
    if (pathname === "/v1/shop/checkout" && request.method === "POST") {
      return withCors(await handleShopCheckout(request, env), request);
    }
    if (pathname === "/v1/shop/download" && request.method === "GET") {
      return withCors(await handleShopDownload(request, env), request);
    }
    if (pathname === "/v1/shop/book/checkout" && request.method === "POST") {
      return withCors(await handleBookCheckout(request, env), request);
    }
    if (pathname === "/v1/shop/book/download" && request.method === "GET") {
      return withCors(await handleBookDownload(request, env), request);
    }
    if (pathname === "/v1/affiliates/choice" && request.method === "POST") {
      return withCors(await handleAffiliateChoice(request, env), request);
    }
    if (pathname === "/v1/affiliates/login/request" && request.method === "POST") {
      return withAffiliatePartnerCors(await handleAffiliateLoginRequest(request, env), request);
    }
    if (pathname === "/v1/affiliates/login/consume" && request.method === "GET") {
      return withAffiliatePartnerCors(await handleAffiliateLoginConsume(request, env), request);
    }
    if (pathname === "/v1/affiliates/me" && request.method === "GET") {
      return withAffiliatePartnerCors(await handleAffiliateMe(request, env), request);
    }
    if (pathname === "/v1/affiliates/terms" && request.method === "POST") {
      return withAffiliatePartnerCors(await handleAffiliateTermsAccept(request, env), request);
    }
    if (pathname === "/v1/affiliates/logout" && request.method === "POST") {
      return handleAffiliateLogout(request, env);
    }
    if (pathname === "/v1/admin/affiliates" && request.method === "POST") {
      return withAffiliateAdminCors(await handleAffiliateAdminCreate(request, env), request);
    }
    if (pathname === "/v1/admin/affiliates" && request.method === "GET") {
      return withAffiliateAdminCors(await handleAffiliateAdminList(request, env), request);
    }
    if (pathname === "/v1/admin/affiliates/status" && request.method === "POST") {
      return withAffiliateAdminCors(await handleAffiliateAdminStatus(request, env), request);
    }
    if (pathname === "/v1/admin/affiliates/payouts" && request.method === "POST") {
      return withAffiliateAdminCors(await handleAffiliateAdminPayout(request, env), request);
    }
    if (pathname === "/v1/admin/affiliates/payouts/execute" && request.method === "POST") {
      return withAffiliateAdminCors(await handleAffiliateAdminPayoutExecute(request, env), request);
    }
    if (pathname === "/v1/admin/affiliates/payouts/release" && request.method === "POST") {
      return withAffiliateAdminCors(await handleAffiliateAdminPayoutRelease(request, env), request);
    }
    if (pathname === "/v1/contract-withdrawal" && request.method === "POST") {
      return withCors(await handleContractWithdrawal(request, env), request);
    }

    if (pathname === "/v1/staging/poc/roundtrip" && request.method === "POST") {
      return handlePocRoundtrip(request, env);
    }
    if (pathname === "/v1/staging/poc/seal" && request.method === "POST") {
      return handlePocSeal(request, env);
    }
    const verifyMatch = pathname.match(
      /^\/v1\/staging\/poc\/verify\/([0-9a-f-]{36})$/,
    );
    if (verifyMatch && request.method === "GET") {
      return handlePocVerify(env, verifyMatch[1]);
    }

    if (pathname === "/v1/staging/entitlements/issue" && request.method === "POST") {
      return handleEntitlementIssue(request, env);
    }
    if (
      pathname === "/v1/staging/entitlements/issue-welcome" &&
      request.method === "POST"
    ) {
      return handleStagingWelcomeIssue(request, env);
    }
    if (pathname === "/v1/staging/entitlements/verify" && request.method === "POST") {
      return handleEntitlementVerify(request, env);
    }
    if (pathname === "/v1/staging/entitlements/consume" && request.method === "POST") {
      return handleEntitlementConsume(request, env);
    }
    const entitlementStatusMatch = pathname.match(
      /^\/v1\/staging\/entitlements\/status\/([0-9a-f-]{36})$/,
    );
    if (entitlementStatusMatch && request.method === "GET") {
      return handleEntitlementStatus(request, env, entitlementStatusMatch[1]);
    }

    if (
      pathname === "/v1/staging/email/send-confirmation" &&
      request.method === "POST"
    ) {
      return handleSendSealConfirmation(request, env);
    }
    const emailStatusMatch = pathname.match(
      /^\/v1\/staging\/email\/status\/([0-9a-f-]{36})$/,
    );
    if (emailStatusMatch && request.method === "GET") {
      return handleEmailOutboundStatus(request, env, emailStatusMatch[1]);
    }
    if (
      pathname === "/v1/staging/email/idempotency-check" &&
      request.method === "GET"
    ) {
      return handleEmailIdempotencyCheck(request, env);
    }
    if (
      pathname === "/v1/staging/webhooks/simulate" &&
      request.method === "POST"
    ) {
      return handleStagingWebhookSimulate(request, env);
    }

    // Phase 5 — scheduled delivery (staging dummy data)
    if (
      pathname === "/v1/staging/letters/seal-scheduled" &&
      request.method === "POST"
    ) {
      return handleSealScheduledLetter(request, env);
    }
    if (
      pathname === "/v1/staging/scheduler/run" &&
      request.method === "POST"
    ) {
      return handleSchedulerRun(request, env);
    }
    if (
      pathname === "/v1/staging/scheduler/status" &&
      request.method === "GET"
    ) {
      return handleSchedulerStatus(request, env);
    }
    if (
      pathname === "/v1/staging/surprise/force-set-delivery" &&
      request.method === "POST"
    ) {
      return handleStagingForceSurpriseDelivery(request, env);
    }
    if (
      pathname === "/v1/staging/letters/backdate-delivery" &&
      request.method === "POST"
    ) {
      return handleStagingBackdateDelivery(request, env);
    }
    if (
      pathname === "/v1/staging/letters/by-public-id" &&
      request.method === "GET"
    ) {
      return handleStagingLetterByPublicId(request, env);
    }
    const letterStatusMatch = pathname.match(
      /^\/v1\/staging\/letters\/status\/([0-9a-f-]{36})$/,
    );
    if (letterStatusMatch && request.method === "GET") {
      return handleLetterStatus(request, env, letterStatusMatch[1]);
    }
    const processMatch = pathname.match(
      /^\/v1\/staging\/letters\/process\/([0-9a-f-]{36})$/,
    );
    if (processMatch && request.method === "POST") {
      return handleProcessLetter(request, env, processMatch[1]);
    }
    const staleMatch = pathname.match(
      /^\/v1\/staging\/letters\/simulate-stale\/([0-9a-f-]{36})$/,
    );
    if (staleMatch && request.method === "POST") {
      return handleSimulateStaleLease(request, env, staleMatch[1]);
    }

    if (
      pathname === "/v1/staging/ops/test-alert" &&
      request.method === "POST"
    ) {
      return handleStagingOpsTestAlert(request, env);
    }
    if (
      pathname === "/v1/staging/retention/run-cleanup" &&
      request.method === "POST"
    ) {
      return handleStagingRetentionRunCleanup(request, env);
    }
    if (
      pathname === "/v1/staging/retention/backdate-purge-due" &&
      request.method === "POST"
    ) {
      return handleStagingRetentionBackdatePurgeDue(request, env);
    }
    if (
      pathname === "/v1/staging/retention/mark-sent-for-test" &&
      request.method === "POST"
    ) {
      return handleStagingRetentionMarkSentForTest(request, env);
    }
    if (
      pathname === "/v1/staging/retention/expedited-purge" &&
      request.method === "POST"
    ) {
      return handleStagingRetentionExpeditedPurge(request, env);
    }
    if (
      pathname === "/v1/staging/retention/close-undeliverable" &&
      request.method === "POST"
    ) {
      return handleStagingRetentionCloseUndeliverable(request, env);
    }
    if (
      pathname === "/v1/staging/retention/letter-snapshot" &&
      request.method === "GET"
    ) {
      return handleStagingRetentionLetterSnapshot(request, env);
    }

    // Phase 6 — management access + delivery email updates (staging dummy data)
    if (
      pathname === "/v1/staging/management/request" &&
      request.method === "POST"
    ) {
      return respond(handleManagementRequest(request, env));
    }
    if (
      pathname === "/v1/staging/management/activate" &&
      request.method === "POST"
    ) {
      return respond(handleManagementActivatePost(request, env));
    }
    if (
      pathname === "/v1/staging/management/activate" &&
      request.method === "GET"
    ) {
      return respond(handleManagementActivateGet(request, env));
    }
    if (
      pathname === "/v1/staging/management/session" &&
      request.method === "GET"
    ) {
      return respond(handleManagementSessionView(request, env));
    }
    if (
      pathname === "/v1/staging/management/letters/cancel" &&
      request.method === "POST"
    ) {
      return respond(handleManagementLetterCancel(request, env));
    }
    if (
      pathname === "/v1/staging/management/delivery-email/request" &&
      request.method === "POST"
    ) {
      return respond(handleDeliveryEmailChangeRequest(request, env));
    }
    if (
      pathname === "/v1/staging/management/delivery-email/confirm" &&
      request.method === "POST"
    ) {
      return respond(handleDeliveryEmailConfirmPost(request, env));
    }
    if (
      pathname === "/v1/staging/management/delivery-email/confirm" &&
      request.method === "GET"
    ) {
      return respond(handleDeliveryEmailConfirmGet(request, env));
    }
    if (
      pathname === "/v1/staging/management/test/mint-token" &&
      request.method === "POST"
    ) {
      return handleManagementTestMintToken(request, env);
    }
    if (
      pathname === "/v1/staging/management/test/mint-delivery-verify" &&
      request.method === "POST"
    ) {
      return handleManagementTestMintDeliveryVerify(request, env);
    }
    const mgmtTokenStorageMatch = pathname.match(
      /^\/v1\/staging\/management\/test\/token-storage\/([0-9a-f-]{36})$/,
    );
    if (mgmtTokenStorageMatch && request.method === "GET") {
      return handleManagementTestTokenStorage(
        request,
        env,
        mgmtTokenStorageMatch[1],
      );
    }
    const mgmtAuditMatch = pathname.match(
      /^\/v1\/staging\/management\/test\/audit\/([0-9a-f-]{36})$/,
    );
    if (mgmtAuditMatch && request.method === "GET") {
      return handleManagementTestAudit(request, env, mgmtAuditMatch[1]);
    }
    const mgmtNoBodyMatch = pathname.match(
      /^\/v1\/staging\/management\/test\/no-body\/([0-9a-f-]{36})$/,
    );
    if (mgmtNoBodyMatch && request.method === "GET") {
      return handleManagementTestNoBodyAccess(
        request,
        env,
        mgmtNoBodyMatch[1],
      );
    }

    // Phase 7 — customer vault API (staging dummy data)
    if (pathname === "/v1/vault/enter" && request.method === "POST") {
      return respond(handleVaultEnter(request, env));
    }
    if (
      pathname === "/v1/vault/access-recovery/request" &&
      request.method === "POST"
    ) {
      return respond(handleAccessRecoveryRequest(request, env));
    }
    if (
      pathname === "/v1/vault/access-recovery/preview" &&
      request.method === "POST"
    ) {
      return respond(handleAccessRecoveryPreview(request, env));
    }
    if (
      pathname === "/v1/vault/access-recovery/complete" &&
      request.method === "POST"
    ) {
      return respond(handleAccessRecoveryComplete(request, env));
    }
    if (pathname === "/v1/vault/state" && request.method === "GET") {
      return respond(handleVaultState(request, env));
    }
    if (pathname === "/v1/vault/collection/init" && request.method === "POST") {
      return respond(handleVaultCollectionInit(request, env));
    }
    if (
      pathname === "/v1/vault/collection/milestone-options" &&
      request.method === "POST"
    ) {
      return respond(handleVaultCollectionMilestoneOptions(request, env));
    }
    if (
      pathname === "/v1/vault/collection/recurring-preview" &&
      request.method === "POST"
    ) {
      return respond(handleVaultCollectionRecurringPreview(request, env));
    }
    if (
      pathname === "/v1/vault/collection/recipient-setup" &&
      request.method === "POST"
    ) {
      return respond(handleVaultCollectionRecipientSetup(request, env));
    }
    if (
      pathname === "/v1/vault/collection/delivery-email" &&
      request.method === "POST"
    ) {
      return respond(handleVaultCollectionDeliveryEmail(request, env));
    }
    if (
      pathname === "/v1/vault/collection/cancel-remaining" &&
      request.method === "POST"
    ) {
      return respond(handleVaultCollectionCancelRemaining(request, env));
    }
    if (pathname === "/v1/vault/letters/cancel" && request.method === "POST") {
      return respond(handleVaultLetterCancel(request, env));
    }
    if (pathname === "/v1/vault/single/prepare" && request.method === "POST") {
      return respond(handleVaultSinglePrepare(request, env));
    }
    if (
      pathname === "/v1/vault/delivery-email" &&
      request.method === "POST"
    ) {
      return respond(handleVaultDeliveryEmailRequest(request, env));
    }
    if (pathname === "/v1/vault/unicode-test" && request.method === "POST") {
      return respond(handleVaultUnicodeTest(request, env));
    }
    if (pathname === "/v1/vault/support/contact" && request.method === "POST") {
      const { handleVaultSupportContact } = await import("./routes/support");
      return respond(handleVaultSupportContact(request, env));
    }
    if (pathname === "/v1/vault/privacy/status" && request.method === "GET") {
      return respond(handleVaultPrivacyStatus(request, env));
    }
    if (
      pathname === "/v1/vault/privacy/accept-purchaser-policy" &&
      request.method === "POST"
    ) {
      return respond(handleVaultAcceptPurchaserPolicy(request, env));
    }
    if (
      pathname === "/v1/vault/privacy/accept-minor-guardian" &&
      request.method === "POST"
    ) {
      return respond(handleVaultAcceptMinorGuardian(request, env));
    }
    if (
      pathname === "/v1/staging/ops/privacy/recipient-objection" &&
      request.method === "POST"
    ) {
      return handleStagingRecipientObjection(request, env);
    }
    const vaultSlotMatch = pathname.match(
      /^\/v1\/vault\/slots\/([0-9a-f-]{36})$/,
    );
    if (vaultSlotMatch && request.method === "PATCH") {
      return respond(handleVaultSlotUpdate(request, env, vaultSlotMatch[1]));
    }
    const vaultSealMatch = pathname.match(
      /^\/v1\/vault\/slots\/([0-9a-f-]{36})\/seal$/,
    );
    if (vaultSealMatch && request.method === "POST") {
      return respond(handleVaultSlotSeal(request, env, vaultSealMatch[1]));
    }

    return notFound();
  },

  async scheduled(
    event: ScheduledEvent,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (!isCronSchedulerEnvironment(env)) return;
    if (event.cron === "0 4 * * *") {
      ctx.waitUntil(runRetentionCleanupJob(env, "cron"));
      return;
    }
    ctx.waitUntil(runDeliveryScheduler(env, "cron"));
  },
};

export default worker;
