-- Invite, join and manage a household (task 22, Req 11.2-11.7, 11.11, 11.12,
-- design §4.5 and §7).
--
-- Membership, invites and household names change only through these RPCs.
-- Each is `security definer`, checks the caller itself, and runs as the table
-- owner, which lets it move rows between households (the
-- household_row_defaults trigger only pins household_id for client roles).
--
--   get_household()             the caller's household, members and (owner) open invites
--   my_membership()             household id and "removed from" notice, for the sync engine
--   create_invite()             owner: a 6-character code valid for 7 days
--   revoke_invite(code)         owner
--   preview_invite(code)        who you would be joining, before you confirm
--   join_household(code, bring) move in; bring your items only from a household of one
--   leave_household()           a new empty household of your own
--   remove_member(user_id)      owner: the same for someone else, who is told on next sync
--   rename_household(name)      owner
--
-- Code lookups that fail count against a per-user limit (10 an hour), so codes
-- can't be guessed. Lookups return a status instead of raising, so the failed
-- attempt is recorded rather than rolled back.

-- ---------------------------------------------------------------------------
-- Schema changes
-- ---------------------------------------------------------------------------

-- App versions from before task 20 pushed overrides with
-- `on_conflict=owner_id,barcode`. Every version since merges on the household
-- and barcode, and two members can now hold a correction each for the same
-- barcode only through that key, so the old one goes.
alter table public.user_product_overrides drop constraint user_product_overrides_owner_id_barcode_key;

-- Set on the new membership of someone the owner removed, so their devices can
-- say "You were removed from <name>" (Req 11.12). Replaced by the next join or
-- leave, which creates a new membership row.
alter table public.household_members add column removed_from text;

create table public.household_join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index household_join_attempts_user_created
  on public.household_join_attempts (user_id, created_at);

comment on table public.household_join_attempts is
  'One row per failed invite-code lookup, for the guessing limit. Rows older than an hour are pruned.';

alter table public.household_join_attempts enable row level security;
revoke all on public.household_join_attempts from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers (private, not callable by clients)
-- ---------------------------------------------------------------------------

create function private.require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  return uid;
end;
$$;

-- The caller's household, raising if they must be its owner and aren't.
create function private.require_owner()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  hid uuid;
begin
  select m.household_id into hid from public.household_members m
  where m.user_id = uid and m.role = 'owner';
  if hid is null then
    raise exception 'Only the household''s owner can do that' using errcode = '42501';
  end if;
  return hid;
end;
$$;

-- What other members see: the name from the sign-in provider, else the part of
-- the email before the @.
create function private.member_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Someone')
  from auth.users u where u.id = p_user
$$;

-- Moves someone out of their household into a new one of their own. The
-- after_member_left trigger deletes the old household if it is now empty, or
-- passes ownership on.
create function private.rehome_alone(p_user uuid, p_removed_from text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created uuid;
begin
  delete from public.household_members where user_id = p_user;
  created := private.ensure_household(
    p_user,
    coalesce((select u.raw_user_meta_data from auth.users u where u.id = p_user), '{}'::jsonb));
  update public.household_members set removed_from = p_removed_from where user_id = p_user;
  return created;
end;
$$;

-- Looks up a code for the caller, with the guessing limit. Returns the invite's
-- household, or a status other than 'ok'.
create function private.check_invite(p_user uuid, p_code text)
returns table (status text, household_id uuid, expires_at timestamptz, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  failures integer;
  oldest timestamptz;
  inv public.household_invites%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('join:' || p_user::text, 0));

  delete from public.household_join_attempts a
  where a.user_id = p_user and a.created_at < now() - interval '1 hour';
  select count(*), min(a.created_at) into failures, oldest
  from public.household_join_attempts a where a.user_id = p_user;
  if failures >= 10 then
    return query select 'rate_limited'::text, null::uuid, null::timestamptz,
      greatest(ceil(extract(epoch from (oldest + interval '1 hour' - now())))::integer, 1);
    return;
  end if;

  select * into inv from public.household_invites i where i.code = v_code;
  if inv.code is null or inv.revoked_at is not null or inv.expires_at <= now() then
    insert into public.household_join_attempts (user_id) values (p_user);
    return query select
      case when inv.code is null then 'invalid'
           when inv.revoked_at is not null then 'revoked'
           else 'expired' end,
      null::uuid, null::timestamptz, 0;
    return;
  end if;

  return query select 'ok'::text, inv.household_id, inv.expires_at, 0;
end;
$$;

revoke all on function private.require_user(), private.require_owner(), private.member_name(uuid),
  private.rehome_alone(uuid, text), private.check_invite(uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

create function public.get_household()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  me public.household_members%rowtype;
begin
  select * into me from public.household_members m where m.user_id = uid;
  if me.user_id is null then
    raise exception 'You are not in a household' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', me.household_id,
    'name', (select h.name from public.households h where h.id = me.household_id),
    'role', me.role,
    'removed_from', me.removed_from,
    'item_count', (select count(*) from public.items i
                   where i.household_id = me.household_id
                     and i.status = 'active' and i.deleted_at is null),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'user_id', m.user_id,
               'name', private.member_name(m.user_id),
               'role', m.role,
               'joined_at', m.joined_at,
               'is_me', m.user_id = uid)
             order by m.joined_at, m.user_id), '[]'::jsonb)
      from public.household_members m where m.household_id = me.household_id),
    'invites', case when me.role = 'owner' then (
      select coalesce(jsonb_agg(jsonb_build_object('code', i.code, 'expires_at', i.expires_at)
             order by i.created_at desc), '[]'::jsonb)
      from public.household_invites i
      where i.household_id = me.household_id and i.revoked_at is null and i.expires_at > now())
    else '[]'::jsonb end);
