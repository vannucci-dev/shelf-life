-- Display names (task 24 prep, Req 11.13).
--
-- People who sign in with an email code have no name from their sign-in, so
-- other members saw the part of their email before the @. Anyone can now set a
-- display name, which wins over the sign-in name everywhere members are named
-- (get_household(), preview_invite()). Clearing it goes back to the old
-- default: the Google name, else the email prefix.
--
-- The names live in their own table rather than in the auth user's metadata,
-- so a later Google sign-in can never overwrite them. Only the RPCs below and
-- private.member_name() touch it.
--
--   set_display_name(name)   1 to 40 characters; blank clears it. Returns the
--                            name others now see.

create table private.display_names (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  updated_at timestamptz not null default now()
);

comment on table private.display_names is
  'The name a person chose to be shown by in their household. Without a row, the sign-in name or email prefix is used.';

create or replace function private.member_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select d.name from private.display_names d where d.user_id = p_user),
    (select coalesce(
       nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
       nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
       nullif(split_part(coalesce(u.email, ''), '@', 1), ''))
     from auth.users u where u.id = p_user),
    'Someone')
$$;

revoke all on function private.member_name(uuid) from public, anon, authenticated;

create function public.set_display_name(p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.require_user();
  -- Control characters (new lines, tabs) are dropped and runs of spaces kept to one.
  v_name text := btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'),
                                      '\s+', ' ', 'g'));
begin
  if v_name = '' then
    delete from private.display_names where user_id = uid;
  elsif char_length(v_name) > 40 then
    raise exception 'Use a name of up to 40 characters' using errcode = '22023';
  else
    insert into private.display_names (user_id, name) values (uid, v_name)
    on conflict (user_id) do update set name = excluded.name, updated_at = now();
  end if;
  return private.member_name(uid);
end;
$$;

comment on function public.set_display_name(text) is
  'Sets the name the caller is shown by in their household (1 to 40 characters); blank goes back to the sign-in name. Returns the name now shown.';

revoke all on function public.set_display_name(text) from public, anon;
grant execute on function public.set_display_name(text) to authenticated;
