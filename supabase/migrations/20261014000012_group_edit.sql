-- Migration 0012: a group can be renamed, and Bots can join or leave it later.
-- Still 2 to 6 of your own Bots. Joining and leaving leave a line in the group's chat.

create or replace function rename_group(p_conversation uuid, p_title text)
returns void language plpgsql security invoker set search_path = public as $$
begin
  update conversations set title = nullif(left(trim(coalesce(p_title, '')), 80), ''), updated_at = now()
   where id = p_conversation and kind = 'group' and user_id = auth.uid();
  if not found then raise exception 'not your group'; end if;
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
  if n >= 6 then raise exception 'a group has 2 to 6 of your Bots'; end if;
  insert into conversation_bots (conversation_id, bot_id, user_id) values (p_conversation, p_bot, auth.uid());
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
    values (auth.uid(), p_conversation, 'system', 'status', who || ' entrou no grupo', jsonb_build_object('member', p_bot, 'joined', true));
end $$;

create or replace function remove_group_member(p_conversation uuid, p_bot uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare n int; who text;
begin
  perform 1 from conversations where id = p_conversation and kind = 'group' and user_id = auth.uid();
  if not found then raise exception 'not your group'; end if;
  select count(*) into n from conversation_bots where conversation_id = p_conversation;
  if n <= 2 then raise exception 'a group has 2 to 6 of your Bots'; end if;
  select name into who from bots where id = p_bot;
  delete from conversation_bots where conversation_id = p_conversation and bot_id = p_bot;
  if not found then return; end if;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
    values (auth.uid(), p_conversation, 'system', 'status', coalesce(who, 'Um Bot') || ' saiu do grupo', jsonb_build_object('member', p_bot, 'joined', false));
end $$;
