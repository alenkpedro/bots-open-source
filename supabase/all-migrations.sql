-- All migrations in one file, for pasting into the Supabase SQL Editor (Run once).
-- Generated from supabase/migrations/. It also records them in _migrations, so 'npm run db:migrate' later skips them.

begin;

-- Migration 0001: initial schema for the Bot clone (personal use). Supabase Postgres.
-- Source of truth for the database; replica/schema.sql is a copy for reading. Access: Row Level Security, owner = auth.uid().
-- The agent daemon (botd) on the Mac signs in as the SAME user (no service key on the device),
-- so every policy below covers it too.
-- Times are timestamptz (UTC). The time zone per routine/user lives in text columns (IANA, e.g. 'America/Sao_Paulo').

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;   -- search (S10)

-- updated_at helper
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ───────────────────────── user settings (S12) ─────────────────────────
create table user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  timezone text not null default 'America/Sao_Paulo',
  theme text not null default 'system' check (theme in ('system','light','dark')),
  language text not null default 'system',
  default_model text not null default 'auto',                 -- 'auto' or provider/model
  local_execution text not null default 'always_ask'
    check (local_execution in ('always_ask','auto_review','off')),
  onboarding_done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ───────────────────────── computer (S05, S06, S12b) ─────────────────────────
-- 1 per user in v1 (the user's Mac, or a local VM later).
create table computers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,                                   -- "Alex.local"
  kind text not null default 'host' check (kind in ('host','vm','cloud')),
  status text not null default 'asleep'
    check (status in ('asleep','waking','awake','busy','offline','error')),
  last_seen_at timestamptz,
  daemon_version text,
  snapshot_ref text,                                    -- VM snapshot (kind='vm')
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index computers_one_per_user on computers (user_id) where kind <> 'cloud';

-- ───────────────────────── bots (S02, S05, S07) ─────────────────────────
create table bots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  label text,
  description text not null default '',                 -- the "job": goal, tools, approval boundary
  avatar_seed text not null default encode(gen_random_bytes(6),'hex'),
  avatar_url text,
  accent_color text,                                    -- hex, derived from the avatar
  model text,                                           -- null = user_settings.default_model
  pinned boolean not null default false,
  hidden boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on bots (user_id, hidden, pinned desc, sort_order);

-- ───────────────────────── conversations (S02, S03, S11) ─────────────────────────
create table conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('direct','group')),
  title text,                                           -- groups only; direct uses the bot's name
  last_message_at timestamptz,
  last_read_at timestamptz,                             -- unread = last_message_at > last_read_at
  draft text not null default '',                       -- per-conversation draft
  pinned boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on conversations (user_id, hidden, last_message_at desc);

create table conversation_bots (
  conversation_id uuid not null references conversations(id) on delete cascade,
  bot_id uuid not null references bots(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (conversation_id, bot_id)
);
create index on conversation_bots (bot_id);
create index on conversation_bots (user_id);
-- a direct conversation has exactly 1 bot: enforced in the create_bot RPC; groups 2–6: in create_group.

-- ───────────────────────── messages (S04) ─────────────────────────
create table messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  author_kind text not null check (author_kind in ('user','bot','system')),
  author_bot_id uuid references bots(id) on delete set null,
  kind text not null default 'text'
    check (kind in ('text','file','voice','question','approval','draft','handoff','routine_result','status','connector_card')),
  body text not null default '',                        -- markdown
  payload jsonb not null default '{}',                  -- citations, attachments, etc.
  status text not null default 'done' check (status in ('pending','streaming','done','error')),
  thread_parent_id uuid references messages(id) on delete cascade,
  client_id text,                                       -- idempotency from the app
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bot_author check ((author_kind = 'bot') = (author_bot_id is not null))
);
create index on messages (conversation_id, created_at);
create index on messages (user_id, created_at desc);
create index on messages (author_bot_id);
create index on messages (thread_parent_id);
create unique index messages_client_id on messages (user_id, client_id) where client_id is not null;
create index messages_body_trgm on messages using gin (body gin_trgm_ops);

-- QuestionCard (S04): options A–D + a free answer
create table questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null unique references messages(id) on delete cascade,
  bot_id uuid not null references bots(id) on delete cascade,
  prompt text not null,
  options jsonb not null default '[]',                  -- ["Wren","Jojo","Nova"]
  allow_custom boolean not null default true,
  answer text,
  status text not null default 'open' check (status in ('open','answered','dismissed')),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index on questions (user_id, status);
