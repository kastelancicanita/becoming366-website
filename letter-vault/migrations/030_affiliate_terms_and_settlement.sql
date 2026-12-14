-- Affiliate terms, settlement and corrections. NOT APPLIED.
-- Local source only. Do not run until a staging application is separately approved.
--
-- Does not rewrite migrations 028 or 029.
-- Does not update or delete existing partners, commissions, purchases,
-- entitlements, letters, or delivery schedules.
-- Existing payout rows, if any, stay executed records.

begin;

alter table public.letter_vault_affiliates
  drop constraint letter_vault_affiliates_status_check;

alter table public.letter_vault_affiliates
  add constraint letter_vault_affiliates_status_check
  check (status in ('pending', 'active', 'paused', 'terminated'));

create table public.letter_vault_affiliate_terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null
    references public.letter_vault_affiliates (id),
  terms_version text not null
    check (char_length(terms_version) between 1 and 80),
  locale text not null
    check (locale in ('en', 'hr')),
  accepted_at timestamptz not null
);

create unique index letter_vault_affiliate_terms_version_uidx
  on public.letter_vault_affiliate_terms_acceptances (affiliate_id, terms_version);

alter table public.letter_vault_affiliate_commissions
  add column original_commission_cents integer
    check (original_commission_cents is null or original_commission_cents >= 0),
  add column prepared_payout_id uuid;

alter table public.letter_vault_affiliate_commissions
  drop constraint letter_vault_affiliate_commissions_status_check;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_status_check
  check (status in (
    'tax_unresolved',
    'accrued',
    'voided',
    'disputed',
    'payable',
    'paid',
    'reversed',
    'reserved',
    'refund_unresolved'
  ));

alter table public.letter_vault_affiliate_commissions
  drop constraint letter_vault_affiliate_commissions_tax_pair;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_tax_pair
  check (
    (
      tax_status = 'unresolved'
      and commission_base_cents is null
      and commission_cents is null
      and original_commission_cents is null
      and status in ('tax_unresolved', 'voided', 'disputed', 'reversed', 'refund_unresolved')
    )
    or (
      tax_status = 'reported'
      and amount_tax_cents is not null
      and commission_base_cents is not null
      and commission_cents is not null
      and status <> 'tax_unresolved'
      and amount_tax_cents <= amount_total_cents
      and commission_base_cents = amount_total_cents - amount_tax_cents
    )
  );

alter table public.letter_vault_affiliate_payouts
  add column status text not null default 'executed'
    check (status in ('prepared', 'executed', 'cancelled')),
  add column reason text
    check (reason is null or reason in ('regular', 'quarterly', 'final')),
  add column executed_at timestamptz,
  add column bank_transfer_confirmed boolean not null default false;

alter table public.letter_vault_affiliate_payouts
  alter column paid_at drop not null;

update public.letter_vault_affiliate_payouts
set bank_transfer_confirmed = true,
    executed_at = paid_at
where status = 'executed'
  and executed_at is null;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_prepared_payout_fk
  foreign key (prepared_payout_id)
  references public.letter_vault_affiliate_payouts (id);

create table public.letter_vault_affiliate_adjustments (
  id uuid primary key default gen_random_uuid(),
  commission_id uuid not null
    references public.letter_vault_affiliate_commissions (id),
  kind text not null
    check (kind in ('refund_reduction', 'refund_void', 'refund_unresolved', 'dispute_lost')),
  cumulative_refund_cents integer
    check (cumulative_refund_cents is null or cumulative_refund_cents >= 0),
  original_commission_cents integer
    check (original_commission_cents is null or original_commission_cents >= 0),
  remaining_commission_cents integer
    check (remaining_commission_cents is null or remaining_commission_cents >= 0),
  created_at timestamptz not null default now()
);

create unique index letter_vault_affiliate_adjustments_refund_uidx
  on public.letter_vault_affiliate_adjustments (commission_id, kind, cumulative_refund_cents)
  where cumulative_refund_cents is not null;

create unique index letter_vault_affiliate_adjustments_dispute_uidx
  on public.letter_vault_affiliate_adjustments (commission_id)
  where kind = 'dispute_lost';

alter table public.letter_vault_affiliate_terms_acceptances enable row level security;
alter table public.letter_vault_affiliate_adjustments enable row level security;

revoke all on table public.letter_vault_affiliate_terms_acceptances from public, anon, authenticated, service_role;
revoke all on table public.letter_vault_affiliate_adjustments from public, anon, authenticated, service_role;

grant select, insert on table public.letter_vault_affiliate_terms_acceptances to service_role;
grant select, insert on table public.letter_vault_affiliate_adjustments to service_role;
grant update on table public.letter_vault_affiliate_payouts to service_role;

create or replace function public.letter_vault_affiliate_prepare_payout(
  p_affiliate_id uuid,
  p_commission_ids uuid[],
  p_amount_cents integer,
  p_reason text,
  p_note text,
  p_now timestamptz,
  p_hold_days integer,
  p_minimum_cents integer
) returns uuid
language plpgsql
as $$
declare
  v_selected integer;
  v_eligible integer;
  v_sum integer;
  v_payout uuid;
