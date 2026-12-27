-- Roll back 033_shop_catalog.sql on a non-production project only.
-- Drops shop orders, then the catalog, then the file-shape function.
-- Does not touch Letter Vault tables.
-- Do not run this against production.

drop table if exists public.orders;
drop table if exists public.products;
drop function if exists public.shop_product_files_valid(jsonb);