end;
$$;

comment on function public.get_household() is
  'The caller''s household: name, their role, members (name, role, joined) and, for the owner, open invites.';

create function public.my_membership()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('household_id', m.household_id, 'removed_from', m.removed_from)
  from public.household_members m where m.user_id = (select auth.uid())
$$;

comment on function public.my_membership() is
  'The caller''s household id and, if the owner removed them, the name of the household they were removed from.';

-- ---------------------------------------------------------------------------
-- Invites (owner only)
-- ---------------------------------------------------------------------------

create function public.create_invite()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hid uuid := private.require_owner();
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 characters, no 0/O or 1/I
  bytes bytea;
  new_code text;
  created public.household_invites%rowtype;
begin
  if (select count(*) from public.household_invites i
      where i.household_id = hid and i.revoked_at is null and i.expires_at > now()) >= 10 then
    raise exception 'This household already has 10 open invites. Revoke one first.'
      using errcode = '54000';
  end if;

  for attempt in 1..10 loop
    -- The first six bytes of a v4 UUID are random; 256 is a multiple of 32, so
    -- each character is uniform.
    bytes := uuid_send(gen_random_uuid());
    new_code := '';
    for i in 0..5 loop
      new_code := new_code || substr(alphabet, get_byte(bytes, i) % 32 + 1, 1);
    end loop;
    begin
      insert into public.household_invites (code, household_id, created_by)
      values (new_code, hid, (select auth.uid()))
      returning * into created;
      return jsonb_build_object('code', created.code, 'expires_at', created.expires_at);
    exception when unique_violation then
      -- Taken (about one in a billion per open code): try another.
    end;
  end loop;
  raise exception 'Could not make an invite code. Try again.';
end;
$$;

