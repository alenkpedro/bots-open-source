-- Ao vivo, fase 2 (Alex, 26/10): a cidade de verdade e as visitas do site.
--
-- 1. A cidade do computador: o agente (botd) pergunta uma vez por dia a updates.example.invalid/onde, que responde com
--    a cidade aproximada que o Cloudflare já sabe pelo endereço de quem chama, sem guardar nada. O agente grava
--    aqui só a cidade, o estado, o país e as coordenadas arredondadas (uns 10 km). Quem desliga "Informar minha
--    cidade" nos Ajustes não manda, e o que havia é apagado. O IP nunca chega ao banco.
-- 2. As visitas do site: updates.example.invalid/conta soma uma visita por minuto, página, site de origem e país. Sem IP,
--    sem cookie, sem nada que diga quem visitou. Só o admin lê; tudo some depois de 90 dias.

alter table public.computers
  add column if not exists city text check (char_length(city) <= 80),
  add column if not exists region text check (char_length(region) <= 80),
  add column if not exists country text check (country ~ '^[A-Z]{2}$'),
  add column if not exists lat numeric(4, 1) check (lat between -90 and 90),
  add column if not exists lng numeric(4, 1) check (lng between -180 and 180),
  add column if not exists located_at timestamptz;

-- "Informar minha cidade" (Ajustes › Privacidade no app; vale também para quem ainda não atualizou: ligado).
alter table public.user_settings add column if not exists share_city boolean not null default true;

create table if not exists public.site_visits (
  minute timestamptz not null,
  path text not null check (char_length(path) <= 120),
  referrer text not null default '' check (char_length(referrer) <= 80),   -- só o domínio de origem ('' = direto)
  country text not null default '' check (country = '' or country ~ '^[A-Z]{2}$'),
  visits int not null default 1,
  primary key (minute, path, referrer, country)
);
alter table public.site_visits enable row level security;
revoke all on public.site_visits from public, anon, authenticated;

-- Soma uma visita. Pública (o site não tem login), mas só soma: não lê nada e não escreve em outro lugar.
create or replace function public.site_hit(path text, referrer text default '', country text default '') returns void
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
declare p text; r text; c text;
begin
  p := left(coalesce(nullif(regexp_replace(site_hit.path, '[?#].*$', ''), ''), '/'), 120);
  if p !~ '^/' then return; end if;
  r := left(lower(regexp_replace(coalesce(site_hit.referrer, ''), '^(https?://)?(www\.)?([^/:?#]+).*$', '\3')), 80);
  c := case when upper(coalesce(site_hit.country, '')) ~ '^[A-Z]{2}$' then upper(site_hit.country) else '' end;
  insert into site_visits (minute, path, referrer, country) values (date_trunc('minute', now()), p, r, c)
  on conflict (minute, path, referrer, country) do update set visits = site_visits.visits + 1;
  -- Faxina de vez em quando: nada com mais de 90 dias.
  if random() < 0.01 then delete from site_visits where minute < now() - interval '90 days'; end if;
end $$;
revoke all on function public.site_hit(text, text, text) from public;
grant execute on function public.site_hit(text, text, text) to anon, authenticated;

-- Só o admin: as visitas para o Ao vivo (agora, por minuto, de onde vieram, de que país, que páginas).
create or replace function public.admin_site_stats() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return json_build_object(
    'now', (select coalesce(sum(visits), 0) from site_visits where minute > now() - interval '5 minutes'),
    'last_30', (select coalesce(sum(visits), 0) from site_visits where minute > now() - interval '30 minutes'),
    'day', (select coalesce(sum(visits), 0) from site_visits where minute > now() - interval '1 day'),
    'per_minute', (select coalesce(json_agg(json_build_object('t', m, 'visits', coalesce(n, 0)) order by m), '[]'::json)
      from generate_series(date_trunc('minute', now()) - interval '29 minutes', date_trunc('minute', now()), interval '1 minute') m
      left join (select minute, sum(visits) n from site_visits where minute > now() - interval '31 minutes' group by 1) v on v.minute = m),
    'referrers', (select coalesce(json_agg(x order by x.visits desc), '[]'::json) from (
      select referrer, sum(visits) visits from site_visits where minute > now() - interval '1 day' group by 1 order by 2 desc limit 8) x),
    'countries', (select coalesce(json_agg(x order by x.visits desc), '[]'::json) from (
      select country, sum(visits) visits from site_visits where minute > now() - interval '1 day' and country <> '' group by 1 order by 2 desc limit 8) x),
    'pages', (select coalesce(json_agg(x order by x.visits desc), '[]'::json) from (
      select path, sum(visits) visits from site_visits where minute > now() - interval '1 day' group by 1 order by 2 desc limit 6) x)
  );
end $$;
revoke all on function public.admin_site_stats() from public, anon;
grant execute on function public.admin_site_stats() to authenticated;

-- O Ao vivo (migração 59) passa a trazer a cidade que o agente informou, quando tem.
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
        (select max(r.created_at) from runs r where r.user_id = a.user_id and r.created_at > now() - interval '1 day') as run_at,
        -- A cidade que o agente informou (fase 2), do Mac da pessoa (não da nuvem) e dos últimos 7 dias.
        loc.city, loc.region, loc.country, loc.lat, loc.lng
      from access a
      left join lateral (select c.city, c.region, c.country, c.lat, c.lng from computers c
        where c.user_id = a.user_id and c.kind <> 'cloud' and c.lat is not null and c.located_at > now() - interval '7 days'
        order by c.located_at desc limit 1) loc on true left join auth.users u on u.id = a.user_id left join user_settings s on s.user_id = a.user_id
      where a.status = 'approved') p),
    -- Tarefas que começaram em cada um dos últimos 30 minutos.
    'per_minute', (select coalesce(json_agg(json_build_object('t', m, 'runs', coalesce(n, 0)) order by m), '[]'::json)
      from generate_series(date_trunc('minute', now()) - interval '29 minutes', date_trunc('minute', now()), interval '1 minute') m
      left join (select date_trunc('minute', created_at) mm, count(*) n from runs where created_at > now() - interval '31 minutes' group by 1) r on r.mm = m),
    -- Os últimos 60 acontecimentos das últimas 24 horas: o tipo, quem, o fuso e um detalhe técnico (motor, aparelho).
    'events', (select coalesce(json_agg(e order by e.at desc), '[]'::json) from (
      select x.at, x.kind, x.detail, x.user_id, coalesce(nullif(s.display_name, ''), a.name, a.email) as name, s.timezone as tz,
        (select c.city from computers c where c.user_id = x.user_id and c.kind <> 'cloud' and c.located_at > now() - interval '7 days' order by c.located_at desc limit 1) as city,
        (select c.country from computers c where c.user_id = x.user_id and c.kind <> 'cloud' and c.located_at > now() - interval '7 days' order by c.located_at desc limit 1) as country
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
