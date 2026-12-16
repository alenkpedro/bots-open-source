-- Migration 0007: reactions on messages, and memory visible to the apps in real time.
-- A reaction is a lightweight acknowledgement (the Bot reacts when it starts on your request;
-- you can react to its messages). It never carries an instruction.

create table reactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null references messages(id) on delete cascade,
  by_kind text not null check (by_kind in ('user','bot')),
  by_bot_id uuid references bots(id) on delete cascade,
  emoji text not null check (length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  constraint reaction_author check ((by_kind = 'bot') = (by_bot_id is not null))
);
create unique index reactions_once on reactions (message_id, by_kind, coalesce(by_bot_id, '00000000-0000-0000-0000-000000000000'::uuid), emoji);
create index on reactions (user_id);
create index on reactions (by_bot_id);

alter table reactions enable row level security;
create policy owner_read on reactions for select using (user_id = auth.uid());
create policy owner_delete on reactions for delete using (user_id = auth.uid());
create policy owner_insert on reactions for insert with check (user_id = auth.uid() and mine('messages', message_id) and mine('bots', by_bot_id));

-- Memory: a short line each; the apps list and edit it live.
alter table memories add constraint memory_length check (length(text) between 1 and 500);
alter publication supabase_realtime add table reactions, memories;
alter table reactions replica identity full;
alter table memories replica identity full;
