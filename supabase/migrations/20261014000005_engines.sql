-- Migration 0005: engines (agent CLIs, local model servers) instead of API keys.
-- runs.engine / engine_session: which engine ran the turn and its session id, so the next
-- message continues the same CLI conversation. computers.engines: what this Mac can use,
-- reported by botd, shown in the app's engine picker.
alter table runs add column engine text;
alter table runs add column engine_session text;
create index on runs (conversation_id, engine) where engine_session is not null;
alter table computers add column engines jsonb not null default '[]';
