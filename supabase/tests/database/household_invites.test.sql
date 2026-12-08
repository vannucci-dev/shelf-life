-- Invite, join and manage a household (task 22, Req 11.2-11.7, 11.11, 11.12).
-- Run with `npx supabase test db`.
--
-- Ann owns a household and invites Ben, who brings his items. Cat guesses
-- codes and joins without hers, then Ann removes her. Ben leaves; Ann leaves
-- and ownership passes on.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(54);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.household_of(uid uuid) returns uuid language sql as $$
  select household_id from public.household_members where user_id = uid
$$;

insert into auth.users (id, email, raw_user_meta_data)
values
  ('99999999-9999-4999-8999-999999999991', 'ann@example.test', '{"full_name": "Ann Example"}'),
  ('99999999-9999-4999-8999-999999999992', 'ben@example.test', '{"name": "Ben"}'),
  ('99999999-9999-4999-8999-999999999993', 'cat@example.test', '{}'),
  ('99999999-9999-4999-8999-999999999994', 'dan@example.test', '{}');

select set_config('test.ann_h', pg_temp.household_of('99999999-9999-4999-8999-999999999991')::text, true);
select set_config('test.ben_h', pg_temp.household_of('99999999-9999-4999-8999-999999999992')::text, true);
select set_config('test.cat_h', pg_temp.household_of('99999999-9999-4999-8999-999999999993')::text, true);

-- Each has something at home ------------------------------------------------------

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
insert into public.items (id, owner_id, name, location, expiry_kind)
values ('cccccccc-0000-4000-8000-000000000001', '99999999-9999-4999-8999-999999999991', 'Ann''s milk', 'fridge', 'none');
insert into public.user_product_overrides (id, owner_id, barcode, name, updated_at)
values ('cccccccc-0000-4000-8000-000000000011', '99999999-9999-4999-8999-999999999991',
        '50001111', 'Ann old name', '2026-12-01T10:00:00Z'),
       ('cccccccc-0000-4000-8000-000000000012', '99999999-9999-4999-8999-999999999991',
        '50002222', 'Ann newer name', '2026-12-03T10:00:00Z');

select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
insert into public.items (id, owner_id, name, location, expiry_kind, thumbnail_path)
values ('cccccccc-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999992', 'Ben''s eggs',
        'fridge', 'none', current_setting('test.ben_h') || '/eggs-thumb.jpg');
insert into public.user_product_overrides (id, owner_id, barcode, name, updated_at)
values ('cccccccc-0000-4000-8000-000000000021', '99999999-9999-4999-8999-999999999992',
        '50001111', 'Ben newer name', '2026-12-02T10:00:00Z'),
       ('cccccccc-0000-4000-8000-000000000022', '99999999-9999-4999-8999-999999999992',
        '50002222', 'Ben old name', '2026-12-02T10:00:00Z');
insert into public.saved_recipes (id, owner_id, title, source)
values ('cccccccc-0000-4000-8000-000000000003', '99999999-9999-4999-8999-999999999992', 'Omelette', 'url');

select pg_temp.act_as('99999999-9999-4999-8999-999999999993');
insert into public.items (id, owner_id, name, location, expiry_kind)
values ('cccccccc-0000-4000-8000-000000000004', '99999999-9999-4999-8999-999999999993', 'Cat''s tuna', 'pantry', 'none');

-- Only the owner manages the household --------------------------------------------

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');

select is((public.get_household() ->> 'name'), 'Ann''s household', 'get_household() gives the name');
select is((public.get_household() ->> 'role'), 'owner', 'and the caller''s role');
select is((public.get_household() -> 'members' -> 0 ->> 'name'), 'Ann Example',
  'members are shown by the name from their sign-in');

select set_config('test.code', public.create_invite() ->> 'code', true);
select matches(current_setting('test.code'), '^[A-HJ-NP-Z2-9]{6}$',
  'an invite code is 6 characters without look-alikes');
select ok(
  (select expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute'
   from public.household_invites where code = current_setting('test.code')),
  'an invite is valid for 7 days');
select is(jsonb_array_length(public.get_household() -> 'invites'), 1, 'the owner sees open invites');

select lives_ok($$ select public.rename_household('  Flat 3  ') $$, 'the owner can rename the household');
select is((select name from public.households where id = current_setting('test.ann_h')::uuid), 'Flat 3',
  'the name is trimmed');
select throws_ok($$ select public.rename_household('   ') $$, '22023', null, 'a name can''t be blank');
select throws_ok($$ select public.leave_household() $$, '22023', null,
  'nobody can leave a household they are alone in');

select pg_temp.act_as('99999999-9999-4999-8999-999999999992');

-- Ben previews and joins, bringing his items ---------------------------------------

select is((public.preview_invite(lower(current_setting('test.code'))) ->> 'status'), 'ok',
  'a valid code can be previewed, in any case');
select is((public.preview_invite(current_setting('test.code')) ->> 'household_name'), 'Flat 3',
  'the preview names the household');
select is((public.preview_invite(current_setting('test.code')) -> 'members'), '["Ann Example"]'::jsonb,
  'and who is in it');
select is((public.preview_invite(current_setting('test.code')) ->> 'my_item_count')::int, 1,
  'and how many items the joiner has');
select is((public.preview_invite(current_setting('test.code')) ->> 'can_bring_items')::boolean, true,
  'someone on their own can bring their items');

select is((public.join_household(current_setting('test.code'), true) ->> 'status'), 'joined',
  'Ben joins');
select is(pg_temp.household_of('99999999-9999-4999-8999-999999999992'), current_setting('test.ann_h')::uuid,
  'Ben is now in Ann''s household');
select is((select role from public.household_members where user_id = '99999999-9999-4999-8999-999999999992'),
  'member', 'as a member');
