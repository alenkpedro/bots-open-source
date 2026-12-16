-- Migration 0004 (BUG-008): deleting a Bot failed.
-- messages.author_bot_id is "on delete set null", but the bot_author check required every bot
-- message to keep an author, and the Bot's direct conversation (which has no FK to the Bot)
-- was left behind. Now: the direct conversation goes with the Bot; bot messages that must
-- survive (group chats, later) may lose their author.

alter table messages drop constraint bot_author;
alter table messages add constraint bot_author check (author_kind = 'bot' or author_bot_id is null);

-- Fully qualified + fixed search_path: it also runs inside delete_my_account (search_path = '').
create or replace function delete_direct_conversations() returns trigger language plpgsql security invoker
set search_path = public as $$
begin
  delete from public.conversations c
   where c.kind = 'direct'
     and c.id in (select conversation_id from public.conversation_bots where bot_id = old.id);
  return old;
end $$;

create trigger bots_delete_direct_conversations before delete on bots
  for each row execute function delete_direct_conversations();
