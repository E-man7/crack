-- Safer accounts, and fixes to chat, staff attendance, push, certificates and clubs.
-- Run after 20261218000015_null_guard_fix.sql. Safe to run twice.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ═════════════════════════════════════ PART A: WHO MAY HAND OUT ROLES ═════════════════════════════════════
-- 0013 widened can_manage_staff() to Principals and Deputies for leave. The same check guards
-- admin_roles, so they could have made themselves School Director. Leave now has its own check.
create or replace function public.can_manage_staff()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin']) $$;
create or replace function public.can_manage_leave()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal']) $$;

-- Only a Director (or the School Admin while the school has none) may create, change or remove a School Director.
create or replace function public._guard_director_role()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  -- Server jobs, the SQL editor and school registration have no signed-in user.
  if auth.uid() is not null
     and (lower(coalesce(case when tg_op <> 'DELETE' then new.role end, '')) = 'school director'
          or lower(coalesce(case when tg_op <> 'INSERT' then old.role end, '')) = 'school director')
     and public._is_director() is not true then
    raise exception 'Only the School Director can give or take away the School Director role' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists guard_director_role on public.admin_roles;
create trigger guard_director_role before insert or update or delete on public.admin_roles
  for each row execute function public._guard_director_role();

-- ═════════════════════════════════════ PART B: SIGN-UP ═════════════════════════════════════
-- Knowing an admission number, TSC number or Admin ID is no longer enough. An account opens with an
-- invite code from the school, or after the office approves it. Until then it can see nothing.
create table if not exists public.signup_invites (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  role            text not null check (role in ('parent', 'teacher', 'driver', 'admin')),
  key             text not null,                     -- admission no | TSC no | driver id | Admin ID
  code            text not null unique,
  max_uses        int not null default 1,
  uses            int not null default 0,
  created_by_name text,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '30 days'
);
create index if not exists signup_invites_key_idx on public.signup_invites (school_id, role, key);
create table if not exists public.signup_requests (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  school_id       uuid not null references public.schools(id) on delete cascade,
  role            text not null,
  key             text not null,
  name            text,
  phone           text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  via             text,                              -- invite | office
  note            text,
  decided_by_name text,
  decided_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists signup_requests_school_idx on public.signup_requests (school_id, status, created_at desc);
create table if not exists public.signin_tries (k text not null, at timestamptz not null default now());
create index if not exists signin_tries_idx on public.signin_tries (k, at);
do $$ declare t text; begin
  foreach t in array array['signup_invites', 'signup_requests', 'signin_tries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Both parents can have an account now (each one is let in by the school).
drop index if exists public.users_one_parent_per_adm_no;
create index if not exists users_parent_adm_no_idx on public.users (adm_no) where role = 'parent';

-- 8 letters and numbers, without the ones that look alike.
create or replace function public._new_code()
returns text language plpgsql volatile set search_path = public
as $$
declare a text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()); v text := ''; i int;
begin
  foreach i in array array[0, 1, 2, 3, 16, 17, 18, 19] loop v := v || substr(a, get_byte(b, i) % 31 + 1, 1); end loop;
  return v;
end $$;

-- The school record an ID belongs to: admission no, TSC no, driver id or Admin ID as stored; null = none.
create or replace function public._signup_key(p_school uuid, p_role text, p_id text)
returns text language sql stable security definer set search_path = public
as $$
  select case p_role
    when 'parent' then (select adm_no::text from public.students where school_id = p_school and adm_no::text = btrim(p_id))
    when 'teacher' then (select tsc_number::text from public.teachers where school_id = p_school and tsc_number::text = btrim(p_id) limit 1)
    when 'driver' then ((public._driver_by_phone(p_school, p_id)).id)::text
    when 'admin' then (select admid from public.admin_roles where school_id = p_school and teacher_tsc_number is null and upper(admid) = upper(btrim(p_id)) limit 1)
  end;
$$;

-- What the school knows about that record.
create or replace function public._signup_rec(p_school uuid, p_role text, p_key text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select case p_role
    when 'parent' then (select jsonb_build_object('name', s.name, 'detail', s.class, 'phone', public._parent_phone(p_key),
        'email', (select p.email from public.parents p where p.adm_no = p_key and p.email is not null limit 1),
        'accounts', (select count(*) from public.users u where u.role = 'parent' and u.adm_no = p_key), 'max', 4)
      from public.students s where s.school_id = p_school and s.adm_no::text = p_key)
    when 'teacher' then (select jsonb_build_object('name', t.name, 'detail', coalesce((select string_agg(distinct a.role, ', ') from public.admin_roles a
            where a.school_id = p_school and a.teacher_tsc_number::text = p_key), 'Teacher'),
        'phone', public._teacher_phone(to_jsonb(t)), 'email', to_jsonb(t) ->> 'email',
        'accounts', (select count(*) from public.users u where u.role = 'teacher' and u.tsc_number = p_key), 'max', 1)
      from public.teachers t where t.school_id = p_school and t.tsc_number::text = p_key limit 1)
    when 'driver' then (select jsonb_build_object('name', d.full_name, 'detail', 'Driver', 'phone', public._norm_phone(d.phone), 'email', null,
        'accounts', case when d.user_id is null then 0 else 1 end, 'max', 1)
      from public.drivers d where d.school_id = p_school and d.id::text = p_key)
    when 'admin' then (select jsonb_build_object('name', min(a.name), 'detail', string_agg(distinct a.role, ', '), 'phone', public._norm_phone(max(a.phone)), 'email', null,
        'accounts', (select count(*) from public.users u join public.schools s on s.school_name = u.school where s.id = p_school and u.role = 'admin' and u.admid = p_key), 'max', 1)
      from public.admin_roles a where a.school_id = p_school and a.admid = p_key and a.teacher_tsc_number is null having count(*) > 0)
  end;
$$;

create or replace function public._signup_full(p_rec jsonb)
returns boolean language sql immutable
as $$ select (p_rec ->> 'accounts')::int >= (p_rec ->> 'max')::int $$;

-- May the caller let this person in? Families, drivers and plain teachers: the office.
-- Anyone holding a school role: the Director or School Admin. A School Director: only a Director,
-- or the School Admin while no Director has an account.
create or replace function public._may_admit(p_school uuid, p_role text, p_key text)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_roles text[];
begin
  if p_school is null or p_school is distinct from public._staff_school() then return false; end if;
  select coalesce(array_agg(lower(a.role)), '{}') into v_roles from public.admin_roles a
   where a.school_id = p_school and ((p_role = 'teacher' and a.teacher_tsc_number::text = p_key) or (p_role = 'admin' and a.teacher_tsc_number is null and a.admid = p_key));
  if 'school director' = any (v_roles) then
    return coalesce(public._has_role(array['School Director']) or (public._has_role(array['School Admin']) and not exists (
      select 1 from public.admin_roles a join public.schools s on s.id = a.school_id
        join public.users u on (u.role = 'teacher' and u.tsc_number = a.teacher_tsc_number::text) or (u.role = 'admin' and u.school = s.school_name and u.admid = a.admid)
       where a.school_id = p_school and lower(a.role) = 'school director')), false);
  end if;
  if p_role = 'admin' or cardinality(v_roles) > 0 then return coalesce(public._has_role(array['School Director', 'School Admin']), false); end if;
  return coalesce(public._has_role(array['School Director', 'School Admin', 'Secretary', 'Principal', 'Deputy Principal'])
                  or (p_role = 'driver' and public._has_role(array['Transport Manager'])), false);
end $$;

create or replace function public.can_approve_accounts()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(public._has_role(array['School Director', 'School Admin', 'Secretary', 'Principal', 'Deputy Principal']), false) $$;

-- Open the account: this is the only place a family or staff login is created.
create or replace function public._signup_accept(p_user uuid, p_school uuid, p_role text, p_key text)
returns void language plpgsql security definer set search_path = public
as $$
declare v_rec jsonb; v_email text;
begin
  perform pg_advisory_xact_lock(hashtext('signup:' || p_school || p_role || p_key));
  if exists (select 1 from public.users where id = p_user) then raise exception 'This account is already open'; end if;
  v_rec := public._signup_rec(p_school, p_role, p_key);
  if v_rec is null then raise exception 'That record is no longer at the school'; end if;
  if public._signup_full(v_rec) then raise exception 'SIGNUP_TAKEN'; end if;
  select email into v_email from auth.users where id = p_user;
  insert into public.users (id, email, role, school, adm_no, tsc_number, admid)
  select p_user, v_email, p_role, s.school_name, case when p_role = 'parent' then p_key end, case when p_role = 'teacher' then p_key end, case when p_role = 'admin' then p_key end
    from public.schools s where s.id = p_school;
  if p_role = 'driver' then update public.drivers set user_id = p_user where id::text = p_key; end if;
end $$;

create or replace function public._clean_code(p text)
returns text language sql immutable as $$ select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;

-- Spend one use of a code. False when it is wrong, used up, expired or for someone else.
create or replace function public._invite_use(p_code text, p_school uuid, p_role text, p_key text)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  update public.signup_invites set uses = uses + 1
   where code = public._clean_code(p_code) and school_id = p_school and role = p_role and key = p_key and uses < max_uses and expires_at > now();
  return found;
end $$;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  m        jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role   text  := lower(nullif(btrim(m ->> 'role'), ''));
  v_school public.schools;
  v_key    text;
  v_rec    jsonb;
  v_code   text := public._clean_code(m ->> 'invite_code');
  v_new_name text;
  v_quiet  boolean;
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
    insert into public.admin_roles (school_id, name, role, admid, phone, permissions)
    values (v_school.id, btrim(m ->> 'admin_name'), 'School Admin', 'A0001',
            public._clean_phone(m ->> 'phone'), '["all"]'::jsonb);
    insert into public.users (id, email, role, school, admid)
    values (new.id, new.email, 'admin', v_school.school_name, 'A0001');
    return new;
  end if;

  if (m ->> 'school_id') ~* '^[0-9a-f-]{36}$' then
    select * into v_school from public.schools where id = (m ->> 'school_id')::uuid;
  end if;
  if v_school.id is null then
    select * into v_school from public.schools where school_name = m ->> 'school';
  end if;
  if v_school.id is null then raise exception 'SIGNUP_SCHOOL_NOT_FOUND'; end if;
  if v_role not in ('parent', 'teacher', 'driver', 'admin') then raise exception 'SIGNUP_ROLE_INVALID'; end if;

  v_key := public._signup_key(v_school.id, v_role, case v_role when 'parent' then m ->> 'adm_no' when 'teacher' then m ->> 'tsc_number'
                                                                when 'driver' then m ->> 'phone' else m ->> 'admid' end);
  if v_key is null then
    raise exception '%', case v_role when 'parent' then 'SIGNUP_ADM_NO_INVALID' when 'teacher' then 'SIGNUP_TSC_INVALID'
                                     when 'driver' then 'SIGNUP_DRIVER_PHONE_INVALID' else 'SIGNUP_ADMID_INVALID' end;
  end if;
  v_rec := public._signup_rec(v_school.id, v_role, v_key);
  if public._signup_full(v_rec) then raise exception 'SIGNUP_TAKEN'; end if;
  if v_code is not null and not public._invite_use(v_code, v_school.id, v_role, v_key) then raise exception 'SIGNUP_CODE_INVALID'; end if;

  v_quiet := exists (select 1 from public.signup_requests where school_id = v_school.id and status = 'pending' and created_at > now() - interval '1 hour');
  insert into public.signup_requests (user_id, school_id, role, key, name, phone, status, via, decided_at)
  values (new.id, v_school.id, v_role, v_key, nullif(left(btrim(coalesce(m ->> 'full_name', '')), 100), ''),
          nullif(left(btrim(coalesce(m ->> 'contact_phone', m ->> 'phone', '')), 20), ''),
          case when v_code is null then 'pending' else 'approved' end, case when v_code is not null then 'invite' end, case when v_code is not null then now() end);
  if v_code is not null then
    perform public._signup_accept(new.id, v_school.id, v_role, v_key);
  elsif not v_quiet then
    begin
      perform public._notify_office(v_school.id, array['School Director', 'School Admin', 'Secretary'], 'New account waiting',
        'Someone asked for a School360 account. Open School → Accounts & invites to check who they are.');
    exception when others then raise warning 'signup notice: %', sqlerrm;
    end;
  end if;
  return new;
end $$;

create or replace function public.signup_identity_status(p_school_id uuid, p_role text, p_identifier text)
returns text language plpgsql stable security definer set search_path = public
as $$
declare v_key text;
begin
  if p_role not in ('parent', 'teacher', 'driver', 'admin') then return 'invalid_role'; end if;
  v_key := public._signup_key(p_school_id, p_role, p_identifier);
  if v_key is null then return 'not_found'; end if;
  return case when public._signup_full(public._signup_rec(p_school_id, p_role, v_key)) then 'taken' else 'ok' end;
end $$;

-- What an invite code is for, so the person only types the code.
create or replace function public.invite_lookup(p_code text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce((
    select jsonb_build_object('found', true, 'school_id', i.school_id, 'school', s.school_name, 'role', i.role,
             'identifier', case when i.role = 'driver' then (select phone from public.drivers where id::text = i.key) else i.key end,
             'name', split_part(btrim(coalesce(public._signup_rec(i.school_id, i.role, i.key) ->> 'name', '')), ' ', 1))
      from public.signup_invites i join public.schools s on s.id = i.school_id
     where i.code = public._clean_code(p_code) and i.uses < i.max_uses and i.expires_at > now()), jsonb_build_object('found', false));
$$;

-- The waiting page of a person who is not in yet.
create or replace function public.my_signup()
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('status', case when exists (select 1 from public.users where id = auth.uid()) then 'approved' else r.status end,
                            'school', s.school_name, 'contact_info', s.contact_info, 'role', r.role, 'note', case when r.status = 'rejected' then r.note end, 'asked_at', r.created_at)
    from public.signup_requests r join public.schools s on s.id = r.school_id where r.user_id = auth.uid();
$$;

create or replace function public.signup_use_code(p_code text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare r public.signup_requests;
begin
  select * into r from public.signup_requests where user_id = auth.uid() for update;
  if r.user_id is null then raise exception 'Sign up first' using errcode = '42501'; end if;
  if exists (select 1 from public.users where id = r.user_id) then return true; end if;
  if not public._invite_use(p_code, r.school_id, r.role, r.key) then return false; end if;
  perform public._signup_accept(r.user_id, r.school_id, r.role, r.key);
  update public.signup_requests set status = 'approved', via = 'invite', decided_at = now(), note = null where user_id = r.user_id;
  return true;
end $$;

-- ── Office: requests and invites ──
create or replace function public.signup_queue()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or public.can_approve_accounts() is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', r.user_id, 'role', r.role, 'key', case when r.role = 'driver' then null else r.key end, 'status', r.status, 'via', r.via, 'asked_name', r.name, 'asked_phone', r.phone,
             'email', a.email, 'email_confirmed', case when to_jsonb(a) ? 'email_confirmed_at' then to_jsonb(a) ->> 'email_confirmed_at' is not null end, 'asked_at', r.created_at,
             'decided_by', r.decided_by_name, 'decided_at', r.decided_at, 'note', r.note, 'record', x.rec - 'max',
             'phone_match', public._norm_phone(r.phone) = public._norm_phone(x.rec ->> 'phone'),
             'can_decide', public._may_admit(v_school, r.role, r.key)) order by (r.status = 'pending') desc, r.created_at desc)
           from (select * from public.signup_requests where school_id = v_school and (status = 'pending' or created_at > now() - interval '60 days')
                  order by (status = 'pending') desc, created_at desc limit 300) r
           join auth.users a on a.id = r.user_id
           cross join lateral (select public._signup_rec(v_school, r.role, r.key) rec) x), '[]'::jsonb);
