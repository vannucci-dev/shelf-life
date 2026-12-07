-- Data shaped like the live project before the households migration.
insert into auth.users (id, email, raw_user_meta_data) values
  ('a0000000-0000-4000-8000-000000000001', 'lorenzo@example.test', '{"full_name": "Lorenzo Example"}'),
  ('a0000000-0000-4000-8000-000000000002', 'solo@example.test', '{}'),
  ('a0000000-0000-4000-8000-000000000003', 'empty@example.test', null);

insert into public.items (id, owner_id, name, location, expiry_kind, updated_at, deleted_at, thumbnail_path) values
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Milk', 'fridge', 'use_by',
   '2026-12-01T10:00:00Z', null, 'a0000000-0000-4000-8000-000000000001/milk-thumb.jpg'),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Rice', 'pantry', 'none',
   '2026-12-02T10:00:00Z', '2026-12-03T10:00:00Z', null),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'Eggs', 'fridge', 'none',
   '2026-12-01T10:00:00Z', null, null);
insert into public.user_product_overrides (id, owner_id, barcode, name) values
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '5000112548167', 'Milk'),
  ('b0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', '5000112548167', 'Semi-skimmed');
insert into public.saved_recipes (id, owner_id, title, source) values
  ('b0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Pie', 'url');
insert into public.settings (id, owner_id, expiring_soon_days) values
  ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 5);
do $$
begin
  perform public.save_recipe_suggestions('a0000000-0000-4000-8000-000000000001', repeat('a', 64), '[]', 'm');
  perform public.save_recipe_suggestions('a0000000-0000-4000-8000-000000000002', repeat('a', 64), '[]', 'm');
end;
$$;

create table public._before as
  select 'items' as t, id, owner_id, updated_at, synced_at from public.items
  union all select 'overrides', id, owner_id, updated_at, synced_at from public.user_product_overrides
  union all select 'recipes', id, owner_id, updated_at, synced_at from public.saved_recipes;