create index on questions (bot_id);

-- Approvals and drafts (S13). Waiting runs resume when status changes.
create table approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null unique references messages(id) on delete cascade,
  bot_id uuid not null references bots(id) on delete cascade,
  run_id uuid,                                          -- FK added below
  kind text not null check (kind in ('local_exec','shell','email_draft','slack_draft','step','login_handoff')),
  summary text not null,
  payload jsonb not null default '{}',                  -- command, draft body, recipient…
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','expired','edited')),
  decided_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index on approvals (user_id, status);
create index on approvals (bot_id);

-- ───────────────────────── agent runs (the agent loop) ─────────────────────────
create table runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id uuid not null references bots(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  trigger_message_id uuid references messages(id) on delete set null,
  routine_id uuid,                                      -- FK added below
  model text not null default 'auto',
  intro boolean not null default false,                 -- the Bot's first run: introduce itself, ask its name
  status text not null default 'queued'
    check (status in ('queued','running','waiting_user','done','error','cancelled')),
  claimed_by uuid references computers(id) on delete set null,
  claimed_at timestamptz,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_microusd bigint not null default 0,              -- money: integer micro-dollars
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index on runs (user_id, status, created_at);
create index on runs (bot_id, created_at desc);
create index on runs (conversation_id);
create index on runs (trigger_message_id);
-- one active run per bot at a time ("one computer-use task per Bot screen")
create unique index one_active_run_per_bot on runs (bot_id) where status in ('running','waiting_user');

create table run_steps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid not null references runs(id) on delete cascade,
  seq int not null,
  kind text not null check (kind in ('model','tool_call','tool_result','screenshot','note')),
  tool text,                                            -- shell, browser, computer, web_search…
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (run_id, seq)
);
create index on run_steps (user_id);

alter table approvals add constraint approvals_run_fk foreign key (run_id) references runs(id) on delete set null;
create index on approvals (run_id);

-- ───────────────────────── files / Library (S05) ─────────────────────────
create table files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id uuid references bots(id) on delete set null,
  conversation_id uuid references conversations(id) on delete set null,
  message_id uuid references messages(id) on delete set null,
  origin text not null check (origin in ('user_upload','bot_output')),
  name text not null,
  mime text not null,
  size_bytes bigint not null check (size_bytes between 0 and 157286400),  -- 150 MB
  storage_path text,                                    -- Supabase Storage: files/{user_id}/{id} (null while only on the Mac)
  local_path text,                                      -- path on the computer, if any
  created_at timestamptz not null default now()
);
create index on files (user_id, created_at desc);
create index on files (bot_id, created_at desc);
create index on files (conversation_id);
create index on files (message_id);

-- ───────────────────────── memory ─────────────────────────
create table memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id uuid not null references bots(id) on delete cascade,
  kind text not null check (kind in ('preference','fact','summary')),
  text text not null,
  source_run_id uuid references runs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on memories (bot_id, kind);
create index on memories (user_id);
create index on memories (source_run_id);

