-- ============================================================================
-- trip_staff_assignments.trip_id and student_trip_status.trip_id were created
-- with foreign keys to routes(id) (constraints named route_assignments_* /
-- student_route_status_*). Both columns hold TRIP ids. Re-point them at
-- trips(id), and give both tables school-scoped read access like trips.
-- Run once in the SQL Editor; the whole script is one transaction.
-- ============================================================================

-- 1. Drop the wrong foreign keys.
alter table public.trip_staff_assignments drop constraint if exists route_assignments_route_id_fkey;
alter table public.student_trip_status    drop constraint if exists student_route_status_route_id_fkey;

-- 2. Rows that do not reference an existing trip can never be valid.
--    (They referenced route ids; all routes have been deleted, so normally none remain.)
delete from public.trip_staff_assignments a
 where not exists (select 1 from public.trips t where t.id = a.trip_id);
delete from public.student_trip_status s
 where not exists (select 1 from public.trips t where t.id = s.trip_id);

-- 3. Correct foreign keys (rows go with their trip).
alter table public.trip_staff_assignments drop constraint if exists trip_staff_assignments_trip_id_fkey;
alter table public.trip_staff_assignments
  add constraint trip_staff_assignments_trip_id_fkey
  foreign key (trip_id) references public.trips(id) on delete cascade;

alter table public.student_trip_status drop constraint if exists student_trip_status_trip_id_fkey;
alter table public.student_trip_status
  add constraint student_trip_status_trip_id_fkey
  foreign key (trip_id) references public.trips(id) on delete cascade;

-- One status row per student per trip.
create unique index if not exists student_trip_status_trip_student_uq
  on public.student_trip_status (trip_id, student_adm_no);

create index if not exists trip_staff_assignments_trip_idx on public.trip_staff_assignments (trip_id);

-- 4. Read access: same school as the trip (writes stay service-role / RPC only).
do $$
declare v_tbl text; v_pol record;
begin
  foreach v_tbl in array array['trip_staff_assignments','student_trip_status'] loop
    for v_pol in select policyname from pg_policies where schemaname = 'public' and tablename = v_tbl loop
      execute format('drop policy %I on public.%I', v_pol.policyname, v_tbl);
    end loop;
    execute format('alter table public.%I enable row level security', v_tbl);
  end loop;
end $$;

create policy trip_staff_assignments_read on public.trip_staff_assignments
  for select to authenticated using (exists (
    select 1 from public.trips t
     where t.id = trip_staff_assignments.trip_id and t.school_id = public.current_school_id()));

create policy student_trip_status_read on public.student_trip_status
  for select to authenticated using (exists (
    select 1 from public.trips t
     where t.id = student_trip_status.trip_id and t.school_id = public.current_school_id()));
