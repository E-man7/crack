-- ============================================================================
-- Admin role, school self-registration, bulk import and the bursar fee desk.
--
--   1. Non-teaching admins (bursar, secretary, school admin, transport
--      manager) are real accounts: users.role = 'admin' + users.admid, linked
--      to an admin_roles row. They sign in with school + Admin ID (or email) +
--      PASSWORD (the old admin sign-in never checked a password).
--   2. _staff_school() now also knows admins, so every existing "staff of the
--      school" rule (reads, transport tools, …) works for them.
--   3. admin_roles is locked down: no anonymous access; staff of the school
--      read it; only the School Director / School Admin change it.
--   4. Role checks for the new tools: can_setup_school (import students,
--      teachers, fees), can_manage_fees (record payments), can_manage_staff.
--   5. A new school can register itself from the sign-up screen: the first
--      account becomes its School Admin with Admin ID A0001.
--   6. import_students / import_teachers / import_fees: bulk upsert from the
--      Import screen (CSV). Each returns counts and per-row errors.
--   7. fee_payments + record_fee_payment(): the bursar records a payment, the
--      term's fee row is updated and a receipt number is returned.
--
-- REQUIRES 20261119000001 / 20261119000002 and 20261217000001 (driver login).
-- Run once in the SQL Editor (one transaction).
-- ============================================================================

-- 0. Columns ----------------------------------------------------------------------
alter table public.admin_roles
  add column if not exists admid text,
  add column if not exists phone text,
  add column if not exists created_at timestamptz default now();

create unique index if not exists admin_roles_school_admid_uq
  on public.admin_roles (school_id, admid) where admid is not null;

alter table public.schools
  add column if not exists status text default 'active',
  add column if not exists created_by uuid references auth.users(id) on delete set null,
  add column if not exists registered_at timestamptz;

create unique index if not exists users_one_admin_per_admid
  on public.users (school, admid) where role = 'admin';

-- 1. Who is who ------------------------------------------------------------------

-- admin_roles row of the signed-in non-teaching admin, or NULL.
create or replace function public._caller_admin()
returns public.admin_roles
language sql stable security definer
set search_path = public
as $$
  select a.*
    from public.users u
    join public.schools s on s.school_name = u.school
    join public.admin_roles a on a.admid = u.admid and a.school_id = s.id
   where u.id = auth.uid() and u.role = 'admin' and u.admid is not null
   limit 1;
$$;

-- School of the signed-in STAFF member: teachers, and now non-teaching admins.
create or replace function public._staff_school()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select t.school_id
       from public.users u
       join public.teachers t on t.tsc_number = u.tsc_number
      where u.id = auth.uid() and u.role = 'teacher'
      limit 1),
    (public._caller_admin()).school_id);
$$;

-- TRUE when the caller holds one of these admin_roles at their school
-- (teachers through their TSC number, admins through their Admin ID).
create or replace function public._has_role(p_roles text[])
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.users u
      join public.admin_roles a on a.school_id = public._staff_school()
     where u.id = auth.uid()
       and lower(a.role) = any (select lower(r) from unnest(p_roles) r)
       and ((u.role = 'teacher' and a.teacher_tsc_number = u.tsc_number)
         or (u.role = 'admin' and a.admid = u.admid)));
$$;

create or replace function public.can_setup_school()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Secretary']); $$;

create or replace function public.can_manage_fees()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Bursar']); $$;

create or replace function public.can_manage_staff()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin']); $$;

-- The signed-in admin's profile for the admin portal.
create or replace function public.my_admin()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
           'id', a.id, 'name', a.name, 'role', a.role, 'admid', a.admid,
           'school_id', a.school_id, 'school_name', s.school_name,
           'can_setup', public.can_setup_school(),
           'can_manage_fees', public.can_manage_fees(),
           'can_manage_staff', public.can_manage_staff())
    from public.admin_roles a
    join public.schools s on s.id = a.school_id
   where a.id = (public._caller_admin()).id;
$$;

