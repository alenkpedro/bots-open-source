-- Testes da fase 2 do Ao vivo (migração 60), num Postgres descartável, nunca em produção.
-- Depois do Supabase de teste do painel (subir.sh, com a 59) e da migração 60. Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
grant execute on function public.site_hit(text, text, text) to anon;
grant select, update on public.computers to authenticated;   -- no Supabase de verdade isso já vem (e a política de dono vale)
-- visitante: soma visita, mas não lê nada
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
select site_hit('/roadmap?utm=x#a', 'https://www.Google.com/search?q=bots', 'br') is null;
select site_hit('/roadmap', 'https://google.com/', 'BR') is null;
select site_hit('/', '', 'Brasil') is null;
select site_hit('javascript:alert(1)', 'x', 'US') is null;
do $$ begin perform count(*) from site_visits; raise notice '1 FALHOU: visitante leu as visitas'; exception when others then raise notice '1 ok: visitante não lê as visitas'; end $$;
do $$ begin perform admin_site_stats(); raise notice '2 FALHOU: visitante leu o resumo'; exception when others then raise notice '2 ok: visitante não lê o resumo'; end $$;
do $$ begin insert into site_visits (minute, path) values (now(), '/x'); raise notice '3 FALHOU: visitante escreveu direto'; exception when others then raise notice '3 ok: visitante só soma pela função'; end $$;
reset role;
select case when (select visits from site_visits where path = '/roadmap' and referrer = 'google.com' and country = 'BR') = 2 then '4 ok: a mesma página, origem e país somam (domínio e país normalizados)' else '4 FALHOU: ' || (select json_agg(v)::text from site_visits v) end;
select case when exists (select 1 from site_visits where path = '/' and country = '') then '5 ok: país estranho fica vazio' else '5 FALHOU' end;
select case when not exists (select 1 from site_visits where path like 'javascript%') then '6 ok: caminho que não começa com / não entra' else '6 FALHOU' end;
-- testador não lê o resumo
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
do $$ begin perform admin_site_stats(); raise notice '7 FALHOU: testador leu o resumo'; exception when others then raise notice '7 ok: testador não lê o resumo'; end $$;
-- o agente do testador grava a cidade no próprio computador; a nuvem e o antigo não contam
update computers set city = 'Curitiba', region = 'Paraná', country = 'BR', lat = -25.4, lng = -49.3, located_at = now() where user_id = '00000000-0000-0000-0000-00000000000b';
select case when (select count(*) from computers where city = 'Curitiba') = 1 then '8 ok: o agente grava a cidade no próprio computador' else '8 FALHOU' end;
reset role;
insert into computers (user_id, kind, status, last_seen_at, city, country, lat, lng, located_at) values ('00000000-0000-0000-0000-00000000000c', 'cloud', 'awake', now(), 'Ashburn', 'US', 39.0, -77.5, now());
insert into computers (user_id, kind, status, last_seen_at, city, country, lat, lng, located_at) values ('00000000-0000-0000-0000-00000000000a', 'host', 'awake', now(), 'Antiga', 'PT', 38.7, -9.1, now() - interval '9 days');
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select case when (d->>'now')::int = 3 and json_array_length(d->'per_minute') = 30 and (d->'referrers'->0->>'referrer') = 'google.com' then '9 ok: o admin lê o resumo das visitas' else '9 FALHOU: ' || d::text end from (select admin_site_stats() d) x;
select case when exists (select 1 from json_array_elements(d->'people') p where p->>'city' = 'Curitiba' and (p->>'lat')::float = -25.4) then '10 ok: o Ao vivo traz a cidade do agente' else '10 FALHOU' end from (select admin_live() d) x;
select case when not exists (select 1 from json_array_elements(d->'people') p where p->>'city' in ('Ashburn', 'Antiga')) then '11 ok: a nuvem e a cidade de mais de 7 dias ficam de fora' else '11 FALHOU' end from (select admin_live() d) x;
reset role;
select case when (select share_city from user_settings limit 1) then '12 ok: informar a cidade vem ligado' else '12 FALHOU' end;
