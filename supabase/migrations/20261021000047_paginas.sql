-- Páginas vivas (Alex, 21/10/2026, como as do Grok Bot): relatórios, memos e dashboards que o Bot
-- escreve, você edita e uma rotina mantém atualizados.
--
-- pages: a versão atual de cada página. title, html e note vão selados quando a criptografia está
--   ligada (e2e.ts). changed: os blocos (data-b) que mudaram nesta versão, para as marcas verdes.
-- page_versions: o histórico, escrito só pelo gatilho a cada mudança de título ou texto.
--
-- Conflito sem botd no meio: o app salva com
--   update pages set html = …, updated_by_kind = 'user' where id = … and version = <a versão em que editou>
-- e nenhuma linha atualizada quer dizer que o Bot (ou outro aparelho) mudou antes: o app mostra o aviso.
-- O número da versão quem dá é o banco (version = antiga + 1), não quem escreve.

create table if not exists pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  bot_id uuid references bots(id) on delete set null,
  title text not null check (length(title) between 1 and 1000),
  html text not null default '' check (length(html) <= 600000),
  note text not null default '' check (length(note) <= 2000),
  version integer not null default 1,
  changed text[] not null default '{}',
  updated_by_kind text not null default 'bot' check (updated_by_kind in ('bot', 'user')),
  updated_by_bot_id uuid references bots(id) on delete set null,
  routine_id uuid references routines(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pages_conv on pages (conversation_id, updated_at);
create index if not exists pages_user on pages (user_id);

create table if not exists page_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  page_id uuid not null references pages(id) on delete cascade,
  version integer not null,
  title text not null,
  html text not null,
  note text not null default '',
  changed text[] not null default '{}',
  author_kind text not null check (author_kind in ('bot', 'user')),
  author_bot_id uuid references bots(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists page_versions_page on page_versions (page_id, version desc);
create index if not exists page_versions_user on page_versions (user_id);

-- A versão sobe sozinha quando o título ou o texto mudam; o resto (rotina, nota sozinha) não conta.
create or replace function pages_bump() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if new.html is distinct from old.html or new.title is distinct from old.title then
    new.version := old.version + 1;
    -- Edição do app: as marcas são do Bot, uma edição sua não marca nada.
    if new.updated_by_kind = 'user' then new.updated_by_bot_id := null; new.changed := '{}'; end if;
  else
    new.version := old.version;
  end if;
  return new;
end $$;
drop trigger if exists pages_bump on pages;
create trigger pages_bump before update on pages for each row execute function pages_bump();

-- security definer: o histórico não aceita escrita de ninguém além deste gatilho.
create or replace function pages_keep_version() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.version <> old.version then
    insert into page_versions (user_id, page_id, version, title, html, note, changed, author_kind, author_bot_id)
      values (new.user_id, new.id, new.version, new.title, new.html, new.note, new.changed, new.updated_by_kind, new.updated_by_bot_id);
  end if;
  return null;
end $$;
drop trigger if exists pages_keep_version on pages;
create trigger pages_keep_version after insert or update on pages for each row execute function pages_keep_version();

alter table pages enable row level security;
alter table page_versions enable row level security;
-- Como o team_items: uma página só aponta para conversas, Bots e rotinas suas.
drop policy if exists owner_read on pages;
drop policy if exists owner_delete on pages;
drop policy if exists owner_insert on pages;
drop policy if exists owner_update on pages;
create policy owner_read on pages for select using (user_id = auth.uid());
create policy owner_delete on pages for delete using (user_id = auth.uid());
create policy owner_insert on pages for insert with check (user_id = auth.uid()
  and mine('conversations', conversation_id) and mine('bots', bot_id) and mine('bots', updated_by_bot_id) and mine('routines', routine_id));
create policy owner_update on pages for update using (user_id = auth.uid()) with check (user_id = auth.uid()
  and mine('conversations', conversation_id) and mine('bots', bot_id) and mine('bots', updated_by_bot_id) and mine('routines', routine_id));
drop policy if exists approved_only on pages;
create policy approved_only on pages as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());

-- O histórico não aceita insert de ninguém (quem escreve é o gatilho). Update só para selar o que foi
-- escrito antes de ligar a criptografia (sealHistory no botd).
drop policy if exists owner_read on page_versions;
drop policy if exists owner_delete on page_versions;
drop policy if exists owner_update on page_versions;
create policy owner_read on page_versions for select using (user_id = auth.uid());
create policy owner_delete on page_versions for delete using (user_id = auth.uid());
create policy owner_update on page_versions for update using (user_id = auth.uid()) with check (user_id = auth.uid() and mine('pages', page_id));
drop policy if exists approved_only on page_versions;
create policy approved_only on page_versions as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());

do $$ begin
  alter publication supabase_realtime add table pages;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table page_versions;
exception when duplicate_object then null; end $$;
notify pgrst, 'reload schema';