end $$;

create or replace function public.signup_decide(p_user uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare r public.signup_requests;
begin
  select * into r from public.signup_requests where user_id = p_user and school_id = public._staff_school() for update;
  if r.user_id is null or public._may_admit(r.school_id, r.role, r.key) is not true then
    raise exception 'Only the Director or School Admin can decide this account' using errcode = '42501';
  end if;
  if r.status = 'approved' then raise exception 'This account is already open'; end if;
  if p_approve then
    begin
      perform public._signup_accept(r.user_id, r.school_id, r.role, r.key);
    exception when raise_exception then
      if sqlerrm = 'SIGNUP_TAKEN' then raise exception 'There is already an account for this person'; end if;
      raise;
    end;
  end if;
  update public.signup_requests set status = case when p_approve then 'approved' else 'rejected' end, via = case when p_approve then 'office' end,
         note = nullif(left(btrim(coalesce(p_note, '')), 300), ''), decided_by_name = public._caller_name(), decided_at = now() where user_id = r.user_id;
end $$;

-- People who can be invited, and their code if they have one.
create or replace function public.signup_people(p_role text, p_class text default null, p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or public.can_approve_accounts() is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg((x.rec - 'max' - 'email') || jsonb_build_object('key', k.key, 'full', public._signup_full(x.rec), 'can_invite', k.ok,
             'code', case when k.ok then i.code end, 'expires_at', case when k.ok then i.expires_at end) order by x.rec ->> 'detail', x.rec ->> 'name')
      from (select q.key, public._may_admit(v_school, p_role, q.key) ok from (
              select s.adm_no::text key from public.students s where p_role = 'parent' and s.school_id = v_school and s.class is not null
                 and (coalesce(p_class, '') = '' or s.class = p_class)
              union all select t.tsc_number::text from public.teachers t where p_role = 'teacher' and t.school_id = v_school and t.tsc_number is not null
              union all select d.id::text from public.drivers d where p_role = 'driver' and d.school_id = v_school and d.status = 'active'
              union all select distinct a.admid from public.admin_roles a where p_role = 'admin' and a.school_id = v_school and a.admid is not null and a.teacher_tsc_number is null) q
             where coalesce(btrim(p_q), '') = '' or public._signup_rec(v_school, p_role, q.key) ->> 'name' ilike '%' || btrim(p_q) || '%' or q.key ilike btrim(p_q) || '%'
             limit 500) k
      cross join lateral (select public._signup_rec(v_school, p_role, k.key) rec) x
      left join lateral (select code, expires_at from public.signup_invites where school_id = v_school and role = p_role and key = k.key and uses < max_uses and expires_at > now()
                          order by created_at desc limit 1) i on true), '[]'::jsonb);
end $$;

-- Codes for the chosen people. A code still good is given again, not replaced. Families: two people can use one.
create or replace function public.signup_invite(p_role text, p_keys text[])
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); k text; v_rec jsonb; i public.signup_invites; v_out jsonb := '[]'::jsonb;
begin
  if coalesce(cardinality(p_keys), 0) = 0 or cardinality(p_keys) > 500 then raise exception 'Choose up to 500 people'; end if;
  foreach k in array p_keys loop
    if public._may_admit(v_school, p_role, k) is not true then raise exception 'You can''t invite this person. Ask the Director or School Admin.' using errcode = '42501'; end if;
    v_rec := public._signup_rec(v_school, p_role, k);
    continue when v_rec is null or public._signup_full(v_rec);
    select * into i from public.signup_invites where school_id = v_school and role = p_role and key = k and uses < max_uses and expires_at > now() + interval '3 days' order by created_at desc limit 1;
    if i.id is null then
      insert into public.signup_invites (school_id, role, key, code, max_uses, created_by_name)
      values (v_school, p_role, k, public._new_code(), case when p_role = 'parent' then 2 else 1 end, public._caller_name()) returning * into i;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('key', k, 'name', v_rec ->> 'name', 'detail', v_rec ->> 'detail', 'phone', v_rec ->> 'phone', 'code', i.code, 'expires_at', i.expires_at));
  end loop;
  return v_out;
end $$;

-- Text the codes to the phone numbers the school already has.
create or replace function public.signup_invite_sms(p_role text, p_keys text[])
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_name text; x jsonb; n int := 0; v_no int := 0;
begin
  select school_name into v_name from public.schools where id = v_school;
  for x in select * from jsonb_array_elements(public.signup_invite(p_role, p_keys)) loop
    if public._queue_sms(v_school, x ->> 'phone', left(v_name, 50) || ': your School360 invite code' || case when p_role = 'parent' then ' for ' || split_part(btrim(x ->> 'name'), ' ', 1) else '' end
         || ' is ' || (x ->> 'code') || '. Open the app, tap Sign Up and enter it. Do not share it.', 'invite:' || p_role || ':' || (x ->> 'key')) then n := n + 1; else v_no := v_no + 1; end if;
  end loop;
  return jsonb_build_object('sent', n, 'no_phone', v_no);
end $$;

create or replace function public.signup_invite_cancel(p_role text, p_key text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if public._may_admit(public._staff_school(), p_role, p_key) is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.signup_invites set expires_at = now() where school_id = public._staff_school() and role = p_role and key = p_key and expires_at > now();
end $$;

-- ═════════════════════════════════════ PART C: SIGN-IN WITHOUT GIVING OUT EMAILS ═════════════════════════════════════
-- The account's email comes back only with the right password. Ten wrong tries lock that ID for 15 minutes.
create or replace function public.sign_in_email(p_school_id uuid, p_role text, p_identifier text, p_password text)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions
as $$
declare v_id text := btrim(coalesce(p_identifier, '')); v_k text := coalesce(p_school_id::text, '') || '|' || coalesce(p_role, '') || '|' || lower(left(btrim(coalesce(p_identifier, '')), 100));
        h json := nullif(current_setting('request.headers', true), '')::json; v_ip text; v_key text; c record; v_hit text;
begin
  v_ip := 'ip|' || coalesce(nullif(h ->> 'cf-connecting-ip', ''), nullif(btrim(split_part(h ->> 'x-forwarded-for', ',', 1)), ''), 'none');
  if length(coalesce(p_password, '')) not between 1 and 200 or v_id = '' then return jsonb_build_object('email', null); end if;
  if (select count(*) from public.signin_tries where k = v_k and at > now() - interval '15 minutes') >= 10
     or (v_ip <> 'ip|none' and (select count(*) from public.signin_tries where k = v_ip and at > now() - interval '15 minutes') >= 150) then
    return jsonb_build_object('email', null, 'wait', true);
  end if;
  v_key := public._signup_key(p_school_id, p_role, v_id);
  for c in select distinct a.email, a.encrypted_password pw from auth.users a
            where a.encrypted_password like '$2%' and a.id in (
              select u.id from public.users u join public.schools s on s.school_name = u.school
               where s.id = p_school_id and u.role = p_role
                 and ((p_role = 'parent' and u.adm_no = v_id) or (p_role = 'teacher' and u.tsc_number = v_id) or (p_role = 'admin' and upper(u.admid) = upper(v_id)))
              union select d.user_id from public.drivers d where p_role = 'driver' and d.id::text = v_key
              union select r.user_id from public.signup_requests r where r.school_id = p_school_id and r.role = p_role and r.key = v_key and r.status <> 'approved') loop
    if crypt(p_password, c.pw) = c.pw then v_hit := c.email; exit; end if;
  end loop;
  if v_hit is null then
    insert into public.signin_tries (k) values (v_k), (v_ip);
    delete from public.signin_tries where at < now() - interval '1 day';
  else
    delete from public.signin_tries where k = v_k;
  end if;
  return jsonb_build_object('email', v_hit);
exception when invalid_text_representation then return jsonb_build_object('email', null);
end $$;

-- App versions already on phones still call this. With two parent accounts it answers with the first one.
-- Migration 20261218000017 closes it once the new app is out.
create or replace function public.login_email(p_school_id uuid, p_role text, p_identifier text)
returns text language sql stable security definer set search_path = public
as $$
  select x.email from (
    select u.email, u.created_at from public.users u join public.schools s on s.school_name = u.school
     where s.id = p_school_id and u.role = p_role and p_role in ('teacher', 'parent')
       and btrim(p_identifier) = case p_role when 'teacher' then u.tsc_number else u.adm_no end
    union all
    select u.email, u.created_at from public.drivers d join public.users u on u.id = d.user_id and u.role = 'driver'
     where p_role = 'driver' and d.id = (public._driver_by_phone(p_school_id, p_identifier)).id
    union all
    select u.email, u.created_at from public.users u join public.schools s on s.school_name = u.school
     where p_role = 'admin' and s.id = p_school_id and u.role = 'admin'
       and (upper(u.admid) = upper(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier)))) x
  order by x.created_at nulls first limit 1;
$$;

-- ═════════════════════════════════════ PART D: LEARNERS WHO HAVE LEFT ═════════════════════════════════════
alter table public.students add column if not exists left_on date, add column if not exists last_class text;
create index if not exists students_left_on_idx on public.students (school_id, left_on) where left_on is not null;

-- Put back in a class (by hand, import or a cancelled certificate): no longer a leaver.
create or replace function public._student_back()
returns trigger language plpgsql set search_path = public
as $$ begin if old.class is null and new.class is not null then new.left_on := null; new.last_class := null; end if; return new; end $$;
drop trigger if exists student_back on public.students;
create trigger student_back before update of class on public.students for each row execute function public._student_back();

