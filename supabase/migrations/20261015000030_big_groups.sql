-- Groups without the 6-Bot limit (at least 2; 50 at most, so a slip can't add hundreds).
-- In a big group (more than 6), a message that names nobody no longer wakes everyone: only the
-- coordinator answers (your main Bot if it's in the group, else the group's oldest Bot), and it
-- calls the others by @name. @mentions work as always. Up to 6, nothing changes.

create or replace function create_group(p_title text, p_bot_ids uuid[])
returns uuid language plpgsql security invoker set search_path = public as $$
declare c uuid; wanted int; mine int;
begin
  select count(distinct x) into wanted from unnest(p_bot_ids) x;
  select count(*) into mine from bots where id = any(p_bot_ids) and user_id = auth.uid();
  if wanted < 2 or wanted > 50 or mine <> wanted then
    raise exception 'a group has 2 to 50 of your Bots';
  end if;
  insert into conversations (user_id, kind, title, last_message_at)
    values (auth.uid(), 'group', e2e_clip(p_title, 80), now()) returning id into c;
  insert into conversation_bots (conversation_id, bot_id, user_id)
    select c, x, auth.uid() from (select distinct unnest(p_bot_ids) x) s;
  return c;
end $$;

create or replace function add_group_member(p_conversation uuid, p_bot uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare n int; who text;
begin
  perform 1 from conversations where id = p_conversation and kind = 'group' and user_id = auth.uid();
  if not found then raise exception 'not your group'; end if;
  select name into who from bots where id = p_bot and user_id = auth.uid();
  if who is null then raise exception 'not your Bot'; end if;
  if exists (select 1 from conversation_bots where conversation_id = p_conversation and bot_id = p_bot) then return; end if;
  select count(*) into n from conversation_bots where conversation_id = p_conversation;
  if n >= 50 then raise exception 'a group has 2 to 50 of your Bots'; end if;
  insert into conversation_bots (conversation_id, bot_id, user_id) values (p_conversation, p_bot, auth.uid());
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
    values (auth.uid(), p_conversation, 'system', 'status', who || ' entrou no grupo', jsonb_build_object('member', p_bot, 'joined', true));
end $$;

-- Who answers a message that names nobody in a big group.
create or replace function group_coordinator(p_conversation uuid) returns uuid language sql stable set search_path = public as $$
  select coalesce(
    (select s.primary_bot_id from user_settings s join conversation_bots cb on cb.bot_id = s.primary_bot_id
      where s.user_id = auth.uid() and cb.conversation_id = p_conversation),
    (select cb.bot_id from conversation_bots cb join bots b on b.id = cb.bot_id
      where cb.conversation_id = p_conversation order by b.created_at limit 1))
$$;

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
  big := (select count(*) from conversation_bots where conversation_id = p_conversation) > 6;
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
