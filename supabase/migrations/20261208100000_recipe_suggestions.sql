-- Recipe suggestions (task 16, Req 10, ADR-0005).
--
-- recipe_suggestions caches the ranked answer of the recipes edge function per
-- inventory snapshot and filter set (`cache_key`), so opening Recipes again
-- with nothing changed costs nothing. The daily digest (task 17) will reuse the
-- newest entry. recipe_requests is a per-user rate limit for model calls, like
-- extract_requests. Only the service role (the edge function) touches either;
-- clients cannot see or change them.

create table public.recipe_suggestions (
  owner_id uuid not null references auth.users (id) on delete cascade,
  cache_key text not null check (cache_key ~ '^[0-9a-f]{64}$'),
  recipes jsonb not null check (jsonb_typeof(recipes) = 'array'),
  model text,
  created_at timestamptz not null default now(),
  primary key (owner_id, cache_key)
);

create index recipe_suggestions_owner_created on public.recipe_suggestions (owner_id, created_at desc);

comment on table public.recipe_suggestions is
  'Ranked recipe suggestions per user, inventory snapshot and filters. Only the newest few are kept.';

alter table public.recipe_suggestions enable row level security;
revoke all on public.recipe_suggestions from anon, authenticated;

create function public.save_recipe_suggestions(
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
begin
  insert into public.recipe_suggestions (owner_id, cache_key, recipes, model)
  values (p_owner, p_cache_key, p_recipes, p_model)
  on conflict (owner_id, cache_key) do update
    set recipes = excluded.recipes, model = excluded.model, created_at = now();

  -- Keep only the newest entries: older snapshots of the inventory are never asked for again.
  delete from public.recipe_suggestions
  where owner_id = p_owner
    and cache_key not in (
      select cache_key from public.recipe_suggestions
      where owner_id = p_owner
      order by created_at desc
      limit greatest(p_keep, 1)
    );
end;
$$;

comment on function public.save_recipe_suggestions(uuid, text, jsonb, text, integer) is
  'Stores recipe suggestions for a cache key and prunes the user''s older entries.';

revoke all on function public.save_recipe_suggestions(uuid, text, jsonb, text, integer)
  from public, anon, authenticated;
grant execute on function public.save_recipe_suggestions(uuid, text, jsonb, text, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- Rate limit for model calls (cache hits don't count)
-- ---------------------------------------------------------------------------

create table public.recipe_requests (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index recipe_requests_owner_created on public.recipe_requests (owner_id, created_at);

comment on table public.recipe_requests is
  'One row per recipe model call, for the per-user rate limit. Rows older than a day are pruned.';

alter table public.recipe_requests enable row level security;
revoke all on public.recipe_requests from anon, authenticated;

create function public.claim_recipe_slot(p_owner uuid, p_per_hour integer, p_per_day integer)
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
  -- Serialise claims per user, so two requests at once can't both take the last slot.
  perform pg_advisory_xact_lock(hashtextextended('recipes:' || p_owner::text, 0));

  delete from public.recipe_requests
  where owner_id = p_owner and created_at < now() - interval '1 day';

  select count(*) filter (where created_at >= now() - interval '1 hour'), count(*)
  into last_hour, last_day
  from public.recipe_requests
  where owner_id = p_owner;

  if last_day >= p_per_day then
    select min(created_at) into oldest from public.recipe_requests where owner_id = p_owner;
    retry_after := ceil(extract(epoch from (oldest + interval '1 day' - now())));
  elsif last_hour >= p_per_hour then
    select min(created_at) into oldest from public.recipe_requests
    where owner_id = p_owner and created_at >= now() - interval '1 hour';
    retry_after := ceil(extract(epoch from (oldest + interval '1 hour' - now())));
  else
    insert into public.recipe_requests (owner_id) values (p_owner);
    return jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
  end if;

  return jsonb_build_object('allowed', false, 'retry_after_seconds', greatest(retry_after, 1));
end;
$$;

comment on function public.claim_recipe_slot(uuid, integer, integer) is
  'Records a recipe model call for the user if they are under both limits; otherwise says how long to wait.';

revoke all on function public.claim_recipe_slot(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_recipe_slot(uuid, integer, integer) to service_role;
