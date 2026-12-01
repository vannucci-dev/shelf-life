-- Shelf Life: initial schema (task 8, design §3 and §7, ADR-0002).
--
-- Every user table:
--   * has `owner_id` referencing auth.users with ON DELETE CASCADE, so deleting
--     the auth user removes all of their rows (Req 8.3);
--   * has row-level security limited to `owner_id = auth.uid()`;
--   * is not reachable by the `anon` role at all.
--
-- Synced tables (items, settings, user_product_overrides, saved_recipes) also carry:
--   * `created_at` / `updated_at` / `deleted_at` written by the device, used for
--     last-write-wins and soft deletes;
--   * `synced_at`, stamped by the server on every write. The sync engine (task 9)
--     pulls with `synced_at > cursor` rather than `updated_at > cursor`, because a
--     device that was offline can push an old `updated_at` long after another
--     device has moved its cursor past it.
--   * a trigger that ignores an update whose `updated_at` is older than the stored
--     row, so last write wins even when pushes arrive out of order.

-- ---------------------------------------------------------------------------
-- Shared trigger functions
-- ---------------------------------------------------------------------------

create function public.stamp_synced_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

comment on function public.stamp_synced_at() is
  'Sets synced_at to the server time on every insert and update, for the sync pull cursor.';

create function public.keep_newest_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Returning NULL from a BEFORE UPDATE trigger skips the update, so an upsert
  -- carrying an older version leaves the newer stored row untouched.
  if new.updated_at < old.updated_at then
    return null;
  end if;
  return new;
end;
$$;

comment on function public.keep_newest_write() is
  'Last write wins: skips an update whose updated_at is older than the stored row.';

-- ---------------------------------------------------------------------------
-- items (design §3 Item)
-- ---------------------------------------------------------------------------

create table public.items (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  product_id text,
  category text,
  location text not null check (location in ('fridge', 'freezer', 'pantry', 'spice_rack')),
  quantity numeric check (quantity >= 0),
  unit text,
  expiry_date date,
  expiry_kind text not null check (expiry_kind in ('use_by', 'best_before', 'estimated', 'none')),
  opened_at date,
  effective_expiry date,
  thumbnail_path text,
  notes text,
  source text not null default 'manual' check (source in ('manual', 'photo', 'barcode')),
  extraction_confidence jsonb,
  status text not null default 'active' check (status in ('active', 'consumed', 'discarded')),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default now()
);

create index items_owner_synced_idx on public.items (owner_id, synced_at);
-- The daily digest (task 15) reads active items by expiry.
create index items_owner_active_expiry_idx on public.items (owner_id, effective_expiry)
  where status = 'active' and deleted_at is null;

-- ---------------------------------------------------------------------------
-- products: barcode cache shared by everyone, written only by edge functions
-- ---------------------------------------------------------------------------

