-- Moderators in the admin panel (Alex, 23/10): someone the admin trusts with part of the panel. A moderator
-- edits the public roadmap, approves or refuses accounts that are still waiting (never takes access from
-- someone who already uses the Bots, never touches their plugins or cloud), and sees the numbers: the
-- overview, versions and the list of crashes (not the reports). Ideas and feedback (with their logs), the
-- cloud, notes, announcements, the PIN, a person's own page and who is a moderator stay the admin's.
-- Only the admin makes or unmakes a moderator, by e-mail, like access_admins.

create table if not exists public.access_moderators (
  email text primary key,
  added_at timestamptz not null default now()
);
alter table public.access_moderators enable row level security;
revoke all on public.access_moderators from public, anon, authenticated;

-- A moderator is a confirmed address on the list whose account was approved; the admin is never "only" one.
create or replace function public.is_moderator() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from access_moderators m join auth.users u on lower(u.email) = lower(m.email)
                 join access a on a.user_id = u.id
                 where u.id = auth.uid() and u.email_confirmed_at is not null and a.status = 'approved');
$$;

-- What the panel shows after signing in: 'admin', 'moderator' or nothing.
create or replace function public.panel_role() returns text language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then 'admin' when public.is_moderator() then 'moderator' end;
$$;

-- A moderator decides only accounts still waiting, and only their status (access also holds plugins and the cloud).
create or replace function public.moderator_decide(person uuid, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_moderator()) then raise exception 'só o admin ou um moderador' using errcode = '42501'; end if;
  update access set status = case when approve then 'approved' else 'denied' end, decided_at = now()
  where user_id = person and status = 'pending';
  if not found then raise exception 'esse pedido já foi decidido' using errcode = '22023'; end if;
end $$;

-- Only the admin: who is a moderator (as accounts), and making or unmaking one.
create or replace function public.admin_moderators() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return query select u.id from access_moderators m join auth.users u on lower(u.email) = lower(m.email);
end $$;

create or replace function public.admin_set_moderator(person uuid, moderator boolean) returns void
language plpgsql security definer set search_path = public as $$
declare mail text;
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  select u.email into mail from auth.users u where u.id = person;
  if mail is null then raise exception 'conta não encontrada' using errcode = '22023'; end if;
  if moderator then
    if not exists (select 1 from access where user_id = person and status = 'approved') then
      raise exception 'aprove a conta antes de torná-la moderadora' using errcode = '22023';
    end if;
    insert into access_moderators (email) values (lower(mail)) on conflict do nothing;
  else
    delete from access_moderators where lower(email) = lower(mail);
  end if;
end $$;

-- The roadmap: the moderator reads hidden cards and writes, like the admin.
drop policy if exists roadmap_read on public.roadmap_items;
create policy roadmap_read on public.roadmap_items for select to anon, authenticated using (published or public.is_admin() or public.is_moderator());
drop policy if exists roadmap_write on public.roadmap_items;
create policy roadmap_write on public.roadmap_items for all to authenticated using (public.is_admin() or public.is_moderator()) with check (public.is_admin() or public.is_moderator());

-- The numbers: the same functions as before (migrations 34, 35, 36), now also for a moderator.
create or replace function public.admin_overview() returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_moderator()) then raise exception 'só o admin ou um moderador' using errcode = '42501'; end if;
  return json_build_object(
    'approved', (select count(*) from access where status = 'approved'),
    'pending', (select count(*) from access where status = 'pending'),
    'active_1d', (select count(distinct u) from (
        select user_id u from app_installs where last_seen_at > now() - interval '1 day'
        union select user_id from runs where created_at > now() - interval '1 day') a),
    'active_7d', (select count(distinct u) from (
        select user_id u from app_installs where last_seen_at > now() - interval '7 days'
        union select user_id from runs where created_at > now() - interval '7 days') a),
    'bots', (select count(*) from bots),
    'bots_7d', (select count(*) from bots where created_at > now() - interval '7 days'),
    'runs_7d', (select count(*) from runs where created_at > now() - interval '7 days'),
    'tokens_7d', (select coalesce(sum(input_tokens + output_tokens), 0) from runs where created_at > now() - interval '7 days'),
    'cost_7d', (select coalesce(sum(cost_microusd), 0) from runs where created_at > now() - interval '7 days'),
    'routines_on', (select count(*) from routines where enabled),
    'ideas_new', (select count(*) from roadmap_ideas where status = 'new'),
    'feedback_new', (select count(*) from feedback where status = 'new'),
    'runs_by_day', (select coalesce(json_agg(json_build_object('day', d::date, 'runs', coalesce(n, 0)) order by d), '[]'::json)
        from generate_series(current_date - 29, current_date, interval '1 day') d
        left join (select created_at::date dd, count(*) n from runs where created_at > current_date - 30 group by 1) r on r.dd = d::date)
  );
