-- Migration 0009: files attached on the iPhone.
-- The iPhone can't reach the Bot's workspace on the Mac, so it uploads into a private bucket
-- ("uploads", one folder per user: {user_id}/...) and registers the file with its storage_path.
-- botd downloads it into the workspace before the Bot works on the message.

insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', false, 157286400)   -- 150 MB, same limit as the Mac
on conflict (id) do nothing;

drop policy if exists "uploads: own folder read" on storage.objects;
drop policy if exists "uploads: own folder write" on storage.objects;
drop policy if exists "uploads: own folder delete" on storage.objects;

create policy "uploads: own folder read" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads: own folder write" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads: own folder delete" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
