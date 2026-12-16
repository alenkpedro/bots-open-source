-- Teams ("andares" of the building): a group with a leader Bot and the others in roles. You talk
-- to the leader; it splits the work, calls the others by @name, and keeps a shared knowledge base
-- and a task board. Your main Bot is the building's chief: it can make teams for a project.
--
-- conversations.leader_bot_id: the leader (who answers a message that names nobody).
-- conversations.team: { roles: { <bot id>: "Designer" }, about: "what the team is for" }, sealed
--   with the rest when encryption is on.
-- team_items: the knowledge base (kind 'note') and the board (kind 'task'), per team.

alter table conversations add column if not exists leader_bot_id uuid references bots(id) on delete set null;
alter table conversations add column if not exists team jsonb;

create table if not exists team_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  kind text not null check (kind in ('note', 'task')),
  title text not null check (length(title) between 1 and 400),
  body text not null default '' check (length(body) <= 40000),
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  assignee_bot_id uuid references bots(id) on delete set null,
  author_bot_id uuid references bots(id) on delete set null,
  position double precision not null default extract(epoch from now()),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists team_items_conv on team_items (conversation_id, kind, position);
create index if not exists team_items_user on team_items (user_id);
drop trigger if exists team_items_updated on team_items;
create trigger team_items_updated before update on team_items for each row execute function set_updated_at();
alter table team_items enable row level security;
-- Like 0002: an item may only point at your own team and your own Bots.
drop policy if exists owner_all on team_items;
drop policy if exists owner_read on team_items;
drop policy if exists owner_delete on team_items;
drop policy if exists owner_insert on team_items;
drop policy if exists owner_update on team_items;
create policy owner_read on team_items for select using (user_id = auth.uid());
create policy owner_delete on team_items for delete using (user_id = auth.uid());
create policy owner_insert on team_items for insert with check (user_id = auth.uid()
  and mine('conversations', conversation_id) and mine('bots', assignee_bot_id) and mine('bots', author_bot_id));
create policy owner_update on team_items for update using (user_id = auth.uid()) with check (user_id = auth.uid()
  and mine('conversations', conversation_id) and mine('bots', assignee_bot_id) and mine('bots', author_bot_id));
drop policy if exists approved_only on team_items;
create policy approved_only on team_items as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());
do $$ begin
  alter publication supabase_realtime add table team_items;
exception when duplicate_object then null; end $$;

-- Who answers a message that names nobody: the team's leader; in a big group without one, your
-- main Bot if it's there, else the oldest.
create or replace function group_coordinator(p_conversation uuid) returns uuid language sql stable set search_path = public as $$
  select coalesce(
    (select c.leader_bot_id from conversations c join conversation_bots cb on cb.bot_id = c.leader_bot_id and cb.conversation_id = c.id
      where c.id = p_conversation),
    (select s.primary_bot_id from user_settings s join conversation_bots cb on cb.bot_id = s.primary_bot_id
      where s.user_id = auth.uid() and cb.conversation_id = p_conversation),
    (select cb.bot_id from conversation_bots cb join bots b on b.id = cb.bot_id
      where cb.conversation_id = p_conversation order by b.created_at limit 1))
$$;

-- A team works like a big group from its first member: a message that names nobody goes to the leader.
create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null,
                                        p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security invoker set search_path = public as $$
declare m messages; named boolean; big boolean; lead uuid;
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
            case when p_body like 'e1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            coalesce(p_payload, '{}'), p_client_id, nullif(p_payload->>'thread_parent_id', '')::uuid) returning * into m;
  update files set message_id = m.id
   where id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  big := (select count(*) from conversation_bots where conversation_id = p_conversation) > 6
      or exists (select 1 from conversations where id = p_conversation and leader_bot_id is not null);
  lead := case when big then group_coordinator(p_conversation) end;
  if p_mentions is not null then
    named := cardinality(p_mentions) > 0;
    insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
      select auth.uid(), cb.bot_id, p_conversation, m.id from conversation_bots cb
       where cb.conversation_id = p_conversation
         and (case when named then cb.bot_id = any(p_mentions) when big then cb.bot_id = lead else true end);
  else
    select exists (
      select 1 from conversation_bots cb join bots b on b.id = cb.bot_id
       where cb.conversation_id = p_conversation and mentions(p_body, b.name)
    ) into named;
    insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
      select auth.uid(), cb.bot_id, p_conversation, m.id
        from conversation_bots cb join bots b on b.id = cb.bot_id
       where cb.conversation_id = p_conversation
         and (case when named then mentions(p_body, b.name) when big then cb.bot_id = lead else true end);
  end if;
  return m;
end $$;
notify pgrst, 'reload schema';
