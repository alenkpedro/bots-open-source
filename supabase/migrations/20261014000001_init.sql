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
