-- Routines that start from the calendar, a Drive folder or a Notion page (botd looks, like it does
-- for e-mail): trigger 'calendar' { minutes_before, with_guests?, query?, since, fired[] },
-- 'drive' { folder, folder_id, folder_name, seen[], primed }, 'notion' { page, title, connector_id, last }.
-- Only the check on trigger changes; trigger_config is already jsonb.
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github','slack','email','calendar','drive','notion'));
