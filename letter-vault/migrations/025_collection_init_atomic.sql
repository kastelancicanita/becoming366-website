-- Atomic collection initialization.
-- One transaction inserts the collection row and every letter slot.
-- A later failure raises and PostgreSQL rolls the function's writes back,
-- because this function has no EXCEPTION handler and does not COMMIT.
-- Existing collection and slot rows are not updated or deleted.
-- Does not change letter_vault_schema_meta.schema_version.
-- Privacy checks stay in the Worker. This function only refuses a write that
-- would target another entitlement, the wrong product, or the wrong slot count.

create or replace function public.letter_vault_init_collection_atomic(
  p_entitlement_id uuid,
  p_sender_display_name text,
  p_base_date date,
  p_shared_recipient_context jsonb,
  p_slots jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_entitlement public.letter_vault_entitlements%rowtype;
  v_collection_id uuid;
  v_allowed integer;
  v_slot jsonb;
  v_index integer;
  v_seen integer[] := '{}';
  v_inserted integer;
  v_key text;
  i integer;
begin
  select *
    into v_entitlement
  from public.letter_vault_entitlements
  where id = p_entitlement_id
  for update;

  if not found then
    raise exception 'entitlement_not_found';
  end if;

  if v_entitlement.status is distinct from 'active' then
    raise exception 'entitlement_inactive';
  end if;

  if v_entitlement.product_type <> 'COLLECTION'
     or v_entitlement.collection_mechanism is null
     or v_entitlement.collection_mechanism not in (
       'FIXED_MILESTONES',
       'RECURRING',
       'FREE_COLLECTION'
     )
  then
    raise exception 'product_not_collection';
  end if;

  v_allowed := v_entitlement.letters_allowed;
  if v_allowed is null or v_allowed < 1 then
    raise exception 'invalid_letter_count';
  end if;

  if p_slots is null or jsonb_typeof(p_slots) <> 'array' then
    raise exception 'invalid_slots';
  end if;

  if jsonb_array_length(p_slots) <> v_allowed then
    raise exception 'slot_count_mismatch';
  end if;

  for i in 0 .. jsonb_array_length(p_slots) - 1 loop
    v_slot := p_slots -> i;
    if jsonb_typeof(v_slot) <> 'object' then
      raise exception 'invalid_slots';
    end if;

    for v_key in
      select jsonb_object_keys(v_slot)
    loop
      if v_key not in ('slot_index', 'moment_label', 'delivery_at', 'recipient_context') then
        raise exception 'slot_field_not_allowed';
      end if;
    end loop;

    if v_slot->>'slot_index' is null
       or v_slot->>'slot_index' !~ '^[0-9]+$'
    then
      raise exception 'slot_index_mismatch';
    end if;

    v_index := (v_slot->>'slot_index')::integer;
    if v_index < 1 or v_index > v_allowed or v_index = any (v_seen) then
      raise exception 'slot_index_mismatch';
    end if;
    v_seen := array_append(v_seen, v_index);

    if v_slot ? 'recipient_context'
       and jsonb_typeof(v_slot->'recipient_context') not in ('object', 'null')
    then
      raise exception 'invalid_slots';
    end if;
  end loop;

  if coalesce(array_length(v_seen, 1), 0) <> v_allowed then
    raise exception 'slot_count_mismatch';
  end if;

  -- Read only. A collection that already exists is left unchanged.
  if exists (
    select 1
    from public.letter_vault_collections
    where entitlement_id = p_entitlement_id
  ) then
    raise exception 'collection_already_exists'
      using errcode = '23505';
  end if;

  -- Read only. Orphan slots are left unchanged.
  if exists (
    select 1
    from public.letter_vault_letter_slots
    where entitlement_id = p_entitlement_id
  ) then
    raise exception 'slots_already_exist';
  end if;

  insert into public.letter_vault_collections (
    entitlement_id,
    display_title,
    collection_mechanism,
    shared_recipient_context,
    sender_display_name,
    base_date,
    slot_count,
    initialized_at
  ) values (
    v_entitlement.id,
    coalesce(nullif(btrim(v_entitlement.display_title), ''), 'Your Letter Collection'),
    v_entitlement.collection_mechanism,
    p_shared_recipient_context,
    nullif(btrim(p_sender_display_name), ''),
    p_base_date,
    v_allowed,
    now()
  )
  returning id into v_collection_id;

  insert into public.letter_vault_letter_slots (
    entitlement_id,
    collection_id,
    slot_index,
    moment_label,
    delivery_at,
    recipient_context,
    slot_status
  )
  select
    v_entitlement.id,
    v_collection_id,
    (e.value->>'slot_index')::integer,
    e.value->>'moment_label',
    nullif(e.value->>'delivery_at', '')::timestamptz,
    case
      when e.value->'recipient_context' is null
        or e.value->'recipient_context' = 'null'::jsonb
      then null
      else e.value->'recipient_context'
    end,
    'UNWRITTEN'
  from jsonb_array_elements(p_slots) as e;

  get diagnostics v_inserted = row_count;
  if v_inserted <> v_allowed then
    raise exception 'slot_count_mismatch';
  end if;

  return v_collection_id;
end;
$$;

revoke all on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) from public;
revoke all on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) from anon;
revoke all on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) from authenticated;
grant execute on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) to service_role;

comment on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) is
  'Inserts one collection and all of its slots in a single transaction. Does not update existing rows.';
