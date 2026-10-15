-- Retention cleanup: service_role access for collection delivery-email changes.
-- Migration 013 created public.letter_vault_collection_delivery_email_changes
-- with RLS and no GRANT. Production daily cleanup then failed with
-- permission denied for that table when using an sb_secret key.
-- GRANT is idempotent. Does not change letter_vault_schema_meta.schema_version.

grant select, insert, update, delete
  on public.letter_vault_collection_delivery_email_changes
  to service_role;
