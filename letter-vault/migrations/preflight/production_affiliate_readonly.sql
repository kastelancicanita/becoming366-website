-- READ ONLY. Production Supabase SQL Editor only.
-- Do not run this on staging project syuouuzlkbsmcwsrkkiq.
-- Statements that change rows or schema are intentionally absent.
-- Confirm the editor footer is the production project before running.
--
-- GO only when every affiliate table below is absent, purchase id is present,
-- and the purchase, letter, entitlement, and delivery counts are recorded
-- for comparison after a later approved migration.
-- NO-GO if any affiliate table is present, purchase id is missing, or this
-- is not the production project.

select check_name, result
from (
  select 'schema_version' as check_name, schema_version as result
  from public.letter_vault_schema_meta
  union all
  select 'purchases', count(*)::text
  from public.letter_vault_stripe_purchases
  union all
  select 'letters', count(*)::text
  from public.letter_vault_letters
  union all
  select 'entitlements', count(*)::text
  from public.letter_vault_entitlements
  union all
  select 'delivery_attempts', count(*)::text
  from public.letter_vault_delivery_attempts
  union all
  select 'purchase_id_column',
    case
      when exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'letter_vault_stripe_purchases'
          and column_name = 'id'
          and data_type = 'uuid'
      ) then 'present'
      else 'missing'
    end
  union all
  select 'stripe_events_table', coalesce(to_regclass('public.letter_vault_stripe_events')::text, 'absent')
  union all
  select 'init_collection_function',
    case
      when to_regprocedure('public.letter_vault_init_collection_atomic(uuid,text,date,jsonb,jsonb)') is null then 'absent'
      else 'present'
    end
  union all
  select 'seal_design_argument',
    case
      when exists (
        select 1
        from pg_proc
        join pg_namespace on pg_namespace.oid = pg_proc.pronamespace
        where pg_namespace.nspname = 'public'
          and pg_proc.proname = 'letter_vault_seal_slot_atomic'
          and 'p_letter_design_key' = any (coalesce(pg_proc.proargnames, array[]::text[]))
      ) then 'present'
      else 'absent'
    end
  union all
  select 'affiliates_table', coalesce(to_regclass('public.letter_vault_affiliates')::text, 'absent')
  union all
  select 'commissions_table', coalesce(to_regclass('public.letter_vault_affiliate_commissions')::text, 'absent')
  union all
  select 'payouts_table', coalesce(to_regclass('public.letter_vault_affiliate_payouts')::text, 'absent')
  union all
  select 'terms_table', coalesce(to_regclass('public.letter_vault_affiliate_terms_acceptances')::text, 'absent')
  union all
  select 'adjustments_table', coalesce(to_regclass('public.letter_vault_affiliate_adjustments')::text, 'absent')
) checks
order by check_name;
