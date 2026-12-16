-- Routines woken by Slack (the slack-hook Edge Function), next to GitHub's.
-- trigger_config for Slack: { channel, events[], keywords[] }. hook_secret holds the Slack app's
-- Signing Secret, pasted by the user in the routine's card (it starts as a random value, so
-- nothing passes the check until then).
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github','slack'));
notify pgrst, 'reload schema';
