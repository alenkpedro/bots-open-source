-- "Permitir tudo": commands and app actions on the Mac run without asking (hard refusals still apply).
alter table public.user_settings drop constraint if exists user_settings_local_execution_check;
alter table public.user_settings add constraint user_settings_local_execution_check
  check (local_execution in ('always_ask','auto_review','allow_all','off'));
