-- Crashes and hangs (Alex, 19/10): the Mac and iPhone apps hand MetricKit's reports to crash_reports when
-- "Enviar relatórios de travamento" is on (Ajustes › Privacidade). Only technical data: the kind, a signature
-- that groups the same problem (kind · exception · first frame in the app), a readable reason, the call stacks
-- MetricKit wrote, versions. The admin panel's "Travamentos" reads them through admin_crashes().

create table if not exists public.crash_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('crash', 'hang', 'cpu', 'disk')),
  signature text not null check (char_length(signature) <= 300),
  reason text not null default '' check (char_length(reason) <= 500),
  payload text check (char_length(payload) <= 160000),
  device text not null check (device in ('macos', 'ios')),
  app_version text check (char_length(app_version) <= 40),
  os_version text check (char_length(os_version) <= 80),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists crash_reports_sig on public.crash_reports (signature, occurred_at desc);
create index if not exists crash_reports_recent on public.crash_reports (occurred_at desc);

alter table public.crash_reports enable row level security;
drop policy if exists crash_send on public.crash_reports;
create policy crash_send on public.crash_reports for insert to authenticated with check (user_id = auth.uid());
drop policy if exists crash_read on public.crash_reports;
create policy crash_read on public.crash_reports for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists crash_delete on public.crash_reports;
create policy crash_delete on public.crash_reports for delete to authenticated using (public.is_admin());
-- Same rule as every table with a user_id (migration 26): nothing for an account that isn't approved.
drop policy if exists approved_only on public.crash_reports;
create policy approved_only on public.crash_reports as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());
grant select, insert, delete on public.crash_reports to authenticated;

-- Only for the admin: the same problem grouped, newest first (how many times, how many people, which versions).
create or replace function public.admin_crashes(days int default 30) returns table (
  signature text, kind text, reason text, devices text[], versions text[], reports bigint, people bigint,
  first_seen timestamptz, last_seen timestamptz, latest uuid
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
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
revoke all on function public.admin_crashes(int) from public, anon;
grant execute on function public.admin_crashes(int) to authenticated;

-- The overview gets a count of the last 7 days.
create or replace function public.admin_crash_count() returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return json_build_object(
    'reports_7d', (select count(*) from crash_reports where occurred_at > now() - interval '7 days'),
    'people_7d', (select count(distinct user_id) from crash_reports where occurred_at > now() - interval '7 days'));
end $$;
revoke all on function public.admin_crash_count() from public, anon;
grant execute on function public.admin_crash_count() to authenticated;
