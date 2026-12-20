-- Rollback for 030_affiliate_terms_and_settlement.sql. NOT APPLIED.
--
-- Local recovery only. Do not run on staging. Do not run on production
-- unless 030 has been applied there and a separate recovery is approved.
--
-- Returns the affiliate tables to the post-029 shape. It does not drop
-- partners, commissions, purchases, entitlements, letters, or delivery rows.
-- It refuses while an acceptance, adjustment, reserved commission,
-- terminated partner, or non-executed payout exists.

begin;

do $$
begin
  if to_regclass('public.letter_vault_affiliate_terms_acceptances') is null
    or to_regclass('public.letter_vault_affiliate_adjustments') is null then
    raise exception 'rollback_blocked_030_not_present';
  end if;
  if exists (select 1 from public.letter_vault_affiliate_terms_acceptances) then
    raise exception 'rollback_blocked_acceptances_exist';
  end if;
  if exists (select 1 from public.letter_vault_affiliate_adjustments) then
    raise exception 'rollback_blocked_adjustments_exist';
  end if;
  if exists (
    select 1
    from public.letter_vault_affiliates
    where status = 'terminated'
  ) then
    raise exception 'rollback_blocked_terminated_partner';
  end if;
  if exists (
    select 1
    from public.letter_vault_affiliate_commissions
    where prepared_payout_id is not null
      or original_commission_cents is not null
      or status in ('reserved', 'refund_unresolved')
  ) then
    raise exception 'rollback_blocked_commission_state';
  end if;
  if exists (
    select 1
    from public.letter_vault_affiliate_payouts
    where status is distinct from 'executed'
      or paid_at is null
  ) then
    raise exception 'rollback_blocked_payout_state';
  end if;
end $$;

drop function if exists public.letter_vault_affiliate_prepare_payout(uuid, uuid[], integer, text, text, timestamptz, integer, integer);
drop function if exists public.letter_vault_affiliate_execute_payout(uuid, timestamptz);

alter table public.letter_vault_affiliate_commissions
  drop constraint if exists letter_vault_affiliate_commissions_prepared_payout_fk;

drop table public.letter_vault_affiliate_terms_acceptances;
drop table public.letter_vault_affiliate_adjustments;

alter table public.letter_vault_affiliate_commissions
  drop constraint letter_vault_affiliate_commissions_tax_pair;
alter table public.letter_vault_affiliate_commissions
  drop constraint letter_vault_affiliate_commissions_status_check;
alter table public.letter_vault_affiliate_commissions
  drop column original_commission_cents,
  drop column prepared_payout_id;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_status_check
  check (status in (
    'tax_unresolved',
    'accrued',
    'voided',
    'disputed',
    'payable',
    'paid',
    'reversed'
  ));

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_tax_pair
  check (
    (
      tax_status = 'unresolved'
      and commission_base_cents is null
      and commission_cents is null
      and status in ('tax_unresolved', 'voided', 'disputed', 'reversed')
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

alter table public.letter_vault_affiliates
  drop constraint letter_vault_affiliates_status_check;
alter table public.letter_vault_affiliates
  add constraint letter_vault_affiliates_status_check
  check (status in ('pending', 'active', 'paused'));

alter table public.letter_vault_affiliate_payouts
  drop column status,
  drop column reason,
  drop column executed_at,
  drop column bank_transfer_confirmed;
alter table public.letter_vault_affiliate_payouts
  alter column paid_at set not null;

grant execute on function public.letter_vault_affiliate_record_payout(uuid, uuid[], integer, timestamptz, text, timestamptz, integer)
  to service_role;

commit;
