-- Rotinas acordadas por qualquer serviço que avise por webhook (Stripe, HubSpot, Typeform, Zapier,
-- Calendly…), ao lado das do GitHub, do Slack e do e-mail. A função routine-hook recebe em
-- ?r=<rotina>&k=<hook_secret>: a chave no endereço serve para os serviços que não assinam o que
-- mandam. trigger_config: { service, events[] } (events vazio = todos).
alter table routines drop constraint if exists routines_trigger_check;
alter table routines add constraint routines_trigger_check check (trigger in ('schedule','github','slack','email','webhook'));
notify pgrst, 'reload schema';
