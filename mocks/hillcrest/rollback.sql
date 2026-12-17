-- Removes the Hillcrest mock data inserted by seed.sql
begin;
-- login accounts (identities and sessions cascade from auth.users)
delete from public.users where adm_no like 'HC0%' or tsc_number between 'TSC-HIL-003' and 'TSC-HIL-016';
-- test transport (bus KDA 101H, route "Lang'ata Morning Pickup", its trips, stops and rider requests)
delete from public.trips where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba';
update public.students set route_id = null, pickup_stop_id = null, dropoff_route_id = null, dropoff_stop_id = null
 where adm_no like 'HC0%';
delete from public.stop_requests where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba';
delete from public.route_schedules where route_id in (select id from public.routes where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba');
delete from public.stops where route_id in (select id from public.routes where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba');
delete from public.routes where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba';
delete from public.buses where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba';
update public.schools set latitude = null, longitude = null where id = 'e166e860-df33-4060-a50f-45152f2f13ba';
-- test admins (A0001..A0007, <role>@hillcrest.example.com)
delete from public.users where role = 'admin' and email like '%@hillcrest.example.com';
delete from public.admin_roles where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba' and admid is not null;
-- test drivers (0700000101..103, driverN@hillcrest.example.com)
delete from public.users where role = 'driver' and email like 'driver%@hillcrest.example.com';
delete from public.drivers where school_id = 'e166e860-df33-4060-a50f-45152f2f13ba' and phone like '0700000%';
delete from auth.users where email like '%@example.com' or email like '%@hillcrest.example.com';
delete from public.fees where adm_no like 'HC0%';
delete from public.parents where adm_no like 'HC0%';
delete from public.admin_roles where teacher_tsc_number between 'TSC-HIL-003' and 'TSC-HIL-016';
delete from public.teachers where tsc_number between 'TSC-HIL-003' and 'TSC-HIL-016';
delete from public.students where adm_no like 'HC0%';  -- cascades to scores, grades, reports
commit;