select is((select count(*)::int from public.households where id = current_setting('test.ben_h')::uuid), 0,
  'his old household is gone');
select is((select household_id from public.items where id = 'cccccccc-0000-4000-8000-000000000002'),
  current_setting('test.ann_h')::uuid, 'his items came with him');
select is((select owner_id from public.items where id = 'cccccccc-0000-4000-8000-000000000002'),
  '99999999-9999-4999-8999-999999999992'::uuid, 'still marked as added by him');
select is((select count(*)::int from public.saved_recipes where household_id = current_setting('test.ann_h')::uuid),
  1, 'his saved recipes came with him');
select is(
  (select string_agg(barcode || '=' || name, ',' order by barcode) from public.user_product_overrides),
  '50001111=Ben newer name,50002222=Ann newer name', 'for a barcode both had, the newer correction stays');
select is((select count(*)::int from public.items), 2, 'Ben sees the household''s items');
select ok(private.can_read_photo(current_setting('test.ben_h') || '/eggs-thumb.jpg'),
  'his thumbnails stay readable where they are');
select is((public.preview_invite(current_setting('test.code')) ->> 'status'), 'already_member',
  'opening the invite again says he is already a member');
select throws_ok($$ select public.create_invite() $$, '42501', null, 'a member can''t invite');
select throws_ok($$ select public.rename_household('Ben''s now') $$, '42501', null,
  'or rename the household');

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select ok(private.can_read_photo(current_setting('test.ben_h') || '/eggs-thumb.jpg'),
  'and Ann can read them too');
select is(jsonb_array_length(public.get_household() -> 'members'), 2, 'Ann sees two members');

-- Cat guesses, then joins without her items -----------------------------------------

select pg_temp.act_as('99999999-9999-4999-8999-999999999993');

select is((public.preview_invite('ZZZZZ2') ->> 'status'), 'invalid', 'an unknown code is refused');
select is((public.join_household('ZZZZZ2', true) ->> 'status'), 'invalid', 'and can''t be joined');
select throws_ok($$ select count(*) from public.household_join_attempts $$, '42501', null,
  'clients can''t read the guessing log');
reset role;
select is((select count(*)::int from public.household_join_attempts
           where user_id = '99999999-9999-4999-8999-999999999993'), 2, 'failed lookups are recorded');
insert into public.household_join_attempts (user_id)
select '99999999-9999-4999-8999-999999999993' from generate_series(1, 8);
select pg_temp.act_as('99999999-9999-4999-8999-999999999993');
select is((public.preview_invite(current_setting('test.code')) ->> 'status'), 'rate_limited',
  'after 10 failed lookups in an hour even a good code waits');
select ok((public.preview_invite(current_setting('test.code')) ->> 'retry_after_seconds')::int > 0,
  'and says how long to wait');
reset role;
update public.household_join_attempts set created_at = now() - interval '2 hours'
where user_id = '99999999-9999-4999-8999-999999999993';
select pg_temp.act_as('99999999-9999-4999-8999-999999999993');

select is((public.join_household(current_setting('test.code'), false) ->> 'brought_items')::int, 0,
  'Cat joins and leaves her items behind');
select is((select count(*)::int from public.items where id = 'cccccccc-0000-4000-8000-000000000004'), 0,
  'her left-behind items go with her old household');
select is((select count(*)::int from public.households where id = current_setting('test.cat_h')::uuid), 0,
  'which is deleted');

-- Revoking and expiry -------------------------------------------------------------

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select public.revoke_invite(current_setting('test.code'));
select is(jsonb_array_length(public.get_household() -> 'invites'), 0, 'a revoked invite is no longer open');

select pg_temp.act_as('99999999-9999-4999-8999-999999999994');
select is((public.join_household(current_setting('test.code'), true) ->> 'status'), 'revoked',
  'a revoked code can''t be used');
reset role;
insert into public.household_invites (code, household_id, expires_at)
values ('EXP222', current_setting('test.ann_h')::uuid, now() - interval '1 minute');
select pg_temp.act_as('99999999-9999-4999-8999-999999999994');
select is((public.preview_invite('EXP222') ->> 'status'), 'expired', 'an expired code can''t be used');

-- Removing a member ---------------------------------------------------------------

select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
select throws_ok(
  $$ select public.remove_member('99999999-9999-4999-8999-999999999993') $$,
  '42501', null, 'members can''t remove each other');

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select lives_ok($$ select public.remove_member('99999999-9999-4999-8999-999999999993') $$,
  'the owner removes Cat');
select throws_ok($$ select public.remove_member('99999999-9999-4999-8999-999999999991') $$,
  '22023', null, 'the owner can''t remove themselves');

select pg_temp.act_as('99999999-9999-4999-8999-999999999993');
select is((public.my_membership() ->> 'removed_from'), 'Flat 3',
  'a removed member''s devices learn which household they were removed from');
select is((public.get_household() ->> 'role'), 'owner', 'and they own a new household of their own');
select is((select count(*)::int from public.items), 0, 'which is empty');

-- Leaving, and ownership passing on --------------------------------------------------

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select isnt(public.leave_household(), current_setting('test.ann_h')::uuid, 'the owner can leave');
select is((public.my_membership() ->> 'removed_from'), null, 'leaving is not shown as being removed');
select is((select count(*)::int from public.items), 0, 'the leaver starts with nothing');

select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
select is((public.get_household() ->> 'role'), 'owner', 'the longest-standing member becomes owner');
select is((select count(*)::int from public.items), 2, 'and the household keeps its items');

-- Clients still can't change membership directly ---------------------------------------

select throws_ok($$ select private.rehome_alone('99999999-9999-4999-8999-999999999992', null) $$,
  '42501', null, 'the helpers are not callable by clients');

select * from finish();
rollback;
