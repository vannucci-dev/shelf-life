-- Row-level security, last-write-wins and cascade tests for the initial schema (task 8).
-- Run with `npx supabase test db` against a local stack.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(31);

-- Two users. auth.uid() reads the `sub` claim of the request JWT.
insert into auth.users (id, email)
values
  ('11111111-1111-4111-8111-111111111111', 'alice@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'bob@example.test');

insert into public.products (barcode, name, source)
values ('5000112548167', 'Semi-skimmed milk', 'open_food_facts');

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.act_as_anon() returns void language sql as $$
  select set_config('role', 'anon', true),
         set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
$$;

-- RLS is on everywhere ------------------------------------------------------

select ok(bool_and(c.relrowsecurity), 'RLS is enabled on every public table')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r';

-- Alice writes her own rows ------------------------------------------------

select pg_temp.act_as('11111111-1111-4111-8111-111111111111');

select lives_ok($$
  insert into public.items (id, name, location, expiry_kind, updated_at)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'Milk', 'fridge', 'use_by', '2026-12-01T10:00:00Z')
$$, 'a user can add an item; owner_id defaults to them');

select is(
  (select owner_id from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'owner_id defaults to auth.uid()');

select lives_ok($$
  insert into public.settings (id, owner_id) values (
    '11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111')
$$, 'a user can create their settings row');

select lives_ok($$
  insert into public.user_product_overrides (id, barcode, name)
  values ('aaaaaaaa-0000-4000-8000-000000000002', '5000112548167', 'Milk (mine)')
$$, 'a user can add a barcode override');

select lives_ok($$
  insert into public.saved_recipes (id, title, source)
  values ('aaaaaaaa-0000-4000-8000-000000000003', 'Pancakes', 'ai_generated')
$$, 'a user can save a recipe');

select lives_ok($$
  insert into public.push_subscriptions (endpoint, p256dh, auth)
  values ('https://push.example.test/abc', 'key', 'secret')
$$, 'a user can store a push subscription');

select throws_ok($$
  insert into public.items (id, owner_id, name, location, expiry_kind)
  values ('aaaaaaaa-0000-4000-8000-000000000009', '22222222-2222-4222-8222-222222222222',
          'Sneaky', 'fridge', 'none')
$$, '42501', null, 'a user cannot insert a row owned by someone else');

select is((select count(*)::int from public.products), 1, 'signed-in users can read products');

select throws_ok($$
  insert into public.products (barcode, name, source) values ('1234567890123', 'Fake', 'user')
$$, '42501', null, 'clients cannot write to products');

select throws_ok($$
  update public.products set name = 'Changed'
$$, '42501', null, 'clients cannot change products');

-- Last write wins -----------------------------------------------------------

update public.items set name = 'Old name', updated_at = '2026-12-01T09:00:00Z'
where id = 'aaaaaaaa-0000-4000-8000-000000000001';

select is(
  (select name from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'Milk', 'an update older than the stored row is ignored');

select set_config('test.synced_before',
  (select synced_at::text from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'), true);

update public.items set name = 'Oat milk', updated_at = '2026-12-01T11:00:00Z'
where id = 'aaaaaaaa-0000-4000-8000-000000000001';

select is(
  (select name from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'Oat milk', 'a newer update is applied');

select ok(
  (select synced_at > current_setting('test.synced_before')::timestamptz
   from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'the server restamps synced_at on every applied write');

-- Since task 20 owner_id means "added by" and a client update can't change it.
update public.items set owner_id = '22222222-2222-4222-8222-222222222222',
  updated_at = '2026-12-01T12:00:00Z'
where id = 'aaaaaaaa-0000-4000-8000-000000000001';

select is(
  (select owner_id from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'a user cannot hand a row to someone else');

-- Upserts shaped like the sync engine's pushes (task 9) ---------------------

select lives_ok($$
  insert into public.items (id, owner_id, name, location, expiry_kind, updated_at)
  values ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
          'Stale milk', 'fridge', 'use_by', '2026-12-01T09:30:00Z')
  on conflict (id) do update
    set name = excluded.name, updated_at = excluded.updated_at
$$, 'a late upsert of an older version does not fail');

select is(
  (select name from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'Oat milk', 'a late upsert of an older version leaves the newer row');

-- Another device saved an override for the same barcode under its own id.
select lives_ok($$
  insert into public.user_product_overrides (id, owner_id, barcode, name, updated_at)
  values ('aaaaaaaa-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111',
          '5000112548167', 'Semi-skimmed milk', '2099-01-01T00:00:00Z')
  on conflict (household_id, barcode) do update
    set id = excluded.id, name = excluded.name, updated_at = excluded.updated_at
$$, 'an override upsert merges on the barcode');

select is(
  (select id::text || ' ' || name from public.user_product_overrides
   where barcode = '5000112548167'),
  'aaaaaaaa-0000-4000-8000-000000000004 Semi-skimmed milk',
  'the newer override for a barcode wins, under its own id');

select lives_ok($$
  insert into public.settings (id, owner_id, expiring_soon_days, updated_at)
  values ('11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111',
          5, '2099-01-01T00:00:00Z')
  on conflict (id) do update
    set expiring_soon_days = excluded.expiring_soon_days, updated_at = excluded.updated_at
$$, 'a settings upsert keyed by the owner id works');

-- Bob sees none of it -------------------------------------------------------

select pg_temp.act_as('22222222-2222-4222-8222-222222222222');

select is((select count(*)::int from public.items), 0, 'other users cannot see items');
select is((select count(*)::int from public.settings), 0, 'other users cannot see settings');
select is((select count(*)::int from public.user_product_overrides), 0,
  'other users cannot see overrides');
select is((select count(*)::int from public.saved_recipes), 0, 'other users cannot see recipes');
select is((select count(*)::int from public.push_subscriptions), 0,
  'other users cannot see push subscriptions');

update public.items set name = 'Hacked', updated_at = '2030-01-01T00:00:00Z';
delete from public.items;

-- Signed-out visitors get nothing --------------------------------------------

select pg_temp.act_as_anon();

select throws_ok('select * from public.items', '42501', null, 'anon cannot read items');
select throws_ok('select * from public.products', '42501', null, 'anon cannot read products');

-- Back to an admin view ------------------------------------------------------

reset role;

select is(
  (select name from public.items where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'Oat milk', 'other users cannot change or delete someone else''s rows');

select is(
  (select count(*)::int from storage.buckets where id = 'thumbnails' and not public), 1,
  'a private thumbnails bucket exists');

-- Deleting the auth user removes every row they own (Req 8.3): as the last
-- member of their household, the household goes and takes the rows with it.

delete from auth.users where id = '11111111-1111-4111-8111-111111111111';

select is(
  (select count(*)::int from (
    select owner_id from public.items
    union all select owner_id from public.settings
    union all select owner_id from public.user_product_overrides
    union all select owner_id from public.saved_recipes
    union all select owner_id from public.push_subscriptions
  ) rows where owner_id = '11111111-1111-4111-8111-111111111111'),
  0, 'deleting a user cascades through every user table');

select is((select count(*)::int from public.products), 1, 'the shared product cache is kept');

select * from finish();
rollback;
