-- Task 26: the 7-day best-before grace (design §3) in the daily digest.
--
-- due_digests() now marks each listed item with `expired`, using the same rule
-- as the app's expiryStatus(): past a use-by, estimated or opened-rule date is
-- expired the day after; a printed best-before date is only "past best before"
-- for 7 days and expired from the 8th. The digest groups items by it.
-- Same signature and return type, so `create or replace` keeps the grants.

create or replace function public.due_digests(p_secret text, p_now timestamptz default now())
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
        jsonb_build_object(
          'id', i.id, 'name', i.name, 'expires', i.expires, 'location', i.location,
          'expired', i.expired)
        order by i.expires, i.name
      ) filter (where i.rank <= 30) as items
    from due
    join lateral (
      select
        it.id,
        it.name,
        it.location,
        coalesce(it.effective_expiry, it.expiry_date) as expires,
        -- Design §3: past a use-by, estimated or opened-rule date is expired the
        -- next day; a printed best-before date gets 7 days of grace first.
        coalesce(it.effective_expiry, it.expiry_date) < due.digest_date
          and not (
            it.expiry_kind = 'best_before'
            and it.expiry_date is not null
            and coalesce(it.effective_expiry, it.expiry_date) = it.expiry_date
            and it.expiry_date >= due.digest_date - 7
          ) as expired,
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

