-- Households (task 20, Req 11.1, 11.8, 8.3, ADR-0007). Run with `npx supabase test db`.
--
-- Ann and Ben share a household; Cat is on her own. Membership is changed here
-- directly as the database owner, standing in for the join RPC of task 22.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(43);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.act_as_anon() returns void language sql as $$
  select set_config('role', 'anon', true),
         set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
$$;

create function pg_temp.household_of(uid uuid) returns uuid language sql as $$
  select household_id from public.household_members where user_id = uid
$$;

-- Every new user gets a household of their own ---------------------------------

insert into auth.users (id, email, raw_user_meta_data)
values
  ('88888888-8888-4888-8888-888888888881', 'ann@example.test', '{"full_name": "Ann Example"}'),
  ('88888888-8888-4888-8888-888888888882', 'ben@example.test', '{"name": "Ben"}'),
  ('88888888-8888-4888-8888-888888888883', 'cat@example.test', '{}');

select is(
  (select count(*)::int from public.household_members
   where user_id in ('88888888-8888-4888-8888-888888888881', '88888888-8888-4888-8888-888888888882',
                     '88888888-8888-4888-8888-888888888883') and role = 'owner'),
  3, 'each new user owns a household of their own');
select is(
  (select name from public.households
   where id = pg_temp.household_of('88888888-8888-4888-8888-888888888881')),
  'Ann''s household', 'the household is named after the user''s first name');
select is(
  (select name from public.households
   where id = pg_temp.household_of('88888888-8888-4888-8888-888888888883')),
  'My household', 'without a name it is "My household"');
select throws_ok($$
  insert into public.household_members (household_id, user_id, role)
  values (pg_temp.household_of('88888888-8888-4888-8888-888888888881'),
          '88888888-8888-4888-8888-888888888883', 'member')
$$, '23505', null, 'a person can be in only one household');

-- Ben has an item in his own household, then moves into Ann's ------------------

select pg_temp.act_as('88888888-8888-4888-8888-888888888882');
insert into public.items (id, name, location, expiry_kind)
values ('bbbbbbbb-0000-4000-8000-000000000001', 'Ben''s old cheese', 'fridge', 'none');
reset role;

select set_config('test.ben_old', pg_temp.household_of('88888888-8888-4888-8888-888888888882')::text, true);
delete from public.household_members where user_id = '88888888-8888-4888-8888-888888888882';

select is(
  (select count(*)::int from public.households where id = current_setting('test.ben_old')::uuid),
  0, 'a household is deleted when its last member leaves');
select is(
  (select count(*)::int from public.items where id = 'bbbbbbbb-0000-4000-8000-000000000001'),
  0, 'deleting a household deletes its items');

insert into public.household_members (household_id, user_id, role, joined_at)
values (pg_temp.household_of('88888888-8888-4888-8888-888888888881'),
        '88888888-8888-4888-8888-888888888882', 'member', now() + interval '1 second');

select throws_ok($$
  update public.household_members set role = 'owner'
  where user_id = '88888888-8888-4888-8888-888888888882'
$$, '23505', null, 'a household has one owner');

-- Ann adds rows; household_id is filled in by the server --------------------------

select set_config('test.cat', pg_temp.household_of('88888888-8888-4888-8888-888888888883')::text, true);

select pg_temp.act_as('88888888-8888-4888-8888-888888888881');

select lives_ok($$
  insert into public.items (id, owner_id, name, location, expiry_kind, updated_at, thumbnail_path)
  values ('aaaaaaaa-1111-4000-8000-000000000001', '88888888-8888-4888-8888-888888888881',
          'Milk', 'fridge', 'use_by', '2026-12-01T10:00:00Z',
          '88888888-8888-4888-8888-888888888881/milk-thumb.jpg')
$$, 'a member adds an item without sending a household');
select is(
  (select household_id from public.items where id = 'aaaaaaaa-1111-4000-8000-000000000001'),
  pg_temp.household_of('88888888-8888-4888-8888-888888888881'),
  'the item lands in the member''s household');
