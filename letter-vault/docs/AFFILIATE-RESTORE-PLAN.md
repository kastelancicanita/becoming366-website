# Affiliate restore plan (preserve gift, Surprise, book, shop)

**No production deploy until separate approval.**  
Goal: restore the Dec 5 affiliate programme onto one consolidated Worker + Pages package without re-running migrations `028`–`032` and without touching Stripe, cron, letters, or user data.

## Preconditions (read-only checks before approve)

1. Run `migrations/preflight/production_affiliate_readonly.sql` in **production** Supabase SQL Editor.  
   Expect affiliate tables present (`letter_vault_affiliates`, commissions, payouts, terms, …). If absent → STOP (data/schema investigation; do not invent migrations).  
   **Note (2026-12-14):** this agent environment has no production Supabase credentials; table presence must be confirmed in the SQL Editor before deploy approval.
2. Confirm secret **names** still exist: `AFFILIATE_ATTRIBUTION_SECRET`, `LETTER_VAULT_AFFILIATE_ADMIN_TOKEN`.  
   Re-checked 2026-12-14 via `wrangler secret list --env production` (names only): both present.  
   Also present: `SURPRISE_DELIVERY_ENABLED`, Stripe/book/MailerSend/Resend/Supabase secrets.  
   **Missing:** `AFFILIATE_PILOT_ENABLED` — must be set to exactly `true` during approved restore (prefer `versions secret put` on the new inactive Worker version).
3. Confirm live flags to preserve: `SURPRISE_DELIVERY_ENABLED` secret name present (do not clear). Book/Stripe secrets unchanged.
4. Candidate branch `cursor/production-consolidated-ea58` green on local surface-guard + affiliate + gift + Surprise + book unit tests + isolated Pages build.

## Restore steps (approved deploy window only)

### A. Worker (single binary)

1. From `letter-vault/worker` on the consolidated branch:  
   `npx wrangler versions upload --env production --message "Restore consolidated affiliate+gift+surprise Worker"`
2. Optional: `versions secret put AFFILIATE_PILOT_ENABLED` with value `true` onto that new version (do not change other secrets).
3. Confirm `SURPRISE_DELIVERY_ENABLED` still `true` on that version (secret list / precheck after deploy).
4. `npx wrangler versions deploy <newVersion>@100% --env production --message "…"`  
5. Probes (must pass):
   - `POST /v1/affiliates/login/request` → **not** `not_found` (expect validation/auth error body)
   - `POST /v1/production/ops/issue-gift-entitlement` → **401/403** without admin (route exists)
   - Surprise precheck → `surprise_delivery_enabled: true`
   - `/v1/health` → ok

### B. Pages (single package)

1. `node letter-vault/scripts/build-production-pages-isolated.mjs`  
   (overlays production affiliate board terms **e** + Pages Functions; restores blog/shop from live)
2. Dist must contain:
   - `letter-vault/affiliate/index.html` + `terms.html` (terms e)
   - `letter-vault/admin/affiliates.html`
   - `letter-vault/app/index.html` with `vault.css?v=20261214a`
   - shop/book assets
3. Deploy:  
   `npx wrangler pages deploy dist --project-name=becoming366-website --branch=main --commit-dirty=true`
4. Probes: partner + admin boards **200**; CSS charcoal still present; shop/LV sales **200**.

### C. Functional smoke (no user-letter damage)

1. Affiliate admin list (admin token) — partners still listed if DB preserved.
2. Partner magic-link login on production board (one internal test partner only).
3. Gift issue path unchanged (admin gift script, no extra gifts unless requested).
4. Surprise UI available (`surprise_delivery_email_available`).

## Explicit non-goals

- No migration replay for `028`–`032`
- No Stripe/price/cron/secret rotation (except setting missing `AFFILIATE_PILOT_ENABLED` when approved)
- No redevelopment of affiliate, gift, or Surprise
- No deploy from `recover-letter-vault-source` or gift-only trees

## Rollback

If affiliate probes fail after Worker deploy: redeploy previous known-good Worker version ID at 100% (gift+Surprise version `3089bc35…` or last approved), then diagnose. Pages: redeploy previous Pages deployment ID from Cloudflare dashboard / wrangler list.
