-- ============================================================================
-- Driver logins: bus drivers sign in on their own phone, run their trips and
-- the phone sends the bus position to gps-ingest.
--
--   * A driver signs up with school + the phone number the transport manager
--     saved on their driver record (Buses tab). The sign-up trigger links the
--     new account to that record (drivers.user_id) and makes a users row with
--     role 'driver'. They sign in with school + phone + password.
--   * Phone numbers match on their last 9 digits, so 0712 345 678,
--     +254712345678 and 254712345678 are the same number.
--   * my_driver_trips(): the driver's trips for a day, for the driver screen.
--     Starting / departing / ending a trip already works for the trip's driver
--     (start_trip, depart_trip, complete_trip use _lock_trip_for_operator), and
--     gps-ingest already accepts pings from the trip's driver.
--   * Drivers get no staff rights: _staff_school() only knows teachers.
--
-- Run once in the SQL Editor (one transaction).
-- ============================================================================

-- 1. users.role may carry a CHECK constraint listing the roles; allow 'driver'.
do $$
declare c record; v_dropped boolean := false;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def
      from pg_constraint
     where conrelid = 'public.users'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%role%'
       and pg_get_constraintdef(oid) not ilike '%driver%'
  loop
    execute format('alter table public.users drop constraint %I', c.conname);
    v_dropped := true;
  end loop;
  if v_dropped then
    alter table public.users add constraint users_role_check
      check (role in ('teacher', 'parent', 'student', 'admin', 'driver'));
  end if;
end $$;

-- 2. Phone key: last 9 digits (Kenyan numbers without 0 / 254 prefix).
create or replace function public._phone_key(p text)
returns text
language sql immutable
as $$
  select nullif(right(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), 9), '');
$$;

-- The driver a phone number belongs to at a school (active drivers only).
create or replace function public._driver_by_phone(p_school_id uuid, p_phone text)
returns public.drivers
language sql stable security definer
set search_path = public
as $$
  select d.*
    from public.drivers d
   where d.school_id = p_school_id
     and d.status = 'active'
     and length(public._phone_key(p_phone)) = 9
     and public._phone_key(d.phone) = public._phone_key(p_phone)
   order by d.user_id nulls last
   limit 1;
$$;

-- 3. Sign-up trigger: same as before plus the driver branch.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  m        jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role   text  := lower(nullif(btrim(m ->> 'role'), ''));
  v_school public.schools;
  v_tsc    text;
  v_adm    text;
  v_admid  text;
  v_driver public.drivers;
begin
  if v_role is null then
    return new;
  end if;

  if (m ->> 'school_id') ~* '^[0-9a-f-]{36}$' then
    select * into v_school from public.schools where id = (m ->> 'school_id')::uuid;
  end if;
  if v_school.id is null then
    select * into v_school from public.schools where school_name = m ->> 'school';
  end if;
  if v_school.id is null then
    raise exception 'SIGNUP_SCHOOL_NOT_FOUND';
  end if;

  if v_role = 'teacher' then
    v_tsc := nullif(btrim(m ->> 'tsc_number'), '');
    if v_tsc is null or not exists (
         select 1 from public.teachers where tsc_number = v_tsc and school_id = v_school.id) then
      raise exception 'SIGNUP_TSC_INVALID';
    end if;
  elsif v_role = 'parent' then
    v_adm := nullif(btrim(m ->> 'adm_no'), '');
    if v_adm is null or not exists (
         select 1 from public.students where adm_no = v_adm and school_id = v_school.id) then
      raise exception 'SIGNUP_ADM_NO_INVALID';
    end if;
  elsif v_role = 'driver' then
    v_driver := public._driver_by_phone(v_school.id, m ->> 'phone');
    if v_driver.id is null then
      raise exception 'SIGNUP_DRIVER_PHONE_INVALID';
    end if;
    if v_driver.user_id is not null then
      raise exception 'SIGNUP_DRIVER_TAKEN';
    end if;
  elsif v_role = 'admin' then
    v_admid := nullif(btrim(m ->> 'admid'), '');
    if v_admid is null or not exists (
         select 1 from public.admin_roles where admid = v_admid and school_id = v_school.id) then
      raise exception 'SIGNUP_ADMID_INVALID';
    end if;
  else
    raise exception 'SIGNUP_ROLE_INVALID';
  end if;

  insert into public.users (id, email, role, school, adm_no, tsc_number, admid)
  values (new.id, new.email, v_role, v_school.school_name, v_adm, v_tsc, v_admid);

  if v_role = 'driver' then
    update public.drivers set user_id = new.id where id = v_driver.id;
  end if;
  return new;
