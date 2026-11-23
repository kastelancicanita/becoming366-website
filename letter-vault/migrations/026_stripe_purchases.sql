-- Stripe purchases and webhook event progress.
-- One purchase per Checkout Session. One event row per Stripe event id.
-- A repeated event updates the existing rows. It does not insert a second
-- purchase or a second entitlement link.
-- amount_tax NULL means Stripe did not report tax. It is not zero.
-- Does not store card data, Stripe secrets, access codes, or letter content.
-- Does not change letter_vault_entitlements or letter_vault_schema_meta.
-- Entitlement insert idempotency stays on migration 024:
-- source = 'stripe' and external_order_ref = checkout_session_id.
-- Apply once. A failed halfway run is not repaired by CREATE TABLE IF NOT EXISTS.

create table if not exists public.letter_vault_stripe_purchases (
  id uuid primary key default gen_random_uuid(),
  checkout_session_id text not null,
  payment_intent_id text,
  livemode boolean not null,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'fulfilled', 'failed')),
  entitlement_id uuid,
  price_id text not null,
  product_type text not null,
  collection_mechanism text not null,
  letters_allowed integer not null,
  integration_currency text not null,
  amount_subtotal integer not null,
  amount_total integer not null,
  amount_tax integer,
  presentment_currency text,
  presentment_amount integer,
  customer_email text,
  customer_name text,
  billing_line1 text,
  billing_line2 text,
  billing_city text,
  billing_state text,
  billing_postal_code text,
  billing_country text,
  tax_ids jsonb,
  failure_code text,
  fulfilled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint letter_vault_stripe_purchases_session_unique
    unique (checkout_session_id),
  constraint letter_vault_stripe_purchases_entitlement_unique
    unique (entitlement_id),
  constraint letter_vault_stripe_purchases_entitlement_fk
    foreign key (entitlement_id)
    references public.letter_vault_entitlements (id),
  constraint letter_vault_stripe_purchases_session_shape
    check (checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{8,247}$'),
  constraint letter_vault_stripe_purchases_livemode_session
    check (
      (livemode = true and checkout_session_id ~ '^cs_live_')
      or (livemode = false and checkout_session_id ~ '^cs_test_')
    ),
  constraint letter_vault_stripe_purchases_payment_intent_shape
    check (
      payment_intent_id is null
      or (
        payment_intent_id ~ '^pi_(test|live)_[A-Za-z0-9]+$'
        and (
          (livemode = true and payment_intent_id ~ '^pi_live_')
          or (livemode = false and payment_intent_id ~ '^pi_test_')
        )
      )
    ),
  constraint letter_vault_stripe_purchases_package
    check (
      (
        product_type = 'SINGLE'
        and collection_mechanism = 'SINGLE'
        and letters_allowed = 1
      )
      or (
        product_type = 'COLLECTION'
        and collection_mechanism = 'FREE_COLLECTION'
        and letters_allowed = 5
      )
      or (
        product_type = 'COLLECTION'
        and collection_mechanism = 'FIXED_MILESTONES'
        and letters_allowed = 5
      )
      or (
        product_type = 'COLLECTION'
        and collection_mechanism = 'RECURRING'
        and letters_allowed = 5
      )
    ),
  constraint letter_vault_stripe_purchases_currency
    check (integration_currency = 'eur'),
  constraint letter_vault_stripe_purchases_amounts
    check (amount_subtotal >= 1 and amount_total >= 1),
  constraint letter_vault_stripe_purchases_tax_unknown_or_reported
    check (amount_tax is null or amount_tax >= 0),
  constraint letter_vault_stripe_purchases_presentment_pair
    check (
      (presentment_currency is null and presentment_amount is null)
      or (
        presentment_currency is not null
        and presentment_amount is not null
        and presentment_currency ~ '^[a-z]{3}$'
        and presentment_amount >= 1
      )
    ),
  constraint letter_vault_stripe_purchases_country
    check (billing_country is null or billing_country ~ '^[A-Z]{2}$'),
  constraint letter_vault_stripe_purchases_tax_ids_array
    check (tax_ids is null or jsonb_typeof(tax_ids) = 'array'),
  constraint letter_vault_stripe_purchases_failure_code
    check (failure_code is null or char_length(failure_code) <= 80),
  constraint letter_vault_stripe_purchases_fulfilled_link
    check (processing_status <> 'fulfilled' or entitlement_id is not null)
);

create index if not exists letter_vault_stripe_purchases_status_idx
  on public.letter_vault_stripe_purchases (processing_status);

create table if not exists public.letter_vault_stripe_events (
  id uuid primary key default gen_random_uuid(),
  stripe_event_id text not null,
  purchase_id uuid not null,
  event_type text not null,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'fulfilled', 'failed')),
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint letter_vault_stripe_events_event_unique
    unique (stripe_event_id),
  constraint letter_vault_stripe_events_purchase_fk
    foreign key (purchase_id)
    references public.letter_vault_stripe_purchases (id),
  constraint letter_vault_stripe_events_event_shape
    check (stripe_event_id ~ '^evt_[A-Za-z0-9]+$'),
  constraint letter_vault_stripe_events_type_length
    check (char_length(event_type) between 1 and 120)
);

