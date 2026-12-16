-- "Pergunta só o que muda": a connected app's read-only actions run on their own; changes ask.
alter table public.connectors drop constraint if exists connectors_approval_check;
alter table public.connectors add constraint connectors_approval_check check (approval in ('ask', 'auto', 'free'));

-- Your messages go first: among a Bot's queued runs, the ones you started (a message of yours)
-- are claimed before Bots' messages to each other and routines.
create or replace function claim_run(p_computer uuid) returns runs language sql security invoker as $$
  update runs set status = 'running', claimed_by = p_computer, claimed_at = now(), started_at = now()
  where id = (
    select r.id from runs r
    where r.user_id = auth.uid() and r.status = 'queued'
      and not exists (select 1 from runs a where a.bot_id = r.bot_id and a.status in ('running','waiting_user'))
    order by exists (select 1 from messages m where m.id = r.trigger_message_id and m.author_kind = 'user') desc, r.created_at
    for update skip locked limit 1)
  returning *;
$$;
