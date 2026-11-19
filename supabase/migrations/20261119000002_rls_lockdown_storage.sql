-- ============================================================================
-- Audit items 1–5: database lockdown.
--
--   1. Row-level security on every public table, with per-school policies that
--      match what the app actually reads and writes. anon loses all table
--      access (except school names for the sign-in picker).
--   2. user_devices.refresh_token is dropped (also done by …20261119000001).
--      All sessions must then be revoked once – see the end of this file.
--   3. Tables that had policies but RLS switched off are covered by 1.
--   4. Nothing in the database trusts user_metadata any more (lesson upload
--      policy, get_current_user_tsc, storage policies). The gps-ingest edge
--      function is fixed separately in code.
--   5. Storage: every old storage.objects policy is replaced. The assignments
--      bucket becomes private (the app already opens files with signed URLs);
--      avatars become read-only; uploads are owner-only.
--
-- NOT touched (admin flow still in testing): public.admin_roles.
--
-- Who is who (helpers from …20261119000001, based on public.users only):
--   staff  = signed-in teacher → public._staff_school()  (directors and
--            transport managers are teachers with an admin_roles row)
--   family = signed-in parent/student → public._caller_adm_no()
--
-- REQUIRES …20261119000001_signin_signup_hardening.sql to be run first.
-- Run once in the SQL Editor (one transaction).
-- ============================================================================

-- 0. Guard: the hardened identity helpers must be in place ---------------------
do $$
begin
  if not exists (select 1 from pg_proc where proname = 'handle_new_auth_user')
     or exists (select 1 from pg_proc where proname = '_staff_school' and prosrc ilike '%user_metadata%') then
    raise exception 'Run 20261119000001_signin_signup_hardening.sql first';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Helpers (SECURITY DEFINER so policies can look across tables)
-- ----------------------------------------------------------------------------

-- Class of the signed-in parent/student's child, or NULL.
create or replace function public._caller_class()
returns text
language sql stable security definer
set search_path = public
as $$
  select s.class from public.students s where s.adm_no = public._caller_adm_no() limit 1;
$$;

-- TRUE when the caller is staff of the school this student belongs to.
create or replace function public.is_staff_of_student(p_adm_no text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.students s
                  where s.adm_no = p_adm_no
                    and s.school_id is not null
                    and s.school_id = public._staff_school());
$$;

