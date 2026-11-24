-- SQL rollback for 028_affiliates.sql. NOT APPLIED.
--
-- Drops only the affiliate tables. Purchases, entitlements, letters and
-- delivery rows stay in place. Run only after the affiliate flag is off
-- and only on the database where 028 was applied.

begin;

drop function if exists public.letter_vault_affiliate_record_payout(uuid, uuid[], integer, timestamptz, text, timestamptz, integer);

drop table if exists public.letter_vault_affiliate_payouts;
drop table if exists public.letter_vault_affiliate_commissions;
drop table if exists public.letter_vault_affiliate_sessions;
drop table if exists public.letter_vault_affiliate_login_tokens;
drop table if exists public.letter_vault_affiliates;

commit;