-- 2. admin_roles lockdown -------------------------------------------------------------
do $$
declare v_pol record;
begin
  for v_pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'admin_roles' loop
    execute format('drop policy %I on public.admin_roles', v_pol.policyname);
  end loop;
end $$;

alter table public.admin_roles enable row level security;
revoke all on public.admin_roles from anon;
grant select, insert, update, delete on public.admin_roles to authenticated;

create policy admin_roles_read on public.admin_roles
  for select to authenticated
  using (school_id = (select public._staff_school()));

create policy admin_roles_insert on public.admin_roles
  for insert to authenticated
  with check (school_id = (select public._staff_school()) and (select public.can_manage_staff()));

create policy admin_roles_update on public.admin_roles
  for update to authenticated
  using (school_id = (select public._staff_school()) and (select public.can_manage_staff()))
  with check (school_id = (select public._staff_school()) and (select public.can_manage_staff()));

create policy admin_roles_delete on public.admin_roles
  for delete to authenticated
  using (school_id = (select public._staff_school()) and (select public.can_manage_staff())
         -- nobody removes their own role (keeps at least the person doing it)
         and id is distinct from (public._caller_admin()).id);

-- Add a non-teaching admin; returns the new Admin ID (A0001, A0002, …).
create or replace function public.add_school_admin(p_name text, p_role text, p_phone text default null)
returns text
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_next int; v_admid text;
begin
  if v_school is null or not public.can_manage_staff() then
    raise exception 'Only the School Director or School Admin can add admins' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Name is required'; end if;
  if p_role not in ('School Admin', 'Bursar', 'Secretary', 'Transport Manager') then
    raise exception 'Unknown admin role %', p_role;
  end if;
  perform pg_advisory_xact_lock(hashtext('admid:' || v_school));
  select coalesce(max(substring(admid from '^A(\d+)$')::int), 0) + 1 into v_next
    from public.admin_roles where school_id = v_school;
  v_admid := 'A' || lpad(v_next::text, 4, '0');
  insert into public.admin_roles (school_id, name, role, admid, phone, permissions)
  values (v_school, trim(p_name), p_role, v_admid, public._clean_phone(p_phone), '[]'::jsonb);
  return v_admid;
end $$;

-- 3. Sign-up / sign-in --------------------------------------------------------------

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
  v_new_name text;
begin
  if v_role is null then
    return new;
  end if;

  -- New school registration: the first account becomes its School Admin.
  if v_role = 'admin' and coalesce((m ->> 'register_school')::boolean, false) then
    v_new_name := nullif(regexp_replace(btrim(m ->> 'school'), '\s+', ' ', 'g'), '');
    if v_new_name is null or length(v_new_name) < 3 then
      raise exception 'SIGNUP_SCHOOL_NAME_INVALID';
    end if;
    if exists (select 1 from public.schools where lower(school_name) = lower(v_new_name)) then
      raise exception 'SIGNUP_SCHOOL_EXISTS';
    end if;
    if coalesce(btrim(m ->> 'admin_name'), '') = '' then
      raise exception 'SIGNUP_NAME_REQUIRED';
    end if;
    insert into public.schools (school_name, status, created_by, registered_at)
    values (v_new_name, 'trial', new.id, now())
    returning * into v_school;
    v_admid := 'A0001';
    insert into public.admin_roles (school_id, name, role, admid, phone, permissions)
    values (v_school.id, btrim(m ->> 'admin_name'), 'School Admin', v_admid,
            public._clean_phone(m ->> 'phone'), '["all"]'::jsonb);
    insert into public.users (id, email, role, school, admid)
    values (new.id, new.email, 'admin', v_school.school_name, v_admid);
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
    if v_driver.id is null then raise exception 'SIGNUP_DRIVER_PHONE_INVALID'; end if;
    if v_driver.user_id is not null then raise exception 'SIGNUP_DRIVER_TAKEN'; end if;
  elsif v_role = 'admin' then
    v_admid := upper(nullif(btrim(m ->> 'admid'), ''));
    if v_admid is null or not exists (
         select 1 from public.admin_roles
          where upper(admid) = v_admid and school_id = v_school.id and teacher_tsc_number is null) then
      raise exception 'SIGNUP_ADMID_INVALID';
    end if;
    if exists (select 1 from public.users
                where role = 'admin' and school = v_school.school_name and upper(admid) = v_admid) then
      raise exception 'SIGNUP_ADMID_TAKEN';
    end if;
    select admid into v_admid from public.admin_roles
     where upper(admid) = v_admid and school_id = v_school.id limit 1;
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

