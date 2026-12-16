-- Access by approval: a new account waits until the owner approves it. Until then the database
-- gives it nothing (a restrictive policy on every table with a user_id), so passing the app along
-- doesn't let anyone else use it. Everyone already signed up is approved.

create table if not exists public.access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);

-- Who decides (by e-mail, so it survives a new account with the same address).
create table if not exists public.access_admins (email text primary key);
-- O admin não vem semeado aqui: quem hospeda põe o próprio e-mail em access_admins (deploy/independente/README.md).

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from access_admins a join auth.users u on lower(u.email) = lower(a.email) where u.id = auth.uid());
$$;

create or replace function public.is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from access where user_id = auth.uid() and status = 'approved');
$$;

-- Every new account asks for access.
create or replace function public.request_access() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into access (user_id, email, name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'user_name'))
  on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_request_access on auth.users;
create trigger on_auth_user_request_access after insert on auth.users for each row execute function public.request_access();

-- Everyone who's already here keeps using it.
insert into public.access (user_id, email, status, decided_at)
select id, email, 'approved', now() from auth.users
on conflict (user_id) do nothing;

-- The access list: you see your own row; the admin sees and decides all of them.
alter table public.access enable row level security;
alter table public.access_admins enable row level security;
drop policy if exists access_own on public.access;
create policy access_own on public.access for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists access_decide on public.access;
create policy access_decide on public.access for update using (public.is_admin()) with check (public.is_admin());

-- Nothing for an account that isn't approved: on top of "only your own rows", on every table.
do $$ declare t text; begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'user_id' and c.table_name not in ('access')
  loop
    execute format('drop policy if exists approved_only on public.%I', t);
    execute format('create policy approved_only on public.%I as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved())', t);
  end loop;
end $$;
