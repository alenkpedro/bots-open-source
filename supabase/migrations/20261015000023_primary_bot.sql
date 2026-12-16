-- The main Bot (the star in the sidebar): the first one you talk to, the one the others can turn
-- to, and the default where a Bot has to be picked for you. It can't be deleted, only replaced by
-- another (the app hides "Excluir" for it). The oldest Bot is the main one until you choose.
alter table user_settings add column if not exists primary_bot_id uuid references bots(id) on delete set null;

update user_settings s set primary_bot_id = (
  select b.id from bots b where b.user_id = s.user_id order by b.created_at limit 1
) where s.primary_bot_id is null;

-- A new Bot becomes the main one when there isn't one yet (the first Bot of a new account).
create or replace function bots_set_primary() returns trigger language plpgsql security invoker
set search_path = public as $$
begin
  update public.user_settings set primary_bot_id = new.id where user_id = new.user_id and primary_bot_id is null;
  return new;
end $$;
drop trigger if exists bots_set_primary on bots;
create trigger bots_set_primary after insert on bots for each row execute function bots_set_primary();

notify pgrst, 'reload schema';