-- Off the class list: no class notices, chat, registers or billing. Records, fees owed and certificates stay.
create or replace function public._take_off(p_adm text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.students set last_class = class, class = null where adm_no::text = p_adm and class is not null and left_on <= public._today();
  if not found then return; end if;
  update public.club_members set status = 'left', left_on = public._today() where adm_no = p_adm and status in ('member', 'pending');
  delete from public.club_team_players where adm_no = p_adm;
end $$;
create or replace function public._take_off_due()
returns void language plpgsql security definer set search_path = public
as $$ declare r record; begin
  for r in select adm_no::text a from public.students where left_on <= public._today() and class is not null loop perform public._take_off(r.a); end loop;
end $$;

-- ═════════════════════════════════════ PART E: CHAT ═════════════════════════════════════
create table if not exists public.chat_reads (
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  user_id   uuid not null,
  at        timestamptz not null default now(),
  primary key (thread_id, user_id)
);
-- Every report is kept, with who dealt with it and how.
create table if not exists public.chat_reports (
  id               bigserial primary key,
  thread_id        uuid not null references public.chat_threads(id) on delete cascade,
  school_id        uuid not null,
  by_side          text,
  reason           text,
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_by_name text,
  resolution       text
);
create index if not exists chat_reports_thread_idx on public.chat_reports (thread_id, id desc);
alter table public.chat_reads enable row level security;
alter table public.chat_reports enable row level security;
revoke all on public.chat_reads, public.chat_reports from anon, authenticated;
-- chat_reads backfill: what a parent already read stays read.
insert into public.chat_reads (thread_id, user_id, at)
select t.id, u.id, t.parent_read_at from public.chat_threads t join public.users u on u.role = 'parent'
   and (u.adm_no = t.adm_no or exists (select 1 from public.parent_children c where c.user_id = u.id and c.adm_no = t.adm_no))
 where t.parent_read_at is not null on conflict do nothing;
insert into public.chat_reports (thread_id, school_id, by_side, reason, created_at)
select t.id, t.school_id, t.reported_by, t.report_reason, t.reported_at from public.chat_threads t
 where t.reported_at is not null and not exists (select 1 from public.chat_reports r where r.thread_id = t.id and r.resolved_at is null);

-- Is the caller one of the two sides? Then they can't judge it for the office.
create or replace function public._chat_own(t public.chat_threads)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(t.teacher_tsc = public._caller_tsc(), false) or t.adm_no in (select public._my_children_set()) $$;

-- When this person (not the other parent) last read it.
create or replace function public._chat_seen(t public.chat_threads, p_side text)
returns timestamptz language sql stable security definer set search_path = public
as $$ select coalesce(case when p_side = 'parent' then (select r.at from public.chat_reads r where r.thread_id = t.id and r.user_id = auth.uid()) else t.teacher_read_at end, '-infinity') $$;

create or replace function public._notify_office_but(p_school uuid, p_roles text[], p_title text, p_body text, p_not_tsc text)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  for r in select distinct a.teacher_tsc_number::text tsc from public.admin_roles a
            where a.school_id = p_school and a.teacher_tsc_number is not null and a.teacher_tsc_number::text is distinct from p_not_tsc
              and lower(a.role) = any (select lower(x) from unnest(p_roles) x) loop
    perform public._notify(p_school, 'teacher', r.tsc, p_title, p_body, 'School360');
  end loop;
  for r in select distinct u.id from public.admin_roles a join public.schools s on s.id = a.school_id
             join public.users u on u.admid = a.admid and u.role = 'admin' and u.school = s.school_name
            where a.school_id = p_school and a.admid is not null and lower(a.role) = any (select lower(x) from unnest(p_roles) x) loop
    perform public._push_queue(p_school, 'user', r.id::text, p_title, p_body, jsonb_build_object('type', 'office'));
  end loop;
end $$;

drop function if exists public.chat_office_action(uuid, text, bigint);
create or replace function public.chat_office_action(p_id uuid, p_action text, p_message bigint default null, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads;
begin
  select * into t from public.chat_threads where id = p_id and school_id = public._staff_school();
  if t.id is null or public.can_review_chat() is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  if public._chat_own(t) then raise exception 'You are part of this conversation. Someone else in the office has to handle it.' using errcode = '42501'; end if;
  if p_action = 'close' then update public.chat_threads set closed = true, closed_by_name = public._caller_name() where id = p_id;
  elsif p_action = 'reopen' then update public.chat_threads set closed = false, closed_by_name = null where id = p_id;
  elsif p_action = 'resolve' then
    if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write what was done about the report'; end if;
    update public.chat_reports set resolved_at = now(), resolved_by_name = public._caller_name(), resolution = left(btrim(p_note), 500) where thread_id = p_id and resolved_at is null;
    update public.chat_threads set reported_at = null, reported_by = null, report_reason = null where id = p_id;
  elsif p_action = 'remove' then
    update public.chat_messages set removed_at = now(), removed_by_name = public._caller_name() where id = p_message and thread_id = p_id and removed_at is null;
    update public.chat_threads x set last_body = (select left(m.body, 120) from public.chat_messages m where m.thread_id = x.id and m.removed_at is null order by m.id desc limit 1)
     where x.id = p_id;
  else raise exception 'Unknown action'; end if;
end $$;

-- ═════════════════════════════════════ PART F: STAFF ATTENDANCE AND LEAVE ═════════════════════════════════════
alter table public.staff_att_settings add column if not exists code_needs_location boolean not null default true;
alter table public.leave_requests add column if not exists half_part text check (half_part in ('morning', 'afternoon'));
create table if not exists public.staff_attendance_log (
  id         bigserial primary key,
  school_id  uuid not null references public.schools(id) on delete cascade,
  person_key text not null,
  day        date not null,
  before     jsonb,                                  -- null: there was no record
  after      jsonb,                                  -- null: cleared
  note       text,
  by_name    text,
  at         timestamptz not null default now()
);
create index if not exists staff_attendance_log_idx on public.staff_attendance_log (school_id, person_key, day);
-- The school's own days off, and public holidays it works through (off = false).
create table if not exists public.staff_holidays (
  school_id uuid not null references public.schools(id) on delete cascade,
  day       date not null,
  name      text not null,
  off       boolean not null default true,
  primary key (school_id, day)
);
alter table public.staff_attendance_log enable row level security;
alter table public.staff_holidays enable row level security;
revoke all on public.staff_attendance_log, public.staff_holidays from anon, authenticated;

-- Kenya's fixed public holidays and Easter. Idd and one-off holidays are added by the school.
create or replace function public._ke_holidays(y int)
returns table (day date, name text) language plpgsql immutable set search_path = public
as $$
declare a int := y % 19; b int := y / 100; c int := y % 100; h int; l int; m int; e date; r record; d date; v_used date[] := '{}';
begin
  h := (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
  l := (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
  m := (a + 11 * h + 22 * l) / 451;
  e := make_date(y, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);
  for r in select * from (values (make_date(y, 1, 1), 'New Year''s Day'), (e - 2, 'Good Friday'), (e + 1, 'Easter Monday'), (make_date(y, 5, 1), 'Labour Day'), (make_date(y, 6, 1), 'Madaraka Day'),
                    (make_date(y, 10, 10), 'Mazingira Day'), (make_date(y, 10, 20), 'Mashujaa Day'), (make_date(y, 12, 12), 'Jamhuri Day'), (make_date(y, 12, 25), 'Christmas Day'), (make_date(y, 12, 26), 'Boxing Day')) v(dt, nm)
           order by extract(isodow from dt) = 7, dt loop
    d := r.dt;
    if extract(isodow from d) = 7 then d := d + 1; while d = any (v_used) loop d := d + 1; end loop; end if;   -- falls on a Sunday: the next free day
    v_used := v_used || d; day := d; name := r.nm; return next;
  end loop;
end $$;

-- Name of the day off, or null on an ordinary day. What the school set wins.
create or replace function public._day_off(p_school uuid, p_day date)
returns text language sql stable security definer set search_path = public
as $$
  select case when exists (select 1 from public.staff_holidays where school_id = p_school and day = p_day)
              then (select name from public.staff_holidays where school_id = p_school and day = p_day and off)
              else (select k.name from public._ke_holidays(extract(year from p_day)::int) k where k.day = p_day limit 1) end;
$$;

create or replace function public._work_days_between(p_school uuid, p_from date, p_to date)
returns int language sql stable security definer set search_path = public
as $$
  select count(*)::int from generate_series(p_from, p_to, interval '1 day') d
   where extract(isodow from d)::int = any (coalesce((select work_days from public.staff_att_settings where school_id = p_school), '{1,2,3,4,5}'))
     and not exists (select 1 from public.staff_holidays h where h.school_id = p_school and h.day = d::date and h.off)
     and not exists (select 1 from (select distinct extract(year from z)::int y from generate_series(p_from, p_to, interval '1 day') z) q cross join lateral public._ke_holidays(q.y) k
                      where k.day = d::date and not exists (select 1 from public.staff_holidays h where h.school_id = p_school and h.day = k.day));
$$;

create or replace function public.staff_holiday_list(p_year int)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or public.can_message() is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_year not between 2000 and 2100 then raise exception 'Choose a year'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'name', x.name, 'off', x.off, 'own', x.own) order by x.day) from (
    select h.day, h.name, h.off, true own from public.staff_holidays h where h.school_id = v_school and extract(year from h.day) = p_year
    union all
    select k.day, k.name, true, false from public._ke_holidays(p_year) k where not exists (select 1 from public.staff_holidays h where h.school_id = v_school and h.day = k.day)) x), '[]'::jsonb);
end $$;

-- p_off: true = day off, false = the school works that public holiday, null = back to normal.
create or replace function public.staff_holiday_save(p_day date, p_name text, p_off boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or public.can_manage_leave() is not true then raise exception 'Only the Director, Principal, Deputy or School Admin can change this' using errcode = '42501'; end if;
  if p_day is null then raise exception 'Choose the day'; end if;
  if p_off is null then delete from public.staff_holidays where school_id = v_school and day = p_day; return; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Give the day a name'; end if;
  insert into public.staff_holidays (school_id, day, name, off) values (v_school, p_day, left(btrim(p_name), 80), p_off)
  on conflict (school_id, day) do update set name = excluded.name, off = excluded.off;
end $$;

-- Does this lesson need cover? Not on a day off, and for half-day leave only in the half they are away
-- (morning = the first half of the school's lessons).
create or replace function public._needs_cover(p_school uuid, p_teacher bigint, p_day date, p_period int)
returns boolean language sql stable security definer set search_path = public
as $$
  select public._day_off(p_school, p_day) is null and not exists (
    select 1 from public.leave_requests q join public.teachers t on t.id = p_teacher and q.person_key = 'teacher:' || t.tsc_number
     where q.school_id = p_school and q.status = 'approved' and q.half_day and q.half_part is not null and p_day between q.starts_on and q.ends_on
       and (q.half_part = 'morning') <> (p_period <= ceil(coalesce((select periods_per_day from public.timetable_settings where school_id = p_school), 8) / 2.0)));
$$;

create or replace function public._uncovered(p_school uuid, p_teacher bigint, p_from date, p_to date)
returns int language sql stable security definer set search_path = public
as $$
  select count(*)::int from generate_series(p_from, p_to, interval '1 day') g
    join public.timetable x on x.school_id = p_school and x.teacher_id = p_teacher and x.day = public._weekday(g::date)
   where public._needs_cover(p_school, p_teacher, g::date, x.period)
     and not exists (select 1 from public.timetable_cover c where c.school_id = p_school and c.day_date = g::date and c.class_name = x.class_name and c.period = x.period);
$$;

create or replace function public.staff_att_history(p_day date, p_key text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if public._staff_school() is null or public.can_message() is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'by', l.by_name, 'note', l.note, 'before', l.before, 'after', l.after) order by l.id desc)
                     from public.staff_attendance_log l where l.school_id = public._staff_school() and l.person_key = p_key and l.day = p_day), '[]'::jsonb);
end $$;

-- ═════════════════════════════════════ PART G: PUSH ═════════════════════════════════════
-- Phones that failed are tried again without ringing the others twice, and Expo is asked later what really arrived.
alter table public.push_outbox add column if not exists only_tokens text[], add column if not exists delivered int not null default 0, add column if not exists undelivered int not null default 0;
create table if not exists public.push_tickets (
  ticket     text primary key,
  outbox_id  bigint references public.push_outbox(id) on delete cascade,
  token      text not null,
  created_at timestamptz not null default now(),
  checked_at timestamptz
);
create index if not exists push_tickets_due_idx on public.push_tickets (created_at) where checked_at is null;
create index if not exists push_tickets_outbox_idx on public.push_tickets (outbox_id);
alter table public.push_tickets enable row level security;
revoke all on public.push_tickets from anon, authenticated;

drop function if exists public.push_done(bigint[], text, text[]);
-- p_rows: [{id, delivered, retry: [token], error, tickets: [[ticket, token]]}]
create or replace function public.push_done(p_rows jsonb, p_stale text[] default null)
returns void language plpgsql security definer set search_path = public
as $$
declare x jsonb; v_retry text[]; v_final boolean; o public.push_outbox;
begin
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    select * into o from public.push_outbox where id = (x ->> 'id')::bigint and status = 'sending' for update;
    continue when o.id is null;
    select coalesce(array_agg(t), '{}') into v_retry from jsonb_array_elements_text(coalesce(x -> 'retry', '[]'::jsonb)) t;
    v_final := cardinality(v_retry) = 0 or o.attempts >= 3;
    update public.push_outbox set delivered = delivered + coalesce((x ->> 'delivered')::int, 0), error = left(x ->> 'error', 300),
           only_tokens = case when cardinality(v_retry) > 0 then v_retry end,
           undelivered = undelivered + case when v_final then cardinality(v_retry) else 0 end,
           send_after = case when v_final then send_after else now() + interval '2 minutes' end,
           status = case when not v_final then 'queued' when cardinality(v_retry) > 0 and delivered + coalesce((x ->> 'delivered')::int, 0) = 0 then 'failed' else 'sent' end
     where id = o.id;
    insert into public.push_tickets (ticket, outbox_id, token)
    select k ->> 0, o.id, k ->> 1 from jsonb_array_elements(coalesce(x -> 'tickets', '[]'::jsonb)) k where k ->> 0 is not null on conflict do nothing;
  end loop;
  if p_stale is not null then delete from public.push_tokens where token = any (p_stale); end if;
end $$;

create or replace function public.push_receipts_due()
returns jsonb language sql stable security definer set search_path = public
as $$ select coalesce(jsonb_agg(q.ticket), '[]'::jsonb) from (select ticket from public.push_tickets where checked_at is null and created_at between now() - interval '23 hours' and now() - interval '15 minutes' order by created_at limit 900) q $$;

