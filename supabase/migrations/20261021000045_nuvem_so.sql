-- Bots na nuvem, nova regra (Alex, 20/10 22:50): "ao ligar a opção no Mac só vai ter a conexão nuvem,
-- e quando desligar volta pro Mac". With user_settings.cloud_standby on, the cloud copy answers all the
-- time, Mac on or off; the Mac takes nothing (no lease, and claim_run refuses it, old Macs included).
-- Off: everything as before 0042 (the Mac answers; the cloud copy holds nothing and stands by).

create or replace function public.cloud_on(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select cloud_standby from user_settings where user_id = p_user), false);
$$;

create or replace function public.take_lease(p_computer uuid, p_ttl_seconds int default 60) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c computers; l botd_leases; ttl interval := make_interval(secs => greatest(15, least(coalesce(p_ttl_seconds, 60), 600)));
begin
  select * into c from computers where id = p_computer and user_id = auth.uid();
  if not found then raise exception 'not your computer'; end if;
  select * into l from botd_leases where user_id = c.user_id for update;
  if c.kind <> 'cloud' then
    -- The cloud has the account: the Mac holds nothing.
    if cloud_on(c.user_id) then
      delete from botd_leases where user_id = c.user_id and computer_id = c.id;
      return jsonb_build_object('held', false, 'reason', 'cloud_on');
    end if;
    insert into botd_leases (user_id, computer_id, kind, taken_at, expires_at) values (c.user_id, c.id, 'host', now(), now() + ttl)
      on conflict (user_id) do update set computer_id = excluded.computer_id, kind = 'host',
        taken_at = case when botd_leases.computer_id = excluded.computer_id then botd_leases.taken_at else now() end,
        expires_at = excluded.expires_at;
    return jsonb_build_object('held', true, 'fresh', l.computer_id is distinct from c.id);
  end if;
  if not cloud_on(c.user_id) then
    delete from botd_leases where user_id = c.user_id and computer_id = c.id;
    return jsonb_build_object('held', false, 'reason', 'cloud_off');
  end if;
  insert into botd_leases (user_id, computer_id, kind, taken_at, expires_at) values (c.user_id, c.id, 'cloud', now(), now() + ttl)
    on conflict (user_id) do update set computer_id = excluded.computer_id, kind = 'cloud',
      taken_at = case when botd_leases.computer_id = excluded.computer_id and botd_leases.expires_at > now() then botd_leases.taken_at else now() end,
      expires_at = excluded.expires_at;
  if l.computer_id is distinct from c.id or l.expires_at <= now() then
    -- Taking over: what a Mac that's gone (asleep, off) left "running" ends as interrupted, so its Bots
    -- aren't stuck. A Mac that's on finishes its own turn and stops taking work.
    if not host_seen(c.user_id) then
      update runs set status = 'error', error = 'mac_offline', finished_at = now()
       where user_id = c.user_id and status in ('running', 'waiting_user') and finished_at is null
         and claimed_by in (select id from computers where user_id = c.user_id and kind <> 'cloud');
    end if;
    return jsonb_build_object('held', true, 'fresh', true);
  end if;
  return jsonb_build_object('held', true, 'fresh', false);
end $$;

/** The Mac may take work unless the cloud has the account; the cloud only with the option on and its lease. */
create or replace function public.may_claim(p_computer uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when c.kind <> 'cloud' then not cloud_on(c.user_id)
      else cloud_on(c.user_id) and exists (select 1 from botd_leases l where l.user_id = c.user_id and l.computer_id = c.id and l.expires_at > now()) end
    from computers c where c.id = p_computer and c.user_id = auth.uid()), true);
$$;

-- Work for someone with the cloud on whose cloud copy isn't holding the lease (its machine paused itself): wake it.
create or replace function public.wake_cloud() returns trigger
language plpgsql security definer set search_path = public as $$
declare url text;
begin
  if not cloud_on(new.user_id) then return new; end if;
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
  return new;
end $$;

grant execute on function public.cloud_on(uuid) to authenticated;
