-- Per-field merge (task 21, Req 11.9, 11.10, 7.3, ADR-0007). Run with `npx supabase test db`.
--
-- Ann and Ben share a household and each push from their own phone. Pushes are
-- shaped like the sync engine's: an upsert of the whole row with its
-- field_updated_at map.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(22);

create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- An item push from `uid`'s phone, like PostgREST's upsert: every column sent
-- is set from the pushed row.
create function pg_temp.push_item(uid uuid, pushed jsonb) returns void language sql as $$
  insert into public.items (id, owner_id, name, location, quantity, expiry_kind, notes,
                            created_at, updated_at, deleted_at, field_updated_at)
  select r.id, uid, r.name, r.location, r.quantity, r.expiry_kind, r.notes,
         r.created_at, r.updated_at, r.deleted_at, coalesce(r.field_updated_at, '{}')
  from jsonb_populate_record(null::public.items, pushed) r
  on conflict (id) do update set
    owner_id = excluded.owner_id, name = excluded.name, location = excluded.location,
    quantity = excluded.quantity, expiry_kind = excluded.expiry_kind, notes = excluded.notes,
    created_at = excluded.created_at, updated_at = excluded.updated_at,
    deleted_at = excluded.deleted_at, field_updated_at = excluded.field_updated_at
$$;

create function pg_temp.eggs() returns public.items language sql as $$
  select * from public.items where id = 'eeeeeeee-0000-4000-8000-000000000001'
$$;

create function pg_temp.synced() returns timestamptz language sql as $$
  select synced_at from public.items where id = 'eeeeeeee-0000-4000-8000-000000000001'
$$;

insert into auth.users (id, email)
values ('99999999-9999-4999-8999-999999999991', 'ann@example.test'),
       ('99999999-9999-4999-8999-999999999992', 'ben@example.test');
delete from public.household_members where user_id = '99999999-9999-4999-8999-999999999992';
insert into public.household_members (household_id, user_id, role, joined_at)
select household_id, '99999999-9999-4999-8999-999999999992', 'member', now() + interval '1 second'
from public.household_members where user_id = '99999999-9999-4999-8999-999999999991';

-- The row both phones start from (pulled at 10:00).
select set_config('test.base', $${
  "id": "eeeeeeee-0000-4000-8000-000000000001",
  "name": "Eggs", "location": "fridge", "quantity": 6, "expiry_kind": "none",
  "created_at": "2026-12-01T10:00:00.000Z", "updated_at": "2026-12-01T10:00:00.000Z",
  "field_updated_at": {"name": "2026-12-01T10:00:00.000Z", "location": "2026-12-01T10:00:00.000Z",
                       "quantity": "2026-12-01T10:00:00.000Z", "expiry_kind": "2026-12-01T10:00:00.000Z"}
}$$, true);

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select lives_ok($$ select pg_temp.push_item(auth.uid(), current_setting('test.base')::jsonb) $$,
  'Ann adds the eggs');
select is((pg_temp.eggs()).field_updated_at, current_setting('test.base')::jsonb -> 'field_updated_at',
  'a new row keeps the stamps it was sent with');

-- Different fields: both changes are kept -------------------------------------

-- Ben (offline) uses three eggs at 10:03; Ann moves them to the freezer at 10:05.
-- Ben's phone reconnects first.
select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
select pg_temp.push_item(auth.uid(), current_setting('test.base')::jsonb || $${
  "quantity": 3, "updated_at": "2026-12-01T10:03:00.000Z",
  "field_updated_at": {"name": "2026-12-01T10:00:00.000Z", "location": "2026-12-01T10:00:00.000Z",
                       "quantity": "2026-12-01T10:03:00.000Z", "expiry_kind": "2026-12-01T10:00:00.000Z"}
}$$::jsonb);

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select pg_temp.push_item(auth.uid(), current_setting('test.base')::jsonb || $${
  "location": "freezer", "updated_at": "2026-12-01T10:05:00.000Z",
  "field_updated_at": {"name": "2026-12-01T10:00:00.000Z", "location": "2026-12-01T10:05:00.000Z",
                       "quantity": "2026-12-01T10:00:00.000Z", "expiry_kind": "2026-12-01T10:00:00.000Z"}
}$$::jsonb);

