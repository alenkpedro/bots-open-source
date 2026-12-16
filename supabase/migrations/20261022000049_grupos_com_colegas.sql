-- Grupos com colegas (Alex, 22/10/2026, depois do Grok Bot 0.75): uma conversa sua, com os seus Bots,
-- em que outras pessoas com conta no Bots entram por um link de convite e conversam junto.
--
-- Tudo no grupo continua seu: mensagens, runs, cartões têm o user_id do dono, então o botd do dono os
-- vê e pega como sempre. Quem escreveu cada mensagem vai em messages.author_user_id. Os colegas ganham
-- leitura das conversas em que são membros e escrevem só por funções que conferem isso (mandar,
-- responder, aprovar o que pediram, entrar pelo convite, sair).
--
-- Criptografia: uma chave por grupo, lacrada para cada membro com a chave pública dele (user_keys:
-- X25519 derivada da chave da conta, a mesma no app e no botd de cada conta). group_keys guarda só a
-- chave lacrada; o banco nunca vê a chave em si.
--
-- Aprovações: quem pediu aprova o que é dele; o que mexe nas contas ou no Mac do dono continua com o
-- dono. approvals.owner_only (aberto: o payload é lacrado) diz qual é qual; nasce true, e o botd só o
-- desliga para o que o dono liberou para aquele grupo (group_settings.permissions).

create table if not exists conversation_members (
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  -- How they show in the group (their profile's name when they joined), and their own read mark.
  name text not null default '' check (length(name) <= 80),
  last_read_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user on conversation_members (user_id);

create table if not exists conversation_invites (
  code text primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists conversation_invites_conv on conversation_invites (conversation_id);

create table if not exists user_keys (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  public_key text not null check (length(public_key) between 40 and 64),
  updated_at timestamptz not null default now()
);

create table if not exists group_keys (
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  key_id text not null check (length(key_id) between 8 and 32),
  sealed text not null check (length(sealed) <= 2000),
  created_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists group_settings (
  conversation_id uuid primary key references conversations(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- What the owner's Bots may use in this group besides talking and searching:
  -- {"computer": bool, "commands": bool, "connectors": [connector ids]}.
  permissions jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

alter table messages add column if not exists author_user_id uuid references auth.users(id) on delete set null;
alter table approvals add column if not exists owner_only boolean not null default true;

-- mine() (0002) took "I can read it" for "it's mine". Members now read the owner's group, Bots and
-- messages, so it checks the owner itself: Ana can't hang her own rows (messages, runs, files) on them.
create or replace function mine(p_table regclass, p_id uuid) returns boolean
language plpgsql stable security invoker as $$
declare found_it boolean;
begin
  if p_id is null then return true; end if;
  execute format('select exists (select 1 from %s where id = $1 and user_id = auth.uid())', p_table) into found_it using p_id;
  return found_it;
end $$;

-- ── helpers ──────────────────────────────────────────────────────────────────────────────
-- security definer: they read the membership without its own policies looking back at themselves.
create or replace function is_member(p_conversation uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversation_members where conversation_id = p_conversation and user_id = auth.uid())
$$;
create or replace function group_role(p_conversation uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from conversation_members where conversation_id = p_conversation and user_id = auth.uid()
$$;
create or replace function conversation_owner(p_conversation uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from conversations where id = p_conversation
$$;

-- ── what members read ────────────────────────────────────────────────────────────────────
alter table conversation_members enable row level security;
alter table conversation_invites enable row level security;
alter table user_keys enable row level security;
alter table group_keys enable row level security;
alter table group_settings enable row level security;

drop policy if exists members_read on conversation_members;
create policy members_read on conversation_members for select using (public.is_member(conversation_id) or conversation_owner(conversation_id) = auth.uid());
drop policy if exists invites_read on conversation_invites;
create policy invites_read on conversation_invites for select using (public.group_role(conversation_id) in ('owner', 'admin'));
drop policy if exists keys_read on user_keys;
create policy keys_read on user_keys for select to authenticated using (true);   -- public keys
drop policy if exists keys_own on user_keys;
create policy keys_own on user_keys for insert with check (user_id = auth.uid());
drop policy if exists keys_own_update on user_keys;
create policy keys_own_update on user_keys for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists group_keys_own on group_keys;
create policy group_keys_own on group_keys for select using (user_id = auth.uid());
-- The owner sees who already has a copy (only the sealed copy: no one but its member opens it), so his
-- botd seals the key for whoever joined without one.
drop policy if exists group_keys_owner on group_keys;
create policy group_keys_owner on group_keys for select using (conversation_owner(conversation_id) = auth.uid());
drop policy if exists settings_read on group_settings;
create policy settings_read on group_settings for select using (public.is_member(conversation_id) or user_id = auth.uid());
drop policy if exists settings_owner on group_settings;
create policy settings_owner on group_settings for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and conversation_owner(conversation_id) = auth.uid());

-- The group's rows, read by its members (the owner's own policies stay as they are).
drop policy if exists members_read on conversations;
create policy members_read on conversations for select using (public.is_member(id));
drop policy if exists members_read on conversation_bots;
create policy members_read on conversation_bots for select using (public.is_member(conversation_id));
drop policy if exists members_read on bots;
create policy members_read on bots for select using (exists (select 1 from conversation_bots cb where cb.bot_id = bots.id and public.is_member(cb.conversation_id)));
drop policy if exists members_read on messages;
create policy members_read on messages for select using (public.is_member(conversation_id));
drop policy if exists members_read on runs;
create policy members_read on runs for select using (public.is_member(conversation_id));
drop policy if exists members_read on questions;
create policy members_read on questions for select using (exists (select 1 from messages m where m.id = questions.message_id and public.is_member(m.conversation_id)));
drop policy if exists members_read on approvals;
create policy members_read on approvals for select using (exists (select 1 from messages m where m.id = approvals.message_id and public.is_member(m.conversation_id)));
drop policy if exists members_read on files;
create policy members_read on files for select using (public.is_member(conversation_id));
drop policy if exists members_read on reactions;
create policy members_read on reactions for select using (exists (select 1 from messages m where m.id = reactions.message_id and public.is_member(m.conversation_id)));
drop policy if exists members_read on pages;
create policy members_read on pages for select using (public.is_member(conversation_id));
drop policy if exists members_read on page_versions;
create policy members_read on page_versions for select using (exists (select 1 from pages p where p.id = page_versions.page_id and public.is_member(p.conversation_id)));
drop policy if exists members_read on team_items;
create policy members_read on team_items for select using (public.is_member(conversation_id));

-- Only approved accounts, as everywhere (0026).
drop policy if exists approved_only on conversation_members;
create policy approved_only on conversation_members as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()));
drop policy if exists approved_only on conversation_invites;
create policy approved_only on conversation_invites as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()));
drop policy if exists approved_only on user_keys;
create policy approved_only on user_keys as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()));
drop policy if exists approved_only on group_keys;
create policy approved_only on group_keys as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()));
drop policy if exists approved_only on group_settings;
create policy approved_only on group_settings as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()));

