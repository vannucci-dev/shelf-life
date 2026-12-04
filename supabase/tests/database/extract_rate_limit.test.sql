-- Photo extraction rate limit (task 12). Run with `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

insert into auth.users (id, email)
values
  ('33333333-3333-4333-8333-333333333333', 'carol@example.test'),
  ('44444444-4444-4444-8444-444444444444', 'dave@example.test');

-- Clients can't claim slots or read the log ----------------------------------

select ok(
  not has_function_privilege('authenticated', 'public.claim_extract_slot(uuid, integer, integer)', 'execute'),
  'signed-in clients cannot call claim_extract_slot');
select ok(
  not has_function_privilege('anon', 'public.claim_extract_slot(uuid, integer, integer)', 'execute'),
  'signed-out clients cannot call claim_extract_slot');
select ok(
  not has_table_privilege('authenticated', 'public.extract_requests', 'select'),
  'signed-in clients cannot read the extraction log');

-- The hourly limit ----------------------------------------------------------

select is(
  claim_extract_slot('33333333-3333-4333-8333-333333333333', 2, 10) ->> 'allowed', 'true',
  'the first call is allowed');
select is(
  claim_extract_slot('33333333-3333-4333-8333-333333333333', 2, 10) ->> 'allowed', 'true',
  'the second call is allowed');
select is(
  claim_extract_slot('33333333-3333-4333-8333-333333333333', 2, 10) ->> 'allowed', 'false',
  'the third call in an hour is refused');
select ok(
  (claim_extract_slot('33333333-3333-4333-8333-333333333333', 2, 10) ->> 'retry_after_seconds')::int
    between 1 and 3600,
  'a refusal says how long to wait');
select is(
  claim_extract_slot('44444444-4444-4444-8444-444444444444', 2, 10) ->> 'allowed', 'true',
  'limits are per user');

-- The daily limit, and old rows age out ----------------------------------------

update public.extract_requests set created_at = now() - interval '2 hours'
where owner_id = '33333333-3333-4333-8333-333333333333';

select is(
  claim_extract_slot('33333333-3333-4333-8333-333333333333', 2, 2) ->> 'allowed', 'false',
  'calls earlier in the day count towards the daily limit');

update public.extract_requests set created_at = now() - interval '25 hours'
where owner_id = '33333333-3333-4333-8333-333333333333';

select is(
  claim_extract_slot('33333333-3333-4333-8333-333333333333', 2, 2) ->> 'allowed', 'true',
  'calls older than a day no longer count');

select * from finish();
rollback;
