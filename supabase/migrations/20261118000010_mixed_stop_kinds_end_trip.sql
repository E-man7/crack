-- ============================================================================
-- Mixed stop kinds + ending a trip during boarding.
--
--   * Every non-school stop has a kind: 'pickup' (riders get on) or 'dropoff'
--     (riders get off). A drop-off route may now include pickup stops, and a
--     pickup route may include drop-off stops. Existing stops take their
--     route's direction, so nothing changes for current routes.
--   * add_stop / update_stop take an optional p_kind (NULL = route direction
--     for a new stop, unchanged for an edited one). Approving a stop request
--     that creates a stop uses the request's kind.
--   * Changing a route's direction flips its stop kinds, mirroring the stop
--     order reversal that update_route already does.
--   * Riders of a trip now include students whose pickup or drop-off stop is
--     on the trip's route, whatever the trip type. Alerts and the student's
--     live view use the leg that stop belongs to.
--   * A trip can be ended (completed) while still boarding.
--
-- Requires migrations …0001 to …0008. Run once in the SQL Editor.
-- ============================================================================

set search_path = public, extensions;

-- ----------------------------------------------------------------------------
-- 1. stops.stop_kind
-- ----------------------------------------------------------------------------

alter table public.stops
  add column if not exists stop_kind text;

alter table public.stops drop constraint if exists stops_stop_kind_chk;
alter table public.stops
  add constraint stops_stop_kind_chk check (stop_kind is null or stop_kind in ('pickup', 'dropoff'));

update public.stops s
   set stop_kind = r.direction
  from public.routes r
 where r.id = s.route_id and not s.is_school and s.stop_kind is null;

update public.stops set stop_kind = null where is_school and stop_kind is not null;

-- Inserts that don't name a kind (create_route's first stop, old clients)
-- get the route's direction. School stops never have a kind.
create or replace function public.stops_default_kind()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_school then
    new.stop_kind := null;
  elsif new.stop_kind is null then
    select direction into new.stop_kind from public.routes where id = new.route_id;
  end if;
  return new;
end $$;

drop trigger if exists stops_default_kind on public.stops;
create trigger stops_default_kind
  before insert or update of stop_kind, is_school on public.stops
  for each row execute function public.stops_default_kind();

alter table public.stops drop constraint if exists stops_kind_required_chk;
alter table public.stops
  add constraint stops_kind_required_chk check (is_school or stop_kind is not null);

-- Direction change: the bus drives the route the other way, so each stop's
-- role flips too (update_route already reverses the order).
create or replace function public.routes_flip_stop_kinds()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.direction is distinct from old.direction then
    update public.stops
       set stop_kind = case stop_kind when 'pickup' then 'dropoff' else 'pickup' end
     where route_id = new.id and not is_school;
  end if;
  return null;
end $$;

drop trigger if exists routes_flip_stop_kinds on public.routes;
create trigger routes_flip_stop_kinds
  after update of direction on public.routes
  for each row execute function public.routes_flip_stop_kinds();

-- ----------------------------------------------------------------------------
-- 2. add_stop / update_stop with a kind
-- ----------------------------------------------------------------------------

drop function if exists public.add_stop(uuid, text, double precision, double precision, integer, integer);

