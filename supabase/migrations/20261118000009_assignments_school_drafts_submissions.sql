-- ============================================================================
-- Assignments: school scoping, drafts, real deadlines, student submissions.
--
--   1. status may be 'Draft' (the teacher app saves drafts with that value,
--      which the old check constraint rejected).
--   2. deadline becomes timestamptz so the time the teacher picks is kept.
--      Existing date-only deadlines become 23:59 Africa/Nairobi on that day
--      (every school currently uses that timezone).
--   3. school_id is back-filled from the creating teacher where possible and
--      filled automatically on insert, so students only see their own
--      school's work.
--   4. submissions: one row per assignment and student, written only through
--      submit_assignment(); students read their own rows, staff read their
--      school's.
-- ============================================================================

-- 1. Drafts ------------------------------------------------------------------
alter table public.assignments drop constraint if exists assignments_status_check;
alter table public.assignments
  add constraint assignments_status_check
  check (status = any (array['Draft', 'Not started', 'In progress', 'Submitted']));

-- 2. Deadline with time ------------------------------------------------------
do $$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'assignments' and column_name = 'deadline') = 'date' then
    alter table public.assignments
      alter column deadline type timestamptz
      using ((deadline::timestamp + interval '23 hours 59 minutes') at time zone 'Africa/Nairobi');
  end if;
end $$;

-- 3. School scoping ----------------------------------------------------------
update public.assignments a
   set school_id = t.school_id
  from auth.users au
  join public.teachers t
    on t.tsc_number = coalesce(nullif(au.raw_user_meta_data ->> 'tsc_number', ''),
                               (select u.tsc_number from public.users u where u.id = au.id))
 where a.school_id is null
   and au.id = a.created_by;

create or replace function public.assignments_fill_school()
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

drop trigger if exists assignments_fill_school on public.assignments;
create trigger assignments_fill_school
  before insert on public.assignments
  for each row execute function public.assignments_fill_school();

create index if not exists assignments_school_class_idx on public.assignments (school_id, class, deadline);

-- 4. Submissions --------------------------------------------------------------
alter table public.submissions
  add column if not exists answer_text text,
  add column if not exists file_name   text,
  add column if not exists file_type   text,
  add column if not exists file_size   bigint;

alter table public.submissions drop constraint if exists submissions_assignment_id_fkey;
alter table public.submissions
  add constraint submissions_assignment_id_fkey
  foreign key (assignment_id) references public.assignments(id) on delete cascade;

create unique index if not exists submissions_one_per_student
  on public.submissions (assignment_id, student_adm_no);
create index if not exists submissions_student_idx on public.submissions (student_adm_no);

alter table public.submissions enable row level security;

drop policy if exists submissions_read on public.submissions;
create policy submissions_read on public.submissions
  for select to authenticated
  using (
    student_adm_no = (select public._caller_adm_no())
    or exists (select 1 from public.assignments a
                where a.id = submissions.assignment_id and public.is_staff_of(a.school_id)));
-- No write policies: students write through submit_assignment(); grading will
-- get its own function when the teacher side is built.

-- Student (or parent) hands in work. Re-submitting replaces the previous
-- answer until the teacher has graded it.
create or replace function public.submit_assignment(
  p_assignment_id uuid,
  p_text text default null,
  p_file_url text default null,
  p_file_name text default null,
  p_file_type text default null,
  p_file_size bigint default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_adm text := public._caller_adm_no();
  v_st public.students;
  v_a public.assignments;
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
  v_file text := nullif(btrim(coalesce(p_file_url, '')), '');
  v_existing public.submissions;
  v_row public.submissions;
begin
  if v_adm is null then
    raise exception 'Only students and parents can submit assignments' using errcode = '42501';
  end if;
  select * into v_st from public.students where adm_no = v_adm;
  if not found then raise exception 'Student record not found'; end if;

  select * into v_a from public.assignments where id = p_assignment_id;
  if not found or v_a.status = 'Draft'
     or v_a.school_id is distinct from v_st.school_id
     or v_a.class is distinct from v_st.class then
    raise exception 'Assignment not found';
  end if;

  if v_a.submission_type = 'in class' then
    raise exception 'This assignment is handed in on paper in class';
  elsif v_a.submission_type = 'file' and v_file is null then
    raise exception 'Attach a file to submit this assignment';
  elsif v_a.submission_type = 'text' and v_text is null then
    raise exception 'Write your answer before submitting';
  elsif v_text is null and v_file is null then
    raise exception 'Write an answer or attach a file';
  end if;

  if v_text is not null and char_length(v_text) > 20000 then
    raise exception 'Answer is too long (20,000 characters max)';
  end if;
  -- Files must be the caller's own upload.
  if v_file is not null and v_file not like ('submissions/' || v_adm || '/%') then
    raise exception 'Invalid file';
  end if;

  select * into v_existing from public.submissions
   where assignment_id = p_assignment_id and student_adm_no = v_adm
   for update;
  if found and v_existing.status = 'Graded' then
    raise exception 'This assignment has already been graded';
  end if;

  insert into public.submissions as s
    (assignment_id, student_adm_no, status, submitted_at, answer_text,
     attachment_url, file_name, file_type, file_size, updated_at)
  values
    (p_assignment_id, v_adm, 'Submitted', now(), v_text,
     v_file, case when v_file is null then null else left(p_file_name, 200) end,
     case when v_file is null then null else left(p_file_type, 120) end,
     case when v_file is null then null else p_file_size end, now())
  on conflict (assignment_id, student_adm_no) do update
     set status = 'Submitted', submitted_at = now(), answer_text = excluded.answer_text,
         attachment_url = excluded.attachment_url, file_name = excluded.file_name,
         file_type = excluded.file_type, file_size = excluded.file_size, updated_at = now()
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id, 'status', v_row.status, 'submitted_at', v_row.submitted_at,
    'late', v_a.deadline is not null and v_row.submitted_at > v_a.deadline);
