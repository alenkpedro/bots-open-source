-- Migration 0003: botd reports which model it is using ("xai/grok-4.7", or "scripted" with no API key),
-- so the apps can say so without talking to botd directly.
alter table computers add column model text;