-- p_index: 0-based position among the non-school stops. NULL = default
-- (dropoff: just before the final drop-off; pickup: just before the school).
-- p_kind: 'pickup' | 'dropoff'. NULL = the route's direction.
create or replace function public.add_stop(
  p_route_id uuid, p_name text, p_lat double precision, p_lng double precision,
  p_radius integer default 100, p_index integer default null, p_kind text default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_route public.routes := public._lock_route(p_route_id, true);
  v_ids uuid[] := public._route_stop_ids(p_route_id);
  v_n int := coalesce(array_length(v_ids, 1), 0);
  v_kind text := coalesce(p_kind, v_route.direction);
  v_idx int; v_id uuid;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Stop name is required'; end if;
  if v_kind not in ('pickup', 'dropoff') then raise exception 'Stop type must be pickup or dropoff'; end if;

  v_idx := coalesce(p_index,
                    case when v_route.direction = 'dropoff' then greatest(v_n - 1, 0) else v_n end);
  if v_idx < 0 or v_idx > v_n then raise exception 'Invalid stop position'; end if;

  insert into public.stops (route_id, stop_name, latitude, longitude, order_number, is_school,
                            geofence_radius, stop_kind)
  values (p_route_id, trim(p_name), p_lat, p_lng,
          (select coalesce(max(order_number), 0) + 1 from public.stops where route_id = p_route_id),
          false, coalesce(p_radius, 100), v_kind)
  returning id into v_id;

  perform public._apply_stop_order(p_route_id, v_ids[1:v_idx] || v_id || v_ids[v_idx + 1:v_n]);
  perform public._assert_active_route_valid(p_route_id);
  return v_id;
end $$;

drop function if exists public.update_stop(uuid, text, double precision, double precision, integer);

-- School stops: only the geofence radius is editable (location/name follow the school).
-- p_kind NULL = keep the stop's current kind.
create or replace function public.update_stop(
  p_stop_id uuid, p_name text, p_lat double precision, p_lng double precision, p_radius integer,
  p_kind text default null)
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
    if p_kind is not null and p_kind not in ('pickup', 'dropoff') then
      raise exception 'Stop type must be pickup or dropoff';
    end if;
    v_moved := (p_lat, p_lng) is distinct from (v_stop.latitude, v_stop.longitude);
    update public.stops
       set stop_name = trim(p_name), latitude = p_lat, longitude = p_lng, geofence_radius = p_radius,
           stop_kind = coalesce(p_kind, stop_kind)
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

-- ----------------------------------------------------------------------------
-- 3. Stop requests: a new stop takes the request's kind
-- ----------------------------------------------------------------------------

create or replace function public.approve_stop_request(
  p_request_id uuid, p_route_id uuid, p_stop_id uuid default null,
  p_position integer default null, p_stop_name text default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_req public.stop_requests;
  v_route public.routes;
  v_stop uuid;
  v_stop_name text;
  v_student_name text;
begin
  select * into v_req from public.stop_requests
   where id = p_request_id and school_id = v_school
   for update;
  if not found then raise exception 'Request not found'; end if;
  if v_req.status <> 'pending' then raise exception 'This request has already been handled'; end if;

  select * into v_route from public.routes where id = p_route_id and school_id = v_school;
  if not found then raise exception 'Route not found'; end if;
  if v_route.status = 'archived' then raise exception 'Choose a route that is not archived'; end if;

  if p_stop_id is not null then
    select id, stop_name into v_stop, v_stop_name from public.stops
     where id = p_stop_id and route_id = p_route_id and not is_school;
    if not found then raise exception 'Stop not found on this route'; end if;
  else
    -- add_stop checks staff/school, trips in progress and route validity.
    v_stop := public.add_stop(p_route_id, coalesce(nullif(btrim(p_stop_name), ''), v_req.point_name),
                              v_req.latitude, v_req.longitude, 100, p_position, v_req.kind);
    select stop_name into v_stop_name from public.stops where id = v_stop;
  end if;

  if v_req.kind = 'pickup' then
    update public.students set route_id = p_route_id, pickup_stop_id = v_stop
     where adm_no = v_req.adm_no returning name into v_student_name;
  else
    update public.students set dropoff_route_id = p_route_id, dropoff_stop_id = v_stop
     where adm_no = v_req.adm_no returning name into v_student_name;
  end if;

  update public.stop_requests
     set status = 'approved', reviewed_by = public._caller_tsc(), reviewed_at = now(),
         route_id = p_route_id, stop_id = v_stop
   where id = p_request_id;

  insert into public.notifications
    (title, content, created_by, recipient_type, recipient_id, priority, notification_type, school_id)
  values (
    format('%s point approved', case v_req.kind when 'pickup' then 'Pickup' else 'Drop-off' end),
    format('%s will be %s at "%s" on route "%s".',
           coalesce(v_student_name, 'Your child'),
           case v_req.kind when 'pickup' then 'picked up' else 'dropped off' end,
           v_stop_name, v_route.name),
    'transport', 'student', v_req.adm_no, 'normal', 'alert', v_school);

  return v_stop;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Riders and alerts per leg
-- ----------------------------------------------------------------------------

-- One row per student and leg riding this trip:
--   pickup  – morning/special trip on the student's route, or the student's
--             pickup stop is on this route (any trip type);
--   dropoff – afternoon trip on the student's drop-off route, or the student's
--             drop-off stop is on this route (any trip type).
create or replace function public._trip_riders(p_trip_id uuid)
returns table (adm_no text, name text, lat double precision, lng double precision, stop_id uuid, leg text)
language sql stable security definer
set search_path = public
as $$
  select st.adm_no, st.name,
         case when l.leg = 'dropoff'
              then coalesce(st.drop_off_latitude, st.pickup_latitude)
              else coalesce(st.pickup_latitude, st.drop_off_latitude) end,
         case when l.leg = 'dropoff'
              then coalesce(st.drop_off_longitude, st.pickup_longitude)
              else coalesce(st.pickup_longitude, st.drop_off_longitude) end,
         case when l.leg = 'dropoff' then st.dropoff_stop_id else st.pickup_stop_id end,
         l.leg
    from public.trips t
    join public.students st on st.school_id = t.school_id
    cross join lateral (
      select 'pickup'::text as leg
       where (t.trip_type in ('morning', 'special') and st.route_id = t.route_id)
          or exists (select 1 from public.stops s
                      where s.id = st.pickup_stop_id and s.route_id = t.route_id)
      union all
      select 'dropoff'::text
       where (t.trip_type = 'afternoon' and coalesce(st.dropoff_route_id, st.route_id) = t.route_id)
          or exists (select 1 from public.stops s
                      where s.id = st.dropoff_stop_id and s.route_id = t.route_id)
    ) l
   where t.id = p_trip_id;
$$;

create or replace function public.trip_rider_alerts(
  p_trip_id uuid, p_lat double precision, p_lng double precision)
returns table (adm_no text, kind text, title text, body text)
language plpgsql security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_trip public.trips;
  v_route text;
  v_tz text;
  v_school_stop public.stops;
  v_at_school boolean;
  v_point geography := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;
  v_time text;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found or v_trip.trip_type not in ('morning', 'afternoon', 'special') then return; end if;
  if v_trip.status not in ('boarding', 'active', 'at_stop', 'completed') then return; end if;

  select r.name into v_route from public.routes r where r.id = v_trip.route_id;
  select coalesce(s.timezone, 'Africa/Nairobi') into v_tz from public.schools s where s.id = v_trip.school_id;
  v_time := to_char(now() at time zone v_tz, 'HH24:MI');

  select * into v_school_stop from public.stops where route_id = v_trip.route_id and is_school;
  -- coalesce: a route without a school stop must give false, not NULL
  -- (NULL would silently suppress every "approaching" alert below).
  v_at_school := coalesce(v_trip.trip_type in ('morning', 'special') and (
       v_trip.status = 'completed'
    or (v_school_stop.id is not null and v_trip.current_stop_id = v_school_stop.id)
    or (v_school_stop.id is not null
        and ST_DWithin(v_school_stop.location::geography, v_point, v_school_stop.geofence_radius))), false);

  return query
  with riders as (
    select r.*,
           exists (select 1 from public.stops s
                    where s.id = r.stop_id and s.route_id = v_trip.route_id
                      and (s.order_number < v_trip.next_stop_order or s.id = v_trip.current_stop_id)) as stop_reached
      from public._trip_riders(p_trip_id) r
  ),
  raw as (
    -- Bus within 1 km of the student's point for this leg, before that stop
    -- is reached and before the student's trip is over.
    select r.adm_no, 'approaching'::text as kind, r.leg
      from riders r
     where r.lat is not null and r.lng is not null
       and not v_at_school
       and not r.stop_reached
       and ST_DWithin(ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326)::geography, v_point, 1000)
       and not exists (select 1 from public.trip_student_alerts a
                        where a.trip_id = p_trip_id and a.adm_no = r.adm_no
                          and a.kind in ('arrived_school', 'dropped_off'))
    union all
    -- Morning/special bus reached the school (riders who boarded, not those
    -- already dropped off on the way).
    select r.adm_no, 'arrived_school', r.leg from riders r where v_at_school and r.leg = 'pickup'
    union all
    -- Bus reached the student's drop-off stop or point.
    select r.adm_no, 'dropped_off', r.leg
      from riders r
     where r.leg = 'dropoff'
       and (
            v_trip.status = 'completed'
         or r.stop_reached
         or (r.lat is not null and r.lng is not null
             and ST_DWithin(ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326)::geography, v_point, 150)))
  ),
  candidates as (
    -- A student on both legs of this trip gets each alert once.
    select distinct on (raw.adm_no, raw.kind) raw.adm_no, raw.kind, raw.leg
      from raw
     order by raw.adm_no, raw.kind, raw.leg
  ),
  inserted as (
    insert into public.trip_student_alerts (trip_id, adm_no, kind)
    select p_trip_id, c.adm_no, c.kind from candidates c
    on conflict do nothing
    returning trip_student_alerts.adm_no, trip_student_alerts.kind
  ),
  messages as (
    select i.adm_no, i.kind,
           case i.kind
             when 'approaching' then 'Bus is about 1 km away'
             when 'arrived_school' then format('%s has arrived at school', coalesce(r.name, 'Your child'))
             else format('%s has been dropped off', coalesce(r.name, 'Your child'))
           end as title,
           case i.kind
             when 'approaching' then format('The %s bus on route "%s" is about 1 km from %s''s %s point.',
                                            case c.leg when 'pickup' then 'pickup' else 'drop-off' end,
                                            v_route, coalesce(r.name, 'your child'),
                                            case c.leg when 'pickup' then 'pickup' else 'drop-off' end)
             when 'arrived_school' then format('The bus on route "%s" reached school at %s.', v_route, v_time)
             else format('The bus on route "%s" reached the drop-off point at %s.', v_route, v_time)
           end as body
      from inserted i
      join candidates c on c.adm_no = i.adm_no and c.kind = i.kind
      join riders r on r.adm_no = c.adm_no and r.leg = c.leg
  ),
  logged as (
    insert into public.notifications
      (title, content, created_by, recipient_type, recipient_id, priority, notification_type, school_id)
    select m.title, m.body, 'transport', 'student', m.adm_no,
           case m.kind when 'approaching' then 'high' else 'normal' end, 'alert', v_trip.school_id
      from messages m
    returning 1
  )
  select m.adm_no, m.kind, m.title, m.body from messages m;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Student's live bus: match by stop as well as by route
