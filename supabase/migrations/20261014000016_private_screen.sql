-- The Bots' computer on the iPhone: botd sends the screen and receives your taps over a
-- Realtime channel "screen:<your id>". It must be private: whoever can send on it can click on
-- your Bots' computer. Only you (and botd, signed in as you) can read or write that topic.
-- The apps and botd open it with { private: true }.
drop policy if exists "screen: own topic read" on realtime.messages;
drop policy if exists "screen: own topic write" on realtime.messages;
create policy "screen: own topic read" on realtime.messages for select to authenticated
  using (realtime.topic() = 'screen:' || auth.uid()::text);
create policy "screen: own topic write" on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'screen:' || auth.uid()::text);