-- p_errors: [{ticket, error, gone}]
create or replace function public.push_receipts_done(p_checked text[], p_errors jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare x jsonb; t public.push_tickets;
begin
  for x in select * from jsonb_array_elements(coalesce(p_errors, '[]'::jsonb)) loop
    update public.push_tickets set checked_at = now() where ticket = x ->> 'ticket' and checked_at is null returning * into t;
    continue when t.ticket is null;
    update public.push_outbox set delivered = greatest(delivered - 1, 0), undelivered = undelivered + 1, error = left(x ->> 'error', 300) where id = t.outbox_id;
    if (x ->> 'gone')::boolean then delete from public.push_tokens where token = t.token; end if;
  end loop;
  update public.push_tickets set checked_at = now() where ticket = any (p_checked) and checked_at is null;
end $$;

-- ═════════════════════════════════════ PART H: CONFIRMED SCHOOLS ═════════════════════════════════════
-- Anyone can register a school, so certificates of a school School360 has not confirmed say so when checked.
create table if not exists public.school_checks (
  school_id    uuid primary key references public.schools(id) on delete cascade,
  confirmed_at timestamptz not null default now(),
  confirmed_by uuid
);
alter table public.school_checks enable row level security;
revoke all on public.school_checks from anon, authenticated;
-- Schools set up by School360 rather than through "Register your school".
insert into public.school_checks (school_id) select id from public.schools where created_by is null and registered_at is null on conflict do nothing;

create or replace function public.school_confirmed()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.school_checks where school_id = public._staff_school()) $$;
create or replace function public.platform_confirmed()
returns jsonb language plpgsql stable security definer set search_path = public
as $$ begin perform public._platform_guard(); return (select coalesce(jsonb_agg(school_id), '[]'::jsonb) from public.school_checks); end $$;
create or replace function public.platform_confirm_school(p_school uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform public._platform_guard();
  if p_on then insert into public.school_checks (school_id, confirmed_by) values (p_school, auth.uid()) on conflict do nothing;
  else delete from public.school_checks where school_id = p_school; end if;
end $$;

-- ═════════════════════════════════════ PART I: EXISTING FUNCTIONS, CHANGED IN PLACE ═════════════════════════════════════

create or replace function public._push_queue(p_school uuid, p_audience text, p_rid text, p_title text, p_body text,
                                              p_data jsonb default '{}'::jsonb, p_after timestamptz default null, p_collapse text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_collapse is not null and exists (select 1 from public.push_outbox where status = 'queued' and collapse = p_collapse
                                          and audience = p_audience and rid is not distinct from p_rid and only_tokens is null) then return; end if;
  insert into public.push_outbox (school_id, audience, rid, title, body, data, sender, collapse, send_after)
  values (p_school, p_audience, p_rid, left(p_title, 120), left(p_body, 400), coalesce(p_data, '{}'::jsonb), auth.uid(), p_collapse, coalesce(p_after, now()));
  if p_after is null or p_after <= now() then perform public._push_ping(); end if;
end $$;

create or replace function public._push_users(p public.push_outbox)
returns table (user_id uuid, adm_no text) language plpgsql stable security definer set search_path = public
as $$
begin
  if p.audience = 'user' then
    return query select p.rid::uuid, null::text;
    return;
  end if;
  if p.audience in ('student', 'parent', 'class', 'all') then
    return query
      with kids as (
        select s.adm_no::text k from public.students s
         where s.school_id = p.school_id
           and ((p.audience = 'all' and coalesce(s.left_on > public._today(), true))
                or (p.audience in ('student', 'parent') and s.adm_no::text = p.rid)
                or (p.audience = 'class' and upper(btrim(s.class)) = upper(btrim(p.rid)))))
      select distinct q.uid, q.k from (
        select u.id uid, kids.k from kids join public.users u on u.adm_no::text = kids.k
         where u.role = 'parent' or (u.role = 'student' and p.audience <> 'parent')
        union
        select pc.user_id, kids.k from kids join public.parent_children pc on pc.adm_no = kids.k
        union
        select u.id, kids.k from kids join public.family_links fl on fl.sibling = kids.k
          join public.users u on u.adm_no::text = fl.adm_no and u.role = 'parent'
        union
        select pc.user_id, kids.k from kids join public.family_links fl on fl.sibling = kids.k
          join public.parent_children pc on pc.adm_no = fl.adm_no) q;
  end if;
  if p.audience in ('teacher', 'class_teacher', 'all') then
    return query
      select distinct u.id, null::text from public.teachers t join public.users u on u.tsc_number::text = t.tsc_number::text and u.role = 'teacher'
       where t.school_id = p.school_id
         and (p.audience = 'all' or (p.audience = 'teacher' and t.tsc_number::text = p.rid)
              or (p.audience = 'class_teacher' and (p.rid is null or upper(btrim(t.class_teacher)) = upper(btrim(p.rid)))));
  end if;
  if p.audience = 'all' or (p.audience = 'class_teacher' and p.rid is null) then
    return query
      select distinct u.id, null::text from public.admin_roles a join public.schools s on s.id = a.school_id
        join public.users u on u.admid = a.admid and u.role = 'admin' and u.school = s.school_name
       where a.school_id = p.school_id and a.admid is not null;
  end if;
end $$;

create or replace function public.push_claim(p_limit int default 50)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare o public.push_outbox; v_out jsonb := '[]'::jsonb; v_msgs jsonb;
begin
  for o in select * from public.push_outbox where status = 'queued' and send_after <= now()
            order by id limit least(greatest(coalesce(p_limit, 50), 1), 200) for update skip locked loop
    select coalesce(jsonb_agg(jsonb_build_object('to', q.token, 'title', q.title, 'body', coalesce(o.body, ''),
                                                 'data', o.data || jsonb_strip_nulls(jsonb_build_object('adm_no', q.adm_no)))), '[]'::jsonb)
      into v_msgs
      from (select distinct on (t.token) t.token, r.adm_no,
                   -- Parents of several children see whose notice it is.
                   case when r.adm_no is not null and o.audience in ('student', 'class')
                             and (select count(*) from public._children_of(r.user_id)) > 1
                        then split_part(btrim((select s.name from public.students s where s.adm_no::text = r.adm_no)), ' ', 1) || ': ' else '' end || o.title as title
              from public._push_users(o) r join public.push_tokens t on t.user_id = r.user_id
             where (o.sender is null or r.user_id <> o.sender or o.audience = 'user') and (o.only_tokens is null or t.token = any (o.only_tokens))
             order by t.token, r.adm_no) q;
    update public.push_outbox set status = case when v_msgs = '[]'::jsonb then 'sent' else 'sending' end,
           attempts = attempts + 1, claimed_at = now(), devices = case when o.only_tokens is null then jsonb_array_length(v_msgs) else devices end where id = o.id;
    if v_msgs <> '[]'::jsonb then v_out := v_out || jsonb_build_array(jsonb_build_object('id', o.id, 'messages', v_msgs)); end if;
  end loop;
  return v_out;
end $$;

create or replace function public._push_sweep()
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.push_outbox set status = case when attempts >= 3 then 'failed' else 'queued' end
   where status = 'sending' and claimed_at < now() - interval '5 minutes';
  delete from public.push_outbox where created_at < now() - interval '7 days' and status in ('sent', 'failed');
  delete from public.push_tickets where created_at < now() - interval '1 day';
  if exists (select 1 from public.push_outbox where status = 'queued' and send_after <= now()) or public.push_receipts_due() <> '[]'::jsonb then perform public._push_ping(); end if;
end $$;

create or replace function public.push_status()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  return jsonb_build_object(
    'my_devices', (select count(*) from public.push_tokens where user_id = auth.uid()),
    'parent_phones', case when v_school is not null and public.can_message() then (
        select count(distinct t.token) from public.push_tokens t join public.users u on u.id = t.user_id and u.role in ('parent', 'student')
          join public.students s on s.adm_no::text = u.adm_no::text and s.school_id = v_school) end,
    'sent_7d', case when v_school is not null and public.can_message() then (
        select coalesce(sum(delivered), 0) from public.push_outbox where school_id = v_school) end,
    'failed_7d', case when v_school is not null and public.can_message() then (
        select coalesce(sum(undelivered), 0) from public.push_outbox where school_id = v_school) end,
    'last_error', case when v_school is not null and public.can_message() then (
        select error from public.push_outbox where school_id = v_school and error is not null order by id desc limit 1) end,
    'waiting', case when v_school is not null and public.can_message() then (
        select count(*) from public.push_outbox where school_id = v_school and status in ('queued', 'sending') and send_after <= now() - interval '2 minutes') end);
end $$;

create or replace function public._chat_row(t public.chat_threads, p_side text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', t.id, 'adm_no', t.adm_no, 'student', s.name, 'class', s.class,
    'teacher', te.name, 'teacher_tsc', t.teacher_tsc,
    'subjects', (select q.subjects from public._chat_teachers(t.adm_no) q where q.tsc = t.teacher_tsc limit 1),
    'last_at', t.last_at, 'last_body', t.last_body, 'last_side', t.last_side, 'closed', t.closed, 'reported', t.reported_at is not null,
    'unread', (select count(*) from public.chat_messages m where m.thread_id = t.id and m.removed_at is null and m.side <> p_side
                and m.created_at > public._chat_seen(t, p_side)))
    from (select 1) one left join public.students s on s.adm_no::text = t.adm_no
    left join lateral (select name from public.teachers where tsc_number::text = t.teacher_tsc and school_id = t.school_id limit 1) te on true;
$$;

create or replace function public.chat_unread()
returns int language sql stable security definer set search_path = public
as $$
  select count(*)::int from public.chat_messages m join public.chat_threads t on t.id = m.thread_id
   where m.removed_at is null and (
     (m.side = 'teacher' and public._is_parent() and t.adm_no in (select public._my_children_set()) and m.created_at > public._chat_seen(t, 'parent'))
     or (m.side = 'parent' and t.teacher_tsc = public._caller_tsc() and m.created_at > coalesce(t.teacher_read_at, '-infinity')));
$$;

create or replace function public.chat_thread(p_id uuid, p_before bigint default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads; v_side text; s public.chat_settings; v_linked boolean;
begin
  select * into t from public.chat_threads where id = p_id;
  v_side := public._chat_side(t);
  if t.id is null or v_side is null then raise exception 'Conversation not found' using errcode = '42501'; end if;
  if v_side = 'parent' then
    update public.chat_threads set parent_read_at = now() where id = t.id;
    insert into public.chat_reads (thread_id, user_id) values (t.id, auth.uid()) on conflict (thread_id, user_id) do update set at = now();
  else update public.chat_threads set teacher_read_at = now() where id = t.id; end if;
  s := public._chat_settings(t.school_id);
  v_linked := exists (select 1 from public._chat_teachers(t.adm_no) q where q.tsc = t.teacher_tsc);
  return public._chat_row(t, v_side) || jsonb_build_object('side', v_side,
    'can_send', s.enabled and not t.closed and v_linked,
    'why_not', case when not s.enabled then 'The school has turned chat off.' when t.closed then 'The school office closed this conversation.'
                    when not v_linked then 'This teacher no longer teaches this learner.' end,
    'quiet_until', public._chat_quiet_until(t.school_id),
    'away_until', case when v_side = 'parent' then public._away_until(t.school_id, 'teacher:' || t.teacher_tsc) end,
    'other_read_at', case v_side when 'parent' then t.teacher_read_at else t.parent_read_at end,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'side', m.side, 'name', m.sender_name, 'mine', m.sender_id = auth.uid(),
                   'body', case when m.removed_at is null then m.body end, 'removed', m.removed_at is not null, 'at', m.created_at) order by m.id)
                  from (select * from public.chat_messages where thread_id = t.id and (p_before is null or id < p_before) order by id desc limit 50) m), '[]'::jsonb));
end $$;

create or replace function public.chat_send(p_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads; v_side text; s public.chat_settings; v_body text := btrim(coalesce(p_body, '')); v_name text; v_until timestamptz; v_student text;
begin
  select * into t from public.chat_threads where id = p_id for update;
  v_side := public._chat_side(t);
  if t.id is null or v_side is null then raise exception 'Conversation not found' using errcode = '42501'; end if;
  s := public._chat_settings(t.school_id);
  if not s.enabled then raise exception 'The school has turned chat off'; end if;
  if t.closed then raise exception 'The school office closed this conversation'; end if;
  if not exists (select 1 from public._chat_teachers(t.adm_no) q where q.tsc = t.teacher_tsc) then raise exception 'This teacher no longer teaches this learner'; end if;
  if v_body = '' then raise exception 'Write a message'; end if;
  if length(v_body) > 2000 then raise exception 'Keep messages under 2000 characters'; end if;
  if (select count(*) from public.chat_messages where sender_id = auth.uid() and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'You are sending too many messages. Wait a few minutes.';
  end if;
  select name into v_student from public.students where adm_no::text = t.adm_no;
  if v_side = 'teacher' then
    select name into v_name from public.teachers where tsc_number::text = t.teacher_tsc and school_id = t.school_id limit 1;
  else v_name := coalesce((select name from public.signup_requests where user_id = auth.uid()), 'Parent'); end if;
  insert into public.chat_messages (thread_id, side, sender_id, sender_name, body) values (t.id, v_side, auth.uid(), v_name, v_body);
  update public.chat_threads set last_at = now(), last_side = v_side, last_body = left(v_body, 120),
         parent_read_at = case when v_side = 'parent' then now() else parent_read_at end,
         teacher_read_at = case when v_side = 'teacher' then now() else teacher_read_at end
   where id = t.id;
  v_until := public._chat_quiet_until(t.school_id);
  -- The lock screen never shows what was written, only that there is a message.
  perform public._push_queue(t.school_id, case v_side when 'teacher' then 'parent' else 'teacher' end, case v_side when 'teacher' then t.adm_no else t.teacher_tsc end,
    case v_side when 'teacher' then coalesce(v_name, 'Teacher') else 'Parent of ' || coalesce(v_student, t.adm_no) end,
    'New message' || case v_side when 'teacher' then ' about ' || split_part(btrim(coalesce(v_student, t.adm_no)), ' ', 1) else '' end || '. Tap to read.',
    jsonb_build_object('type', 'chat', 'thread', t.id), v_until, 'chat:' || t.id || ':' || v_side);
  return public.chat_thread(t.id);
end $$;

create or replace function public.chat_report(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads; v_side text;
begin
  select * into t from public.chat_threads where id = p_id;
  v_side := public._chat_side(t);
  if t.id is null or v_side is null then raise exception 'Conversation not found' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Say what is wrong'; end if;
  update public.chat_threads set reported_at = now(), reported_by = v_side, report_reason = left(btrim(p_reason), 500) where id = t.id;
  insert into public.chat_reports (thread_id, school_id, by_side, reason) values (t.id, t.school_id, v_side, left(btrim(p_reason), 500));
  -- Never the teacher it is about, even when they hold an office role.
  perform public._notify_office_but(t.school_id, array['School Director', 'School Admin', 'Principal', 'Deputy Principal'],
                                    'Chat reported', 'A parent–teacher conversation was reported to the office. Open Chat → Office review.', t.teacher_tsc);
end $$;

create or replace function public.chat_office_list(p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_review_chat() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'threads', coalesce((select jsonb_agg(x.j order by x.rep desc, x.at desc nulls last) from (
      select t.reported_at is not null rep, t.last_at at,
             jsonb_build_object('id', t.id, 'adm_no', t.adm_no, 'student', s.name, 'class', s.class, 'teacher', te.name, 'last_at', t.last_at, 'closed', t.closed,
               'messages', (select count(*) from public.chat_messages m where m.thread_id = t.id),
               'reported_at', t.reported_at, 'reported_by', t.reported_by, 'report_reason', t.report_reason) j
        from public.chat_threads t left join public.students s on s.adm_no::text = t.adm_no
        left join lateral (select name from public.teachers where tsc_number::text = t.teacher_tsc and school_id = t.school_id limit 1) te on true
       where t.school_id = v_school and not public._chat_own(t)
         and (coalesce(btrim(p_q), '') = '' or s.name ilike '%' || btrim(p_q) || '%' or te.name ilike '%' || btrim(p_q) || '%' or t.adm_no ilike btrim(p_q) || '%')
       order by (t.reported_at is not null) desc, t.last_at desc nulls last limit 200) x), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('by', r.reviewer_name, 'reason', r.reason, 'at', r.created_at,
                 'student', (select s.name from public.chat_threads t join public.students s on s.adm_no::text = t.adm_no where t.id = r.thread_id)) order by r.id desc)
                 from (select z.* from public.chat_reviews z join public.chat_threads t on t.id = z.thread_id where z.school_id = v_school and not public._chat_own(t) order by z.id desc limit 50) r), '[]'::jsonb));
end $$;

create or replace function public.chat_review(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads;
begin
  select * into t from public.chat_threads where id = p_id and school_id = public._staff_school();
  if t.id is null or not public.can_review_chat() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if public._chat_own(t) then raise exception 'You are part of this conversation. Someone else in the office has to handle it.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why you are opening this conversation'; end if;
  insert into public.chat_reviews (thread_id, school_id, reviewer, reviewer_name, reason) values (t.id, t.school_id, auth.uid(), public._caller_name(), left(btrim(p_reason), 300));
  return public._chat_row(t, 'teacher') || jsonb_build_object('reported_at', t.reported_at, 'reported_by', t.reported_by, 'report_reason', t.report_reason,
    'reports', coalesce((select jsonb_agg(jsonb_build_object('by', r.by_side, 'reason', r.reason, 'at', r.created_at, 'resolved_at', r.resolved_at, 'resolved_by', r.resolved_by_name, 'resolution', r.resolution) order by r.id desc)
                           from public.chat_reports r where r.thread_id = t.id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'side', m.side, 'name', m.sender_name, 'body', m.body, 'removed', m.removed_at is not null,
                            'removed_by', m.removed_by_name, 'at', m.created_at) order by m.id)
                            from (select * from public.chat_messages where thread_id = t.id order by id desc limit 500) m), '[]'::jsonb));
