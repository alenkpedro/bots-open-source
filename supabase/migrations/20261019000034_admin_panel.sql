-- Admin panel (Alex, 19/10): site/admin.html shows an overview, the people who test, ideas and feedback
-- (with the logs someone chose to attach), app versions and announcements. The admin sees counts, e-mails,
-- versions and costs; never conversations, Bots, instructions or files (the functions below return only
-- aggregates). Everything the panel reads that isn't the admin's own goes through is_admin().

-- Which app version each person has on each device, and when they last opened it (the app writes its own row).
create table if not exists public.app_installs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device text not null check (device in ('macos', 'ios')),
  app_version text check (char_length(app_version) <= 40),
  os_version text check (char_length(os_version) <= 80),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, device)
);

-- "Enviar feedback" in the app: the text and, when the person ticks "Anexar os registros", the end of
-- the agent's log with anything that looks like a secret already removed by the app.
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  body text not null check (char_length(body) between 3 and 4000),
  logs text check (char_length(logs) <= 200000),
  device text check (device in ('macos', 'ios')),
  app_version text check (char_length(app_version) <= 40),
  os_version text check (char_length(os_version) <= 80),
  status text not null default 'new' check (status in ('new', 'read', 'done')),
  created_at timestamptz not null default now()
);
create index if not exists feedback_new on public.feedback (status, created_at desc);

-- A notice for everyone who tests, shown once in the app while it's on.
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  body text not null default '' check (char_length(body) <= 600),
  link text check (char_length(link) <= 300 and link ~ '^https://'),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.app_installs enable row level security;
alter table public.feedback enable row level security;
alter table public.announcements enable row level security;

drop policy if exists installs_own on public.app_installs;
create policy installs_own on public.app_installs for all to authenticated using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid());
drop policy if exists approved_only on public.app_installs;
create policy approved_only on public.app_installs as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());
grant select, insert, update on public.app_installs to authenticated;

drop policy if exists feedback_send on public.feedback;
create policy feedback_send on public.feedback for insert to authenticated with check (user_id = auth.uid() and status = 'new');
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists feedback_decide on public.feedback;
create policy feedback_decide on public.feedback for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists feedback_delete on public.feedback;
create policy feedback_delete on public.feedback for delete to authenticated using (public.is_admin());
drop policy if exists approved_only on public.feedback;
create policy approved_only on public.feedback as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());
grant select, insert, update, delete on public.feedback to authenticated;

drop policy if exists notices_read on public.announcements;
create policy notices_read on public.announcements for select to authenticated
  using (public.is_admin() or (public.is_approved() and starts_at <= now() and (ends_at is null or ends_at > now())));
drop policy if exists notices_write on public.announcements;
create policy notices_write on public.announcements for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.announcements to authenticated;

-- ─── Only for the admin: numbers, never content ───

create or replace function public.admin_overview() returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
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

create or replace function public.admin_people() returns table (
  user_id uuid, email text, name text, status text, requested_at timestamptz, last_seen timestamptz,
  mac_version text, ios_version text, bots bigint, runs_7d bigint, cost_7d bigint
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return query
  select a.user_id, coalesce(a.email, u.email::text), a.name, a.status, a.requested_at,
    greatest((select max(i.last_seen_at) from app_installs i where i.user_id = a.user_id),
             (select max(r.created_at) from runs r where r.user_id = a.user_id)),
    (select i.app_version from app_installs i where i.user_id = a.user_id and i.device = 'macos'),
    (select i.app_version from app_installs i where i.user_id = a.user_id and i.device = 'ios'),
    (select count(*) from bots b where b.user_id = a.user_id),
    (select count(*) from runs r where r.user_id = a.user_id and r.created_at > now() - interval '7 days'),
    (select coalesce(sum(r.cost_microusd), 0)::bigint from runs r where r.user_id = a.user_id and r.created_at > now() - interval '7 days')
  from access a left join auth.users u on u.id = a.user_id
  order by a.requested_at desc;
end $$;

create or replace function public.admin_versions() returns table (device text, app_version text, installs bigint, active_7d bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return query
  select i.device, coalesce(i.app_version, '?'), count(*), count(*) filter (where i.last_seen_at > now() - interval '7 days')
  from app_installs i group by 1, 2 order by 1, 2 desc;
end $$;

revoke all on function public.admin_overview(), public.admin_people(), public.admin_versions() from public, anon;
grant execute on function public.admin_overview(), public.admin_people(), public.admin_versions() to authenticated;