begin
  if p_affiliate_id is null
    or p_commission_ids is null
    or cardinality(p_commission_ids) = 0
    or cardinality(p_commission_ids) <> (select count(distinct id) from unnest(p_commission_ids) as picked(id))
    or p_amount_cents is null
    or p_amount_cents < 0
    or p_reason not in ('regular', 'quarterly', 'final')
    or (p_reason = 'regular' and p_amount_cents < p_minimum_cents)
    or p_now is null
    or p_hold_days is null
    or p_hold_days < 0
    or (p_note is not null and char_length(p_note) > 200)
  then
    raise exception 'affiliate_payout_rejected';
  end if;

  with locked as (
    select affiliate_id, status, commission_cents, created_at
    from public.letter_vault_affiliate_commissions
    where id = any (p_commission_ids)
    for update
  )
  select
    count(*),
    count(*) filter (
      where affiliate_id = p_affiliate_id
        and status in ('accrued', 'payable')
        and commission_cents is not null
        and created_at <= p_now - make_interval(days => p_hold_days)
    ),
    coalesce(sum(commission_cents) filter (
      where affiliate_id = p_affiliate_id
        and status in ('accrued', 'payable')
        and commission_cents is not null
        and created_at <= p_now - make_interval(days => p_hold_days)
    ), 0)
  into v_selected, v_eligible, v_sum
  from locked;

  if v_selected <> cardinality(p_commission_ids)
    or v_eligible <> cardinality(p_commission_ids)
    or v_sum <> p_amount_cents
  then
    raise exception 'affiliate_payout_rejected';
  end if;

  insert into public.letter_vault_affiliate_payouts (
    affiliate_id, amount_cents, currency, paid_at, note, status, reason, bank_transfer_confirmed
  ) values (
    p_affiliate_id, p_amount_cents, 'eur', null, p_note, 'prepared', p_reason, false
  )
  returning id into v_payout;

  update public.letter_vault_affiliate_commissions
  set status = 'reserved',
      prepared_payout_id = v_payout,
      updated_at = p_now
  where id = any (p_commission_ids)
    and affiliate_id = p_affiliate_id
    and status in ('accrued', 'payable');

  if not found then
    raise exception 'affiliate_payout_rejected';
  end if;

  return v_payout;
end;
$$;

create or replace function public.letter_vault_affiliate_execute_payout(
  p_payout_id uuid,
  p_now timestamptz
) returns uuid
language plpgsql
as $$
declare
  v_amount integer;
  v_affiliate uuid;
  v_sum integer;
  v_count integer;
  v_updated integer;
begin
  if p_payout_id is null or p_now is null then
    raise exception 'affiliate_payout_rejected';
  end if;

  select amount_cents, affiliate_id
  into v_amount, v_affiliate
  from public.letter_vault_affiliate_payouts
  where id = p_payout_id
    and status = 'prepared'
  for update;

  if v_amount is null then
    raise exception 'affiliate_payout_rejected';
  end if;

  with locked as (
    select commission_cents
    from public.letter_vault_affiliate_commissions
    where prepared_payout_id = p_payout_id
      and affiliate_id = v_affiliate
      and status = 'reserved'
    for update
  )
  select count(*), coalesce(sum(commission_cents), 0)
  into v_count, v_sum
  from locked;

  if v_count = 0 or v_sum <> v_amount then
    raise exception 'affiliate_payout_rejected';
  end if;

  update public.letter_vault_affiliate_commissions
  set status = 'paid',
      prepared_payout_id = null,
      updated_at = p_now
  where prepared_payout_id = p_payout_id
    and affiliate_id = v_affiliate
    and status = 'reserved';

  get diagnostics v_updated = row_count;
  if v_updated <> v_count then
    raise exception 'affiliate_payout_rejected';
  end if;

  update public.letter_vault_affiliate_payouts
  set status = 'executed',
      paid_at = p_now,
      executed_at = p_now,
      bank_transfer_confirmed = true
  where id = p_payout_id
    and status = 'prepared';

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'affiliate_payout_rejected';
  end if;

  return p_payout_id;
end;
$$;

revoke all on function public.letter_vault_affiliate_prepare_payout(uuid, uuid[], integer, text, text, timestamptz, integer, integer)
  from public, anon, authenticated;
revoke all on function public.letter_vault_affiliate_execute_payout(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.letter_vault_affiliate_prepare_payout(uuid, uuid[], integer, text, text, timestamptz, integer, integer)
  to service_role;
grant execute on function public.letter_vault_affiliate_execute_payout(uuid, timestamptz)
  to service_role;

revoke all on function public.letter_vault_affiliate_record_payout(uuid, uuid[], integer, timestamptz, text, timestamptz, integer)
  from public, anon, authenticated, service_role;

commit;
