# Affiliate restore plan (preserve gift, Surprise, book, shop)

**No production deploy until separate approval.**  
**Authoritative playbook:** `COORDINATED-PRODUCTION-RESTORE.md` (Worker + Pages in one window, probes, rollback).  
**SoT after success:** `PRODUCTION-SOURCE-OF-TRUTH.md` — consolidated lineage becomes permanent; regression gates are **mandatory**.

Goal: restore the Dec 5 affiliate programme onto one consolidated Worker + Pages package without re-running migrations `028`–`032` and without touching Stripe, cron, letters, or user data — while **keeping gift and Surprise active**.

## Preconditions (read-only checks before approve)

1. Run the **single** unified query `migrations/preflight/production_affiliate_readonly.sql` in **production** Supabase SQL Editor.  
   Expect all affiliate tables present (affiliates, login_tokens, sessions, commissions, payouts, terms_acceptances, adjustments, tax_resolutions), payout/tax functions present, RLS enabled, `service_role` grants only (no anon/authenticated table access), and record core LV counts. If required tables/functions are absent → STOP (do not invent or replay migrations).
2. Confirm secret **names** still exist: `AFFILIATE_ATTRIBUTION_SECRET`, `LETTER_VAULT_AFFILIATE_ADMIN_TOKEN`.  
   Re-checked 2026-12-14 via `wrangler secret list --env production` (names only): both present.  
   Also present: `SURPRISE_DELIVERY_ENABLED`, Stripe/book/MailerSend/Resend/Supabase secrets.  
   **Missing:** `AFFILIATE_PILOT_ENABLED` — must be set to exactly `true` during approved restore only.
3. Confirm live flags to preserve: `SURPRISE_DELIVERY_ENABLED` stays `true`. Book/Stripe secrets unchanged.
4. Candidate branch `cursor/production-consolidated-ea58` green on the **mandatory** suites (surface-guard, affiliate, gift, Surprise, book) + isolated Pages build. Failures **block** deploy.

## Restore steps

Follow `COORDINATED-PRODUCTION-RESTORE.md` §§0–2 exactly (capture rollback IDs → mandatory tests → Worker upload/pilot secret/100% → Worker probes → Pages build/deploy → Pages/E2E probes → declare SoT).

### Dist must contain

- `letter-vault/affiliate/index.html` + `terms.html` (terms e)
- `letter-vault/admin/affiliates.html`
- `letter-vault/app/index.html` with `vault.css?v=20261214a`
- shop/book assets, privacy/cookie affiliate copy

### Must remain active after restore

Affiliate (pilot on) + gift ops + Surprise (`SURPRISE_DELIVERY_ENABLED=true`) + book/LV/shop + existing config/secrets/user data.

## Explicit non-goals

- No migration replay for `028`–`032`
- No Stripe/price/cron/secret rotation (except setting missing `AFFILIATE_PILOT_ENABLED` when approved)
- No redevelopment of affiliate, gift, or Surprise
- No deploy from `recover-letter-vault-source` or gift-only trees
- No production action without separate approval

## Rollback

See `COORDINATED-PRODUCTION-RESTORE.md` §4.

| Surface | Known-good rollback (2026-12-14) |
|---------|----------------------------------|
| Worker | `3089bc35-b203-4160-84af-4c879a446c94` |
| Pages | deployment `4780bcca` |
