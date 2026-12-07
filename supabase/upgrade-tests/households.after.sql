-- Checks after the households migration: every user has a household of their
-- own, and every row is in its owner's household, unchanged.
do $$
declare
  n integer;
begin
  select count(*) into n from auth.users u
  where (select count(*) from public.household_members m where m.user_id = u.id and m.role = 'owner') <> 1;
  if n <> 0 then raise exception '% users do not own exactly one household', n; end if;

  select count(distinct household_id) into n from public.household_members;
  if n <> 3 then raise exception 'expected 3 households, found %', n; end if;

  if (select name from public.households h join public.household_members m on m.household_id = h.id
      where m.user_id = 'a0000000-0000-4000-8000-000000000001') <> 'Lorenzo''s household' then
    raise exception 'the household is not named after its user';
  end if;

  select count(*) into n from public._before b
  left join (
    select id, owner_id, household_id, updated_at, synced_at from public.items
    union all select id, owner_id, household_id, updated_at, synced_at from public.user_product_overrides
    union all select id, owner_id, household_id, updated_at, synced_at from public.saved_recipes
  ) a on a.id = b.id
  left join public.household_members m on m.user_id = b.owner_id
  where a.id is null
     or a.owner_id is distinct from b.owner_id
     or a.household_id is distinct from m.household_id
     or a.updated_at <> b.updated_at
     or a.synced_at <> b.synced_at;
  if n <> 0 then raise exception '% rows were lost, moved to the wrong household or restamped', n; end if;

  select count(*) into n from public.items;
  if n <> 3 then raise exception 'expected 3 items, found %', n; end if;

  select count(*) into n from public.recipe_suggestions r
  join public.household_members m on m.user_id = r.owner_id and m.household_id = r.household_id;
  if n <> 2 then raise exception 'recipe cache rows not moved: %', n; end if;

  if (select expiring_soon_days from public.settings
      where owner_id = 'a0000000-0000-4000-8000-000000000001') <> 5 then
    raise exception 'settings changed';
  end if;
end;
$$;

drop table public._before;

-- Per-field merge (task 21): every existing row has each field stamped with its
-- own updated_at, the same thing devices assume for local rows without a map.
do $$
declare
  n integer;
begin
  select count(*) into n from (
    select field_updated_at m, updated_at from public.items
    union all select field_updated_at, updated_at from public.user_product_overrides
    union all select field_updated_at, updated_at from public.saved_recipes
    union all select field_updated_at, updated_at from public.settings
  ) r
  where r.m = '{}'::jsonb or r.m ? 'synced_at' or r.m ? 'id'
     or exists (select 1 from jsonb_each_text(r.m) e
                where e.value::timestamptz <> date_trunc('milliseconds', r.updated_at));
  if n <> 0 then raise exception '% rows without a correct field_updated_at map', n; end if;
end;
$$;