create or replace function public.signup_identity_status(p_school_id uuid, p_role text, p_identifier text)
returns text
language plpgsql stable security definer
set search_path = public
as $$
declare v_driver public.drivers; v_school_name text;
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
  elsif p_role = 'admin' then
    select school_name into v_school_name from public.schools where id = p_school_id;
    if not exists (select 1 from public.admin_roles
                    where school_id = p_school_id and teacher_tsc_number is null
                      and upper(admid) = upper(btrim(p_identifier))) then return 'not_found'; end if;
    if exists (select 1 from public.users
                where role = 'admin' and school = v_school_name
                  and upper(admid) = upper(btrim(p_identifier))) then return 'taken'; end if;
    return 'ok';
  end if;
  return 'invalid_role';
end $$;

-- Is this school name free? (Register-a-school screen.)
create or replace function public.school_name_available(p_name text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select not exists (select 1 from public.schools
                      where lower(school_name) = lower(regexp_replace(btrim(p_name), '\s+', ' ', 'g')));
$$;

create or replace function public.login_email(p_school_id uuid, p_role text, p_identifier text)
returns text
language sql stable security definer
set search_path = public
as $$
  select email from (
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
    union all
    -- Admins: Admin ID (A0001) or their email address.
    select u.email
      from public.users u
      join public.schools s on s.school_name = u.school
     where p_role = 'admin'
       and s.id = p_school_id
       and u.role = 'admin'
       and (upper(u.admid) = upper(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier)))
  ) x
  limit 1;
$$;

-- 4. Bulk import ---------------------------------------------------------------------
-- Each takes a JSON array of row objects (keys as in the CSV templates) and
-- returns {"inserted": n, "updated": n, "errors": [{"row": i, "message": ...}]}.
-- Row numbers are 1-based data rows (the header is row 0).

create or replace function public.import_students(p_rows jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  r jsonb; i int := 0;
  v_adm text; v_name text; v_class text; v_owner uuid;
  v_ins int := 0; v_upd int := 0; v_errors jsonb := '[]'::jsonb;
begin
  if v_school is null or not public.can_setup_school() then
    raise exception 'You do not have permission to import students' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'Send between 1 and 5000 rows';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_adm   := nullif(btrim(r ->> 'adm_no'), '');
    v_name  := nullif(regexp_replace(btrim(r ->> 'name'), '\s+', ' ', 'g'), '');
    v_class := nullif(upper(btrim(r ->> 'class')), '');
    if v_adm is null or v_name is null or v_class is null then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'adm_no, name and class are required');
      continue;
    end if;
    select school_id into v_owner from public.students where adm_no = v_adm;
    if found and v_owner is distinct from v_school then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', format('Admission number %s belongs to another school', v_adm));
      continue;
    end if;
    begin
      if found then
        update public.students
           set name = v_name, class = v_class,
               pickup_point   = coalesce(nullif(btrim(r ->> 'pickup_point'), ''), pickup_point),
               drop_off_point = coalesce(nullif(btrim(r ->> 'drop_off_point'), ''), drop_off_point)
         where adm_no = v_adm;
        v_upd := v_upd + 1;
      else
        insert into public.students (adm_no, name, class, school_id, pickup_point, drop_off_point)
        values (v_adm, v_name, v_class, v_school,
                nullif(btrim(r ->> 'pickup_point'), ''), nullif(btrim(r ->> 'drop_off_point'), ''));
        v_ins := v_ins + 1;
      end if;

      -- Optional parent / guardian contact.
      if nullif(btrim(r ->> 'parent_name'), '') is not null or nullif(btrim(r ->> 'parent_phone'), '') is not null then
        if exists (select 1 from public.parents where adm_no = v_adm) then
          update public.parents
             set name = coalesce(nullif(btrim(r ->> 'parent_name'), ''), name),
                 email = coalesce(nullif(lower(btrim(r ->> 'parent_email')), ''), email),
                 emergency_contact_full_name = coalesce(nullif(btrim(r ->> 'parent_name'), ''), emergency_contact_full_name),
                 emergency_contact_phone_number = coalesce(public._clean_phone(r ->> 'parent_phone'), emergency_contact_phone_number)
           where adm_no = v_adm;
        else
          insert into public.parents (adm_no, name, email, grade, school,
                                      emergency_contact_full_name, emergency_contact_relationship,
                                      emergency_contact_phone_number, emergency_contact_is_primary)
          select v_adm, nullif(btrim(r ->> 'parent_name'), ''), nullif(lower(btrim(r ->> 'parent_email')), ''),
                 v_class, s.school_name, nullif(btrim(r ->> 'parent_name'), ''), 'Parent',
                 public._clean_phone(r ->> 'parent_phone'), true
            from public.schools s where s.id = v_school;
        end if;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'errors', v_errors);
