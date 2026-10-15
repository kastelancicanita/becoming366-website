-- Phase 8B: PostgREST grants for recipient_suppressions (migration 011 table).
-- Required when production uses sb_secret service keys (same pattern as surprise_declarations).

grant select, insert, update, delete on public.letter_vault_recipient_suppressions to service_role;
