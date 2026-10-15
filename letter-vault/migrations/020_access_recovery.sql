-- Letter Vault: purchaser access code recovery (hashed single-use tokens)

alter table public.letter_vault_entitlements
  add column if not exists access_code_reset_at timestamptz,
  add column if not exists access_code_reset_count integer not null default 0;

create table if not exists public.letter_vault_access_recovery_tokens (
  id uuid primary key default gen_random_uuid(),
  entitlement_id uuid not null
    references public.letter_vault_entitlements (id),
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists letter_vault_access_recovery_tokens_hash_idx
  on public.letter_vault_access_recovery_tokens (token_hash);

create index if not exists letter_vault_access_recovery_tokens_entitlement_idx
  on public.letter_vault_access_recovery_tokens (entitlement_id, created_at desc);

alter table public.letter_vault_access_recovery_tokens enable row level security;

comment on table public.letter_vault_access_recovery_tokens is
  'Single-use hashed recovery tokens for entitlement access code reset. Raw tokens never stored.';

create or replace function public.letter_vault_reset_access_code_atomic(
  p_token_hash text,
  p_new_access_code_hash text
)
returns table (
  success boolean,
  entitlement_id uuid,
  purchaser_email text,
  failure_reason text
)
language plpgsql
as $$
declare
  v_token_id uuid;
  v_entitlement_id uuid;
  v_purchaser_email text;
  v_now timestamptz := now();
begin
  select t.id, t.entitlement_id, e.purchaser_email
    into v_token_id, v_entitlement_id, v_purchaser_email
  from public.letter_vault_access_recovery_tokens t
  inner join public.letter_vault_entitlements e on e.id = t.entitlement_id
  where t.token_hash = p_token_hash
    and t.used_at is null
    and t.expires_at > v_now
    and e.status = 'active'
  for update of t;

  if v_token_id is null then
    return query select false, null::uuid, null::text, 'invalid_token'::text;
    return;
  end if;

  update public.letter_vault_access_recovery_tokens
  set used_at = v_now
  where id = v_token_id;

  update public.letter_vault_access_recovery_tokens
  set used_at = v_now
  where entitlement_id = v_entitlement_id
    and used_at is null
    and id <> v_token_id;

  update public.letter_vault_entitlements
  set access_code_hash = p_new_access_code_hash,
      access_code_reset_at = v_now,
      access_code_reset_count = coalesce(access_code_reset_count, 0) + 1,
      updated_at = v_now
  where id = v_entitlement_id
    and status = 'active';

  delete from public.letter_vault_vault_sessions
  where entitlement_id = v_entitlement_id;

  return query select true, v_entitlement_id, v_purchaser_email, null::text;
end;
$$;

update public.letter_vault_schema_meta
set schema_version = 'phase12_access_recovery',
    updated_at = now()
where singleton = true;