create index if not exists letter_vault_stripe_events_purchase_idx
  on public.letter_vault_stripe_events (purchase_id);

alter table public.letter_vault_stripe_purchases enable row level security;
alter table public.letter_vault_stripe_events enable row level security;

revoke all on table public.letter_vault_stripe_purchases from public;
revoke all on table public.letter_vault_stripe_purchases from anon;
revoke all on table public.letter_vault_stripe_purchases from authenticated;
revoke all on table public.letter_vault_stripe_events from public;
revoke all on table public.letter_vault_stripe_events from anon;
revoke all on table public.letter_vault_stripe_events from authenticated;

grant select, insert, update, delete
  on table public.letter_vault_stripe_purchases
  to service_role;
grant select, insert, update, delete
  on table public.letter_vault_stripe_events
  to service_role;

create or replace function public.letter_vault_stripe_purchase_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_product text;
  v_mechanism text;
  v_letters integer;
begin
  if tg_op = 'UPDATE' then
    if new.checkout_session_id is distinct from old.checkout_session_id
       or new.livemode is distinct from old.livemode
       or new.price_id is distinct from old.price_id
       or new.product_type is distinct from old.product_type
       or new.collection_mechanism is distinct from old.collection_mechanism
       or new.letters_allowed is distinct from old.letters_allowed
    then
      raise exception 'stripe_purchase_identity_locked';
    end if;

    if old.entitlement_id is not null
       and new.entitlement_id is distinct from old.entitlement_id
    then
      raise exception 'stripe_purchase_entitlement_locked';
    end if;

    if old.processing_status = 'fulfilled'
       and (
         new.processing_status is distinct from 'fulfilled'
         or new.entitlement_id is distinct from old.entitlement_id
         or new.amount_subtotal is distinct from old.amount_subtotal
         or new.amount_total is distinct from old.amount_total
         or new.amount_tax is distinct from old.amount_tax
         or new.integration_currency is distinct from old.integration_currency
         or new.presentment_currency is distinct from old.presentment_currency
         or new.presentment_amount is distinct from old.presentment_amount
         or new.payment_intent_id is distinct from old.payment_intent_id
       )
    then
      raise exception 'stripe_purchase_already_fulfilled';
    end if;
  end if;

  if new.entitlement_id is not null
     and (
       tg_op = 'INSERT'
       or (tg_op = 'UPDATE' and old.entitlement_id is distinct from new.entitlement_id)
     )
  then
    select e.product_type, e.collection_mechanism, e.letters_allowed
      into v_product, v_mechanism, v_letters
    from public.letter_vault_entitlements e
    where e.id = new.entitlement_id;

    if not found then
      raise exception 'stripe_purchase_entitlement_not_found';
    end if;

    if v_product is distinct from new.product_type
       or v_mechanism is distinct from new.collection_mechanism
       or v_letters is distinct from new.letters_allowed
    then
      raise exception 'stripe_purchase_entitlement_mismatch';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.letter_vault_stripe_event_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.stripe_event_id is distinct from old.stripe_event_id
       or new.purchase_id is distinct from old.purchase_id
       or new.event_type is distinct from old.event_type
    then
      raise exception 'stripe_event_identity_locked';
    end if;

    if old.processing_status = 'fulfilled'
       and new.processing_status is distinct from 'fulfilled'
    then
      raise exception 'stripe_event_already_fulfilled';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists letter_vault_stripe_purchases_guard
  on public.letter_vault_stripe_purchases;
create trigger letter_vault_stripe_purchases_guard
  before insert or update on public.letter_vault_stripe_purchases
  for each row
  execute function public.letter_vault_stripe_purchase_guard();

drop trigger if exists letter_vault_stripe_events_guard
  on public.letter_vault_stripe_events;
create trigger letter_vault_stripe_events_guard
  before insert or update on public.letter_vault_stripe_events
  for each row
  execute function public.letter_vault_stripe_event_guard();

revoke all on function public.letter_vault_stripe_purchase_guard() from public;
revoke all on function public.letter_vault_stripe_purchase_guard() from anon;
revoke all on function public.letter_vault_stripe_purchase_guard() from authenticated;
revoke all on function public.letter_vault_stripe_event_guard() from public;
revoke all on function public.letter_vault_stripe_event_guard() from anon;
revoke all on function public.letter_vault_stripe_event_guard() from authenticated;

grant execute on function public.letter_vault_stripe_purchase_guard() to service_role;
grant execute on function public.letter_vault_stripe_event_guard() to service_role;

comment on table public.letter_vault_stripe_purchases is
  'One Stripe Checkout purchase. No card data, secrets, access codes, or letter content. amount_tax NULL means unreported, not zero.';

comment on table public.letter_vault_stripe_events is
  'One row per Stripe event id. A retry updates this row and the purchase. A different event for the same session points at the same purchase.';

comment on column public.letter_vault_stripe_purchases.amount_tax is
  'Tax minor units reported by Stripe. NULL means Stripe did not report tax.';

comment on column public.letter_vault_stripe_purchases.entitlement_id is
  'At most one entitlement. Once set, the link cannot move to another entitlement.';
