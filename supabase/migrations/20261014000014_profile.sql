-- Your profile: the name your Bots call you and your picture (a small data URL, like Bots' photos).
-- profile_done is false until you go through "Crie seu perfil" once.
alter table user_settings
  add column if not exists display_name text check (char_length(display_name) <= 60),
  add column if not exists avatar_url text check (char_length(avatar_url) <= 400000),
  add column if not exists avatar_seed text check (char_length(avatar_seed) <= 40),
  add column if not exists profile_done boolean not null default false;