-- TRUE when the caller is the student/parent of p_adm_no, or staff of their school.
create or replace function public.can_see_student(p_adm_no text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select p_adm_no is not null
     and (p_adm_no = public._caller_adm_no() or public.is_staff_of_student(p_adm_no));
$$;

-- Folder names a signed-in user may own in storage: auth uid, TSC number,
-- admission number (the app uses each of these as a folder name).
create or replace function public._my_storage_ids()
returns text[]
language sql stable security definer
set search_path = public
as $$
  select array_remove(array[auth.uid()::text, public._caller_tsc(), public._caller_adm_no()], null);
$$;

revoke execute on function
  public._caller_class(), public.is_staff_of_student(text),
  public.can_see_student(text), public._my_storage_ids()
from public, anon;
grant execute on function
  public._caller_class(), public.is_staff_of_student(text),
  public.can_see_student(text), public._my_storage_ids()
to authenticated;

-- Fills school_id from the signed-in staff member when the app leaves it out.
create or replace function public._fill_school_from_staff()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.school_id is null then
    new.school_id := public._staff_school();
  end if;
  return new;
end $$;
revoke execute on function public._fill_school_from_staff() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Back-fill school_id where it can be derived (rows without one would be
--    invisible to everyone under the new policies)
-- ----------------------------------------------------------------------------

update public.assignments a
   set school_id = t.school_id
  from public.users u
  join public.teachers t on t.tsc_number = u.tsc_number
 where a.school_id is null and u.id = a.created_by and t.school_id is not null;

update public.exam_events e
   set school_id = t.school_id
  from public.teachers t
 where e.school_id is null and t.tsc_number = e.created_by and t.school_id is not null;

update public.attendance a
   set school_id = s.school_id
  from public.students s
 where a.school_id is null and s.adm_no = a.adm_no and s.school_id is not null;

-- ----------------------------------------------------------------------------
-- 3. Refresh tokens (item 2)
-- ----------------------------------------------------------------------------
alter table public.user_devices drop column if exists refresh_token;

-- ----------------------------------------------------------------------------
-- 4. RLS on, old policies out, anon out
-- ----------------------------------------------------------------------------
-- Tables whose policies are (re)written below. Transport tables already have
-- correct policies from …0001–…0010 and are only switched on/anon-revoked.
do $$
declare
  v_tbl text;
  v_pol record;
  v_rewrite text[] := array[
    'students','teachers','parents','fees','grades','scores','reports','attendance',
    'schools','school_bank_accounts','school_mobile_payments','subjects','timetable',
    'lesson_schedule','lesson_schedule_uploads','lesson_plans','lesson_resources',
    'school_calendar','term_events','exam_events','notifications',
    'assignments','assignment_files','user_preferences','gps_logs',
    'student_trip_status','trip_staff_assignments','drivers','gps_history'];
begin
  foreach v_tbl in array v_rewrite loop
    for v_pol in select policyname from pg_policies where schemaname = 'public' and tablename = v_tbl loop
      execute format('drop policy %I on public.%I', v_pol.policyname, v_tbl);
    end loop;
  end loop;

  -- Every public table except admin_roles (deferred): RLS on, anon out.
  for v_tbl in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r','p') and c.relname <> 'admin_roles'
  loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
  end loop;
end $$;

-- users / user_devices keep the policies from …20261119000001.

revoke usage, select, update on all sequences in schema public from anon;

-- New tables no longer hand anon full access by default.
alter default privileges for role postgres in schema public revoke all on tables    from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;

-- ----------------------------------------------------------------------------
-- 5. Policies: people
-- ----------------------------------------------------------------------------

-- students: family reads their own child, staff read their school.
-- Clients may only change profile_image (everything else goes through RPCs).
create policy students_read on public.students
  for select to authenticated
  using (adm_no = (select public._caller_adm_no())
         or school_id = (select public._staff_school()));

create policy students_update_own on public.students
  for update to authenticated
  using (adm_no = (select public._caller_adm_no()))
  with check (adm_no = (select public._caller_adm_no()));

revoke insert, update, delete, truncate on public.students from authenticated;
grant update (profile_image) on public.students to authenticated;

-- teachers: anyone in the school reads names/subjects; a teacher edits only
-- their own subjects / lesson limit (Timetable tab).
create policy teachers_read on public.teachers
  for select to authenticated
  using (school_id = (select public.current_school_id()));

create policy teachers_update_own on public.teachers
  for update to authenticated
  using (tsc_number = (select public._caller_tsc()))
  with check (tsc_number = (select public._caller_tsc()));

revoke insert, update, delete, truncate on public.teachers from authenticated;
grant update (subjects, max_lessons_per_day) on public.teachers to authenticated;

-- parents (emergency contacts): family manages their own child's rows, staff
-- of the school read them. password_hash is never readable or writable.
create policy parents_read on public.parents
  for select to authenticated
  using ((select public.can_see_student(adm_no)));

create policy parents_insert_own on public.parents
  for insert to authenticated
  with check (adm_no = (select public._caller_adm_no()));

create policy parents_update_own on public.parents
  for update to authenticated
  using (adm_no = (select public._caller_adm_no()))
  with check (adm_no = (select public._caller_adm_no()));

create policy parents_delete_own on public.parents
  for delete to authenticated
  using (adm_no = (select public._caller_adm_no()) and password_hash is null);

revoke all on public.parents from authenticated;
grant select (id, created_at, adm_no, email, grade, school, name,
              emergency_contact_full_name, emergency_contact_relationship,
              emergency_contact_phone_number, emergency_contact_alternate_phone,
              emergency_contact_is_primary) on public.parents to authenticated;
grant insert (adm_no, email,
              emergency_contact_full_name, emergency_contact_relationship,
              emergency_contact_phone_number, emergency_contact_alternate_phone,
              emergency_contact_is_primary) on public.parents to authenticated;
grant update (email,
              emergency_contact_full_name, emergency_contact_relationship,
              emergency_contact_phone_number, emergency_contact_alternate_phone,
              emergency_contact_is_primary) on public.parents to authenticated;
grant delete on public.parents to authenticated;

-- user_preferences: keyed by auth uid (theme) or TSC number (lesson reminders).
create policy user_preferences_own on public.user_preferences
  for all to authenticated
  using (user_id = any ((select public._my_storage_ids())::text[]))
  with check (user_id = any ((select public._my_storage_ids())::text[]));

-- ----------------------------------------------------------------------------
-- 6. Policies: student records (read-only for clients)
-- ----------------------------------------------------------------------------
create policy fees_read    on public.fees    for select to authenticated using ((select public.can_see_student(adm_no)));
create policy grades_read  on public.grades  for select to authenticated using ((select public.can_see_student(adm_no)));
create policy scores_read  on public.scores  for select to authenticated using ((select public.can_see_student(adm_no)));
create policy reports_read on public.reports for select to authenticated using ((select public.can_see_student(adm_no)));

revoke insert, update, delete, truncate on public.fees, public.grades, public.scores, public.reports
  from authenticated;

-- attendance: staff of the student's school mark it; family reads their own.
create policy attendance_read on public.attendance
  for select to authenticated
  using ((select public.can_see_student(adm_no)));

create policy attendance_staff_insert on public.attendance
  for insert to authenticated
  with check ((select public.is_staff_of_student(adm_no)));

create policy attendance_staff_update on public.attendance
  for update to authenticated
  using ((select public.is_staff_of_student(adm_no)))
  with check ((select public.is_staff_of_student(adm_no)));

create policy attendance_staff_delete on public.attendance
  for delete to authenticated
  using ((select public.is_staff_of_student(adm_no)));

create or replace function public.attendance_fill_school()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.school_id is null then
    select school_id into new.school_id from public.students where adm_no = new.adm_no;
  end if;
  return new;
end $$;
revoke execute on function public.attendance_fill_school() from public, anon, authenticated;

drop trigger if exists attendance_fill_school on public.attendance;
create trigger attendance_fill_school
  before insert on public.attendance
  for each row execute function public.attendance_fill_school();

-- ----------------------------------------------------------------------------
-- 7. Policies: school-wide data (members read, staff write)
-- ----------------------------------------------------------------------------

-- schools: the sign-in/sign-up picker needs id + name without a session.
-- Signed-in users read every school (directory); staff may set their own
-- school's location (Routes tab).
create policy schools_read on public.schools
  for select to anon, authenticated using (true);

create policy schools_staff_update on public.schools
  for update to authenticated
  using (id = (select public._staff_school()))
  with check (id = (select public._staff_school()));

grant select (id, school_name) on public.schools to anon;
revoke insert, update, delete, truncate on public.schools from authenticated;
grant update (latitude, longitude) on public.schools to authenticated;

-- Generic "member reads, staff writes" tables keyed by a uuid school_id.
do $$
declare v_tbl text;
begin
  foreach v_tbl in array array['school_bank_accounts','school_mobile_payments','timetable',
                               'school_calendar','term_events','exam_events'] loop
    execute format($f$
      create policy %1$s_read on public.%1$I
        for select to authenticated
        using (school_id = (select public.current_school_id()))$f$, v_tbl);
    execute format($f$
      create policy %1$s_staff_write on public.%1$I
        for all to authenticated
        using (school_id = (select public._staff_school()))
        with check (school_id = (select public._staff_school()))$f$, v_tbl);
  end loop;

  foreach v_tbl in array array['timetable','school_calendar','term_events','exam_events'] loop
    execute format('drop trigger if exists %1$s_fill_school on public.%1$I', v_tbl);
    execute format('create trigger %1$s_fill_school before insert on public.%1$I
                    for each row execute function public._fill_school_from_staff()', v_tbl);
  end loop;
end $$;

-- lesson_schedule.school_id is TEXT.
create policy lesson_schedule_read on public.lesson_schedule
  for select to authenticated
  using (school_id = (select public.current_school_id())::text);

create policy lesson_schedule_staff_write on public.lesson_schedule
  for all to authenticated
  using (school_id = (select public._staff_school())::text)
  with check (school_id = (select public._staff_school())::text);

-- lesson_schedule_uploads: owner (TSC number) only – no user_metadata.
create policy lesson_schedule_uploads_own on public.lesson_schedule_uploads
  for all to authenticated
  using (uploaded_by = (select public._caller_tsc()))
  with check (uploaded_by = (select public._caller_tsc()));

-- subjects: shared list, read-only.
create policy subjects_read on public.subjects for select to authenticated using (true);
revoke insert, update, delete, truncate on public.subjects from authenticated;

-- lesson_plans, lesson_resources, gps_logs: unused by the app → RLS on and
-- no policies (service role only).

-- ----------------------------------------------------------------------------
-- 8. Policies: notifications
-- ----------------------------------------------------------------------------
-- Staff: everything for their school.
-- Family: school-wide ('all'), their child ('student'), their child's class
-- ('class'). They may only send requests to the class teacher (Others tab).
create policy notifications_staff on public.notifications
  for all to authenticated
  using (school_id = (select public._staff_school()))
  with check (school_id = (select public._staff_school()));

create policy notifications_family_read on public.notifications
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (recipient_type = 'all'
              or (recipient_type = 'student' and recipient_id = (select public._caller_adm_no()))
              or (recipient_type = 'class'   and recipient_id = (select public._caller_class()))));

create policy notifications_family_insert on public.notifications
  for insert to authenticated
  with check ((select public._caller_adm_no()) is not null
              and school_id = (select public.current_school_id())
              and created_by = (select public._caller_adm_no())
              and recipient_type in ('class_teacher', 'class-teacher'));

-- The Others tab sends neither school_id nor created_by: fill them in, and
-- never let a family account write someone else's name into created_by.
create or replace function public.notifications_fill_defaults()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare v_adm text := public._caller_adm_no();
begin
  if new.school_id is null then
    new.school_id := public.current_school_id();
  end if;
  if v_adm is not null and public._staff_school() is null then
    new.created_by := v_adm;
  end if;
  return new;
end $$;
revoke execute on function public.notifications_fill_defaults() from public, anon, authenticated;

drop trigger if exists notifications_fill_defaults on public.notifications;
create trigger notifications_fill_defaults
  before insert on public.notifications
  for each row execute function public.notifications_fill_defaults();

-- ----------------------------------------------------------------------------
-- 9. Policies: assignments
-- ----------------------------------------------------------------------------
create policy assignments_staff on public.assignments
  for all to authenticated
  using (school_id = (select public._staff_school()))
  with check (school_id = (select public._staff_school()));

create policy assignments_family_read on public.assignments
  for select to authenticated
  using (status <> 'Draft'
         and school_id = (select public.current_school_id())
         and class = (select public._caller_class()));

-- Files follow their assignment's visibility (the subquery runs under the
-- caller's own assignments policies).
create policy assignment_files_read on public.assignment_files
  for select to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_files.assignment_id));

