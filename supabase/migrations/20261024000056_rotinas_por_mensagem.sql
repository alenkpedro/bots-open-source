-- Rotinas acordadas por uma mensagem no Relay (WhatsApp, Telegram, Signal…), na hora em que ela chega
-- (Alex, 24/10). O botd escuta o Relay no Mac e grava a mensagem em routine_runs, como já faz com e-mail;
-- aqui só entra o gatilho novo na lista, com todos os de antes.
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check
  check (trigger in ('schedule','github','slack','email','calendar','drive','notion','webhook','message'));
notify pgrst, 'reload schema';
