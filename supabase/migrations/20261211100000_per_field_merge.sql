-- Per-field merge for synced rows (task 21, Req 11.9, 11.10, 7.3, ADR-0007).
--
-- Until now an update older than the stored row was skipped as a whole
-- (`keep_newest_write`), so when two members of a household edited the same
-- item, one of them lost their change even if they touched different fields.
--
-- Every synced row now carries `field_updated_at`: a map from field name to the
-- device time that field last changed. The `merge_fields` trigger merges an
-- update field by field: the value with the newer stamp wins, `deleted_at`
-- included, and `updated_at` becomes the newest stamp. A field the update has
-- no stamp for keeps the stored value. A stored field with no stamp counts as
-- changed when the row was created.
--
-- App versions from before this release don't send the map. PostgREST then
-- leaves the column as it is, so an update whose map is empty or unchanged is
-- treated the old way (last write wins per record), and the fields it changed
-- are stamped with its `updated_at` so later merges can use them.

-- Columns that are not merged: ids, ownership, bookkeeping, and the server-only
-- `settings.time_zone` (written by save_push_subscription).
create function private.unmerged_columns()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['id', 'owner_id', 'household_id', 'created_at', 'updated_at', 'synced_at',
               'field_updated_at', 'time_zone']
$$;

-- Device timestamps are ISO strings in UTC with milliseconds (`…T10:00:00.000Z`).
create function private.field_stamp(at timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- Every merged field of `row_data` stamped with `at`.
create function private.stamp_all_fields(row_data jsonb, at timestamptz)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key, private.field_stamp(at)), '{}'::jsonb)
  from jsonb_object_keys(row_data) as key
  where key <> all (private.unmerged_columns())
$$;

do $$
declare
  t text;
begin
  foreach t in array array['items', 'user_product_overrides', 'saved_recipes', 'settings'] loop
    execute format(
      'alter table public.%I add column field_updated_at jsonb not null default ''{}''::jsonb
         check (jsonb_typeof(field_updated_at) = ''object'')', t);
  end loop;
end;
$$;

-- Existing rows: every field counts as changed at the row's updated_at, which
-- is what devices assume for local rows without a map. The sync triggers are
-- paused so synced_at stays as it was and devices have nothing to pull again.
alter table public.items disable trigger user;
alter table public.user_product_overrides disable trigger user;
alter table public.saved_recipes disable trigger user;
alter table public.settings disable trigger user;

update public.items t set field_updated_at = private.stamp_all_fields(to_jsonb(t), t.updated_at);
update public.user_product_overrides t
  set field_updated_at = private.stamp_all_fields(to_jsonb(t), t.updated_at);
update public.saved_recipes t set field_updated_at = private.stamp_all_fields(to_jsonb(t), t.updated_at);
update public.settings t set field_updated_at = private.stamp_all_fields(to_jsonb(t), t.updated_at);

alter table public.items enable trigger user;
alter table public.user_product_overrides enable trigger user;
alter table public.saved_recipes enable trigger user;
alter table public.settings enable trigger user;

create function public.merge_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_row jsonb;
  new_row jsonb := to_jsonb(new);
  old_map jsonb;
  new_map jsonb := coalesce(new.field_updated_at, '{}'::jsonb);
  merged jsonb;
  merged_map jsonb := '{}'::jsonb;
  col text;
  old_at timestamptz;
  new_at timestamptz;
  newest timestamptz;
begin
  if tg_op = 'INSERT' then
    -- An insert from an older app version has no map: every field is as new as the row.
    if new_map = '{}'::jsonb then
      new.field_updated_at := private.stamp_all_fields(new_row, new.updated_at);
    end if;
    return new;
  end if;

  old_row := to_jsonb(old);
  old_map := coalesce(old.field_updated_at, '{}'::jsonb);

  if new_map = '{}'::jsonb or new_map = old_map then
    -- No stamps of its own (an older app version, or a direct update): last write
    -- wins per record, as before, and the fields it changed get its updated_at.
    if new.updated_at < old.updated_at then
      return null;
    end if;
    merged_map := old_map;
    for col in
      select key from jsonb_object_keys(new_row) as key where key <> all (private.unmerged_columns())
    loop
      if new_row -> col is distinct from old_row -> col then
        merged_map := merged_map || jsonb_build_object(col, private.field_stamp(new.updated_at));
      end if;
    end loop;
    new.field_updated_at := merged_map;
    return new;
  end if;

  merged := new_row;
  newest := old.updated_at;
  for col in
    select key from jsonb_object_keys(new_row) as key where key <> all (private.unmerged_columns())
  loop
    old_at := coalesce((old_map ->> col)::timestamptz, old.created_at);
    new_at := (new_map ->> col)::timestamptz;
    if new_at is not null and new_at > old_at then
      merged_map := merged_map || jsonb_build_object(col, new_map -> col);
      newest := greatest(newest, new_at);
    else
      merged := jsonb_set(merged, array[col], old_row -> col);
      if old_map ? col then
        merged_map := merged_map || jsonb_build_object(col, old_map -> col);
      end if;
      newest := greatest(newest, old_at);
    end if;
  end loop;

  -- An override merged on its barcode keeps the id of the newer write.
  if new.id <> old.id and new.updated_at < old.updated_at then
    merged := jsonb_set(merged, '{id}', old_row -> 'id');
  end if;
  merged := jsonb_set(merged, '{updated_at}', to_jsonb(newest));
  merged := jsonb_set(merged, '{field_updated_at}', merged_map);
  new := jsonb_populate_record(new, merged);

  -- Nothing won: skip the write so synced_at stays and nobody pulls it again.
  if to_jsonb(new) - 'synced_at' = old_row - 'synced_at' then
    return null;
  end if;
  return new;
end;
$$;

comment on function public.merge_fields() is
  'Per-field merge (ADR-0007): the newer stamp in field_updated_at wins for each field; '
  'rows without a map of their own fall back to last write wins per record.';

-- BEFORE triggers fire in name order: household_row_defaults, merge_fields,
-- stamp_synced_at. The merge must see the household fixed and run before
-- synced_at is stamped.
do $$
declare
  t text;
begin
  foreach t in array array['items', 'user_product_overrides', 'saved_recipes', 'settings'] loop
    execute format('drop trigger keep_newest_write on public.%I', t);
    execute format(
      'create trigger merge_fields before insert or update on public.%I
         for each row execute function public.merge_fields()', t);
  end loop;
end;
$$;

drop function public.keep_newest_write();
