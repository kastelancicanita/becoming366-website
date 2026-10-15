-- Letter Vault: content retention anchors, purge metadata, audit runs, suppression hashing.
-- Apply on staging first. Forward-looking only — no backfill mass purge.

alter table public.letter_vault_letters
  add column if not exists delivered_at timestamptz,
  add column if not exists undeliverable_closed_at timestamptz,
  add column if not exists content_purge_due_at timestamptz,
  add column if not exists content_purged_at timestamptz;

comment on column public.letter_vault_letters.delivered_at is
  'Set when provider confirms DELIVERED. Retention anchor (primary).';
comment on column public.letter_vault_letters.undeliverable_closed_at is
  'When delivery case closed as FAILED/BOUNCED/BLOCKED (or admin closure).';
comment on column public.letter_vault_letters.content_purge_due_at is
  'Precomputed purge eligibility time (anchor + 30 days). NULL while active service needed.';
comment on column public.letter_vault_letters.content_purged_at is
  'When letter content and recipient PII were permanently purged from this row.';

create index if not exists letter_vault_letters_purge_due_idx
  on public.letter_vault_letters (content_purge_due_at)
  where content_purged_at is null and content_purge_due_at is not null;

create index if not exists letter_vault_letters_purged_idx
  on public.letter_vault_letters (content_purged_at)
  where content_purged_at is not null;

-- Purged rows: crypto columns NULL; active rows: crypto required.
alter table public.letter_vault_letters
  alter column ciphertext_b64 drop not null,
  alter column ciphertext_nonce_b64 drop not null,
  alter column wrapped_dek_b64 drop not null,
  alter column wrap_nonce_b64 drop not null,
  alter column content_hash drop not null;

alter table public.letter_vault_letters
  drop constraint if exists letter_vault_letters_content_purge_consistency;

alter table public.letter_vault_letters
  add constraint letter_vault_letters_content_purge_consistency
  check (
    (
      content_purged_at is null
      and ciphertext_b64 is not null
      and ciphertext_nonce_b64 is not null
      and wrapped_dek_b64 is not null
      and wrap_nonce_b64 is not null
      and content_hash is not null
      and content_hash <> 'purged'
    )
    or (
      content_purged_at is not null
      and ciphertext_b64 is null
      and ciphertext_nonce_b64 is null
      and wrapped_dek_b64 is null
      and wrap_nonce_b64 is null
      and content_hash = 'purged'
    )
  );

-- Retention job audit (operational counts only — no PII).
create table if not exists public.letter_vault_retention_runs (
  id uuid primary key default gen_random_uuid(),
  run_started_at timestamptz not null default now(),
  run_finished_at timestamptz,
  trigger_source text not null,
  status text not null default 'running'
    check (status in ('running', 'completed', 'failed', 'skipped')),
  letters_purged integer not null default 0,
  auth_rows_deleted integer not null default 0,
  session_rows_deleted integer not null default 0,
  token_rows_deleted integer not null default 0,
  email_change_rows_deleted integer not null default 0,
  suppressions_redacted integer not null default 0,
  error_summary text
);

create index if not exists letter_vault_retention_runs_started_idx
  on public.letter_vault_retention_runs (run_started_at desc);

alter table public.letter_vault_retention_runs enable row level security;

grant select, insert, update, delete on public.letter_vault_retention_runs to service_role;

comment on table public.letter_vault_retention_runs is
  'Daily retention cleanup audit. Counts only — no letter content or personal data.';

-- Suppression: hash lookup after plaintext email redacted post-purge.
alter table public.letter_vault_recipient_suppressions
  add column if not exists recipient_email_hash text,
  add column if not exists email_redacted_at timestamptz;

alter table public.letter_vault_recipient_suppressions
  alter column recipient_email drop not null;

update public.letter_vault_recipient_suppressions
set recipient_email_hash = encode(sha256(lower(trim(recipient_email))::bytea), 'hex')
where recipient_email is not null
  and recipient_email_hash is null;

create unique index if not exists letter_vault_recipient_suppressions_hash_active_idx
  on public.letter_vault_recipient_suppressions (recipient_email_hash)
  where recipient_email_hash is not null and resolved_at is null;

comment on column public.letter_vault_recipient_suppressions.recipient_email_hash is
  'SHA-256 hex of normalized email. Used after plaintext redaction for continued suppression.';

update public.letter_vault_schema_meta
set schema_version = 'phase9_retention',
    updated_at = now()
where singleton = true;