select is((pg_temp.eggs()).location, 'freezer', 'different fields: Ann''s move is kept');
select is((pg_temp.eggs()).quantity, 3::numeric, 'different fields: Ben''s quantity is kept');
select is((pg_temp.eggs()).updated_at, '2026-12-01T10:05:00Z'::timestamptz,
  'updated_at is the newest field stamp');
select is((pg_temp.eggs()).field_updated_at ->> 'quantity', '2026-12-01T10:03:00.000Z',
  'the map keeps the newest stamp of each field');
select is((pg_temp.eggs()).owner_id, '99999999-9999-4999-8999-999999999991'::uuid,
  '"added by" stays Ann');

-- Same field: the later edit wins, whichever arrives first --------------------

-- Ben sets 1 at 10:12 and pushes; Ann's 2 from 10:10 arrives afterwards.
select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
select pg_temp.push_item(auth.uid(), to_jsonb(pg_temp.eggs()) || $${
  "quantity": 1, "updated_at": "2026-12-01T10:12:00.000Z"}$$::jsonb
  || jsonb_build_object('field_updated_at',
       (pg_temp.eggs()).field_updated_at || '{"quantity": "2026-12-01T10:12:00.000Z"}'));
select set_config('test.synced', pg_temp.synced()::text, true);

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select pg_temp.push_item(auth.uid(), to_jsonb(pg_temp.eggs()) || $${
  "quantity": 2, "updated_at": "2026-12-01T10:10:00.000Z"}$$::jsonb
  || jsonb_build_object('field_updated_at',
       (pg_temp.eggs()).field_updated_at || '{"quantity": "2026-12-01T10:10:00.000Z"}'));

select is((pg_temp.eggs()).quantity, 1::numeric, 'same field: the later edit wins');
select is((pg_temp.eggs()).updated_at, '2026-12-01T10:12:00Z'::timestamptz,
  'a losing push does not move updated_at');
select is(pg_temp.synced(), current_setting('test.synced')::timestamptz,
  'a push where nothing wins is skipped, so nobody pulls it again');

-- A delete against an older edit -----------------------------------------------

select set_config('test.before_delete', to_jsonb(pg_temp.eggs())::text, true);

-- Ben deletes at 10:20; Ann renamed them at 10:15 while offline.
select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
select pg_temp.push_item(auth.uid(), current_setting('test.before_delete')::jsonb || $${
  "deleted_at": "2026-12-01T10:20:00.000Z", "updated_at": "2026-12-01T10:20:00.000Z"}$$::jsonb
  || jsonb_build_object('field_updated_at',
       (current_setting('test.before_delete')::jsonb -> 'field_updated_at')
       || '{"deleted_at": "2026-12-01T10:20:00.000Z"}'));

select pg_temp.act_as('99999999-9999-4999-8999-999999999991');
select pg_temp.push_item(auth.uid(), current_setting('test.before_delete')::jsonb || $${
  "name": "Free-range eggs", "updated_at": "2026-12-01T10:15:00.000Z"}$$::jsonb
  || jsonb_build_object('field_updated_at',
       (current_setting('test.before_delete')::jsonb -> 'field_updated_at')
       || '{"name": "2026-12-01T10:15:00.000Z"}'));

select is((pg_temp.eggs()).deleted_at, '2026-12-01T10:20:00Z'::timestamptz,
  'a delete wins over an older edit');
select is((pg_temp.eggs()).name, 'Free-range eggs', 'the older edit to another field still lands');

