-- Pinned conversations, "Pausar todos os Bots", and two new message kinds:
-- 'chart' (a native chart from data) and 'widget' (a small interactive page, sandboxed).
alter table conversations add column if not exists pinned boolean not null default false;
alter table user_settings add column if not exists bots_paused boolean not null default false;
alter table messages drop constraint if exists messages_kind_check;
alter table messages add constraint messages_kind_check
  check (kind in ('text','file','voice','question','approval','draft','handoff','routine_result','status','connector_card','chart','widget'));

-- New columns: tell the API about them now (otherwise updates to them fail until it reloads).
notify pgrst, 'reload schema';
