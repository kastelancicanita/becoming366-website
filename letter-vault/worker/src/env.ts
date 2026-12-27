/**
 * Worker environment bindings.
 * Secrets are set via `wrangler secret put` or `.dev.vars` (gitignored).
 */
export interface Env {
  VAULT_ENV: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /** Server-side master key (KEK) — never expose to clients. Set via wrangler secret. */
  LETTER_VAULT_MASTER_KEY_V1?: string;
  /** Staging-only: admin token for issuing dummy entitlements + access-code HMAC pepper. */
  LETTER_VAULT_STAGING_ADMIN_TOKEN?: string;
  /** Production: HMAC pepper for access codes (never copy from staging). */
  LETTER_VAULT_ACCESS_PEPPER?: string;
  /** Production: admin token for ops routes (issue/revoke internal test). */
  LETTER_VAULT_PRODUCTION_ADMIN_TOKEN?: string;
  /** Resend API key — Cloudflare secret only. Letter Vault mail uses this key. */
  RESEND_API_KEY?: string;
  /**
   * Separate Resend API key for shop download mail only.
   * When this is missing or blank, shop mail falls back to RESEND_API_KEY.
   */
  RESEND_SHOP_API_KEY?: string;
  /** Resend webhook signing secret (whsec_...) — Cloudflare secret only. */
  RESEND_WEBHOOK_SECRET?: string;
  /** MailerSend API token — Surprise recipient delivery only (S2+ routing). */
  MAILERSEND_API_TOKEN?: string;
  /** Verified MailerSend from email for Surprise delivery (domain must be verified in MailerSend). */
  MAILERSEND_SURPRISE_FROM_EMAIL?: string;
  /** Optional display name paired with MAILERSEND_SURPRISE_FROM_EMAIL. */
  MAILERSEND_SURPRISE_FROM_NAME?: string;
  /** MailerSend webhook signing secret (per-webhook secret from MailerSend dashboard). */
  MAILERSEND_WEBHOOK_SECRET?: string;
  /**
   * Stripe webhook signing secret (whsec_...). Cloudflare secret only. Never log.
   * Staging uses the test-mode endpoint secret. Production uses the live endpoint secret.
   */
  STRIPE_WEBHOOK_SECRET?: string;
  /**
   * Stripe secret key for Checkout Session creation and retrieval.
   * Staging and development require sk_test_ or rk_test_. Production requires sk_live_ or rk_live_.
   * Never log. Fixture values in tests are not real keys.
   */
  STRIPE_SECRET_KEY?: string;
  /**
   * Stripe Price IDs for the locked packages. One set per worker environment.
   * Staging uses test-mode price_ IDs. Production uses live-mode price_ IDs.
   * Development tests use local fixture IDs, which staging and production reject.
   * Public Checkout requires SINGLE and FREE_COLLECTION. Birthday slots are optional
   * until their live/test prices exist. The browser never sends these. Do not commit values.
   */
  STRIPE_PRICE_SINGLE?: string;
  STRIPE_PRICE_FREE_COLLECTION?: string;
  STRIPE_PRICE_FIXED_MILESTONES?: string;
  STRIPE_PRICE_RECURRING?: string;
  /**
   * Production Surprise unlock (S5). Must be exactly "true" to enable; missing/malformed = OFF.
   * Do not set in production until launch gate is complete.
   */
  SURPRISE_DELIVERY_ENABLED?: string;
  /**
   * Live book Stripe price id (production secret). Sandbox id may appear in
   * development/staging vars only. Public book sales stay off until
   * BOOK_SALES_ENABLED is exactly "true".
   */
  STRIPE_PRICE_BOOK_LIFE?: string;
  /**
   * Public book sales. Missing or any value other than "true" keeps production checkout off.
   */
  BOOK_SALES_ENABLED?: string;
  /** Retired private-purchase gate. Ignored. Kept so an old secret name stays unused. */
  BOOK_PURCHASE_REVIEW_TOKEN?: string;
  /**
   * HMAC secret for book download links. Optional in test mode, where the
   * link can be signed with the sandbox Stripe secret. Never a public value.
   */
  BOOK_DOWNLOAD_SECRET?: string;
  /** Private book PDF. Not a Pages asset. */
  BOOK_PDF?: {
    get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  };
  /**
   * Return address for the book Checkout only. When set, Letter Vault links stay
   * on LETTER_VAULT_UI_BASE_URL.
   */
  BOOK_UI_BASE_URL?: string;
  /**
   * Affiliate pilot. Must be exactly "true". Takes effect in staging,
   * development, and production. Missing or any other value keeps Checkout unchanged.
   * Leave unset in production until activation is separately approved.
   */
  AFFILIATE_PILOT_ENABLED?: string;
  /** HMAC secret for signed referral tokens. Never commit a real value. */
  AFFILIATE_ATTRIBUTION_SECRET?: string;
  /**
   * Affiliate admin routes only. Never an access-code pepper, session secret,
   * or substitute for LETTER_VAULT_STAGING_ADMIN_TOKEN.
   */
  LETTER_VAULT_AFFILIATE_ADMIN_TOKEN?: string;
  /** Staging preview UI base for management magic-link redirects (no trailing slash). */
  LETTER_VAULT_UI_BASE_URL?: string;
  /**
   * Retention cleanup job. Must be exactly "true" to run daily purge sweeps.
   * Default OFF — enable only after staging verification.
   */
  RETENTION_CLEANUP_ENABLED?: string;
  /**
   * Ops alert emails to hello@becoming366.com. Default ON in staging/production.
   * Set "false" to disable automated operational alerts.
   */
  OPS_ALERTS_ENABLED?: string;
}

export type VaultEnvironment = "development" | "staging" | "production";

export function getVaultEnvironment(env: Env): VaultEnvironment {
  const value = env.VAULT_ENV?.toLowerCase();
  if (value === "staging") return "staging";
  if (value === "production") return "production";
  return "development";
}

export function hasSupabaseConfig(env: Env): boolean {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}
