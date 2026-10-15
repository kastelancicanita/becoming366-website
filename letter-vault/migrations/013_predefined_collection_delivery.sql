-- Predefined collections: collection-wide delivery email (FIXED_MILESTONES, RECURRING)

alter table public.letter_vault_collections
  add column if not exists delivery_email text,
  add column if not exists delivery_email_mode text
    check (delivery_email_mode is null or delivery_email_mode in ('surprise', 'verified')),
  add column if not exists delivery_email_verified_at timestamptz,
  add column if not exists surprise_declaration_accepted_at timestamptz;

comment on column public.letter_vault_collections.delivery_email is
  'Collection-wide delivery destination for predefined collections (FIXED_MILESTONES, RECURRING).';

create table if not exists public.letter_vault_collection_delivery_email_changes (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references public.letter_vault_collections (id),
  new_email text not null,
  token_hash text not null,
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'expired', 'cancelled')),
  expires_at timestamptz not null,
  verified_at timestamptz,
  previous_active_email text,
  created_at timestamptz not null default now()
);

create unique index if not exists letter_vault_collection_delivery_email_changes_token_idx
  on public.letter_vault_collection_delivery_email_changes (token_hash);

alter table public.letter_vault_collection_delivery_email_changes enable row level security;

update public.letter_vault_schema_meta
set schema_version = 'phase7_predefined_delivery',
    updated_at = now()
where singleton = true;
