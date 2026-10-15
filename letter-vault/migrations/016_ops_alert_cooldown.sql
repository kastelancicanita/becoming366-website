-- Letter Vault: ops alert cooldown deduplication (no PII, no letter content).

create table if not exists public.letter_vault_ops_alert_cooldown (
  alert_key text primary key,
  last_sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists letter_vault_ops_alert_cooldown_sent_idx
  on public.letter_vault_ops_alert_cooldown (last_sent_at desc);

alter table public.letter_vault_ops_alert_cooldown enable row level security;

grant select, insert, update, delete on public.letter_vault_ops_alert_cooldown to service_role;

comment on table public.letter_vault_ops_alert_cooldown is
  'Ops email alert cooldown keys only. Prevents duplicate alerts to hello@becoming366.com.';

update public.letter_vault_schema_meta
set schema_version = 'phase9_ops_alerts',
    updated_at = now()
where singleton = true;
