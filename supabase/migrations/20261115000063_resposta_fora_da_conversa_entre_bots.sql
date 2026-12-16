-- A card a Bot showed in its thread with another Bot (kind 'pair', read-only for the user) couldn't be answered:
-- answering wrote the user's message there and the trigger refused it ("Criar o time" failed with "Essa conversa é
-- entre dois Bots", Alex 15/11). The answer and the Bot's turn go to that Bot's own chat with the user instead.
-- (botd now shows such cards there from the start: botd/src/card-home.ts.)
create or replace function answer_question(p_question uuid, p_answer text)
returns messages language plpgsql security invoker as $$
declare q questions; conv uuid; m messages; own uuid;
begin
  update questions set status = 'answered',
         answer = case when p_answer like 'e1:%' then p_answer else left(trim(p_answer), 2000) end, answered_at = now()
    where id = p_question and status = 'open' returning * into q;
  if not found then raise exception 'question not found or already closed' using errcode = 'P0002'; end if;
  select conversation_id into conv from messages where id = q.message_id;
  if exists (select 1 from conversations where id = conv and kind = 'pair') then
    select c.id into own from conversations c
      join conversation_bots cb on cb.conversation_id = c.id
     where c.kind = 'direct' and cb.bot_id = q.bot_id
       and (select count(*) from conversation_bots x where x.conversation_id = c.id) = 1
     limit 1;
    if own is not null then conv := own; end if;
  end if;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
    values (auth.uid(), conv, 'user', 'text', q.answer, jsonb_build_object('answers_question_id', q.id)) returning * into m;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id) values (auth.uid(), q.bot_id, conv, m.id);
  return m;
end $$;
notify pgrst, 'reload schema';
