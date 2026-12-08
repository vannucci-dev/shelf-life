-- Live sync between household members (Req 7.3, 11).
--
-- Devices only synced on a 60-second timer and when the app regained focus, so
-- a quantity changed on one phone could take minutes to show on another, or
-- not show until the other phone was reopened. Devices now listen to Supabase
-- Realtime's postgres_changes for the synced tables and run a sync when one
-- arrives. Realtime checks each row against the listener's row-level security,
-- so a member only hears about their own household's rows (and their own
-- settings). The payload is not used: the device pulls the rows as usual.

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end;
$$;

alter publication supabase_realtime
  add table public.items, public.user_product_overrides, public.saved_recipes, public.settings;
