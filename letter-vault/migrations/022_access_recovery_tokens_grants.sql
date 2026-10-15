-- Access recovery: service_role access for recovery tokens.
-- Migration 020 created public.letter_vault_access_recovery_tokens
-- with RLS and no GRANT. Production was missing these privileges for
-- the sb_secret service_role key. GRANT is idempotent.
-- Does not change letter_vault_schema_meta.schema_version.

grant select, insert, update, delete
  on public.letter_vault_access_recovery_tokens
  to service_role;
