-- Affiliate tax resolution. NOT APPLIED to production.
-- Run only after 031_affiliate_seller_tax_decision.sql.
-- Adds an append-only history table and one locked decision function.
-- Does not update purchases, letters, entitlements, delivery, or executed payouts.
-- Does not backfill or release existing unresolved commissions.

begin;

alter table public.letter_vault_affiliate_commissions
  drop constraint letter_vault_affiliate_commissions_tax_decision_source_check;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_tax_decision_source_check
  check (
    tax_decision_source is null
    or tax_decision_source in (
      'hr_flat_rate_not_in_vat',
      'stripe_tax_complete',
      'unresolved',
      'owner_documented_vat'
    )
  );

create table public.letter_vault_affiliate_tax_resolutions (
  id uuid primary key default gen_random_uuid(),
  commission_id uuid not null
    references public.letter_vault_affiliate_commissions (id),
  prior_status text not null,
  prior_tax_decision_source text,
  prior_amount_tax_cents integer,
  prior_commission_base_cents integer,
  prior_commission_cents integer,
  prior_buyer_country text,
  prior_tax_regime_effective_from timestamptz,
  decision_source text not null
    check (decision_source in ('hr_flat_rate_not_in_vat', 'owner_documented_vat')),
  amount_total_cents integer not null
    check (amount_total_cents >= 0),
  amount_tax_cents integer not null
    check (amount_tax_cents >= 0),
  commission_base_cents integer not null
    check (commission_base_cents >= 0),
  commission_cents integer not null
    check (commission_cents >= 0),
  buyer_country text,
  tax_regime_effective_from timestamptz,
  reason text not null
    check (char_length(reason) between 1 and 500),
  document_ref text not null
    check (char_length(document_ref) between 1 and 200),
  approved_at timestamptz not null,
  created_at timestamptz not null default now()
);

create unique index letter_vault_affiliate_tax_resolutions_commission_uidx
  on public.letter_vault_affiliate_tax_resolutions (commission_id);

alter table public.letter_vault_affiliate_tax_resolutions enable row level security;

revoke all on table public.letter_vault_affiliate_tax_resolutions
  from public, anon, authenticated, service_role;

grant select on table public.letter_vault_affiliate_tax_resolutions to service_role;

create function public.letter_vault_affiliate_resolve_tax(
  p_commission_id uuid,
  p_decision_source text,
  p_amount_total_cents integer,
  p_amount_tax_cents integer,
  p_regime_effective_from timestamptz,
  p_reason text,
  p_document_ref text,
  p_approved_at timestamptz
) returns uuid
language plpgsql
as $$
declare
  v_status text;
  v_total integer;
  v_refund integer;
  v_prepared uuid;
  v_country text;
  v_created timestamptz;
  v_bps integer;
  v_purchase uuid;
  v_prior_source text;
  v_prior_tax integer;
  v_prior_base integer;
  v_prior_commission integer;
  v_prior_regime timestamptz;
  v_currency text;
  v_purchase_total integer;
  v_tax integer;
  v_base integer;
  v_commission integer;
  v_regime timestamptz;
  v_id uuid;
  v_updated integer;
begin
  if p_commission_id is null
    or p_approved_at is null
    or p_reason is null
    or char_length(btrim(p_reason)) = 0
    or char_length(p_reason) > 500
    or p_document_ref is null
    or char_length(btrim(p_document_ref)) = 0
    or char_length(p_document_ref) > 200
    or p_amount_total_cents is null
    or p_decision_source not in ('hr_flat_rate_not_in_vat', 'owner_documented_vat')
  then
    raise exception 'affiliate_tax_resolution_rejected';
  end if;

  select
    status,
    amount_total_cents,
    refund_amount_cents,
    prepared_payout_id,
    buyer_country,
    created_at,
    commission_bps,
    purchase_id,
    tax_decision_source,
    amount_tax_cents,
    commission_base_cents,
    commission_cents,
    tax_regime_effective_from
  into
    v_status,
    v_total,
    v_refund,
    v_prepared,
    v_country,
    v_created,
    v_bps,
    v_purchase,
    v_prior_source,
    v_prior_tax,
    v_prior_base,
    v_prior_commission,
    v_prior_regime
  from public.letter_vault_affiliate_commissions
  where id = p_commission_id
  for update;

  if not found
    or v_status is distinct from 'tax_unresolved'
    or v_refund is not null
    or v_prepared is not null
    or v_bps is distinct from 2000
    or v_total is distinct from p_amount_total_cents
  then
    raise exception 'affiliate_tax_resolution_rejected';
  end if;

  select integration_currency, amount_total
  into v_currency, v_purchase_total
  from public.letter_vault_stripe_purchases
  where id = v_purchase;

  if v_currency is distinct from 'eur'
    or v_purchase_total is distinct from v_total
  then
    raise exception 'affiliate_tax_resolution_rejected';
  end if;

  if p_decision_source = 'hr_flat_rate_not_in_vat' then
    if v_country is distinct from 'HR'
      or p_regime_effective_from is null
      or v_created < p_regime_effective_from
      or p_amount_tax_cents is distinct from 0
    then
      raise exception 'affiliate_tax_resolution_rejected';
    end if;
    v_tax := 0;
    v_regime := p_regime_effective_from;
  else
    if p_regime_effective_from is not null
      or p_amount_tax_cents is null
      or p_amount_tax_cents < 0
      or p_amount_tax_cents > v_total
    then
      raise exception 'affiliate_tax_resolution_rejected';
    end if;
    v_tax := p_amount_tax_cents;
    v_regime := null;
  end if;

  v_base := v_total - v_tax;
  v_commission := ((v_base * 2000) + 5000) / 10000;

  insert into public.letter_vault_affiliate_tax_resolutions (
    commission_id,
    prior_status,
    prior_tax_decision_source,
    prior_amount_tax_cents,
    prior_commission_base_cents,
    prior_commission_cents,
    prior_buyer_country,
    prior_tax_regime_effective_from,
    decision_source,
    amount_total_cents,
    amount_tax_cents,
    commission_base_cents,
    commission_cents,
    buyer_country,
    tax_regime_effective_from,
    reason,
    document_ref,
    approved_at
  ) values (
    p_commission_id,
    v_status,
    v_prior_source,
    v_prior_tax,
    v_prior_base,
    v_prior_commission,
    v_country,
    v_prior_regime,
    p_decision_source,
    v_total,
    v_tax,
    v_base,
    v_commission,
    v_country,
    v_regime,
    btrim(p_reason),
    btrim(p_document_ref),
    p_approved_at
  )
  returning id into v_id;

  update public.letter_vault_affiliate_commissions
  set tax_status = 'reported',
      amount_tax_cents = v_tax,
      commission_base_cents = v_base,
      commission_cents = v_commission,
      original_commission_cents = v_commission,
      status = 'accrued',
      tax_decision_source = p_decision_source,
      tax_regime_effective_from = v_regime,
      updated_at = p_approved_at
  where id = p_commission_id
    and status = 'tax_unresolved'
    and refund_amount_cents is null
    and prepared_payout_id is null;

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'affiliate_tax_resolution_rejected';
  end if;

  return v_id;
end;
$$;

revoke all on function public.letter_vault_affiliate_resolve_tax(
  uuid, text, integer, integer, timestamptz, text, text, timestamptz
) from public, anon, authenticated;

grant execute on function public.letter_vault_affiliate_resolve_tax(
  uuid, text, integer, integer, timestamptz, text, text, timestamptz
) to service_role;

commit;
