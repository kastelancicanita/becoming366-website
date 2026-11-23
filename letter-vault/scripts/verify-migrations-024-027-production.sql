-- READ-ONLY verification for Letter Vault migrations 024–027 on PRODUCTION.
-- Supabase Dashboard → letter-vault-production (ref starts with ktilyutt) → SQL Editor → Run.
-- Do not paste migration files. This script only SELECTs catalog metadata.
-- Interpreting the single result row:
--   true  = that migration object is present
--   false = that migration is MISSING (apply that file before Worker deploy)
--   all_024_027_ready = true only when every probe passes

select
  exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'letter_vault_entitlements'
      and indexname = 'letter_vault_entitlements_source_order_ref_idx'
  ) as m024_unique_source_order_index,

  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'letter_vault_init_collection_atomic'
      and pg_get_function_identity_arguments(p.oid) = 'uuid, text, date, jsonb, jsonb'
  ) as m025_init_collection_atomic_fn,

  exists (
    select 1
    from information_schema.tables
    where table_schema = 'public'
      and table_name = 'letter_vault_stripe_purchases'
  ) as m026_stripe_purchases_table,

  exists (
    select 1
    from information_schema.tables
    where table_schema = 'public'
      and table_name = 'letter_vault_stripe_events'
  ) as m026_stripe_events_table,

  exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and indexname = 'letter_vault_stripe_purchases_status_idx'
  ) as m026_purchases_status_index,

  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'letter_vault_letters'
      and column_name = 'letter_design_key'
  ) as m027_letter_design_key_column,

  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'letter_vault_seal_slot_atomic'
      and p.pronargs = 17
      and pg_get_functiondef(p.oid) ilike '%letter_design_key%'
  ) as m027_seal_fn_design_ready,

  (
    select coalesce(max(p.pronargs), 0)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'letter_vault_seal_slot_atomic'
  ) as m027_seal_fn_max_nargs,

  (
    exists (
      select 1 from pg_indexes
      where schemaname = 'public'
        and tablename = 'letter_vault_entitlements'
        and indexname = 'letter_vault_entitlements_source_order_ref_idx'
    )
    and exists (
      select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'letter_vault_init_collection_atomic'
        and pg_get_function_identity_arguments(p.oid) = 'uuid, text, date, jsonb, jsonb'
    )
    and exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'letter_vault_stripe_purchases'
    )
    and exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'letter_vault_stripe_events'
    )
    and exists (
      select 1 from pg_indexes
      where schemaname = 'public'
        and indexname = 'letter_vault_stripe_purchases_status_idx'
    )
    and exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'letter_vault_letters'
        and column_name = 'letter_design_key'
    )
    and exists (
      select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'letter_vault_seal_slot_atomic'
        and p.pronargs = 17
        and pg_get_functiondef(p.oid) ilike '%letter_design_key%'
    )
  ) as all_024_027_ready;
