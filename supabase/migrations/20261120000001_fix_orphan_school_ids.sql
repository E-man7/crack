-- Fix rows with no school_id (invisible in the app under school-scoped RLS).
-- Checked live 2026-11-20: 17 attendance rows, 12 assignments.
--
-- attendance: 12 rows were marked by teacher 79705 -> fill from that teacher's
--   school. The other 5 have no teacher and their students have no school_id,
--   so there is nothing to fill from -> delete.
-- assignments: 12 test rows from 2025; created_by is null or a deleted auth user,
--   so no school can be derived -> delete (0 submissions; 4 assignment_files rows
--   cascade, their storage objects are left in place).

begin;

update public.attendance a
   set school_id = t.school_id
  from public.teachers t
 where a.school_id is null
   and t.tsc_number = a.teacher_tsc_number
   and t.school_id is not null;

delete from public.attendance
 where school_id is null
   and id in (
     'c82bb3e5-dc6e-4181-a2b7-216162c6c8a2',
     '90e53176-09d5-4948-adbe-1b3a591e3a06',
     'b1d81334-1d3a-41af-ae31-4fc99c92799a',
     'c8218e95-00fc-4c65-80be-6b15da903c1d',
     '6d4a2cb4-55ed-4935-847b-efefa92fb999'
   );

delete from public.assignments
 where school_id is null
   and id in (
     '7a4fd7a9-4edb-4fc0-9c60-72e86cdcc6be',
     'db97a95c-239f-4383-a34d-68e480aabb8b',
     'daa0287c-53eb-474a-be9c-1799bfef3bde',
     '16dc4e1b-0830-4056-b4e5-70c7a0ae8f5d',
     '1b87d8c4-7422-40a0-a543-18cf6f315980',
     '4cbedf75-30b6-4232-a7c1-3a74fc54c593',
     '6265e32d-7138-4521-b067-11106b57bd2f',
     '421f4cfe-323e-4b42-b358-a4a0dac1a775',
     '0c85bf58-3aad-4591-bd3b-14791eb443f1',
     '99d4fc6d-0122-4223-868c-df8a0f703b37',
     'e417bd12-90b1-4eb6-990e-912adc5ef80c',
     '173cfbd2-c860-44b4-958e-9b2636d653d0'
   );

-- Expect 0 / 0.
select (select count(*) from public.attendance  where school_id is null) as attendance_orphans,
       (select count(*) from public.assignments where school_id is null) as assignment_orphans;

commit;
