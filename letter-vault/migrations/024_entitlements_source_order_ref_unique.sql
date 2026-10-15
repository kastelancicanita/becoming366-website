-- Entitlement order idempotency.
-- One row per (source, external_order_ref) on public.letter_vault_entitlements.
-- Staging check before this file: 91 rows, no duplicate pairs, no NULLs.
-- Both columns are already NOT NULL (migration 003), so a plain unique index
-- rejects a second insert of the same pair. NULLS NOT DISTINCT is not required.
-- Does not rewrite existing rows.
-- Does not change letter_vault_schema_meta.schema_version.
-- IF NOT EXISTS makes a repeat run safe once the index exists.
-- If duplicates appear before this runs, the statement fails and changes nothing.

create unique index if not exists letter_vault_entitlements_source_order_ref_idx
  on public.letter_vault_entitlements (source, external_order_ref);
