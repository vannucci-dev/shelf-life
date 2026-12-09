-- Household-aware digest, recipe cache and photo clean-up (task 23).
-- Run with `npx supabase test db`.
--
-- Ana and Ben share a household; each gets its items at their own time and
-- with their own "soon" window. Cy lives alone. Dee joins Ana's household
-- without bringing her items, so her old household and its photos go.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(22);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.household_of(uid uuid) returns uuid language sql as $$
  select household_id from public.household_members where user_id = uid
$$;

create function pg_temp.secret() returns text language sql as $$
  select secret from private.digest_config
$$;

insert into auth.users (id, email)
values
  ('a2300000-0000-4000-8000-000000000001', 'ana@example.test'),
  ('a2300000-0000-4000-8000-000000000002', 'ben@example.test'),
  ('a2300000-0000-4000-8000-000000000003', 'cy@example.test'),
  ('a2300000-0000-4000-8000-000000000004', 'dee@example.test');

select set_config('test.ana_h', pg_temp.household_of('a2300000-0000-4000-8000-000000000001')::text, true);
select set_config('test.dee_h', pg_temp.household_of('a2300000-0000-4000-8000-000000000004')::text, true);

-- Ben and Dee join Ana's household -----------------------------------------------------

-- Dee has a photo of her own first.
select pg_temp.act_as('a2300000-0000-4000-8000-000000000004');
insert into public.items (id, owner_id, name, location, expiry_kind, thumbnail_path)
values ('d2300000-0000-4000-8000-000000000001', 'a2300000-0000-4000-8000-000000000004', 'Dee''s jam',
        'pantry', 'none', current_setting('test.dee_h') || '/jam-thumb.jpg');

select pg_temp.act_as('a2300000-0000-4000-8000-000000000001');
select set_config('test.code', public.create_invite() ->> 'code', true);
select pg_temp.act_as('a2300000-0000-4000-8000-000000000002');
select public.join_household(current_setting('test.code'), true);
select pg_temp.act_as('a2300000-0000-4000-8000-000000000004');
select public.join_household(current_setting('test.code'), false);
reset role;

select is(pg_temp.household_of('a2300000-0000-4000-8000-000000000002')::text, current_setting('test.ana_h'),
  'Ben is in Ana''s household');

-- Settings: Ana at 18:00 with 3 "soon" days, Ben at 19:00 with 1, Cy at 18:00.
insert into public.settings (id, owner_id, notifications_enabled, digest_time, time_zone, expiring_soon_days)
values
  ('a2300000-0000-4000-8000-000000000001', 'a2300000-0000-4000-8000-000000000001', true, '18:00', 'Europe/London', 3),
  ('a2300000-0000-4000-8000-000000000002', 'a2300000-0000-4000-8000-000000000002', true, '19:00', 'Europe/London', 1),
  ('a2300000-0000-4000-8000-000000000003', 'a2300000-0000-4000-8000-000000000003', true, '18:00', 'Europe/London', 3);

insert into public.push_subscriptions (owner_id, endpoint, p256dh, auth)
values
  ('a2300000-0000-4000-8000-000000000001', 'https://push.example.test/ana', 'k', 'a'),
  ('a2300000-0000-4000-8000-000000000002', 'https://push.example.test/ben', 'k', 'a'),
  ('a2300000-0000-4000-8000-000000000003', 'https://push.example.test/cy', 'k', 'a');

-- Items: Ana added milk, Ben added yogurt; both are the household's. Cy has soup.
select pg_temp.act_as('a2300000-0000-4000-8000-000000000001');
insert into public.items (id, owner_id, name, location, expiry_date, expiry_kind)
values ('d2300000-0000-4000-8000-000000000011', 'a2300000-0000-4000-8000-000000000001', 'Milk', 'fridge', '2026-12-08', 'use_by');
select pg_temp.act_as('a2300000-0000-4000-8000-000000000002');
insert into public.items (id, owner_id, name, location, expiry_date, expiry_kind)
values ('d2300000-0000-4000-8000-000000000012', 'a2300000-0000-4000-8000-000000000002', 'Yogurt', 'fridge', '2026-12-10', 'use_by');
select pg_temp.act_as('a2300000-0000-4000-8000-000000000003');
insert into public.items (id, owner_id, name, location, expiry_date, expiry_kind, thumbnail_path)
values ('d2300000-0000-4000-8000-000000000013', 'a2300000-0000-4000-8000-000000000003', 'Soup', 'pantry', '2026-12-08', 'use_by',
        pg_temp.household_of('a2300000-0000-4000-8000-000000000003') || '/soup-thumb.jpg');
reset role;

-- The digest -----------------------------------------------------------------------

create temp table run18 as
  select * from due_digests(pg_temp.secret(), '2026-12-07 18:05+00');

select is(
  (select array_agg(owner_id order by owner_id) from run18),
  array['a2300000-0000-4000-8000-000000000001'::uuid, 'a2300000-0000-4000-8000-000000000003'::uuid],
  'at 18:05 Ana and Cy are due, Ben (19:00) is not');
