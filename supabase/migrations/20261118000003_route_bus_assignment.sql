-- ============================================================================
-- Assign buses to routes.
--   * routes.bus_id = the bus that normally runs the route. One bus per route;
--     a bus may serve several routes (e.g. a morning pickup and an afternoon
--     dropoff). New trips / recurring schedules default to this bus; existing
--     trips keep whatever bus they were scheduled with.
--   * Writes go through assign_route_bus() (routes has no client write policy).
-- Run once in the SQL Editor (one transaction).
-- ============================================================================

alter table public.routes
  add column if not exists bus_id uuid references public.buses(id) on delete set null;

create index if not exists routes_bus_id_idx on public.routes (bus_id);

-- p_bus_id NULL = unassign.
create or replace function public.assign_route_bus(p_route_id uuid, p_bus_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public.require_staff_school();
  v_route public.routes;
  v_bus public.buses;
  v_students int;
begin
  select * into v_route from public.routes
   where id = p_route_id and school_id = v_school
   for update;
  if not found then raise exception 'Route not found'; end if;
  if v_route.status = 'archived' then
    raise exception 'Archived routes cannot be assigned a bus. Restore the route first.';
  end if;

  if p_bus_id is not null then
    select * into v_bus from public.buses where id = p_bus_id and school_id = v_school;
    if not found then raise exception 'Bus not found'; end if;
    if v_bus.status <> 'active' then
      raise exception 'Bus % is %, only active buses can be assigned', v_bus.plate_number, v_bus.status;
    end if;

    select count(*) into v_students from public.students where route_id = p_route_id;
    if v_students > v_bus.capacity then
      raise exception 'Bus % has % seats but % students are assigned to route "%"',
        v_bus.plate_number, v_bus.capacity, v_students, v_route.name;
    end if;
  end if;

  update public.routes set bus_id = p_bus_id, updated_at = now() where id = p_route_id;
end $$;

revoke execute on function public.assign_route_bus(uuid, uuid) from public, anon;
grant  execute on function public.assign_route_bus(uuid, uuid) to authenticated;

-- Buses created by the old Buses tab had no school_id. If the database holds
-- only one school, they can only belong to it; otherwise leave them for manual
-- assignment (they are invisible in the app until school_id is set).
do $$
begin
  if (select count(*) from public.schools) = 1 then
    update public.buses set school_id = (select id from public.schools) where school_id is null;
  end if;
end $$;
