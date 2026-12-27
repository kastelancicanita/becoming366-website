# Production source of truth (Letter Vault + Becoming 366)

**Status:** **ACTIVE production source of truth** (approved restore 2026-12-14, Europe/Zagreb).  
**Live git SHA (restore base):** `3aa86badf72f638a8ae1beb14c06508f3b2ec423` on `cursor/production-consolidated-ea58`  
**Live Worker:** secret-change version on consolidated upload `81a24453-e656-4360-8f3e-645bab821bb1` (then `AFFILIATE_PILOT_ENABLED`)  
**Live Pages:** `de1ca79c` (affiliate boards + Pages Functions proxy)

## Permanent SoT rule

1. **This consolidated lineage is the permanent production source of truth** for both the Worker and the Pages package.
2. Every future production change **must** branch from that SoT (or from a successor commit that already includes affiliate + gift + Surprise + book + LV).
3. **Partial Workers are forbidden** (gift-only, book-only, affiliate-only, Surprise-only). A partial upload is what caused the Dec 2026 affiliate regression.
4. **Regression gates are mandatory**, not optional. A production deploy must not proceed if `production-surface-guard` or the affiliate/gift/Surprise/book suites fail, or if the isolated Pages build lacks required surfaces.
5. **Pages Functions are mandatory** for the partner board: deploy with `letter-vault/.local/pages-functions` copied to repo-root `./functions` (Wrangler cwd binding), then remove `./functions` after deploy. Deploying `dist/` alone leaves `/v1/affiliates/*` on becoming366.com as HTML 404.
6. **Shop surfaces are mandatory** on every Pages package: `shop.html` catalog (`#shop-catalog`, `js/shop-catalog.js`), the five product pages, `js/shop-product.js`, `content/products/*.json`, `css/book-sales.css`, the book cover image, homepage tagline, and homepage “Explore the book” CTA. Run `node letter-vault/scripts/validate-production-surfaces.mjs` (and `--dist` after isolated build). Missing surfaces must fail the deploy gate.
7. **Project isolation:** Cloudflare Pages project `becoming366-website` is the live Becoming production site. Any `wrangler pages deploy … --project-name=becoming366-website --branch=main` from a partial tree (Argola-only, gift-only, CSS-only) **overwrites** production. There is no separate Argola Pages project. Deploy **only** from this SoT branch via the isolated build + Functions helper.

## 1. Worker source of truth

| Item | Value |
|------|--------|
| Repository | `kastelancicanita/becoming366-website` |
| Branch (candidate → permanent SoT after restore) | `cursor/production-consolidated-ea58` |
| Worker name | `letter-vault-api-production` |
| Deploy command | From `letter-vault/worker`: `npx wrangler versions upload --env production` then `npx wrangler versions deploy <id>@100% --env production` |
| Required surfaces (must stay active) | Affiliate routes + pilot, gift ops, Surprise ops/policy, book/Stripe checkout, vault core |

**Mandatory pre-upload tests (release gate):**

```bash
npx vitest run tests/production-surface-guard.test.ts
npx vitest run tests/gift-entitlement.test.ts
npx vitest run tests/affiliate-production-release.test.ts tests/affiliate-pilot.test.ts
npx vitest run tests/phase8b10-s5-surprise-feature-flag.test.ts tests/phase8b10-surprise-policy.test.ts tests/phase8b10-s3-surprise-safeguards.test.ts
npx vitest run tests/book-checkout.test.ts
```

Fail → **no** production Worker upload/deploy.

**Secrets (names only — values are not stored in git):**

| Secret | Role |
|--------|------|
| `AFFILIATE_PILOT_ENABLED` | Must be exactly `true` for production affiliate pilot (missing on live — set during approved restore only) |
| `AFFILIATE_ATTRIBUTION_SECRET` | Attribution signing |
| `LETTER_VAULT_AFFILIATE_ADMIN_TOKEN` | Affiliate admin API |
| `SURPRISE_DELIVERY_ENABLED` | Must stay exactly `true` (enabled after 2026-12-14 E2E) |
| `LETTER_VAULT_PRODUCTION_ADMIN_TOKEN` | Production ops |
| Stripe / Supabase / Resend / MailerSend / book secrets | Unchanged by restore |

## 2. Pages source of truth

| Item | Value |
|------|--------|
| Build | `node letter-vault/scripts/build-production-pages-isolated.mjs` |
| Output | `dist/` |
| Deploy | `npx wrangler pages deploy dist --project-name=becoming366-website --branch=main --commit-dirty=true` |
| Affiliate overlay | `letter-vault/scripts/production-affiliate-session/board/*` + Pages Functions (copied by isolated build) |
| Live restore | Blog/about/shop/404 restored from live becoming366.com so unfinished local edits are not published |

**Rule:** Never deploy Pages from `recover-letter-vault-source` or a Worker-only tree that lacks `letter-vault/app/`, vault-sales, book-sales, or the production affiliate session package. Dist check after build is part of the **mandatory** gate.

**Required live paths after Pages deploy:**

- `/letter-vault/` (sales)
- `/letter-vault/app/` (writer UI)
- `/letter-vault/affiliate/` (partner board, terms e)
- `/letter-vault/admin/affiliates.html` (admin board)
- `/shop.html` / shop assets, book CSS/JS, legal pages (privacy/cookie affiliate sections)

## 3. Future release procedure (anti-regression)

1. Branch from the **permanent consolidated production SoT** only (not from a feature-only lineage).
2. Implement the change; keep affiliate + gift + Surprise + book surfaces intact.
3. Run the **mandatory** local suites listed in §1 (surface-guard is required every time).
4. Build Pages with the **isolated** script; confirm dist contains affiliate board + app + shop/book assets.
5. Upload Worker as a **new inactive version**; smoke if tooling allows.
6. Deploy Worker @100% only with explicit approval.
7. Deploy Pages only with explicit approval, using the **same** SoT commit.
8. Post-deploy probes: affiliate HTML 200, `/v1/affiliates/login/request` not `not_found`, gift route present, Surprise still enabled unless intentionally changed.

## 4. What caused the Dec 2026 regression

Gift-only Worker (`63513f68`, 2026-12-13) was activated on production while built from a book/gift lineage **without** affiliate routes. That replaced the 2026-12-05 affiliate Worker. Pages affiliate boards were never on the live custom domain package used for later CSS deploys.

**Prevention:** permanent SoT + mandatory surface-guard + “no partial Worker uploads” + coordinated restore/rollback playbook.

## 5. Migrations and data

Affiliate migrations `028`–`032` already exist in-repo. **Do not re-run** them as part of restore. Use the unified read-only preflight (`migrations/preflight/production_affiliate_readonly.sql`) only to confirm tables, counts, functions, RLS, and grants still exist. User letters, purchases, entitlements, Stripe config, cron, and secrets stay untouched (except setting the missing pilot flag when approved).

## 6. Related docs

- `DAILY-OPS.md` — everyday links, gift procedure, which admin token for what, SoT branch
- `COORDINATED-PRODUCTION-RESTORE.md` — one-window Worker + Pages restore, probes, rollback IDs
- `AFFILIATE-RESTORE-PLAN.md` — affiliate-focused restore notes (points at coordinated doc)