-- ───────────────────────── skills (v3) ─────────────────────────
create table skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  slug text not null,                                   -- "/slug" in the composer
  when_to_use text not null default '',
  instructions text not null,                           -- markdown
  status text not null default 'draft' check (status in ('draft','active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, slug)
);
create table bot_skills (
  bot_id uuid not null references bots(id) on delete cascade,
  skill_id uuid not null references skills(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (bot_id, skill_id)
);
create index on bot_skills (skill_id);
create index on bot_skills (user_id);

-- ───────────────────────── routines (S08, v3) ─────────────────────────
create table routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id uuid not null references bots(id) on delete cascade,  -- deleting a Bot deletes its routines
  name text not null,
  cron text not null,                                   -- 5 fields; min interval checked in the daemon
  timezone text not null,
  instructions text not null,
  enabled boolean not null default true,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on routines (bot_id);
create index on routines (user_id, enabled, next_run_at);

create table routine_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  routine_id uuid not null references routines(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  scheduled_for timestamptz not null,
  is_test boolean not null default false,
  status text not null default 'queued' check (status in ('queued','running','done','error','skipped')),
  summary text,
  created_at timestamptz not null default now(),
  unique (routine_id, scheduled_for, is_test)           -- idempotent: never twice for the same slot
);
create index on routine_runs (routine_id, created_at desc);
create index on routine_runs (user_id);
create index on routine_runs (run_id);

alter table runs add constraint runs_routine_fk foreign key (routine_id) references routines(id) on delete set null;
create index on runs (routine_id);

-- max 50 routines per Bot
create or replace function check_routine_limit() returns trigger language plpgsql as $$
begin
  if (select count(*) from routines where bot_id = new.bot_id) >= 50 then
    raise exception 'routine limit reached (50 per bot)';
  end if;
  return new;
end $$;
create trigger routines_limit before insert on routines for each row execute function check_routine_limit();

-- keep only the last 20 runs per routine
create or replace function trim_routine_runs() returns trigger language plpgsql as $$
begin
  delete from routine_runs where routine_id = new.routine_id and id not in (
    select id from routine_runs where routine_id = new.routine_id order by created_at desc limit 20);
  return null;
end $$;
create trigger routine_runs_trim after insert on routine_runs for each row execute function trim_routine_runs();

-- ───────────────────────── connectors (S09, v3) ─────────────────────────
-- Secrets (OAuth tokens, API keys) live in the Mac's Keychain, never here.
create table connectors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('mcp','oauth','builtin')),
  provider text not null,                               -- 'notion', 'gmail', 'custom'
  display_name text not null,
  url text,                                             -- MCP server URL
  keychain_ref text,                                    -- Keychain item name
  status text not null default 'connected' check (status in ('connected','needs_auth','error','disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on connectors (user_id);

-- ───────────────────────── devices / push (v2) ─────────────────────────
create table devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('macos','ios')),
  apns_token text,
  notify_results boolean not null default true,
  notify_questions boolean not null default true,
  notify_approvals boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, apns_token)
);
create index on devices (user_id);

-- ───────────────────────── updated_at triggers ─────────────────────────
do $$ declare t text; begin
  foreach t in array array['user_settings','computers','bots','conversations','messages','memories','skills','routines','connectors']
  loop execute format('create trigger %I_updated before update on %I for each row execute function set_updated_at()', t, t); end loop;
end $$;

-- new message bumps the conversation
create or replace function bump_conversation() returns trigger language plpgsql as $$
begin
  update conversations set last_message_at = new.created_at where id = new.conversation_id;
  return null;
end $$;
create trigger messages_bump after insert on messages for each row execute function bump_conversation();

-- ───────────────────────── RLS: owner only ─────────────────────────
do $$ declare t text; begin
  foreach t in array array['user_settings','computers','bots','conversations','conversation_bots','messages','questions',
    'approvals','runs','run_steps','files','memories','skills','bot_skills','routines','routine_runs','connectors','devices']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy owner_all on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- ───────────────────────── RPCs ─────────────────────────
-- Create a Bot + its direct conversation + its first system message, atomically (F01).
create or replace function create_bot(p_name text default 'Novo Bot', p_description text default '')
returns uuid language plpgsql security invoker as $$
declare b uuid; c uuid;
begin
  insert into bots (user_id, name, description) values (auth.uid(), p_name, p_description) returning id into b;
  insert into conversations (user_id, kind) values (auth.uid(), 'direct') returning id into c;
  insert into conversation_bots values (c, b, auth.uid());
  -- queues the introduction run (the Bot asks for its name, F00)
  insert into runs (user_id, bot_id, conversation_id, model, intro)
    values (auth.uid(), b, c, coalesce((select default_model from user_settings where user_id = auth.uid()), 'auto'), true);
  return b;
end $$;

-- The daemon claims the next queued run (no two computers take the same one).
create or replace function claim_run(p_computer uuid) returns runs language sql security invoker as $$
  update runs set status = 'running', claimed_by = p_computer, claimed_at = now(), started_at = now()
  where id = (
    select r.id from runs r
    where r.user_id = auth.uid() and r.status = 'queued'
      and not exists (select 1 from runs a where a.bot_id = r.bot_id and a.status in ('running','waiting_user'))
    order by r.created_at
    for update skip locked limit 1)
  returning *;
$$;

-- Send a message and queue a run for every Bot in the conversation (F02). Idempotent on client_id.
create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null)
returns messages language plpgsql security invoker as $$
declare m messages;
begin
  if length(trim(p_body)) = 0 then raise exception 'message is empty'; end if;
  if p_client_id is not null then
    select * into m from messages where user_id = auth.uid() and client_id = p_client_id;
    if found then return m; end if;
  end if;
  insert into messages (user_id, conversation_id, author_kind, kind, body, client_id)
    values (auth.uid(), p_conversation, 'user', 'text', left(p_body, 20000), p_client_id) returning * into m;
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select auth.uid(), cb.bot_id, p_conversation, m.id from conversation_bots cb where cb.conversation_id = p_conversation;
  return m;
