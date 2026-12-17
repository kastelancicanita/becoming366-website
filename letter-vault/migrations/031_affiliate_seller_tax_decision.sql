-- Affiliate seller tax decision. NOT APPLIED to production.
-- Run only after 030_affiliate_terms_and_settlement.sql.
-- Adds nullable columns. Does not insert, update, delete, or recalculate rows.

begin;

alter table public.letter_vault_affiliate_commissions
  add column tax_decision_source text,
  add column buyer_country text,
  add column tax_regime_effective_from timestamptz;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_tax_decision_source_check
  check (
    tax_decision_source is null
    or tax_decision_source in (
      'hr_flat_rate_not_in_vat',
      'stripe_tax_complete',
      'unresolved'
    )
  );

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_buyer_country_check
  check (buyer_country is null or buyer_country ~ '^[A-Z]{2}$');

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_tax_regime_pair_check
  check (
    (
      tax_decision_source is distinct from 'hr_flat_rate_not_in_vat'
      and tax_regime_effective_from is null
    )
    or (
      tax_decision_source = 'hr_flat_rate_not_in_vat'
      and buyer_country = 'HR'
      and tax_regime_effective_from is not null
      and amount_tax_cents = 0
    )
  );

commit;
