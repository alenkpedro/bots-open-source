-- Threads: a reply in a thread carries thread_parent_id (the message it hangs from).
-- send_message takes it from the payload; botd answers inside the same thread.
create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null, p_payload jsonb default '{}')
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
    values (auth.uid(), p_conversation, 'user', 'text', left(coalesce(p_body, ''), 20000), coalesce(p_payload, '{}'), p_client_id,
            nullif(p_payload->>'thread_parent_id', '')::uuid) returning * into m;
  update files set message_id = m.id
   where id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  select exists (
    select 1 from conversation_bots cb join bots b on b.id = cb.bot_id
     where cb.conversation_id = p_conversation and mentions(p_body, b.name)
  ) into named;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select auth.uid(), cb.bot_id, p_conversation, m.id
      from conversation_bots cb join bots b on b.id = cb.bot_id
     where cb.conversation_id = p_conversation and (not named or mentions(p_body, b.name));
  return m;
end $$;
notify pgrst, 'reload schema';
