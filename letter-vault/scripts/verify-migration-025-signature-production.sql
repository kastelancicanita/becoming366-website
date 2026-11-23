-- READ-ONLY: does letter_vault_init_collection_atomic exist under any signature?
-- Production SQL Editor only. No writes.
-- Expected:
--   0 rows  → function MISSING → apply migrations/025_collection_init_atomic.sql after backup
--   ≥1 row  → function exists; compare identity_args to expected:
--             uuid, text, date, jsonb, jsonb

select
  p.oid::regprocedure as regprocedure,
  pg_get_function_identity_arguments(p.oid) as identity_args,
  p.pronargs as nargs,
  pg_get_function_result(p.oid) as result_type,
  (
    pg_get_function_identity_arguments(p.oid) = 'uuid, text, date, jsonb, jsonb'
  ) as matches_025_expected
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'letter_vault_init_collection_atomic'
order by identity_args;
