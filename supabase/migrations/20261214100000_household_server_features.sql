-- Household-aware server features (task 23, Req 5.1, 8.3, 10.8, 11.5, 11.8).
--
--   * due_digests(): each member with notifications on gets their household's
--     items, at their own digest time and with their own "expiring soon"
--     window. It now also returns the household id, which the digest function
--     uses to find the household's cached recipes.
--   * read_recipe_suggestions(): the recipes function reads the cache by the
--     caller's household (the key already holds the diet filter), so members
--     share answers instead of each paying for the same search.
--   * Photo clean-up: when an item row is deleted for good (its household was
--     deleted, for example when its last member joined another household
--     without bringing their items, or deleted their account), its thumbnail
--     and full photo are queued in private.photo_cleanup. The digest function,
--     which runs every 15 minutes with the service role, removes queued files
--     through the Storage API (orphaned_photos() / forget_photos()). A file
--     that an item still points to is never handed out.

-- ---------------------------------------------------------------------------
-- The digest, per member, from the household's items
-- ---------------------------------------------------------------------------

-- The return type changes, so the function is dropped and created again.
drop function public.due_digests(text, timestamptz);

create function public.due_digests(p_secret text, p_now timestamptz default now())
returns table (
  owner_id uuid,
  household_id uuid,
  digest_date date,
  items jsonb,
  item_count integer,
  subscriptions jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_secret is null
     or p_secret is distinct from (select c.secret from private.digest_config c) then
    raise exception 'bad digest secret' using errcode = '42501';
  end if;

  delete from private.digest_sends s where s.digest_date < (p_now - interval '7 days')::date;

  return query
  with candidates as (
    select
      st.owner_id,
      m.household_id,
      st.expiring_soon_days,
      st.digest_time::time as digest_time,
      (p_now at time zone coalesce(
        st.time_zone,
        (select ps.time_zone from public.push_subscriptions ps
         where ps.owner_id = st.owner_id and ps.time_zone is not null
         order by ps.created_at desc limit 1),
        'UTC')) as local_now
    from public.settings st
    join public.household_members m on m.user_id = st.owner_id
    where st.notifications_enabled
      and st.deleted_at is null
      and exists (select 1 from public.push_subscriptions ps where ps.owner_id = st.owner_id)
  ),
  due as (
    -- Today's digest, or yesterday's when its time was just before midnight.
    select c.owner_id, c.household_id, c.expiring_soon_days, d.day as digest_date
    from candidates c
    cross join lateral (values (c.local_now::date), (c.local_now::date - 1)) as d (day)
    where c.local_now >= d.day + c.digest_time
      and c.local_now < d.day + c.digest_time + interval '1 hour'
      and not exists (
        select 1 from private.digest_sends s
        where s.owner_id = c.owner_id and s.digest_date = d.day
      )
  ),
  listed as (
    select
      due.owner_id,
      due.household_id,
      due.digest_date,
      count(*)::integer as item_count,
      jsonb_agg(
        jsonb_build_object('id', i.id, 'name', i.name, 'expires', i.expires, 'location', i.location)
        order by i.expires, i.name
      ) filter (where i.rank <= 30) as items
    from due
    join lateral (
      select
        it.id,
        it.name,
        it.location,
        coalesce(it.effective_expiry, it.expiry_date) as expires,
        row_number() over (order by coalesce(it.effective_expiry, it.expiry_date), it.name) as rank
      from public.items it
      where it.household_id = due.household_id
        and it.deleted_at is null
        and it.status = 'active'
        and it.expiry_kind <> 'none'
        and coalesce(it.effective_expiry, it.expiry_date) <= due.digest_date + due.expiring_soon_days
    ) i on true
    group by due.owner_id, due.household_id, due.digest_date
  ),
  claimed as (
    insert into private.digest_sends (owner_id, digest_date)
    select l.owner_id, l.digest_date from listed l
    on conflict do nothing
    returning private.digest_sends.owner_id, private.digest_sends.digest_date
  )
  select
    l.owner_id,
    l.household_id,
    l.digest_date,
    l.items,
    l.item_count,
    (select jsonb_agg(jsonb_build_object(
        'id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
     from public.push_subscriptions ps where ps.owner_id = l.owner_id)
  from listed l
  join claimed c on c.owner_id = l.owner_id and c.digest_date = l.digest_date;
end;
$$;

revoke all on function public.due_digests(text, timestamptz) from public, anon, authenticated;
grant execute on function public.due_digests(text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- The recipe cache, read by household
-- ---------------------------------------------------------------------------

create function public.read_recipe_suggestions(p_owner uuid, p_cache_key text)
returns table (recipes jsonb, model text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.recipes, r.model, r.created_at
  from public.recipe_suggestions r
  join public.household_members m on m.household_id = r.household_id
  where m.user_id = p_owner and r.cache_key = p_cache_key
$$;

comment on function public.read_recipe_suggestions(uuid, text) is
  'The cached recipe answer for a cache key in the user''s household, if any.';

revoke all on function public.read_recipe_suggestions(uuid, text) from public, anon, authenticated;
grant execute on function public.read_recipe_suggestions(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Photos of deleted items
-- ---------------------------------------------------------------------------

create table private.photo_cleanup (
  path text primary key,
  queued_at timestamptz not null default now()
);

comment on table private.photo_cleanup is
  'Storage paths (thumbnails bucket) of items deleted for good, waiting to be removed.';

-- A thumbnail `<name>-thumb.jpg` may have its full photo beside it as `<name>.jpg`.
create function private.queue_item_photos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.thumbnail_path is not null then
    insert into private.photo_cleanup (path)
    select distinct p from (values
      (old.thumbnail_path),
      (regexp_replace(old.thumbnail_path, '-thumb\.jpg$', '.jpg'))) as v (p)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

revoke all on function private.queue_item_photos() from public, anon, authenticated;

create trigger queue_item_photos
  after delete on public.items
  for each row execute function private.queue_item_photos();

-- Up to p_limit queued paths that no remaining item points to. Paths an item
-- uses again (another item in some household has the same photo) are dropped
-- from the queue instead.
create function public.orphaned_photos(p_secret text, p_limit integer default 200)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null
     or p_secret is distinct from (select c.secret from private.digest_config c) then
    raise exception 'bad digest secret' using errcode = '42501';
  end if;

  delete from private.photo_cleanup q
  where exists (
    select 1 from public.items i
    where i.thumbnail_path is not null
      and i.thumbnail_path in (q.path, regexp_replace(q.path, '\.jpg$', '-thumb.jpg')));

  return query
  select q.path from private.photo_cleanup q
  order by q.queued_at, q.path
  limit greatest(least(p_limit, 1000), 1);
end;
$$;

-- Called after the files are removed from storage.
create function public.forget_photos(p_secret text, p_paths text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null
     or p_secret is distinct from (select c.secret from private.digest_config c) then
    raise exception 'bad digest secret' using errcode = '42501';
  end if;
  delete from private.photo_cleanup where path = any (p_paths);
end;
$$;

revoke all on function public.orphaned_photos(text, integer), public.forget_photos(text, text[])
  from public, anon, authenticated;
grant execute on function public.orphaned_photos(text, integer), public.forget_photos(text, text[])
  to service_role;