end $$;

-- Answer a QuestionCard: closes it, posts the answer as the user's message, wakes the Bot. Atomic.
create or replace function answer_question(p_question uuid, p_answer text)
returns messages language plpgsql security invoker as $$
declare q questions; conv uuid; m messages;
begin
  update questions set status = 'answered', answer = left(trim(p_answer), 2000), answered_at = now()
    where id = p_question and status = 'open' returning * into q;
  if not found then raise exception 'question not found or already closed' using errcode = 'P0002'; end if;
  select conversation_id into conv from messages where id = q.message_id;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
    values (auth.uid(), conv, 'user', 'text', q.answer, jsonb_build_object('answers_question_id', q.id)) returning * into m;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id) values (auth.uid(), q.bot_id, conv, m.id);
  return m;
end $$;

-- Account deletion (Apple requires it for apps with sign-up). Everything cascades from auth.users.
create or replace function delete_my_account() returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
revoke all on function delete_my_account() from public, anon;
grant execute on function delete_my_account() to authenticated;

-- Realtime: the apps listen for these tables.
alter publication supabase_realtime add table messages, questions, approvals, runs, conversations, conversation_bots, bots, computers, files;
-- Realtime UPDATE/DELETE events need the full old row to pass RLS checks.
alter table messages replica identity full;
alter table runs replica identity full;
alter table approvals replica identity full;
alter table questions replica identity full;

-- Migration 0002: a row may only point at parent rows its owner can see.
-- 0001's policies check user_id = auth.uid() only, so user B could insert a row with their
-- own user_id that references user A's conversation or Bot. Under RLS a SELECT only returns
-- the caller's rows, so "exists (select 1 from parent where id = fk)" proves ownership.

create or replace function mine(p_table regclass, p_id uuid) returns boolean
language plpgsql stable security invoker as $$
declare found_it boolean;
begin
  if p_id is null then return true; end if;
  execute format('select exists (select 1 from %s where id = $1)', p_table) into found_it using p_id;
  return found_it;
end $$;

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('conversation_bots', 'mine(''conversations'', conversation_id) and mine(''bots'', bot_id)'),
      ('messages',          'mine(''conversations'', conversation_id) and mine(''bots'', author_bot_id) and mine(''messages'', thread_parent_id)'),
      ('questions',         'mine(''messages'', message_id) and mine(''bots'', bot_id)'),
      ('approvals',         'mine(''messages'', message_id) and mine(''bots'', bot_id) and mine(''runs'', run_id)'),
      ('runs',              'mine(''bots'', bot_id) and mine(''conversations'', conversation_id) and mine(''messages'', trigger_message_id) and mine(''routines'', routine_id) and mine(''computers'', claimed_by)'),
      ('run_steps',         'mine(''runs'', run_id)'),
      ('files',             'mine(''bots'', bot_id) and mine(''conversations'', conversation_id) and mine(''messages'', message_id)'),
      ('memories',          'mine(''bots'', bot_id) and mine(''runs'', source_run_id)'),
      ('bot_skills',        'mine(''bots'', bot_id) and mine(''skills'', skill_id)'),
      ('routines',          'mine(''bots'', bot_id)'),
      ('routine_runs',      'mine(''routines'', routine_id) and mine(''runs'', run_id)')
    ) as t(tbl, parents)
  loop
    execute format('drop policy owner_all on %I', spec.tbl);
    execute format('create policy owner_read on %I for select using (user_id = auth.uid())', spec.tbl);
    execute format('create policy owner_delete on %I for delete using (user_id = auth.uid())', spec.tbl);
    execute format('create policy owner_insert on %I for insert with check (user_id = auth.uid() and %s)', spec.tbl, spec.parents);
    execute format('create policy owner_update on %I for update using (user_id = auth.uid()) with check (user_id = auth.uid() and %s)', spec.tbl, spec.parents);
  end loop;
end $$;

-- Migration 0003: botd reports which model it is using ("xai/grok-4.7", or "scripted" with no API key),
-- so the apps can say so without talking to botd directly.
alter table computers add column model text;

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