create policy assignment_files_staff_write on public.assignment_files
  for all to authenticated
  using (exists (select 1 from public.assignments a
                  where a.id = assignment_files.assignment_id
                    and a.school_id = (select public._staff_school())))
  with check (exists (select 1 from public.assignments a
                       where a.id = assignment_files.assignment_id
                         and a.school_id = (select public._staff_school())));

-- ----------------------------------------------------------------------------
-- 10. Policies: transport tables the app reads directly
-- ----------------------------------------------------------------------------
create policy trip_staff_assignments_read on public.trip_staff_assignments
  for select to authenticated using (exists (
    select 1 from public.trips t
     where t.id = trip_staff_assignments.trip_id and t.school_id = (select public.current_school_id())));

create policy student_trip_status_read on public.student_trip_status
  for select to authenticated using (exists (
    select 1 from public.trips t
     where t.id = student_trip_status.trip_id and t.school_id = (select public._staff_school())))
  ;
create policy student_trip_status_family_read on public.student_trip_status
  for select to authenticated
  using (student_adm_no = (select public._caller_adm_no()));

-- drivers: staff of the school (Buses / Trips tabs). Writes stay in RPCs.
create policy drivers_staff_read on public.drivers
  for select to authenticated
  using (school_id = (select public._staff_school()));

