-- ============================================================================
-- Manual "En Route" + drop-off (return) routes from an existing route.
--
--   * depart_trip(): boarding → active ("En Route"), for staff of the trip's
--     school or the trip's driver. GPS still does this automatically when the
--     bus leaves the first stop; this is the manual override.
--   * create_return_route(): copies a route in the opposite direction (same
--     stops, reverse order, each stop's pickup/drop-off kind swapped), so a
--     school with only pickup routes can run afternoon drop-off trips. Students
--     of the source route with no drop-off route yet get the new route (and
--     the copy of their stop) as their drop-off leg. The copy is activated
--     straight away when it passes route validation.
--
-- Requires migrations …0001 to …0010. Run once in the SQL Editor.
-- ============================================================================

set search_path = public, extensions;

-- ----------------------------------------------------------------------------
-- 1. En Route (boarding → active)
-- ----------------------------------------------------------------------------

create or replace function public.depart_trip(p_trip_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_trip public.trips := public._lock_trip_for_operator(p_trip_id);
begin
  if v_trip.status <> 'boarding' then
    raise exception 'Only a boarding trip can be set en route (this one is %)', v_trip.status;
  end if;
  update public.trips set status = 'active' where id = p_trip_id;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Return route
-- ----------------------------------------------------------------------------

create or replace function public.create_return_route(p_route_id uuid, p_name text default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_src public.routes;
  v_dir text;
  v_name text;
  v_new uuid;
  v_stops public.stops[];
  v_map jsonb := '{}'::jsonb;   -- source stop id → new stop id
  v_first uuid;
  v_id uuid;
  v_i int;
  v_n int;
begin
  select * into v_src from public.routes where id = p_route_id and school_id = v_school;
  if not found then raise exception 'Route not found'; end if;
  if v_src.status = 'archived' then raise exception 'Restore the route before copying it'; end if;

  v_dir := case v_src.direction when 'pickup' then 'dropoff' else 'pickup' end;
  v_name := coalesce(nullif(btrim(p_name), ''),
                     v_src.name || case v_dir when 'dropoff' then ' (Drop-off)' else ' (Pickup)' end);

  -- Non-school stops in the order the new route drives them (reversed).
  select array_agg(s order by s.order_number desc) into v_stops
    from public.stops s where s.route_id = p_route_id and not s.is_school;
  v_n := coalesce(array_length(v_stops, 1), 0);
  if v_n = 0 then raise exception 'Route "%" has no stops to copy', v_src.name; end if;

  -- create_route adds the school stop and one stop; the rest are appended.
  v_new := public.create_route(v_name, v_dir, v_stops[1].stop_name, v_stops[1].latitude, v_stops[1].longitude);

  select id into v_first from public.stops where route_id = v_new and not is_school;
  update public.stops
     set geofence_radius = v_stops[1].geofence_radius,
         stop_kind = case coalesce(v_stops[1].stop_kind, v_src.direction) when 'pickup' then 'dropoff' else 'pickup' end
   where id = v_first;
  v_map := v_map || jsonb_build_object(v_stops[1].id::text, v_first);

  for v_i in 2..v_n loop
    v_id := public.add_stop(
      v_new, v_stops[v_i].stop_name, v_stops[v_i].latitude, v_stops[v_i].longitude,
      v_stops[v_i].geofence_radius, v_i - 1,
      case coalesce(v_stops[v_i].stop_kind, v_src.direction) when 'pickup' then 'dropoff' else 'pickup' end);
    v_map := v_map || jsonb_build_object(v_stops[v_i].id::text, v_id);
  end loop;

  update public.routes set bus_id = v_src.bus_id where id = v_new;

  -- Students of the source route get the copy as their missing leg.
  if v_dir = 'dropoff' then
    update public.students st
       set dropoff_route_id = v_new,
           dropoff_stop_id = coalesce(st.dropoff_stop_id, (v_map ->> st.pickup_stop_id::text)::uuid)
     where st.school_id = v_school and st.route_id = p_route_id and st.dropoff_route_id is null;
  end if;

  if v_src.status = 'active' and cardinality(public._route_problems(v_new)) = 0 then
    update public.routes set status = 'active', updated_at = now() where id = v_new;
  end if;

  return v_new;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Privileges
-- ----------------------------------------------------------------------------

revoke execute on function public.depart_trip(uuid), public.create_return_route(uuid, text) from public, anon;
grant  execute on function public.depart_trip(uuid), public.create_return_route(uuid, text) to authenticated;
