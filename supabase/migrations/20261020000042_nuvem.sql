-- Bots na nuvem (Alex, 20/10): the Bots keep working with the Mac off. Whoever turns it on
-- (user_settings.cloud_standby) gets a standby botd in the cloud that takes over only while their Mac
-- is off, and hands back the moment the Mac shows up again. Never both at once:
--  - the Mac is "seen" while its botd heartbeats (computers.kind = 'host', last 90 s, not offline);
--  - the cloud botd works only while it holds the account's lease (botd_leases), which it can only
--    take or renew while the Mac isn't seen; the Mac takes it back (preempts) as soon as it's up;
--  - claim_run hands a cloud computer nothing unless it holds the lease and the Mac isn't seen, so
--    even a cloud botd that missed the news can't take new work. A run it already has finishes there
--    (one active run per Bot keeps the Mac off that Bot meanwhile).
-- Old Macs (a botd that never calls take_lease) still win: their heartbeat alone keeps the cloud away.

alter table public.user_settings add column if not exists cloud_standby boolean not null default false;

-- One cloud computer per account (the host one is already unique).
create unique index if not exists computers_one_cloud_per_user on public.computers (user_id) where kind = 'cloud';

create table if not exists public.botd_leases (
  user_id uuid primary key references auth.users(id) on delete cascade,
  computer_id uuid not null references public.computers(id) on delete cascade,
  kind text not null check (kind in ('host', 'cloud')),
  taken_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.botd_leases enable row level security;
drop policy if exists own_lease_read on public.botd_leases;
create policy own_lease_read on public.botd_leases for select using (user_id = auth.uid());

-- Per account: the sealed hand-off for the cloud (only the supervisor can open it), and the logins
-- bundle that goes back and forth (who wrote it last, when, its hash).
create table if not exists public.cloud_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handoff text,                       -- sealed for the supervisor's key (botd/src/cloud/seal.ts)
  handoff_at timestamptz,
  enrolled_at timestamptz,            -- the supervisor took the hand-off and set the cloud botd up
  logins_at timestamptz,
  logins_origin text check (logins_origin in ('host', 'cloud')),
  logins_hash text,
  woken_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.cloud_state enable row level security;
drop policy if exists owner_all on public.cloud_state;
create policy owner_all on public.cloud_state for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Settings only the project's owner sets (SQL Editor): the supervisor's public key, the hash of its
-- secret, the address that wakes the cloud machine. No policies: only the functions below read it.
create table if not exists public.cloud_config (key text primary key, value text not null);
alter table public.cloud_config enable row level security;

create or replace function public.host_seen(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from computers c where c.user_id = p_user and c.kind = 'host' and c.status <> 'offline'
                 and c.last_seen_at > now() - interval '90 seconds');
$$;

/**
 * Takes or renews the account's lease for p_computer (one of the caller's computers) for p_ttl
 * seconds. A host always gets it (the Mac wins). A cloud computer gets it only while the Mac isn't
 * seen and nobody else holds it; when it takes it fresh, runs the vanished Mac left "running" end as
 * interrupted, so its Bots aren't blocked until the Mac returns.
 * Answers {held, fresh, reason}.
 */
create or replace function public.take_lease(p_computer uuid, p_ttl_seconds int default 60) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c computers; l botd_leases; ttl interval := make_interval(secs => greatest(15, least(coalesce(p_ttl_seconds, 60), 600)));
begin
  select * into c from computers where id = p_computer and user_id = auth.uid();
  if not found then raise exception 'not your computer'; end if;
  select * into l from botd_leases where user_id = c.user_id for update;
  if c.kind <> 'cloud' then
    insert into botd_leases (user_id, computer_id, kind, taken_at, expires_at) values (c.user_id, c.id, 'host', now(), now() + ttl)
      on conflict (user_id) do update set computer_id = excluded.computer_id, kind = 'host',
        taken_at = case when botd_leases.computer_id = excluded.computer_id then botd_leases.taken_at else now() end,
        expires_at = excluded.expires_at;
    return jsonb_build_object('held', true, 'fresh', l.computer_id is distinct from c.id);
  end if;
  if host_seen(c.user_id) then
    delete from botd_leases where user_id = c.user_id and computer_id = c.id;
    return jsonb_build_object('held', false, 'reason', 'mac_online');
  end if;
  -- A Mac's lease counts only while the Mac is seen (checked just above): a Mac that went to sleep
  -- holding it doesn't keep the cloud out until it expires.
  if l.user_id is not null and l.computer_id <> c.id and l.kind = 'cloud' and l.expires_at > now() then
    return jsonb_build_object('held', false, 'reason', 'held_elsewhere');
  end if;
  insert into botd_leases (user_id, computer_id, kind, taken_at, expires_at) values (c.user_id, c.id, 'cloud', now(), now() + ttl)
    on conflict (user_id) do update set computer_id = excluded.computer_id, kind = 'cloud',
      taken_at = case when botd_leases.computer_id = excluded.computer_id and botd_leases.expires_at > now() then botd_leases.taken_at else now() end,
      expires_at = excluded.expires_at;
  if l.computer_id is distinct from c.id or l.expires_at <= now() then
    update runs set status = 'error', error = 'mac_offline', finished_at = now()
     where user_id = c.user_id and status in ('running', 'waiting_user') and finished_at is null
       and claimed_by in (select id from computers where user_id = c.user_id and kind <> 'cloud');
    return jsonb_build_object('held', true, 'fresh', true);
  end if;
  return jsonb_build_object('held', true, 'fresh', false);
end $$;

create or replace function public.release_lease(p_computer uuid) returns void
language sql security definer set search_path = public as $$
  delete from botd_leases where user_id = auth.uid() and computer_id = p_computer;
$$;

/** Whether p_computer may take new work now: the Mac always; a cloud computer only with the lease and the Mac away. */
create or replace function public.may_claim(p_computer uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when c.kind <> 'cloud' then true
      else exists (select 1 from botd_leases l where l.user_id = c.user_id and l.computer_id = c.id and l.expires_at > now())
           and not host_seen(c.user_id) end
    from computers c where c.id = p_computer and c.user_id = auth.uid()), true);
