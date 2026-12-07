-- Saving Web Push subscriptions (task 14). Run with `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into auth.users (id, email)
values
  ('55555555-5555-4555-8555-555555555555', 'erin@example.test'),
  ('66666666-6666-4666-8666-666666666666', 'frank@example.test');

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

select ok(
  not has_function_privilege('anon', 'public.save_push_subscription(text, text, text, text, text)', 'execute'),
  'signed-out clients cannot save a subscription');

select pg_temp.act_as('55555555-5555-4555-8555-555555555555');

select lives_ok($$
  select save_push_subscription('https://web.push.apple.com/abc', 'key-1', 'auth-1', 'iPhone')
$$, 'a signed-in user can save a subscription');

select lives_ok($$
  select save_push_subscription('https://web.push.apple.com/abc', 'key-2', 'auth-2', 'iPhone')
$$, 'saving the same endpoint again is allowed');

select is(
  (select p256dh from push_subscriptions where endpoint = 'https://web.push.apple.com/abc'), 'key-2',
  'saving again refreshes the keys');

select throws_ok($$
  select save_push_subscription('http://insecure.example.test/x', 'k', 'a')
$$, '22023', 'invalid push endpoint', 'plain http endpoints are refused');

select throws_ok($$
  select save_push_subscription('https://web.push.apple.com/def', '', 'a')
$$, '22023', 'invalid push keys', 'empty keys are refused');

-- Another account signs in on the same phone.
select pg_temp.act_as('66666666-6666-4666-8666-666666666666');

select lives_ok($$
  select save_push_subscription('https://web.push.apple.com/abc', 'key-3', 'auth-3')
$$, 'another account can take over the endpoint');

select is(
  (select count(*)::int from push_subscriptions), 1,
  'the new account now sees the subscription');

select pg_temp.act_as('55555555-5555-4555-8555-555555555555');

select is(
  (select count(*)::int from push_subscriptions), 0,
  'the previous account no longer has it');

select * from finish();
rollback;
