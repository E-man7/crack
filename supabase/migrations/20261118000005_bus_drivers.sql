-- ============================================================================
-- Bus ↔ driver assignment.
--   * buses.driver_id = the driver who normally drives the bus. A driver drives
--     at most one bus (assigning them to another bus moves them).
--   * New trips on the bus default to this driver; existing trips keep theirs.
--   * Drivers are created / edited / assigned through the functions below, so
--     it works whatever RLS the drivers table has.
--   * The old free-text buses.driver_name / driver_phone are back-filled into
--     real driver records once, then no longer used by the app.
-- Requires migration …0001. Run once in the SQL Editor (one transaction).
-- ============================================================================

alter table public.buses
  add column if not exists driver_id uuid references public.drivers(id) on delete set null;

create unique index if not exists buses_driver_id_uq
  on public.buses (driver_id) where driver_id is not null;

-- One-time: turn legacy text driver names into driver records and link them.
do $$
declare b record; v_driver uuid;
begin
  for b in
    select id, school_id, trim(driver_name) as name, nullif(trim(driver_phone), '') as phone
      from public.buses
     where driver_id is null and school_id is not null and coalesce(trim(driver_name), '') <> ''
  loop
    select id into v_driver from public.drivers
     where school_id = b.school_id and lower(full_name) = lower(b.name)
     limit 1;
    if v_driver is null then
      insert into public.drivers (school_id, full_name, phone, status)
      values (b.school_id, b.name, b.phone, 'active')
      returning id into v_driver;
    end if;
    if not exists (select 1 from public.buses where driver_id = v_driver) then
      update public.buses set driver_id = v_driver where id = b.id;
    end if;
  end loop;
end $$;

-- Phone: keep digits and a leading +; NULL when empty.
create or replace function public._clean_phone(p text)
returns text
language sql immutable
as $$
  select nullif(regexp_replace(coalesce(trim(p), ''), '(?!^\+)[^0-9]', '', 'g'), '');
$$;

create or replace function public.create_driver(
  p_full_name text, p_phone text default null, p_license_number text default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school(); v_id uuid;
begin
  if coalesce(trim(p_full_name), '') = '' then raise exception 'Driver name is required'; end if;
  if exists (select 1 from public.drivers
              where school_id = v_school and lower(full_name) = lower(trim(p_full_name))
                and coalesce(phone, '') = coalesce(public._clean_phone(p_phone), '')) then
    raise exception 'A driver named "%" with this phone already exists', trim(p_full_name);
  end if;
  insert into public.drivers (school_id, full_name, phone, license_number, status)
  values (v_school, trim(p_full_name), public._clean_phone(p_phone),
          nullif(trim(p_license_number), ''), 'active')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_driver(
  p_driver_id uuid, p_full_name text, p_phone text, p_status text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school();
begin
  if coalesce(trim(p_full_name), '') = '' then raise exception 'Driver name is required'; end if;
  if p_status not in ('active','inactive','suspended') then raise exception 'Invalid driver status'; end if;
  if p_status <> 'active' and exists (
       select 1 from public.trips
        where driver_id = p_driver_id and status in ('boarding','active','at_stop')) then
    raise exception 'This driver is on a running trip. Finish or cancel it first.';
  end if;

  update public.drivers
     set full_name = trim(p_full_name), phone = public._clean_phone(p_phone), status = p_status
   where id = p_driver_id and school_id = v_school;
  if not found then raise exception 'Driver not found'; end if;

  -- An unavailable driver no longer drives a bus by default.
  if p_status <> 'active' then
    update public.buses set driver_id = null where driver_id = p_driver_id;
  end if;
end $$;

-- p_driver_id NULL = remove the driver from the bus.
create or replace function public.assign_bus_driver(p_bus_id uuid, p_driver_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public.require_staff_school(); v_driver public.drivers;
begin
  perform 1 from public.buses where id = p_bus_id and school_id = v_school for update;
  if not found then raise exception 'Bus not found'; end if;

  if p_driver_id is not null then
    select * into v_driver from public.drivers where id = p_driver_id and school_id = v_school;
    if not found then raise exception 'Driver not found'; end if;
    if v_driver.status <> 'active' then
      raise exception 'Driver % is %, only active drivers can be assigned', v_driver.full_name, v_driver.status;
    end if;
    -- A driver drives one bus: take them off any other bus first.
    update public.buses set driver_id = null where driver_id = p_driver_id and id <> p_bus_id;
  end if;

  update public.buses set driver_id = p_driver_id where id = p_bus_id;
end $$;

revoke execute on function
  public.create_driver(text, text, text),
  public.update_driver(uuid, text, text, text),
  public.assign_bus_driver(uuid, uuid)
from public, anon;

grant execute on function
  public.create_driver(text, text, text),
  public.update_driver(uuid, text, text, text),
  public.assign_bus_driver(uuid, uuid)
to authenticated;