select is(
  (select array_agg(i ->> 'name' order by i ->> 'name') from run18, jsonb_array_elements(items) as e (i)
   where owner_id = 'a2300000-0000-4000-8000-000000000001'),
  array['Milk', 'Yogurt'],
  'Ana''s digest lists the household''s items, including the one Ben added');
select is(
  (select household_id::text from run18 where owner_id = 'a2300000-0000-4000-8000-000000000001'),
  current_setting('test.ana_h'), 'the digest says which household it is for');
select is(
  (select array_agg(i ->> 'name') from run18, jsonb_array_elements(items) as e (i)
   where owner_id = 'a2300000-0000-4000-8000-000000000003'),
  array['Soup'], 'Cy only gets his own household''s items');

create temp table run19 as
  select * from due_digests(pg_temp.secret(), '2026-12-07 19:05+00');

select is(
  (select array_agg(owner_id) from run19),
  array['a2300000-0000-4000-8000-000000000002'::uuid], 'Ben gets his digest at his own time');
select is(
  (select array_agg(i ->> 'name') from run19, jsonb_array_elements(items) as e (i)),
  array['Milk'], 'with his own one-day window, so the yogurt is not listed yet');
select is(
  (select jsonb_array_length(subscriptions) from run19), 1,
  'only Ben''s own devices get his digest');

-- The recipe cache -------------------------------------------------------------------

select ok(
  not has_function_privilege('authenticated', 'public.read_recipe_suggestions(uuid, text)', 'execute'),
  'signed-in clients cannot read the recipe cache');

select save_recipe_suggestions('a2300000-0000-4000-8000-000000000001', repeat('a', 64), '[{"title":"Pie"}]', 'm');

select is(
  (select recipes -> 0 ->> 'title' from read_recipe_suggestions('a2300000-0000-4000-8000-000000000002', repeat('a', 64))),
  'Pie', 'Ben reads the answer Ana''s search cached');
select is(
  (select count(*)::int from read_recipe_suggestions('a2300000-0000-4000-8000-000000000003', repeat('a', 64))),
  0, 'another household does not see it');
select is(
  (select count(*)::int from read_recipe_suggestions('a2300000-0000-4000-8000-000000000001', repeat('b', 64))),
  0, 'a different key (other items or diet) is a miss');

-- Photos of deleted items ---------------------------------------------------------------

select ok(
  not has_function_privilege('authenticated', 'public.orphaned_photos(text, integer)', 'execute'),
  'signed-in clients cannot list orphaned photos');
select ok(
  not has_function_privilege('authenticated', 'public.forget_photos(text, text[])', 'execute'),
  'signed-in clients cannot forget photos');
select throws_ok(
  $$ select * from orphaned_photos('wrong') $$, '42501', 'bad digest secret',
  'a wrong secret is refused');

select ok(
  not exists (select 1 from public.households where id = current_setting('test.dee_h')::uuid),
  'Dee''s old household went when she joined without her items');
select is(
  (select array_agg(p order by p) from orphaned_photos(pg_temp.secret()) as p),
  array[current_setting('test.dee_h') || '/jam-thumb.jpg', current_setting('test.dee_h') || '/jam.jpg'],
  'its photo and the full photo beside it are queued for removal');

-- A photo still used by an item is never handed out.
select set_config('test.cy_soup', (select thumbnail_path from public.items
  where id = 'd2300000-0000-4000-8000-000000000013'), true);
insert into public.items (id, owner_id, household_id, name, location, expiry_kind, thumbnail_path)
values ('d2300000-0000-4000-8000-000000000014', 'a2300000-0000-4000-8000-000000000003',
        pg_temp.household_of('a2300000-0000-4000-8000-000000000003'), 'Soup copy', 'pantry', 'none',
        current_setting('test.cy_soup'));
delete from public.items where id = 'd2300000-0000-4000-8000-000000000013';
select ok(
  current_setting('test.cy_soup') not in (select * from orphaned_photos(pg_temp.secret())),
  'a photo another item still points to is not removed');
select ok(
  not exists (select 1 from private.photo_cleanup where path = current_setting('test.cy_soup')),
  'and it leaves the queue');

-- Soft deletes keep the photo (the item can still sync back).
update public.items set deleted_at = now() where id = 'd2300000-0000-4000-8000-000000000014';
select is(
  (select count(*)::int from orphaned_photos(pg_temp.secret())), 2,
  'a soft-deleted item keeps its photo');

select forget_photos(pg_temp.secret(), array[current_setting('test.dee_h') || '/jam-thumb.jpg']);
select is(
  (select array_agg(p) from orphaned_photos(pg_temp.secret()) as p),
  array[current_setting('test.dee_h') || '/jam.jpg'], 'removed photos are forgotten');

-- Deleting the last member's account deletes the household, which queues its photos.
delete from auth.users where id = 'a2300000-0000-4000-8000-000000000003';
select ok(
  current_setting('test.cy_soup') in (select * from orphaned_photos(pg_temp.secret())),
  'when the last member''s account goes, the household''s photos are queued');

select * from finish();
rollback;
