-- Groups and teams are one thing now, "Equipe" (Alex, 20/10). A team may still have a leader, who
-- coordinates, but a message that names nobody wakes every member and botd's quick read
-- (group-triage.ts) picks the ones it concerns, whatever the size; the rest end without a word.
-- Before, a team (or a group of more than 6) sent it only to its leader or coordinator.

create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null,
                                        p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security invoker set search_path = public as $$
declare m messages; named boolean;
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
  if p_mentions is not null then
    named := cardinality(p_mentions) > 0;
    insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
      select auth.uid(), cb.bot_id, p_conversation, m.id from conversation_bots cb
       where cb.conversation_id = p_conversation and (not named or cb.bot_id = any(p_mentions));
  else
    select exists (
      select 1 from conversation_bots cb join bots b on b.id = cb.bot_id
       where cb.conversation_id = p_conversation and mentions(p_body, b.name)
    ) into named;
    insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
      select auth.uid(), cb.bot_id, p_conversation, m.id
        from conversation_bots cb join bots b on b.id = cb.bot_id
       where cb.conversation_id = p_conversation and (not named or mentions(p_body, b.name));
  end if;
  return m;
end $$;

