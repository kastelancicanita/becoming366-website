-- =============================================================================
-- READ ONLY — production Supabase SQL Editor only
-- Unified preflight for affiliate restore readiness (tables, data, functions,
-- RLS, grants). Does not INSERT/UPDATE/DELETE/ALTER/DROP.
-- =============================================================================
-- Do NOT run on staging project syuouuzlkbsmcwsrkkiq.
-- Confirm the editor footer shows the production project before running.
-- Do NOT re-run migrations 028–032 based on this output.
--
-- RESTORE GO (schema/data): every affiliate_*_table below is present, RLS on,
-- service_role has expected grants, anon/authenticated have no table grants,
-- payout functions present, and core LV counts are recorded as a baseline.
-- RESTORE NO-GO: any required affiliate table/function absent, or anon/
-- authenticated can read affiliate tables, or this is not production.
-- =============================================================================

select check_group, check_name, result
from (
  -- ---------------------------------------------------------------------------
  -- A. Core Letter Vault baseline (preserve; do not mutate)
  -- ---------------------------------------------------------------------------
  select 'core' as check_group, 'schema_version' as check_name, schema_version as result
  from public.letter_vault_schema_meta

  union all
  select 'core', 'purchases', count(*)::text
  from public.letter_vault_stripe_purchases

  union all
  select 'core', 'letters', count(*)::text
  from public.letter_vault_letters

  union all
  select 'core', 'entitlements', count(*)::text
  from public.letter_vault_entitlements

  union all
  select 'core', 'delivery_attempts', count(*)::text
  from public.letter_vault_delivery_attempts

  union all
  select 'core', 'stripe_events_table',
    coalesce(to_regclass('public.letter_vault_stripe_events')::text, 'absent')

  -- ---------------------------------------------------------------------------
  -- B. Affiliate tables (028–032) — presence
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_table', 'affiliates',
    coalesce(to_regclass('public.letter_vault_affiliates')::text, 'absent')
  union all
  select 'affiliate_table', 'login_tokens',
    coalesce(to_regclass('public.letter_vault_affiliate_login_tokens')::text, 'absent')
  union all
  select 'affiliate_table', 'sessions',
    coalesce(to_regclass('public.letter_vault_affiliate_sessions')::text, 'absent')
  union all
  select 'affiliate_table', 'commissions',
    coalesce(to_regclass('public.letter_vault_affiliate_commissions')::text, 'absent')
  union all
  select 'affiliate_table', 'payouts',
    coalesce(to_regclass('public.letter_vault_affiliate_payouts')::text, 'absent')
  union all
  select 'affiliate_table', 'terms_acceptances',
    coalesce(to_regclass('public.letter_vault_affiliate_terms_acceptances')::text, 'absent')
  union all
  select 'affiliate_table', 'adjustments',
    coalesce(to_regclass('public.letter_vault_affiliate_adjustments')::text, 'absent')
  union all
  select 'affiliate_table', 'tax_resolutions',
    coalesce(to_regclass('public.letter_vault_affiliate_tax_resolutions')::text, 'absent')

  -- ---------------------------------------------------------------------------
  -- C. Affiliate row counts (no PII — counts only)
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_data', 'affiliates_count',
    case when to_regclass('public.letter_vault_affiliates') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliates) end
  union all
  select 'affiliate_data', 'affiliates_active',
    case when to_regclass('public.letter_vault_affiliates') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliates where status = 'active') end
  union all
  select 'affiliate_data', 'affiliates_paused',
    case when to_regclass('public.letter_vault_affiliates') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliates where status = 'paused') end
  union all
  select 'affiliate_data', 'login_tokens_count',
    case when to_regclass('public.letter_vault_affiliate_login_tokens') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_login_tokens) end
  union all
  select 'affiliate_data', 'sessions_count',
    case when to_regclass('public.letter_vault_affiliate_sessions') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_sessions) end
  union all
  select 'affiliate_data', 'commissions_count',
    case when to_regclass('public.letter_vault_affiliate_commissions') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_commissions) end
  union all
  select 'affiliate_data', 'payouts_count',
    case when to_regclass('public.letter_vault_affiliate_payouts') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_payouts) end
  union all
  select 'affiliate_data', 'terms_acceptances_count',
    case when to_regclass('public.letter_vault_affiliate_terms_acceptances') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_terms_acceptances) end
  union all
  select 'affiliate_data', 'terms_version_e_count',
    case when to_regclass('public.letter_vault_affiliate_terms_acceptances') is null then 'absent'
         else (
           select count(*)::text
           from public.letter_vault_affiliate_terms_acceptances
           where terms_version = 'affiliate-terms-2026-12-e'
         ) end
  union all
  select 'affiliate_data', 'adjustments_count',
    case when to_regclass('public.letter_vault_affiliate_adjustments') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_adjustments) end
  union all
  select 'affiliate_data', 'tax_resolutions_count',
    case when to_regclass('public.letter_vault_affiliate_tax_resolutions') is null then 'absent'
         else (select count(*)::text from public.letter_vault_affiliate_tax_resolutions) end

  -- ---------------------------------------------------------------------------
  -- D. Key columns expected after 030–032 (shape only)
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_columns', 'commissions_tax_decision_source',
    case when exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'letter_vault_affiliate_commissions'
        and column_name = 'tax_decision_source'
    ) then 'present' else 'missing' end
  union all
  select 'affiliate_columns', 'commissions_prepared_payout_id',
    case when exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'letter_vault_affiliate_commissions'
        and column_name = 'prepared_payout_id'
    ) then 'present' else 'missing' end
  union all
  select 'affiliate_columns', 'payouts_status',
    case when exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'letter_vault_affiliate_payouts'
        and column_name = 'status'
    ) then 'present' else 'missing' end

  -- ---------------------------------------------------------------------------
  -- E. Affiliate functions
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_function', 'prepare_payout',
    case when to_regprocedure(
      'public.letter_vault_affiliate_prepare_payout(uuid,uuid[],integer,text,text,timestamptz,integer,integer)'
    ) is null then 'absent' else 'present' end
  union all
  select 'affiliate_function', 'execute_payout',
    case when to_regprocedure(
      'public.letter_vault_affiliate_execute_payout(uuid,timestamptz)'
    ) is null then 'absent' else 'present' end
  union all
  select 'affiliate_function', 'resolve_tax',
    case when to_regprocedure(
      'public.letter_vault_affiliate_resolve_tax(uuid,text,integer,integer,timestamptz,text,text,timestamptz)'
    ) is null then 'absent' else 'present' end
  union all
  select 'affiliate_function', 'record_payout_legacy',
    case when to_regprocedure(
      'public.letter_vault_affiliate_record_payout(uuid,uuid[],integer,timestamptz,text,timestamptz,integer)'
    ) is null then 'absent_ok_after_030' else 'present_legacy' end

  -- ---------------------------------------------------------------------------
  -- F. RLS enabled on affiliate tables
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_rls', c.relname,
    case when c.relrowsecurity then 'enabled' else 'disabled' end
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and c.relname in (
      'letter_vault_affiliates',
      'letter_vault_affiliate_login_tokens',
      'letter_vault_affiliate_sessions',
      'letter_vault_affiliate_commissions',
      'letter_vault_affiliate_payouts',
      'letter_vault_affiliate_terms_acceptances',
      'letter_vault_affiliate_adjustments',
      'letter_vault_affiliate_tax_resolutions'
    )

  -- ---------------------------------------------------------------------------
  -- G. Table privileges (service_role must have access; anon/auth must not)
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_grants', format('%s.%s', table_name, grantee),
    string_agg(privilege_type, ',' order by privilege_type)
  from information_schema.role_table_grants
  where table_schema = 'public'
    and table_name in (
      'letter_vault_affiliates',
      'letter_vault_affiliate_login_tokens',
      'letter_vault_affiliate_sessions',
      'letter_vault_affiliate_commissions',
      'letter_vault_affiliate_payouts',
      'letter_vault_affiliate_terms_acceptances',
      'letter_vault_affiliate_adjustments',
      'letter_vault_affiliate_tax_resolutions'
    )
    and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
  group by table_name, grantee

  -- ---------------------------------------------------------------------------
  -- H. Function execute privileges (service_role only)
  -- ---------------------------------------------------------------------------
  union all
  select 'affiliate_fn_grants', format('%s.%s', routine_name, grantee),
    privilege_type
  from information_schema.routine_privileges
  where specific_schema = 'public'
    and routine_name in (
      'letter_vault_affiliate_prepare_payout',
      'letter_vault_affiliate_execute_payout',
      'letter_vault_affiliate_resolve_tax',
      'letter_vault_affiliate_record_payout'
    )
    and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
) checks
order by check_group, check_name;