end $$;

create or replace function public.import_teachers(p_rows jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  r jsonb; i int := 0;
  v_tsc text; v_name text; v_owner uuid; v_subjects text[];
  v_ins int := 0; v_upd int := 0; v_errors jsonb := '[]'::jsonb;
begin
  if v_school is null or not public.can_setup_school() then
    raise exception 'You do not have permission to import teachers' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Send between 1 and 2000 rows';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_tsc  := nullif(upper(btrim(r ->> 'tsc_number')), '');
    v_name := nullif(regexp_replace(btrim(r ->> 'name'), '\s+', ' ', 'g'), '');
    if v_tsc is null or v_name is null then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'tsc_number and name are required');
      continue;
    end if;
    -- "math; english" or "math, english" → {math,english}
    select coalesce(array_agg(lower(btrim(x))) filter (where btrim(x) <> ''), '{}')
      into v_subjects
      from regexp_split_to_table(coalesce(r ->> 'subjects', ''), '[;,|]') x;

    select school_id into v_owner from public.teachers where upper(tsc_number) = v_tsc;
    if found and v_owner is distinct from v_school then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', format('TSC number %s belongs to another school', v_tsc));
      continue;
    end if;
    begin
      if found then
        update public.teachers
           set name = v_name,
               subjects = case when cardinality(v_subjects) > 0 then v_subjects else subjects end,
               class_teacher = coalesce(nullif(upper(btrim(r ->> 'class_teacher')), ''), class_teacher),
               max_lessons_per_day = coalesce(nullif(btrim(r ->> 'max_lessons_per_day'), '')::int, max_lessons_per_day)
         where upper(tsc_number) = v_tsc;
        v_upd := v_upd + 1;
      else
        insert into public.teachers (tsc_number, name, class_teacher, subjects, max_lessons_per_day, school_id)
        values (v_tsc, v_name, nullif(upper(btrim(r ->> 'class_teacher')), ''), v_subjects,
                coalesce(nullif(btrim(r ->> 'max_lessons_per_day'), '')::int, 6), v_school);
        v_ins := v_ins + 1;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'errors', v_errors);
end $$;

