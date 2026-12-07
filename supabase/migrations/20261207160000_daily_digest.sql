-- Daily expiry digest (task 15, Req 5.1–5.3, design §4.4).
--
-- Every 15 minutes pg_cron calls the `digest` edge function through pg_net.
-- The function asks `due_digests()` which users are due: notifications on,
-- their digest time passed less than an hour ago in their own time zone, no
-- digest sent yet for that day, and at least one item expiring soon or expired.
-- Each user it returns is marked as sent for that day, so nobody gets two.
--
-- The call is authenticated with a random secret that lives only in this
-- database (private.digest_config). The cron job sends it in a header and
-- due_digests() checks it, so no key has to be copied into function secrets.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- Time zones: the device reports its IANA zone with its push subscription.
-- ---------------------------------------------------------------------------

alter table public.push_subscriptions add column time_zone text;

drop function public.save_push_subscription(text, text, text, text);

-- Same as before (20261204140000), plus the device's time zone. The zone is
-- stored on the subscription and on the user's settings row, when the device
-- has synced one. Settings keep their `updated_at`, so last-write-wins sync is
-- unaffected. An unknown zone is ignored rather than refused.
create function public.save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null,
  p_time_zone text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  zone text;
  saved uuid;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint not like 'https://%' or length(p_endpoint) > 2048 then
    raise exception 'invalid push endpoint' using errcode = '22023';
  end if;
  if coalesce(length(p_p256dh), 0) not between 1 and 200
     or coalesce(length(p_auth), 0) not between 1 and 100 then
    raise exception 'invalid push keys' using errcode = '22023';
  end if;

  select name into zone from pg_catalog.pg_timezone_names
  where name = p_time_zone and length(p_time_zone) <= 64;

  insert into public.push_subscriptions (owner_id, endpoint, p256dh, auth, user_agent, time_zone)
  values (caller, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300), zone)
  on conflict (endpoint) do update
    set owner_id = excluded.owner_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent,
        time_zone = coalesce(excluded.time_zone, public.push_subscriptions.time_zone)
  returning id into saved;

  if zone is not null then
    update public.settings set time_zone = zone
    where owner_id = caller and time_zone is distinct from zone;
  end if;

  return saved;
end;
$$;

revoke all on function public.save_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Private bookkeeping, not exposed through the API.
-- ---------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.digest_config (
  id boolean primary key default true check (id),
  secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  -- Where the cron job sends its request. Null turns the job into a no-op.
  function_url text
);

-- The hosted project. A local database gets the same row, but its cron calls
-- are refused there because its secret is different.
insert into private.digest_config (function_url)
values ('https://hyttjdbxxbqkyisazmgr.supabase.co/functions/v1/digest');

create table private.digest_sends (
  owner_id uuid not null references auth.users (id) on delete cascade,
  digest_date date not null,
  sent_at timestamptz not null default now(),
  primary key (owner_id, digest_date)
);

-- ---------------------------------------------------------------------------
-- due_digests(): picks and claims the users to notify now.
-- ---------------------------------------------------------------------------

create function public.due_digests(p_secret text, p_now timestamptz default now())
returns table (
  owner_id uuid,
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
      st.expiring_soon_days,
      st.digest_time::time as digest_time,
      (p_now at time zone coalesce(
        st.time_zone,
        (select ps.time_zone from public.push_subscriptions ps
         where ps.owner_id = st.owner_id and ps.time_zone is not null
         order by ps.created_at desc limit 1),
        'UTC')) as local_now
    from public.settings st
    where st.notifications_enabled
      and st.deleted_at is null
      and exists (select 1 from public.push_subscriptions ps where ps.owner_id = st.owner_id)
  ),
  due as (
    -- Today's digest, or yesterday's when its time was just before midnight.
    select c.owner_id, c.expiring_soon_days, d.day as digest_date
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
      due.digest_date,
      count(*)::integer as item_count,
      jsonb_agg(
        jsonb_build_object('name', i.name, 'expires', i.expires, 'location', i.location)
        order by i.expires, i.name
      ) filter (where i.rank <= 30) as items
    from due
    join lateral (
      select
        it.name,
        it.location,
        coalesce(it.effective_expiry, it.expiry_date) as expires,
        row_number() over (order by coalesce(it.effective_expiry, it.expiry_date), it.name) as rank
      from public.items it
      where it.owner_id = due.owner_id
        and it.deleted_at is null
        and it.status = 'active'
        and it.expiry_kind <> 'none'
        and coalesce(it.effective_expiry, it.expiry_date) <= due.digest_date + due.expiring_soon_days
    ) i on true
    group by due.owner_id, due.digest_date
  ),
  claimed as (
    insert into private.digest_sends (owner_id, digest_date)
    select l.owner_id, l.digest_date from listed l
    on conflict do nothing
    returning private.digest_sends.owner_id, private.digest_sends.digest_date
  )
  select
    l.owner_id,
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
-- The schedule: every 15 minutes, call the edge function with the secret.
-- ---------------------------------------------------------------------------

create function private.call_digest()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  config private.digest_config;
begin
  select * into config from private.digest_config;
  if config.function_url is null then
    return;
  end if;
  perform net.http_post(
    url := config.function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-digest-secret', config.secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end;
$$;

revoke all on function private.call_digest() from public;

select cron.schedule('daily-digest', '*/15 * * * *', 'select private.call_digest()');
