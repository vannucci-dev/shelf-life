-- Daily digest selection (task 15). Run with `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(18);

-- Gina (London, 18:00) has items; Hal (New York, 18:00) has items; Ivy has
-- notifications off; Jo is on but has nothing expiring; Kit has no device.
insert into auth.users (id, email)
values
  ('77777777-7777-4777-8777-777777777771', 'gina@example.test'),
  ('77777777-7777-4777-8777-777777777772', 'hal@example.test'),
  ('77777777-7777-4777-8777-777777777773', 'ivy@example.test'),
  ('77777777-7777-4777-8777-777777777774', 'jo@example.test'),
  ('77777777-7777-4777-8777-777777777775', 'kit@example.test');

insert into public.settings (id, owner_id, notifications_enabled, digest_time, time_zone)
values
  ('77777777-7777-4777-8777-777777777771', '77777777-7777-4777-8777-777777777771', true, '18:00', 'Europe/London'),
  ('77777777-7777-4777-8777-777777777772', '77777777-7777-4777-8777-777777777772', true, '18:00', null),
  ('77777777-7777-4777-8777-777777777773', '77777777-7777-4777-8777-777777777773', false, '18:00', 'Europe/London'),
  ('77777777-7777-4777-8777-777777777774', '77777777-7777-4777-8777-777777777774', true, '18:00', 'Europe/London'),
  ('77777777-7777-4777-8777-777777777775', '77777777-7777-4777-8777-777777777775', true, '18:00', 'Europe/London');

-- Hal's zone comes only from his device.
insert into public.push_subscriptions (owner_id, endpoint, p256dh, auth, time_zone)
values
  ('77777777-7777-4777-8777-777777777771', 'https://push.example.test/gina', 'k', 'a', 'Europe/London'),
  ('77777777-7777-4777-8777-777777777772', 'https://push.example.test/hal', 'k', 'a', 'America/New_York'),
  ('77777777-7777-4777-8777-777777777773', 'https://push.example.test/ivy', 'k', 'a', null),
  ('77777777-7777-4777-8777-777777777774', 'https://push.example.test/jo', 'k', 'a', null);

insert into public.items (id, owner_id, name, location, expiry_date, expiry_kind, effective_expiry, status, deleted_at)
values
  -- Gina, on 2026-12-07 with 3 "soon" days
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Milk', 'fridge', '2026-12-05', 'use_by', null, 'active', null),
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Yogurt', 'fridge', '2026-12-20', 'use_by', '2026-12-08', 'active', null),
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Spinach', 'fridge', '2026-12-10', 'estimated', null, 'active', null),
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Rice', 'pantry', '2027-06-01', 'best_before', null, 'active', null),
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Paprika', 'spice_rack', '2026-12-01', 'none', null, 'active', null),
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Old ham', 'fridge', '2026-12-01', 'use_by', null, 'consumed', null),
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777771', 'Deleted', 'fridge', '2026-12-01', 'use_by', null, 'active', now()),
  -- Hal
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777772', 'Eggs', 'fridge', '2026-12-08', 'best_before', null, 'active', null),
  -- Ivy (notifications off)
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777773', 'Cream', 'fridge', '2026-12-07', 'use_by', null, 'active', null),
  -- Jo: nothing soon
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777774', 'Flour', 'pantry', '2027-03-01', 'best_before', null, 'active', null),
  -- Kit: soon, but no device
  (gen_random_uuid(), '77777777-7777-4777-8777-777777777775', 'Butter', 'fridge', '2026-12-07', 'use_by', null, 'active', null);

create function pg_temp.secret() returns text language sql as $$
  select secret from private.digest_config
$$;

-- Access
select ok(
  not has_function_privilege('authenticated', 'public.due_digests(text, timestamptz)', 'execute'),
  'signed-in clients cannot run the digest');
select ok(
  not has_function_privilege('anon', 'public.due_digests(text, timestamptz)', 'execute'),
  'signed-out clients cannot run the digest');
select throws_ok(
  $$ select * from due_digests('wrong', '2026-12-07 18:05+00') $$,
  '42501', 'bad digest secret', 'a wrong secret is refused');
select is(
  (select count(*)::int from cron.job where jobname = 'daily-digest' and schedule = '*/15 * * * *'),
  1, 'the digest runs every 15 minutes');

-- 17:50 in London: nobody is due yet.
select is(
  (select count(*)::int from due_digests(pg_temp.secret(), '2026-12-07 17:50+00')),
  0, 'nobody is due before their digest time');

-- 18:05 in London (13:05 in New York).
create temp table run1 as
  select * from due_digests(pg_temp.secret(), '2026-12-07 18:05+00');

select is((select count(*)::int from run1), 1, 'only Gina is due at 18:05 London time');
select is(
  (select owner_id from run1), '77777777-7777-4777-8777-777777777771'::uuid,
  'the London user is the one picked');
select is((select digest_date from run1), '2026-12-07'::date, 'the digest is for her local day');
select is((select item_count from run1), 3, 'expired and expiring-soon items are counted');
select is(
  (select array_agg(i ->> 'name' order by ord) from run1, jsonb_array_elements(items) with ordinality as e (i, ord)),
  array['Milk', 'Yogurt', 'Spinach'],
  'items are listed by effective expiry, skipping none, used up, deleted and fresh items');
select ok(
  (select bool_and((i ->> 'id')::uuid in (select id from public.items)) from run1, jsonb_array_elements(items) as e (i)),
  'each listed item carries its id, for matching a recipe (task 17)');
select is(
  (select jsonb_array_length(subscriptions) from run1), 1, 'her devices come with the digest');

select is(
  (select count(*)::int from due_digests(pg_temp.secret(), '2026-12-07 18:20+00')),
  0, 'a user gets at most one digest a day');

-- 18:05 in New York, using the zone from Hal's device.
select is(
  (select array_agg(owner_id) from due_digests(pg_temp.secret(), '2026-12-07 23:05+00')),
  array['77777777-7777-4777-8777-777777777772'::uuid],
  'the device time zone is used when settings have none');

-- A late run more than an hour after the time does not send any more.
update public.settings set digest_time = '07:00'
where owner_id = '77777777-7777-4777-8777-777777777771';
select is(
  (select count(*)::int from due_digests(pg_temp.secret(), '2026-12-08 08:30+00')),
  0, 'a digest is not sent more than an hour late');

-- A time just before midnight is still caught by the run after midnight.
update public.settings set digest_time = '23:50'
where owner_id = '77777777-7777-4777-8777-777777777771';
select is(
  (select digest_date from due_digests(pg_temp.secret(), '2026-12-09 00:00+00')),
  '2026-12-08'::date, 'a digest due at 23:50 is sent by the midnight run');

-- Saving a subscription records the device's zone.
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims',
         json_build_object('sub', '77777777-7777-4777-8777-777777777774', 'role', 'authenticated')::text, true);
select save_push_subscription('https://push.example.test/jo', 'k2', 'a2', null, 'Asia/Tokyo');
select save_push_subscription('https://push.example.test/jo', 'k3', 'a3', null, 'Not/AZone');
reset role;

select is(
  (select time_zone from public.settings where owner_id = '77777777-7777-4777-8777-777777777774'),
  'Asia/Tokyo', 'the device zone is copied to settings');
select is(
  (select time_zone from public.push_subscriptions where endpoint = 'https://push.example.test/jo'),
  'Asia/Tokyo', 'an unknown zone does not overwrite a known one');

select * from finish();
rollback;