-- Fees for one term: one row per student per term/year (see 20261120000003).
-- Columns: adm_no, total_fees, paid_fees (optional; kept when blank).
create or replace function public.import_fees(p_rows jsonb, p_term text, p_academic_year text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  r jsonb; i int := 0;
  v_adm text; v_total numeric; v_paid numeric; v_cal uuid;
  v_ins int := 0; v_upd int := 0; v_errors jsonb := '[]'::jsonb;
begin
  if v_school is null or not (public.can_setup_school() or public.can_manage_fees()) then
    raise exception 'You do not have permission to import fees' using errcode = '42501';
  end if;
  if coalesce(btrim(p_term), '') = '' or coalesce(btrim(p_academic_year), '') = '' then
    raise exception 'Choose the term and year these fees are for';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'Send between 1 and 5000 rows';
  end if;

  select id into v_cal from public.school_calendar
   where school_id = v_school and term_name = btrim(p_term) and academic_year = btrim(p_academic_year)
   limit 1;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_adm := nullif(btrim(r ->> 'adm_no'), '');
    begin
      v_total := nullif(regexp_replace(coalesce(r ->> 'total_fees', ''), '[^0-9.]', '', 'g'), '')::numeric;
      v_paid  := nullif(regexp_replace(coalesce(r ->> 'paid_fees', ''), '[^0-9.]', '', 'g'), '')::numeric;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'Amounts must be numbers');
      continue;
    end;
    if v_adm is null or v_total is null then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'adm_no and total_fees are required');
      continue;
    end if;
    if not exists (select 1 from public.students where adm_no = v_adm and school_id = v_school) then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', format('No student %s at this school', v_adm));
      continue;
    end if;
    begin
      update public.fees
         set total_fees = v_total, paid_fees = coalesce(v_paid, paid_fees),
             school_calendar_id = coalesce(v_cal, school_calendar_id)
       where adm_no = v_adm and term = btrim(p_term) and academic_year = btrim(p_academic_year);
      if found then
        v_upd := v_upd + 1;
      else
        insert into public.fees (adm_no, total_fees, paid_fees, term, academic_year, school_calendar_id)
        values (v_adm, v_total, coalesce(v_paid, 0), btrim(p_term), btrim(p_academic_year), v_cal);
        v_ins := v_ins + 1;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'errors', v_errors);
end $$;

