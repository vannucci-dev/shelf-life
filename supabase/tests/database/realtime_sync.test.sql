-- Live sync (Req 7.3, 11): the synced tables are published to Supabase
-- Realtime, so devices hear about each other's writes. Run with `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(4);

select ok(exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t),
          t || ' is published to Realtime')
from unnest(array['items', 'user_product_overrides', 'saved_recipes', 'settings']) as t;

select * from finish();
rollback;
