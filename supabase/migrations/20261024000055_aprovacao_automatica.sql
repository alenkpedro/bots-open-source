-- Aprovação automática até N pessoas (Alex, 24/10): uma conta nova entra sozinha enquanto o Bots tiver menos
-- de N pessoas aprovadas; da N+1 em diante, volta a esperar o admin ou um moderador, como antes. N mora numa
-- linha de access_config, para mudar sem migração:  update public.access_config set auto_approve_until = 200;
-- (0 desliga: todo mundo volta a esperar.)
--
-- A contagem: só contas com status 'approved' em access (pendentes e recusadas não contam), e uma pessoa com
-- duas contas no mesmo e-mail conta uma vez. Só entra sozinha uma conta com o e-mail confirmado (Google e
-- Apple já chegam confirmados; e-mail e senha ou código, quando confirma): um cadastro com e-mail inventado não
-- ocupa vaga. Quem já está esperando hoje continua esperando (só entra sozinho se confirmar o e-mail depois
-- desta migração e houver vaga); quem foi recusado não volta sozinho.
-- Duas contas confirmando no mesmo instante passam uma de cada vez (trava da transação), então não passa de N.

create table if not exists public.access_config (
  id boolean primary key default true check (id),
  auto_approve_until int not null default 100 check (auto_approve_until >= 0)
);
insert into public.access_config (id, auto_approve_until) values (true, 100) on conflict (id) do nothing;
alter table public.access_config enable row level security;
revoke all on public.access_config from public, anon, authenticated;

-- Quem entrou sozinho fica marcado (o painel e uma consulta conseguem separar).
alter table public.access add column if not exists auto_approved boolean not null default false;

-- Pessoas aprovadas, sem repetir e-mail.
create or replace function public.approved_people() returns bigint language sql stable security definer set search_path = public as $$
  select count(distinct coalesce(lower(email), user_id::text)) from access where status = 'approved';
$$;
revoke all on function public.approved_people() from public, anon, authenticated;

-- Aprova sozinha a conta, se ainda está esperando sem decisão, tem o e-mail confirmado e há vaga.
create or replace function public.auto_approve_access(person uuid) returns void
language plpgsql security definer set search_path = public as $$
declare lim int;
begin
  if not exists (select 1 from auth.users where id = person and email_confirmed_at is not null) then return; end if;
  -- Uma de cada vez: a contagem e a aprovação não se cruzam com outra conta confirmando ao mesmo tempo.
  perform pg_advisory_xact_lock(hashtext('bots.auto_approve_access'));
  select auto_approve_until into lim from access_config where id;
  if coalesce(lim, 0) <= 0 or public.approved_people() >= lim then return; end if;
  update access set status = 'approved', decided_at = now(), auto_approved = true
  where user_id = person and status = 'pending' and decided_at is null;
end $$;
revoke all on function public.auto_approve_access(uuid) from public, anon, authenticated;

-- Conta nova: pede acesso (como antes) e já tenta entrar sozinha.
create or replace function public.request_access() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into access (user_id, email, name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'user_name'))
  on conflict (user_id) do nothing;
  perform public.auto_approve_access(new.id);
  return new;
end $$;

-- E-mail confirmado depois do cadastro (e-mail e senha, código): tenta de novo nessa hora.
create or replace function public.access_on_confirm() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then perform public.auto_approve_access(new.id); end if;
  return new;
end $$;
drop trigger if exists on_auth_user_confirmed_access on auth.users;
create trigger on_auth_user_confirmed_access after update of email_confirmed_at on auth.users
  for each row execute function public.access_on_confirm();