$$;

create or replace function claim_run(p_computer uuid) returns runs language sql security invoker as $$
  update runs set status = 'running', claimed_by = p_computer, claimed_at = now(), started_at = now()
  where public.may_claim(p_computer) and id = (
    select r.id from runs r
    where r.user_id = auth.uid() and r.status = 'queued'
      and not exists (select 1 from runs a where a.bot_id = r.bot_id and a.status in ('running','waiting_user') and a.finished_at is null)
    order by exists (select 1 from messages m where m.id = r.trigger_message_id and m.author_kind = 'user') desc, r.created_at
    for update skip locked limit 1)
  returning *;
$$;

/** The supervisor's public key, for the Mac to seal the hand-off (null until the owner sets it). */
create or replace function public.cloud_supervisor_key() returns text
language sql stable security definer set search_path = public as $$
  select value from cloud_config where key = 'supervisor_public_key';
$$;

/**
 * The supervisor (botd/src/cloud/supervisor.ts) asks, with its secret, who has the cloud on and the
 * hand-offs waiting; a hand-off it reads is cleared (it's used once).
 */
create or replace function public.cloud_supervisor_poll(p_secret text)
returns table (user_id uuid, enabled boolean, handoff text, mac_seen boolean, lease_kind text, lease_expires_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
begin
  if encode(digest(coalesce(p_secret, ''), 'sha256'), 'hex') is distinct from (select value from cloud_config where key = 'supervisor_secret_sha256') then
    raise exception 'not the supervisor';
  end if;
  return query
    with taken as (
      -- RETURNING gives the row after the update: the hand-off comes from the row as it was (o).
      update cloud_state s set handoff = null, enrolled_at = now(), updated_at = now()
        from cloud_state o
       where o.user_id = s.user_id and s.handoff is not null returning s.user_id, o.handoff)
    select u.user_id, u.cloud_standby, t.handoff, host_seen(u.user_id), l.kind, l.expires_at
      from user_settings u
      left join taken t on t.user_id = u.user_id
      left join botd_leases l on l.user_id = u.user_id
     where u.cloud_standby or t.handoff is not null
        or exists (select 1 from cloud_state s where s.user_id = u.user_id and s.enrolled_at is not null);
end $$;

-- Work arrives for someone whose Mac is off and whose cloud botd isn't holding the lease (its
-- machine may have paused itself after 30 idle minutes): a visit to the machine's public address
-- wakes it. At most once a minute per account; only where pg_net is on and the owner set wake_url.
create or replace function public.wake_cloud() returns trigger
language plpgsql security definer set search_path = public as $$
declare url text;
begin
  if not exists (select 1 from user_settings where user_id = new.user_id and cloud_standby) then return new; end if;
  if host_seen(new.user_id) then return new; end if;
  if exists (select 1 from botd_leases where user_id = new.user_id and kind = 'cloud' and expires_at > now()) then return new; end if;
  select value into url from cloud_config where key = 'wake_url';
  if url is null or not exists (select 1 from pg_extension where extname = 'pg_net') then return new; end if;
  insert into cloud_state (user_id, woken_at) values (new.user_id, now())
    on conflict (user_id) do update set woken_at = now()
    where cloud_state.woken_at is null or cloud_state.woken_at < now() - interval '1 minute';
  if not found then return new; end if;
  execute 'select net.http_get($1)' using url;
  return new;
exception when others then
  return new;   -- waking is best effort: never in the way of a message
end $$;

drop trigger if exists runs_wake_cloud on public.runs;
create trigger runs_wake_cloud after insert on public.runs for each row when (new.status = 'queued') execute function public.wake_cloud();

grant execute on function public.take_lease(uuid, int), public.release_lease(uuid), public.may_claim(uuid),
  public.cloud_supervisor_key(), public.host_seen(uuid) to authenticated;
grant execute on function public.cloud_supervisor_poll(text) to anon, authenticated;
