-- The admin's own notes (Alex, 19/10): the panel's "Notas" tab, for bugs, tasks and ideas with a checklist,
-- the same on the Mac and on the phone. Only the admin reads and writes them, and only their own.

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '' check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 20000),
  tag text not null default 'nota' check (tag in ('bug', 'tarefa', 'ideia', 'nota')),
  -- The checklist: [{"id": "...", "text": "...", "done": false}, ...]
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 200 and pg_column_size(items) <= 100000),
  done boolean not null default false,               -- resolved / finished
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists admin_notes_recent on public.admin_notes (user_id, done, updated_at desc);

alter table public.admin_notes enable row level security;
drop policy if exists notes_own on public.admin_notes;
create policy notes_own on public.admin_notes for all to authenticated
  using (public.is_admin() and user_id = auth.uid()) with check (public.is_admin() and user_id = auth.uid());
revoke all on public.admin_notes from anon;
grant select, insert, update, delete on public.admin_notes to authenticated;

create or replace function public.admin_notes_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists admin_notes_touch on public.admin_notes;
create trigger admin_notes_touch before update on public.admin_notes for each row execute function public.admin_notes_touch();
