-- Households (task 20, Req 11.1, 11.8, 8.3, ADR-0007, design §4.5 and §7).
--
-- Every inventory now belongs to a household. A person is in exactly one
-- household at a time; someone who never shares is a household of one, and
-- nothing changes for them.
--
--   * households, household_members (unique user_id) and household_invites.
--     Clients can read their own household, its members and (owner only) its
--     invites. All changes go through RPCs (task 22), never direct writes.
--   * items, user_product_overrides, saved_recipes and recipe_suggestions get
--     household_id. Row-level security on them checks
--     `household_id = private.my_household()`. owner_id stays as "added by":
--     nullable, set to null when that person deletes their account, and never
--     changed by a client update.
--   * A trigger gives every new user a household of their own, and this
--     migration does the same for every existing user and moves their rows in.
--   * When the last member goes, the household is deleted, which cascades to
--     its rows. When the owner goes, the longest-standing member takes over.
--   * Thumbnails: new uploads go to `thumbnails/<household id>/…`. Existing
--     files stay where they are (`<user id>/…`): a member can read any file
--     that an item in their household points to, so nothing has to be moved.
--
-- Settings, push subscriptions and rate limits stay per person.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now()
);

comment on table public.households is
  'A shared inventory. Everyone is in exactly one; deleting it deletes its items, overrides and recipes.';

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  -- One household per person (Req 11.5).
  user_id uuid not null unique references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create unique index household_members_one_owner
  on public.household_members (household_id) where role = 'owner';

create table public.household_invites (
  -- 6 characters without look-alikes: no 0/O or 1/I.
  code text primary key check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz
);

create index household_invites_household_idx on public.household_invites (household_id);

-- ---------------------------------------------------------------------------
-- Membership helpers
-- ---------------------------------------------------------------------------

create schema if not exists private;

-- security definer so that policies calling it don't recurse through the
-- household_members policy.
create function private.my_household()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.household_id from public.household_members m where m.user_id = (select auth.uid())
$$;

comment on function private.my_household() is
  'The signed-in user''s household id, for row-level security.';

create function private.my_household_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role from public.household_members m where m.user_id = (select auth.uid())
$$;

-- Policies run as the caller, so the caller needs these two functions and
-- nothing else in the private schema.
revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.my_household(), private.my_household_role() to authenticated;

-- The app asks for its household id to build thumbnail paths.
create function public.my_household_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select private.my_household()
$$;

revoke all on function public.my_household_id() from public, anon;
grant execute on function public.my_household_id() to authenticated;

