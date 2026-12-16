-- Testes das permissões do painel de admin (migração 34), num Postgres descartável, nunca em produção.
-- Depois dos passos de roadmap_rls_test.sql, rode admin_panel_stub.sql, a migração 34 e este arquivo.
-- Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
-- testador aprovado
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
do $$ begin insert into feedback (body, logs, device, app_version) values ('O widget não atualiza', 'linha 1\nlinha 2', 'ios', '0.9.8'); raise notice '1 ok: testador manda feedback com registros'; exception when others then raise notice '1 FALHOU: %', sqlerrm; end $$;
do $$ begin insert into feedback (body, status) values ('marcando como resolvido', 'done'); raise notice '2 FALHOU: testador marcou o próprio feedback'; exception when others then raise notice '2 ok: testador não decide o próprio feedback'; end $$;
do $$ begin insert into app_installs (device, app_version) values ('ios', '0.9.9') on conflict (user_id, device) do update set app_version = excluded.app_version, last_seen_at = now(); raise notice '3 ok: testador atualiza a própria versão'; exception when others then raise notice '3 FALHOU: %', sqlerrm; end $$;
do $$ begin insert into app_installs (user_id, device, app_version) values ('00000000-0000-0000-0000-00000000000c', 'ios', '6.6.6'); raise notice '4 FALHOU: testador escreveu a versão de outro'; exception when others then raise notice '4 ok: testador não escreve a versão de outro'; end $$;
select '5 testador vê aparelhos de outros: ' || count(*) || ' (esperado 0)' from app_installs where user_id <> '00000000-0000-0000-0000-00000000000b';
do $$ begin perform admin_overview(); raise notice '6 FALHOU: testador leu a visão geral'; exception when others then raise notice '6 ok: testador não lê a visão geral (%)', sqlerrm; end $$;
do $$ begin perform * from admin_people(); raise notice '7 FALHOU: testador leu a lista de pessoas'; exception when others then raise notice '7 ok: testador não lê a lista de pessoas'; end $$;
do $$ begin insert into announcements (title) values ('aviso falso'); raise notice '8 FALHOU: testador criou aviso'; exception when others then raise notice '8 ok: testador não cria aviso'; end $$;
reset role;
-- outro testador
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) is not null;
select '9 outro testador vê feedback alheio: ' || count(*) || ' (esperado 0)' from feedback;
reset role;
-- conta pendente
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) is not null;
do $$ begin insert into feedback (body) values ('pendente mandando feedback'); raise notice '10 FALHOU: pendente mandou feedback'; exception when others then raise notice '10 ok: conta pendente não manda feedback'; end $$;
reset role;
-- visitante
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
do $$ begin perform admin_overview(); raise notice '11 FALHOU: visitante leu a visão geral'; exception when others then raise notice '11 ok: visitante não lê a visão geral'; end $$;
do $$ begin perform count(*) from feedback; raise notice '12 FALHOU: visitante leu feedback'; exception when others then raise notice '12 ok: visitante não lê feedback'; end $$;
reset role;
-- admin
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select '13 admin, visão geral: ' || (admin_overview()->>'approved') || ' aprovados, ' || (admin_overview()->>'runs_7d') || ' tarefas em 7 dias, ' || json_array_length(admin_overview()->'runs_by_day') || ' dias no gráfico';
select '14 admin, pessoas: ' || count(*) || ' (com versões: ' || count(mac_version) || ')' from admin_people();
select '15 admin, versões: ' || string_agg(device || ' ' || app_version || '=' || installs, ', ') from admin_versions();
insert into announcements (title, body) values ('Versão 0.9.9 saiu', 'Ligações mais rápidas e uma voz mais natural.');
update feedback set status = 'read';
select '16 admin cria aviso e lê feedback: ' || (select count(*) from announcements) || ' aviso, feedback ' || (select status from feedback limit 1);
reset role;
-- o aviso aparece para quem testa
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
select '17 testador vê o aviso: ' || count(*) from announcements;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) is not null;
select '18 conta pendente vê o aviso: ' || count(*) || ' (esperado 0)' from announcements;
reset role;
