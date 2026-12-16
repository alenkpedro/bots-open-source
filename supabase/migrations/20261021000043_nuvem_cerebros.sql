-- Bots na nuvem: the brains' sign-ins (Claude Code, Codex, OpenCode, Antigravity, Grok and the extra
-- accounts) go to the cloud and come back like the browsers' logins (botd/src/cloud/brains.ts): who
-- wrote the sealed bundle last, when, and its hash. The bundle itself is in Storage (<user>/cloud/brains.bin).
alter table public.cloud_state add column if not exists brains_at timestamptz;
alter table public.cloud_state add column if not exists brains_origin text check (brains_origin in ('host', 'cloud'));
alter table public.cloud_state add column if not exists brains_hash text;
