-- The admin PIN (Alex, 19/10): the panel on the phone (updates.example.invalid/bots/painel/) opens with a 6-digit
-- PIN or Face ID, never the e-mail and code. The PIN is checked here, by the admin-pin Edge Function, and only
-- its bcrypt hash is kept. A 6-digit PIN on the internet is safe only with a hard limit, so 5 wrong PINs in
-- total, from anywhere, lock it until the admin unlocks it in the panel on the Mac (which signs in by e-mail).

create extension if not exists pgcrypto;

create table if not exists public.admin_pin (
  id int primary key default 1 check (id = 1),           -- one PIN, the admin's
  user_id uuid not null references auth.users(id) on delete cascade,   -- whose session the PIN opens
  pin_hash text not null,
  failures int not null default 0,
  locked boolean not null default false,
  last_failure_at timestamptz,
  updated_at timestamptz not null default now()
);
-- Nobody reads or writes it directly: no policies, no grants. Only the functions below touch it.
alter table public.admin_pin enable row level security;
revoke all on public.admin_pin from public, anon, authenticated;

-- 000000, 111111…, 123456 and 654321 are the first a stranger would try.
create or replace function public.admin_pin_weak(pin text) returns boolean language sql immutable as $$
  select pin !~ '^[0-9]{6}$' or pin ~ '^(.)\1{5}$' or pin in ('123456', '654321', '012345', '543210', '123123', '121212');
$$;

-- The admin sets or changes the PIN (signed in, in the panel). It also unlocks it.
create or replace function public.admin_set_pin(pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  if public.admin_pin_weak(pin) then raise exception 'PIN fraco: use 6 dígitos que não sejam repetidos nem em sequência' using errcode = '22023'; end if;
  insert into admin_pin (id, user_id, pin_hash) values (1, auth.uid(), crypt(pin, gen_salt('bf', 10)))
  on conflict (id) do update set user_id = excluded.user_id, pin_hash = excluded.pin_hash, failures = 0, locked = false, last_failure_at = null, updated_at = now();
end $$;

-- What the panel on the Mac shows: is there a PIN, is it locked, how many wrong tries.
create or replace function public.admin_pin_status() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  return (select json_build_object('set', count(*) > 0, 'locked', coalesce(bool_or(locked), false), 'failures', coalesce(max(failures), 0),
    'last_failure_at', max(last_failure_at), 'updated_at', max(updated_at)) from admin_pin);
end $$;

create or replace function public.admin_pin_unlock() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'só o admin' using errcode = '42501'; end if;
  update admin_pin set failures = 0, locked = false, last_failure_at = null where id = 1;
end $$;

-- Only for the admin-pin function (secret key): checks the PIN and counts the misses. On 'ok' it also says
-- whose session to open, and only if that account is still an admin.
create or replace function public.admin_pin_check(pin text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare r admin_pin%rowtype; email text;
begin
  select * into r from admin_pin where id = 1 for update;
  if not found then return json_build_object('result', 'unset'); end if;
  if r.locked then return json_build_object('result', 'locked'); end if;
  if pin ~ '^[0-9]{6}$' and r.pin_hash = crypt(pin, r.pin_hash) then
    select u.email into email from auth.users u join access_admins a on lower(a.email) = lower(u.email) where u.id = r.user_id;
    if email is null then return json_build_object('result', 'unset'); end if;
    update admin_pin set failures = 0 where id = 1;
    return json_build_object('result', 'ok', 'email', email);
  end if;
  update admin_pin set failures = failures + 1, locked = failures + 1 >= 5, last_failure_at = now() where id = 1;
  return json_build_object('result', case when r.failures + 1 >= 5 then 'locked' else 'wrong' end, 'left', greatest(0, 5 - (r.failures + 1)));
end $$;

revoke all on function public.admin_set_pin(text), public.admin_pin_status(), public.admin_pin_unlock(), public.admin_pin_check(text) from public, anon, authenticated;
grant execute on function public.admin_set_pin(text), public.admin_pin_status(), public.admin_pin_unlock() to authenticated;
-- service_role always exists on Supabase; botd's test database (PGlite) doesn't have it.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.admin_pin_check(text) to service_role; end if;
end $$;