-- Migration 0005: engines (agent CLIs, local model servers) instead of API keys.
-- runs.engine / engine_session: which engine ran the turn and its session id, so the next
-- message continues the same CLI conversation. computers.engines: what this Mac can use,
-- reported by botd, shown in the app's engine picker.
alter table runs add column engine text;
alter table runs add column engine_session text;
create index on runs (conversation_id, engine) where engine_session is not null;
alter table computers add column engines jsonb not null default '[]';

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

-- Groups (S11): 2–6 of your Bots in one conversation, @mentions route messages.

-- "@Name" in a message (case-insensitive; "@Anabel" doesn't count as "@Ana").
create or replace function mentions(p_body text, p_name text)
returns boolean language sql immutable as $$
  select case
    when coalesce(p_name, '') = '' or strpos(lower(coalesce(p_body, '')), '@' || lower(p_name)) = 0 then false
    else substr(lower(p_body) || ' ', strpos(lower(p_body), '@' || lower(p_name)) + length(p_name) + 1, 1) !~ '[[:alnum:]_]'
  end
$$;

create or replace function create_group(p_title text, p_bot_ids uuid[])
returns uuid language plpgsql security invoker set search_path = public as $$
declare c uuid; wanted int; mine int;
begin
  select count(distinct x) into wanted from unnest(p_bot_ids) x;
  select count(*) into mine from bots where id = any(p_bot_ids) and user_id = auth.uid();
  if wanted < 2 or wanted > 6 or mine <> wanted then
    raise exception 'a group has 2 to 6 of your Bots';
  end if;
  insert into conversations (user_id, kind, title, last_message_at)
    values (auth.uid(), 'group', nullif(left(trim(coalesce(p_title, '')), 80), ''), now()) returning id into c;
  insert into conversation_bots (conversation_id, bot_id, user_id)
    select c, x, auth.uid() from (select distinct unnest(p_bot_ids) x) s;
  return c;
end $$;

-- send_message: in a group, a message that @mentions members wakes only them; otherwise all.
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
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload, client_id)
    values (auth.uid(), p_conversation, 'user', 'text', left(coalesce(p_body, ''), 20000), coalesce(p_payload, '{}'), p_client_id) returning * into m;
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

alter table conversation_bots replica identity full;

-- Migration 0009: files attached on the iPhone.
-- The iPhone can't reach the Bot's workspace on the Mac, so it uploads into a private bucket
-- ("uploads", one folder per user: {user_id}/...) and registers the file with its storage_path.
-- botd downloads it into the workspace before the Bot works on the message.

insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', false, 157286400)   -- 150 MB, same limit as the Mac
on conflict (id) do nothing;

drop policy if exists "uploads: own folder read" on storage.objects;
drop policy if exists "uploads: own folder write" on storage.objects;
drop policy if exists "uploads: own folder delete" on storage.objects;

create policy "uploads: own folder read" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads: own folder write" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads: own folder delete" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);

-- Migration 0010: routines go live.
-- The tables (routines, routine_runs, limits, history trimming) came with 0001; botd now runs
-- them. The apps follow them in real time, like the other tables.

alter publication supabase_realtime add table routines, routine_runs;

-- Migration 0011: your own auto-review rules (Settings → Computador).
-- Command prefixes: "allow" runs a plain command that starts with one; "ask" always asks.
alter table user_settings add column if not exists auto_review_rules jsonb not null default '{"allow": [], "ask": []}'
  check (jsonb_typeof(auto_review_rules) = 'object');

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

