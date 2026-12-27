# Letter Vault — Database Migrations

Run migrations manually in the Supabase SQL Editor (staging project first).

| File | Purpose |
|------|---------|
| `001_phase1_connectivity.sql` | Minimal connectivity table |
| `002_phase2_crypto_poc.sql` | Encryption POC table |
| `003_phase3_entitlements.sql` | Entitlements + access codes |
| `004_phase4_email.sql` | Outbound email + webhooks |
| `005_phase5_delivery.sql` | Scheduled delivery letters |
| `006_phase6_management.sql` | Management tokens, sessions, delivery email changes |
| `007_phase7_collections.sql` | Collections, letter slots, vault sessions, atomic seal RPC |
| `020_access_recovery.sql` | Access code recovery tokens + atomic reset RPC |
| `033_shop_catalog.sql` | Shop `products` and `orders`. Not applied to production from this branch. |
| `034_shop_email_note.sql` | Adds `products.email_note` and seeds the five shop download notes. Staging only from this branch. |
| `035_shop_email_subject.sql` | Adds `products.email_subject` and sets the book and bundle subjects. Staging only from this branch. |

## How to apply

1. Open Supabase Dashboard → SQL Editor.
2. Paste **contents** of the migration file (not the file path).
3. Run once per environment (staging, later production).

Track applied migrations in `letter_vault_schema_meta.schema_version` (`phase7` after migration 007).

## Production affiliate migrations

Applied on 5 December 2026 in the production Supabase project `letter-vault-production`, by the owner in the SQL editor. `schema_version` stays `phase12_access_recovery`. These files do not change it. Do not run them again.

| Order | File | Result |
|-------|------|--------|
| 1 | `028_affiliates.sql` | Applied alone. Purchases 1, letters 6, entitlements 7, delivery attempts 4. Five new tables, RLS on, no policies. |
| 2 | `029`–`032` in one transaction | Applied together after 028. Final read-only check returned 32 rows and matched the expected state. All eight affiliate tables exist, are empty, and have RLS on with no policies. |

`029_affiliate_payment_intent_shape.sql`, `030_affiliate_terms_and_settlement.sql`, `031_affiliate_seller_tax_decision.sql`, and `032_affiliate_tax_resolution.sql` kept their own statements. Their separate `begin` / `commit` pairs were omitted so the four files committed once. The same transaction corrected table privileges.

Supabase default privileges had left `REFERENCES`, `TRIGGER`, and `TRUNCATE` on `service_role` for the five tables created by 028. The correction runs `revoke all` from `service_role` and grants only:

- `select`, `insert`, `update` on `letter_vault_affiliates`, `letter_vault_affiliate_login_tokens`, `letter_vault_affiliate_sessions`, `letter_vault_affiliate_commissions`, and `letter_vault_affiliate_payouts`
- `select`, `insert` on `letter_vault_affiliate_terms_acceptances`, `letter_vault_affiliate_adjustments`, and `letter_vault_affiliate_tax_resolutions`

`anon`, `authenticated`, and `PUBLIC` have none of these privileges. `letter_vault_affiliate_resolve_tax` is an invoker function, so the history table needs `insert` as well as `select`. `letter_vault_affiliate_prepare_payout`, `letter_vault_affiliate_execute_payout`, and `letter_vault_affiliate_resolve_tax` keep `execute` for `service_role` only. `letter_vault_affiliate_record_payout` remains, with `execute` revoked.

The production Worker was deployed afterwards from the isolated candidate `letter-vault/.local/affiliate-release-0d76e1e`, without running these SQL files again. Version `7a9eb0cb-7ba5-4368-873f-118f67c624c0` first received 100% of traffic on 5 December 2026 with the affiliate programme off. Later the same day the owner approved publication and activation. Active version `3a5ed12c-8778-468f-af68-cc0b4ee4da1a` now receives 100% of traffic. Its plain bindings are `VAULT_ENV=production`, `LETTER_VAULT_UI_BASE_URL=https://becoming366.com`, `RETENTION_CLEANUP_ENABLED=true`, and `AFFILIATE_PILOT_ENABLED=true`. The seller-tax variables are unset, so an unknown purchase stays `tax_unresolved`. Cron schedules were not changed. Traffic rollback target for this activation: `7a9eb0cb-7ba5-4368-873f-118f67c624c0`. A traffic rollback does not undo migrations `028`–`032`.