-- gps_history: staff of the trip's school (Transport reports). Writes are
-- service-role only (gps-ingest).
create policy gps_history_staff_read on public.gps_history
  for select to authenticated using (exists (
    select 1 from public.trips t
     where t.id = gps_history.trip_id and t.school_id = (select public._staff_school())));

revoke insert, update, delete, truncate on
  public.drivers, public.gps_history, public.trip_staff_assignments, public.student_trip_status
from authenticated;

-- ----------------------------------------------------------------------------
-- 11. No more user_metadata (item 4)
-- ----------------------------------------------------------------------------
-- Old helper used by teacher_announcements policies; keep the name, drop the trust.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'get_current_user_tsc') then
    execute $f$
      create or replace function public.get_current_user_tsc()
      returns text
      language sql stable security definer
      set search_path = public
      as $b$ select public._caller_tsc(); $b$;
    $f$;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 12. Storage (item 5)
-- ----------------------------------------------------------------------------
-- Drop every existing storage policy (duplicates, policies for buckets that do
-- not exist, anon write access to avatars, any-user access to assignments).
do $$
declare v_pol record;
begin
  for v_pol in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' loop
    execute format('drop policy %I on storage.objects', v_pol.policyname);
  end loop;
end $$;

-- assignments: private. Signed URLs need a SELECT policy; the app already
-- opens files with createSignedUrl.
update storage.buckets set public = false where id = 'assignments';

