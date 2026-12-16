-- Features turned on per person from the admin panel (Alex, 20/10): plugins first. The admin edits
-- access.features from the person's page (the panel already writes access); the app asks my_features()
-- for its own account and shows what's on.

alter table public.access add column if not exists features text[] not null default '{}';

create or replace function public.my_features() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select features from access where user_id = auth.uid()), '{}')
$$;
revoke all on function public.my_features() from public, anon;
grant execute on function public.my_features() to authenticated;