-- 5. Fee payments (bursar) ----------------------------------------------------------
create table if not exists public.fee_payments (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  adm_no       text not null,
  amount       numeric not null check (amount > 0),
  method       text not null default 'M-PESA',
  reference    text,
  term         text,
  academic_year text,
  paid_on      date not null default current_date,
  receipt_no   text not null,
  recorded_by  uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists fee_payments_school_idx on public.fee_payments (school_id, created_at desc);
create index if not exists fee_payments_adm_idx on public.fee_payments (adm_no);
create unique index if not exists fee_payments_receipt_uq on public.fee_payments (school_id, receipt_no);
create unique index if not exists fee_payments_reference_uq
  on public.fee_payments (school_id, upper(reference)) where reference is not null;

alter table public.fee_payments enable row level security;
revoke all on public.fee_payments from anon;
revoke insert, update, delete, truncate on public.fee_payments from authenticated;
grant select on public.fee_payments to authenticated;

drop policy if exists fee_payments_read on public.fee_payments;
create policy fee_payments_read on public.fee_payments
  for select to authenticated
  using ((select public.can_see_student(adm_no)));

-- Records a payment against the student's fee row for that term (default: the
-- newest row) and returns {receipt_no, balance}.
create or replace function public.record_fee_payment(
  p_adm_no text, p_amount numeric, p_method text default 'M-PESA', p_reference text default null,
  p_paid_on date default null, p_term text default null, p_academic_year text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_fee record; v_next int; v_receipt text; v_balance numeric;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the bursar, School Admin or Director can record payments' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above zero'; end if;
  if p_method not in ('M-PESA', 'Bank', 'Cash', 'Cheque', 'Other') then raise exception 'Unknown payment method'; end if;
  if not exists (select 1 from public.students where adm_no = btrim(p_adm_no) and school_id = v_school) then
    raise exception 'No student % at this school', p_adm_no;
  end if;
  if nullif(btrim(p_reference), '') is not null and exists (
       select 1 from public.fee_payments
        where school_id = v_school and upper(reference) = upper(btrim(p_reference))) then
    raise exception 'A payment with reference % is already recorded', btrim(p_reference);
  end if;

  select ctid, id, term, academic_year into v_fee
    from public.fees
   where adm_no = btrim(p_adm_no)
     and (p_term is null or term = p_term)
     and (p_academic_year is null or academic_year = p_academic_year)
   order by academic_year desc nulls last, term desc nulls last, created_at desc nulls last
   limit 1
   for update;
  if not found then
    raise exception 'No fee record for % yet. Import or add the term''s fees first.', p_adm_no;
  end if;

  update public.fees set paid_fees = coalesce(paid_fees, 0) + p_amount where ctid = v_fee.ctid
  returning coalesce(total_fees, 0) - coalesce(paid_fees, 0) into v_balance;

  perform pg_advisory_xact_lock(hashtext('receipt:' || v_school));
  select count(*) + 1 into v_next from public.fee_payments where school_id = v_school;
  v_receipt := 'RCT-' || to_char(now() at time zone 'Africa/Nairobi', 'YYYY') || '-' || lpad(v_next::text, 5, '0');

  insert into public.fee_payments (school_id, adm_no, amount, method, reference, term, academic_year,
                                   paid_on, receipt_no, recorded_by)
  values (v_school, btrim(p_adm_no), p_amount, p_method, nullif(btrim(p_reference), ''),
          v_fee.term, v_fee.academic_year,
          coalesce(p_paid_on, (now() at time zone 'Africa/Nairobi')::date), v_receipt, auth.uid());

  return jsonb_build_object('receipt_no', v_receipt, 'balance', v_balance,
                            'term', v_fee.term, 'academic_year', v_fee.academic_year);
end $$;

-- 6. Setup checklist for the admin home ----------------------------------------------
create or replace function public.school_setup_status()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public._staff_school() is null then null else jsonb_build_object(
    'students',   (select count(*) from public.students where school_id = public._staff_school()),
    'teachers',   (select count(*) from public.teachers where school_id = public._staff_school()),
    'classes',    (select count(distinct class) from public.students where school_id = public._staff_school()),
    'fees',       (select count(*) from public.fees f join public.students s on s.adm_no = f.adm_no
                    where s.school_id = public._staff_school()),
    'terms',      (select count(*) from public.school_calendar where school_id = public._staff_school()),
    'buses',      (select count(*) from public.buses where school_id = public._staff_school()),
    'drivers',    (select count(*) from public.drivers where school_id = public._staff_school()),
    'admins',     (select count(*) from public.admin_roles where school_id = public._staff_school()),
    'payment_methods',
                  (select count(*) from public.school_mobile_payments where school_id = public._staff_school())
                + (select count(*) from public.school_bank_accounts where school_id = public._staff_school()),
    'has_location', (select latitude is not null from public.schools where id = public._staff_school())
  ) end;
$$;

-- 7. Grants ----------------------------------------------------------------------------
revoke execute on function
  public._caller_admin(), public._has_role(text[]),
  public.can_setup_school(), public.can_manage_fees(), public.can_manage_staff(),
  public.my_admin(), public.add_school_admin(text, text, text),
  public.import_students(jsonb), public.import_teachers(jsonb), public.import_fees(jsonb, text, text),
  public.record_fee_payment(text, numeric, text, text, date, text, text),
  public.school_setup_status()
from public, anon;

grant execute on function
  public.can_setup_school(), public.can_manage_fees(), public.can_manage_staff(),
  public.my_admin(), public.add_school_admin(text, text, text),
  public.import_students(jsonb), public.import_teachers(jsonb), public.import_fees(jsonb, text, text),
  public.record_fee_payment(text, numeric, text, text, date, text, text),
  public.school_setup_status()
to authenticated;

grant execute on function
  public.signup_identity_status(uuid, text, text),
  public.login_email(uuid, text, text),
  public.school_name_available(text)
to anon, authenticated;

grant execute on function public._staff_school() to authenticated;
