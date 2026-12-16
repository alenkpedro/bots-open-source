-- Testes da aprovação automática (migração 55), num Postgres descartável, nunca em produção.
-- Depois de um auth.users mínimo, da migração 26 e da 55. Limite baixado para 3 para testar a virada.
-- Cada linha diz "ok" ou "FALHOU".
\set QUIET on
\pset tuples_only on
update access_config set auto_approve_until = 3;
-- 1 conta já aprovada (de antes), 1 recusada e 1 esperando sem e-mail confirmado
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000001', 'antiga@exemplo.com', now());
update access set status = 'approved', decided_at = now() where user_id = '00000000-0000-0000-0000-000000000001';
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000002', 'recusada@exemplo.com', now());
update access set status = 'denied', decided_at = now(), auto_approved = false where user_id = '00000000-0000-0000-0000-000000000002';
select case when (select approved_people()) = 1 then '1 ok: começa com 1 pessoa aprovada' else '1 FALHOU: ' || approved_people() end;
-- Google: chega confirmada e entra sozinha
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000003', 'google@exemplo.com', now());
select case when status = 'approved' and auto_approved then '2 ok: conta confirmada entra sozinha' else '2 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000003';
-- e-mail e senha: espera até confirmar
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000004', 'senha@exemplo.com');
select case when status = 'pending' then '3 ok: sem e-mail confirmado espera' else '3 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000004';
select case when (select approved_people()) = 2 then '4 ok: conta sem confirmar não ocupa vaga' else '4 FALHOU: ' || approved_people() end;
-- segunda conta com o mesmo e-mail de alguém aprovado não conta de novo
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000005', 'GOOGLE@exemplo.com', now());
select case when (select approved_people()) = 2 then '5 ok: mesmo e-mail conta uma vez' else '5 FALHOU: ' || approved_people() end;
-- confirma o e-mail: entra (3ª pessoa, chega ao limite)
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000004';
select case when status = 'approved' and auto_approved then '6 ok: entra sozinha ao confirmar' else '6 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000004';
select case when (select approved_people()) = 3 then '7 ok: 3 pessoas aprovadas' else '7 FALHOU: ' || approved_people() end;
-- limite atingido: a próxima espera o admin
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000006', 'quarta@exemplo.com', now());
select case when status = 'pending' and not auto_approved then '8 ok: depois do limite volta a esperar' else '8 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000006';
-- recusada não volta sozinha, nem mudando o e-mail confirmado
update auth.users set email_confirmed_at = null where id = '00000000-0000-0000-0000-000000000002';
update access_config set auto_approve_until = 100;
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000002';
select case when status = 'denied' then '9 ok: recusada continua recusada' else '9 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000002';
-- limite aumentado: a próxima nova entra; 0 desliga
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000007', 'quinta@exemplo.com', now());
select case when status = 'approved' then '10 ok: limite maior libera de novo' else '10 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000007';
update access_config set auto_approve_until = 0;
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-000000000008', 'sexta@exemplo.com', now());
select case when status = 'pending' then '11 ok: 0 desliga' else '11 FALHOU: ' || status end from access where user_id = '00000000-0000-0000-0000-000000000008';
-- quem usa o app não lê nem muda o limite
set role authenticated;
do $$ begin perform * from access_config; raise notice '12 FALHOU: usuário leu o limite'; exception when others then raise notice '12 ok: usuário não lê o limite'; end $$;
do $$ begin perform auto_approve_access('00000000-0000-0000-0000-000000000006'); raise notice '13 FALHOU: usuário chamou a aprovação'; exception when others then raise notice '13 ok: usuário não chama a aprovação'; end $$;
reset role;