end $$;

revoke execute on function
  public.submit_assignment(uuid, text, text, text, text, bigint),
  public.assignments_fill_school()
from public, anon;
grant execute on function public.submit_assignment(uuid, text, text, text, text, bigint) to authenticated;

-- 5. Grading (teachers) --------------------------------------------------------

-- Grade one student's work. Also records grades for work handed in on paper
-- (no submission row yet). Staff of the assignment's school only.
create or replace function public.grade_submission(
  p_assignment_id uuid, p_adm_no text, p_grade text, p_feedback text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_a public.assignments;
  v_st public.students;
  v_grade text := nullif(btrim(coalesce(p_grade, '')), '');
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
  v_num numeric;
begin
  select * into v_a from public.assignments where id = p_assignment_id;
  if not found or v_a.school_id is distinct from v_school then raise exception 'Assignment not found'; end if;
  select * into v_st from public.students where adm_no = p_adm_no;
  if not found or v_st.school_id is distinct from v_school or v_st.class is distinct from v_a.class then
    raise exception 'Student is not in this class';
  end if;

  if v_grade is null then raise exception 'Enter a grade'; end if;
  if char_length(v_grade) > 20 then raise exception 'Grade is too long (20 characters max)'; end if;
  if v_feedback is not null and char_length(v_feedback) > 5000 then raise exception 'Feedback is too long'; end if;
  -- A numeric grade must fit the assignment's points.
  if v_grade ~ '^\d+(\.\d+)?$' and v_a.points is not null then
    v_num := v_grade::numeric;
    if v_num > v_a.points then
      raise exception 'Grade % is more than the % points available', v_grade, v_a.points;
    end if;
  end if;

  insert into public.submissions (assignment_id, student_adm_no, status, grade, feedback, updated_at)
  values (p_assignment_id, p_adm_no, 'Graded', v_grade, v_feedback, now())
  on conflict (assignment_id, student_adm_no) do update
     set status = 'Graded', grade = v_grade, feedback = v_feedback, updated_at = now();

  insert into public.notifications
    (title, content, created_by, recipient_type, recipient_id, priority, notification_type, school_id)
  values ('Assignment graded',
          format('"%s" was graded: %s%s', v_a.name, v_grade,
                 case when v_a.points is not null and v_grade ~ '^\d+(\.\d+)?$' then '/' || v_a.points else '' end),
          coalesce(public._caller_tsc(), 'teacher'), 'student', p_adm_no, 'normal', 'announcement', v_school);
end $$;

-- Send handed-in work back so the student can change it and hand in again.
create or replace function public.return_submission(p_assignment_id uuid, p_adm_no text, p_note text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_a public.assignments;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_note is null then raise exception 'Tell the student what to change'; end if;
  select * into v_a from public.assignments where id = p_assignment_id;
  if not found or v_a.school_id is distinct from v_school then raise exception 'Assignment not found'; end if;

  update public.submissions
     set status = 'In progress', grade = null, feedback = left(v_note, 5000), updated_at = now()
   where assignment_id = p_assignment_id and student_adm_no = p_adm_no
     and status in ('Submitted', 'Graded');
  if not found then raise exception 'Nothing to return: this student has not handed in work'; end if;

  insert into public.notifications
    (title, content, created_by, recipient_type, recipient_id, priority, notification_type, school_id)
  values ('Work returned for changes',
          format('"%s": %s', v_a.name, v_note),
          coalesce(public._caller_tsc(), 'teacher'), 'student', p_adm_no, 'high', 'announcement', v_school);
end $$;

revoke execute on function
  public.grade_submission(uuid, text, text, text),
  public.return_submission(uuid, text, text)
from public, anon;
grant execute on function
  public.grade_submission(uuid, text, text, text),
  public.return_submission(uuid, text, text)
to authenticated;