create table public.products (
  barcode text primary key check (barcode ~ '^[0-9]{6,14}$'),
  name text not null,
  brand text,
  quantity_text text,
  category text,
  source text not null check (source in ('open_food_facts', 'user')),
  fetched_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- user_product_overrides: a user's own corrections for a barcode (Req 9.3)
-- ---------------------------------------------------------------------------

create table public.user_product_overrides (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  barcode text not null check (barcode ~ '^[0-9]{6,14}$'),
  name text,
  category text,
  default_location text check (default_location in ('fridge', 'freezer', 'pantry', 'spice_rack')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default now(),
  unique (owner_id, barcode)
);

create index user_product_overrides_owner_synced_idx
  on public.user_product_overrides (owner_id, synced_at);

-- ---------------------------------------------------------------------------
-- saved_recipes: favourite recipes (Req 10.7)
-- ---------------------------------------------------------------------------

create table public.saved_recipes (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  ingredients jsonb not null default '[]' check (jsonb_typeof(ingredients) = 'array'),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  minutes integer check (minutes > 0),
  tags text[] not null default '{}',
  source text not null check (source in ('ai_generated', 'url')),
  source_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default now()
);

create index saved_recipes_owner_synced_idx on public.saved_recipes (owner_id, synced_at);

-- ---------------------------------------------------------------------------
-- settings: one row per user, keyed like the device (`id = owner_id`)
-- ---------------------------------------------------------------------------

create table public.settings (
  id uuid primary key,
  owner_id uuid not null unique default auth.uid() references auth.users (id) on delete cascade,
  expiring_soon_days integer not null default 3 check (expiring_soon_days between 0 and 30),
  digest_time text not null default '18:00' check (digest_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- IANA zone for the digest (task 15), e.g. 'Europe/London'. Filled in by the device.
  time_zone text,
  notifications_enabled boolean not null default false,
  dietary text[] not null default '{}',
  keep_photos boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  synced_at timestamptz not null default now(),
  check (id = owner_id)
);

create index settings_owner_synced_idx on public.settings (owner_id, synced_at);

-- ---------------------------------------------------------------------------
-- push_subscriptions: Web Push endpoints per device (task 14). Not synced.
-- ---------------------------------------------------------------------------

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index push_subscriptions_owner_idx on public.push_subscriptions (owner_id);

-- ---------------------------------------------------------------------------
-- Sync triggers
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['items', 'user_product_overrides', 'saved_recipes', 'settings'] loop
    execute format(
      'create trigger keep_newest_write before update on public.%I
         for each row execute function public.keep_newest_write()', t);
    -- Named to sort after keep_newest_write: BEFORE triggers fire alphabetically.
    execute format(
      'create trigger stamp_synced_at before insert or update on public.%I
         for each row execute function public.stamp_synced_at()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security and grants
-- ---------------------------------------------------------------------------

alter table public.items enable row level security;
alter table public.products enable row level security;
alter table public.user_product_overrides enable row level security;
alter table public.saved_recipes enable row level security;
alter table public.settings enable row level security;
alter table public.push_subscriptions enable row level security;

-- Signed-out visitors get nothing. Supabase grants every new public table to
-- anon by default, so take that back explicitly.
revoke all on
  public.items, public.products, public.user_product_overrides,
  public.saved_recipes, public.settings, public.push_subscriptions
from anon;

-- products is read-only to clients; edge functions write it with the service role.
revoke all on public.products from authenticated;
grant select on public.products to authenticated;

create policy "Signed-in users can read the product cache"
  on public.products for select to authenticated
  using (true);

-- Owner-only policies for every user table. `(select auth.uid())` is evaluated
-- once per statement instead of once per row.
do $$
declare
  t text;
begin
  foreach t in array array[
    'items', 'user_product_overrides', 'saved_recipes', 'settings', 'push_subscriptions'
  ] loop
    execute format('revoke all on public.%I from authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format(
      'create policy "Owners can read their rows" on public.%I for select to authenticated
         using (owner_id = (select auth.uid()))', t);
    execute format(
      'create policy "Owners can add their rows" on public.%I for insert to authenticated
         with check (owner_id = (select auth.uid()))', t);
    execute format(
      'create policy "Owners can change their rows" on public.%I for update to authenticated
         using (owner_id = (select auth.uid()))
         with check (owner_id = (select auth.uid()))', t);
    execute format(
      'create policy "Owners can delete their rows" on public.%I for delete to authenticated
         using (owner_id = (select auth.uid()))', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Storage: private thumbnails bucket (task 13), one folder per user
-- Paths look like `<user id>/<item id>.jpg`.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('thumbnails', 'thumbnails', false, 1048576, array['image/jpeg', 'image/webp', 'image/png'])
on conflict (id) do nothing;

create policy "Owners can read their thumbnails"
  on storage.objects for select to authenticated
  using (bucket_id = 'thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can upload their thumbnails"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can replace their thumbnails"
  on storage.objects for update to authenticated
  using (bucket_id = 'thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can delete their thumbnails"
  on storage.objects for delete to authenticated
  using (bucket_id = 'thumbnails' and (storage.foldername(name))[1] = (select auth.uid())::text);
