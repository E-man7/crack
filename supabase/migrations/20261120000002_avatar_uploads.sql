-- Let users upload their own profile photo (gallery or camera).
--
-- Photos go to the public `avatars` bucket at  users/<auth.uid()>/<file>.jpg
-- so the stored URL works anywhere an <Image> shows it (students.profile_image,
-- auth user_metadata.avatar_url). Before this, uploads went to the PRIVATE
-- `uploads` bucket while the app saved a public URL -> the image never loaded.
--
-- Privacy: the bucket stays public for direct URLs, but LISTING is now limited
-- to the preset avatar folders (students/, teachers/). Previously anon could
-- list every object in the bucket; uploaded photos (often of minors) are now
-- only reachable by someone who already holds their unguessable URL.

begin;

-- Server-side guard rails: images only, max 5 MB (the app sends ~512px JPEGs).
update storage.buckets
   set file_size_limit    = 5 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'avatars';

-- Listing/reading via the API: presets for everyone, own folder for the owner.
drop policy if exists avatars_read on storage.objects;
create policy avatars_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars'
         and (storage.foldername(name))[1] in ('students', 'teachers'));

drop policy if exists avatars_read_own on storage.objects;
create policy avatars_read_own on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars'
         and (storage.foldername(name))[1] = 'users'
         and (storage.foldername(name))[2] = (select auth.uid())::text);

-- Writes: only inside users/<own uid>/.
drop policy if exists avatars_insert_own on storage.objects;
create policy avatars_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars'
              and (storage.foldername(name))[1] = 'users'
              and (storage.foldername(name))[2] = (select auth.uid())::text);

drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects
  for update to authenticated
  using      (bucket_id = 'avatars'
              and (storage.foldername(name))[1] = 'users'
              and (storage.foldername(name))[2] = (select auth.uid())::text)
  with check (bucket_id = 'avatars'
              and (storage.foldername(name))[1] = 'users'
              and (storage.foldername(name))[2] = (select auth.uid())::text);

drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars'
         and (storage.foldername(name))[1] = 'users'
         and (storage.foldername(name))[2] = (select auth.uid())::text);

commit;

-- Check: expect 5 avatars_* policies and the new bucket limits.
select policyname, cmd from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars%'
 order by policyname;
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars';