-- Creates a household of one for a user who has none, named after them.
create function private.ensure_household(p_user uuid, p_meta jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing uuid;
  first_name text;
  created uuid;
begin
  select m.household_id into existing from public.household_members m where m.user_id = p_user;
  if existing is not null then
    return existing;
  end if;

  first_name := split_part(btrim(coalesce(
    nullif(btrim(p_meta ->> 'given_name'), ''),
    nullif(btrim(p_meta ->> 'full_name'), ''),
    nullif(btrim(p_meta ->> 'name'), ''),
    '')), ' ', 1);

  insert into public.households (name)
  values (case
    when first_name <> '' then left(first_name, 45) || '''s household'
    else 'My household'
  end)
  returning id into created;

  insert into public.household_members (household_id, user_id, role)
  values (created, p_user, 'owner');

  return created;
end;
$$;

revoke all on function private.ensure_household(uuid, jsonb) from public, anon, authenticated;

create function private.create_household_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.ensure_household(new.id, coalesce(new.raw_user_meta_data, '{}'::jsonb));
  return new;
end;
$$;

revoke all on function private.create_household_for_new_user() from public, anon, authenticated;

create trigger create_household_for_new_user
  after insert on auth.users
  for each row execute function private.create_household_for_new_user();

-- When someone leaves (or their account is deleted): an empty household is
-- deleted with everything in it, and a household that lost its owner passes
-- to the longest-standing member.
create function private.after_member_left()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  successor uuid;
begin
  select m.user_id into successor
  from public.household_members m
  where m.household_id = old.household_id
  order by m.joined_at, m.user_id
  limit 1;

  if successor is null then
    delete from public.households where id = old.household_id;
  elsif old.role = 'owner' then
    update public.household_members set role = 'owner'
    where household_id = old.household_id and user_id = successor;
  end if;
  return null;
end;
$$;

revoke all on function private.after_member_left() from public, anon, authenticated;

create trigger after_member_left
  after delete on public.household_members
  for each row execute function private.after_member_left();

-- ---------------------------------------------------------------------------
-- household_id on shared tables, and the backfill
-- ---------------------------------------------------------------------------

alter table public.items add column household_id uuid references public.households (id) on delete cascade;
alter table public.user_product_overrides add column household_id uuid references public.households (id) on delete cascade;
alter table public.saved_recipes add column household_id uuid references public.households (id) on delete cascade;
alter table public.recipe_suggestions add column household_id uuid references public.households (id) on delete cascade;

-- A household of one for every existing user.
do $$
begin
  perform private.ensure_household(u.id, coalesce(u.raw_user_meta_data, '{}'::jsonb))
  from auth.users u;
end;
$$;

-- Move every row into its owner's household. The sync triggers are paused so
-- that synced_at and updated_at stay as they were: devices never see
-- household_id, so there is nothing for them to pull again.
alter table public.items disable trigger user;
alter table public.user_product_overrides disable trigger user;
alter table public.saved_recipes disable trigger user;

update public.items t set household_id = m.household_id
from public.household_members m where m.user_id = t.owner_id;
update public.user_product_overrides t set household_id = m.household_id
from public.household_members m where m.user_id = t.owner_id;
update public.saved_recipes t set household_id = m.household_id
from public.household_members m where m.user_id = t.owner_id;
update public.recipe_suggestions t set household_id = m.household_id
from public.household_members m where m.user_id = t.owner_id;

alter table public.items enable trigger user;
alter table public.user_product_overrides enable trigger user;
alter table public.saved_recipes enable trigger user;

-- ---------------------------------------------------------------------------
-- Shared-table columns: household_id required, owner_id becomes "added by"
-- ---------------------------------------------------------------------------

-- recipe_suggestions was keyed by owner; owner_id can now be null, so the
-- cache is keyed by household (task 23 makes the readers use it).
alter table public.recipe_suggestions drop constraint recipe_suggestions_pkey;
alter table public.recipe_suggestions add primary key (household_id, cache_key);
create index recipe_suggestions_household_created
  on public.recipe_suggestions (household_id, created_at desc);

do $$
declare
  t text;
begin
  foreach t in array array['items', 'user_product_overrides', 'saved_recipes', 'recipe_suggestions'] loop
    execute format('alter table public.%I alter column household_id set not null', t);
    execute format('alter table public.%I alter column owner_id drop not null', t);
    execute format('alter table public.%I drop constraint %I', t, t || '_owner_id_fkey');
    execute format(
      'alter table public.%I add constraint %I foreign key (owner_id)
         references auth.users (id) on delete set null', t, t || '_owner_id_fkey');
  end loop;
end;
$$;

-- One correction per barcode per household. The old (owner_id, barcode) key
-- stays for now: app versions from before this release push overrides with
-- `on_conflict=owner_id,barcode`, which needs it. In a household of one the two
-- are the same.
alter table public.user_product_overrides
  add constraint user_product_overrides_household_barcode_key unique (household_id, barcode);

-- Pull and digest indexes by household.
drop index public.items_owner_synced_idx;
drop index public.user_product_overrides_owner_synced_idx;
drop index public.saved_recipes_owner_synced_idx;
create index items_household_synced_idx on public.items (household_id, synced_at);
create index items_household_active_expiry_idx on public.items (household_id, effective_expiry)
  where status = 'active' and deleted_at is null;
create index items_thumbnail_path_idx on public.items (thumbnail_path)
  where thumbnail_path is not null;
create index user_product_overrides_household_synced_idx
  on public.user_product_overrides (household_id, synced_at);
create index saved_recipes_household_synced_idx on public.saved_recipes (household_id, synced_at);

-- Fills household_id on insert (devices never send it), and keeps a client
-- from moving a row to another household or changing who added it. Moving rows
-- between households is done by security definer RPCs (task 22), which run as
-- the table owner and so pass through. Runs as the caller on purpose.
create function public.household_row_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.household_id is null then
      new.household_id := coalesce(
        private.my_household(),
        (select m.household_id from public.household_members m where m.user_id = new.owner_id));
    end if;
  elsif current_user in ('authenticated', 'anon') then
    new.household_id := old.household_id;
    new.owner_id := old.owner_id;
  end if;
  return new;
end;
$$;

comment on function public.household_row_defaults() is
  'Sets household_id on insert and keeps household_id and owner_id (added by) fixed on client updates.';

do $$
declare
  t text;
begin
  foreach t in array array['items', 'user_product_overrides', 'saved_recipes', 'recipe_suggestions'] loop
    execute format(
      'create trigger household_row_defaults before insert or update on public.%I
         for each row execute function public.household_row_defaults()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;

revoke all on public.households, public.household_members, public.household_invites
  from anon, authenticated;
grant select on public.households, public.household_members, public.household_invites
  to authenticated;

create policy "Members can read their household"
  on public.households for select to authenticated
  using (id = (select private.my_household()));

create policy "Members can read who is in their household"
  on public.household_members for select to authenticated
  using (household_id = (select private.my_household()));

create policy "Owners can read their household's invites"
  on public.household_invites for select to authenticated
  using (household_id = (select private.my_household())
         and (select private.my_household_role()) = 'owner');

do $$
declare
  t text;
begin
  foreach t in array array['items', 'user_product_overrides', 'saved_recipes'] loop
    execute format('drop policy "Owners can read their rows" on public.%I', t);
    execute format('drop policy "Owners can add their rows" on public.%I', t);
    execute format('drop policy "Owners can change their rows" on public.%I', t);
    execute format('drop policy "Owners can delete their rows" on public.%I', t);

    execute format(
      'create policy "Members can read their household''s rows" on public.%I
         for select to authenticated
         using (household_id = (select private.my_household()))', t);
    execute format(
      'create policy "Members can add rows to their household" on public.%I
         for insert to authenticated
         with check (household_id = (select private.my_household())
                     and owner_id = (select auth.uid()))', t);
    execute format(
      'create policy "Members can change their household''s rows" on public.%I
         for update to authenticated
         using (household_id = (select private.my_household()))
         with check (household_id = (select private.my_household()))', t);
    execute format(
      'create policy "Members can delete their household''s rows" on public.%I
         for delete to authenticated
         using (household_id = (select private.my_household()))', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- The recipe cache, now per household
-- ---------------------------------------------------------------------------

create or replace function public.save_recipe_suggestions(
  p_owner uuid,
  p_cache_key text,
  p_recipes jsonb,
  p_model text,
  p_keep integer default 10
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  household uuid;
begin
  select m.household_id into household from public.household_members m where m.user_id = p_owner;
  if household is null then
    raise exception 'user has no household' using errcode = '23503';
  end if;

  insert into public.recipe_suggestions (household_id, owner_id, cache_key, recipes, model)
  values (household, p_owner, p_cache_key, p_recipes, p_model)
  on conflict (household_id, cache_key) do update
    set owner_id = excluded.owner_id, recipes = excluded.recipes, model = excluded.model,
        created_at = now();

  -- Keep only the newest entries: older snapshots of the inventory are never asked for again.
  delete from public.recipe_suggestions
  where household_id = household
    and cache_key not in (
      select cache_key from public.recipe_suggestions
      where household_id = household
      order by created_at desc
      limit greatest(p_keep, 1)
    );
end;
$$;

comment on function public.save_recipe_suggestions(uuid, text, jsonb, text, integer) is
  'Stores recipe suggestions for the user''s household and prunes its older entries.';

-- ---------------------------------------------------------------------------
-- Storage: thumbnails by household
-- ---------------------------------------------------------------------------

-- A member can read files in their household's folder, their own legacy
-- folder, and any file an item in their household points to (a thumbnail, or
-- the full photo kept beside it as `<name>.jpg` next to `<name>-thumb.jpg`).
create function private.can_read_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select split_part(p_name, '/', 1) in (
           private.my_household()::text, (select auth.uid())::text)
      or exists (
           select 1 from public.items i
           where i.household_id = private.my_household()
             and i.thumbnail_path is not null
             and i.thumbnail_path in (p_name, regexp_replace(p_name, '\.jpg$', '-thumb.jpg')))
$$;

-- Writes go to the household folder; the user's own folder stays writable for
-- app versions from before this release.
create function private.can_write_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select split_part(p_name, '/', 1) in (
    private.my_household()::text, (select auth.uid())::text)
$$;

revoke all on function private.can_read_photo(text), private.can_write_photo(text)
  from public, anon;
grant execute on function private.can_read_photo(text), private.can_write_photo(text)
  to authenticated;

drop policy "Owners can read their thumbnails" on storage.objects;
drop policy "Owners can upload their thumbnails" on storage.objects;
drop policy "Owners can replace their thumbnails" on storage.objects;
drop policy "Owners can delete their thumbnails" on storage.objects;

create policy "Members can read their household's photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'thumbnails' and private.can_read_photo(name));

create policy "Members can upload household photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'thumbnails' and private.can_write_photo(name));

create policy "Members can replace household photos"
  on storage.objects for update to authenticated
  using (bucket_id = 'thumbnails' and private.can_write_photo(name))
  with check (bucket_id = 'thumbnails' and private.can_write_photo(name));

create policy "Members can delete household photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'thumbnails' and private.can_write_photo(name));