-- An undelete newer than the delete brings the item back.
select pg_temp.push_item(auth.uid(), to_jsonb(pg_temp.eggs()) || $${
  "deleted_at": null, "updated_at": "2026-12-01T10:25:00.000Z"}$$::jsonb
  || jsonb_build_object('field_updated_at',
       (pg_temp.eggs()).field_updated_at || '{"deleted_at": "2026-12-01T10:25:00.000Z"}'));
select is((pg_temp.eggs()).deleted_at, null, 'clearing a field is a change like any other');

-- An offline member reconnecting with an old copy ------------------------------

-- Ben's phone still holds the 10:00 row and adds a note at 10:30. Only the note
-- is newer; every other field it sends is stale and loses.
select pg_temp.act_as('99999999-9999-4999-8999-999999999992');
select pg_temp.push_item(auth.uid(), current_setting('test.base')::jsonb || $${
  "notes": "Top shelf", "updated_at": "2026-12-01T10:30:00.000Z"}$$::jsonb
  || jsonb_build_object('field_updated_at',
       (current_setting('test.base')::jsonb -> 'field_updated_at')
       || '{"notes": "2026-12-01T10:30:00.000Z"}'));

select is(
  (select name || ', ' || location || ', ' || quantity || ', ' || notes from public.items
   where id = 'eeeeeeee-0000-4000-8000-000000000001'),
  'Free-range eggs, freezer, 1, Top shelf',
  'a reconnecting member adds their change without undoing anyone else''s');
select is((pg_temp.eggs()).updated_at, '2026-12-01T10:30:00Z'::timestamptz,
  'updated_at moves to the reconnecting member''s edit');

-- A field missing from the pushed map keeps the stored value.
select pg_temp.push_item(auth.uid(), to_jsonb(pg_temp.eggs()) || $${
  "notes": "Bottom shelf", "updated_at": "2026-12-01T10:40:00.000Z",
  "field_updated_at": {"name": "2026-12-01T10:40:00.000Z"}}$$::jsonb);
select is((pg_temp.eggs()).notes, 'Top shelf', 'a field without a stamp in the push is not changed');

-- Older app versions (no map) -------------------------------------------------

-- Before task 21 the app sent no field_updated_at, so PostgREST leaves the
-- column as stored. Last write wins per record, as before.
update public.items set notes = 'Old phone', updated_at = '2026-12-01T09:00:00Z'
where id = 'eeeeeeee-0000-4000-8000-000000000001';
select is((pg_temp.eggs()).notes, 'Top shelf', 'without a map, an older write is ignored');

update public.items set notes = 'Old phone', updated_at = '2026-12-01T11:00:00Z'
where id = 'eeeeeeee-0000-4000-8000-000000000001';
select is((pg_temp.eggs()).notes, 'Old phone', 'without a map, a newer write applies');
select is((pg_temp.eggs()).field_updated_at ->> 'notes', '2026-12-01T11:00:00.000Z',
  'and the fields it changed are stamped with its updated_at');
select is((pg_temp.eggs()).field_updated_at ->> 'location', '2026-12-01T10:05:00.000Z',
  'fields it did not change keep their stamps');

insert into public.items (id, owner_id, name, location, expiry_kind, created_at, updated_at)
values ('eeeeeeee-0000-4000-8000-000000000002', '99999999-9999-4999-8999-999999999992',
        'Bread', 'pantry', 'none', '2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z');
select is(
  (select field_updated_at ->> 'location' || ' ' || (field_updated_at ? 'synced_at')::text
   from public.items where id = 'eeeeeeee-0000-4000-8000-000000000002'),
  '2026-12-01T09:00:00.000Z false',
  'an insert without a map gets every field stamped with its updated_at');

select throws_ok($$
  insert into public.items (id, name, location, expiry_kind, field_updated_at)
  values ('eeeeeeee-0000-4000-8000-000000000003', 'Jam', 'pantry', 'none', '[]')
$$, '23514', null, 'the map must be a JSON object');

select * from finish();
rollback;
