-- The person's page in the admin panel (Alex, 19/10): their picture in the list, and a page with what the
-- panel already promised to show, in more detail: account, computer and devices, usage over 30 days, which
-- engines and models, errors, crashes. Still numbers and versions only; never conversations, Bots' names,
-- instructions or files.

-- The list gains the profile picture, the name the person chose and the agent's version (botd reports it
-- even before the app writes app_installs). The return type changes, so the old function goes first.
drop function if exists public.admin_people();
create function public.admin_people() returns table (
  user_id uuid, email text, name text, status text, requested_at timestamptz, last_seen timestamptz,
  mac_version text, ios_version text, bots bigint, runs_7d bigint, cost_7d bigint,
  display_name text, avatar_url text, avatar_seed text, agent_version text, has_ios boolean
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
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

-- One person, for their page.
create or replace function public.admin_person(person uuid) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return json_build_object(
    'account', (select json_build_object(
        'email', coalesce(a.email, u.email::text), 'name', a.name, 'status', a.status,
        'requested_at', a.requested_at, 'decided_at', a.decided_at,
        'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
        'provider', u.raw_app_meta_data->>'provider',
        'display_name', s.display_name, 'avatar_url', s.avatar_url, 'avatar_seed', s.avatar_seed,
        'timezone', s.timezone, 'default_model', s.default_model, 'onboarding_done', s.onboarding_done)
      from access a left join auth.users u on u.id = a.user_id left join user_settings s on s.user_id = a.user_id
      where a.user_id = person),
    -- The Mac running botd: its state, the agent's version and which engines it can use (ids and labels only).
    'computer', (select json_build_object('status', c.status, 'kind', c.kind, 'agent_version', c.daemon_version,
        'last_seen_at', c.last_seen_at, 'created_at', c.created_at,
        'engines', (select coalesce(json_agg(json_build_object('id', e->>'id', 'label', e->>'label', 'ready', coalesce((e->>'ready')::boolean, true))), '[]'::json)
                    from jsonb_array_elements(case when jsonb_typeof(c.engines) = 'array' then c.engines else '[]'::jsonb end) e))
      from computers c where c.user_id = person and c.kind <> 'cloud' order by c.last_seen_at desc nulls last limit 1),
    'installs', (select coalesce(json_agg(json_build_object('device', i.device, 'app_version', i.app_version, 'os_version', i.os_version, 'last_seen_at', i.last_seen_at)), '[]'::json)
      from app_installs i where i.user_id = person),
    'devices', (select coalesce(json_agg(json_build_object('platform', d.platform, 'last_seen_at', d.last_seen_at, 'push', d.apns_token is not null) order by d.last_seen_at desc nulls last), '[]'::json)
      from devices d where d.user_id = person),
    'usage', (select json_build_object(
        'bots', (select count(*) from bots b where b.user_id = person),
        'bots_7d', (select count(*) from bots b where b.user_id = person and b.created_at > now() - interval '7 days'),
        'routines', (select count(*) from routines r where r.user_id = person),
        'routines_on', (select count(*) from routines r where r.user_id = person and r.enabled),
        'conversations', (select count(*) from conversations c where c.user_id = person),
        'runs', count(*),
        'runs_7d', count(*) filter (where r.created_at > now() - interval '7 days'),
        'runs_30d', count(*) filter (where r.created_at > now() - interval '30 days'),
        'errors_30d', count(*) filter (where r.created_at > now() - interval '30 days' and r.status = 'error'),
        'tokens_30d', coalesce(sum(r.input_tokens::bigint + r.output_tokens) filter (where r.created_at > now() - interval '30 days'), 0),
        'cost_7d', coalesce(sum(r.cost_microusd) filter (where r.created_at > now() - interval '7 days'), 0),
        'cost_30d', coalesce(sum(r.cost_microusd) filter (where r.created_at > now() - interval '30 days'), 0),
        'cost_all', coalesce(sum(r.cost_microusd), 0),
        'first_run', min(r.created_at), 'last_run', max(r.created_at))
      from runs r where r.user_id = person),
    'runs_by_day', (select coalesce(json_agg(json_build_object('day', d::date, 'runs', coalesce(n, 0)) order by d), '[]'::json)
      from generate_series(current_date - 29, current_date, interval '1 day') d
      left join (select created_at::date dd, count(*) n from runs where user_id = person and created_at > current_date - 30 group by 1) r on r.dd = d::date),
    -- Which engine and model did the work in the last 30 days.
    'engines', (select coalesce(json_agg(x order by x.runs desc), '[]'::json) from (
        select coalesce(r.engine, '?') engine, r.model, count(*) runs, count(*) filter (where r.status = 'error') errors,
          sum(r.input_tokens::bigint + r.output_tokens) tokens, sum(r.cost_microusd) cost
        from runs r where r.user_id = person and r.created_at > now() - interval '30 days' group by 1, 2) x),
    -- Their last errors: when, which engine, and the error text the agent wrote (not the conversation).
    'errors', (select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
        select r.created_at at, r.engine, r.model, left(r.error, 300) error
        from runs r where r.user_id = person and r.status = 'error' order by r.created_at desc limit 8) x),
    'crashes', (select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
        select c.occurred_at at, c.kind, c.reason, c.device, c.app_version
        from crash_reports c where c.user_id = person order by c.occurred_at desc limit 8) x)
  );
end $$;

revoke all on function public.admin_people(), public.admin_person(uuid) from public, anon;
grant execute on function public.admin_people(), public.admin_person(uuid) to authenticated;
