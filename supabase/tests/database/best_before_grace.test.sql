-- Best-before grace in the daily digest (task 26, design §3).
-- Run with `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(6);

create function pg_temp.secret() returns text language sql as $$
  select secret from private.digest_config
$$;

insert into auth.users (id, email)
values ('b2600000-0000-4000-8000-000000000001', 'lee@example.test');

insert into public.settings (id, owner_id, notifications_enabled, digest_time, time_zone, expiring_soon_days)
values ('b2600000-0000-4000-8000-000000000001', 'b2600000-0000-4000-8000-000000000001', true, '18:00', 'Europe/London', 3);

insert into public.push_subscriptions (owner_id, endpoint, p256dh, auth)
values ('b2600000-0000-4000-8000-000000000001', 'https://push.example.test/lee', 'k', 'a');

-- The digest runs on 2026-12-08.
insert into public.items (id, owner_id, name, location, expiry_date, expiry_kind, effective_expiry)
values
  (gen_random_uuid(), 'b2600000-0000-4000-8000-000000000001', 'Crackers', 'pantry', '2026-12-01', 'best_before', null),
  (gen_random_uuid(), 'b2600000-0000-4000-8000-000000000001', 'Oats', 'pantry', '2026-11-30', 'best_before', '2026-11-30'),
  (gen_random_uuid(), 'b2600000-0000-4000-8000-000000000001', 'Ham', 'fridge', '2026-12-07', 'use_by', null),
  (gen_random_uuid(), 'b2600000-0000-4000-8000-000000000001', 'Curry', 'fridge', '2026-12-07', 'estimated', null),
  (gen_random_uuid(), 'b2600000-0000-4000-8000-000000000001', 'Pesto', 'fridge', '2027-02-01', 'best_before', '2026-12-06'),
  (gen_random_uuid(), 'b2600000-0000-4000-8000-000000000001', 'Milk', 'fridge', '2026-12-09', 'use_by', null);

create temporary table run1 as
select * from due_digests(pg_temp.secret(), '2026-12-08 18:05+00');

create function pg_temp.expired(item_name text) returns boolean language sql as $$
  select (i ->> 'expired')::boolean from run1, jsonb_array_elements(items) as e (i)
  where i ->> 'name' = item_name
$$;

select is(pg_temp.expired('Crackers'), false, 'a best-before 7 days ago is only past best before');
select is(pg_temp.expired('Oats'), true, 'a best-before 8 days ago is expired');
select is(pg_temp.expired('Ham'), true, 'a use-by is expired the day after');
select is(pg_temp.expired('Curry'), true, 'an estimated date is expired the day after');
select is(pg_temp.expired('Pesto'), true, 'an opened-item rule gets no grace');
select is(pg_temp.expired('Milk'), false, 'an item due tomorrow is not expired');

select * from finish();
rollback;
