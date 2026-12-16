-- Skills a Bot saves from a task it did ("/slug" in the composer runs it again).
-- bot_id: the Bot that learned it (null = any of your Bots). Live in the apps.
alter table skills add column if not exists bot_id uuid references bots(id) on delete cascade;
create index if not exists skills_bot on skills (bot_id);
do $$ begin
  alter publication supabase_realtime add table skills;
exception when duplicate_object then null; end $$;
