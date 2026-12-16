-- Fotos das pessoas num grupo com colegas (Alex, 23/10: no grupo, cada colega aparecia só com as iniciais).
-- A foto fica em user_settings.avatar_url, que cada um só lê a sua. Esta função dá a foto de quem está
-- num grupo com você, e só isso: nada mais de user_settings sai daqui.
create or replace function group_photos() returns table (user_id uuid, avatar_url text)
language sql stable security definer set search_path = public as $$
  select distinct s.user_id, s.avatar_url
  from user_settings s
  join conversation_members them on them.user_id = s.user_id
  join conversation_members me on me.conversation_id = them.conversation_id and me.user_id = auth.uid()
  where s.avatar_url is not null and s.avatar_url <> ''
$$;
revoke all on function group_photos() from public, anon;
grant execute on function group_photos() to authenticated;
notify pgrst, 'reload schema';
