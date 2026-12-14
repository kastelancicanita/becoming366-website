# Coordinated production restore (Worker + Pages)

**Status:** ready for a **separate explicit approval** only.  
**Branch / commit SoT candidate:** `cursor/production-consolidated-ea58`  
**Goal:** one window restores affiliate + keeps gift + Surprise + book + LV + shop active; no DB/migration/Stripe/cron/secret churn (except set missing `AFFILIATE_PILOT_ENABLED=true`).

After this restore succeeds, **this consolidated lineage becomes the permanent production source of truth**. Future production releases must branch from it (or its successor merge), never from gift-only / book-only / affiliate-only trees. See `PRODUCTION-SOURCE-OF-TRUTH.md`.

---

## 0. Capture rollback targets (before any upload)

Record these IDs at the start of the approved window (re-check with wrangler; values below were live as of 2026-12-14 Europe/Zagreb):

| Surface | Current production (rollback target) |
|---------|--------------------------------------|
| Worker @100% | `3089bc35-b203-4160-84af-4c879a446c94` — message *Enable SURPRISE_DELIVERY_ENABLED for S5 launch* |
| Pages production | `4780bcca` — `https://4780bcca.becoming366-website.pages.dev` (CSS charcoal deploy; affiliate boards still 404) |

Also note: do **not** clear `SURPRISE_DELIVERY_ENABLED`. Do **not** rotate Stripe/Supabase/Resend/MailerSend/book secrets.

---

## 1. Hard preconditions (all must pass)

### 1a. Database (read-only)

1. Open **production** Supabase SQL Editor (footer must not be staging `syuouuzlkbsmcwsrkkiq`).
2. Run the single query in `migrations/preflight/production_affiliate_readonly.sql`.
3. **GO** only if:
   - all `affiliate_table.*` rows are present (not `absent`);
   - `prepare_payout` / `execute_payout` / `resolve_tax` = `present`;
   - `affiliate_rls.*` = `enabled`;
   - no `anon` / `authenticated` / `PUBLIC` table grants on affiliate tables;
   - `service_role` has expected grants;
   - core purchase/letter/entitlement counts are recorded for post-restore comparison.
4. **NO-GO** → stop. Do not invent or replay migrations `028`–`032`.

### 1b. Mandatory local regression gate (not optional)

From `letter-vault/worker` on the restore commit:

```bash
npx vitest run tests/production-surface-guard.test.ts
npx vitest run tests/gift-entitlement.test.ts
npx vitest run tests/affiliate-production-release.test.ts tests/affiliate-pilot.test.ts
npx vitest run tests/phase8b10-s5-surprise-feature-flag.test.ts tests/phase8b10-surprise-policy.test.ts tests/phase8b10-s3-surprise-safeguards.test.ts
npx vitest run tests/book-checkout.test.ts
```

Then:

```bash
node letter-vault/scripts/build-production-pages-isolated.mjs
```

Dist **must** contain affiliate board (terms **e**), admin board, `vault.css?v=20261214a`, shop/LV assets.

**Any failure blocks deploy.** This is a release gate, not a nicety.

### 1c. Secrets (names only)

Confirm still present: `AFFILIATE_ATTRIBUTION_SECRET`, `LETTER_VAULT_AFFILIATE_ADMIN_TOKEN`, `SURPRISE_DELIVERY_ENABLED`, Stripe/book/MailerSend/Resend/Supabase, `LETTER_VAULT_PRODUCTION_ADMIN_TOKEN`.

Plan to set **only** missing `AFFILIATE_PILOT_ENABLED` = exactly `true` on the new Worker version.

---

## 2. Approved restore sequence (one coordinated window)

### A. Worker (inactive → secret → 100%)

```bash
cd letter-vault/worker
npx wrangler versions upload --env production --message "Restore consolidated affiliate+gift+Surprise+book Worker"
# Note newVersionId from output
npx wrangler versions secret put AFFILIATE_PILOT_ENABLED --env production
# paste: true  (onto the new version when tooling allows version-scoped put;
# otherwise put then immediately confirm Surprise secret still present)
npx wrangler versions deploy <newVersionId>@100% --env production --message "Activate consolidated production SoT"
```