-- Migration 0013: connectors are MCP servers your Bots can use.
-- `config` says how to reach it, never the secret:
--   {"transport": "http", "url": "...", "secret": {"as": "header", "name": "Authorization", "prefix": "Bearer "}}
--   {"transport": "stdio", "command": "npx", "args": ["-y", "pkg"], "secret": {"as": "env", "name": "NOTION_TOKEN"}}
-- The secret itself stays on the Mac that runs the Bots (a 0600 file next to botd's session),
-- so it never reaches the database. `approval`: "ask" = every action gets a card, "free" = no card.

alter table connectors
  add column if not exists config jsonb not null default '{}' check (jsonb_typeof(config) = 'object'),
  add column if not exists approval text not null default 'ask' check (approval in ('ask', 'free')),
  add column if not exists catalog_id text;
alter table connectors alter column kind set default 'mcp';

alter publication supabase_realtime add table connectors;

-- Your profile: the name your Bots call you and your picture (a small data URL, like Bots' photos).
-- profile_done is false until you go through "Crie seu perfil" once.
alter table user_settings
  add column if not exists display_name text check (char_length(display_name) <= 60),
  add column if not exists avatar_url text check (char_length(avatar_url) <= 400000),
  add column if not exists avatar_seed text check (char_length(avatar_seed) <= 40),
  add column if not exists profile_done boolean not null default false;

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

-- The Bots' computer on the iPhone: botd sends the screen and receives your taps over a
-- Realtime channel "screen:<your id>". It must be private: whoever can send on it can click on
-- your Bots' computer. Only you (and botd, signed in as you) can read or write that topic.
-- The apps and botd open it with { private: true }.
drop policy if exists "screen: own topic read" on realtime.messages;
drop policy if exists "screen: own topic write" on realtime.messages;
create policy "screen: own topic read" on realtime.messages for select to authenticated
  using (realtime.topic() = 'screen:' || auth.uid()::text);
create policy "screen: own topic write" on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'screen:' || auth.uid()::text);

-- Skills a Bot saves from a task it did ("/slug" in the composer runs it again).
-- bot_id: the Bot that learned it (null = any of your Bots). Live in the apps.
alter table skills add column if not exists bot_id uuid references bots(id) on delete cascade;
create index if not exists skills_bot on skills (bot_id);
do $$ begin
  alter publication supabase_realtime add table skills;
exception when duplicate_object then null; end $$;

-- Pinned conversations, "Pausar todos os Bots", and two new message kinds:
-- 'chart' (a native chart from data) and 'widget' (a small interactive page, sandboxed).
alter table conversations add column if not exists pinned boolean not null default false;
alter table user_settings add column if not exists bots_paused boolean not null default false;
alter table messages drop constraint if exists messages_kind_check;
alter table messages add constraint messages_kind_check
  check (kind in ('text','file','voice','question','approval','draft','handoff','routine_result','status','connector_card','chart','widget'));

-- New columns: tell the API about them now (otherwise updates to them fail until it reloads).
notify pgrst, 'reload schema';

-- A connector can bring skills with it ("/revisar-pr" with GitHub). They go away with it.
alter table skills add column if not exists connector_id uuid references connectors(id) on delete cascade;
create index if not exists skills_connector on skills (connector_id);
notify pgrst, 'reload schema';

-- Routines that wake on an event (a GitHub webhook) instead of a schedule.
-- trigger: 'schedule' (cron) or 'github'; trigger_config: { repo, events[] };
-- hook_secret: what GitHub signs each delivery with (only you can read it).
-- The github-hook Edge Function checks the signature and adds a queued routine_runs row
-- with the event; botd runs it.
alter table routines add column if not exists trigger text not null default 'schedule';
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github'));
alter table routines add column if not exists trigger_config jsonb not null default '{}';
alter table routines add column if not exists hook_secret text not null default encode(gen_random_bytes(24), 'hex');
alter table routine_runs add column if not exists event jsonb;
notify pgrst, 'reload schema';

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

-- Routines woken by Slack (the slack-hook Edge Function), next to GitHub's.
-- trigger_config for Slack: { channel, events[], keywords[] }. hook_secret holds the Slack app's
-- Signing Secret, pasted by the user in the routine's card (it starts as a random value, so
-- nothing passes the check until then).
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github','slack'));
notify pgrst, 'reload schema';

create table if not exists public._migrations (name text primary key, applied_at timestamptz not null default now());
alter table public._migrations enable row level security;
insert into public._migrations (name) values ('20261014000001_init.sql'),('20261014000002_parent_ownership.sql'),('20261014000003_computer_model.sql'),('20261014000004_delete_bot.sql'),('20261014000005_engines.sql'),('20261014000006_attachments.sql'),('20261014000007_memory_reactions.sql'),('20261014000008_groups.sql'),('20261014000009_uploads.sql'),('20261014000010_routines_live.sql'),('20261014000011_review_rules.sql'),('20261014000012_group_edit.sql'),('20261014000013_connectors.sql'),('20261014000014_profile.sql'),('20261014000015_bot_pairs.sql'),('20261014000016_private_screen.sql'),('20261014000017_skills_per_bot.sql'),('20261015000018_details.sql'),('20261015000019_connector_skills.sql'),('20261015000020_event_routines.sql'),('20261015000021_threads.sql'),('20261015000022_slack_routines.sql') on conflict do nothing;

commit;
