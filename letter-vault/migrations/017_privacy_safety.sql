-- Letter Vault: Privacy & Safety acceptance audit (metadata only — no duplicated legal text).

create table if not exists public.letter_vault_purchaser_policy_acceptances (
  entitlement_id uuid primary key
    references public.letter_vault_entitlements (id) on delete cascade,
  policy_version text not null,
  accepted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists letter_vault_purchaser_policy_acceptances_at_idx
  on public.letter_vault_purchaser_policy_acceptances (accepted_at desc);

alter table public.letter_vault_purchaser_policy_acceptances enable row level security;

grant select, insert, update, delete
  on public.letter_vault_purchaser_policy_acceptances to service_role;

comment on table public.letter_vault_purchaser_policy_acceptances is
  'First-use purchaser age/lawful-use confirmation. Version id only — no legal text stored.';

create table if not exists public.letter_vault_minor_guardian_declarations (
  id uuid primary key default gen_random_uuid(),
  entitlement_id uuid not null
    references public.letter_vault_entitlements (id) on delete cascade,
  recipient_relationship text not null,
  declaration_version text not null,
  accepted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint letter_vault_minor_guardian_unique
    unique (entitlement_id, recipient_relationship)
);

create index if not exists letter_vault_minor_guardian_entitlement_idx
  on public.letter_vault_minor_guardian_declarations (entitlement_id);

alter table public.letter_vault_minor_guardian_declarations enable row level security;

grant select, insert, update, delete
  on public.letter_vault_minor_guardian_declarations to service_role;

comment on table public.letter_vault_minor_guardian_declarations is
  'Parent/legal-guardian confirmation for minor recipients (My daughter / My son). Metadata only.';

-- Extend suppression reasons for verified recipient objection (minimal retention).
alter table public.letter_vault_recipient_suppressions
  drop constraint if exists letter_vault_recipient_suppressions_reason_check;

alter table public.letter_vault_recipient_suppressions
  add constraint letter_vault_recipient_suppressions_reason_check
  check (reason in (
    'hard_bounce',
    'spam_complaint',
    'on_hold',
    'recipient_objection'
  ));

update public.letter_vault_schema_meta
set schema_version = 'phase10_privacy_safety',
    updated_at = now()
where singleton = true;