select is(public.my_household_id(), pg_temp.household_of('88888888-8888-4888-8888-888888888881'),
  'my_household_id() returns the caller''s household');

insert into public.user_product_overrides (id, owner_id, barcode, name, updated_at)
values ('aaaaaaaa-1111-4000-8000-000000000002', '88888888-8888-4888-8888-888888888881',
        '5000112548167', 'Milk', '2026-12-01T10:00:00Z');
insert into public.saved_recipes (id, title, source)
values ('aaaaaaaa-1111-4000-8000-000000000003', 'Pancakes', 'url');

select is((select count(*)::int from public.household_members), 2,
  'a member sees who is in their household');
select is((select count(*)::int from public.households), 1, 'a member sees only their household');

select throws_ok($$
  insert into public.items (id, household_id, name, location, expiry_kind)
  values ('aaaaaaaa-1111-4000-8000-000000000009',
          current_setting('test.cat')::uuid, 'Sneaky', 'fridge', 'none')
$$, '42501', null, 'a member cannot add a row to another household');

-- Ben reads and changes the household's rows ----------------------------------

select pg_temp.act_as('88888888-8888-4888-8888-888888888882');

select is((select count(*)::int from public.items), 1, 'a member sees the household''s items');
select is((select count(*)::int from public.user_product_overrides), 1,
  'a member sees the household''s barcode corrections');
select is((select count(*)::int from public.saved_recipes), 1,
  'a member sees the household''s saved recipes');

-- Shaped like a sync push from Ben's device: his id as owner.
select lives_ok($$
  insert into public.items (id, owner_id, name, location, expiry_kind, updated_at)
  values ('aaaaaaaa-1111-4000-8000-000000000001', '88888888-8888-4888-8888-888888888882',
          'Milk', 'freezer', 'use_by', '2026-12-01T11:00:00Z')
  on conflict (id) do update
    set owner_id = excluded.owner_id, location = excluded.location, updated_at = excluded.updated_at
$$, 'a member can push a change to an item someone else added');
select is(
  (select location || ' ' || owner_id from public.items where id = 'aaaaaaaa-1111-4000-8000-000000000001'),
  'freezer 88888888-8888-4888-8888-888888888881',
  'the change applies and "added by" stays Ann');

update public.items
set household_id = current_setting('test.cat')::uuid,
    updated_at = '2026-12-01T12:00:00Z'
where id = 'aaaaaaaa-1111-4000-8000-000000000001';
select is(
  (select household_id from public.items where id = 'aaaaaaaa-1111-4000-8000-000000000001'),
  pg_temp.household_of('88888888-8888-4888-8888-888888888881'),
  'a member cannot move an item to another household');

-- Ben's device saves a correction for the same barcode under its own id.
select lives_ok($$
  insert into public.user_product_overrides (id, owner_id, barcode, name, updated_at)
  values ('aaaaaaaa-2222-4000-8000-000000000002', '88888888-8888-4888-8888-888888888882',
          '5000112548167', 'Semi-skimmed milk', '2026-12-02T10:00:00Z')
  on conflict (household_id, barcode) do update
    set id = excluded.id, name = excluded.name, updated_at = excluded.updated_at
$$, 'a barcode correction upsert merges on the household and barcode');
select is(
  (select count(*)::int || ' ' || min(name) from public.user_product_overrides),
  '1 Semi-skimmed milk', 'a household has one correction per barcode');

select lives_ok($$
  insert into public.items (id, owner_id, name, location, expiry_kind)
  values ('aaaaaaaa-2222-4000-8000-000000000003', '88888888-8888-4888-8888-888888888882',
          'Bread', 'pantry', 'none')
$$, 'a member adds an item to the shared household');

select is((select count(*)::int from public.household_invites), 0,
  'invites are hidden from members who are not the owner');
select throws_ok($$
  insert into public.household_members (household_id, user_id)
  values (pg_temp.household_of('88888888-8888-4888-8888-888888888882'),
          '88888888-8888-4888-8888-888888888883')
$$, '42501', null, 'clients cannot change membership directly');
select throws_ok($$
  update public.households set name = 'Mine now'
$$, '42501', null, 'clients cannot rename a household directly');

