-- ============================================================================
-- Student transport: pickup/drop-off locations, stop requests, push alerts.
--
--   * A student has two locations: pickup (morning) and drop-off (afternoon).
--     Drop-off keeps the existing students.drop_off_* columns; pickup is new.
--     students.route_id stays the pickup/morning route; dropoff_route_id is the
--     afternoon route (NULL = same route as route_id).
--   * Students/parents save a location with request_transport_location(). It
--     updates the student's location and opens a stop request; transport staff
--     approve it (attach to an existing stop or add a new stop) or reject it.
--   * Phones register Expo push tokens with register_push_token().
--   * The gps-ingest edge function calls trip_rider_alerts() after every GPS
--     ping. It returns each alert exactly once per (trip, student, kind):
--       approaching    – bus within 1 km of the student's location for that leg
--       arrived_school – morning bus reached the school stop
--       dropped_off    – afternoon bus reached the student's drop-off stop/point
--     and also writes the alert to public.notifications (in-app history).
--   * Students/parents read their own live bus with my_trip_live(); it stops
--     returning the bus position once their leg is complete.
--
-- Requires migrations …0001 to …0005. Run once in the SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Who is calling
-- ----------------------------------------------------------------------------

-- Admission number of the signed-in student or parent, or NULL.
create or replace function public._caller_adm_no()
returns text
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    nullif(auth.jwt() -> 'user_metadata' ->> 'adm_no', ''),
    (select u.adm_no from public.users u where u.id = auth.uid()));
$$;

-- TSC number of the signed-in staff member, or NULL.
create or replace function public._caller_tsc()
returns text
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    nullif(auth.jwt() -> 'user_metadata' ->> 'tsc_number', ''),
    (select u.tsc_number from public.users u where u.id = auth.uid()));
$$;

revoke execute on function public._caller_adm_no(), public._caller_tsc() from public, anon;
grant  execute on function public._caller_adm_no(), public._caller_tsc() to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Student locations and per-leg route/stop assignment
-- ----------------------------------------------------------------------------

alter table public.students
  add column if not exists pickup_point      text,
  add column if not exists pickup_latitude   double precision,
  add column if not exists pickup_longitude  double precision,
  add column if not exists pickup_stop_id    uuid references public.stops(id)  on delete set null,
  add column if not exists dropoff_route_id  uuid references public.routes(id) on delete set null,
  add column if not exists dropoff_stop_id   uuid references public.stops(id)  on delete set null;

create index if not exists students_route_id_idx         on public.students (route_id);
create index if not exists students_dropoff_route_id_idx on public.students (dropoff_route_id);
create index if not exists students_pickup_stop_id_idx   on public.students (pickup_stop_id);
create index if not exists students_dropoff_stop_id_idx  on public.students (dropoff_stop_id);

-- ----------------------------------------------------------------------------
-- 3. Stop requests
-- ----------------------------------------------------------------------------

create table if not exists public.stop_requests (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  adm_no        text not null references public.students(adm_no) on delete cascade,
  kind          text not null check (kind in ('pickup', 'dropoff')),
  point_name    text not null check (char_length(btrim(point_name)) between 3 and 120),
  latitude      double precision not null check (latitude  between -90  and 90),
  longitude     double precision not null check (longitude between -180 and 180),
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'superseded')),
  requested_by  uuid default auth.uid(),
  requested_at  timestamptz not null default now(),
  reviewed_by   text,
  reviewed_at   timestamptz,
  review_note   text,
  route_id      uuid references public.routes(id) on delete set null,
  stop_id       uuid references public.stops(id)  on delete set null
);

-- One open request per student and leg.
create unique index if not exists stop_requests_one_pending
  on public.stop_requests (adm_no, kind) where status = 'pending';
create index if not exists stop_requests_school_status_idx
  on public.stop_requests (school_id, status, requested_at desc);
create index if not exists stop_requests_route_id_idx on public.stop_requests (route_id);
create index if not exists stop_requests_stop_id_idx  on public.stop_requests (stop_id);

alter table public.stop_requests enable row level security;

drop policy if exists stop_requests_read on public.stop_requests;
create policy stop_requests_read on public.stop_requests
  for select to authenticated
  using (adm_no = (select public._caller_adm_no()) or public.is_staff_of(school_id));
