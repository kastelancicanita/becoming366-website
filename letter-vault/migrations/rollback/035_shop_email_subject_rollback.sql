-- Roll back 035_shop_email_subject.sql on a non-production project only.
-- Drops the optional shop email subject. Does not drop email_note, products, or orders.
-- Do not run this against production.

alter table public.products
  drop column if exists email_subject;
