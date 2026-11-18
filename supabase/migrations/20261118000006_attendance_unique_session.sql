-- ============================================================================
-- Attendance: one record per student per day per session.
--   The Classes tab checks for existing rows before inserting, but two devices
--   submitting at the same moment could both pass that check. This index makes
--   the database reject the second insert (error 23505, which the app reports).
-- Existing duplicates are NOT deleted: if any exist, the index is skipped and a
-- warning lists how many, so they can be reviewed by hand and this re-run.
-- Run once in the SQL Editor.
-- ============================================================================

do $$
declare v_dupes integer;
begin
  select count(*) into v_dupes
    from (select 1
            from public.attendance
           group by adm_no, date, session
          having count(*) > 1) d;

  if v_dupes = 0 then
    create unique index if not exists attendance_student_day_session_key
      on public.attendance (adm_no, date, session);
  else
    raise warning 'attendance has % duplicated (adm_no, date, session) groups; unique index not created. Remove the duplicates and re-run this block.', v_dupes;
  end if;
end $$;