-- No insert/update/delete policies: all writes go through the functions below.

-- Student/parent saves a pickup or drop-off location (any time).
create or replace function public.request_transport_location(
  p_kind text, p_name text, p_lat double precision, p_lng double precision)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_adm text := public._caller_adm_no();
  v_school uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if v_adm is null then
    raise exception 'Only students and parents can set transport locations' using errcode = '42501';
  end if;
  if p_kind not in ('pickup', 'dropoff') then raise exception 'Unknown location type'; end if;
  if char_length(v_name) < 3 or char_length(v_name) > 120 then
    raise exception 'Describe the spot in 3 to 120 characters';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Location is out of range';
  end if;

  select school_id into v_school from public.students where adm_no = v_adm for update;
  if not found then raise exception 'Student record not found'; end if;
  if v_school is null then raise exception 'Student is not linked to a school'; end if;

  if p_kind = 'pickup' then
    update public.students
       set pickup_point = v_name, pickup_latitude = p_lat, pickup_longitude = p_lng
     where adm_no = v_adm;
  else
    update public.students
       set drop_off_point = v_name, drop_off_latitude = p_lat, drop_off_longitude = p_lng
     where adm_no = v_adm;
  end if;

  -- The newest location replaces any request staff have not handled yet.
  update public.stop_requests
     set status = 'superseded', reviewed_at = now()
   where adm_no = v_adm and kind = p_kind and status = 'pending';

  insert into public.stop_requests (school_id, adm_no, kind, point_name, latitude, longitude)
  values (v_school, v_adm, p_kind, v_name, p_lat, p_lng)
  returning id into v_id;
  return v_id;
end $$;

-- Staff approve a request: attach it to an existing stop, or add a new stop
-- (p_position = index among the route's non-school stops, NULL = default end).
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
                              v_req.latitude, v_req.longitude, 100, p_position);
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

create or replace function public.reject_stop_request(p_request_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_req public.stop_requests;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then raise exception 'Give a reason so the family knows what to change'; end if;

  select * into v_req from public.stop_requests
   where id = p_request_id and school_id = v_school
   for update;
  if not found then raise exception 'Request not found'; end if;
  if v_req.status <> 'pending' then raise exception 'This request has already been handled'; end if;

  update public.stop_requests
     set status = 'rejected', reviewed_by = public._caller_tsc(), reviewed_at = now(), review_note = v_reason
   where id = p_request_id;

  insert into public.notifications
    (title, content, created_by, recipient_type, recipient_id, priority, notification_type, school_id)
  values (
    format('%s point not approved', case v_req.kind when 'pickup' then 'Pickup' else 'Drop-off' end),
    format('"%s" could not be added as a stop: %s', v_req.point_name, v_reason),
    'transport', 'student', v_req.adm_no, 'normal', 'alert', v_school);
end $$;

-- ----------------------------------------------------------------------------
-- 4. Push tokens
-- ----------------------------------------------------------------------------

create table if not exists public.push_tokens (
  token      text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  adm_no     text,
  role       text,
  platform   text,
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_adm_no_idx  on public.push_tokens (adm_no);
create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;
-- No policies: only the functions below and the service role touch tokens.

create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_role text;
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[^\]]+\]$' then
    raise exception 'Invalid push token';
  end if;
  select role into v_role from public.users where id = auth.uid();

  -- A device's token belongs to whoever signed in on it last.
  insert into public.push_tokens (token, user_id, adm_no, role, platform, updated_at)
  values (p_token, auth.uid(), public._caller_adm_no(), coalesce(v_role, 'student'),
          left(coalesce(p_platform, ''), 20), now())
  on conflict (token) do update
     set user_id = excluded.user_id, adm_no = excluded.adm_no, role = excluded.role,
         platform = excluded.platform, updated_at = now();
end $$;

create or replace function public.unregister_push_token(p_token text)
returns void
language sql security definer
set search_path = public
as $$
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
$$;

-- ----------------------------------------------------------------------------
-- 5. Trip alerts (one per trip, student and kind)
-- ----------------------------------------------------------------------------

