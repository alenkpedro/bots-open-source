-- Migration 0013: connectors are MCP servers your Bots can use.
-- `config` says how to reach it, never the secret:
--   {"transport": "http", "url": "...", "secret": {"as": "header", "name": "Authorization", "prefix": "Bearer "}}
--   {"transport": "stdio", "command": "npx", "args": ["-y", "pkg"], "secret": {"as": "env", "name": "NOTION_TOKEN"}}
-- The secret itself stays on the Mac that runs the Bots (a 0600 file next to botd's session),
-- so it never reaches the database. `approval`: "ask" = every action gets a card, "free" = no card.

alter table connectors
  add column if not exists config jsonb not null default '{}' check (jsonb_typeof(config) = 'object'),
  add column if not exists approval text not null default 'ask' check (approval in ('ask', 'free')),
  add column if not exists catalog_id text;
alter table connectors alter column kind set default 'mcp';

alter publication supabase_realtime add table connectors;
