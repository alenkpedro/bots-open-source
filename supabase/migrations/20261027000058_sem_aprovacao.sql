-- Sem trava de aprovação (Alex, 27/10): toda conta nova com e-mail confirmado entra sozinha, sem limite de
-- pessoas. Em cima da 55: auto_approve_until vazio (null) quer dizer "sem limite"; um número volta a limitar e
-- 0 volta a pôr todo mundo para esperar, como antes:  update public.access_config set auto_approve_until = 100;
--
-- Continua igual: o e-mail confirmado (Google e Apple já chegam confirmados; e-mail e senha ou código, quando
-- confirma), para um cadastro com e-mail inventado não entrar; quem foi recusado continua recusado; o admin e os
-- moderadores ainda podem recusar alguém depois.
-- Quem está esperando hoje, com o e-mail confirmado, entra agora.

alter table public.access_config alter column auto_approve_until drop not null;
update public.access_config set auto_approve_until = null where id;

create or replace function public.auto_approve_access(person uuid) returns void
language plpgsql security definer set search_path = public as $$
declare lim int;
begin
  if not exists (select 1 from auth.users where id = person and email_confirmed_at is not null) then return; end if;
  -- Uma de cada vez: a contagem e a aprovação não se cruzam com outra conta confirmando ao mesmo tempo.
  perform pg_advisory_xact_lock(hashtext('bots.auto_approve_access'));
  select auto_approve_until into lim from access_config where id;
  -- Vazio: sem limite. Um número: só enquanto houver vaga (0 desliga).
  if lim is not null and (lim <= 0 or public.approved_people() >= lim) then return; end if;
  update access set status = 'approved', decided_at = now(), auto_approved = true
  where user_id = person and status = 'pending' and decided_at is null;
end $$;
revoke all on function public.auto_approve_access(uuid) from public, anon, authenticated;

-- Quem já esperava, com o e-mail confirmado, entra agora (recusados ficam como estão).
update public.access a set status = 'approved', decided_at = now(), auto_approved = true
from auth.users u
where u.id = a.user_id and a.status = 'pending' and a.decided_at is null and u.email_confirmed_at is not null;