create function public.revoke_invite(p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hid uuid := private.require_owner();
begin
  update public.household_invites
  set revoked_at = now()
  where code = upper(btrim(p_code)) and household_id = hid and revoked_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Joining
-- ---------------------------------------------------------------------------

-- The confirm screen (Req 11.3): the household's name and members, and what
-- the caller would leave behind.
create function public.preview_invite(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  found record;
  mine uuid;
  alone boolean;
begin
  select * into found from private.check_invite(uid, p_code);
  if found.status <> 'ok' then
    return jsonb_build_object('status', found.status, 'retry_after_seconds', found.retry_after_seconds);
  end if;

  select m.household_id into mine from public.household_members m where m.user_id = uid;
  alone := (select count(*) from public.household_members m where m.household_id = mine) = 1;

  return jsonb_build_object(
    'status', case when mine = found.household_id then 'already_member' else 'ok' end,
    'household_name', (select h.name from public.households h where h.id = found.household_id),
    'members', (
      select coalesce(jsonb_agg(private.member_name(m.user_id) order by m.joined_at, m.user_id),
                      '[]'::jsonb)
      from public.household_members m where m.household_id = found.household_id),
    'expires_at', found.expires_at,
    -- Items can come along only from a household of one; a shared household keeps its items.
    'can_bring_items', alone,
    'my_item_count', (select count(*) from public.items i
                      where i.household_id = mine and i.status = 'active' and i.deleted_at is null),
    'leaving_shared', not alone);
end;
$$;

create function public.join_household(p_code text, p_bring_items boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  found record;
  old_household uuid;
  alone boolean;
  brought integer := 0;
begin
  select * into found from private.check_invite(uid, p_code);
  if found.status <> 'ok' then
    return jsonb_build_object('status', found.status, 'retry_after_seconds', found.retry_after_seconds);
  end if;

  -- Serialise membership changes in the target household (size cap, ownership).
  perform 1 from public.households h where h.id = found.household_id for update;

  select m.household_id into old_household from public.household_members m where m.user_id = uid;
  if old_household = found.household_id then
    return jsonb_build_object('status', 'already_member', 'household_id', found.household_id);
  end if;
  if (select count(*) from public.household_members m where m.household_id = found.household_id) >= 20 then
    return jsonb_build_object('status', 'full');
  end if;

  alone := (select count(*) from public.household_members m where m.household_id = old_household) = 1;

  if p_bring_items and alone then
    -- Corrections for a barcode the new household already has: the newer one stays.
    delete from public.user_product_overrides mine
    using public.user_product_overrides theirs
    where mine.household_id = old_household
      and theirs.household_id = found.household_id
      and theirs.barcode = mine.barcode
      and mine.updated_at <= theirs.updated_at;
    delete from public.user_product_overrides theirs
    using public.user_product_overrides mine
    where mine.household_id = old_household
      and theirs.household_id = found.household_id
      and theirs.barcode = mine.barcode;

    -- Moving a row stamps a new synced_at, so the other members' devices pull it.
    -- Thumbnails stay where they are: members can read any file an item in
    -- their household points to.
    update public.items set household_id = found.household_id where household_id = old_household;
    get diagnostics brought = row_count;
    update public.user_product_overrides set household_id = found.household_id
    where household_id = old_household;
    update public.saved_recipes set household_id = found.household_id
    where household_id = old_household;
  end if;

  -- Leaving deletes the old household if it is now empty (with anything left
  -- in it), or passes its ownership on.
  delete from public.household_members where user_id = uid;
  insert into public.household_members (household_id, user_id, role)
  values (found.household_id, uid, 'member');

  return jsonb_build_object('status', 'joined', 'household_id', found.household_id,
                            'brought_items', brought);
end;
$$;

-- ---------------------------------------------------------------------------
-- Leaving and removing
-- ---------------------------------------------------------------------------

create function public.leave_household()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  hid uuid;
begin
  select m.household_id into hid from public.household_members m where m.user_id = uid;
  perform 1 from public.households h where h.id = hid for update;
  if (select count(*) from public.household_members m where m.household_id = hid) <= 1 then
    raise exception 'You''re the only member, so there is nothing to leave' using errcode = '22023';
  end if;
  return private.rehome_alone(uid, null);
end;
$$;

create function public.remove_member(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hid uuid := private.require_owner();
begin
  if p_user = (select auth.uid()) then
    raise exception 'Use "Leave household" to leave' using errcode = '22023';
  end if;
  perform 1 from public.households h where h.id = hid for update;
  if not exists (select 1 from public.household_members m
                 where m.household_id = hid and m.user_id = p_user) then
    raise exception 'That person isn''t in your household' using errcode = 'P0002';
  end if;
  perform private.rehome_alone(p_user, (select h.name from public.households h where h.id = hid));
end;
$$;

create function public.rename_household(p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hid uuid := private.require_owner();
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Give the household a name of 1 to 60 characters' using errcode = '22023';
  end if;
  update public.households set name = btrim(p_name) where id = hid;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function
  public.get_household(), public.my_membership(), public.create_invite(),
  public.revoke_invite(text), public.preview_invite(text), public.join_household(text, boolean),
  public.leave_household(), public.remove_member(uuid), public.rename_household(text)
  from public, anon;
grant execute on function
  public.get_household(), public.my_membership(), public.create_invite(),
  public.revoke_invite(text), public.preview_invite(text), public.join_household(text, boolean),
  public.leave_household(), public.remove_member(uuid), public.rename_household(text)
  to authenticated;
