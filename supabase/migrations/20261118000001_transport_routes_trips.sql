-- ============================================================================
-- Transport: routes, stops, trips — integrity, transactional RPCs, lifecycle,
-- recurring schedules, trip state machine, and row-level security.
--
-- Design:
--   * All writes to routes / stops / trips / route_schedules go through the
--     SECURITY DEFINER functions below (each one is a single transaction).
--     Clients only get SELECT via RLS (section 10).
--   * Trip status transitions are enforced by a trigger, so no code path
--     (client, RPC, edge function, cron) can make an illegal transition, and
--     every transition writes exactly one trip_events row.
--   * Stop order is derived from route direction:
--       pickup  → [first pickup … last pickup, SCHOOL]
--       dropoff → [SCHOOL, first drop … last drop]
-- ============================================================================

set search_path = public, extensions;

create extension if not exists postgis   with schema extensions;
create extension if not exists btree_gist with schema extensions;

-- ----------------------------------------------------------------------------
-- 1. Identity helpers
-- ----------------------------------------------------------------------------

alter table public.schools
  add column if not exists timezone text not null default 'Africa/Nairobi';

-- School of the signed-in user (staff via TSC number, parents/students via
-- admission number). Mirrors utils/schoolFilter.getCurrentUserSchoolId.
create or replace function public.current_school_id()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select t.school_id from public.teachers t
      where t.tsc_number = coalesce(
              nullif(auth.jwt() -> 'user_metadata' ->> 'tsc_number', ''),
              (select u.tsc_number from public.users u where u.id = auth.uid()))
      limit 1),
    (select s.school_id from public.students s
      where s.adm_no = coalesce(
              nullif(auth.jwt() -> 'user_metadata' ->> 'adm_no', ''),
              (select u.adm_no from public.users u where u.id = auth.uid()))
      limit 1)
  );
$$;

-- School of the signed-in STAFF member (teachers only, never parents), or NULL.
create or replace function public._staff_school()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select t.school_id
    from public.teachers t
   where t.tsc_number = coalesce(
           nullif(auth.jwt() -> 'user_metadata' ->> 'tsc_number', ''),
           (select u.tsc_number from public.users u where u.id = auth.uid()))
   limit 1;
$$;

-- School of the signed-in STAFF member, or an error.
create or replace function public.require_staff_school()
returns uuid
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null then
    raise exception 'Not authorised: a staff account linked to a school is required'
      using errcode = '42501';
  end if;
  return v_school;
end $$;

-- Drivers can be linked to a login so they can operate their own trips.
alter table public.drivers
  add column if not exists user_id uuid unique references auth.users(id) on delete set null;

-- ----------------------------------------------------------------------------
-- 2. Routes
-- ----------------------------------------------------------------------------

-- Default 'pending' violated the status CHECK constraint.
alter table public.routes alter column status set default 'draft';

update public.routes set direction = 'pickup' where direction is null;
alter table public.routes alter column direction set not null;

alter table public.routes
  add column if not exists path_geojson jsonb,              -- road-following LineString
  add column if not exists distance_m   double precision,
  add column if not exists duration_s   double precision,
  add column if not exists updated_at   timestamptz not null default now();

-- ----------------------------------------------------------------------------
-- 3. Stops
-- ----------------------------------------------------------------------------

-- The app reads/writes latitude/longitude; PostGIS `location` is kept in sync
-- for distance queries.
alter table public.stops
  add column if not exists latitude  double precision,
  add column if not exists longitude double precision;

update public.stops
   set latitude  = ST_Y(location::geometry),
       longitude = ST_X(location::geometry)
 where (latitude is null or longitude is null) and location is not null;

create or replace function public.stops_sync_location()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  if new.latitude is null or new.longitude is null then
    raise exception 'Stop latitude and longitude are required';
  end if;
  if new.latitude not between -90 and 90 or new.longitude not between -180 and 180 then
    raise exception 'Stop coordinates are out of range';
  end if;
  new.location := ST_SetSRID(ST_MakePoint(new.longitude, new.latitude), 4326);
  return new;
end $$;

drop trigger if exists stops_sync_location on public.stops;
create trigger stops_sync_location
  before insert or update of latitude, longitude on public.stops
  for each row execute function public.stops_sync_location();

update public.stops
   set geofence_radius = least(500, greatest(10, coalesce(geofence_radius, 100))),
       is_school       = coalesce(is_school, false);

alter table public.stops
  alter column geofence_radius set not null,
  alter column is_school       set not null;

alter table public.stops drop constraint if exists stops_geofence_radius_chk;
alter table public.stops
  add constraint stops_geofence_radius_chk check (geofence_radius between 10 and 500);

-- At most one school stop per route.
create unique index if not exists stops_one_school_per_route
  on public.stops (route_id) where is_school;

-- The pre-existing unique(route_id, order_number) is NOT deferrable, so it is
-- checked row by row and any renumbering that swaps positions fails. It is
-- replaced by the deferrable stops_route_order_key below (same rule).
alter table public.stops drop constraint if exists unique_route_stop_order;
drop index if exists public.unique_route_stop_order;
alter table public.stops drop constraint if exists stops_route_order_key;

-- Writes ordered ids into order_number. School position comes from the
-- route direction. Clears the cached road path and bumps route_version.
create or replace function public._apply_stop_order(p_route_id uuid, p_ids uuid[])
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_dir     text;
  v_n       int := coalesce(array_length(p_ids, 1), 0);
  v_offset  int;
begin
  select direction into v_dir from public.routes where id = p_route_id;
  v_offset := case when v_dir = 'dropoff' then 1 else 0 end;

  set constraints public.stops_route_order_key deferred;

  update public.stops s
     set order_number = o.ord + v_offset
    from unnest(p_ids) with ordinality as o(id, ord)
   where s.id = o.id and s.route_id = p_route_id;

  update public.stops
     set order_number = case when v_dir = 'dropoff' then 1 else v_n + 1 end
   where route_id = p_route_id and is_school;

  update public.routes
     set path_geojson = null, distance_m = null, duration_s = null,
         route_version = route_version + 1, updated_at = now()
   where id = p_route_id;
end $$;

