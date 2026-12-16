-- Testes da página de uma pessoa no painel (migração 36), num Postgres descartável, nunca em produção.
-- Depois de roadmap_auth_stub.sql, da migração 26, de admin_panel_stub.sql, admin_person_stub.sql e das
-- migrações 33 a 36. Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
insert into user_settings (user_id, display_name, avatar_seed) values ('00000000-0000-0000-0000-00000000000b', 'Testador', 'abc') on conflict do nothing;
insert into computers (user_id, status, daemon_version, last_seen_at, engines) values ('00000000-0000-0000-0000-00000000000b', 'awake', '0.9.9', now(), '[{"id":"cli:claude","label":"Claude Code","ready":true,"models":[{"id":"opus"}]}]');
insert into devices (user_id, platform, apns_token, last_seen_at) values ('00000000-0000-0000-0000-00000000000b', 'ios', 'tok', now());
insert into bots (id, user_id, name) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000b', 'Bot secreto');
insert into runs (user_id, bot_id, engine, model, status, error, input_tokens, output_tokens, cost_microusd) values
 ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000f1', 'cli:claude', 'cli:claude#opus', 'done', null, 1000, 200, 50000),
 ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000f1', 'cli:claude', 'cli:claude#opus', 'error', 'Limite de uso atingido', 10, 0, 0);
-- testador
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
do $$ begin perform admin_person('00000000-0000-0000-0000-00000000000b'); raise notice '1 FALHOU: testador leu a própria página de admin'; exception when others then raise notice '1 ok: testador não lê admin_person'; end $$;
do $$ begin perform * from admin_people(); raise notice '2 FALHOU: testador leu a lista'; exception when others then raise notice '2 ok: testador não lê admin_people'; end $$;
reset role;
-- visitante
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
do $$ begin perform admin_person('00000000-0000-0000-0000-00000000000b'); raise notice '3 FALHOU: visitante leu'; exception when others then raise notice '3 ok: visitante não lê admin_person'; end $$;
reset role;
-- admin
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select case when (select display_name = 'Testador' and agent_version = '0.9.9' and has_ios from admin_people() where user_id = '00000000-0000-0000-0000-00000000000b') then '4 ok: a lista traz nome, agente e iPhone' else '4 FALHOU: lista sem os campos novos' end;
select case when (d->'usage'->>'runs')::int = 2 and (d->'usage'->>'errors_30d')::int = 1 and (d->'usage'->>'cost_30d')::int = 50000 then '5 ok: uso em 30 dias' else '5 FALHOU: uso ' || (d->'usage')::text end from (select admin_person('00000000-0000-0000-0000-00000000000b') d) x;
select case when d->'computer'->>'agent_version' = '0.9.9' and d->'computer'->'engines'->0->>'label' = 'Claude Code' and d->'computer'->'engines'->0->'models' is null then '6 ok: computador e motores, só id e nome' else '6 FALHOU: ' || (d->'computer')::text end from (select admin_person('00000000-0000-0000-0000-00000000000b') d) x;
select case when json_array_length(d->'errors') = 1 and d->'errors'->0->>'error' = 'Limite de uso atingido' then '7 ok: últimos erros' else '7 FALHOU' end from (select admin_person('00000000-0000-0000-0000-00000000000b') d) x;
select case when position('Bot secreto' in d::text) = 0 then '8 ok: o nome do Bot não aparece' else '8 FALHOU: o nome do Bot vazou' end from (select admin_person('00000000-0000-0000-0000-00000000000b') d) x;
select case when json_array_length(d->'runs_by_day') = 30 and (d->'devices'->0->>'push')::boolean then '9 ok: 30 dias no gráfico e aparelhos' else '9 FALHOU' end from (select admin_person('00000000-0000-0000-0000-00000000000b') d) x;
select case when json_typeof(d->'account') = 'null' then '10 ok: pessoa que não existe volta vazia' else '10 FALHOU' end from (select admin_person('00000000-0000-0000-0000-0000000000ff') d) x;
reset role;
