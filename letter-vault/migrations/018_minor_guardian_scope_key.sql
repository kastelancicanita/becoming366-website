-- Rename minor guardian scope: relationship label is not proof of age.

alter table public.letter_vault_minor_guardian_declarations
  rename column recipient_relationship to scope_key;

alter table public.letter_vault_minor_guardian_declarations
  drop constraint if exists letter_vault_minor_guardian_unique;

alter table public.letter_vault_minor_guardian_declarations
  add constraint letter_vault_minor_guardian_scope_unique
  unique (entitlement_id, scope_key);

comment on column public.letter_vault_minor_guardian_declarations.scope_key is
  'Guardian declaration scope, e.g. collection_shared or slot:{uuid}. Not inferred from relationship labels.';

update public.letter_vault_schema_meta
set schema_version = 'phase10_privacy_safety_v2',
    updated_at = now()
where singleton = true;
