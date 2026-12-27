-- Shop catalog products and paid shop orders.
-- Does not change Letter Vault tables, Stripe purchases, or letter_vault_schema_meta.
-- Apply once in the Supabase SQL editor, staging first. Do not run from this change set against production.
-- A failed halfway run is not repaired by CREATE TABLE IF NOT EXISTS alone; drop and re-run only on a non-production project.
--
-- Book stripe_price_id is the sandbox Price ID already named in Worker source.
-- The live Price ID stays in the Worker secret STRIPE_PRICE_BOOK_LIFE and is not stored in git.
-- Before production checkout uses this table, replace the book row's stripe_price_id with that live Price ID.
-- Placeholders stay inactive. Their prices, Stripe Price IDs, and files are unset.
-- products.file_keys is a JSON array of objects: [{"key":"<private R2 object key>","label":"<buyer-facing name>"}].

create or replace function public.shop_product_files_valid(files jsonb)
returns boolean
language sql
immutable
as $$
  select jsonb_typeof(files) = 'array'
    and not exists (
      select 1
      from jsonb_array_elements(files) as item
      where jsonb_typeof(item) <> 'object'
         or coalesce(item->>'key', '') = ''
         or char_length(btrim(coalesce(item->>'label', ''))) < 1
         or char_length(item->>'label') > 120
         or (item->>'key') !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,240}$'
         or (item->>'key') like '%..%'
         or (item->>'key') like '/%'
         or (item->>'key') like '%//%'
    );
$$;

revoke all on function public.shop_product_files_valid(jsonb) from public;
revoke all on function public.shop_product_files_valid(jsonb) from anon;
revoke all on function public.shop_product_files_valid(jsonb) from authenticated;
grant execute on function public.shop_product_files_valid(jsonb) to service_role;

