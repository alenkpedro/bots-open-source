-- Testes das notas do admin (migração 38), num Postgres descartável, nunca em produção.
-- Depois de roadmap_auth_stub.sql, da migração 26 e da migração 38. Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
grant select, insert, update, delete on all tables in schema auth to authenticated;
-- admin
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
do $$ begin insert into admin_notes (title, tag, items) values ('Widget não atualiza', 'bug', '[{"id":"1","text":"reproduzir","done":false}]'); raise notice '1 ok: admin cria nota com checklist'; exception when others then raise notice '1 FALHOU: %', sqlerrm; end $$;
select case when count(*) = 1 then '2 ok: admin lê a própria nota' else '2 FALHOU' end from admin_notes;
do $$ begin insert into admin_notes (title, tag) values ('x', 'outra'); raise notice '3 FALHOU: aceitou tipo inválido'; exception when others then raise notice '3 ok: recusa tipo inválido'; end $$;
do $$ begin insert into admin_notes (items) values ('{"a":1}'); raise notice '4 FALHOU: aceitou checklist que não é lista'; exception when others then raise notice '4 ok: checklist tem que ser lista'; end $$;
do $$ declare t timestamptz; begin select updated_at into t from admin_notes limit 1; perform pg_sleep(0.01); update admin_notes set done = true; if (select updated_at > t from admin_notes limit 1) then raise notice '5 ok: updated_at anda sozinho'; else raise notice '5 FALHOU'; end if; end $$;
reset role;
-- testador aprovado não vê nem cria
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
select '6 testador vê notas do admin: ' || count(*) || ' (esperado 0)' from admin_notes;
do $$ begin insert into admin_notes (title) values ('invasor'); raise notice '7 FALHOU: testador criou nota'; exception when others then raise notice '7 ok: testador não cria nota'; end $$;
do $$ begin update admin_notes set title = 'mexi'; if (select count(*) from admin_notes where title = 'mexi') = 0 then raise notice '8 ok: testador não mexe na nota do admin'; end if; end $$;
reset role;
-- visitante
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
do $$ begin perform count(*) from admin_notes; raise notice '9 FALHOU: visitante leu notas'; exception when others then raise notice '9 ok: visitante não lê notas'; end $$;
reset role;
select case when (select title from admin_notes limit 1) = 'Widget não atualiza' then '10 ok: a nota do admin ficou intacta' else '10 FALHOU' end;
