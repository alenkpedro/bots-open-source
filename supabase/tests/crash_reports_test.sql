-- Testes das permissões dos travamentos (migração 35), num Postgres descartável, nunca em produção.
-- Depois de roadmap_auth_stub.sql, da migração 26, de admin_panel_stub.sql e das migrações 33, 34 e 35.
-- Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
do $$ begin insert into crash_reports (kind, signature, reason, device, app_version) values ('crash', 'crash · EXC_BAD_ACCESS · Bots+0x12345', 'exceção EXC_BAD_ACCESS', 'ios', '0.9.9'); raise notice '1 ok: testador manda relatório de travamento'; exception when others then raise notice '1 FALHOU: %', sqlerrm; end $$;
do $$ begin insert into crash_reports (user_id, kind, signature, device) values ('00000000-0000-0000-0000-00000000000c', 'crash', 'x', 'ios'); raise notice '2 FALHOU: testador mandou em nome de outro'; exception when others then raise notice '2 ok: testador não manda em nome de outro'; end $$;
do $$ begin perform * from admin_crashes(); raise notice '3 FALHOU: testador leu os travamentos de todos'; exception when others then raise notice '3 ok: testador não lê os travamentos de todos'; end $$;
do $$ declare n int; begin delete from crash_reports; get diagnostics n = row_count; if n > 0 then raise notice '4 FALHOU: testador apagou'; else raise notice '4 ok: testador não apaga relatórios'; end if; exception when others then raise notice '4 ok: testador não apaga relatórios'; end $$;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) is not null;
insert into crash_reports (kind, signature, reason, device, app_version) values ('crash', 'crash · EXC_BAD_ACCESS · Bots+0x12345', 'exceção EXC_BAD_ACCESS', 'macos', '0.9.8');
select '5 outro testador vê relatórios alheios: ' || count(*) || ' (esperado 1, só o dele)' from crash_reports;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) is not null;
do $$ begin insert into crash_reports (kind, signature, device) values ('hang', 'x', 'ios'); raise notice '6 FALHOU: conta pendente mandou'; exception when others then raise notice '6 ok: conta pendente não manda'; end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
do $$ begin perform count(*) from crash_reports; raise notice '7 FALHOU: visitante leu'; exception when others then raise notice '7 ok: visitante não lê relatórios'; end $$;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select '8 admin agrupa: ' || signature || ' = ' || reports || ' relatórios, ' || people || ' pessoas, versões ' || array_to_string(versions, ',') || ', aparelhos ' || array_to_string(devices, ',') from admin_crashes();
select '9 admin, contagem de 7 dias: ' || admin_crash_count()::text;
reset role;