end $$;

create or replace function public.admin_versions() returns table (device text, app_version text, installs bigint, active_7d bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_moderator()) then raise exception 'só o admin ou um moderador' using errcode = '42501'; end if;
  return query
  select i.device, coalesce(i.app_version, '?'), count(*), count(*) filter (where i.last_seen_at > now() - interval '7 days')
  from app_installs i group by 1, 2 order by 1, 2 desc;
end $$;

create or replace function public.admin_crashes(days int default 30) returns table (
  signature text, kind text, reason text, devices text[], versions text[], reports bigint, people bigint,
  first_seen timestamptz, last_seen timestamptz, latest uuid
) language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_moderator()) then raise exception 'só o admin ou um moderador' using errcode = '42501'; end if;
  return query
  select c.signature, min(c.kind), (array_agg(c.reason order by c.occurred_at desc))[1],
    array_agg(distinct c.device), array_agg(distinct coalesce(c.app_version, '?')),
    count(*), count(distinct c.user_id), min(c.occurred_at), max(c.occurred_at),
    (array_agg(c.id order by c.occurred_at desc))[1]
  from crash_reports c
  where c.occurred_at > now() - make_interval(days => days)
  group by c.signature
  order by max(c.occurred_at) desc;
end $$;

create or replace function public.admin_crash_count() returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_moderator()) then raise exception 'só o admin ou um moderador' using errcode = '42501'; end if;
  return json_build_object(
    'reports_7d', (select count(*) from crash_reports where occurred_at > now() - interval '7 days'),
    'people_7d', (select count(distinct user_id) from crash_reports where occurred_at > now() - interval '7 days'));
end $$;

create or replace function public.admin_people() returns table (
  user_id uuid, email text, name text, status text, requested_at timestamptz, last_seen timestamptz,
  mac_version text, ios_version text, bots bigint, runs_7d bigint, cost_7d bigint,
  display_name text, avatar_url text, avatar_seed text, agent_version text, has_ios boolean
) language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_moderator()) then raise exception 'só o admin ou um moderador' using errcode = '42501'; end if;
  return query
  select a.user_id, coalesce(a.email, u.email::text), a.name, a.status, a.requested_at,
    greatest((select max(i.last_seen_at) from app_installs i where i.user_id = a.user_id),
             (select max(r.created_at) from runs r where r.user_id = a.user_id),
             (select max(d.last_seen_at) from devices d where d.user_id = a.user_id)),
    (select i.app_version from app_installs i where i.user_id = a.user_id and i.device = 'macos'),
    (select i.app_version from app_installs i where i.user_id = a.user_id and i.device = 'ios'),
    (select count(*) from bots b where b.user_id = a.user_id),
    (select count(*) from runs r where r.user_id = a.user_id and r.created_at > now() - interval '7 days'),
    (select coalesce(sum(r.cost_microusd), 0)::bigint from runs r where r.user_id = a.user_id and r.created_at > now() - interval '7 days'),
    s.display_name, s.avatar_url, s.avatar_seed,
    (select c.daemon_version from computers c where c.user_id = a.user_id and c.kind <> 'cloud' limit 1),
    exists (select 1 from devices d where d.user_id = a.user_id and d.platform = 'ios')
      or exists (select 1 from app_installs i where i.user_id = a.user_id and i.device = 'ios')
  from access a left join auth.users u on u.id = a.user_id left join user_settings s on s.user_id = a.user_id
  order by a.requested_at desc;
end $$;

revoke all on function public.is_moderator(), public.panel_role(), public.moderator_decide(uuid, boolean), public.admin_moderators(), public.admin_set_moderator(uuid, boolean) from public, anon;
grant execute on function public.is_moderator(), public.panel_role(), public.moderator_decide(uuid, boolean), public.admin_moderators(), public.admin_set_moderator(uuid, boolean) to authenticated;
-- The public roadmap's read rule calls is_moderator() for visitors too (it says no for them): without this, nobody
-- signed out could read the roadmap.
grant execute on function public.is_moderator() to anon;
