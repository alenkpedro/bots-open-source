-- O painel "Ao vivo" (Alex, 27/10, fase 1): quem está com os Bots abertos agora, um mapa, os eventos dos
-- últimos minutos e as tarefas por minuto. Sem conteúdo nenhum (nem texto de conversa, nem nome de Bot) e sem IP:
-- o lugar de cada pessoa é o fuso horário que ela já tem nos Ajustes (user_settings.timezone), que o painel
-- converte na cidade daquele fuso. Só o admin lê.

-- As janelas de tempo abaixo (últimas 24 horas) leem por data; sem estes índices, varreriam runs inteira.
create index if not exists runs_created_recent on public.runs (created_at desc);
create index if not exists runs_finished_recent on public.runs (finished_at desc) where finished_at is not null;

create or replace function public.admin_live() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return json_build_object(
    'now', now(),
    -- Cada pessoa aprovada, com o fuso e quando o agente (botd, a cada minuto), o app do Mac e o iPhone deram sinal.
    'people', (select coalesce(json_agg(p), '[]'::json) from (
      select a.user_id, coalesce(nullif(s.display_name, ''), a.name, a.email, u.email::text) as name, s.timezone as tz,
        (select max(c.last_seen_at) from computers c where c.user_id = a.user_id) as agent_seen,
        (select max(i.last_seen_at) from app_installs i where i.user_id = a.user_id and i.device = 'macos') as mac_seen,
        greatest((select max(i.last_seen_at) from app_installs i where i.user_id = a.user_id and i.device = 'ios'),
                 (select max(d.last_seen_at) from devices d where d.user_id = a.user_id and d.platform = 'ios')) as phone_seen,
        (select max(r.created_at) from runs r where r.user_id = a.user_id and r.created_at > now() - interval '1 day') as run_at
      from access a left join auth.users u on u.id = a.user_id left join user_settings s on s.user_id = a.user_id
      where a.status = 'approved') p),
    -- Tarefas que começaram em cada um dos últimos 30 minutos.
    'per_minute', (select coalesce(json_agg(json_build_object('t', m, 'runs', coalesce(n, 0)) order by m), '[]'::json)
      from generate_series(date_trunc('minute', now()) - interval '29 minutes', date_trunc('minute', now()), interval '1 minute') m
      left join (select date_trunc('minute', created_at) mm, count(*) n from runs where created_at > now() - interval '31 minutes' group by 1) r on r.mm = m),
    -- Os últimos 60 acontecimentos das últimas 24 horas: o tipo, quem, o fuso e um detalhe técnico (motor, aparelho).
    'events', (select coalesce(json_agg(e order by e.at desc), '[]'::json) from (
      select x.at, x.kind, x.detail, x.user_id, coalesce(nullif(s.display_name, ''), a.name, a.email) as name, s.timezone as tz
      from (
        select r.created_at as at, 'run_started' as kind, coalesce(r.engine, r.model) as detail, r.user_id from runs r where r.created_at > now() - interval '1 day'
        union all select r.finished_at, case when r.status = 'error' then 'run_failed' else 'run_done' end, coalesce(r.engine, r.model), r.user_id
          from runs r where r.finished_at > now() - interval '1 day' and r.status in ('done', 'error')
        union all select b.created_at, 'bot_created', null, b.user_id from bots b where b.created_at > now() - interval '1 day'
        union all select rr.created_at, 'routine_ran', rr.status, rr.user_id from routine_runs rr where rr.created_at > now() - interval '1 day' and not rr.is_test
        union all select ac.requested_at, 'access_requested', null, ac.user_id from access ac where ac.requested_at > now() - interval '1 day'
        union all select f.created_at, 'feedback_sent', f.device, f.user_id from feedback f where f.created_at > now() - interval '1 day'
        union all select c.occurred_at, 'app_crashed', c.kind || ' · ' || c.device, c.user_id from crash_reports c where c.occurred_at > now() - interval '1 day'
        union all select i.last_seen_at, 'app_opened', i.device || coalesce(' ' || i.app_version, ''), i.user_id from app_installs i where i.last_seen_at > now() - interval '1 day'
      ) x
      left join access a on a.user_id = x.user_id left join user_settings s on s.user_id = x.user_id
      where x.at is not null
      order by x.at desc limit 60) e)
  );
end $$;

revoke all on function public.admin_live() from public, anon;
grant execute on function public.admin_live() to authenticated;
