-- Routines woken by an e-mail (Gmail search, checked by botd): trigger 'email', trigger_config { query, since, seen[] }.
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github','slack','email'));