end $$;

-- 4. Signed-out helpers: add the driver role.
create or replace function public.signup_identity_status(p_school_id uuid, p_role text, p_identifier text)
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare v_driver public.drivers;
begin
  if p_role = 'teacher' then
    if not exists (select 1 from public.teachers
                    where tsc_number = btrim(p_identifier) and school_id = p_school_id) then return 'not_found'; end if;
    if exists (select 1 from public.users
                where role = 'teacher' and tsc_number = btrim(p_identifier)) then return 'taken'; end if;
    return 'ok';
  elsif p_role = 'parent' then
    if not exists (select 1 from public.students
                    where adm_no = btrim(p_identifier) and school_id = p_school_id) then return 'not_found'; end if;
    if exists (select 1 from public.users
                where role = 'parent' and adm_no = btrim(p_identifier)) then return 'taken'; end if;
    return 'ok';
  elsif p_role = 'driver' then
    v_driver := public._driver_by_phone(p_school_id, p_identifier);
    if v_driver.id is null then return 'not_found'; end if;
    if v_driver.user_id is not null then return 'taken'; end if;
    return 'ok';
  end if;
  return 'invalid_role';
end $$;

create or replace function public.login_email(p_school_id uuid, p_role text, p_identifier text)
returns text
language sql stable security definer
set search_path = public
as $$
  select u.email
    from public.users u
    join public.schools s on s.school_name = u.school
   where s.id = p_school_id
     and u.role = p_role
     and p_role in ('teacher', 'parent')
     and btrim(p_identifier) = case p_role when 'teacher' then u.tsc_number else u.adm_no end
  union all
  select u.email
    from public.drivers d
    join public.users u on u.id = d.user_id and u.role = 'driver'
   where p_role = 'driver'
     and d.id = (public._driver_by_phone(p_school_id, p_identifier)).id
  limit 1;
$$;

-- 5. Driver screen data -------------------------------------------------------

-- The signed-in driver's record (null for anyone else).
create or replace function public.my_driver()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
           'id', d.id, 'full_name', d.full_name, 'phone', d.phone, 'status', d.status,
           'school_id', d.school_id, 'school_name', s.school_name,
           'bus', (select jsonb_build_object('id', b.id, 'plate_number', b.plate_number)
                     from public.buses b where b.driver_id = d.id limit 1))
    from public.drivers d
    join public.schools s on s.id = d.school_id
   where d.user_id = auth.uid();
$$;

-- The driver's trips for a day (school time zone; default today), with route,
-- bus, stop count and rider count.
create or replace function public.my_driver_trips(p_date date default null)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_driver public.drivers; v_tz text; v_date date;
begin
  select * into v_driver from public.drivers where user_id = auth.uid();
  if not found then return '[]'::jsonb; end if;
  select coalesce(timezone, 'Africa/Nairobi') into v_tz from public.schools where id = v_driver.school_id;
  v_date := coalesce(p_date, (now() at time zone v_tz)::date);

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', t.id,
             'trip_type', t.trip_type,
             'trip_date', t.trip_date,
             'status', t.status,
             'scheduled_start', t.scheduled_start,
             'scheduled_end', t.scheduled_end,
             'next_stop_order', t.next_stop_order,
             'route_id', t.route_id,
             'route_name', r.name,
             'bus_plate', b.plate_number,
             'stop_count', (select count(*) from public.stops s where s.route_id = t.route_id),
             'next_stop_name', (select s.stop_name from public.stops s
                                 where s.route_id = t.route_id and s.order_number >= coalesce(t.next_stop_order, 1)
                                 order by s.order_number limit 1),
             'rider_count', (select count(distinct x.adm_no) from public._trip_riders(t.id) x))
           order by t.scheduled_start nulls last)
      from public.trips t
      left join public.routes r on r.id = t.route_id
      left join public.buses b on b.id = t.bus_id
     where t.driver_id = v_driver.id
       and (t.trip_date = v_date or t.status in ('boarding', 'active', 'at_stop'))
  ), '[]'::jsonb);
end $$;

revoke execute on function
  public._phone_key(text),
  public._driver_by_phone(uuid, text),
  public.my_driver(),
  public.my_driver_trips(date)
from public, anon;
grant execute on function public.my_driver(), public.my_driver_trips(date) to authenticated;
grant execute on function
  public.signup_identity_status(uuid, text, text),
  public.login_email(uuid, text, text)
to anon, authenticated;