-- Non-school stop ids of a route in their current order.
create or replace function public._route_stop_ids(p_route_id uuid)
returns uuid[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(array_agg(id order by order_number, created_at), '{}')
    from public.stops
   where route_id = p_route_id and not is_school;
$$;

-- Routes created by the old app often have no stops at all (its inserts used
-- latitude/longitude columns that did not exist, and errors were ignored).
-- Give every route of a located school its school stop; the normalisation
-- below moves it to the correct end for the route's direction.
insert into public.stops (route_id, stop_name, latitude, longitude, order_number, is_school, geofence_radius)
select r.id, coalesce(sc.school_name, 'School'), sc.latitude, sc.longitude,
       coalesce((select max(order_number) from public.stops x where x.route_id = r.id), 0) + 1,
       true, 100
  from public.routes r
  join public.schools sc on sc.id = r.school_id
 where sc.latitude is not null and sc.longitude is not null
   and not exists (select 1 from public.stops s where s.route_id = r.id and s.is_school);

-- One-time normalisation of existing stops (runs while no order constraint
-- exists, so duplicates/gaps can be renumbered freely):
--  * order_number becomes 1..n with no gaps or duplicates;
--  * the school goes first on dropoff routes and last on pickup routes;
--  * pickup routes still in the old layout [SCHOOL, …, END] (school first)
--    are reversed, because the bus actually travels END → … → SCHOOL.
--    Routes already in the new layout are left in order, so re-running is safe.
with legacy_pickup as (
  select r.id
    from public.routes r
   where r.direction = 'pickup'
     and exists (select 1 from public.stops s
                  where s.route_id = r.id and s.is_school
                    and s.order_number = (select min(order_number) from public.stops x where x.route_id = r.id))
),
ordered as (
  select s.id,
         row_number() over (
           partition by s.route_id
           order by
             case when s.is_school then (case when r.direction = 'dropoff' then 0 else 2 end) else 1 end,
             case when lp.id is not null then -s.order_number else s.order_number end,
             s.created_at) as rn
    from public.stops s
    join public.routes r on r.id = s.route_id
    left join legacy_pickup lp on lp.id = r.id
)
update public.stops s set order_number = o.rn
  from ordered o
 where s.id = o.id and s.order_number is distinct from o.rn;

alter table public.stops
  add constraint stops_route_order_key unique (route_id, order_number)
  deferrable initially immediate;

-- Stored straight-line/old paths no longer match; they are recomputed by the app.
update public.routes set path_geojson = null, distance_m = null, duration_s = null;

-- School stops mirror the school record (location + name).
update public.stops s
   set latitude = sc.latitude, longitude = sc.longitude,
       stop_name = coalesce(sc.school_name, 'School')
  from public.routes r join public.schools sc on sc.id = r.school_id
 where s.route_id = r.id and s.is_school
   and sc.latitude is not null and sc.longitude is not null;

create or replace function public.schools_sync_school_stops()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.latitude is null or new.longitude is null then
    return new;
  end if;
  if (new.latitude, new.longitude, new.school_name)
     is distinct from (old.latitude, old.longitude, old.school_name) then
    update public.stops s
       set latitude = new.latitude, longitude = new.longitude,
           stop_name = coalesce(new.school_name, 'School')
      from public.routes r
     where s.route_id = r.id and r.school_id = new.id and s.is_school;
  end if;
  if (new.latitude, new.longitude) is distinct from (old.latitude, old.longitude) then
    update public.routes
       set path_geojson = null, distance_m = null, duration_s = null,
           route_version = route_version + 1, updated_at = now()
     where school_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists schools_sync_school_stops on public.schools;
create trigger schools_sync_school_stops
  after update of latitude, longitude, school_name on public.schools
  for each row execute function public.schools_sync_school_stops();

-- ----------------------------------------------------------------------------
-- 4. Route validation
-- ----------------------------------------------------------------------------

-- Pairs of stops on a route whose geofences overlap.
create or replace function public.route_geofence_conflicts(p_route_id uuid)
returns table (stop_a_id uuid, stop_a_name text, stop_b_id uuid, stop_b_name text,
               distance_m double precision, required_m integer)
language sql stable security definer
set search_path = public, extensions
as $$
  select a.id, a.stop_name, b.id, b.stop_name,
         ST_Distance(a.location::geography, b.location::geography),
         a.geofence_radius + b.geofence_radius
    from public.stops a
    join public.stops b on b.route_id = a.route_id and b.order_number > a.order_number
   where a.route_id = p_route_id
     and ST_DWithin(a.location::geography, b.location::geography,
                    a.geofence_radius + b.geofence_radius)
     and exists (select 1 from public.routes r
                  where r.id = p_route_id
                    and (r.school_id = public.current_school_id() or auth.role() = 'service_role'))
   order by a.order_number, b.order_number;
$$;

-- Human-readable problems that prevent a route from being active.
create or replace function public._route_problems(p_route_id uuid)
returns text[]
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_problems text[] := '{}';
  v_total int; v_school int; v_c record;
begin
  select count(*), count(*) filter (where is_school)
    into v_total, v_school
    from public.stops where route_id = p_route_id;

  if v_school <> 1 then
    v_problems := v_problems || 'Route must contain the school stop'::text;
  end if;
  if v_total - v_school < 1 then
    v_problems := v_problems || 'Route needs at least one stop besides the school'::text;
  end if;

  for v_c in
    select a.stop_name an, b.stop_name bn,
           round(ST_Distance(a.location::geography, b.location::geography)) d,
           a.geofence_radius + b.geofence_radius req
      from public.stops a
      join public.stops b on b.route_id = a.route_id and b.order_number > a.order_number
     where a.route_id = p_route_id
       and ST_DWithin(a.location::geography, b.location::geography,
                      a.geofence_radius + b.geofence_radius)
  loop
    v_problems := v_problems || format(
      'Geofences of "%s" and "%s" overlap (%s m apart, need > %s m)',
      v_c.an, v_c.bn, v_c.d, v_c.req);
  end loop;

  return v_problems;
end $$;

create or replace function public.route_problems(p_route_id uuid)
returns text[]
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform 1 from public.routes where id = p_route_id and school_id = public.current_school_id();
  if not found then raise exception 'Route not found'; end if;
  return public._route_problems(p_route_id);
end $$;

-- Loads a route owned by the caller's school and locks it.
-- p_for_edit: also forbids archived routes and routes with a trip in progress.
create or replace function public._lock_route(p_route_id uuid, p_for_edit boolean)
returns public.routes
language plpgsql security definer
set search_path = public
as $$
declare v_route public.routes; v_school uuid := public.require_staff_school();
begin
  select * into v_route from public.routes
   where id = p_route_id and school_id = v_school
   for update;
  if not found then raise exception 'Route not found'; end if;

  if p_for_edit then
    if v_route.status = 'archived' then
      raise exception 'Archived routes cannot be edited. Restore it to draft first.';
    end if;
    if exists (select 1 from public.trips
                where route_id = p_route_id and status in ('boarding','active','at_stop')) then
      raise exception 'This route has a trip in progress. Edit it after the trip ends.';
    end if;
  end if;
  return v_route;
end $$;

-- After a structural edit, an ACTIVE route must still be valid.
create or replace function public._assert_active_route_valid(p_route_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_status text; v_p text[];
begin
  select status into v_status from public.routes where id = p_route_id;
  if v_status = 'active' then
    v_p := public._route_problems(p_route_id);
    if cardinality(v_p) > 0 then
      raise exception 'Change would make this active route invalid: %', array_to_string(v_p, '; ');
    end if;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Route RPCs
-- ----------------------------------------------------------------------------

create or replace function public.create_route(
  p_name text, p_direction text,
  p_terminal_name text, p_terminal_lat double precision, p_terminal_lng double precision)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_sc public.schools;
  v_route uuid; v_school_stop uuid; v_terminal uuid;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Route name is required'; end if;
  if p_direction not in ('pickup','dropoff') then raise exception 'Invalid direction'; end if;

  select * into v_sc from public.schools where id = v_school;
  if v_sc.latitude is null or v_sc.longitude is null then
    raise exception 'Set the school location before creating routes';
  end if;

  begin
    insert into public.routes (school_id, name, direction, status)
    values (v_school, trim(p_name), p_direction, 'draft')
    returning id into v_route;
  exception when unique_violation then
    raise exception 'A route named "%" already exists', trim(p_name);
  end;

  insert into public.stops (route_id, stop_name, latitude, longitude, order_number, is_school, geofence_radius)
  values (v_route, coalesce(v_sc.school_name, 'School'), v_sc.latitude, v_sc.longitude, 1, true, 100)
  returning id into v_school_stop;

  insert into public.stops (route_id, stop_name, latitude, longitude, order_number, is_school, geofence_radius)
  values (v_route, coalesce(nullif(trim(p_terminal_name), ''),
                            case when p_direction = 'pickup' then 'First pickup' else 'Final drop-off' end),
          p_terminal_lat, p_terminal_lng, 2, false, 100)
  returning id into v_terminal;

  perform public._apply_stop_order(v_route, array[v_terminal]);
  return v_route;
end $$;

create or replace function public.update_route(p_route_id uuid, p_name text, p_direction text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_route public.routes := public._lock_route(p_route_id, true); v_n int;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Route name is required'; end if;
  if p_direction not in ('pickup','dropoff') then raise exception 'Invalid direction'; end if;

  if p_direction <> v_route.direction then
    select count(*) into v_n from public.trips
     where route_id = p_route_id and status = 'scheduled';
    if v_n > 0 then
      raise exception 'Cancel the % upcoming trip(s) on this route before changing its direction', v_n;
    end if;
    if exists (select 1 from public.route_schedules
                where route_id = p_route_id and is_active and trip_type <> 'special') then
      raise exception 'Disable this route''s recurring schedules before changing its direction';
    end if;
  end if;

  begin
    update public.routes
       set name = trim(p_name), direction = p_direction, updated_at = now()
     where id = p_route_id;
  exception when unique_violation then
    raise exception 'A route named "%" already exists', trim(p_name);
  end;

  if p_direction <> v_route.direction then
    -- The bus now travels the same road the other way: reverse the stops.
    perform public._apply_stop_order(p_route_id,
      array(select t.id
              from unnest(public._route_stop_ids(p_route_id)) with ordinality as t(id, o)
             order by t.o desc));
  end if;
end $$;

create or replace function public.set_route_status(p_route_id uuid, p_status text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_route public.routes := public._lock_route(p_route_id, false); v_p text[]; v_n int;
begin
  if p_status not in ('draft','active','archived') then raise exception 'Invalid status'; end if;
  if p_status = v_route.status then return; end if;

  if p_status = 'active' then
    v_p := public._route_problems(p_route_id);
    if cardinality(v_p) > 0 then
      raise exception 'Route cannot be activated: %', array_to_string(v_p, '; ');
    end if;
  else
    -- Leaving 'active': nothing may still depend on it.
    select count(*) into v_n from public.trips
     where route_id = p_route_id and status in ('scheduled','boarding','active','at_stop');
    if v_n > 0 then
      raise exception 'Route has % upcoming or running trip(s). Cancel or finish them first.', v_n;
    end if;
    update public.route_schedules set is_active = false where route_id = p_route_id;
  end if;

  update public.routes set status = p_status, updated_at = now() where id = p_route_id;
end $$;

create or replace function public.delete_route(p_route_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_route public.routes := public._lock_route(p_route_id, false); v_n int;
begin
  select count(*) into v_n from public.trips where route_id = p_route_id;
  if v_n > 0 then
    raise exception 'Route has % trip(s) in its history and cannot be deleted. Archive it instead.', v_n;
  end if;
  select count(*) into v_n from public.students where route_id = p_route_id;
  if v_n > 0 then
    raise exception '% student(s) are assigned to this route. Reassign them first.', v_n;
  end if;

  begin
    delete from public.route_schedules where route_id = p_route_id;
    delete from public.stops where route_id = p_route_id;
    delete from public.routes where id = p_route_id;
  exception when foreign_key_violation then
    raise exception 'Route is referenced by other records and cannot be deleted. Archive it instead.';
  end;
end $$;

-- p_index: 0-based position among the non-school stops. NULL = default
-- (dropoff: just before the final drop-off; pickup: just before the school).
create or replace function public.add_stop(
  p_route_id uuid, p_name text, p_lat double precision, p_lng double precision,
  p_radius integer default 100, p_index integer default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_route public.routes := public._lock_route(p_route_id, true);
  v_ids uuid[] := public._route_stop_ids(p_route_id);
  v_n int := coalesce(array_length(v_ids, 1), 0);
  v_idx int; v_id uuid;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Stop name is required'; end if;

  v_idx := coalesce(p_index,
                    case when v_route.direction = 'dropoff' then greatest(v_n - 1, 0) else v_n end);
  if v_idx < 0 or v_idx > v_n then raise exception 'Invalid stop position'; end if;

  insert into public.stops (route_id, stop_name, latitude, longitude, order_number, is_school, geofence_radius)
  values (p_route_id, trim(p_name), p_lat, p_lng,
          (select coalesce(max(order_number), 0) + 1 from public.stops where route_id = p_route_id),
          false, coalesce(p_radius, 100))
  returning id into v_id;

  perform public._apply_stop_order(p_route_id, v_ids[1:v_idx] || v_id || v_ids[v_idx + 1:v_n]);
  perform public._assert_active_route_valid(p_route_id);
  return v_id;
end $$;

-- School stops: only the geofence radius is editable (location/name follow the school).
create or replace function public.update_stop(
  p_stop_id uuid, p_name text, p_lat double precision, p_lng double precision, p_radius integer)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_stop public.stops; v_moved boolean;
begin
  select * into v_stop from public.stops where id = p_stop_id;
  if not found then raise exception 'Stop not found'; end if;
  perform public._lock_route(v_stop.route_id, true);

  if v_stop.is_school then
    update public.stops set geofence_radius = p_radius where id = p_stop_id;
  else
    if coalesce(trim(p_name), '') = '' then raise exception 'Stop name is required'; end if;
    v_moved := (p_lat, p_lng) is distinct from (v_stop.latitude, v_stop.longitude);
    update public.stops
       set stop_name = trim(p_name), latitude = p_lat, longitude = p_lng, geofence_radius = p_radius
     where id = p_stop_id;
    if v_moved then
      update public.routes
         set path_geojson = null, distance_m = null, duration_s = null,
             route_version = route_version + 1, updated_at = now()
       where id = v_stop.route_id;
    end if;
  end if;
  perform public._assert_active_route_valid(v_stop.route_id);
end $$;

create or replace function public.remove_stop(p_stop_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_stop public.stops;
begin
  select * into v_stop from public.stops where id = p_stop_id;
  if not found then raise exception 'Stop not found'; end if;
  perform public._lock_route(v_stop.route_id, true);

  if v_stop.is_school then raise exception 'The school stop cannot be removed'; end if;
  if cardinality(public._route_stop_ids(v_stop.route_id)) <= 1 then
    raise exception 'A route needs at least one stop besides the school';
  end if;

  update public.trips set current_stop_id = null where current_stop_id = p_stop_id;
  delete from public.stops where id = p_stop_id;
  perform public._apply_stop_order(v_stop.route_id, public._route_stop_ids(v_stop.route_id));
end $$;

-- p_ids: every non-school stop id of the route, in the desired order.
create or replace function public.reorder_stops(p_route_id uuid, p_ids uuid[])
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_current uuid[];
begin
  perform public._lock_route(p_route_id, true);
  v_current := public._route_stop_ids(p_route_id);
  if cardinality(p_ids) <> cardinality(v_current)
     or not (p_ids @> v_current and v_current @> p_ids) then
    raise exception 'Stop list is out of date. Refresh and try again.';
  end if;
  perform public._apply_stop_order(p_route_id, p_ids);
end $$;

-- Stores the road-following path. Ignored if the stops changed since the
-- client read p_route_version (prevents saving a stale path).
create or replace function public.set_route_path(
  p_route_id uuid, p_route_version integer, p_geojson jsonb,
  p_distance_m double precision, p_duration_s double precision)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school();
begin
  if (p_geojson ->> 'type') is distinct from 'LineString' then
    raise exception 'Path must be a GeoJSON LineString';
  end if;
  update public.routes
     set path_geojson = p_geojson, distance_m = p_distance_m, duration_s = p_duration_s
   where id = p_route_id and school_id = v_school and route_version = p_route_version;
  return found;
end $$;

-- ----------------------------------------------------------------------------
-- 6. Trips: columns, constraints, state machine
-- ----------------------------------------------------------------------------

alter table public.trips
  add column if not exists current_stop_id uuid references public.stops(id) on delete set null,
  add column if not exists next_stop_order integer not null default 1,
  add column if not exists cancel_reason   text,
  add column if not exists cancelled_at    timestamptz;

update public.trips
   set scheduled_end = scheduled_start + interval '90 minutes'
 where scheduled_end is null and scheduled_start is not null;

alter table public.trips drop constraint if exists trips_trip_type_chk;
alter table public.trips
  add constraint trips_trip_type_chk
  check (trip_type in ('morning','afternoon','special')) not valid;

alter table public.trips drop constraint if exists trips_schedule_window_chk;
alter table public.trips
  add constraint trips_schedule_window_chk
  check (scheduled_start is null or scheduled_end > scheduled_start) not valid;

-- Recurring schedules (referenced by trips.schedule_id).
create table if not exists public.route_schedules (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  school_id        uuid not null references public.schools(id),
  route_id         uuid not null references public.routes(id) on delete cascade,
  bus_id           uuid not null references public.buses(id),
  driver_id        uuid references public.drivers(id),
  trip_type        text not null check (trip_type in ('morning','afternoon','special')),
  departure_time   time not null,
  duration_minutes integer check (duration_minutes between 10 and 360),
  weekdays         smallint[] not null default '{1,2,3,4,5}'
                   check (cardinality(weekdays) > 0 and weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  start_date       date not null,
  end_date         date,
  is_active        boolean not null default true,
  check (end_date is null or end_date >= start_date)
);

alter table public.trips
  add column if not exists schedule_id uuid references public.route_schedules(id) on delete set null;

-- A generated trip is never regenerated for the same date, even if cancelled.
create unique index if not exists trips_schedule_date_uq
  on public.trips (schedule_id, trip_date) where schedule_id is not null;

-- Trips that were never started and whose window has passed.
create or replace function public.expire_stale_trips()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare v_n int;
begin
  update public.trips
     set status = 'cancelled', cancel_reason = 'Expired: trip was never started'
   where status = 'scheduled' and scheduled_end < now();
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Status guard + timestamps (single source of truth for transitions).
create or replace function public.trips_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();

  if tg_op = 'INSERT' then
    if new.status <> 'scheduled' then
      raise exception 'New trips must start in status "scheduled"';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if not ((old.status, new.status) in (
         ('scheduled','boarding'), ('scheduled','cancelled'),
         ('boarding','active'),    ('boarding','cancelled'),
         ('active','at_stop'),     ('active','completed'),  ('active','cancelled'),
         ('at_stop','active'),     ('at_stop','completed'), ('at_stop','cancelled'))) then
      raise exception 'INVALID TRIP TRANSITION: % -> %', old.status, new.status;
    end if;

    if new.status = 'boarding' then
      new.actual_start := coalesce(new.actual_start, now());
    elsif new.status = 'completed' then
      new.actual_end := coalesce(new.actual_end, now());
    elsif new.status = 'cancelled' then
      new.cancelled_at := coalesce(new.cancelled_at, now());
      if old.actual_start is not null then
        new.actual_end := coalesce(new.actual_end, now());
      end if;
    end if;
  end if;

  if old.status <> 'scheduled'
     and (new.route_id, new.bus_id, new.driver_id, new.scheduled_start, new.scheduled_end, new.trip_type)
         is distinct from
         (old.route_id, old.bus_id, old.driver_id, old.scheduled_start, old.scheduled_end, old.trip_type) then
    raise exception 'Only scheduled trips can be changed';
  end if;

  return new;
end $$;

drop trigger if exists trips_before_write on public.trips;
create trigger trips_before_write
  before insert or update on public.trips
  for each row execute function public.trips_before_write();

-- Cross-table consistency: same school, type matches direction, usable
-- route/bus/driver at scheduling time.
create or replace function public.trips_validate_refs()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare v_route public.routes; v_bus public.buses; v_driver public.drivers;
begin
  select * into v_route from public.routes where id = new.route_id;
  if v_route.school_id is distinct from new.school_id then
    raise exception 'Route does not belong to this school';
  end if;
  if (new.trip_type = 'morning'   and v_route.direction <> 'pickup')
  or (new.trip_type = 'afternoon' and v_route.direction <> 'dropoff') then
    raise exception 'A % trip needs a % route', new.trip_type,
      case when new.trip_type = 'morning' then 'pickup' else 'dropoff' end;
  end if;

  if new.bus_id is not null then
    select * into v_bus from public.buses where id = new.bus_id;
    if v_bus.school_id is distinct from new.school_id then
      raise exception 'Bus does not belong to this school';
    end if;
  end if;
  if new.driver_id is not null then
    select * into v_driver from public.drivers where id = new.driver_id;
    if v_driver.school_id is distinct from new.school_id then
      raise exception 'Driver does not belong to this school';
    end if;
  end if;

  if tg_op = 'INSERT' or new.route_id is distinct from old.route_id then
    if v_route.status <> 'active' then raise exception 'Route "%" is not active', v_route.name; end if;
  end if;
  if new.bus_id is not null and (tg_op = 'INSERT' or new.bus_id is distinct from old.bus_id) then
    if v_bus.status <> 'active' then raise exception 'Bus % is not active', v_bus.plate_number; end if;
  end if;
  if new.driver_id is not null and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id) then
    if v_driver.status <> 'active' then raise exception 'Driver % is not active', v_driver.full_name; end if;
  end if;
  return new;
end $$;

drop trigger if exists trips_validate_refs on public.trips;
create trigger trips_validate_refs
  before insert or update of route_id, bus_id, driver_id, trip_type, school_id on public.trips
  for each row execute function public.trips_validate_refs();

-- One trip_events row per transition + parent notification on cancellation.
create or replace function public.trips_after_status_change()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare v_type text; v_tz text; v_route text;
begin
  if new.status is not distinct from old.status then return null; end if;

  v_type := case
    when new.status = 'boarding'                           then 'trip.started'
    when new.status = 'active' and old.status = 'boarding' then 'trip.departed'
    when new.status = 'active' and old.status = 'at_stop'  then 'trip.resumed'
    when new.status = 'at_stop'                            then 'trip.stop_arrived'
    when new.status = 'completed'                          then 'trip.completed'
    when new.status = 'cancelled'                          then 'trip.cancelled'
  end;

  insert into public.trip_events (trip_id, type, payload)
  values (new.id, v_type, jsonb_build_object(
    'tripId', new.id, 'from', old.status, 'to', new.status,
    'stopId', new.current_stop_id, 'reason', new.cancel_reason));

  -- Notify parents, unless the trip window is already over (e.g. expiry).
  if new.status = 'cancelled' and new.scheduled_end > now() then
    select coalesce(s.timezone, 'Africa/Nairobi') into v_tz from public.schools s where s.id = new.school_id;
    select r.name into v_route from public.routes r where r.id = new.route_id;

    insert into public.notifications
      (title, content, created_by, recipient_type, recipient_id, priority, notification_type, school_id)
    select 'Bus trip cancelled',
           format('The %s trip on route "%s" for %s at %s has been cancelled.%s',
                  case new.trip_type when 'morning' then 'morning pickup'
                                     when 'afternoon' then 'afternoon drop-off'
                                     else 'special' end,
                  v_route,
                  to_char(new.scheduled_start at time zone v_tz, 'Dy DD Mon'),
                  to_char(new.scheduled_start at time zone v_tz, 'HH24:MI'),
                  coalesce(' Reason: ' || new.cancel_reason, '')),
           'transport', 'student', st.adm_no, 'high', 'alert', new.school_id
      from public.students st
     where st.route_id = new.route_id and st.school_id = new.school_id;
  end if;

  return null;
end $$;

drop trigger if exists trips_after_status_change on public.trips;
create trigger trips_after_status_change
  after update of status on public.trips
  for each row execute function public.trips_after_status_change();

-- Clear out never-started past trips before adding overlap constraints.
select public.expire_stale_trips();

do $$
declare v record;
begin
  select a.id a_id, b.id b_id into v
    from public.trips a join public.trips b
      on a.id < b.id and a.bus_id = b.bus_id
     and tstzrange(a.scheduled_start, a.scheduled_end) && tstzrange(b.scheduled_start, b.scheduled_end)
   where a.status not in ('completed','cancelled') and b.status not in ('completed','cancelled')
     and a.scheduled_start is not null and b.scheduled_start is not null
   limit 1;
  if found then
    raise exception 'Overlapping trips for the same bus exist (% and %). Cancel one, then re-run.', v.a_id, v.b_id;
  end if;

  select a.id a_id, b.id b_id into v
    from public.trips a join public.trips b
      on a.id < b.id and a.driver_id = b.driver_id
     and tstzrange(a.scheduled_start, a.scheduled_end) && tstzrange(b.scheduled_start, b.scheduled_end)
   where a.status not in ('completed','cancelled') and b.status not in ('completed','cancelled')
     and a.scheduled_start is not null and b.scheduled_start is not null
   limit 1;
  if found then
    raise exception 'Overlapping trips for the same driver exist (% and %). Cancel one, then re-run.', v.a_id, v.b_id;
  end if;

  select a.id a_id, b.id b_id into v
    from public.trips a join public.trips b
      on a.id < b.id and a.route_id = b.route_id and a.trip_date = b.trip_date and a.trip_type = b.trip_type
   where a.status <> 'cancelled' and b.status <> 'cancelled' and a.trip_type <> 'special'
   limit 1;
  if found then
    raise exception 'Duplicate regular trips for the same route and day exist (% and %). Cancel one, then re-run.',
      v.a_id, v.b_id;
  end if;
end $$;

alter table public.trips drop constraint if exists trips_bus_no_overlap;
alter table public.trips
  add constraint trips_bus_no_overlap exclude using gist (
    bus_id with =, tstzrange(scheduled_start, scheduled_end, '[)') with &&
  ) where (bus_id is not null and scheduled_start is not null and scheduled_end is not null
           and status not in ('completed','cancelled'));

alter table public.trips drop constraint if exists trips_driver_no_overlap;
alter table public.trips
  add constraint trips_driver_no_overlap exclude using gist (
    driver_id with =, tstzrange(scheduled_start, scheduled_end, '[)') with &&
  ) where (driver_id is not null and scheduled_start is not null and scheduled_end is not null
           and status not in ('completed','cancelled'));

-- One regular (morning/afternoon) run per route per day.
create unique index if not exists trips_route_date_type_uq
  on public.trips (route_id, trip_date, trip_type)
  where status <> 'cancelled' and trip_type <> 'special';

-- ----------------------------------------------------------------------------
-- 7. Trip RPCs
-- ----------------------------------------------------------------------------

create or replace function public._estimate_trip_minutes(p_route_id uuid)
returns integer
language sql stable security definer
set search_path = public
as $$
  select case
    when r.duration_s is null then 90
    else least(240, greatest(30,
           ceil(r.duration_s / 60.0
                + 2 * (select count(*) from public.stops s where s.route_id = r.id)  -- dwell
                + 15)::int))                                                        -- buffer
  end
  from public.routes r where r.id = p_route_id;
$$;

-- Inserts a trip and turns constraint violations into readable messages.
create or replace function public._insert_trip(
  p_school uuid, p_route uuid, p_bus uuid, p_driver uuid, p_type text,
  p_date date, p_departure time, p_minutes integer, p_schedule uuid)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_tz text; v_start timestamptz; v_end timestamptz; v_id uuid;
  v_students int; v_capacity int; v_con text; v_other record;
begin
  select coalesce(timezone, 'Africa/Nairobi') into v_tz from public.schools where id = p_school;
  v_start := (p_date + p_departure) at time zone v_tz;
  v_end   := v_start + make_interval(mins => coalesce(p_minutes, public._estimate_trip_minutes(p_route)));

  if v_start <= now() then raise exception 'Departure time is in the past'; end if;

  select count(*) into v_students from public.students where route_id = p_route;
  select capacity into v_capacity from public.buses where id = p_bus;
  if v_students > v_capacity then
    raise exception 'Bus capacity (%) is less than the % students assigned to this route', v_capacity, v_students;
  end if;

  begin
    insert into public.trips (school_id, route_id, bus_id, driver_id, trip_type, trip_date,
                              scheduled_start, scheduled_end, status, schedule_id)
    values (p_school, p_route, p_bus, p_driver, p_type, p_date, v_start, v_end, 'scheduled', p_schedule)
    returning id into v_id;
  exception
    when exclusion_violation then
      get stacked diagnostics v_con = constraint_name;
      select t.scheduled_start, t.scheduled_end into v_other
        from public.trips t
       where t.status not in ('completed','cancelled')
         and case when v_con = 'trips_driver_no_overlap' then t.driver_id = p_driver else t.bus_id = p_bus end
         and tstzrange(t.scheduled_start, t.scheduled_end) && tstzrange(v_start, v_end)
       limit 1;
      raise exception '% already has a trip from % to % on that day',
        case when v_con = 'trips_driver_no_overlap' then 'This driver' else 'This bus' end,
        to_char(v_other.scheduled_start at time zone v_tz, 'HH24:MI'),
        to_char(v_other.scheduled_end   at time zone v_tz, 'HH24:MI');
    when unique_violation then
      raise exception 'A % trip already exists for this route on %', p_type, p_date;
  end;
  return v_id;
end $$;

create or replace function public.schedule_trip(
  p_route_id uuid, p_bus_id uuid, p_driver_id uuid, p_trip_type text,
  p_trip_date date, p_departure time, p_duration_minutes integer default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school();
begin
  if p_bus_id is null then raise exception 'Select a bus'; end if;
  return public._insert_trip(v_school, p_route_id, p_bus_id, p_driver_id, p_trip_type,
                             p_trip_date, p_departure, p_duration_minutes, null);
end $$;

-- Staff of the trip's school, or the trip's assigned driver.
create or replace function public._lock_trip_for_operator(p_trip_id uuid)
returns public.trips
language plpgsql security definer
set search_path = public
as $$
declare v_trip public.trips;
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found then raise exception 'Trip not found'; end if;
  if v_trip.school_id is distinct from public._staff_school()
     and not exists (select 1 from public.drivers d
                      where d.id = v_trip.driver_id and d.user_id = auth.uid()) then
    raise exception 'Not authorised for this trip' using errcode = '42501';
  end if;
  return v_trip;
end $$;

create or replace function public.start_trip(p_trip_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_trip public.trips := public._lock_trip_for_operator(p_trip_id); v_tz text;
begin
  select coalesce(timezone, 'Africa/Nairobi') into v_tz from public.schools where id = v_trip.school_id;
  if v_trip.trip_date <> (now() at time zone v_tz)::date then
    raise exception 'Only today''s trips can be started';
  end if;
  update public.trips set status = 'boarding' where id = p_trip_id;
end $$;

create or replace function public.complete_trip(p_trip_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public._lock_trip_for_operator(p_trip_id);
  update public.trips set status = 'completed' where id = p_trip_id;
end $$;

create or replace function public.cancel_trip(p_trip_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'A cancellation reason is required'; end if;
  perform public._lock_trip_for_operator(p_trip_id);
  update public.trips set status = 'cancelled', cancel_reason = trim(p_reason) where id = p_trip_id;
end $$;

-- ----------------------------------------------------------------------------
-- 8. Recurring schedules
-- ----------------------------------------------------------------------------

create or replace function public.create_route_schedule(
  p_route_id uuid, p_bus_id uuid, p_driver_id uuid, p_trip_type text,
  p_departure time, p_weekdays smallint[], p_start_date date, p_end_date date,
  p_duration_minutes integer default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school(); v_route public.routes; v_id uuid;
begin
  select * into v_route from public.routes where id = p_route_id and school_id = v_school;
  if not found then raise exception 'Route not found'; end if;
  if v_route.status <> 'active' then raise exception 'Only active routes can have schedules'; end if;
  if (p_trip_type = 'morning' and v_route.direction <> 'pickup')
  or (p_trip_type = 'afternoon' and v_route.direction <> 'dropoff') then
    raise exception 'Trip type does not match the route direction';
  end if;
  if not exists (select 1 from public.buses where id = p_bus_id and school_id = v_school and status = 'active') then
    raise exception 'Select an active bus from your school';
  end if;
  if p_driver_id is not null and not exists
     (select 1 from public.drivers where id = p_driver_id and school_id = v_school and status = 'active') then
    raise exception 'Select an active driver from your school';
  end if;

  insert into public.route_schedules (school_id, route_id, bus_id, driver_id, trip_type, departure_time,
                                      duration_minutes, weekdays, start_date, end_date)
  values (v_school, p_route_id, p_bus_id, p_driver_id, p_trip_type, p_departure,
          p_duration_minutes, p_weekdays, p_start_date, p_end_date)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.set_route_schedule_active(p_schedule_id uuid, p_active boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school();
begin
  update public.route_schedules set is_active = p_active
   where id = p_schedule_id and school_id = v_school;
  if not found then raise exception 'Schedule not found'; end if;
end $$;

create or replace function public.delete_route_schedule(p_schedule_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school();
begin
  delete from public.route_schedules where id = p_schedule_id and school_id = v_school;
  if not found then raise exception 'Schedule not found'; end if;
end $$;

-- School day = inside an active term and outside its mid-term break.
-- Schools with no calendar configured: every day counts (weekday filter
-- still applies via the schedule).
create or replace function public._is_school_day(p_school uuid, p_date date)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select not exists (select 1 from public.school_calendar
                      where school_id = p_school and status = 'active')
      or exists (select 1 from public.school_calendar c
                  where c.school_id = p_school and c.status = 'active'
                    and p_date between c.opening_date and c.closing_date
                    and not (c.midterm_break_start is not null
                             and p_date between c.midterm_break_start
                                            and coalesce(c.midterm_break_end, c.midterm_break_start)));
$$;

create or replace function public._generate_trips_for_school(p_school uuid, p_days integer)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_tz text; v_today date; v_d date; v_s record;
  v_created int := 0; v_skipped int := 0; v_errors text[] := '{}';
begin
  select coalesce(timezone, 'Africa/Nairobi') into v_tz from public.schools where id = p_school;
  v_today := (now() at time zone v_tz)::date;

  for v_d in select generate_series(v_today, v_today + (p_days - 1), interval '1 day')::date loop
    continue when not public._is_school_day(p_school, v_d);

    for v_s in
      select * from public.route_schedules
       where school_id = p_school and is_active
         and v_d between start_date and coalesce(end_date, v_d)
         and extract(isodow from v_d)::smallint = any (weekdays)
         and not exists (select 1 from public.trips t where t.schedule_id = route_schedules.id and t.trip_date = v_d)
    loop
      -- Departures already in the past (later today) are simply not generated.
      continue when ((v_d + v_s.departure_time) at time zone v_tz) <= now();
      begin
        perform public._insert_trip(p_school, v_s.route_id, v_s.bus_id, v_s.driver_id, v_s.trip_type,
                                    v_d, v_s.departure_time, v_s.duration_minutes, v_s.id);
        v_created := v_created + 1;
      exception when others then
        v_skipped := v_skipped + 1;
        if cardinality(v_errors) < 20 then
          v_errors := v_errors || format('%s %s: %s', v_d, to_char(v_s.departure_time, 'HH24:MI'), sqlerrm);
        end if;
      end;
    end loop;
  end loop;

  return jsonb_build_object('created', v_created, 'skipped', v_skipped, 'errors', to_jsonb(v_errors));
end $$;

create or replace function public.generate_trips(p_days integer default 14)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
begin
  if p_days not between 1 and 60 then raise exception 'p_days must be between 1 and 60'; end if;
  return public._generate_trips_for_school(public.require_staff_school(), p_days);
end $$;

create or replace function public.generate_trips_all_schools(p_days integer default 14)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid;
begin
  for v_school in select distinct school_id from public.route_schedules where is_active loop
    perform public._generate_trips_for_school(v_school, p_days);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 9. GPS engine helper (service role only)
-- ----------------------------------------------------------------------------
-- inside_current: still within the current stop's geofence (25% hysteresis
--                 so GPS jitter at the edge doesn't flap AT_STOP/ACTIVE).
-- arrival_*:      lowest-order stop not yet reached whose geofence contains the point.
create or replace function public.trip_stop_context(
  p_trip_id uuid, p_lat double precision, p_lng double precision)
returns table (inside_current boolean, arrival_stop_id uuid, arrival_order integer, arrival_is_last boolean)
language sql stable security definer
set search_path = public, extensions
as $$
  with t  as (select route_id, current_stop_id, next_stop_order from public.trips where id = p_trip_id),
       pt as (select ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography g),
       arr as (
         select s.id, s.order_number
           from public.stops s, t, pt
          where s.route_id = t.route_id
            and s.order_number >= t.next_stop_order
            and ST_DWithin(s.location::geography, pt.g, s.geofence_radius)
          order by s.order_number
          limit 1)
  select
    coalesce((select ST_DWithin(s.location::geography, pt.g, s.geofence_radius * 1.25)
                from public.stops s, t, pt where s.id = t.current_stop_id), false),
    (select id from arr),
    (select order_number from arr),
    (select order_number from arr) = (select max(order_number) from public.stops s, t where s.route_id = t.route_id);
$$;

-- ----------------------------------------------------------------------------
-- 10. Privileges & row-level security
-- ----------------------------------------------------------------------------

-- Internal helpers: never callable by clients.
revoke execute on function
  public._apply_stop_order(uuid, uuid[]), public._route_stop_ids(uuid),
  public._route_problems(uuid), public._lock_route(uuid, boolean),
  public._assert_active_route_valid(uuid), public._estimate_trip_minutes(uuid),
  public._insert_trip(uuid, uuid, uuid, uuid, text, date, time, integer, uuid),
  public._lock_trip_for_operator(uuid), public._is_school_day(uuid, date),
  public._generate_trips_for_school(uuid, integer), public.generate_trips_all_schools(integer),
  public.expire_stale_trips(), public.trip_stop_context(uuid, double precision, double precision),
  public._staff_school()
from public, anon, authenticated;

grant execute on function
  public.trip_stop_context(uuid, double precision, double precision),
  public.expire_stale_trips(), public.generate_trips_all_schools(integer)
to service_role;

-- Client RPCs: signed-in users only (each checks school/role itself).
revoke execute on function
  public.current_school_id(), public.require_staff_school(),
  public.route_geofence_conflicts(uuid), public.route_problems(uuid),
  public.create_route(text, text, text, double precision, double precision),
  public.update_route(uuid, text, text), public.set_route_status(uuid, text),
  public.delete_route(uuid),
  public.add_stop(uuid, text, double precision, double precision, integer, integer),
  public.update_stop(uuid, text, double precision, double precision, integer),
  public.remove_stop(uuid), public.reorder_stops(uuid, uuid[]),
  public.set_route_path(uuid, integer, jsonb, double precision, double precision),
  public.schedule_trip(uuid, uuid, uuid, text, date, time, integer),
  public.start_trip(uuid), public.complete_trip(uuid), public.cancel_trip(uuid, text),
  public.create_route_schedule(uuid, uuid, uuid, text, time, smallint[], date, date, integer),
  public.set_route_schedule_active(uuid, boolean), public.delete_route_schedule(uuid),
  public.generate_trips(integer)
from public, anon;

grant execute on function
  public.current_school_id(), public.require_staff_school(),
  public.route_geofence_conflicts(uuid), public.route_problems(uuid),
  public.create_route(text, text, text, double precision, double precision),
  public.update_route(uuid, text, text), public.set_route_status(uuid, text),
  public.delete_route(uuid),
  public.add_stop(uuid, text, double precision, double precision, integer, integer),
  public.update_stop(uuid, text, double precision, double precision, integer),
  public.remove_stop(uuid), public.reorder_stops(uuid, uuid[]),
  public.set_route_path(uuid, integer, jsonb, double precision, double precision),
  public.schedule_trip(uuid, uuid, uuid, text, date, time, integer),
  public.start_trip(uuid), public.complete_trip(uuid), public.cancel_trip(uuid, text),
  public.create_route_schedule(uuid, uuid, uuid, text, time, smallint[], date, date, integer),
  public.set_route_schedule_active(uuid, boolean), public.delete_route_schedule(uuid),
  public.generate_trips(integer)
to authenticated;

-- RLS: clients may READ their own school's transport data; every write goes
-- through the RPCs above. Existing policies on these tables are replaced.
do $$
declare v_tbl text; v_pol record;
begin
  foreach v_tbl in array array['routes','stops','trips','trip_events','route_schedules'] loop
    for v_pol in select policyname from pg_policies where schemaname = 'public' and tablename = v_tbl loop
      execute format('drop policy %I on public.%I', v_pol.policyname, v_tbl);
    end loop;
    execute format('alter table public.%I enable row level security', v_tbl);
  end loop;
end $$;

create policy routes_read on public.routes
  for select to authenticated using (school_id = public.current_school_id());

create policy stops_read on public.stops
  for select to authenticated using (exists (
    select 1 from public.routes r where r.id = stops.route_id and r.school_id = public.current_school_id()));

create policy trips_read on public.trips
  for select to authenticated using (school_id = public.current_school_id());

create policy trip_events_read on public.trip_events
  for select to authenticated using (exists (
    select 1 from public.trips t where t.id = trip_events.trip_id and t.school_id = public.current_school_id()));

create policy route_schedules_read on public.route_schedules
  for select to authenticated using (school_id = public.current_school_id());

-- ----------------------------------------------------------------------------
-- 11. Scheduled jobs (only if pg_cron is enabled)
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('transport-generate-trips', '0 0 * * *',
                          'select public.generate_trips_all_schools(14)');
    perform cron.schedule('transport-expire-trips', '*/15 * * * *',
                          'select public.expire_stale_trips()');
  end if;
end $$;
