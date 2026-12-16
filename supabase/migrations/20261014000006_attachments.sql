-- Migration 0006: attachments on messages.
-- The app copies attached files into the Bot's workspace (anexos/) and registers them in
-- `files` (origin 'user_upload'); the message carries them in payload.attachments.
-- A message may be just attachments (empty text).

drop function if exists send_message(uuid, text, text);

create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null, p_payload jsonb default '{}')
returns messages language plpgsql security invoker as $$
declare m messages;
begin
  if length(trim(coalesce(p_body, ''))) = 0 and jsonb_array_length(coalesce(p_payload->'attachments', '[]')) = 0 then
    raise exception 'message is empty';
  end if;
  if p_client_id is not null then
    select * into m from messages where user_id = auth.uid() and client_id = p_client_id;
    if found then return m; end if;
  end if;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload, client_id)
    values (auth.uid(), p_conversation, 'user', 'text', left(coalesce(p_body, ''), 20000), coalesce(p_payload, '{}'), p_client_id) returning * into m;
  -- attachments point back at their message (RLS: only the caller's own files)
  update files set message_id = m.id
   where id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select auth.uid(), cb.bot_id, p_conversation, m.id from conversation_bots cb where cb.conversation_id = p_conversation;
  return m;
end $$;