-- Photos: Ann's old-style thumbnail is readable through the item ------------------

select ok(private.can_read_photo('88888888-8888-4888-8888-888888888881/milk-thumb.jpg'),
  'a member can read a thumbnail an item in their household points to');
select ok(private.can_read_photo('88888888-8888-4888-8888-888888888881/milk.jpg'),
  'and the full photo kept beside it');
select ok(not private.can_read_photo('88888888-8888-4888-8888-888888888881/other-thumb.jpg'),
  'but not other files in another member''s folder');
select ok(private.can_write_photo(
    pg_temp.household_of('88888888-8888-4888-8888-888888888882')::text || '/new-thumb.jpg'),
  'a member can upload to the household folder');
select ok(not private.can_write_photo('88888888-8888-4888-8888-888888888881/new-thumb.jpg'),
  'a member cannot upload to another member''s folder');

-- Cat sees and changes none of it ------------------------------------------------

select pg_temp.act_as('88888888-8888-4888-8888-888888888883');

select is((select count(*)::int from public.items), 0, 'outsiders cannot see the items');
select is((select count(*)::int from public.user_product_overrides), 0,
  'outsiders cannot see the corrections');
select is((select count(*)::int from public.household_members), 1,
  'outsiders see only their own membership');
select ok(not private.can_read_photo('88888888-8888-4888-8888-888888888881/milk-thumb.jpg'),
  'outsiders cannot read the household''s photos');

update public.items set name = 'Hacked', updated_at = '2030-01-01T00:00:00Z';
delete from public.items;

reset role;
select is(
  (select count(*)::int from public.items where name <> 'Hacked'
   and household_id = pg_temp.household_of('88888888-8888-4888-8888-888888888881')),
  2, 'outsiders cannot change or delete the household''s items');

select pg_temp.act_as_anon();
select throws_ok('select * from public.households', '42501', null,
  'signed-out visitors cannot read households');
reset role;

-- The recipe cache is per household ------------------------------------------------

select save_recipe_suggestions('88888888-8888-4888-8888-888888888881', repeat('e', 64), '[{"title":"Pie"}]', 'm');
select save_recipe_suggestions('88888888-8888-4888-8888-888888888882', repeat('e', 64), '[{"title":"Soup"}]', 'm');
select is(
  (select count(*)::int || ' ' || min(recipes -> 0 ->> 'title') from public.recipe_suggestions
   where household_id = pg_temp.household_of('88888888-8888-4888-8888-888888888881')),
  '1 Soup', 'members share one recipe cache entry per key');

-- The owner's account goes: ownership passes on, items stay ---------------------------

delete from auth.users where id = '88888888-8888-4888-8888-888888888881';

select is(
  (select role from public.household_members where user_id = '88888888-8888-4888-8888-888888888882'),
  'owner', 'the longest-standing member becomes owner');
select is(
  (select count(*)::int from public.items
   where household_id = pg_temp.household_of('88888888-8888-4888-8888-888888888882')),
  2, 'the household keeps items the deleted member added');
select ok(
  (select owner_id is null from public.items where id = 'aaaaaaaa-1111-4000-8000-000000000001'),
  '"added by" becomes empty');

-- The last member's account goes: the household and its rows go too -------------------

select set_config('test.shared', pg_temp.household_of('88888888-8888-4888-8888-888888888882')::text, true);
delete from auth.users where id = '88888888-8888-4888-8888-888888888882';

select is(
  (select count(*)::int from public.households where id = current_setting('test.shared')::uuid),
  0, 'the household is deleted with its last member');
select is(
  (select count(*)::int from (
    select household_id from public.items
    union all select household_id from public.user_product_overrides
    union all select household_id from public.saved_recipes
    union all select household_id from public.recipe_suggestions
  ) rows where household_id = current_setting('test.shared')::uuid),
  0, 'and its items, corrections, saved recipes and recipe cache');
select is(
  (select count(*)::int from public.household_members
   where user_id = '88888888-8888-4888-8888-888888888883'),
  1, 'other households are untouched');

select * from finish();
rollback;
