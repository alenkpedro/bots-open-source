-- Conserto (21/10): as migrações 40 (pausar um Bot) e 41 (rotinas por webhook) foram escritas sobre uma
-- base antiga e, aplicadas depois das da linha 1.0, desfizeram duas coisas dela:
--  - claim_run perdeu o may_claim da 42/45 (Bots na nuvem: com a nuvem ligada, o Mac não pega nada);
--  - a lista de gatilhos de rotina perdeu calendar, drive e notion (42_watch_routines).
-- Aqui volta o claim_run da 42, com a pausa por Bot da 40, e a lista tem todos os gatilhos.
create or replace function claim_run(p_computer uuid) returns runs language sql security invoker as $$
  update runs set status = 'running', claimed_by = p_computer, claimed_at = now(), started_at = now()
  where public.may_claim(p_computer) and id = (
    select r.id from runs r
    where r.user_id = auth.uid() and r.status = 'queued'
      and not exists (select 1 from bots b where b.id = r.bot_id and b.paused)
      and not exists (select 1 from runs a where a.bot_id = r.bot_id and a.status in ('running','waiting_user') and a.finished_at is null)
    order by exists (select 1 from messages m where m.id = r.trigger_message_id and m.author_kind = 'user') desc, r.created_at
    for update skip locked limit 1)
  returning *;
$$;

alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check
  check (trigger in ('schedule','github','slack','email','calendar','drive','notion','webhook'));
notify pgrst, 'reload schema';
