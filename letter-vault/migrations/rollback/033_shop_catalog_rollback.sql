-- Roll back 033_shop_catalog.sql on a non-production project only.
-- Drops shop orders first, then the catalog. Does not touch Letter Vault tables.
-- Do not run this against production.

drop table if exists public.orders;
drop table if exists public.products;
