-- Versões mínimas de bots, runs e routines (só as colunas que as funções do painel leem), para testar a
-- migração 34 num Postgres descartável. Ver admin_panel_test.sql.
create table if not exists public.bots (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), name text not null default 'Bot', created_at timestamptz not null default now());
create table if not exists public.runs (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), bot_id uuid references public.bots(id), input_tokens int not null default 0, output_tokens int not null default 0, cost_microusd bigint not null default 0, created_at timestamptz not null default now());
create table if not exists public.routines (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), enabled boolean not null default true);
