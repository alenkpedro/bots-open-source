-- Two Bots talking to each other get their own conversation, kind 'pair' (like the original:
-- a separate read-only thread). You read it, you can't write in it. Each Bot's own chat only
-- gets a line that opens it ("Enviou mensagem para…", "2 mensagens com…").
alter table conversations drop constraint if exists conversations_kind_check;
alter table conversations add constraint conversations_kind_check check (kind in ('direct', 'group', 'pair'));

-- A pair goes with either of its Bots, like the direct conversation.
create or replace function delete_direct_conversations() returns trigger language plpgsql security invoker
set search_path = public as $$
begin
  delete from public.conversations c
   where c.kind in ('direct', 'pair')
     and c.id in (select conversation_id from public.conversation_bots where bot_id = old.id);
  return old;
end $$;

-- Read-only for you: the apps hide the composer, and the database refuses too.
create or replace function refuse_user_in_pair() returns trigger language plpgsql security invoker
set search_path = public as $$
begin
  if new.author_kind = 'user' and exists (select 1 from public.conversations where id = new.conversation_id and kind = 'pair') then
    raise exception 'this conversation is between two Bots; it is read-only';
  end if;
  return new;
end $$;
drop trigger if exists messages_pair_read_only on messages;
create trigger messages_pair_read_only before insert on messages for each row execute function refuse_user_in_pair();
