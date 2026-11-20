-- Removes the Hillcrest mock data inserted by seed.sql
begin;
-- login accounts (identities and sessions cascade from auth.users)
delete from public.users where adm_no like 'HC0%' or tsc_number between 'TSC-HIL-003' and 'TSC-HIL-016';
delete from auth.users where email like '%@example.com' or email like '%@hillcrest.example.com';
delete from public.fees where adm_no like 'HC0%';
delete from public.parents where adm_no like 'HC0%';
delete from public.admin_roles where teacher_tsc_number between 'TSC-HIL-003' and 'TSC-HIL-016';
delete from public.teachers where tsc_number between 'TSC-HIL-003' and 'TSC-HIL-016';
delete from public.students where adm_no like 'HC0%';  -- cascades to scores, grades, reports
commit;
