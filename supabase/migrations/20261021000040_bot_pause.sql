-- Pausar um Bot: o que ele está fazendo termina, e a fila dele espera até você retomar. Diferente de
-- "Pausar todos os Bots" (user_settings.bots_paused), vale para um Bot só, e o que espera na fila
-- continua visível e pode ser cancelado um a um.
alter table public.bots add column if not exists paused boolean not null default false;

-- claim_run deixa de entregar as tarefas de um Bot pausado (o resto igual à 27).
create or replace function claim_run(p_computer uuid) returns runs language sql security invoker as $$
  update runs set status = 'running', claimed_by = p_computer, claimed_at = now(), started_at = now()
  where id = (
    select r.id from runs r
    where r.user_id = auth.uid() and r.status = 'queued'
      and not exists (select 1 from bots b where b.id = r.bot_id and b.paused)
      and not exists (select 1 from runs a where a.bot_id = r.bot_id and a.status in ('running','waiting_user') and a.finished_at is null)
    order by exists (select 1 from messages m where m.id = r.trigger_message_id and m.author_kind = 'user') desc, r.created_at
    for update skip locked limit 1)
  returning *;
$$;
