-- Esqueleto mínimo do auth do Supabase para testar as políticas localmente (ver roadmap_rls_test.sql).
create role anon nologin; create role authenticated nologin;
grant usage on schema public to anon, authenticated;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a', 'admin@example.invalid'),
 ('00000000-0000-0000-0000-00000000000b', 'testador@exemplo.com'),
 ('00000000-0000-0000-0000-00000000000c', 'outro@exemplo.com');
