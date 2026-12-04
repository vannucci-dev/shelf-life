-- Per-user rate limit for photo extraction (task 12, ADR-0003).
--
-- Every call to the extract edge function costs money, so each user gets a
-- number of calls per hour and per day. The function claims a slot before it
-- calls Claude. Only the service role (the edge function) can claim slots or
-- read the log; clients cannot see or change it.

create table public.extract_requests (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index extract_requests_owner_created on public.extract_requests (owner_id, created_at);

comment on table public.extract_requests is
  'One row per photo extraction call, for the per-user rate limit. Rows older than a day are pruned.';

alter table public.extract_requests enable row level security;
revoke all on public.extract_requests from anon, authenticated;

create function public.claim_extract_slot(p_owner uuid, p_per_hour integer, p_per_day integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_hour integer;
  last_day integer;
  oldest timestamptz;
  retry_after integer;
begin
  -- Serialise claims per user, so two photos sent at once can't both take the last slot.
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 0));

  delete from public.extract_requests
  where owner_id = p_owner and created_at < now() - interval '1 day';

  select count(*) filter (where created_at >= now() - interval '1 hour'), count(*)
  into last_hour, last_day
  from public.extract_requests
  where owner_id = p_owner;

  if last_day >= p_per_day then
    select min(created_at) into oldest from public.extract_requests where owner_id = p_owner;
    retry_after := ceil(extract(epoch from (oldest + interval '1 day' - now())));
  elsif last_hour >= p_per_hour then
    select min(created_at) into oldest from public.extract_requests
    where owner_id = p_owner and created_at >= now() - interval '1 hour';
    retry_after := ceil(extract(epoch from (oldest + interval '1 hour' - now())));
  else
    insert into public.extract_requests (owner_id) values (p_owner);
    return jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
  end if;

  return jsonb_build_object('allowed', false, 'retry_after_seconds', greatest(retry_after, 1));
end;
$$;

comment on function public.claim_extract_slot(uuid, integer, integer) is
  'Records a photo extraction for the user if they are under both limits; otherwise says how long to wait.';

revoke all on function public.claim_extract_slot(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_extract_slot(uuid, integer, integer) to service_role;
