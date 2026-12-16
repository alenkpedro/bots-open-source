-- Fixar na Biblioteca do Bot (painel de ideias, 26/10): what you pinned on top of a Bot's Biblioteca, newest first,
-- by the Library's own ids: "f:<file id>" for a file, "l:<url>" for a link. On the Bot's own row, so the Mac, the
-- iPhone and the PC show the same, and the bots table's policies (only its owner changes it) and realtime cover it.
-- Apps from before this ignore the column.
alter table public.bots add column if not exists library_pins jsonb not null default '[]'::jsonb;
do $$ begin
  alter table public.bots add constraint bots_library_pins_list
    check (jsonb_typeof(library_pins) = 'array' and jsonb_array_length(library_pins) <= 50);
exception when duplicate_object then null; end $$;
