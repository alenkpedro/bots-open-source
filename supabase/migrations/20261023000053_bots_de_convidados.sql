-- Bots de convidados (Alex, 23/10, segunda entrega dos grupos com colegas): quem está no grupo de outra
-- pessoa, como dono ou admin, traz os próprios Bots para ele. Cada Bot continua de quem o criou: roda no
-- computador dessa pessoa, com o cérebro e a assinatura dela, e só conversa e pesquisa ali.
--
-- Os Bots de um convidado entram em conversation_bots com o user_id do convidado. Cada mensagem acorda cada
-- Bot no computador do dono dele (runs.user_id = conversation_bots.user_id); sem @, todos acordam e cada um
-- decide sozinho se é com ele (a leitura rápida do botd), como os Bots do dono já fazem.
--
-- As mensagens de um Bot visitante continuam linhas do dono do grupo (o grupo inteiro é dele), escritas só
-- pelas funções abaixo, que conferem que o Bot é de quem escreve e está no grupo.

-- ── avisos no grupo ──────────────────────────────────────────────────────────────────────────
-- Uma linha de aviso na conversa ("Ana entrou no grupo"), como as dos Bots que entram e saem (0012). Alex, 23/10:
-- ninguém via quando uma pessoa entrava, saía ou virava admin.
create or replace function group_notice(p_conversation uuid, p_text text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
  values (conversation_owner(p_conversation), p_conversation, 'system', 'status', left(p_text, 300), p_payload);
  update conversations set last_message_at = now() where id = p_conversation;
$$;
-- O nome de alguém no grupo, como os outros o veem.
create or replace function member_name(p_conversation uuid, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(name), ''), 'Alguém') from conversation_members where conversation_id = p_conversation and user_id = p_user
$$;

