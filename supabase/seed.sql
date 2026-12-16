-- Local development seed (supabase start / db reset). Fake data, no real people.
-- Creates a demo user (demo@example.test) with two Bots and a short conversation.
insert into auth.users (id, email, aud, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('11111111-1111-4111-8111-111111111111', 'demo@example.test', 'authenticated', 'authenticated', now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now())
on conflict do nothing;

insert into user_settings (user_id) values ('11111111-1111-4111-8111-111111111111') on conflict do nothing;
insert into bots (id, user_id, name, description, avatar_seed) values
  ('22222222-2222-4222-8222-222222222221', '11111111-1111-4111-8111-111111111111', 'Atlas', 'Organiza a pasta de projetos e resume o que mudou.', 'a1b2c3'),
  ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Pixel', 'Prepara exports de vídeo e confere loudness.', 'd4e5f6')
on conflict do nothing;
insert into conversations (id, user_id, kind) values
  ('33333333-3333-4333-8333-333333333331', '11111111-1111-4111-8111-111111111111', 'direct'),
  ('33333333-3333-4333-8333-333333333332', '11111111-1111-4111-8111-111111111111', 'direct')
on conflict do nothing;
insert into conversation_bots values
  ('33333333-3333-4333-8333-333333333331', '22222222-2222-4222-8222-222222222221', '11111111-1111-4111-8111-111111111111'),
  ('33333333-3333-4333-8333-333333333332', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111')
on conflict do nothing;
insert into messages (user_id, conversation_id, author_kind, author_bot_id, body, created_at) values
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333331', 'user', null, 'O que mudou na pasta Projetos hoje?', now() - interval '3 minutes'),
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333331', 'bot', '22222222-2222-4222-8222-222222222221', 'Três arquivos novos e um renomeado. Quer a lista?', now() - interval '2 minutes');
