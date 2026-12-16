-- Migration 0011: your own auto-review rules (Settings → Computador).
-- Command prefixes: "allow" runs a plain command that starts with one; "ask" always asks.
alter table user_settings add column if not exists auto_review_rules jsonb not null default '{"allow": [], "ask": []}'
  check (jsonb_typeof(auto_review_rules) = 'object');
