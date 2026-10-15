-- Access recovery reset: qualify columns that clash with OUT parameters.
-- letter_vault_reset_access_code_atomic returns entitlement_id, and
-- plpgsql.variable_conflict is error. Unqualified entitlement_id in the
-- token update and the session delete therefore aborts the function and
-- rolls back the reset. Behavior is otherwise unchanged.
-- Does not change letter_vault_schema_meta.schema_version.
-- CREATE OR REPLACE preserves existing EXECUTE grants.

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

  update public.letter_vault_access_recovery_tokens as tok
  set used_at = v_now
  where tok.entitlement_id = v_entitlement_id
    and tok.used_at is null
    and tok.id <> v_token_id;

  update public.letter_vault_entitlements
  set access_code_hash = p_new_access_code_hash,
      access_code_reset_at = v_now,
      access_code_reset_count = coalesce(access_code_reset_count, 0) + 1,
      updated_at = v_now
  where id = v_entitlement_id
    and status = 'active';

  delete from public.letter_vault_vault_sessions as sess
  where sess.entitlement_id = v_entitlement_id;

  return query select true, v_entitlement_id, v_purchaser_email, null::text;
end;
$$;
