-- Roll back 034_shop_email_note.sql on a non-production project only.
-- Drops the shop email note column. Does not drop products or orders.
-- Do not run this against production.

alter table public.products
  drop column if exists email_note;
