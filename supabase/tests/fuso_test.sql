-- Testes do fuso do Ao vivo (migração 62), num Postgres descartável, nunca em produção.
-- Depois do Supabase de teste do painel (subir.sh, com a 60) e da migração 62. Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
alter table routines add column if not exists timezone text, add column if not exists created_at timestamptz default now();
-- b: conta no padrão, mas criou rotina em Lisboa pelo app → Lisboa
update user_settings set timezone = 'America/Sao_Paulo' where user_id = '00000000-0000-0000-0000-00000000000b';
insert into routines (user_id, timezone, created_at) values ('00000000-0000-0000-0000-00000000000b', 'America/Sao_Paulo', now()), ('00000000-0000-0000-0000-00000000000b', 'Europe/Lisbon', now() - interval '1 day');
-- c: o agente novo já gravou Tóquio na conta → Tóquio (mesmo com rotina em Lisboa)
insert into user_settings (user_id, timezone) values ('00000000-0000-0000-0000-00000000000c', 'Asia/Tokyo') on conflict (user_id) do update set timezone = 'Asia/Tokyo';
insert into routines (user_id, timezone) values ('00000000-0000-0000-0000-00000000000c', 'Europe/Lisbon');
insert into access (user_id, email, status) values ('00000000-0000-0000-0000-00000000000c', 'outro@exemplo.com', 'approved') on conflict (user_id) do update set status = 'approved';
-- d: só São Paulo → São Paulo
insert into access (user_id, email, status) values ('00000000-0000-0000-0000-00000000000d', 'pendente@exemplo.com', 'approved') on conflict (user_id) do update set status = 'approved';
insert into user_settings (user_id, timezone) values ('00000000-0000-0000-0000-00000000000d', 'America/Sao_Paulo') on conflict (user_id) do update set timezone = 'America/Sao_Paulo';
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select case when (select p->>'tz' from json_array_elements(d->'people') p where p->>'user_id' = '00000000-0000-0000-0000-00000000000b') = 'Europe/Lisbon' then '1 ok: conta no padrão usa a rotina de fora do Brasil' else '1 FALHOU: ' || (d->'people')::text end from (select admin_live() d) x;
select case when (select p->>'tz' from json_array_elements(d->'people') p where p->>'user_id' = '00000000-0000-0000-0000-00000000000c') = 'Asia/Tokyo' then '2 ok: o fuso que o agente gravou vale primeiro' else '2 FALHOU' end from (select admin_live() d) x;
select case when (select p->>'tz' from json_array_elements(d->'people') p where p->>'user_id' = '00000000-0000-0000-0000-00000000000d') = 'America/Sao_Paulo' then '3 ok: sem outro sinal, fica São Paulo' else '3 FALHOU' end from (select admin_live() d) x;
do $$ begin perform live_tz('00000000-0000-0000-0000-00000000000b', null); raise notice '4 FALHOU: live_tz chamada direto'; exception when others then raise notice '4 ok: live_tz só por dentro do Ao vivo'; end $$;
reset role;
