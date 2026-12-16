-- O que admin_live (migração 59) lê e os esqueletos do painel ainda não têm. Ver admin_live_test.sql.
alter table public.runs add column if not exists started_at timestamptz, add column if not exists finished_at timestamptz;
create table if not exists public.routine_runs (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), status text not null default 'done', is_test boolean not null default false, created_at timestamptz not null default now());