-- ----------------------------------------------------------------------------

create or replace function public.my_trip_live()
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_adm text := public._caller_adm_no();
  v_st public.students;
  v_trip public.trips;
  v_leg text;
  v_pick_order int;
  v_drop_order int;
  v_done timestamptz;
  v_done_kind text;
  v_lat double precision;
  v_lng double precision;
  v_speed double precision;
  v_heading double precision;
  v_pos_at timestamptz;
  v_bus geography;
  v_next_name text;
  v_next geography;
  v_total int;
  v_me geography;
begin
  if v_adm is null then return null; end if;
  select * into v_st from public.students where adm_no = v_adm;
  if not found then return null; end if;

  select t.* into v_trip
    from public.trips t
   where t.school_id = v_st.school_id
     and t.status in ('boarding', 'active', 'at_stop')
     and (
       (t.trip_type in ('morning', 'special') and t.route_id = v_st.route_id)
       or (t.trip_type = 'afternoon' and t.route_id = coalesce(v_st.dropoff_route_id, v_st.route_id))
       or exists (select 1 from public.stops s
                   where s.route_id = t.route_id
                     and s.id in (v_st.pickup_stop_id, v_st.dropoff_stop_id))
     )
   order by t.scheduled_start nulls last
   limit 1;
  if not found then return null; end if;

  -- Which leg this trip serves for the student: their pickup stop while it is
  -- still ahead, otherwise their drop-off stop, otherwise by trip type.
  select order_number into v_pick_order from public.stops
   where id = v_st.pickup_stop_id and route_id = v_trip.route_id;
  select order_number into v_drop_order from public.stops
   where id = v_st.dropoff_stop_id and route_id = v_trip.route_id;
  v_leg := case
    when v_pick_order is not null and (v_drop_order is null or v_pick_order >= v_trip.next_stop_order) then 'pickup'
    when v_drop_order is not null then 'dropoff'
    when v_trip.trip_type = 'afternoon' then 'dropoff'
    else 'pickup'
  end;

  select a.created_at, a.kind into v_done, v_done_kind
    from public.trip_student_alerts a
   where a.trip_id = v_trip.id and a.adm_no = v_adm and a.kind in ('arrived_school', 'dropped_off')
   order by a.created_at limit 1;

  select count(*)::int into v_total from public.stops where route_id = v_trip.route_id;

  if v_done is null then
    select ST_Y(l.location::geometry), ST_X(l.location::geometry),
           l.speed, l.heading, l.updated_at, l.location::geography
      into v_lat, v_lng, v_speed, v_heading, v_pos_at, v_bus
      from public.current_trip_locations l where l.trip_id = v_trip.id;

    select s.stop_name, s.location::geography into v_next_name, v_next
      from public.stops s
     where s.route_id = v_trip.route_id and s.order_number >= v_trip.next_stop_order
     order by s.order_number limit 1;

    if v_leg = 'dropoff'
       and v_st.drop_off_latitude is not null and v_st.drop_off_longitude is not null then
      v_me := ST_SetSRID(ST_MakePoint(v_st.drop_off_longitude, v_st.drop_off_latitude), 4326)::geography;
    elsif v_leg = 'pickup'
       and v_st.pickup_latitude is not null and v_st.pickup_longitude is not null then
      v_me := ST_SetSRID(ST_MakePoint(v_st.pickup_longitude, v_st.pickup_latitude), 4326)::geography;
    end if;
  end if;

  return jsonb_build_object(
    'trip_id', v_trip.id,
    'trip_type', v_trip.trip_type,
    'leg', v_leg,
    'status', v_trip.status,
    'route_name', (select name from public.routes where id = v_trip.route_id),
    'bus_plate', (select plate_number from public.buses where id = v_trip.bus_id),
    'driver_name', (select full_name from public.drivers where id = v_trip.driver_id),
    'driver_phone', (select phone from public.drivers where id = v_trip.driver_id),
    'leg_complete', v_done is not null,
    'leg_complete_kind', v_done_kind,
    'leg_complete_at', v_done,
    'stops_total', v_total,
    'stops_completed', greatest(v_trip.next_stop_order - 1, 0),
    'lat', v_lat,
    'lng', v_lng,
    'speed', v_speed,
    'heading', v_heading,
    'position_at', v_pos_at,
    'next_stop_name', v_next_name,
    'eta_minutes', case when v_bus is null or v_next is null then null
                        else ceil(ST_Distance(v_bus, v_next) / greatest(coalesce(v_speed, 0), 5.5) / 60)::int end,
    'distance_to_me_m', case when v_bus is null or v_me is null then null
                             else round(ST_Distance(v_bus, v_me))::int end
  );