end $$;

create or replace function public.staff_clock(p_action text, p_method text, p_lat double precision default null, p_lng double precision default null,
                                              p_accuracy double precision default null, p_mocked boolean default false, p_code text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._home_school(); v_key text := public._my_person_key(); s public.staff_att_settings; l timestamp; d date; r public.staff_attendance;
        v_dist int; w bigint := floor(extract(epoch from clock_timestamp()) / 30); v_late int := 0; v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
begin
  if v_school is null or v_key is null then raise exception 'Only school staff can clock in' using errcode = '42501'; end if;
  if p_action not in ('in', 'out') then raise exception 'Unknown action'; end if;
  s := public._att_settings(v_school);
  if p_method = 'location' then
    if not s.by_location then return jsonb_build_object('ok', false, 'error', 'This school clocks in with the code on the office screen.'); end if;
    if s.lat is null or s.lng is null then return jsonb_build_object('ok', false, 'error', 'The office has not set the school location yet.'); end if;
    if coalesce(p_mocked, false) then return jsonb_build_object('ok', false, 'error', 'Your phone is sending a fake location. Turn off mock location and try again.'); end if;
    if p_lat is null or p_lng is null then return jsonb_build_object('ok', false, 'error', 'Location not available. Turn on GPS and try again.'); end if;
    if coalesce(p_accuracy, 9999) > 200 then return jsonb_build_object('ok', false, 'error', 'GPS is not accurate enough yet. Step outside for a moment and try again.'); end if;
    v_dist := round(6371000 * 2 * asin(least(1, sqrt(power(sin(radians(p_lat - s.lat) / 2), 2)
              + cos(radians(s.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - s.lng) / 2), 2)))));
    if v_dist > s.radius_m + least(coalesce(p_accuracy, 0), 50) then
      return jsonb_build_object('ok', false, 'error', 'You are about ' || case when v_dist >= 1000 then round(v_dist / 1000.0, 1) || ' km' else v_dist || ' m' end || ' from school. Clock in when you arrive.');
    end if;
  elsif p_method = 'code' then
    if not s.by_code then return jsonb_build_object('ok', false, 'error', 'This school clocks in by location.'); end if;
    if (select count(*) from public.staff_code_tries where user_id = auth.uid() and at > now() - interval '10 minutes') >= 8 then
      return jsonb_build_object('ok', false, 'error', 'Too many wrong codes. Wait 10 minutes or ask the office to mark you.');
    end if;
    if v_code not in (public._staff_code(s.secret, w), public._staff_code(s.secret, w - 1), public._staff_code(s.secret, w - 2)) then
      insert into public.staff_code_tries (user_id) values (auth.uid());
      delete from public.staff_code_tries where at < now() - interval '1 day';
      return jsonb_build_object('ok', false, 'error', 'That code has expired or is wrong. Use the code on the office screen now.');
    end if;
    -- A code can be sent to someone at home, so the phone must be at school too. GPS may be rough indoors.
    if s.code_needs_location and s.lat is not null and s.lng is not null then
      if coalesce(p_mocked, false) then return jsonb_build_object('ok', false, 'error', 'Your phone is sending a fake location. Turn off mock location and try again.'); end if;
      if p_lat is null or p_lng is null then return jsonb_build_object('ok', false, 'error', 'Turn on location so the school can see you are there, then use the newest code.'); end if;
      v_dist := round(6371000 * 2 * asin(least(1, sqrt(power(sin(radians(p_lat - s.lat) / 2), 2)
                + cos(radians(s.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - s.lng) / 2), 2)))));
      if coalesce(p_accuracy, 9999) > 2000 or v_dist > s.radius_m + least(p_accuracy, 1000) then
        return jsonb_build_object('ok', false, 'error', 'Your phone does not seem to be at school. Clock in when you arrive, or ask the office to mark you.');
      end if;
    end if;
  else raise exception 'Unknown method'; end if;

  l := now() at time zone public._school_tz(v_school); d := l::date;
  select * into r from public.staff_attendance where school_id = v_school and person_key = v_key and day = d for update;
  if p_action = 'in' then
    if r.in_at is not null then return jsonb_build_object('ok', true, 'already', true, 'in_at', r.in_at, 'late_min', r.late_min); end if;
    if extract(isodow from l)::int = any (s.work_days) and public._day_off(v_school, d) is null and not public._on_leave(v_school, v_key, d) and l::time > s.work_start + make_interval(mins => s.grace_min) then
      v_late := floor(extract(epoch from (l::time - s.work_start)) / 60);
    end if;
    insert into public.staff_attendance (school_id, person_key, name, day, in_at, in_method, in_distance, late_min)
    values (v_school, v_key, public._caller_name(), d, now(), p_method, v_dist, v_late)
    on conflict (school_id, person_key, day) do update set in_at = excluded.in_at, in_method = excluded.in_method, in_distance = excluded.in_distance,
      late_min = excluded.late_min, marked = null returning * into r;
  else
    if r.in_at is null then return jsonb_build_object('ok', false, 'error', 'You have not clocked in today. Clock in first, or ask the office to correct it.'); end if;
    update public.staff_attendance set out_at = now(), out_method = p_method, out_distance = v_dist where id = r.id returning * into r;
  end if;
  return jsonb_build_object('ok', true, 'in_at', r.in_at, 'out_at', r.out_at, 'late_min', r.late_min);
end $$;

create or replace function public.my_staff_home()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._home_school(); v_key text := public._my_person_key(); s public.staff_att_settings; d date; y int;
begin
  if v_school is null or v_key is null then return jsonb_build_object('staff', false); end if;
  s := public._att_settings(v_school); perform public._leave_types(v_school);
  d := (now() at time zone public._school_tz(v_school))::date; y := extract(year from d);
  return jsonb_build_object('staff', true, 'name', public._caller_name(), 'day', d,
    'today', (select to_jsonb(a) - 'person_key' - 'school_id' from public.staff_attendance a where a.school_id = v_school and a.person_key = v_key and a.day = d),
    'on_leave', public._on_leave(v_school, v_key, d),
    'settings', jsonb_build_object('work_start', s.work_start, 'work_end', s.work_end, 'grace_min', s.grace_min, 'by_code', s.by_code, 'by_location', s.by_location and s.lat is not null, 'radius_m', s.radius_m, 'code_needs_location', s.code_needs_location and s.lat is not null and s.lng is not null,
      'half_after', ceil(coalesce((select periods_per_day from public.timetable_settings where school_id = v_school), 8) / 2.0)),
    'day_off', public._day_off(v_school, d),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('day', a.day, 'in_at', a.in_at, 'out_at', a.out_at, 'late_min', a.late_min, 'marked', a.marked) order by a.day desc)
                 from public.staff_attendance a where a.school_id = v_school and a.person_key = v_key and a.day > d - 31), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'paid', t.paid, 'calendar_days', t.calendar_days, 'days_per_year', t.days_per_year,
                 'used', (select coalesce(sum(days), 0) from public.leave_requests q where q.school_id = v_school and q.person_key = v_key and q.type_id = t.id
                            and q.status in ('approved', 'pending') and extract(year from q.starts_on) = y)) order by t.sort, t.name)
                 from public.leave_types t where t.school_id = v_school and t.active), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(to_jsonb(q) - 'person_key' - 'user_id' - 'school_id' order by q.created_at desc)
                 from (select * from public.leave_requests where school_id = v_school and person_key = v_key order by created_at desc limit 40) q), '[]'::jsonb));
end $$;

