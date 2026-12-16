-- Migration 0048: each person can overwrite their own files in "uploads".
-- Migration 9 allowed reading, adding and deleting, not updating; an upload with upsert to a file that
-- already exists needs it. Bots na nuvem sends the brains' and the browser's logins as one file each
-- ({user_id}/cloud/brains.bin, logins.bin): the first went up on 20/10 and every later one failed
-- ("cloud brains: push couldn't upload"), so the cloud kept sign-ins that expired.
drop policy if exists "uploads: own folder update" on storage.objects;
create policy "uploads: own folder update" on storage.objects for update to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