-- avatars: preset picture gallery – everyone may list/read, nobody writes
-- from the app (pictures are added in the dashboard).
create policy avatars_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars');

-- uploads (private): profile photos at uploads/<uid|tsc|adm_no>/…, upload-centre
-- files at <uid>/…. Owners manage their own; profile photos are readable by
-- signed-in users.
create policy uploads_read on storage.objects
  for select to authenticated
  using (bucket_id = 'uploads'
         and ((storage.foldername(name))[1] = 'uploads'
              or (storage.foldername(name))[1] = (select auth.uid())::text));

create policy uploads_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'uploads'
              and (((storage.foldername(name))[1] = 'uploads'
                    and (storage.foldername(name))[2] = any ((select public._my_storage_ids())::text[]))
                   or (storage.foldername(name))[1] = (select auth.uid())::text));

create policy uploads_modify_own on storage.objects
  for update to authenticated
  using (bucket_id = 'uploads'
         and (((storage.foldername(name))[1] = 'uploads'
               and (storage.foldername(name))[2] = any ((select public._my_storage_ids())::text[]))
              or (storage.foldername(name))[1] = (select auth.uid())::text))
  with check (bucket_id = 'uploads'
              and (((storage.foldername(name))[1] = 'uploads'
                    and (storage.foldername(name))[2] = any ((select public._my_storage_ids())::text[]))
                   or (storage.foldername(name))[1] = (select auth.uid())::text));

create policy uploads_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'uploads'
         and (((storage.foldername(name))[1] = 'uploads'
               and (storage.foldername(name))[2] = any ((select public._my_storage_ids())::text[]))
              or (storage.foldername(name))[1] = (select auth.uid())::text));

-- assignments bucket:
--   assignments/<teacher uid>/…        teacher attachments
--   submissions/<adm_no>/<assignment>/… student hand-ins
--   files/…                             legacy attachments
-- Read: any file attached to an assignment the caller can see, their own
-- hand-ins (staff: hand-ins of their school's students), their own uploads.
create policy assignments_files_read on storage.objects
  for select to authenticated
  using (bucket_id = 'assignments'
         and (exists (select 1 from public.assignment_files f where f.file_url = storage.objects.name)
              or ((storage.foldername(name))[1] = 'assignments'
                  and (storage.foldername(name))[2] = (select auth.uid())::text)
              or ((storage.foldername(name))[1] = 'submissions'
                  and (select public.can_see_student((storage.foldername(name))[2])))));

create policy assignments_files_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'assignments'
              and (((storage.foldername(name))[1] = 'assignments'
                    and (storage.foldername(name))[2] = (select auth.uid())::text
                    and (select public._staff_school()) is not null)
                   or ((storage.foldername(name))[1] = 'submissions'
                       and (storage.foldername(name))[2] = (select public._caller_adm_no()))));

create policy assignments_files_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'assignments'
         and (((storage.foldername(name))[1] = 'assignments'
               and (storage.foldername(name))[2] = (select auth.uid())::text)
              or ((storage.foldername(name))[1] = 'submissions'
                  and (storage.foldername(name))[2] = (select public._caller_adm_no()))));

-- school360 is a public bucket of static images, served by public URL; no
-- client may write to it.

-- ----------------------------------------------------------------------------
-- 13. AFTER this script succeeds, run separately (signs every device out once;
--     refresh tokens were readable by anyone until now):
--
--   delete from auth.sessions;
-- ----------------------------------------------------------------------------