create or replace function public.leave_ask(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid; v_key text; v_name text; v_user uuid; t public.leave_types; a date := nullif(p ->> 'starts_on', '')::date; b date; v_part text := nullif(p ->> 'half_part', ''); v_half boolean := coalesce((p ->> 'half_day')::boolean, false);
        v_out jsonb; v_days numeric; v_used numeric; v_id uuid; v_for_other boolean := coalesce(p ->> 'person_key', '') <> '';
begin
  if v_for_other then
    v_school := public._staff_school(); v_key := p ->> 'person_key';
    if v_school is null or not public.can_manage_leave() then raise exception 'Only the Director, Principal, Deputy or School Admin can record leave for others' using errcode = '42501'; end if;
    select q.name into v_name from public._staff_people(v_school) q where q.person_key = v_key;
    if v_name is null then raise exception 'Choose the staff member'; end if;
    if v_key = public._my_person_key() and not public._is_director() then raise exception 'Someone else has to approve your own leave' using errcode = '42501'; end if;
  else
    v_school := public._home_school(); v_key := public._my_person_key(); v_name := public._caller_name(); v_user := auth.uid();
    if v_school is null or v_key is null then raise exception 'Only school staff can ask for leave' using errcode = '42501'; end if;
  end if;
  perform public._leave_types(v_school);
  select * into t from public.leave_types where id = nullif(p ->> 'type_id', '')::uuid and school_id = v_school and active;
  if t.id is null then raise exception 'Choose the type of leave'; end if;
  b := case when v_half then a else coalesce(nullif(p ->> 'ends_on', '')::date, a) end;
  if a is null then raise exception 'Choose the dates'; end if;
  if b < a then raise exception 'The last day is before the first day'; end if;
  if b - a > 366 then raise exception 'Leave can be at most a year'; end if;
  if a < public._today() - 60 then raise exception 'That is too long ago. Ask the office.'; end if;
  v_days := case when t.calendar_days then b - a + 1 else public._work_days_between(v_school, a, b) end;
  if v_days = 0 then raise exception 'Those are not working days (weekends and public holidays are not counted)'; end if;
  if v_half then
    v_days := 0.5;
    if v_part is null or v_part not in ('morning', 'afternoon') then raise exception 'Choose morning or afternoon'; end if;
  end if;
  if exists (select 1 from public.leave_requests where school_id = v_school and person_key = v_key and status in ('pending', 'approved') and starts_on <= b and ends_on >= a) then
    raise exception 'There is already a leave request for those dates';
  end if;
  if t.days_per_year is not null then
    select coalesce(sum(days), 0) into v_used from public.leave_requests where school_id = v_school and person_key = v_key and type_id = t.id
       and status in ('pending', 'approved') and extract(year from starts_on) = extract(year from a);
    if v_used + v_days > t.days_per_year then raise exception 'Only % days of % left this year (you asked for %)', greatest(t.days_per_year - v_used, 0), lower(t.name), v_days; end if;
  end if;
  insert into public.leave_requests (school_id, person_key, name, user_id, type_id, type_name, paid, starts_on, ends_on, half_day, half_part, days, reason)
  values (v_school, v_key, v_name, v_user, t.id, t.name, t.paid, a, b, v_half, case when v_half then v_part end, v_days, nullif(left(btrim(coalesce(p ->> 'reason', '')), 500), '')) returning id into v_id;
  if v_for_other then
    v_out := public.leave_decide(v_id, 'approved', 'Recorded by the office');
    select u.id into v_user from public.users u where (v_key like 'teacher:%' and u.role = 'teacher' and u.tsc_number = substr(v_key, 9))
        or (v_key like 'admin:%' and u.role = 'admin' and u.admid = substr(v_key, 7) and u.school = (select school_name from public.schools where id = v_school)) limit 1;
    update public.leave_requests set user_id = v_user where id = v_id;
    perform public._notify_person(v_school, v_key, v_user, 'Leave recorded for you', 'The office recorded ' || lower(t.name) || ' for you: ' || to_char(a, 'DD Mon') || case when b > a then ' to ' || to_char(b, 'DD Mon') else '' end
      || '. If this is wrong, tell the office.');
    return v_out;
  end if;
  perform public._notify_office(v_school, array['School Director', 'Principal', 'Deputy Principal', 'School Admin'], 'Leave request waiting', 'A staff member has asked for leave. Open Staff attendance → Leave.');
  return jsonb_build_object('id', v_id, 'days', v_days);
end $$;

create or replace function public.leave_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare q public.leave_requests; v_tid bigint; v_mgr boolean; c record;
begin
  select * into q from public.leave_requests where id = p_id for update;
  v_mgr := coalesce(q.school_id = public._staff_school() and public.can_manage_leave(), false);
  if q.id is null or (v_mgr or (q.person_key = public._my_person_key() and q.school_id = public._home_school())) is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  if q.status not in ('pending', 'approved') then raise exception 'This request is already %', q.status; end if;
  if q.status = 'approved' and not v_mgr and q.starts_on <= public._today() then raise exception 'This leave has started. Ask the office to change it.'; end if;
  update public.leave_requests set status = 'cancelled', decided_by_name = public._caller_name(), decided_at = now() where id = q.id;
  if q.person_key is distinct from public._my_person_key() then
    perform public._notify_person(q.school_id, q.person_key, q.user_id, 'Leave cancelled', 'The office cancelled your leave from ' || to_char(q.starts_on, 'DD Mon') || '. Ask them if you did not expect this.');
  end if;
  if q.status = 'approved' then
    select sp.teacher_id into v_tid from public._staff_people(q.school_id) sp where sp.person_key = q.person_key;
    for c in delete from public.timetable_cover where school_id = q.school_id and absent_teacher_id = v_tid and day_date between greatest(q.starts_on, public._today()) and q.ends_on
             returning cover_teacher_id, class_name, period, day_date loop
      if c.cover_teacher_id is not null then
        perform public._notify(q.school_id, 'teacher', (select tsc_number::text from public.teachers where id = c.cover_teacher_id), 'Cover not needed',
          format('%s, period %s on %s: you no longer need to cover this lesson.', c.class_name, c.period, to_char(c.day_date, 'Dy DD Mon')), 'School office');
      end if;
    end loop;
  end if;
end $$;

create or replace function public.leave_decide(p_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare q public.leave_requests; v_tid bigint; v_lessons int := 0; v_pay text;
begin
  select * into q from public.leave_requests where id = p_id and school_id = public._staff_school() for update;
  if q.id is null or not public.can_manage_leave() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status not in ('approved', 'rejected') then raise exception 'Unknown decision'; end if;
  if q.status <> 'pending' then raise exception 'This request is already %', q.status; end if;
  if q.person_key = public._my_person_key() and not public._is_director() then raise exception 'Someone else has to approve your own leave' using errcode = '42501'; end if;
  update public.leave_requests set status = p_status, decided_by_name = public._caller_name(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note, '')), 300), '')
   where id = q.id;
  if q.user_id is not null then
    perform public._notify_person(q.school_id, q.person_key, q.user_id, 'Leave ' || p_status, 'Your leave request was ' || p_status || '. Open Attendance & leave for the details.');
  end if;
  if p_status = 'approved' then
    select sp.teacher_id into v_tid from public._staff_people(q.school_id) sp where sp.person_key = q.person_key;
    if v_tid is not null then
      v_lessons := public._uncovered(q.school_id, v_tid, greatest(q.starts_on, public._today()), q.ends_on);
      if v_lessons > 0 then
        perform public._notify_office(q.school_id, array['Deputy Principal', 'Academic Dean', 'DeanAcademic', 'Director of Studies', 'Timetabler'], 'Cover needed',
          q.name || ' is away ' || to_char(q.starts_on, 'DD Mon') || case when q.ends_on > q.starts_on then ' to ' || to_char(q.ends_on, 'DD Mon') else '' end
          || ': ' || v_lessons || ' lesson' || case when v_lessons = 1 then '' else 's' end || ' to cover. Open Timetable → Cover.');
      end if;
    end if;
    if not q.paid then
      select string_agg(public._period_label(r.period), ', ') into v_pay from public.payroll_runs r
       where r.school_id = q.school_id and r.period between to_char(q.starts_on, 'YYYY-MM') and to_char(q.ends_on, 'YYYY-MM');
    end if;
  end if;
  return jsonb_build_object('status', p_status, 'days', q.days, 'lessons', v_lessons, 'teacher_id', v_tid, 'starts_on', q.starts_on, 'payroll_already', v_pay);
end $$;

create or replace function public.staff_save_settings(p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); t jsonb;
begin
  if v_school is null or not public.can_manage_leave() then raise exception 'Only the Director, Principal, Deputy or School Admin can change this' using errcode = '42501'; end if;
  perform public._att_settings(v_school); perform public._leave_types(v_school);
  update public.staff_att_settings set
    lat = case when p ? 'lat' then nullif(p ->> 'lat', '')::double precision else lat end, lng = case when p ? 'lng' then nullif(p ->> 'lng', '')::double precision else lng end,
    radius_m = coalesce(nullif(p ->> 'radius_m', '')::int, radius_m), by_location = coalesce((p ->> 'by_location')::boolean, by_location), by_code = coalesce((p ->> 'by_code')::boolean, by_code),
    code_needs_location = coalesce((p ->> 'code_needs_location')::boolean, code_needs_location),
    work_start = coalesce(nullif(p ->> 'work_start', '')::time, work_start), work_end = coalesce(nullif(p ->> 'work_end', '')::time, work_end), grace_min = coalesce(nullif(p ->> 'grace_min', '')::int, grace_min),
    work_days = case when jsonb_typeof(p -> 'work_days') = 'array' and jsonb_array_length(p -> 'work_days') > 0 then (select array_agg(distinct x::int) from jsonb_array_elements_text(p -> 'work_days') x where x::int between 1 and 7) else work_days end,
    updated_at = now()
   where school_id = v_school;
  for t in select * from jsonb_array_elements(coalesce(p -> 'types', '[]'::jsonb)) loop
    continue when coalesce(btrim(t ->> 'name'), '') = '';
    if nullif(t ->> 'id', '') is null then
      insert into public.leave_types (school_id, name, days_per_year, paid, calendar_days, active, sort)
      values (v_school, btrim(t ->> 'name'), nullif(t ->> 'days_per_year', '')::numeric, coalesce((t ->> 'paid')::boolean, true), coalesce((t ->> 'calendar_days')::boolean, false), coalesce((t ->> 'active')::boolean, true), 50);
    else
      update public.leave_types set name = btrim(t ->> 'name'), days_per_year = nullif(t ->> 'days_per_year', '')::numeric, paid = coalesce((t ->> 'paid')::boolean, paid),
             calendar_days = coalesce((t ->> 'calendar_days')::boolean, calendar_days), active = coalesce((t ->> 'active')::boolean, active)
       where id = (t ->> 'id')::uuid and school_id = v_school;
    end if;
  end loop;
end $$;

create or replace function public.leave_cover(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or (public.can_manage_timetable() or public.can_manage_leave()) is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('date', g.d, 'teacher_id', sp.teacher_id, 'name', sp.name, 'half_day', q.half_day, 'half_part', q.half_part,
             'lessons', (select count(*) from public.timetable x where x.school_id = v_school and x.teacher_id = sp.teacher_id and x.day = public._weekday(g.d) and public._needs_cover(v_school, sp.teacher_id, g.d, x.period)),
             'uncovered', public._uncovered(v_school, sp.teacher_id, g.d, g.d)) order by g.d, sp.name)
      from (select generate_series(p_from, least(p_to, p_from + 60), interval '1 day')::date d) g
      join public.leave_requests q on q.school_id = v_school and q.status = 'approved' and g.d between q.starts_on and q.ends_on
      join public._staff_people(v_school) sp on sp.person_key = q.person_key and sp.teacher_id is not null), '[]'::jsonb);
end $$;

create or replace function public.auto_cover(p_date date, p_teacher bigint)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare l jsonb; v_best bigint; n int := 0; v_none int := 0; v_period int;
begin
  if not public.can_manage_timetable() then raise exception 'Only the Director, Principal or Director of Studies can arrange cover' using errcode = '42501'; end if;
  for v_period in select (x ->> 'period')::int from jsonb_array_elements(public.cover_plan(p_date, p_teacher)) x where jsonb_typeof(x -> 'cover') is distinct from 'object'
                     and public._needs_cover(public._staff_school(), p_teacher, p_date, (x ->> 'period')::int) loop
    -- Plan again for each lesson: every cover given changes who is free and how busy they are.
    select x into l from jsonb_array_elements(public.cover_plan(p_date, p_teacher)) x where (x ->> 'period')::int = v_period and jsonb_typeof(x -> 'cover') is distinct from 'object' limit 1;
    if l is null then continue; end if;
    select (k ->> 'teacher_id')::bigint into v_best from jsonb_array_elements(l -> 'candidates') with ordinality as q(k, ord)
     where not public._on_leave(public._staff_school(), 'teacher:' || (select tsc_number from public.teachers where id = (k ->> 'teacher_id')::bigint), p_date) order by ord limit 1;
    if v_best is null then v_none := v_none + 1;
    else perform public.assign_cover(p_date, v_period, l ->> 'class_name', p_teacher, v_best, null); n := n + 1; end if;
  end loop;
  return jsonb_build_object('assigned', n, 'none_free', v_none);
end $$;

create or replace function public.staff_register(p_day date default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); d date; s public.staff_att_settings;
begin
  if v_school is null or not public.can_message() then raise exception 'Not allowed' using errcode = '42501'; end if;
  s := public._att_settings(v_school); perform public._leave_types(v_school);
  d := coalesce(p_day, (now() at time zone public._school_tz(v_school))::date);
  return jsonb_build_object('day', d, 'can_manage', public.can_manage_leave(), 'working_day', extract(isodow from d)::int = any (s.work_days) and public._day_off(v_school, d) is null, 'day_off', public._day_off(v_school, d),
    'settings', to_jsonb(s) - 'secret',
    'types', case when public.can_manage_leave() then (select jsonb_agg(to_jsonb(t) order by t.sort, t.name) from public.leave_types t where t.school_id = v_school) end,
    'people', coalesce((select jsonb_agg(jsonb_build_object('person_key', p.person_key, 'name', p.name, 'job', p.job,
                 'in_at', a.in_at, 'out_at', a.out_at, 'late_min', a.late_min, 'method', a.in_method, 'distance', a.in_distance, 'note', a.note, 'edited_by', a.edited_by_name, 'changes', (select count(*) from public.staff_attendance_log l where l.school_id = v_school and l.person_key = p.person_key and l.day = d),
                 'status', case when a.in_at is not null or a.marked = 'present' then 'in' when a.marked = 'absent' then 'absent'
                                when public._on_leave(v_school, p.person_key, d) then 'leave' else 'out' end) order by p.name)
                 from public._staff_people(v_school) p left join public.staff_attendance a on a.school_id = v_school and a.person_key = p.person_key and a.day = d), '[]'::jsonb),
    'leave', case when public.can_manage_leave() then coalesce((select jsonb_agg(to_jsonb(q) - 'user_id' order by (q.status = 'pending') desc, q.starts_on desc)
                 from (select * from public.leave_requests where school_id = v_school and (status = 'pending' or ends_on > d - 90) order by (status = 'pending') desc, starts_on desc limit 200) q), '[]'::jsonb) end);
end $$;

