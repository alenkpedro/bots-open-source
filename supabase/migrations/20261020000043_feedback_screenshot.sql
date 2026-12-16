-- "Relatar um problema" on the iPhone (Alex, 20/10): shaking the phone sends feedback with a picture of
-- the screen. The app already uploads it to the sender's own folder in the private "uploads" bucket
-- ({user_id}/feedback/{uuid}.jpg, allowed by migration 9); this keeps where it is and lets the admin
-- panel see it. Until this runs, the app sends the text without the picture (it retries without the column).

alter table public.feedback add column if not exists screenshot_path text;
alter table public.feedback drop constraint if exists feedback_screenshot_path_check;
-- Only a picture in the sender's own feedback folder (nobody points the admin at someone else's file).
alter table public.feedback add constraint feedback_screenshot_path_check check (
  screenshot_path is null or (
    screenshot_path ~ '^[0-9a-f-]{36}/feedback/[0-9a-f-]{36}\.jpg$'
    and split_part(screenshot_path, '/', 1) = user_id::text
  )
);

-- The admin reads (and, when deleting the feedback, removes) those pictures; nothing else in anyone's folder.
drop policy if exists "uploads: admin reads feedback pictures" on storage.objects;
create policy "uploads: admin reads feedback pictures" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[2] = 'feedback' and public.is_admin());
drop policy if exists "uploads: admin deletes feedback pictures" on storage.objects;
create policy "uploads: admin deletes feedback pictures" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[2] = 'feedback' and public.is_admin());
