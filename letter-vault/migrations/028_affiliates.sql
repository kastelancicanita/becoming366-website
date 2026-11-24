-- Affiliate pilot. NOT APPLIED.
-- Local source only. Do not run until a staging application is separately approved.
--
-- Adds partner, login, session, commission and manual payout tables.
-- Does not alter letter_vault_stripe_purchases, entitlements, letters,
-- delivery schedules, or letter_vault_schema_meta.schema_version.
-- Commission rows store amounts and status only. No letter content,
-- recipient, purchaser name, or card data.
--
-- Service role only. anon and authenticated receive no privileges.
-- Rollback is letter-vault/migrations/rollback/028_affiliates_rollback.sql.

begin;

create table public.letter_vault_affiliates (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  display_name text not null,
  contact_email text not null,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'paused')),
  locale text not null default 'hr'
    check (locale in ('en', 'hr')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint letter_vault_affiliates_code_unique unique (code),
  constraint letter_vault_affiliates_code_shape
    check (code ~ '^[a-z0-9]{4,32}$'),
  constraint letter_vault_affiliates_display_name_length
    check (char_length(display_name) between 1 and 80),
  constraint letter_vault_affiliates_email_length
    check (char_length(contact_email) between 3 and 200)
);

create table public.letter_vault_affiliate_login_tokens (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null
    references public.letter_vault_affiliates (id),
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint letter_vault_affiliate_login_tokens_hash_unique unique (token_hash)
);

create table public.letter_vault_affiliate_sessions (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null
    references public.letter_vault_affiliates (id),
  token_hash text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint letter_vault_affiliate_sessions_hash_unique unique (token_hash)
);

create table public.letter_vault_affiliate_commissions (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null
    references public.letter_vault_affiliates (id),
  purchase_id uuid not null
    references public.letter_vault_stripe_purchases (id),
  checkout_session_id text not null,
  payment_intent_id text,
  amount_total_cents integer not null
    check (amount_total_cents >= 0),
  amount_tax_cents integer
    check (amount_tax_cents is null or amount_tax_cents >= 0),
  tax_status text not null
    check (tax_status in ('reported', 'unresolved')),
  commission_base_cents integer
    check (commission_base_cents is null or commission_base_cents >= 0),
  commission_bps integer not null default 2000
    check (commission_bps = 2000),
  commission_cents integer
    check (commission_cents is null or commission_cents >= 0),
  status text not null
    check (status in (
      'tax_unresolved',
      'accrued',
      'voided',
      'disputed',
      'payable',
      'paid',
      'reversed'
    )),
  refund_amount_cents integer
    check (refund_amount_cents is null or refund_amount_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint letter_vault_affiliate_commissions_purchase_unique unique (purchase_id),
  constraint letter_vault_affiliate_commissions_session_unique unique (checkout_session_id),
  constraint letter_vault_affiliate_commissions_session_shape
    check (checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{8,247}$'),
  constraint letter_vault_affiliate_commissions_payment_intent_shape
    check (
      payment_intent_id is null
      or payment_intent_id ~ '^pi_(test|live)_[A-Za-z0-9]+$'
    ),
  constraint letter_vault_affiliate_commissions_tax_pair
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
    )
);

create unique index letter_vault_affiliate_commissions_payment_intent_uidx
  on public.letter_vault_affiliate_commissions (payment_intent_id)
  where payment_intent_id is not null;

create index letter_vault_affiliate_commissions_affiliate_idx
  on public.letter_vault_affiliate_commissions (affiliate_id, created_at);

create table public.letter_vault_affiliate_payouts (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null
    references public.letter_vault_affiliates (id),
  amount_cents integer not null
    check (amount_cents >= 0),
  currency text not null default 'eur'
    check (currency = 'eur'),
  paid_at timestamptz not null,
  note text
    check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now()
);

alter table public.letter_vault_affiliates enable row level security;
alter table public.letter_vault_affiliate_login_tokens enable row level security;
alter table public.letter_vault_affiliate_sessions enable row level security;
alter table public.letter_vault_affiliate_commissions enable row level security;
alter table public.letter_vault_affiliate_payouts enable row level security;

revoke all on table public.letter_vault_affiliates from public, anon, authenticated;
revoke all on table public.letter_vault_affiliate_login_tokens from public, anon, authenticated;
revoke all on table public.letter_vault_affiliate_sessions from public, anon, authenticated;
revoke all on table public.letter_vault_affiliate_commissions from public, anon, authenticated;
revoke all on table public.letter_vault_affiliate_payouts from public, anon, authenticated;

grant select, insert, update on table public.letter_vault_affiliates to service_role;
grant select, insert, update on table public.letter_vault_affiliate_login_tokens to service_role;
grant select, insert, update on table public.letter_vault_affiliate_sessions to service_role;
grant select, insert, update on table public.letter_vault_affiliate_commissions to service_role;
grant select, insert on table public.letter_vault_affiliate_payouts to service_role;

-- One transaction: reject unless the amount equals the selected payable commissions.
-- A rejected call inserts nothing and leaves commission status unchanged.
create or replace function public.letter_vault_affiliate_record_payout(
  p_affiliate_id uuid,
  p_commission_ids uuid[],
  p_amount_cents integer,
  p_paid_at timestamptz,
  p_note text,
  p_now timestamptz,
  p_hold_days integer
) returns uuid[]
language plpgsql
as $$
declare
  v_selected integer;
  v_eligible integer;
  v_sum integer;
  v_updated integer;
begin
  if p_affiliate_id is null
    or p_commission_ids is null
    or cardinality(p_commission_ids) = 0
    or cardinality(p_commission_ids) <> (select count(distinct id) from unnest(p_commission_ids) as picked(id))
    or p_amount_cents is null
    or p_amount_cents < 0
    or p_paid_at is null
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
    affiliate_id,
    amount_cents,
    currency,
    paid_at,
    note
  ) values (
    p_affiliate_id,
    p_amount_cents,
    'eur',
    p_paid_at,
    p_note
  );

  update public.letter_vault_affiliate_commissions
  set status = 'paid',
      updated_at = p_now
  where id = any (p_commission_ids)
    and affiliate_id = p_affiliate_id
    and status in ('accrued', 'payable');

  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_commission_ids) then
    raise exception 'affiliate_payout_rejected';
  end if;

  return p_commission_ids;
end;
$$;

revoke all on function public.letter_vault_affiliate_record_payout(uuid, uuid[], integer, timestamptz, text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.letter_vault_affiliate_record_payout(uuid, uuid[], integer, timestamptz, text, timestamptz, integer)
  to service_role;

commit;
