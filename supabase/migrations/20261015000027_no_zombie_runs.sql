-- A run that already finished can't keep its Bot busy. An old botd could write "running" back onto a
-- run that had been stopped while it waited on an approval; claim_run then saw that Bot as busy and
-- its queue never moved again.

-- The ones already stuck that way: close them.
update public.runs set status = 'done'
where status in ('running', 'waiting_user') and finished_at is not null;

create or replace function claim_run(p_computer uuid) returns runs language sql security invoker as $$
  update runs set status = 'running', claimed_by = p_computer, claimed_at = now(), started_at = now()
  where id = (
    select r.id from runs r
    where r.user_id = auth.uid() and r.status = 'queued'
      and not exists (select 1 from runs a where a.bot_id = r.bot_id and a.status in ('running','waiting_user') and a.finished_at is null)
    order by exists (select 1 from messages m where m.id = r.trigger_message_id and m.author_kind = 'user') desc, r.created_at
    for update skip locked limit 1)
  returning *;
$$;
