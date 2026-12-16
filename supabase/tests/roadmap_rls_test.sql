-- Testes das permissões do roadmap (migração 33), num Postgres descartável, nunca em produção.
-- Como rodar (Docker):
--   docker run -d --rm --name bots-pg-teste -e POSTGRES_PASSWORD=teste postgres:16-alpine
--   docker exec -i bots-pg-teste psql -U postgres -q < supabase/tests/roadmap_auth_stub.sql
--   docker exec -i bots-pg-teste psql -U postgres -q < supabase/migrations/20261015000026_access_approval.sql
--   docker exec -i bots-pg-teste psql -U postgres -q -c "insert into access_admins (email) values ('admin@example.invalid')"
--   docker exec -i bots-pg-teste psql -U postgres -q -c "insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000d','pendente@exemplo.com')"
--   docker exec -i bots-pg-teste psql -U postgres -q < supabase/migrations/20261019000033_roadmap.sql
--   docker exec -i bots-pg-teste psql -U postgres -q < supabase/tests/roadmap_rls_test.sql
-- Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
create or replace function pg_temp.as_user(r text, uid text) returns void language plpgsql as $$ begin
  perform set_config('role', r, false); perform set_config('request.jwt.claim.sub', coalesce(uid, ''), false); end $$;
-- 1. visitante (anon)
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
select '1 visitante lê itens publicados: ' || count(*) from roadmap_items;
do $$ begin insert into roadmap_items (title) values ('x'); raise notice '2 FALHOU: visitante criou item'; exception when others then raise notice '2 ok: visitante não cria item (%)', sqlerrm; end $$;
do $$ begin insert into roadmap_ideas (body, source) values ('uma ideia qualquer aqui', 'site'); raise notice '3 FALHOU: visitante gravou ideia direto'; exception when others then raise notice '3 ok: visitante não grava ideia direto (%)', sqlerrm; end $$;
reset role;
-- 4. testador aprovado
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
do $$ begin insert into roadmap_ideas (body) values ('Queria um modo escuro no widget'); raise notice '4 ok: testador manda ideia pelo app'; exception when others then raise notice '4 FALHOU: %', sqlerrm; end $$;
do $$ begin insert into roadmap_ideas (body, source) values ('fingindo que veio do site', 'site'); raise notice '5 FALHOU: testador marcou como site'; exception when others then raise notice '5 ok: testador não finge origem site (%)', sqlerrm; end $$;
do $$ begin insert into roadmap_ideas (body, status) values ('ideia já aceita por conta própria', 'accepted'); raise notice '6 FALHOU: testador aceitou a própria ideia'; exception when others then raise notice '6 ok: testador não aceita a própria ideia'; end $$;
select '7 testador vê as próprias ideias: ' || count(*) from roadmap_ideas;
do $$ declare n int; begin update roadmap_items set title = 'hackeado' where true; get diagnostics n = row_count; if n > 0 then raise notice '8 FALHOU: testador editou % itens', n; else raise notice '8 ok: testador não edita itens'; end if; exception when others then raise notice '8 ok: testador não edita itens (%)', sqlerrm; end $$;
do $$ begin insert into roadmap_items (title) values ('x'); raise notice '9 FALHOU: testador criou item'; exception when others then raise notice '9 ok: testador não cria item'; end $$;
reset role;
-- 10. outro testador não vê a ideia do primeiro
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) is not null;
select '10 outro testador vê ideias alheias: ' || count(*) || ' (esperado 0)' from roadmap_ideas;
reset role;
-- 11. conta pendente
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) is not null;
do $$ begin insert into roadmap_ideas (body) values ('conta pendente mandando ideia'); raise notice '11 FALHOU: pendente mandou ideia'; exception when others then raise notice '11 ok: conta pendente não manda ideia'; end $$;
reset role;
-- 12. admin
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select '12 admin vê todas as ideias: ' || count(*) from roadmap_ideas;
insert into roadmap_items (title, stage, published) values ('Cartão escondido de teste', 'next', false);
update roadmap_items set stage = 'dev' where title = 'Cartão escondido de teste';
update roadmap_ideas set status = 'accepted' where body like 'Queria%';
select '13 admin criou, moveu e decidiu: ' || (select stage from roadmap_items where title = 'Cartão escondido de teste') || ', ' || (select status from roadmap_ideas where body like 'Queria%');
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
select '14 visitante não vê o cartão escondido: ' || count(*) || ' (esperado 0)' from roadmap_items where title = 'Cartão escondido de teste';
reset role;
