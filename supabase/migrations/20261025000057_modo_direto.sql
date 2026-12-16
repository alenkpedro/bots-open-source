-- Modo direto (Ajustes › Aparência › Respostas): os Bots não contam cada passo, só mandam o resultado ou o que
-- deu errado (Pessoa2 e Pessoa1, 23/10: narrar cada passo gasta tokens). O botd lê em user_settings como os outros.
alter table public.user_settings add column if not exists direct_mode boolean not null default false;
notify pgrst, 'reload schema';
