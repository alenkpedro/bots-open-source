-- Testes do papel de moderador (migração 54), num Postgres descartável, nunca em produção.
-- Depois do Supabase de teste do painel (migrações 26, 33 a 38 com os esqueletos) e da migração 54.
-- Conta c (outro@exemplo.com) vira moderadora; b é testador aprovado; d espera acesso. Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
alter table auth.users add column if not exists email_confirmed_at timestamptz default now();
update auth.users set email_confirmed_at = now();
insert into access (user_id, email, status) values ('00000000-0000-0000-0000-00000000000c', 'outro@exemplo.com', 'approved') on conflict (user_id) do update set status = 'approved';
insert into access (user_id, email, status) values ('00000000-0000-0000-0000-00000000000d', 'pendente@exemplo.com', 'pending') on conflict (user_id) do update set status = 'pending';
insert into roadmap_items (title, stage, published, position) values ('Cartão escondido', 'next', false, 999);
-- visitante: o roadmap público continua lendo sem login
set role anon; select set_config('request.jwt.claim.sub', '', false) is not null;
do $$ begin perform count(*) from roadmap_items where published; raise notice '0 ok: visitante lê o roadmap público'; exception when others then raise notice '0 FALHOU: visitante não lê o roadmap (%)', sqlerrm; end $$;
select '0b visitante vê cartão escondido: ' || count(*) || ' (esperado 0)' from roadmap_items where not published;
reset role;
-- testador
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null;
select case when panel_role() is null then '1 ok: testador não tem papel no painel' else '1 FALHOU' end;
do $$ begin perform admin_set_moderator('00000000-0000-0000-0000-00000000000b', true); raise notice '2 FALHOU: testador se fez moderador'; exception when others then raise notice '2 ok: testador não cria moderador'; end $$;
do $$ begin perform moderator_decide('00000000-0000-0000-0000-00000000000d', true); raise notice '3 FALHOU: testador aprovou alguém'; exception when others then raise notice '3 ok: testador não aprova ninguém'; end $$;
reset role;
-- admin cria a moderadora
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
do $$ begin perform admin_set_moderator('00000000-0000-0000-0000-00000000000d', true); raise notice '4 FALHOU: virou moderador sem estar aprovado'; exception when others then raise notice '4 ok: conta esperando não vira moderadora (%)', sqlerrm; end $$;
do $$ begin perform admin_set_moderator('00000000-0000-0000-0000-00000000000c', true); raise notice '5 ok: admin torna c moderadora'; exception when others then raise notice '5 FALHOU: %', sqlerrm; end $$;
select case when (select count(*) from admin_moderators()) = 1 then '6 ok: admin vê quem é moderador' else '6 FALHOU' end;
select case when panel_role() = 'admin' then '7 ok: o admin continua admin' else '7 FALHOU' end;
reset role;
-- moderadora
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) is not null;
select case when panel_role() = 'moderator' then '8 ok: c é moderadora' else '8 FALHOU' end;
do $$ begin perform admin_overview(); perform * from admin_people(); perform * from admin_versions(); perform * from admin_crashes(30); perform admin_crash_count(); raise notice '9 ok: moderadora vê os números, as pessoas e a lista de travamentos'; exception when others then raise notice '9 FALHOU: %', sqlerrm; end $$;
do $$ begin perform admin_person('00000000-0000-0000-0000-00000000000b'); raise notice '10 FALHOU: moderadora abriu a página de uma pessoa'; exception when others then raise notice '10 ok: página da pessoa é só do admin'; end $$;
do $$ begin perform admin_pin_status(); raise notice '11 FALHOU: moderadora viu o PIN'; exception when others then raise notice '11 ok: PIN é só do admin'; end $$;
do $$ begin perform * from admin_moderators(); raise notice '12 FALHOU: moderadora listou moderadores'; exception when others then raise notice '12 ok: lista de moderadores é só do admin'; end $$;
do $$ begin perform admin_set_moderator('00000000-0000-0000-0000-00000000000b', true); raise notice '13 FALHOU: moderadora criou moderador'; exception when others then raise notice '13 ok: moderadora não cria moderador'; end $$;
do $$ begin perform moderator_decide('00000000-0000-0000-0000-00000000000d', true); raise notice '14 ok: moderadora aprova quem esperava'; exception when others then raise notice '14 FALHOU: %', sqlerrm; end $$;
do $$ begin perform moderator_decide('00000000-0000-0000-0000-00000000000d', false); raise notice '15 FALHOU: moderadora mudou um pedido já decidido'; exception when others then raise notice '15 ok: pedido decidido não muda mais pela moderadora'; end $$;
do $$ begin perform moderator_decide('00000000-0000-0000-0000-00000000000b', false); raise notice '16 FALHOU: moderadora tirou o acesso de quem usa'; exception when others then raise notice '16 ok: moderadora não tira acesso de quem usa'; end $$;
update access set status = 'denied' where user_id = '00000000-0000-0000-0000-00000000000b';
reset role;   -- conferido pela conta do banco: a moderadora nem enxerga a linha de b
select case when count(*) = 1 then '17 ok: a tabela access não aceita escrita direta da moderadora' else '17 FALHOU' end from access where user_id = '00000000-0000-0000-0000-00000000000b' and status = 'approved';
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) is not null;
select case when count(*) = 1 then '18 ok: moderadora vê cartão escondido do roadmap' else '18 FALHOU' end from roadmap_items where title = 'Cartão escondido';
do $$ begin insert into roadmap_items (title, stage, position) values ('Da moderadora', 'next', 1000); update roadmap_items set stage = 'dev' where title = 'Da moderadora'; raise notice '19 ok: moderadora cria e move cartão'; exception when others then raise notice '19 FALHOU: %', sqlerrm; end $$;
select '20 moderadora vê feedback de outros: ' || count(*) || ' (esperado 0)' from feedback where user_id is distinct from '00000000-0000-0000-0000-00000000000c';
select '21 moderadora vê relatórios de travamento de outros: ' || count(*) || ' (esperado 0)' from crash_reports where user_id is distinct from '00000000-0000-0000-0000-00000000000c';
select '22 moderadora vê notas do admin: ' || count(*) || ' (esperado 0)' from admin_notes;
do $$ begin insert into announcements (title) values ('aviso da moderadora'); raise notice '23 FALHOU: moderadora publicou aviso'; exception when others then raise notice '23 ok: moderadora não publica aviso'; end $$;
reset role;
-- admin tira a moderadora
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null;
select admin_set_moderator('00000000-0000-0000-0000-00000000000c', false) is null;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) is not null;
select case when panel_role() is null then '24 ok: depois de tirada, c não tem mais papel' else '24 FALHOU' end;
do $$ begin insert into roadmap_items (title, stage, position) values ('Depois de tirada', 'next', 1001); raise notice '25 FALHOU: ex-moderadora escreveu no roadmap'; exception when others then raise notice '25 ok: ex-moderadora não escreve no roadmap'; end $$;
reset role;