create or replace function public.staff_mark(p_day date, p_key text, p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_name text; v_tz text := public._school_tz(v_school); s public.staff_att_settings; v_in timestamptz; v_out timestamptz; v_st text := p ->> 'status'; v_late int := 0; o public.staff_attendance; n public.staff_attendance; v_note text := nullif(left(btrim(coalesce(p ->> 'note', '')), 200), '');
begin
  if v_school is null or not public.can_message() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select q.name into v_name from public._staff_people(v_school) q where q.person_key = p_key;
  if v_name is null then raise exception 'Staff member not found'; end if;
  if p_key = public._my_person_key() and not public._is_director() then raise exception 'Someone else has to correct your own attendance' using errcode = '42501'; end if;
  if p_day > public._today() then raise exception 'That day has not come yet'; end if;
  if v_st is null or v_st not in ('present', 'absent', 'clear') then raise exception 'Choose present or absent'; end if;
  select * into o from public.staff_attendance where school_id = v_school and person_key = p_key and day = p_day for update;
  if o.in_at is not null and o.in_method in ('location', 'code') and length(coalesce(v_note, '')) < 3 then
    raise exception 'They clocked in themselves. Write in the note why you are changing it.';
  end if;
  if v_st = 'clear' then
    if o.id is null then return; end if;
    delete from public.staff_attendance where id = o.id;
    insert into public.staff_attendance_log (school_id, person_key, day, before, note, by_name) values (v_school, p_key, p_day, to_jsonb(o) - 'id' - 'school_id' - 'person_key', v_note, public._caller_name());
    return;
  end if;
  s := public._att_settings(v_school);
  if v_st = 'present' then
    v_in := (p_day + nullif(p ->> 'in', '')::time) at time zone v_tz; v_out := (p_day + nullif(p ->> 'out', '')::time) at time zone v_tz;
    if v_out < v_in then raise exception 'The time out is before the time in'; end if;
    if nullif(p ->> 'in', '')::time > s.work_start + make_interval(mins => s.grace_min) then v_late := floor(extract(epoch from (nullif(p ->> 'in', '')::time - s.work_start)) / 60); end if;
  end if;
  insert into public.staff_attendance (school_id, person_key, name, day, in_at, out_at, in_method, late_min, marked, edited_by_name, note)
  values (v_school, p_key, v_name, p_day, v_in, v_out, 'office', v_late, v_st, public._caller_name(), v_note)
  on conflict (school_id, person_key, day) do update set in_at = excluded.in_at, out_at = excluded.out_at, in_method = 'office', in_distance = null, late_min = excluded.late_min,
    marked = excluded.marked, edited_by_name = excluded.edited_by_name, note = excluded.note returning * into n;
  insert into public.staff_attendance_log (school_id, person_key, day, before, after, note, by_name)
  values (v_school, p_key, p_day, case when o.id is not null then to_jsonb(o) - 'id' - 'school_id' - 'person_key' end, to_jsonb(n) - 'id' - 'school_id' - 'person_key', v_note, public._caller_name());
end $$;

create or replace function public.fixture_result(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare f public.club_fixtures; c public.clubs; v_text text;
begin
  select * into f from public.club_fixtures where id = p_id for update;
  c := public._club_guard(f.club_id);
  if f.status = 'cancelled' then raise exception 'This fixture was cancelled. Set it back on first.'; end if;
  if f.starts_at > now() then raise exception 'This fixture has not started yet'; end if;
  if f.kind = 'match' and (nullif(p ->> 'our_score', '') is null or nullif(p ->> 'their_score', '') is null) then raise exception 'Enter both scores'; end if;
  if f.kind = 'event' and coalesce(btrim(p ->> 'outcome'), '') = '' then raise exception 'Enter the outcome, e.g. 2nd in the county'; end if;
  update public.club_fixtures set status = 'played', our_score = case when kind = 'match' then (p ->> 'our_score')::numeric end, their_score = case when kind = 'match' then (p ->> 'their_score')::numeric end,
         outcome = nullif(left(btrim(coalesce(p ->> 'outcome', '')), 160), ''), report = nullif(left(btrim(coalesce(p ->> 'report', '')), 1500), ''), updated_at = now()
   where id = f.id returning * into f;
  v_text := case when f.kind = 'match' then case when f.our_score > f.their_score then 'Won ' when f.our_score < f.their_score then 'Lost ' else 'Drew ' end
                 || trim_scale(f.our_score) || '–' || trim_scale(f.their_score) || ' against ' || f.title else f.title || ': ' || f.outcome end || coalesce(' (' || f.competition || ')', '') || '.';
  if coalesce((p ->> 'tell_school')::boolean, false) then
    perform public._notify(f.school_id, 'all', null, c.name || ' result', v_text, public._caller_name());
  else perform public._tell_players(f, c.name || ' result', v_text); end if;
end $$;

create or replace function public._transcript(p_adm text, p_exams uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students; r record; a jsonb; me jsonb; v_exams jsonb := '[]'::jsonb; v_cbe jsonb := '[]'::jsonb; j jsonb;
begin
  select * into s from public.students where adm_no::text = p_adm;
  for r in select x.id, x.name, x.term, x.academic_year, x.out_of, x.published_at from public.exams x
            where x.school_id = s.school_id and x.status = 'published' and (p_exams is null or x.id = any (p_exams))
              and exists (select 1 from public.exam_marks m where m.exam_id = x.id and m.adm_no = p_adm)
            order by x.academic_year nulls first, x.term nulls first, x.published_at limit 40 loop
    a := public._exam_analysis(r.id);
    select q into me from jsonb_array_elements(a -> 'students') q where q ->> 'adm_no' = p_adm;
    continue when me is null;
    v_exams := v_exams || jsonb_build_array(jsonb_build_object('id', r.id, 'name', r.name, 'term', r.term, 'academic_year', r.academic_year, 'out_of', r.out_of, 'class', coalesce(me ->> 'class', s.last_class),
      'mean_pct', me -> 'mean_pct', 'mean_grade', me ->> 'mean_grade',
      'subjects', coalesce((select jsonb_agg(jsonb_build_object('subject', k.key, 'score', k.value -> 'score', 'grade', k.value ->> 'grade', 'absent', coalesce((k.value ->> 'absent')::boolean, false)) order by k.key)
                              from jsonb_each(coalesce(me -> 'marks', '{}'::jsonb)) k), '[]'::jsonb)));
  end loop;
  for r in select distinct c.academic_year, c.term from public.cbe_ratings c where c.adm_no = p_adm and c.school_id = s.school_id
              and exists (select 1 from public.cbe_releases q where q.school_id = c.school_id and q.academic_year = c.academic_year and q.term = c.term) order by 1, 2 loop
    j := public.cbe_report(p_adm, r.academic_year, r.term);
    if jsonb_array_length(coalesce(j -> 'areas', '[]'::jsonb)) > 0 then
      v_cbe := v_cbe || jsonb_build_array(jsonb_build_object('academic_year', r.academic_year, 'term', r.term, 'areas',
        (select jsonb_agg(jsonb_build_object('area', q ->> 'learning_area', 'code', q -> 'label' ->> 'code', 'level', q -> 'label' ->> 'name')) from jsonb_array_elements(j -> 'areas') q)));
    end if;
  end loop;
  return jsonb_build_object('exams', v_exams, 'cbe', v_cbe);
end $$;

create or replace function public.cert_draft(p_adm text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.students; ap record;
begin
  if v_school is null or not public.can_issue_certificates() then raise exception 'Only the Director, Principal, Deputy or School Admin can issue certificates' using errcode = '42501'; end if;
  select * into s from public.students where adm_no::text = p_adm and school_id = v_school;
  if s.adm_no is null then raise exception 'Student not found'; end if;
  select a.class_applied, a.entry_year, a.updated_at into ap from (select to_jsonb(x) ->> 'class_applied' class_applied, to_jsonb(x) ->> 'entry_year' entry_year, to_jsonb(x) ->> 'enrolled_at' updated_at
                                                                    from public.admission_applications x where x.adm_no = p_adm and x.status = 'enrolled' limit 1) a;
  return jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', coalesce(s.class, s.last_class), 'left_on', s.left_on, 'gender', s.gender, 'date_of_birth', s.date_of_birth, 'upi', s.upi, 'assessment_no', s.assessment_no,
    'admitted_class', ap.class_applied, 'admitted_on', left(ap.updated_at, 10),
    'balance', public._student_balance(p_adm),
    'activities', (select string_agg(c.name || coalesce(' (' || m.post || ')', ''), ', ' order by c.name) from public.club_members m join public.clubs c on c.id = m.club_id where m.adm_no = p_adm and (m.status = 'member' or (m.status = 'left' and m.joined_on is not null))),
    'transcript', public._transcript(p_adm),
    'issued', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'serial', q.serial, 'status', q.status, 'issued_at', q.issued_at) order by q.issued_at desc) from public.student_certificates q where q.school_id = v_school and q.adm_no = p_adm), '[]'::jsonb));
end $$;

create or replace function public.cert_issue(p_adm text, p_kind text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.students; v jsonb; q public.student_certificates; v_left date := nullif(p ->> 'left_on', '')::date; v_in date := nullif(p ->> 'admitted_on', '')::date; v_tr jsonb;
begin
  if v_school is null or not public.can_issue_certificates() then raise exception 'Only the Director, Principal, Deputy or School Admin can issue certificates' using errcode = '42501'; end if;
  select * into s from public.students where adm_no::text = p_adm and school_id = v_school for update;
  if s.adm_no is null then raise exception 'Student not found'; end if;
  -- Identity always comes from the school's records, never from the form.
  v := jsonb_build_object('name', s.name, 'adm_no', s.adm_no, 'class', coalesce(s.class, s.last_class), 'gender', s.gender, 'date_of_birth', s.date_of_birth, 'upi', s.upi, 'assessment_no', s.assessment_no,
                          'signed_by', nullif(left(btrim(coalesce(p ->> 'signed_by', '')), 100), ''));
  if p_kind = 'leaving' then
    if exists (select 1 from public.student_certificates where school_id = v_school and adm_no = p_adm and kind = 'leaving' and status = 'valid') then
      raise exception 'A leaving certificate was already issued. Print it again, or cancel it before issuing a new one.';
    end if;
    if v_left is null then raise exception 'Enter the date of leaving'; end if;
    if v_in is not null and v_left < v_in then raise exception 'The date of leaving is before the date of admission'; end if;
    if coalesce(btrim(p ->> 'conduct'), '') = '' then raise exception 'Enter the conduct'; end if;
    v := v || jsonb_build_object('admitted_on', v_in, 'left_on', v_left) || (select jsonb_object_agg(k, nullif(left(btrim(coalesce(p ->> k, '')), 600), ''))
           from unnest(array['admitted_class', 'left_class', 'reason', 'conduct', 'ability', 'activities', 'remarks']) k);
  elsif p_kind = 'transcript' then
    v_tr := public._transcript(p_adm, case when jsonb_typeof(p -> 'exams') = 'array' then (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p -> 'exams') x) end);
    if not coalesce((p ->> 'include_cbe')::boolean, true) then v_tr := v_tr || '{"cbe": []}'::jsonb; end if;
    if jsonb_array_length(v_tr -> 'exams') = 0 and jsonb_array_length(v_tr -> 'cbe') = 0 then raise exception 'There are no published results to put on a transcript'; end if;
    v := v || v_tr || jsonb_build_object('remarks', nullif(left(btrim(coalesce(p ->> 'remarks', '')), 600), ''));
  else raise exception 'Unknown certificate'; end if;
  insert into public.student_certificates (school_id, adm_no, kind, serial, data, issued_by_name)
  values (v_school, p_adm, p_kind, public._next_no(v_school, case p_kind when 'leaving' then 'LC' else 'TRN' end), v, public._caller_name()) returning * into q;
  if p_kind = 'leaving' and coalesce((p ->> 'add_alumni')::boolean, false) and not exists (select 1 from public.alumni where school_id = v_school and adm_no = p_adm) then
    -- Not contactable until the person agrees on the alumni page.
    insert into public.alumni (school_id, name, year_left, last_class, adm_no, consent, status) values (v_school, s.name, extract(year from v_left)::int, coalesce(v ->> 'left_class', s.class, s.last_class), p_adm, false, 'verified');
  end if;
  if p_kind = 'leaving' and coalesce((p ->> 'take_off')::boolean, true) then
    update public.students set left_on = v_left where adm_no::text = p_adm and class is not null;
    perform public._take_off(p_adm);   -- a later date: the nightly job does it
  end if;
  return public._cert_json(q);
end $$;

create or replace function public.cert_void(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public
as $$
declare q public.student_certificates;
begin
  if not public.can_issue_certificates() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why it is being cancelled'; end if;
  update public.student_certificates set status = 'void', void_reason = left(btrim(p_reason), 300), voided_by_name = public._caller_name(), voided_at = now()
   where id = p_id and school_id = public._staff_school() and status = 'valid' returning * into q;
  if q.id is null then raise exception 'Certificate not found or already cancelled'; end if;
  -- Issued by mistake: the learner goes back to their class.
  if q.kind = 'leaving' then
    update public.students set left_on = null, class = coalesce(class, last_class), last_class = null where adm_no::text = q.adm_no and school_id = q.school_id and left_on is not null;
  end if;
end $$;

create or replace function public.verify_certificate(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); q public.student_certificates; v_lines jsonb;
begin
  if length(v_code) <> 12 then return jsonb_build_object('found', false); end if;
  select * into q from public.student_certificates where verify_code = v_code;
  if q.id is null then return jsonb_build_object('found', false); end if;
  if q.kind = 'leaving' then
    v_lines := jsonb_build_array(jsonb_build_array('Admitted', q.data ->> 'admitted_on'), jsonb_build_array('Left', q.data ->> 'left_on'), jsonb_build_array('Class at leaving', q.data ->> 'left_class'), jsonb_build_array('Conduct', q.data ->> 'conduct'));
  else
    select coalesce(jsonb_agg(jsonb_build_array(concat_ws(' ', x ->> 'academic_year', x ->> 'term', x ->> 'name'),
             concat_ws(' · ', 'mean ' || (x ->> 'mean_pct') || '%', x ->> 'mean_grade',
               (select string_agg((m ->> 'subject') || ' ' || coalesce(m ->> 'score', 'X'), ', ') from jsonb_array_elements(x -> 'subjects') m)))), '[]'::jsonb)
      into v_lines from jsonb_array_elements(q.data -> 'exams') x;
    select v_lines || coalesce(jsonb_agg(jsonb_build_array(concat_ws(' ', 'CBE', x ->> 'academic_year', x ->> 'term'),
             (select string_agg((m ->> 'area') || ' ' || coalesce(m ->> 'code', m ->> 'level', '-'), ', ') from jsonb_array_elements(x -> 'areas') m))), '[]'::jsonb)
      into v_lines from jsonb_array_elements(q.data -> 'cbe') x;
  end if;
  return jsonb_build_object('found', true, 'type', case q.kind when 'leaving' then 'Leaving certificate' else 'Academic transcript' end, 'number', q.serial, 'status', q.status,
    'school', (select school_name from public.schools where id = q.school_id), 'school_confirmed', exists (select 1 from public.school_checks k where k.school_id = q.school_id), 'student', q.data ->> 'name', 'adm_no', q.adm_no, 'class', q.data ->> 'class', 'date', q.issued_at::date,
    'lines', (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l where l ->> 1 is not null));
end $$;

create or replace function public._audience_students(p_school uuid, a jsonb)
returns table (adm_no text, name text, class text, phone text)
language sql stable security definer set search_path = public
as $$
  select s.adm_no, s.name, s.class, public._parent_phone(s.adm_no)
    from public.students s
   where s.school_id = p_school
     and (coalesce(s.left_on > public._today(), true) or (jsonb_typeof(a -> 'adm_nos') = 'array' and jsonb_array_length(a -> 'adm_nos') > 0))   -- leavers only when picked by name
     and (a -> 'classes' is null or jsonb_typeof(a -> 'classes') <> 'array' or jsonb_array_length(a -> 'classes') = 0
          or s.class in (select jsonb_array_elements_text(a -> 'classes')))
     and (a -> 'adm_nos' is null or jsonb_typeof(a -> 'adm_nos') <> 'array' or jsonb_array_length(a -> 'adm_nos') = 0
          or s.adm_no in (select jsonb_array_elements_text(a -> 'adm_nos')))
     and (nullif(a ->> 'boarding', '') is null
          or coalesce((select f.boarding from public.student_finance f where f.adm_no = s.adm_no), 'day') = a ->> 'boarding')
     and (nullif(a ->> 'route_id', '') is null or (to_jsonb(s) ->> 'route_id') = a ->> 'route_id')
     and (nullif(a ->> 'dorm_id', '') is null
          or exists (select 1 from public.boarders b where b.adm_no = s.adm_no and b.dorm_id::text = a ->> 'dorm_id'))
     and (nullif(a ->> 'min_balance', '') is null
          or (select coalesce(sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)), 0) from public.fees f where f.adm_no = s.adm_no)
             >= (a ->> 'min_balance')::numeric)
     and (nullif(a ->> 'absent_on', '') is null
          or exists (select 1 from public.attendance t where t.adm_no = s.adm_no and t.date = (a ->> 'absent_on')::date
                       and lower(t.status) = 'absent'));
