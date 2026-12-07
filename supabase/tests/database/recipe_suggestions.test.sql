-- Recipe suggestions cache and rate limit (task 16). Run with `npx supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(11);

insert into auth.users (id, email)
values
  ('55555555-5555-4555-8555-555555555555', 'erin@example.test'),
  ('66666666-6666-4666-8666-666666666666', 'frank@example.test');

-- Clients can't touch the cache or the rate limit -------------------------------

select ok(
  not has_table_privilege('authenticated', 'public.recipe_suggestions', 'select'),
  'signed-in clients cannot read the recipe cache');
select ok(
  not has_function_privilege('authenticated',
    'public.save_recipe_suggestions(uuid, text, jsonb, text, integer)', 'execute'),
  'signed-in clients cannot write the recipe cache');
select ok(
  not has_function_privilege('authenticated', 'public.claim_recipe_slot(uuid, integer, integer)', 'execute'),
  'signed-in clients cannot call claim_recipe_slot');
select ok(
  not has_table_privilege('anon', 'public.recipe_requests', 'select'),
  'signed-out clients cannot read the recipe request log');

-- The cache ------------------------------------------------------------------

select save_recipe_suggestions('55555555-5555-4555-8555-555555555555', repeat('a', 64), '[{"title":"Pie"}]', 'm', 2);
select save_recipe_suggestions('55555555-5555-4555-8555-555555555555', repeat('a', 64), '[{"title":"Soup"}]', 'm', 2);

select is(
  (select recipes -> 0 ->> 'title' from recipe_suggestions
   where owner_id = '55555555-5555-4555-8555-555555555555' and cache_key = repeat('a', 64)),
  'Soup',
  'saving the same key again replaces the answer');

update recipe_suggestions set created_at = now() - interval '2 hours';
select save_recipe_suggestions('55555555-5555-4555-8555-555555555555', repeat('b', 64), '[]', 'm', 2);
update recipe_suggestions set created_at = now() - interval '1 hour' where cache_key = repeat('b', 64);
select save_recipe_suggestions('55555555-5555-4555-8555-555555555555', repeat('c', 64), '[]', 'm', 2);
select save_recipe_suggestions('66666666-6666-4666-8666-666666666666', repeat('d', 64), '[]', 'm', 2);

select results_eq(
  $$select cache_key from recipe_suggestions
    where owner_id = '55555555-5555-4555-8555-555555555555' order by cache_key$$,
  array[repeat('b', 64), repeat('c', 64)],
  'only the newest entries per user are kept');
select is(
  (select count(*)::int from recipe_suggestions where owner_id = '66666666-6666-4666-8666-666666666666'),
  1,
  'pruning is per user');
select throws_ok(
  $$select save_recipe_suggestions('55555555-5555-4555-8555-555555555555', 'not-a-hash', '[]', 'm')$$,
  '23514',
  null,
  'cache keys must be SHA-256 hex');

-- The rate limit ---------------------------------------------------------------

select is(
  claim_recipe_slot('55555555-5555-4555-8555-555555555555', 1, 5) ->> 'allowed', 'true',
  'the first call is allowed');
select is(
  claim_recipe_slot('55555555-5555-4555-8555-555555555555', 1, 5) ->> 'allowed', 'false',
  'the second call in an hour is refused');
select is(
  claim_recipe_slot('66666666-6666-4666-8666-666666666666', 1, 5) ->> 'allowed', 'true',
  'limits are per user');

select * from finish();
rollback;