create table if not exists public.products (
  id text primary key,
  name text not null,
  short_description text,
  price_eur numeric(10, 2),
  stripe_price_id text,
  type text not null,
  file_keys jsonb not null default '[]'::jsonb,
  includes text[] not null default '{}',
  active boolean not null default false,
  sort_order integer not null default 0,
  email_note text,
  email_subject text,
  created_at timestamptz not null default now(),
  constraint products_id_slug
    check (id ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'),
  constraint products_name_present
    check (char_length(btrim(name)) between 1 and 160),
  constraint products_type
    check (type in ('single', 'bundle')),
  constraint products_price_positive
    check (price_eur is null or price_eur > 0),
  constraint products_stripe_price_shape
    check (stripe_price_id is null or stripe_price_id ~ '^price_[A-Za-z0-9]+$'),
  constraint products_file_keys_shape
    check (public.shop_product_files_valid(file_keys)),
  constraint products_active_ready
    check (
      active = false
      or (
        price_eur is not null
        and stripe_price_id is not null
        and (
          (type = 'single' and jsonb_array_length(file_keys) >= 1)
          or (type = 'bundle' and cardinality(includes) >= 1)
        )
      )
    )
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  customer_email text not null,
  stripe_session_id text not null,
  amount_eur numeric(10, 2) not null,
  status text not null,
  consent_given boolean not null,
  consent_text text not null,
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint orders_product_fk
    foreign key (product_id)
    references public.products (id),
  constraint orders_stripe_session_unique
    unique (stripe_session_id),
  constraint orders_session_shape
    check (stripe_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{8,247}$'),
  constraint orders_status
    check (status in ('paid', 'fulfilled')),
  constraint orders_amount_positive
    check (amount_eur > 0),
  constraint orders_email
    check (customer_email like '%@%' and char_length(customer_email) <= 320),
  constraint orders_consent_given
    check (consent_given = true),
  constraint orders_consent_text
    check (consent_text = 'I want immediate access to the digital files and I understand that I lose my 14-day right of withdrawal once the download is available.')
);

-- Earlier copies of this migration created orders without consent columns.
-- Adding the columns here lets a non-production re-run record consent.
-- Empty tables only: NOT NULL is refused if a row already exists without these values.
alter table public.orders add column if not exists consent_given boolean;
alter table public.orders add column if not exists consent_text text;
alter table public.orders add column if not exists consent_at timestamptz;
alter table public.orders alter column consent_given set not null;
alter table public.orders alter column consent_text set not null;
alter table public.orders alter column consent_at set not null;

do $$
begin
  alter table public.orders
    add constraint orders_consent_given check (consent_given = true);
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter table public.orders
    add constraint orders_consent_text check (
      consent_text = 'I want immediate access to the digital files and I understand that I lose my 14-day right of withdrawal once the download is available.'
    );
exception
  when duplicate_object then null;
end $$;

-- A staging project that already ran an earlier copy of this file keeps its products table.
-- Add the note column before the seed insert names it.
alter table public.products add column if not exists email_note text;
alter table public.products add column if not exists email_subject text;

create index if not exists products_active_sort_idx
  on public.products (active, sort_order, id);

create index if not exists orders_product_created_idx
  on public.orders (product_id, created_at desc);

alter table public.products enable row level security;
alter table public.orders enable row level security;

revoke all on table public.products from public;
revoke all on table public.products from anon;
revoke all on table public.products from authenticated;
revoke all on table public.orders from public;
revoke all on table public.orders from anon;
revoke all on table public.orders from authenticated;

grant select, insert, update
  on table public.products
  to service_role;
grant select, insert, update
  on table public.orders
  to service_role;

comment on table public.products is
  'Digital shop catalog. Browser never reads this table. stripe_price_id is server-only.';
comment on table public.orders is
  'One paid shop order per Stripe Checkout Session. Unique on stripe_session_id.';
comment on column public.products.file_keys is
  'JSON array of {key, label}. key is a private R2 object key in the book files bucket. label is the name shown in the download email. Not public URLs.';
comment on column public.products.includes is
  'Product ids delivered when this row is a bundle.';
comment on column public.products.email_note is
  'Personal note placed under the payment confirmation in the shop download email. Edit this column to change the note. Not returned to the browser.';
comment on column public.products.email_subject is
  'Optional shop download email subject. Empty means the Worker uses Your [product name] is here. Not returned to the browser.';
comment on column public.orders.status is
  'paid: recorded, download email not confirmed. fulfilled: download email sent.';

insert into public.products (
  id, name, short_description, price_eur, stripe_price_id, type, file_keys, includes, active, sort_order, email_note, email_subject
) values
  (
    'life_you_havent_lived_yet',
    'The Life You Haven''t Lived Yet',
    'The book and the workbook together, in one PDF of 142 pages.',
    19.00,
    'price_1Ul4WHS2ZQXG53XXX4HW1FL0',
    'single',
    '[{"key":"The-Life-You-Havent-Lived-Yet-Ebook-Workbook.pdf","label":"Book and workbook PDF"}]'::jsonb,
    '{}',
    true,
    10,
    'Thank you for buying my book. It''s the most personal thing I''ve made. Take your time with it, and use the workbook as you go. If something in it makes you stop and think, that''s exactly where to stay a little longer.',
    'Your book is here: The Life You Haven''t Lived Yet'
  ),
  (
    'planner_366_days_becoming_her',
    '366 Days of Becoming Her',
    'Placeholder. Price, Stripe price, and files are not set. Not for sale in this shop yet.',
    null,
    null,
    'single',
    '[]'::jsonb,
    '{}',
    false,
    20,
    'Thank you for buying the planner. Start with the read-me, pick the format that suits you, and give Day 1 a go. It''s undated on purpose, so if life gets in the way, you just turn the page and keep going.',
    null
  ),
  (
    'bundle_planner_book',
    'Planner and book',
    'Placeholder bundle. Price, Stripe price, and files are not set. Not for sale yet.',
    null,
    null,
    'bundle',
    '[]'::jsonb,
    array['planner_366_days_becoming_her', 'life_you_havent_lived_yet'],
    false,
    30,
    'Thank you for getting both. My honest suggestion: read the first chapter of the book tonight, open the planner tomorrow morning. The book gives you the why, the planner gives you somewhere to actually do it.',
    'Your planner and book are here'
  ),
  (
    'daily_reminders_366',
    '366 Daily Reminders',
    'Placeholder. Price, Stripe price, and files are not set. Not for sale yet.',
    null,
    null,
    'single',
    '[]'::jsonb,
    '{}',
    false,
    40,
    'Thank you! Save the mobile version to your phone and open today''s number. One reminder, ten seconds, done. The printable cards are for the days you want it on paper, on your desk or your mirror.',
    null
  ),
  (
    'affirmation_cards_450',
    '450 Affirmation Cards',
    'Placeholder. Price, Stripe price, and files are not set. Not for sale yet.',
    null,
    null,
    'single',
    '[]'::jsonb,
    '{}',
    false,
    50,
    'Thank you! Print, cut, and put them where you''ll actually see them. The mirror, the fridge, the car. Say them out loud if you can. It feels silly for about three days.',
    null
  )
on conflict (id) do nothing;
