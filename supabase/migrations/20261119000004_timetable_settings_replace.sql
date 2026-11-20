-- ============================================================================
-- Timetable: per-school settings (shared bell schedule), teacher clash guard,
-- and an atomic replace used by the generate-timetable edge function.
--
-- * timetable_settings: one row per school. Holds the bell schedule
--   (start time, lesson length, changeover, breaks), the days, periods per day,
--   lessons per week per subject and the lower-grade class teachers. Every
--   screen (admin grid, teacher timetable, dashboard, reminders) reads times
--   from here, so they always agree.
-- * UNIQUE (school_id, teacher_id, day, period): a teacher can never be
--   double-booked, whatever writes the rows.
-- * replace_timetable(): deletes the school's old timetable, inserts the new
--   one and saves the settings in ONE transaction. Runs as the caller
--   (security invoker), so the existing RLS policies still apply and the
--   school always comes from the signed-in user, never from the request.
--
-- Run once in the SQL Editor.
-- ============================================================================

create table if not exists public.timetable_settings (
  school_id          uuid primary key references public.schools(id) on delete cascade,
  days               text[]  not null default array['Monday','Tuesday','Wednesday','Thursday','Friday'],
  periods_per_day    integer not null default 8  check (periods_per_day between 1 and 14),
  start_time         time    not null default '08:00',
  lesson_minutes     integer not null default 40 check (lesson_minutes between 10 and 180),
  changeover_minutes integer not null default 5  check (changeover_minutes between 0 and 60),
  -- [{ "after_period": 3, "minutes": 20, "label": "Tea Break" }, …]
  breaks             jsonb   not null default '[{"after_period":3,"minutes":20,"label":"Tea Break"},{"after_period":6,"minutes":80,"label":"Lunch Break"}]'::jsonb,
  -- { "math": 5, "english": 5, … }  (per school; subjects.lessons_per_week is global)
  subject_lessons    jsonb   not null default '{}'::jsonb,
  -- { "Grade 1": 12, … }  class name -> teachers.id of the class teacher
  lower_grades       jsonb   not null default '{}'::jsonb,
  updated_at         timestamptz not null default now(),
  updated_by         uuid default auth.uid()
);

alter table public.timetable_settings enable row level security;

drop policy if exists timetable_settings_read on public.timetable_settings;
create policy timetable_settings_read on public.timetable_settings
  for select to authenticated
  using (school_id = (select public.current_school_id()));

drop policy if exists timetable_settings_staff_write on public.timetable_settings;
create policy timetable_settings_staff_write on public.timetable_settings
  for all to authenticated
  using (school_id = (select public._staff_school()))
  with check (school_id = (select public._staff_school()));

grant select, insert, update, delete on public.timetable_settings to authenticated;

-- A teacher can only be in one place per period.
alter table public.timetable
  drop constraint if exists timetable_school_teacher_day_period_key;
alter table public.timetable
  add constraint timetable_school_teacher_day_period_key
  unique (school_id, teacher_id, day, period);

create index if not exists timetable_teacher_id_idx on public.timetable (teacher_id);

-- Atomic replace. p_lessons: [{class_name, subject, teacher_id, day, period}, …]
create or replace function public.replace_timetable(p_lessons jsonb, p_settings jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_count  integer;
begin
  if v_school is null then
    raise exception 'Only school staff can replace the timetable'
      using errcode = '42501';
  end if;
  if jsonb_typeof(p_lessons) <> 'array' then
    raise exception 'p_lessons must be a JSON array' using errcode = '22023';
  end if;

  insert into public.timetable_settings as s (
    school_id, days, periods_per_day, start_time, lesson_minutes,
    changeover_minutes, breaks, subject_lessons, lower_grades, updated_at, updated_by)
  values (
    v_school,
    coalesce((select array_agg(d) from jsonb_array_elements_text(p_settings->'days') d),
             array['Monday','Tuesday','Wednesday','Thursday','Friday']),
    coalesce((p_settings->>'periods_per_day')::int, 8),
    coalesce((p_settings->>'start_time')::time, '08:00'),
    coalesce((p_settings->>'lesson_minutes')::int, 40),
    coalesce((p_settings->>'changeover_minutes')::int, 5),
    coalesce(p_settings->'breaks', '[]'::jsonb),
    coalesce(p_settings->'subject_lessons', '{}'::jsonb),
    coalesce(p_settings->'lower_grades', '{}'::jsonb),
    now(), auth.uid())
  on conflict (school_id) do update set
    days               = excluded.days,
    periods_per_day    = excluded.periods_per_day,
    start_time         = excluded.start_time,
    lesson_minutes     = excluded.lesson_minutes,
    changeover_minutes = excluded.changeover_minutes,
    breaks             = excluded.breaks,
    subject_lessons    = excluded.subject_lessons,
    lower_grades       = excluded.lower_grades,
    updated_at         = excluded.updated_at,
    updated_by         = excluded.updated_by;

  delete from public.timetable where school_id = v_school;

  insert into public.timetable (school_id, class_name, subject, teacher_id, day, period)
  select v_school, l.class_name, l.subject, l.teacher_id, l.day, l.period
    from jsonb_to_recordset(p_lessons)
         as l(class_name text, subject text, teacher_id bigint, day text, period int);
  get diagnostics v_count = row_count;

  -- Teachers must belong to this school.
  if exists (
    select 1 from public.timetable t
      left join public.teachers te on te.id = t.teacher_id
     where t.school_id = v_school
       and t.teacher_id is not null
       and (te.id is null or te.school_id is distinct from v_school)
  ) then
    raise exception 'Timetable references a teacher from another school'
      using errcode = '23503';
  end if;

  return v_count;
end;
$$;

revoke all on function public.replace_timetable(jsonb, jsonb) from public, anon;
grant execute on function public.replace_timetable(jsonb, jsonb) to authenticated;