-- Entrou pelo link (como na 0049), agora com o aviso.
create or replace function join_group(p_code text, p_name text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare i conversation_invites; added int;
begin
  if not public.is_approved() then raise exception 'account not approved' using errcode = '42501'; end if;
  select * into i from conversation_invites where code = p_code;
  if not found or i.revoked_at is not null or i.expires_at < now() then raise exception 'invite not valid' using errcode = 'P0002'; end if;
  insert into conversation_members (conversation_id, user_id, role, name) values (i.conversation_id, auth.uid(), 'member', left(coalesce(p_name, ''), 80))
    on conflict (conversation_id, user_id) do nothing;
  get diagnostics added = row_count;
  if added > 0 then
    perform group_notice(i.conversation_id, member_name(i.conversation_id, auth.uid()) || ' entrou no grupo',
                         jsonb_build_object('person', auth.uid(), 'event', 'joined'));
  end if;
  return i.conversation_id;
end $$;

-- Virou admin, ou deixou de ser (como na 0049), com o aviso.
create or replace function set_member_role(p_conversation uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare changed int;
begin
  if group_role(p_conversation) is distinct from 'owner' then raise exception 'only the owner' using errcode = '42501'; end if;
  if p_role not in ('admin', 'member') or p_user = auth.uid() then raise exception 'not allowed'; end if;
  update conversation_members set role = p_role where conversation_id = p_conversation and user_id = p_user and role <> 'owner' and role <> p_role;
  get diagnostics changed = row_count;
  if changed > 0 then
    perform group_notice(p_conversation, member_name(p_conversation, p_user) || case when p_role = 'admin' then ' agora é admin' else ' não é mais admin' end,
                         jsonb_build_object('person', p_user, 'event', p_role));
  end if;
end $$;

-- ── os Bots de cada um no grupo ──────────────────────────────────────────────────────────────

-- O dono ou um admin põe os próprios Bots no grupo (no máximo 12 Bots no grupo, de todos).
create or replace function add_group_bots(p_conversation uuid, p_bot_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare owner uuid := conversation_owner(p_conversation);
begin
  if not public.is_approved() or group_role(p_conversation) not in ('owner', 'admin') then
    raise exception 'only the owner or an admin brings Bots' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_bot_ids) x where not exists (select 1 from bots b where b.id = x and b.user_id = auth.uid())) then
    raise exception 'only your own Bots' using errcode = '42501';
  end if;
  perform group_notice(p_conversation, b.name || ' entrou no grupo, com ' || member_name(p_conversation, auth.uid()),
                       jsonb_build_object('member', b.id, 'joined', true, 'person', auth.uid()))
     from bots b where b.id = any(p_bot_ids)
      and not exists (select 1 from conversation_bots cb where cb.conversation_id = p_conversation and cb.bot_id = b.id);
  insert into conversation_bots (conversation_id, bot_id, user_id)
    select p_conversation, x, auth.uid() from (select distinct unnest(p_bot_ids) x) s
    on conflict (conversation_id, bot_id) do nothing;
  if (select count(*) from conversation_bots where conversation_id = p_conversation) > 12 then
    raise exception 'a group has at most 12 Bots';
  end if;
  update conversations set updated_at = now() where id = p_conversation and user_id = owner;
end $$;

-- Tira um Bot do grupo: quem é dono do Bot, ou o dono do grupo.
create or replace function remove_group_bot(p_conversation uuid, p_bot uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from conversation_bots where conversation_id = p_conversation and bot_id = p_bot
                  and (user_id = auth.uid() or conversation_owner(p_conversation) = auth.uid())) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform group_notice(p_conversation, coalesce((select name from bots where id = p_bot), 'Um Bot') || ' saiu do grupo',
                       jsonb_build_object('member', p_bot, 'joined', false));
  delete from conversation_bots where conversation_id = p_conversation and bot_id = p_bot;
  update conversations set updated_at = now() where id = p_conversation;
end $$;

-- Saiu ou foi tirado do grupo: os Bots dele saem junto (o resto como na 0051).
create or replace function remove_member(p_conversation uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare mine text := group_role(p_conversation); theirs text;
begin
  select role into theirs from conversation_members where conversation_id = p_conversation and user_id = p_user;
  if theirs is null then return; end if;
  if theirs = 'owner' then raise exception 'the owner stays' using errcode = '42501'; end if;
  if p_user <> auth.uid() and not (mine = 'owner' or (mine = 'admin' and theirs = 'member')) then raise exception 'not allowed' using errcode = '42501'; end if;
  -- The notice first: the name is read from the membership about to go.
  perform group_notice(p_conversation,
    case when p_user = auth.uid() then member_name(p_conversation, p_user) || ' saiu do grupo'
         else member_name(p_conversation, auth.uid()) || ' tirou ' || member_name(p_conversation, p_user) || ' do grupo' end,
    jsonb_build_object('person', p_user, 'event', case when p_user = auth.uid() then 'left' else 'removed' end));
  delete from conversation_members where conversation_id = p_conversation and user_id = p_user;
  delete from group_keys where conversation_id = p_conversation and user_id = p_user;
  delete from conversation_bots where conversation_id = p_conversation and user_id = p_user;
  if p_user <> auth.uid() then
    update conversation_invites set revoked_at = now() where conversation_id = p_conversation and revoked_at is null;
  end if;
end $$;

-- ── quem acorda a cada mensagem ──────────────────────────────────────────────────────────────

-- Os Bots dos convidados, para uma mensagem do grupo: cada um no computador do seu dono.
create or replace function wake_group_guests(p_message uuid, p_named boolean, p_mentions uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare m messages; owner uuid;
begin
  select * into m from messages where id = p_message;
  if not found then return; end if;
  owner := conversation_owner(m.conversation_id);
  if not (owner = auth.uid() or public.is_member(m.conversation_id)) then raise exception 'not a member' using errcode = '42501'; end if;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select cb.user_id, cb.bot_id, m.conversation_id, m.id from conversation_bots cb
     where cb.conversation_id = m.conversation_id and cb.user_id <> owner
       and exists (select 1 from conversation_members cm where cm.conversation_id = m.conversation_id and cm.user_id = cb.user_id)
       and (not p_named or cb.bot_id = any(coalesce(p_mentions, '{}')));
end $$;

-- A mensagem do dono (como na 0041): os Bots dele acordam como sempre, os dos convidados por wake_group_guests.
create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null,
                                        p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security invoker set search_path = public as $$
declare m messages; named boolean; called uuid[];
begin
  if length(trim(coalesce(p_body, ''))) = 0 and jsonb_array_length(coalesce(p_payload->'attachments', '[]')) = 0 then
    raise exception 'message is empty';
  end if;
  if p_client_id is not null then
    select * into m from messages where user_id = auth.uid() and client_id = p_client_id;
    if found then return m; end if;
  end if;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload, client_id, thread_parent_id)
    values (auth.uid(), p_conversation, 'user', 'text',
            case when p_body like 'e1:%' or p_body like 'g1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            coalesce(p_payload, '{}'), p_client_id, nullif(p_payload->>'thread_parent_id', '')::uuid) returning * into m;
  update files set message_id = m.id
   where id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  if p_mentions is not null then
    named := cardinality(p_mentions) > 0;
    called := p_mentions;
  else
    select array_agg(cb.bot_id) into called from conversation_bots cb join bots b on b.id = cb.bot_id
     where cb.conversation_id = p_conversation and mentions(p_body, b.name);
    named := coalesce(cardinality(called), 0) > 0;
  end if;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select auth.uid(), cb.bot_id, p_conversation, m.id from conversation_bots cb
     where cb.conversation_id = p_conversation and cb.user_id = auth.uid() and (not named or cb.bot_id = any(called));
  perform wake_group_guests(m.id, named, called);
  return m;
end $$;

-- A mensagem de um membro (como na 0051): cada Bot acorda no computador do seu dono.
create or replace function group_send(p_conversation uuid, p_body text, p_client_id text default null,
                                      p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security definer set search_path = public as $$
declare m messages; owner uuid := conversation_owner(p_conversation); named boolean;
        v_payload jsonb := coalesce(p_payload, '{}') - 'answers_question_id'; parent uuid;
begin
  if not public.is_approved() or not public.is_member(p_conversation) then raise exception 'not a member' using errcode = '42501'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and jsonb_array_length(coalesce(v_payload->'attachments', '[]')) = 0 then
    raise exception 'message is empty';
  end if;
  if p_client_id is not null then
    select * into m from messages where user_id = owner and client_id = p_client_id and author_user_id = auth.uid();
    if found then return m; end if;
  end if;
  select id into parent from messages where id = nullif(v_payload->>'thread_parent_id', '')::uuid and conversation_id = p_conversation;
  insert into messages (user_id, author_user_id, conversation_id, author_kind, kind, body, payload, client_id, thread_parent_id)
    values (owner, auth.uid(), p_conversation, 'user', 'text',
            case when p_body like 'e1:%' or p_body like 'g1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            v_payload, p_client_id, parent) returning * into m;
  update files set message_id = m.id
   where conversation_id = p_conversation and message_id is null
     and id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(v_payload->'attachments', '[]')) a);
  update conversation_members set last_read_at = m.created_at where conversation_id = p_conversation and user_id = auth.uid();
  named := p_mentions is not null and cardinality(p_mentions) > 0;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select owner, cb.bot_id, p_conversation, m.id from conversation_bots cb
     where cb.conversation_id = p_conversation and cb.user_id = owner and (not named or cb.bot_id = any(p_mentions));
  perform wake_group_guests(m.id, named, p_mentions);
  return m;
end $$;

-- ── o que um Bot visitante escreve ──────────────────────────────────────────────────────────

-- Um Bot seu, num grupo de outra pessoa em que ele está.
create or replace function guest_bot_ok(p_conversation uuid, p_bot uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_approved()
     and exists (select 1 from bots b where b.id = p_bot and b.user_id = auth.uid())
     and exists (select 1 from conversation_bots cb where cb.conversation_id = p_conversation and cb.bot_id = p_bot and cb.user_id = auth.uid())
     and public.is_member(p_conversation)
$$;

-- A mensagem de um Bot visitante (com o id que o botd dele já usa): uma linha do dono do grupo.
create or replace function guest_bot_say(p_id uuid, p_conversation uuid, p_bot uuid, p_kind text, p_body text,
                                         p_payload jsonb default '{}', p_status text default 'done', p_thread_parent uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare owner uuid := conversation_owner(p_conversation); parent uuid;
begin
  if not guest_bot_ok(p_conversation, p_bot) then raise exception 'not your Bot in this group' using errcode = '42501'; end if;
  if p_kind not in ('text', 'voice') then raise exception 'not here' using errcode = '42501'; end if;
  select id into parent from messages where id = p_thread_parent and conversation_id = p_conversation;
  insert into messages (id, user_id, conversation_id, author_kind, author_bot_id, kind, body, payload, status, thread_parent_id)
    values (p_id, owner, p_conversation, 'bot', p_bot, p_kind,
            case when p_body like 'e1:%' or p_body like 'g1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            coalesce(p_payload, '{}'), coalesce(p_status, 'done'), parent)
    on conflict (id) do nothing;
  update conversations set last_message_at = now() where id = p_conversation;
end $$;

-- O mesmo Bot mudando (o texto chegando aos poucos, o fim) ou apagando a própria mensagem.
create or replace function guest_bot_edit(p_id uuid, p_body text default null, p_payload jsonb default null, p_status text default null)
returns void language plpgsql security definer set search_path = public as $$
declare m messages;
begin
  select * into m from messages where id = p_id;
  if not found or m.author_kind <> 'bot' or not guest_bot_ok(m.conversation_id, m.author_bot_id) then
    raise exception 'not your Bot''s message' using errcode = '42501';
  end if;
  update messages set body = case when p_body is null then body when p_body like 'e1:%' or p_body like 'g1:%' then p_body else left(p_body, 20000) end,
                      payload = coalesce(p_payload, payload), status = coalesce(p_status, status)
   where id = p_id;
end $$;

create or replace function guest_bot_unsay(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m messages;
begin
  select * into m from messages where id = p_id;
  if not found then return; end if;
  if m.author_kind <> 'bot' or not guest_bot_ok(m.conversation_id, m.author_bot_id) then
    raise exception 'not your Bot''s message' using errcode = '42501';
  end if;
  delete from messages where id = p_id;
end $$;

-- Os trabalhos de um Bot visitante são do convidado, mas apontam para a conversa e as mensagens do dono do
-- grupo: as regras de sempre (0002) pediam que fossem dele. O botd do convidado os cria e atualiza (rodando,
-- pronto) por estas, só para Bots dele que estão no grupo.
drop policy if exists guest_insert on runs;
create policy guest_insert on runs for insert with check (user_id = auth.uid() and guest_bot_ok(conversation_id, bot_id));
drop policy if exists guest_update on runs;
create policy guest_update on runs for update using (user_id = auth.uid()) with check (user_id = auth.uid() and guest_bot_ok(conversation_id, bot_id));

revoke all on function group_notice(uuid, text, jsonb), member_name(uuid, uuid) from public, anon, authenticated;
revoke all on function add_group_bots(uuid, uuid[]), remove_group_bot(uuid, uuid), wake_group_guests(uuid, boolean, uuid[]),
  guest_bot_ok(uuid, uuid), guest_bot_say(uuid, uuid, uuid, text, text, jsonb, text, uuid), guest_bot_edit(uuid, text, jsonb, text),
  guest_bot_unsay(uuid) from public, anon;
grant execute on function add_group_bots(uuid, uuid[]), remove_group_bot(uuid, uuid), wake_group_guests(uuid, boolean, uuid[]),
  guest_bot_ok(uuid, uuid), guest_bot_say(uuid, uuid, uuid, text, text, jsonb, text, uuid), guest_bot_edit(uuid, text, jsonb, text),
  guest_bot_unsay(uuid) to authenticated;

notify pgrst, 'reload schema';
