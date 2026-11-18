-- ============================================================================
-- Fleet integrity + live positions.
--   1. buses.school_id required (once every bus has one).
--   2. RLS on buses: school members read, staff of that school write.
--   3. A bus on a running trip cannot be set inactive/maintenance.
--   4. active_trip_positions(): live position, stop progress and ETA for the
--      caller's school (current_trip_locations stores PostGIS, which the app
--      cannot read directly).
-- Requires migrations …0001–…0003. Run once in the SQL Editor (one transaction).
-- ============================================================================

set search_path = public, extensions;

-- ----------------------------------------------------------------------------
-- 1. buses.school_id NOT NULL
-- ----------------------------------------------------------------------------
-- Buses created by the old Buses tab had no school. With a single school they
-- are backfilled (also done in …0003); with several, they must be fixed by hand.
do $$
declare v_missing text;
begin
  if (select count(*) from public.schools) = 1 then
    update public.buses set school_id = (select id from public.schools) where school_id is null;
  end if;

  select string_agg(plate_number, ', ') into v_missing from public.buses where school_id is null;
  if v_missing is null then
    alter table public.buses alter column school_id set not null;
  else
    raise warning 'buses.school_id left nullable: set school_id for % and re-run this block', v_missing;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2. RLS on buses
-- ----------------------------------------------------------------------------
-- TRUE when the caller is staff of p_school (callable from policies).
create or replace function public.is_staff_of(p_school uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select p_school is not null and p_school = public._staff_school();
$$;

revoke execute on function public.is_staff_of(uuid) from public, anon;
grant  execute on function public.is_staff_of(uuid) to authenticated;

do $$
declare v_pol record;
begin
  for v_pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'buses' loop
    execute format('drop policy %I on public.buses', v_pol.policyname);
  end loop;
end $$;

alter table public.buses enable row level security;

create policy buses_read on public.buses
  for select to authenticated using (school_id = public.current_school_id());

create policy buses_insert on public.buses
  for insert to authenticated with check (public.is_staff_of(school_id));

create policy buses_update on public.buses
  for update to authenticated
  using (public.is_staff_of(school_id))
  with check (public.is_staff_of(school_id));

create policy buses_delete on public.buses
  for delete to authenticated using (public.is_staff_of(school_id));

-- ----------------------------------------------------------------------------
-- 3. A running bus stays active
-- ----------------------------------------------------------------------------
create or replace function public.buses_guard_running()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.status <> 'active' and old.status = 'active'
     and exists (select 1 from public.trips
                  where bus_id = new.id and status in ('boarding','active','at_stop')) then
    raise exception 'Bus % is on a running trip. Finish or cancel the trip before setting it to %.',
      new.plate_number, new.status;
  end if;
  if new.school_id is distinct from old.school_id
     and exists (select 1 from public.trips
                  where bus_id = new.id and status not in ('completed','cancelled')) then
    raise exception 'Bus % has upcoming trips and cannot move to another school', new.plate_number;
  end if;
  return new;
end $$;

drop trigger if exists buses_guard_running on public.buses;
create trigger buses_guard_running
  before update of status, school_id on public.buses
  for each row execute function public.buses_guard_running();

-- ----------------------------------------------------------------------------
-- 4. Live positions for the dashboard
-- ----------------------------------------------------------------------------
-- stops_completed: stops the bus has reached (next_stop_order - 1).
-- eta_minutes:     straight-line distance to the next stop at current speed
--                  (or 20 km/h when stopped / unknown), rounded up. NULL when
--                  there is no position or no next stop.
create or replace function public.active_trip_positions()
returns table (
  trip_id uuid, lat double precision, lng double precision,
  speed double precision, heading double precision, position_at timestamptz,
  stops_total integer, stops_completed integer,
  next_stop_name text, eta_minutes integer)
language sql stable security definer
set search_path = public, extensions
as $$
  select t.id,
         ST_Y(l.location::geometry), ST_X(l.location::geometry),
         l.speed, l.heading, l.updated_at,
         (select count(*)::int from public.stops s where s.route_id = t.route_id),
         greatest(t.next_stop_order - 1, 0),
         ns.stop_name,
         case when l.location is null or ns.id is null then null
              else ceil(ST_Distance(l.location::geography, ns.location::geography)
                        / greatest(coalesce(l.speed, 0), 5.5) / 60)::int
         end
    from public.trips t
    left join public.current_trip_locations l on l.trip_id = t.id
    left join lateral (
      select s.id, s.stop_name, s.location
        from public.stops s
       where s.route_id = t.route_id and s.order_number >= t.next_stop_order
       order by s.order_number
       limit 1) ns on true
   where t.school_id = public.current_school_id()
     and t.status in ('boarding','active','at_stop');
$$;

revoke execute on function public.active_trip_positions() from public, anon;
grant  execute on function public.active_trip_positions() to authenticated;