$$;

create or replace function public.publish_form(p_id uuid, p_link_base text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare f public.school_forms; v_n int := 0; v_sms int := 0; r record; v_msg text; v_cal uuid;
begin
  f := public._form_editable(p_id);
  if f.status <> 'draft' then raise exception 'This form has already been sent'; end if;
  if not public._can_send_form(f.audience) then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.school_form_recipients (form_id, adm_no, class, token)
  select f.id, s.adm_no, s.class, substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
    from public.students s
   where s.school_id = f.school_id
     and case f.audience ->> 'type'
           when 'classes' then upper(btrim(coalesce(s.class, ''))) in (select upper(btrim(c)) from jsonb_array_elements_text(coalesce(f.audience -> 'classes', '[]')) c)
           when 'students' then s.adm_no in (select a from jsonb_array_elements_text(coalesce(f.audience -> 'adm_nos', '[]')) a)
           else coalesce(s.left_on > public._today(), true) end
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'No students match who this form is for'; end if;
  update public.school_forms set status = 'open', published_at = now() where id = f.id;

  for r in select fr.adm_no, fr.token, s.name from public.school_form_recipients fr join public.students s on s.adm_no = fr.adm_no where fr.form_id = f.id loop
    v_msg := public._form_message(f, r.name, public._form_link(p_link_base, r.token), false);
    if f.channel in ('app', 'both') then
      perform public._notify(f.school_id, 'student', r.adm_no, left(f.title, 120),
        v_msg || ' Open Forms & RSVPs in the app to reply.', coalesce(public._caller_name(), 'School'));
    end if;
    if f.channel in ('sms', 'both') then
      if public._queue_sms(f.school_id, public._parent_phone(r.adm_no), v_msg, 'form:' || f.id) then v_sms := v_sms + 1; end if;
    end if;
  end loop;

  -- On the school calendar (events table shape differs between installs: fill what exists).
  if f.add_to_calendar and f.event_start is not null then
    begin
      select id into v_cal from public.school_calendar where school_id = f.school_id and status in ('active', 'archived')
       order by ((f.event_start at time zone 'Africa/Nairobi')::date between opening_date::date and coalesce(closing_date::date, opening_date::date + 120)) desc,
                opening_date desc limit 1;
      if v_cal is not null then
        insert into public.term_events
        select * from jsonb_populate_record(null::public.term_events, jsonb_build_object(
          'id', gen_random_uuid(), 'school_calendar_id', v_cal, 'school_id', f.school_id, 'event_name', f.title,
          'event_description', coalesce(f.body, '') || coalesce(' Venue: ' || f.place, ''),
          'event_date', (f.event_start at time zone 'Africa/Nairobi')::date,
          'event_start_date', (f.event_start at time zone 'Africa/Nairobi')::date,
          'event_end_date', (coalesce(f.event_end, f.event_start) at time zone 'Africa/Nairobi')::date,
          'event_type', case f.kind when 'rsvp' then 'Meeting' else 'Event' end, 'event_color', '#7c3aed',
          'created_at', now(), 'updated_at', now()));
      end if;
    exception when others then raise warning 'calendar entry skipped: %', sqlerrm;
    end;
  end if;
  return jsonb_build_object('recipients', v_n, 'sms', v_sms);
end $$;

create or replace function public.bill_term(p_year text, p_term text, p_classes text[] default null,
                                            p_due_date date default null, p_rebill boolean default false,
                                            p_adm_nos text[] default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); st record; v_res text; v jsonb := '{}'::jsonb; v_total numeric;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can bill a term' using errcode = '42501';
  end if;
  if coalesce(btrim(p_year), '') = '' or coalesce(btrim(p_term), '') = '' then raise exception 'Choose the year and term'; end if;
  if not exists (select 1 from public.fee_structure where school_id = v_school and academic_year = p_year and term = p_term) then
    raise exception 'Set the fee structure for % % first', p_term, p_year;
  end if;
  for st in select adm_no from public.students
             where school_id = v_school
               and (coalesce(left_on > public._today(), true) or p_adm_nos is not null)
               and (p_classes is null or class = any(p_classes))
               and (p_adm_nos is null or adm_no = any(p_adm_nos))
             order by class, adm_no loop
    v_res := public._bill_student(v_school, st.adm_no, btrim(p_year), btrim(p_term), p_due_date, p_rebill);
    v := jsonb_set(v, array[v_res], to_jsonb(coalesce((v ->> v_res)::int, 0) + 1));
  end loop;
  select coalesce(sum(total), 0) into v_total from public.invoices
   where school_id = v_school and academic_year = p_year and term = p_term and status = 'open';
  perform public._fin_audit(v_school, 'term.billed', 'invoices', p_term || ' ' || p_year, null, v_total,
                            v || jsonb_build_object('classes', p_classes, 'rebill', p_rebill));
  return v || jsonb_build_object('term_total', v_total);
end $$;

create or replace function public.platform_bill(p_period text, p_due date, p_covers_until date, p_schools uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare r record; n int := 0; v_no int;
begin
  perform public._platform_guard();
  if not (select billing_on from public.platform_settings where id) then raise exception 'Billing is paused. Turn it on in Plans & settings first.'; end if;
  if coalesce(btrim(p_period), '') = '' or p_covers_until is null then raise exception 'Enter the period and the date it covers until'; end if;
  select coalesce(max(substring(invoice_no from '([0-9]+)$')::int), 0) into v_no from public.subscription_invoices;
  for r in select sc.id, (select count(*) from public.students st where st.school_id = sc.id and coalesce(st.left_on > public._today(), true)) n_students,
                  coalesce(ss.price_override, pl.price_per_student, 0) rate, coalesce(pl.min_per_term, 0) min_amt
             from public.schools sc join public.school_subscriptions ss on ss.school_id = sc.id
             left join public.platform_plans pl on pl.code = ss.plan_code
            where (p_schools is null and ss.status in ('trial', 'active')) or sc.id = any (coalesce(p_schools, '{}'::uuid[])) loop
    continue when exists (select 1 from public.subscription_invoices where school_id = r.id and period = btrim(p_period) and status <> 'void');
    v_no := v_no + 1;
    insert into public.subscription_invoices (school_id, invoice_no, period, students, rate, amount, due_on, covers_until)
    values (r.id, 'S360-' || lpad(v_no::text, 5, '0'), btrim(p_period), r.n_students, r.rate,
            greatest(r.min_amt, r.n_students * r.rate), p_due, p_covers_until)
    on conflict (school_id, period) do nothing;
    n := n + 1;
  end loop;
  return jsonb_build_object('invoices', n, 'overview', public.platform_overview());
end $$;

create or replace function public.staff_tools()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); t jsonb := public._caller_teacher(); v_adm boolean;
begin
  if v_school is null then return jsonb_build_object('staff', false); end if;
  v_adm := public.can_manage_admissions();
  return jsonb_build_object(
    'staff', true,
    'school_id', v_school,
    'school_name', (select school_name from public.schools where id = v_school),
    'home_school_id', public._home_school(),
    'campuses', (select count(*) from public.campus_access where user_id = auth.uid() and school_id <> public._home_school()),
    'can_add_campus', public._home_is_director(),
    'group', public._group_brief(),
    'subscription', public._sub_state(v_school),
    'is_platform_admin', public._is_platform_admin(),
    'can_giving', public.can_manage_giving() or public.can_message(),
    'can_approve_accounts', public.can_approve_accounts(),
    'accounts_waiting', case when public.can_approve_accounts() then (select count(*) from public.signup_requests where school_id = v_school and status = 'pending') end,
    'chat_unread', public.chat_unread(),
    'can_review_chat', public.can_review_chat(),
    'can_manage_staff', public.can_manage_staff(),
    'can_manage_leave', public.can_manage_leave(),
    'leave_waiting', case when public.can_manage_leave() then (select count(*) from public.leave_requests where school_id = v_school and status = 'pending') end,
    'can_issue_certificates', public.can_issue_certificates(),
    'teacher_id', t ->> 'id',
    'tsc', t ->> 'tsc_number',
    'can_message', public.can_message(),
    'class_teacher_of', public._my_class(),
    'can_send_forms', public.can_message() or public._my_class() is not null,
    'can_manage_exams', public.can_manage_exams(),
    'can_enter_marks', t is not null or public.can_manage_exams(),
    'can_manage_boarding', public.can_manage_boarding(),
    'can_manage_timetable', public.can_manage_timetable(),
    'can_rollcall', true,
    'can_sickbay', public.can_sickbay(),
    'can_view_insights', public.can_view_insights(),
    'is_director', public._is_director(),
    'can_charge_fees', public.can_manage_fees() or public._is_director(),
    'can_finance', public.can_record_payments(),
    'can_setup_fees', public.can_setup_fees(),
    'can_fee_fields', public.can_record_payments(),
    'can_link_family', public._may_link_family(),
    'can_see_brief', public._is_director() or public.can_view_insights() or public.can_approve_finance(),
    'can_use_ai', t is not null or public.can_view_insights(),
    'can_manage_library', public.can_manage_library(),
    'can_manage_stores', public.can_manage_stores(),
    'can_manage_admissions', v_adm,
    'admissions_new', case when v_adm then (select count(*) from public.admission_applications
                                             where school_id = v_school and status in ('new', 'accepted')) end,
    'can_run_payroll', public.can_run_payroll(),
    'payroll_waiting', case when public._is_director() then (select count(*) from public.payroll_runs
                                                             where school_id = v_school and status = 'submitted') end,
    'has_payslips', exists (select 1 from public.payslips s join public.payroll_runs r on r.id = s.run_id and r.status = 'paid'
                             where s.staff_id in (select public._my_payroll_ids())),
    'can_manage_discipline', public.can_manage_discipline(),
    'has_bus_duty', exists (select 1 from public.trips tr
                             where tr.school_id = v_school and tr.trip_date = (now() at time zone public._school_tz(v_school))::date
                               and tr.status <> 'cancelled' and public._can_mark_trip(tr.id)),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

drop policy if exists notifications_family_read on public.notifications;
create or replace function public._caller_left()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.students where adm_no::text = public._caller_adm_no() and left_on <= public._today()) $$;
create policy notifications_family_read on public.notifications
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and ((recipient_type = 'all' and not (select public._caller_left()))
              or (recipient_type = 'student' and recipient_id = (select public._caller_adm_no()))
              or (recipient_type = 'class'   and recipient_id = (select public._caller_class()))));

-- ═════════════════════════════════════ GRANTS AND CRON ═════════════════════════════════════
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('_guard_director_role', '_new_code', '_signup_key', '_signup_rec', '_signup_full', '_may_admit', '_signup_accept', '_clean_code', '_invite_use', 'handle_new_auth_user',
                              '_student_back', '_take_off', '_take_off_due', '_chat_own', '_chat_seen', '_notify_office_but', '_ke_holidays', '_day_off', '_needs_cover', '_uncovered', '_work_days_between',
                              'push_done', 'push_claim', 'push_receipts_due', 'push_receipts_done', '_push_queue', '_push_users', '_push_sweep', '_chat_row', '_audience_students') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('push_claim', 'push_done', 'push_receipts_due', 'push_receipts_done') loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('can_manage_staff', 'can_manage_leave', 'can_approve_accounts', 'my_signup', 'signup_use_code', 'signup_queue', 'signup_decide', 'signup_people', 'signup_invite', 'signup_invite_sms',
                              'signup_invite_cancel', 'chat_office_action', 'staff_holiday_list', 'staff_holiday_save', 'staff_att_history', 'school_confirmed', 'platform_confirmed', 'platform_confirm_school', '_caller_left') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.invite_lookup(text), public.sign_in_email(uuid, text, text, text), public.signup_identity_status(uuid, text, text), public.login_email(uuid, text, text) from public;
grant execute on function public.invite_lookup(text), public.sign_in_email(uuid, text, text, text), public.signup_identity_status(uuid, text, text), public.login_email(uuid, text, text) to anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('take-off-leavers', '15 21 * * *', 'select public._take_off_due()');   -- 00:15 Nairobi
  end if;
end $$;
