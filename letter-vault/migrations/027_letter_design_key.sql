-- Letter design key. NOT APPLIED.
-- Local preparation only. Do not run until staging application is separately approved.
--
-- Later apply order: this file on staging first, then the Worker that sends
-- p_letter_design_key, then the app page that offers the four designs.
-- The local Worker now sends p_letter_design_key. Deploying that Worker before
-- this migration makes new seals fail. The published Worker that omits the
-- argument still matches this function, because the argument defaults to null.
--
-- Drop both existing overloads, then create one 17-argument function.
-- The 15-argument overload has no caller. Leaving it beside the new function
-- would make a 15-argument named call ambiguous in PostgreSQL and PostgREST,
-- because the new function's last two arguments default to null.
-- The published staging Worker sends 16 named arguments, including
-- p_sender_display_name, and omits p_letter_design_key. That call matches
-- only the new function. The local Worker adds p_letter_design_key.
--
-- Least privilege: the new function keeps EXECUTE for service_role and the
-- owner role postgres. Default privileges would also grant anon and
-- authenticated, so those grants, and PUBLIC, are revoked explicitly.
--
-- Existing rows keep a null letter_design_key. This file does not update ciphertext,
-- delivery_at, or status on letter_vault_letters.
--
-- Worker rollback to 0de7b815 stays compatible with this schema.
-- SQL rollback is letter-vault/migrations/rollback/027_letter_design_key_rollback.sql
-- and must run only after that Worker rollback.

begin;

alter table public.letter_vault_letters
  add column if not exists letter_design_key text;

alter table public.letter_vault_letters
  drop constraint if exists letter_vault_letters_design_key_chk;

alter table public.letter_vault_letters
  add constraint letter_vault_letters_design_key_chk
  check (
    letter_design_key is null
    or letter_design_key in ('timeless', 'minimal', 'romantic', 'midnight')
  );

comment on column public.letter_vault_letters.letter_design_key is
  'Visual delivery design. Null keeps the original email HTML. Not part of the ciphertext.';

drop function if exists public.letter_vault_seal_slot_atomic(
  uuid,
  uuid,
  text,
  text,
  timestamptz,
  text,
  jsonb,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text
);

drop function if exists public.letter_vault_seal_slot_atomic(
  uuid,
  uuid,
  text,
  text,
  timestamptz,
  text,
  jsonb,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text
);

create or replace function public.letter_vault_seal_slot_atomic(
  p_slot_id uuid,
  p_entitlement_id uuid,
  p_purchaser_email text,
  p_label text,
  p_delivery_at timestamptz,
  p_delivery_timezone text,
  p_recipient_context jsonb,
  p_moment_label text,
  p_ciphertext_b64 text,
  p_ciphertext_nonce_b64 text,
  p_wrapped_dek_b64 text,
  p_wrap_nonce_b64 text,
  p_master_key_version text,
  p_content_hash text,
  p_recipient_email text default null,
  p_sender_display_name text default null,
  p_letter_design_key text default null
)
returns table (
  letter_id uuid,
  public_letter_id text,
  letters_used integer,
  letters_allowed integer
)
language plpgsql
as $$
declare
  v_entitlement public.letter_vault_entitlements%rowtype;
  v_slot public.letter_vault_letter_slots%rowtype;
  v_letter_id uuid;
  v_public_id text;
  v_new_used integer;
  v_design text;
begin
  select * into v_entitlement
  from public.letter_vault_entitlements
  where id = p_entitlement_id
  for update;

  if not found then
    raise exception 'entitlement_not_found';
  end if;

  if v_entitlement.purchaser_email <> lower(trim(p_purchaser_email)) then
    raise exception 'purchaser_mismatch';
  end if;

  if v_entitlement.status <> 'active' then
    raise exception 'entitlement_inactive';
  end if;

  if v_entitlement.letters_used >= v_entitlement.letters_allowed then
    raise exception 'allocation_exhausted';
  end if;

  select * into v_slot
  from public.letter_vault_letter_slots
  where id = p_slot_id
    and entitlement_id = p_entitlement_id
  for update;

  if not found then
    raise exception 'slot_not_found';
  end if;

  if v_slot.slot_status <> 'UNWRITTEN' then
    raise exception 'slot_already_sealed';
  end if;

  v_design := nullif(lower(trim(coalesce(p_letter_design_key, ''))), '');
  if v_design is not null
     and v_design not in ('timeless', 'minimal', 'romantic', 'midnight') then
    raise exception 'letter_design_key_invalid';
  end if;

  insert into public.letter_vault_letters (
    label,
    purchaser_email,
    recipient_email,
    delivery_at,
    delivery_timezone,
    status,
    ciphertext_b64,
    ciphertext_nonce_b64,
    wrapped_dek_b64,
    wrap_nonce_b64,
    master_key_version,
    content_hash,
    entitlement_ref,
    slot_id,
    public_letter_id,
    recipient_context,
    moment_label,
    delivery_email_verified_at,
    sender_display_name,
    letter_design_key
  ) values (
    p_label,
    lower(trim(p_purchaser_email)),
    p_recipient_email,
    p_delivery_at,
    coalesce(p_delivery_timezone, 'UTC'),
    'SEALED',
    p_ciphertext_b64,
    p_ciphertext_nonce_b64,
    p_wrapped_dek_b64,
    p_wrap_nonce_b64,
    p_master_key_version,
    p_content_hash,
    p_entitlement_id,
    p_slot_id,
    null,
    p_recipient_context,
    p_moment_label,
    case when p_recipient_email is not null then now() else null end,
    nullif(trim(p_sender_display_name), ''),
    v_design
  )
  returning id into v_letter_id;

  v_public_id := 'LV-' || upper(substr(replace(v_letter_id::text, '-', ''), 1, 8));

  update public.letter_vault_letters
  set public_letter_id = v_public_id
  where id = v_letter_id;

  update public.letter_vault_letter_slots
  set slot_status = 'SEALED',
      letter_id = v_letter_id,
      delivery_at = p_delivery_at,
      delivery_timezone = coalesce(p_delivery_timezone, 'UTC'),
      recipient_context = coalesce(p_recipient_context, recipient_context),
      moment_label = coalesce(p_moment_label, moment_label),
      sender_display_name = coalesce(nullif(trim(p_sender_display_name), ''), sender_display_name),
      updated_at = now()
  where id = p_slot_id;

  v_new_used := v_entitlement.letters_used + 1;

  update public.letter_vault_entitlements
  set letters_used = v_new_used,
      updated_at = now()
  where id = p_entitlement_id;

  return query
  select
    v_letter_id,
    v_public_id,
    v_new_used,
    v_entitlement.letters_allowed;
end;
$$;

revoke execute on function public.letter_vault_seal_slot_atomic(
  uuid,
  uuid,
  text,
  text,
  timestamptz,
  text,
  jsonb,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text
) from public, anon, authenticated;

grant execute on function public.letter_vault_seal_slot_atomic(
  uuid,
  uuid,
  text,
  text,
  timestamptz,
  text,
  jsonb,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text
) to service_role;

notify pgrst, 'reload schema';

commit;
