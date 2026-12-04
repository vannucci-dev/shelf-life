-- Saving a device's Web Push subscription (task 14, Req 5.2).
--
-- A push endpoint belongs to a browser install, not to an account, and
-- `push_subscriptions.endpoint` is unique. When someone signs in to a different
-- account on the same phone, a plain insert would hit the old account's row,
-- which row-level security hides from them. This function saves the endpoint
-- for the caller, moving it over from any previous owner, and refreshes the
-- keys if the browser rotated them.

create function public.save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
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

  insert into public.push_subscriptions (owner_id, endpoint, p256dh, auth, user_agent)
  values (caller, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set owner_id = excluded.owner_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent
  returning id into saved;

  return saved;
end;
$$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
