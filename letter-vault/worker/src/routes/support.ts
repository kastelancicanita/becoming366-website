import { sendViaResend } from "../email/resend-client";
import type { Env } from "../env";
import {
  clientIp,
  hashBucketKey,
  isBucketRateLimited,
  recordAuthAttempt,
} from "../lib/rate-limit";
import { jsonResponse } from "../lib/management-response";
import {
  buildSupportEmailHtml,
  buildSupportEmailText,
  buildSupportEmailSubject,
  normalizeSupportEmail,
  SUPPORT_DESTINATION_EMAIL,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_RATE_LIMIT_MAX,
  SUPPORT_RATE_LIMIT_WINDOW_MS,
  validateSupportContactInput,
  type SupportEmailMetadata,
} from "../lib/support-contact";
import { validateVaultSession } from "../db/vault";
import { validateManagementSession } from "../db/management";
import { createClient } from "@supabase/supabase-js";

interface LetterSupportMeta {
  public_letter_id: string | null;
  entitlement_ref: string | null;
  purchaser_email: string | null;
}

function supabase(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("supabase_not_configured");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function fetchLetterSupportMetaById(
  env: Env,
  letterId: string,
): Promise<LetterSupportMeta | null> {
  const { data, error } = await supabase(env)
    .from("letter_vault_letters")
    .select("public_letter_id, entitlement_ref, purchaser_email")
    .eq("id", letterId)
    .maybeSingle();
  if (error || !data) return null;
  return data as LetterSupportMeta;
}

async function fetchLetterSupportMetaByPublicId(
  env: Env,
  publicLetterId: string,
): Promise<LetterSupportMeta | null> {
  const { data, error } = await supabase(env)
    .from("letter_vault_letters")
    .select("public_letter_id, entitlement_ref, purchaser_email")
    .eq("public_letter_id", publicLetterId.toUpperCase())
    .maybeSingle();
  if (error || !data) return null;
  return data as LetterSupportMeta;
}

const VAULT_SESSION_HEADER = "X-Letter-Vault-Session";
const MANAGEMENT_SESSION_HEADER = "X-Letter-Vault-Management-Session";

function genericErrorResponse(): Response {
  return jsonResponse(
    {
      status: "error",
      message: "We couldn't send your message. Please try again later.",
    },
    500,
  );
}

function successResponse(): Response {
  return jsonResponse({
    status: "ok",
    phase: "phase7",
    message: "Message sent.",
  });
}

async function resolveSupportMetadata(
  env: Env,
  request: Request,
  vaultScreen: string | null,
  publicLetterHint: string | null,
): Promise<SupportEmailMetadata> {
  const metadata: SupportEmailMetadata = {
    timestamp: new Date().toISOString(),
    vault_screen: vaultScreen,
    public_letter_id: null,
    entitlement_id: null,
    collection_id: null,
    product_mechanism: null,
    product_type: null,
    purchaser_email: null,
    session_type: "none",
  };

  const mgmtRaw = request.headers.get(MANAGEMENT_SESSION_HEADER)?.trim();
  if (mgmtRaw) {
    const mgmt = await validateManagementSession(env, mgmtRaw);
    if (mgmt) {
      metadata.session_type = "management";
      const letter = await fetchLetterSupportMetaById(env, mgmt.letter_id);
      if (letter) {
        metadata.public_letter_id = letter.public_letter_id;
        metadata.entitlement_id = letter.entitlement_ref;
        metadata.purchaser_email = letter.purchaser_email;
      }
    }
  }

  const vaultRaw = request.headers.get(VAULT_SESSION_HEADER)?.trim();
  if (vaultRaw) {
    const session = await validateVaultSession(env, vaultRaw);
    if (session) {
      if (metadata.session_type === "none") {
        metadata.session_type = "vault";
      }
      metadata.entitlement_id = session.entitlement_id;
      const { fetchEntitlementProduct } = await import("../db/vault");
      const { fetchCollectionForEntitlement } = await import(
        "../db/collection-delivery"
      );
      const row = await fetchEntitlementProduct(env, session.entitlement_id);
      if (row) {
        metadata.product_type = row.product_type;
        metadata.product_mechanism = row.collection_mechanism;
        metadata.purchaser_email = metadata.purchaser_email ?? row.purchaser_email;
      }
      const collection = await fetchCollectionForEntitlement(
        env,
        session.entitlement_id,
      );
      if (collection) {
        metadata.collection_id = collection.id;
      }
      const hint = publicLetterHint?.trim();
      if (hint && !metadata.public_letter_id) {
        const letter = await fetchLetterSupportMetaByPublicId(env, hint);
        if (letter?.entitlement_ref === session.entitlement_id) {
          metadata.public_letter_id = letter.public_letter_id;
        }
      }
    }
  }

  return metadata;
}

/** POST /v1/vault/support/contact — customer support (metadata only; no letter content). */
export async function handleVaultSupportContact(
  request: Request,
  env: Env,
): Promise<Response> {
  let body: {
    customer_email?: string;
    message?: string;
    vault_screen?: string;
    public_letter_id?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ status: "error", message: "Invalid request." }, 400);
  }

  const customerEmail = body.customer_email ?? "";
  const message = body.message ?? "";
  const validationError = validateSupportContactInput(customerEmail, message);
  if (validationError) {
    return jsonResponse({ status: "error", message: validationError }, 400);
  }

  const ip = clientIp(request);
  const bucket = await hashBucketKey(`support:${ip}`);
  if (
    await isBucketRateLimited(
      env,
      bucket,
      SUPPORT_RATE_LIMIT_MAX,
      SUPPORT_RATE_LIMIT_WINDOW_MS,
    )
  ) {
    return jsonResponse(
      {
        status: "error",
        message: "Too many messages. Please wait a while and try again.",
      },
      429,
    );
  }

  const vaultScreen =
    typeof body.vault_screen === "string" && body.vault_screen.trim()
      ? body.vault_screen.trim().slice(0, 64)
      : null;

  const publicHint =
    typeof body.public_letter_id === "string" ? body.public_letter_id : null;

  try {
    const metadata = await resolveSupportMetadata(
      env,
      request,
      vaultScreen,
      publicHint,
    );

    const normalizedEmail = normalizeSupportEmail(customerEmail);
    const subject = buildSupportEmailSubject(metadata);
    const text = buildSupportEmailText(normalizedEmail, message, metadata);
    const html = buildSupportEmailHtml(normalizedEmail, message, metadata);

    const sendResult = await sendViaResend(env, {
      to: SUPPORT_DESTINATION_EMAIL,
      replyTo: normalizedEmail,
      subject,
      html,
      text,
    });

    await recordAuthAttempt(env, bucket);

    if (!sendResult.ok) {
      return genericErrorResponse();
    }

    return successResponse();
  } catch {
    return genericErrorResponse();
  }
}
