-- Routines that wake on an event (a GitHub webhook) instead of a schedule.
-- trigger: 'schedule' (cron) or 'github'; trigger_config: { repo, events[] };
-- hook_secret: what GitHub signs each delivery with (only you can read it).
-- The github-hook Edge Function checks the signature and adds a queued routine_runs row
-- with the event; botd runs it.
alter table routines add column if not exists trigger text not null default 'schedule';
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github'));
alter table routines add column if not exists trigger_config jsonb not null default '{}';
alter table routines add column if not exists hook_secret text not null default encode(gen_random_bytes(24), 'hex');
alter table routine_runs add column if not exists event jsonb;
notify pgrst, 'reload schema';