### B. Worker probes (must pass before Pages)

| Probe | Pass criteria |
|-------|----------------|
| `GET /v1/health` | 200, `environment":"production"` |
| `POST /v1/affiliates/login/request` + `{}` | **not** Worker `not_found`; expect validation error body |
| `POST /v1/admin/affiliates` without token | 401/403 (route exists) |
| `POST /v1/production/ops/issue-gift-entitlement` without token | 401/403 |
| `POST /v1/production/ops/trigger-internal-test-surprise-delivery` without token | 401/403 |
| Book `POST /v1/shop/book/checkout` + `{}` | not `not_found` (400/validation OK) |

If any fail → **rollback Worker only** (§4) before touching Pages.

### C. Pages (same commit package)

```bash
node letter-vault/scripts/build-production-pages-isolated.mjs
# verify dist paths listed in AFFILIATE-RESTORE-PLAN.md
# REQUIRED: partner board talks same-origin to /v1/affiliates/* via Pages Functions
cp -r letter-vault/.local/pages-functions ./functions   # Windows: Copy-Item -Recurse
npx wrangler pages deploy dist --project-name=becoming366-website --branch=main --commit-dirty=true
rm -rf ./functions   # do not commit
# record new Pages deployment id; confirm Functions bundle uploaded in wrangler output
```

### D. Pages + end-to-end probes

| URL / check | Pass |
|-------------|------|
| `/letter-vault/affiliate/` | 200, terms **e** label in page |
| `/letter-vault/admin/affiliates` | 200 (extensionless; `.html` may 308) |
| `/letter-vault/app/` | 200, `vault.css?v=20261214a` |
| `/letter-vault/` | 200 |
| `/shop` | 200/3xx OK |
| `POST https://becoming366.com/v1/affiliates/login/request` | JSON `{"ok":true}` (not HTML 404) — proves Pages Functions |
| `GET https://becoming366.com/v1/affiliates/me` | JSON 401 without session (not HTML) |
| Affiliate admin list (admin token) | partners still listed if SQL counts > 0 |
| Surprise ops | still auth-gated; `SURPRISE_DELIVERY_ENABLED` secret still present |
| Gift ops | route still auth-gated (no accidental open) |

### E. Declare SoT

Once probes pass: tag/note the deployed Worker version + Pages deployment + git SHA as **production SoT**. All future production work branches from this lineage. Partial Workers are forbidden.

---

## 3. What must remain active after restore

| Surface | Required state |
|---------|----------------|
| Affiliate pilot | `AFFILIATE_PILOT_ENABLED=true`; partner + admin boards live; terms e |
| Gift | `/v1/production/ops/issue-gift-entitlement` present |
| Surprise | `SURPRISE_DELIVERY_ENABLED=true` unchanged; ops routes present |
| Book / shop / LV | routes + Pages intact |
| Config / secrets / users / letters | unchanged except pilot flag set |

---

## 4. Rollback (on error)

### Worker fails probes

```bash
npx wrangler versions deploy 3089bc35-b203-4160-84af-4c879a446c94@100% --env production --message "Rollback consolidated restore — return gift+Surprise Worker"
```

Re-confirm gift 401, Surprise trigger 401, book checkout not `not_found`, affiliate still 404 (expected on rollback target).

### Pages fails after Worker OK

Redeploy previous production Pages deployment `4780bcca` (Cloudflare dashboard → Pages → becoming366-website → promote/redeploy that deployment, or equivalent wrangler rollback). Affiliate boards return to 404; LV/shop/CSS return to prior package.

### Both fail

Rollback Worker first, then Pages. Do not run migrations. Do not delete affiliate tables.

---

## 5. Explicit non-goals

- No migration replay `028`–`032`
- No Stripe/price/cron/letter/user data changes
- No secret rotation except setting missing `AFFILIATE_PILOT_ENABLED`
- No production action without a separate approval message