create table if not exists public.trip_student_alerts (
  trip_id    uuid not null references public.trips(id) on delete cascade,
  adm_no     text not null references public.students(adm_no) on delete cascade,
  kind       text not null check (kind in ('approaching', 'arrived_school', 'dropped_off')),
  created_at timestamptz not null default now(),
  primary key (trip_id, adm_no, kind)
);
create index if not exists trip_student_alerts_adm_no_idx on public.trip_student_alerts (adm_no, created_at desc);

alter table public.trip_student_alerts enable row level security;

drop policy if exists trip_student_alerts_read on public.trip_student_alerts;
create policy trip_student_alerts_read on public.trip_student_alerts
  for select to authenticated
  using (
    adm_no = (select public._caller_adm_no())
    or exists (select 1 from public.trips t
                where t.id = trip_student_alerts.trip_id and public.is_staff_of(t.school_id)));

-- Students riding a trip, with their location and stop for that leg.
create or replace function public._trip_riders(p_trip_id uuid)
returns table (adm_no text, name text, lat double precision, lng double precision, stop_id uuid, leg text)
language sql stable security definer
set search_path = public
as $$
  select st.adm_no, st.name,
         case when t.trip_type = 'afternoon'
              then coalesce(st.drop_off_latitude, st.pickup_latitude)
              else coalesce(st.pickup_latitude, st.drop_off_latitude) end,
         case when t.trip_type = 'afternoon'
              then coalesce(st.drop_off_longitude, st.pickup_longitude)
              else coalesce(st.pickup_longitude, st.drop_off_longitude) end,
         case when t.trip_type = 'afternoon' then st.dropoff_stop_id else st.pickup_stop_id end,
         case when t.trip_type = 'afternoon' then 'dropoff' else 'pickup' end
    from public.trips t
    join public.students st on st.school_id = t.school_id
   where t.id = p_trip_id
     and (
       (t.trip_type in ('morning', 'special') and st.route_id = t.route_id)
       or (t.trip_type = 'afternoon' and coalesce(st.dropoff_route_id, st.route_id) = t.route_id)
     );
$$;

-- Called by gps-ingest (service role) after each GPS ping, once the trip state
-- has been updated. Returns only alerts that are new.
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
    select r.* from public._trip_riders(p_trip_id) r
  ),
  candidates as (
    -- Bus within 1 km of the student's location, before their leg is done.
    select r.adm_no, 'approaching'::text as kind
      from riders r
     where r.lat is not null and r.lng is not null
       and not v_at_school
       and ST_DWithin(ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326)::geography, v_point, 1000)
       and not exists (select 1 from public.trip_student_alerts a
                        where a.trip_id = p_trip_id and a.adm_no = r.adm_no
                          and a.kind in ('arrived_school', 'dropped_off'))
    union all
    -- Morning/special bus reached the school.
    select r.adm_no, 'arrived_school' from riders r where v_at_school
    union all
    -- Afternoon bus reached the student's drop-off stop or point.
    select r.adm_no, 'dropped_off'
      from riders r
     where v_trip.trip_type = 'afternoon'
       and (
            v_trip.status = 'completed'
         or exists (select 1 from public.stops s
                     where s.id = r.stop_id and s.route_id = v_trip.route_id
                       and (s.order_number < v_trip.next_stop_order or s.id = v_trip.current_stop_id))
         or (r.lat is not null and r.lng is not null
             and ST_DWithin(ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326)::geography, v_point, 150)))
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
                                            case r.leg when 'pickup' then 'pickup' else 'drop-off' end,
                                            v_route, coalesce(r.name, 'your child'),
                                            case r.leg when 'pickup' then 'pickup' else 'drop-off' end)
             when 'arrived_school' then format('The bus on route "%s" reached school at %s.', v_route, v_time)
             else format('The bus on route "%s" reached the drop-off point at %s.', v_route, v_time)
           end as body
      from inserted i join riders r on r.adm_no = i.adm_no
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
-- 6. Student/parent views of their own transport
-- ----------------------------------------------------------------------------

-- Routes, stops, bus and driver for the caller's pickup and drop-off legs,
-- plus their latest request per leg.
create or replace function public.my_transport_overview()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_adm text := public._caller_adm_no();
  v_st public.students;
  v_tz text;
