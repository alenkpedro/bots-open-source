-- Connecting an app on the iPhone: the login (or the pasted token) goes to botd on your Mac over
-- a Realtime channel "secrets:<your id>", never stored in the database, sealed when encryption is
-- on. botd writes it into the Mac's token file and answers. Private like the screen channel: only
-- you (and botd, signed in as you) can read or write that topic.
drop policy if exists "secrets: own topic read" on realtime.messages;
drop policy if exists "secrets: own topic write" on realtime.messages;
create policy "secrets: own topic read" on realtime.messages for select to authenticated
  using (realtime.topic() = 'secrets:' || auth.uid()::text);
create policy "secrets: own topic write" on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'secrets:' || auth.uid()::text);