-- ── what members do (each one checks who is asking) ──────────────────────────────────────

-- A conversation of yours becomes a group with people: you're its owner.
create or replace function share_group(p_conversation uuid, p_name text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if conversation_owner(p_conversation) is distinct from auth.uid() then raise exception 'not your conversation' using errcode = '42501'; end if;
  -- A group (one Bot or many): a direct chat is your private chat with that Bot, and it stays private.
  if not exists (select 1 from conversations where id = p_conversation and kind = 'group') then raise exception 'only a group is shared'; end if;
  insert into conversation_members (conversation_id, user_id, role, name) values (p_conversation, auth.uid(), 'owner', left(coalesce(p_name, ''), 80))
    on conflict (conversation_id, user_id) do update set role = 'owner';
  insert into group_settings (conversation_id, user_id) values (p_conversation, auth.uid()) on conflict do nothing;
end $$;

-- An invite link's code (owner or admin), good for p_hours (3 days by default, a month at most).
create or replace function create_invite(p_conversation uuid, p_hours int default 72) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if group_role(p_conversation) not in ('owner', 'admin') then raise exception 'only the owner or an admin invites' using errcode = '42501'; end if;
  c := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  insert into conversation_invites (code, conversation_id, created_by, expires_at)
    values (c, p_conversation, auth.uid(), now() + make_interval(hours => greatest(1, least(coalesce(p_hours, 72), 720))));
  return c;
end $$;

create or replace function revoke_invite(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare conv uuid;
begin
  select conversation_id into conv from conversation_invites where code = p_code;
  if conv is null or group_role(conv) not in ('owner', 'admin') then raise exception 'not found' using errcode = 'P0002'; end if;
  update conversation_invites set revoked_at = now() where code = p_code and revoked_at is null;
end $$;

-- In through the link: an approved account, a code that's still good. The whole history is theirs to read.
create or replace function join_group(p_code text, p_name text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare i conversation_invites;
begin
  if not public.is_approved() then raise exception 'account not approved' using errcode = '42501'; end if;
  select * into i from conversation_invites where code = p_code;
  if not found or i.revoked_at is not null or i.expires_at < now() then raise exception 'invite not valid' using errcode = 'P0002'; end if;
  insert into conversation_members (conversation_id, user_id, role, name) values (i.conversation_id, auth.uid(), 'member', left(coalesce(p_name, ''), 80))
    on conflict (conversation_id, user_id) do nothing;
  return i.conversation_id;
end $$;

-- The owner makes someone an admin or a member again.
create or replace function set_member_role(p_conversation uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if group_role(p_conversation) is distinct from 'owner' then raise exception 'only the owner' using errcode = '42501'; end if;
  if p_role not in ('admin', 'member') or p_user = auth.uid() then raise exception 'not allowed'; end if;
  update conversation_members set role = p_role where conversation_id = p_conversation and user_id = p_user and role <> 'owner';
end $$;

-- Out: the owner or an admin removes someone (an admin, only members); anyone but the owner may leave.
create or replace function remove_member(p_conversation uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare mine text := group_role(p_conversation); theirs text;
begin
  select role into theirs from conversation_members where conversation_id = p_conversation and user_id = p_user;
  if theirs is null then return; end if;
  if theirs = 'owner' then raise exception 'the owner stays' using errcode = '42501'; end if;
  if p_user <> auth.uid() and not (mine = 'owner' or (mine = 'admin' and theirs = 'member')) then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from conversation_members where conversation_id = p_conversation and user_id = p_user;
  delete from group_keys where conversation_id = p_conversation and user_id = p_user;
end $$;

-- A member's message: it's the owner's row (the owner's botd answers it), written by them. The same
-- rule for who answers as send_message (@ names, or everyone and botd's quick read).
create or replace function group_send(p_conversation uuid, p_body text, p_client_id text default null,
                                      p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security definer set search_path = public as $$
declare m messages; owner uuid := conversation_owner(p_conversation); named boolean;
begin
  if not public.is_member(p_conversation) then raise exception 'not a member' using errcode = '42501'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and jsonb_array_length(coalesce(p_payload->'attachments', '[]')) = 0 then
    raise exception 'message is empty';
  end if;
  if p_client_id is not null then
    select * into m from messages where user_id = owner and client_id = p_client_id and author_user_id = auth.uid();
    if found then return m; end if;
  end if;
  insert into messages (user_id, author_user_id, conversation_id, author_kind, kind, body, payload, client_id, thread_parent_id)
    values (owner, auth.uid(), p_conversation, 'user', 'text',
            case when p_body like 'e1:%' or p_body like 'g1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            coalesce(p_payload, '{}'), p_client_id, nullif(p_payload->>'thread_parent_id', '')::uuid) returning * into m;
  update files set message_id = m.id
   where conversation_id = p_conversation and message_id is null
     and id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversation_members set last_read_at = m.created_at where conversation_id = p_conversation and user_id = auth.uid();
  named := p_mentions is not null and cardinality(p_mentions) > 0;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select owner, cb.bot_id, p_conversation, m.id from conversation_bots cb
     where cb.conversation_id = p_conversation and (not named or cb.bot_id = any(p_mentions));
  return m;
end $$;

-- A member's attachment: uploaded (sealed with the group key) to the group's folder, registered as the
-- owner's file so his botd brings it into the Bot's workspace like one from his iPhone.
create or replace function group_add_file(p_conversation uuid, p_name text, p_mime text, p_size bigint, p_storage_path text) returns uuid
language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  if not public.is_member(p_conversation) then raise exception 'not a member' using errcode = '42501'; end if;
  if p_storage_path not like 'groups/' || p_conversation || '/' || auth.uid() || '/%' then raise exception 'not the group''s folder'; end if;
  insert into files (user_id, conversation_id, origin, name, mime, size_bytes, storage_path)
    values (conversation_owner(p_conversation), p_conversation, 'user_upload', left(p_name, 1000), left(p_mime, 200), p_size, p_storage_path) returning id into f;
  return f;
end $$;

-- A question card answered by a member (any member: it's the group's question).
create or replace function group_answer(p_question uuid, p_answer text) returns messages
language plpgsql security definer set search_path = public as $$
declare q questions; conv uuid; m messages;
begin
  select conversation_id into conv from messages where id = (select message_id from questions where id = p_question);
  if conv is null or not public.is_member(conv) then raise exception 'question not found' using errcode = 'P0002'; end if;
  update questions set status = 'answered',
         answer = case when p_answer like 'e1:%' or p_answer like 'g1:%' then p_answer else left(trim(p_answer), 2000) end, answered_at = now()
    where id = p_question and status = 'open' returning * into q;
  if not found then raise exception 'question not found or already closed' using errcode = 'P0002'; end if;
  insert into messages (user_id, author_user_id, conversation_id, author_kind, kind, body, payload)
    values (q.user_id, auth.uid(), conv, 'user', 'text', q.answer, jsonb_build_object('answers_question_id', q.id)) returning * into m;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id) values (q.user_id, q.bot_id, conv, m.id);
  return m;
end $$;

-- An approval decided by who asked for it, when it isn't the owner's to decide (owner_only).
create or replace function group_decide(p_approval uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a approvals; asker uuid;
begin
  select * into a from approvals where id = p_approval;
  if not found or a.status <> 'pending' then raise exception 'approval not found or already decided' using errcode = 'P0002'; end if;
  select m.author_user_id into asker from runs r join messages m on m.id = r.trigger_message_id where r.id = a.run_id;
  if a.owner_only or asker is distinct from auth.uid() then raise exception 'only the owner decides this one' using errcode = '42501'; end if;
  update approvals set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_approval;
end $$;

-- A member's read mark.
create or replace function group_mark_read(p_conversation uuid) returns void
language sql security definer set search_path = public as $$
  update conversation_members set last_read_at = now() where conversation_id = p_conversation and user_id = auth.uid()
$$;

-- The group's key, sealed for a member, by someone who has it (the owner's app or botd, or a member).
create or replace function put_group_key(p_conversation uuid, p_user uuid, p_key_id text, p_sealed text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (conversation_owner(p_conversation) = auth.uid() or exists (select 1 from group_keys where conversation_id = p_conversation and user_id = auth.uid())) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from conversation_members where conversation_id = p_conversation and user_id = p_user) then raise exception 'not a member' using errcode = 'P0002'; end if;
  insert into group_keys (conversation_id, user_id, key_id, sealed) values (p_conversation, p_user, p_key_id, p_sealed)
    on conflict (conversation_id, user_id) do update set key_id = excluded.key_id, sealed = excluded.sealed, created_at = now();
end $$;

-- The group's files in Storage: "uploads/groups/<conversation>/<who sent it>/…", sealed with the group key.
-- Every member reads them all; each writes and deletes only in their own folder.
create or replace function group_folder(p_name text, p_own boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select (storage.foldername(p_name))[1] = 'groups'
     and (storage.foldername(p_name))[2] ~ '^[0-9a-f-]{36}$'
     and public.is_member(((storage.foldername(p_name))[2])::uuid)
     and (not p_own or (storage.foldername(p_name))[3] = auth.uid()::text)
$$;
drop policy if exists "uploads: group read" on storage.objects;
create policy "uploads: group read" on storage.objects for select to authenticated using (bucket_id = 'uploads' and public.group_folder(name, false));
drop policy if exists "uploads: group write" on storage.objects;
create policy "uploads: group write" on storage.objects for insert to authenticated with check (bucket_id = 'uploads' and public.group_folder(name, true));
drop policy if exists "uploads: group update" on storage.objects;
create policy "uploads: group update" on storage.objects for update to authenticated
  using (bucket_id = 'uploads' and public.group_folder(name, true)) with check (bucket_id = 'uploads' and public.group_folder(name, true));
drop policy if exists "uploads: group delete" on storage.objects;
create policy "uploads: group delete" on storage.objects for delete to authenticated using (bucket_id = 'uploads' and public.group_folder(name, true));

-- Only through the functions above.
revoke all on function share_group(uuid, text), create_invite(uuid, int), revoke_invite(text), join_group(text, text), set_member_role(uuid, uuid, text),
  remove_member(uuid, uuid), group_send(uuid, text, text, jsonb, uuid[]), group_add_file(uuid, text, text, bigint, text), group_answer(uuid, text), group_decide(uuid, boolean),
  group_mark_read(uuid), put_group_key(uuid, uuid, text, text) from public, anon;
grant execute on function share_group(uuid, text), create_invite(uuid, int), revoke_invite(text), join_group(text, text), set_member_role(uuid, uuid, text),
  remove_member(uuid, uuid), group_send(uuid, text, text, jsonb, uuid[]), group_add_file(uuid, text, text, bigint, text), group_answer(uuid, text), group_decide(uuid, boolean),
  group_mark_read(uuid), put_group_key(uuid, uuid, text, text) to authenticated;

do $$ begin alter publication supabase_realtime add table conversation_members; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table group_keys; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table group_settings; exception when duplicate_object then null; end $$;
notify pgrst, 'reload schema';
