-- ============================================================================
-- Sign-in / sign-up hardening (admin flow intentionally untouched: admin_roles
-- keeps its current grants while the admin side is still in testing).
--
--   1. Identity helpers trust only public.users, never user_metadata (which
--      any signed-in user can rewrite with auth.updateUser()).
--   2. public.users rows are created by a trigger on auth.users that checks
--      the TSC / admission number against the chosen school. Clients can no
--      longer insert or edit users rows, so nobody can pick their own role.
--   3. One account per teacher (TSC number) and per child (admission number).
--   4. Anonymous callers get two narrow functions instead of table access:
--        signup_identity_status()  - "is this ID valid / already registered?"
--        login_email()             - the email to pass to signInWithPassword
--   5. user_devices: RLS (own rows only), refresh tokens are no longer stored,
--      the 4-device cap moves into the database.
--   6. anon loses all access to users, students, teachers, parents and write
--      access to schools (the school picker still reads names).
-- ============================================================================

-- 1. Identity helpers ----------------------------------------------------------
create or replace function public._caller_adm_no()
returns text
language sql stable security definer
set search_path = public
as $$
  select nullif(u.adm_no, '')
    from public.users u
   where u.id = auth.uid() and u.role in ('parent', 'student');
$$;

create or replace function public._caller_tsc()
returns text
language sql stable security definer
set search_path = public
as $$
  select nullif(u.tsc_number, '')
    from public.users u
   where u.id = auth.uid() and u.role = 'teacher';
$$;

-- School of the signed-in STAFF member (teachers only, never parents), or NULL.
create or replace function public._staff_school()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select t.school_id
    from public.users u
    join public.teachers t on t.tsc_number = u.tsc_number
   where u.id = auth.uid() and u.role = 'teacher'
   limit 1;
$$;

create or replace function public.current_school_id()
returns uuid
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    public._staff_school(),
    (select s.school_id from public.students s
      where s.adm_no = public._caller_adm_no()
      limit 1));
$$;

-- 2/3. Account creation ---------------------------------------------------------
create unique index if not exists users_one_teacher_per_tsc
  on public.users (tsc_number) where role = 'teacher';
create unique index if not exists users_one_parent_per_adm_no
  on public.users (adm_no) where role = 'parent';

-- Runs for every new auth user. Sign-ups from the app carry role + school in
-- their metadata; anything invalid aborts the sign-up, so no half-created
-- accounts are left behind. Users created without a role (dashboard, invites)
-- get no profile row and therefore no access.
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
begin
  if v_role is null then
    return new;
  end if;

  -- Newer builds send school_id; older builds only send the school name.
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
  elsif v_role = 'admin' then
    -- Same check the app used to do client-side; admin flow is still in testing.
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
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Keep users.email in step when someone changes their login email, otherwise
-- login_email() would hand out the old address.
create or replace function public.sync_auth_user_email()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.users set email = new.email where id = new.id;
  return new;
end $$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (new.email is distinct from old.email)
  execute function public.sync_auth_user_email();

-- Repair accounts whose sign-up died between auth.signUp and the client insert.
insert into public.users (id, email, role, school, adm_no, tsc_number)
select au.id, au.email, 'parent', s.school_name, st.adm_no, null
  from auth.users au
  join public.schools s  on s.school_name = au.raw_user_meta_data ->> 'school'
  join public.students st on st.adm_no = btrim(au.raw_user_meta_data ->> 'adm_no') and st.school_id = s.id
 where au.raw_user_meta_data ->> 'role' = 'parent'
   and not exists (select 1 from public.users u where u.id = au.id)
   and not exists (select 1 from public.users u where u.role = 'parent' and u.adm_no = st.adm_no);

insert into public.users (id, email, role, school, adm_no, tsc_number)
select au.id, au.email, 'teacher', s.school_name, null, t.tsc_number
  from auth.users au
  join public.schools s  on s.school_name = au.raw_user_meta_data ->> 'school'
  join public.teachers t on t.tsc_number = btrim(au.raw_user_meta_data ->> 'tsc_number') and t.school_id = s.id
 where au.raw_user_meta_data ->> 'role' = 'teacher'
   and not exists (select 1 from public.users u where u.id = au.id)
   and not exists (select 1 from public.users u where u.role = 'teacher' and u.tsc_number = t.tsc_number);

-- 4. Functions the signed-out screens call -----------------------------------
-- 'ok' | 'not_found' | 'taken' | 'invalid_role'
create or replace function public.signup_identity_status(p_school_id uuid, p_role text, p_identifier text)
returns text
language sql stable security definer
set search_path = public
as $$
  select case p_role
    when 'teacher' then case
      when not exists (select 1 from public.teachers
                        where tsc_number = btrim(p_identifier) and school_id = p_school_id) then 'not_found'
      when exists (select 1 from public.users
                    where role = 'teacher' and tsc_number = btrim(p_identifier)) then 'taken'
      else 'ok' end
    when 'parent' then case
      when not exists (select 1 from public.students
                        where adm_no = btrim(p_identifier) and school_id = p_school_id) then 'not_found'
      when exists (select 1 from public.users
                    where role = 'parent' and adm_no = btrim(p_identifier)) then 'taken'
      else 'ok' end
    else 'invalid_role'
  end;
$$;

-- Email of the parent/teacher account for this school + ID, or NULL.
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
   limit 1;
$$;

revoke execute on function
  public.signup_identity_status(uuid, text, text),
  public.login_email(uuid, text, text),
  public.handle_new_auth_user(),
  public.sync_auth_user_email()
from public;
grant execute on function
  public.signup_identity_status(uuid, text, text),
  public.login_email(uuid, text, text)
to anon, authenticated;

-- 2. public.users lockdown ------------------------------------------------------
alter table public.users enable row level security;
drop policy if exists "Enable authenticated users to read their own data" on public.users;
drop policy if exists users_read_own on public.users;
create policy users_read_own on public.users
  for select to authenticated
  using (id = (select auth.uid()));

revoke all on public.users from anon;
revoke insert, update, delete, truncate, references, trigger on public.users from authenticated;
grant select on public.users to authenticated;

-- 5. user_devices ----------------------------------------------------------------
alter table public.user_devices drop column if exists refresh_token;

create unique index if not exists user_devices_user_device_key
  on public.user_devices (user_id, device_id);

alter table public.user_devices enable row level security;
drop policy if exists user_devices_own on public.user_devices;
create policy user_devices_own on public.user_devices
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.user_devices from anon;

-- Keep at most 4 devices per user (oldest login dropped first).
create or replace function public.user_devices_cap()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  delete from public.user_devices d
   where d.user_id = new.user_id
     and d.id in (select id from public.user_devices
                   where user_id = new.user_id
                   order by coalesce(last_login, created_at) desc nulls last
                   offset 4);
  return null;
end $$;
revoke execute on function public.user_devices_cap() from public;

drop trigger if exists user_devices_cap on public.user_devices;
create trigger user_devices_cap
  after insert on public.user_devices
  for each row execute function public.user_devices_cap();

-- 6. Remove anonymous access -------------------------------------------------------
revoke all on public.students, public.teachers, public.parents from anon;
revoke insert, update, delete, truncate, references, trigger on public.schools from anon;

-- ----------------------------------------------------------------------------
-- RECOMMENDED, run separately: refresh tokens were readable by anyone until
-- now. This signs every device out once so any copied token is useless.
-- delete from auth.sessions;
-- ----------------------------------------------------------------------------