end $$;

-- ----------------------------------------------------------------------------
-- 6. End a trip while boarding (boarding → completed)
-- ----------------------------------------------------------------------------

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
         ('boarding','active'),    ('boarding','completed'), ('boarding','cancelled'),
         ('active','at_stop'),     ('active','completed'),   ('active','cancelled'),
         ('at_stop','active'),     ('at_stop','completed'),  ('at_stop','cancelled'))) then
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

-- complete_trip: give a clear message instead of the raw transition error.
create or replace function public.complete_trip(p_trip_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_trip public.trips := public._lock_trip_for_operator(p_trip_id);
begin
  if v_trip.status not in ('boarding', 'active', 'at_stop') then
    raise exception 'Only a running trip can be ended (this one is %)', v_trip.status;
  end if;
  update public.trips set status = 'completed' where id = p_trip_id;
end $$;

-- ----------------------------------------------------------------------------
-- 7. Privileges
-- ----------------------------------------------------------------------------

revoke execute on function public.routes_flip_stop_kinds(), public.stops_default_kind()
from public, anon, authenticated;

revoke execute on function
  public.add_stop(uuid, text, double precision, double precision, integer, integer, text),
  public.update_stop(uuid, text, double precision, double precision, integer, text)
from public, anon;
grant execute on function
  public.add_stop(uuid, text, double precision, double precision, integer, integer, text),
  public.update_stop(uuid, text, double precision, double precision, integer, text)
to authenticated;

revoke execute on function public._trip_riders(uuid) from public, anon, authenticated;
grant  execute on function public._trip_riders(uuid) to service_role;
