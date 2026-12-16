-- Folders (a group marked folder in its sealed `team`): made with one Bot (the one you held),
-- and they can empty out ("Nenhuma conversa"). Groups keep their 2-Bot minimum; these two are
-- only called for folders, and a folder isn't a chat, so moving a Bot leaves no status line.

create or replace function create_folder(p_title text, p_bot_ids uuid[])
returns uuid language plpgsql security invoker set search_path = public as $$
declare c uuid; wanted int; mine int;
begin
  select count(distinct x) into wanted from unnest(coalesce(p_bot_ids, '{}')) x;
  select count(*) into mine from bots where id = any(coalesce(p_bot_ids, '{}')) and user_id = auth.uid();
  if wanted > 50 or mine <> wanted then
    raise exception 'a folder has up to 50 of your Bots';
  end if;
  insert into conversations (user_id, kind, title, last_message_at)
    values (auth.uid(), 'group', e2e_clip(p_title, 80), now()) returning id into c;
  insert into conversation_bots (conversation_id, bot_id, user_id)
    select c, x, auth.uid() from (select distinct unnest(coalesce(p_bot_ids, '{}')) x) s;
  return c;
end $$;

create or replace function remove_folder_member(p_conversation uuid, p_bot uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  perform 1 from conversations where id = p_conversation and kind = 'group' and user_id = auth.uid();
  if not found then raise exception 'not your folder'; end if;
  delete from conversation_bots where conversation_id = p_conversation and bot_id = p_bot;
end $$;
