-- Affiliate commission payment-intent shape. NOT APPLIED.
--
-- Migration 028 named the check
-- letter_vault_affiliate_commissions_payment_intent_shape
-- and required pi_test_ or pi_live_. Real Stripe payment intents are pi_
-- followed by letters and digits. Test or live mode stays on the Checkout
-- Session livemode flag, not in this identifier.
--
-- Drops and recreates only that check. No purchase, entitlement, letter,
-- or commission row is updated or deleted.

begin;

alter table public.letter_vault_affiliate_commissions
  drop constraint letter_vault_affiliate_commissions_payment_intent_shape;

alter table public.letter_vault_affiliate_commissions
  add constraint letter_vault_affiliate_commissions_payment_intent_shape
  check (
    payment_intent_id is null
    or payment_intent_id ~ '^pi_[A-Za-z0-9]+$'
  );

commit;
