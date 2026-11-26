-- Rollback for 029_affiliate_payment_intent_shape.sql. NOT APPLIED.
--
-- One statement. If any commission already stores a real Stripe payment
-- intent id, the check raises and the constraint is left unchanged.
-- A failure inside the block undoes the drop as well, so the old rule
-- cannot replace the new one only halfway. No rows are deleted or updated.

do $$
begin
  if exists (
    select 1
    from public.letter_vault_affiliate_commissions
    where payment_intent_id is not null
      and payment_intent_id !~ '^pi_(test|live)_[A-Za-z0-9]+$'
  ) then
    raise exception 'rollback_blocked_incompatible_payment_intent';
  end if;

  alter table public.letter_vault_affiliate_commissions
    drop constraint letter_vault_affiliate_commissions_payment_intent_shape;

  alter table public.letter_vault_affiliate_commissions
    add constraint letter_vault_affiliate_commissions_payment_intent_shape
    check (
      payment_intent_id is null
      or payment_intent_id ~ '^pi_(test|live)_[A-Za-z0-9]+$'
    );
end $$;