begin
  if v_adm is null then return null; end if;
  select * into v_st from public.students where adm_no = v_adm;
  if not found then return null; end if;
  select coalesce(timezone, 'Africa/Nairobi') into v_tz from public.schools where id = v_st.school_id;

  return jsonb_build_object(
    'timezone', coalesce(v_tz, 'Africa/Nairobi'),
    'pickup', jsonb_build_object(
      'point', v_st.pickup_point, 'lat', v_st.pickup_latitude, 'lng', v_st.pickup_longitude),
    'dropoff', jsonb_build_object(
      'point', v_st.drop_off_point, 'lat', v_st.drop_off_latitude, 'lng', v_st.drop_off_longitude),
    'legs', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'leg', l.leg,
               'route_id', r.id, 'route_name', r.name, 'route_status', r.status, 'direction', r.direction,
               'stop_id', s.id, 'stop_name', s.stop_name,
               'bus_plate', b.plate_number,
               'driver_name', d.full_name, 'driver_phone', d.phone)
             order by l.ord), '[]'::jsonb)
        from (values (1, 'pickup',  v_st.route_id, v_st.pickup_stop_id),
                     (2, 'dropoff', coalesce(v_st.dropoff_route_id, v_st.route_id), v_st.dropoff_stop_id))
             as l(ord, leg, route_id, stop_id)
        join public.routes r on r.id = l.route_id and r.school_id = v_st.school_id
        left join public.stops s on s.id = l.stop_id
        left join public.buses b on b.id = r.bus_id
        left join public.drivers d on d.id = b.driver_id and d.status = 'active'),
    'requests', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'kind', q.kind, 'status', q.status, 'point_name', q.point_name,
               'requested_at', q.requested_at, 'reviewed_at', q.reviewed_at,
               'review_note', q.review_note, 'stop_name', s.stop_name, 'route_name', r.name)), '[]'::jsonb)
        from (select distinct on (kind) * from public.stop_requests
               where adm_no = v_adm and status <> 'superseded'
               order by kind, requested_at desc) q
        left join public.stops s on s.id = q.stop_id
        left join public.routes r on r.id = q.route_id)
  );
end $$;

-- The caller's bus while it is running. Position fields are NULL once the
-- caller's leg is complete (arrived at school / dropped off), which ends live
-- location sharing for that student even if the bus keeps going.
create or replace function public.my_trip_live()
returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
as $$
declare
  v_adm text := public._caller_adm_no();
  v_st public.students;
  v_trip public.trips;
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
     )
   order by t.scheduled_start nulls last
   limit 1;
  if not found then return null; end if;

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

    if v_trip.trip_type = 'afternoon'
       and v_st.drop_off_latitude is not null and v_st.drop_off_longitude is not null then
      v_me := ST_SetSRID(ST_MakePoint(v_st.drop_off_longitude, v_st.drop_off_latitude), 4326)::geography;
    elsif v_trip.trip_type <> 'afternoon'
       and v_st.pickup_latitude is not null and v_st.pickup_longitude is not null then
      v_me := ST_SetSRID(ST_MakePoint(v_st.pickup_longitude, v_st.pickup_latitude), 4326)::geography;
    end if;
  end if;

  return jsonb_build_object(
    'trip_id', v_trip.id,
    'trip_type', v_trip.trip_type,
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
-- 7. Privileges
-- ----------------------------------------------------------------------------

revoke execute on function
  public._trip_riders(uuid),
  public.trip_rider_alerts(uuid, double precision, double precision)
from public, anon, authenticated;
grant execute on function
  public._trip_riders(uuid),
  public.trip_rider_alerts(uuid, double precision, double precision)
to service_role;

revoke execute on function
  public.request_transport_location(text, text, double precision, double precision),
  public.approve_stop_request(uuid, uuid, uuid, integer, text),
  public.reject_stop_request(uuid, text),
  public.register_push_token(text, text),
  public.unregister_push_token(text),
  public.my_transport_overview(),
  public.my_trip_live()
from public, anon;
grant execute on function
  public.request_transport_location(text, text, double precision, double precision),
  public.approve_stop_request(uuid, uuid, uuid, integer, text),
  public.reject_stop_request(uuid, text),
  public.register_push_token(text, text),
  public.unregister_push_token(text),
  public.my_transport_overview(),
  public.my_trip_live()
to authenticated;
