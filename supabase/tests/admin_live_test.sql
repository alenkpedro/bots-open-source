-- Testes do Ao vivo (migração 59), num Postgres descartável, nunca em produção.
-- Depois do Supabase de teste do painel (subir.sh), de admin_live_stub.sql e da migração 59. Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
update user_settings set timezone = 'America/Sao_Paulo' where user_id = '00000000-0000-0000-0000-00000000000b';
insert into bots (id, user_id, name) values ('00000000-0000-0000-0000-0000000000f9', '00000000-0000-0000-0000-00000000000b', 'Bot com nome secreto') on conflict do nothing;
insert into runs (user_id, bot_id, engine, model, status, created_at, finished_at) values
 ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000f9', 'cli:claude', 'cli:claude#opus', 'done', now() - interval '3 minutes', now() - interval '2 minutes'),
 ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000f9', 'cli:codex', 'cli:codex', 'error', now() - interval '1 minute', now());
update computers set last_seen_at = now() where user_id = '00000000-0000-0000-0000-00000000000b';
-- testador e visitante
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
do $$ begin perform admin_live(); raise notice '1 FALHOU: testador leu o Ao vivo'; exception when others then raise notice '1 ok: testador não lê o Ao vivo'; end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
do $$ begin perform admin_live(); raise notice '2 FALHOU: visitante leu o Ao vivo'; exception when others then raise notice '2 ok: visitante não lê o Ao vivo'; end $$;
reset role;
-- admin
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select case when json_array_length(d->'per_minute') = 30 then '3 ok: 30 minutos nas barras' else '3 FALHOU: ' || json_array_length(d->'per_minute') end from (select admin_live() d) x;
select case when (select sum((m->>'runs')::int) from json_array_elements(d->'per_minute') m) >= 2 then '4 ok: as tarefas dos últimos minutos contam' else '4 FALHOU' end from (select admin_live() d) x;
select case when exists (select 1 from json_array_elements(d->'people') p where p->>'tz' = 'America/Sao_Paulo' and p->>'agent_seen' is not null) then '5 ok: pessoa com fuso e agente ligado' else '5 FALHOU' end from (select admin_live() d) x;
select case when (select count(*) from json_array_elements(d->'events') e where e->>'kind' in ('run_started', 'run_done', 'run_failed', 'bot_created')) >= 4 then '6 ok: eventos de tarefa e de Bot criado' else '6 FALHOU: ' || (d->'events')::text end from (select admin_live() d) x;
select case when exists (select 1 from json_array_elements(d->'events') e where e->>'kind' = 'run_failed' and e->>'detail' = 'cli:codex' and e->>'tz' = 'America/Sao_Paulo') then '7 ok: o evento traz o motor e o fuso' else '7 FALHOU' end from (select admin_live() d) x;
select case when position('nome secreto' in d::text) = 0 then '8 ok: o nome do Bot não aparece' else '8 FALHOU: vazou o nome do Bot' end from (select admin_live() d) x;
select case when (select bool_and((a->>'at') >= (b->>'at')) from (select e a, lead(e) over () b from json_array_elements(d->'events') e) z where b is not null) then '9 ok: eventos do mais novo para o mais antigo' else '9 FALHOU' end from (select admin_live() d) x;
reset role;
