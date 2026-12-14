# Production source of truth (Letter Vault + Becoming 366)

**Status:** candidate documentation for branch `cursor/production-consolidated-ea58`.  
**Do not deploy** until an explicit production approval. This doc defines how future releases must avoid lineage splits.

## 1. Worker source of truth

| Item | Value |
|------|--------|
| Repository | `kastelancicanita/becoming366-website` |
| Branch (candidate) | `cursor/production-consolidated-ea58` |
| Worker name | `letter-vault-api-production` |
| Deploy command | From `letter-vault/worker`: `npx wrangler versions upload --env production` then `npx wrangler versions deploy <id>@100% --env production` (or approved equivalent) |
| Required surfaces | Affiliate routes, gift ops, Surprise ops/policy, book/Stripe checkout, vault core |

**Rule:** Never upload a “partial” Worker (gift-only, book-only, affiliate-only). Every production Worker version must pass `production-surface-guard` + affiliate/gift/Surprise unit suites.

**Secrets (names only — values are not stored in git):**

| Secret | Role |
|--------|------|
| `AFFILIATE_PILOT_ENABLED` | Must be exactly `true` for production affiliate pilot (currently **missing** on live — restore on approved deploy) |
| `AFFILIATE_ATTRIBUTION_SECRET` | Attribution signing |
| `LETTER_VAULT_AFFILIATE_ADMIN_TOKEN` | Affiliate admin API |
| `SURPRISE_DELIVERY_ENABLED` | Must be exactly `true` for Surprise (already enabled after 2026-12-14 E2E) |
| `LETTER_VAULT_PRODUCTION_ADMIN_TOKEN` | Production ops |
| Stripe / Supabase / Resend / MailerSend / book secrets | Unchanged by this candidate |

## 2. Pages source of truth

| Item | Value |
|------|--------|
| Build | `node letter-vault/scripts/build-production-pages-isolated.mjs` |
| Output | `dist/` |
| Deploy | `npx wrangler pages deploy dist --project-name=becoming366-website --branch=main --commit-dirty=true` |
| Affiliate overlay | `letter-vault/scripts/production-affiliate-session/board/*` + Pages Functions under `letter-vault/.local/pages-functions` (copied by isolated build) |
| Live restore | Blog/about/shop/404 restored from live becoming366.com so unfinished local edits are not published |

**Rule:** Never deploy Pages from `recover-letter-vault-source` or a Worker-only tree that lacks `letter-vault/app/`, vault-sales, book-sales, or the production affiliate session package.

**Required live paths after Pages deploy:**

- `/letter-vault/` (sales)
- `/letter-vault/app/` (writer UI)
- `/letter-vault/affiliate/` (partner board, terms e)
- `/letter-vault/admin/affiliates.html` (admin board)
- `/shop.html` / shop assets, book CSS/JS, legal pages

## 3. Future release procedure (anti-regression)

1. Branch from the **current consolidated production branch** only (not from a feature-only lineage).
2. Implement the change; keep affiliate + gift + Surprise surfaces intact.
3. Run locally:
   - `npx vitest run tests/production-surface-guard.test.ts`
   - `npx vitest run tests/gift-entitlement.test.ts`
   - `npx vitest run tests/affiliate-production-release.test.ts tests/affiliate-pilot.test.ts`
   - Surprise S5/policy/S3 suite
4. Build Pages with **isolated** script; confirm dist contains affiliate board + app + shop/book assets.
5. Upload Worker as a **new inactive version**; smoke against that version if tooling allows.
6. Deploy Worker @100% only with explicit approval.
7. Deploy Pages only with explicit approval, using the same candidate commit.
8. Post-deploy probes: affiliate HTML 200, `/v1/affiliates/login/request` not `not_found`, gift route present, Surprise precheck `surprise_delivery_enabled` unchanged unless intentionally changed.

## 4. What caused the Dec 2026 regression

Gift-only Worker (`63513f68`, 2026-12-13) was activated on production while built from a book/gift lineage **without** affiliate routes. That replaced the 2026-12-05 affiliate Worker. Pages affiliate boards were never on the live custom domain package used for later CSS deploys.

**Prevention:** the surface guard test + this SoT + “no partial Worker uploads” rule.

## 5. Migrations

Affiliate migrations `028`–`032` already exist in-repo. **Do not re-run** them as part of restore. Use read-only preflight (`migrations/preflight/production_affiliate_readonly.sql`) only to confirm tables/data still exist.
