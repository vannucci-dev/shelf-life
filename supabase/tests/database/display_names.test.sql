-- Display names (Req 11.14). Run with `npx supabase test db`.
--
-- Eve signed in with an email code, so she shows as her email prefix until she
-- picks a name. Gus signed in with Google, so his Google name is the default.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(11);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

insert into auth.users (id, email, raw_user_meta_data)
values
  ('d1500000-0000-4000-8000-000000000001', 'eve.k@example.test', '{}'),
  ('d1500000-0000-4000-8000-000000000002', 'gus@example.test', '{"full_name": "Gus Green"}');

select pg_temp.act_as('d1500000-0000-4000-8000-000000000001');
select is((public.get_household() -> 'members' -> 0 ->> 'name'), 'eve.k',
  'without a chosen name, an email sign-in shows the email prefix');

select is(public.set_display_name('  Eve   K  '), 'Eve K', 'the chosen name is trimmed and spaces squashed');
select is((public.get_household() -> 'members' -> 0 ->> 'name'), 'Eve K', 'the household shows the chosen name');
select is(public.set_display_name(E'Eve\nKay'), 'EveKay', 'control characters are dropped');
select throws_ok($$ select public.set_display_name(repeat('x', 41)) $$, '22023', null,
  'a name over 40 characters is refused');
select is(public.set_display_name(repeat('x', 40)), repeat('x', 40), '40 characters is fine');
select is(public.set_display_name('   '), 'eve.k', 'a blank name goes back to the default');

select pg_temp.act_as('d1500000-0000-4000-8000-000000000002');
select is((public.get_household() -> 'members' -> 0 ->> 'name'), 'Gus Green',
  'a Google sign-in shows the Google name by default');
select is(public.set_display_name('Gus'), 'Gus', 'and can choose another');
select throws_ok($$ select * from private.display_names $$, '42501', null,
  'the names table can''t be read directly');

reset role;
select is((select count(*)::int from private.display_names), 1, 'only Gus''s chosen name is stored; Eve''s blank one was removed');

select * from finish();
rollback;
