-- Consent forms, permission slips and RSVPs; several campuses under one Director.
-- Run after 20261218000003_safety_insights.sql. Safe to run twice.

-- ═════════════════════════════════════ PART A: MULTI-CAMPUS ═════════════════════════════════════
-- A Director can hold the Director role at several schools ("campuses") and switch between them.
-- Everything that asks "which school is this staff member in?" (_staff_school, current_school_id,
-- every RLS policy that uses them) follows the campus they picked.

create table if not exists public.campus_access (
  user_id    uuid not null references auth.users(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  role       text not null default 'School Director',
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, school_id)
);
create table if not exists public.user_campus (           -- the campus the user is working in now
  user_id    uuid primary key references auth.users(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  updated_at timestamptz not null default now()
);
create table if not exists public.campus_link_codes (
  code       text primary key,
  school_id  uuid not null references public.schools(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default now() + interval '2 days',
  used_by    uuid references auth.users(id) on delete set null,
  used_at    timestamptz
);
alter table public.campus_access enable row level security;
alter table public.user_campus enable row level security;
alter table public.campus_link_codes enable row level security;
drop policy if exists campus_access_own on public.campus_access;
create policy campus_access_own on public.campus_access for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists user_campus_own on public.user_campus;
create policy user_campus_own on public.user_campus for select to authenticated using (user_id = (select auth.uid()));
grant select on public.campus_access, public.user_campus to authenticated;

-- The staff member's own school, as before (teachers by TSC number, office admins by Admin ID).
create or replace function public._home_school()
returns uuid language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select t.school_id
       from public.users u
       join public.teachers t on t.tsc_number = u.tsc_number
      where u.id = auth.uid() and u.role = 'teacher'
      limit 1),
    (public._caller_admin()).school_id);
$$;

-- The school the staff member is working in now: the campus they switched to, else their own.
create or replace function public._staff_school()
returns uuid language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select uc.school_id from public.user_campus uc
       join public.campus_access ca on ca.user_id = uc.user_id and ca.school_id = uc.school_id
      where uc.user_id = auth.uid()),
    public._home_school());
$$;

-- Roles: an admin_roles row at the current school, or a campus grant for it.
create or replace function public._has_role(p_roles text[])
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
      from public.users u
      join public.admin_roles a on a.school_id = public._staff_school()
     where u.id = auth.uid()
       and lower(a.role) = any (select lower(r) from unnest(p_roles) r)
       and ((u.role = 'teacher' and a.teacher_tsc_number = u.tsc_number)
         or (u.role = 'admin' and a.admid = u.admid)))
  or exists (
    select 1 from public.campus_access ca
     where ca.user_id = auth.uid() and ca.school_id = public._staff_school()
       and ca.school_id is distinct from public._home_school()
       and lower(ca.role) = any (select lower(r) from unnest(p_roles) r));
$$;

-- Director at their own school (looked up directly, whichever campus is open).
create or replace function public._home_is_director()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.users u
      join public.admin_roles a on a.school_id = public._home_school()
     where u.id = auth.uid() and lower(a.role) = 'school director'
       and ((u.role = 'teacher' and a.teacher_tsc_number = u.tsc_number) or (u.role = 'admin' and a.admid = u.admid)));
$$;

-- Campuses the caller can open. The home school is always first.
create or replace function public.my_campuses()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_home uuid := public._home_school();
begin
  if v_home is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'school_id', s.id, 'name', s.school_name, 'role', x.role, 'home', s.id = v_home,
             'current', s.id = public._staff_school(),
             'students', (select count(*) from public.students st where st.school_id = s.id))
           order by s.id = v_home desc, s.school_name)
      from (select v_home school_id, case when public._home_is_director() then 'School Director' else 'Staff' end role
            union
            select school_id, role from public.campus_access where user_id = auth.uid() and school_id <> v_home) x
      join public.schools s on s.id = x.school_id), '[]'::jsonb);
end $$;

create or replace function public.switch_campus(p_school uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_school is null or p_school = public._home_school() then
    delete from public.user_campus where user_id = auth.uid();
  elsif exists (select 1 from public.campus_access where user_id = auth.uid() and school_id = p_school) then
    insert into public.user_campus (user_id, school_id) values (auth.uid(), p_school)
    on conflict (user_id) do update set school_id = excluded.school_id, updated_at = now();
  else
    raise exception 'You do not have access to that campus' using errcode = '42501';
  end if;
  return jsonb_build_object('school_id', public._staff_school(),
                            'name', (select school_name from public.schools where id = public._staff_school()));
end $$;

-- A Director opens a new campus. They become its Director; staff are then added there as usual.
create or replace function public.create_campus(p_name text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_name text := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), ''); v_id uuid; v_status text;
begin
  if not public._home_is_director() then raise exception 'Only the School Director can add campuses' using errcode = '42501'; end if;
  if v_name is null or length(v_name) < 3 then raise exception 'Enter the campus name'; end if;
  if exists (select 1 from public.schools where lower(school_name) = lower(v_name)) then
    raise exception 'A school called % already exists. To bring an existing school in, use a link code from its Director.', v_name;
  end if;
  select status into v_status from public.schools where id = public._home_school();
  insert into public.schools (school_name, status, created_by, registered_at)
  values (v_name, coalesce(v_status, 'trial'), auth.uid(), now()) returning id into v_id;
  insert into public.campus_access (user_id, school_id, role, granted_by) values (auth.uid(), v_id, 'School Director', auth.uid())
  on conflict (user_id, school_id) do update set role = 'School Director';
  return jsonb_build_object('school_id', v_id, 'name', v_name);
end $$;

-- The Director of an existing school makes a one-time code so another Director can add it as a campus.
create or replace function public.campus_link_code()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_code text; v_school uuid := public._staff_school();
begin
  if not public._is_director() then raise exception 'Only the School Director can do this' using errcode = '42501'; end if;
  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
  insert into public.campus_link_codes (code, school_id, created_by) values (v_code, v_school, auth.uid());
  return jsonb_build_object('code', v_code, 'expires_at', now() + interval '2 days',
                            'school', (select school_name from public.schools where id = v_school));
end $$;

create or replace function public.link_campus(p_code text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare c public.campus_link_codes;
begin
  if not public._home_is_director() then raise exception 'Only the School Director can add campuses' using errcode = '42501'; end if;
  select * into c from public.campus_link_codes where code = upper(btrim(coalesce(p_code, ''))) for update;
  if c.code is null or c.used_at is not null or c.expires_at < now() then raise exception 'That code is wrong, used or expired'; end if;
  if c.school_id = public._home_school() then raise exception 'That is your own school'; end if;
  insert into public.campus_access (user_id, school_id, role, granted_by) values (auth.uid(), c.school_id, 'School Director', c.created_by)
  on conflict (user_id, school_id) do update set role = 'School Director';
  update public.campus_link_codes set used_by = auth.uid(), used_at = now() where code = c.code;
  return jsonb_build_object('school_id', c.school_id, 'name', (select school_name from public.schools where id = c.school_id));
end $$;

create or replace function public.leave_campus(p_school uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  delete from public.user_campus where user_id = auth.uid() and school_id = p_school;
  delete from public.campus_access where user_id = auth.uid() and school_id = p_school;
end $$;

-- All campuses side by side for the Director.
create or replace function public.group_overview(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_home uuid := public._home_school(); v_day date := coalesce(p_day, (now() at time zone 'Africa/Nairobi')::date);
begin
  if v_home is null or not (public._home_is_director() or exists (select 1 from public.campus_access where user_id = auth.uid())) then
    raise exception 'Only a Director can see all campuses' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'school_id', s.id, 'name', s.school_name, 'home', s.id = v_home,
      'students', (select count(*) from public.students st where st.school_id = s.id),
      'staff', (select count(*) from public.teachers t where t.school_id = s.id),
      'present', (select count(distinct a.adm_no) from public.attendance a join public.students st on st.adm_no = a.adm_no
                   where st.school_id = s.id and a.date = v_day and lower(a.status) in ('present', 'late')),
      'absent', (select count(distinct a.adm_no) from public.attendance a join public.students st on st.adm_no = a.adm_no
                  where st.school_id = s.id and a.date = v_day and lower(a.status) = 'absent'),
      'marked', (select count(distinct a.adm_no) from public.attendance a join public.students st on st.adm_no = a.adm_no
                  where st.school_id = s.id and a.date = v_day),
      'collected_today', (select coalesce(sum(amount), 0) from public.fee_payments p where p.school_id = s.id and p.status = 'valid' and p.paid_on = v_day),
      'collected_month', (select coalesce(sum(amount), 0) from public.fee_payments p where p.school_id = s.id and p.status = 'valid'
                           and date_trunc('month', p.paid_on) = date_trunc('month', v_day)),
      'outstanding', (select round(coalesce(sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)), 0))
                        from public.fees f join public.students st on st.adm_no = f.adm_no where st.school_id = s.id),
      'repeated_absence', (select count(distinct adm_no) from public.attendance_alerts al
                            where al.school_id = s.id and al.kind = 'chronic' and al.day > v_day - 14),
      'trips_today', (select count(*) from public.trips tr where tr.school_id = s.id and tr.trip_date = v_day and tr.status <> 'cancelled'))
      order by s.id = v_home desc, s.school_name)
    from public.schools s
   where (s.id = v_home and public._home_is_director())
      or s.id in (select school_id from public.campus_access where user_id = auth.uid() and lower(role) = 'school director')), '[]'::jsonb);
end $$;

-- ═════════════════════════════════════ PART B: CONSENT FORMS & RSVPs ═════════════════════════════════════
create table if not exists public.school_forms (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  kind            text not null default 'consent' check (kind in ('consent', 'permission', 'rsvp', 'survey')),
  title           text not null,
  body            text,
  event_start     timestamptz,
  event_end       timestamptz,
  place           text,
  cost            numeric not null default 0 check (cost >= 0),
  charge_fees     boolean not null default false,          -- "yes" adds the cost to the fee account
  deadline        timestamptz,
  audience        jsonb not null default '{"type":"all"}'::jsonb,   -- {type: all|classes|students, classes:[], adm_nos:[]}
  questions       jsonb not null default '[]'::jsonb,               -- [{id, label, type: yesno|choice|text|number, options:[], required}]
  need_signature  boolean not null default true,
  allow_maybe     boolean not null default false,
  ask_attending   boolean not null default false,                  -- RSVP: how many people are coming
  channel         text not null default 'app' check (channel in ('app', 'sms', 'both')),
  add_to_calendar boolean not null default false,
  status          text not null default 'draft' check (status in ('draft', 'open', 'closed', 'cancelled')),
  created_by      uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at      timestamptz not null default now(),
  published_at    timestamptz,
  closed_at       timestamptz,
  reminded_at     timestamptz
);
create index if not exists school_forms_school_idx on public.school_forms (school_id, created_at desc);

create table if not exists public.school_form_recipients (
  form_id     uuid not null references public.school_forms(id) on delete cascade,
  adm_no      text not null,
  class       text,
  token       text not null unique,
  reminders   int not null default 0,
  created_at  timestamptz not null default now(),
  primary key (form_id, adm_no)
);
create index if not exists school_form_recipients_adm_idx on public.school_form_recipients (adm_no);

create table if not exists public.school_form_responses (
  form_id        uuid not null references public.school_forms(id) on delete cascade,
  adm_no         text not null,
  answer         text not null check (answer in ('yes', 'no', 'maybe')),
  answers        jsonb not null default '{}'::jsonb,
  attending      int check (attending is null or attending between 0 and 20),
  signer_name    text,
  signer_relation text,
  signature      text,                  -- SVG path data drawn with a finger
  note           text,
  via            text not null default 'app' check (via in ('app', 'link', 'paper')),
  responded_by   uuid references auth.users(id) on delete set null,
  responded_at   timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  charged        boolean not null default false,
  charge_error   text,
  primary key (form_id, adm_no)
);

alter table public.school_forms enable row level security;
alter table public.school_form_recipients enable row level security;
alter table public.school_form_responses enable row level security;
drop policy if exists school_forms_staff_read on public.school_forms;
create policy school_forms_staff_read on public.school_forms for select to authenticated using (school_id = (select public._staff_school()));
drop policy if exists school_form_responses_staff_read on public.school_form_responses;
create policy school_form_responses_staff_read on public.school_form_responses for select to authenticated
  using (exists (select 1 from public.school_forms f where f.id = form_id and f.school_id = (select public._staff_school())));
drop policy if exists school_form_responses_family_read on public.school_form_responses;
create policy school_form_responses_family_read on public.school_form_responses for select to authenticated
  using (adm_no = (select public._caller_adm_no()));
grant select on public.school_forms, public.school_form_responses to authenticated;
-- recipients (with their private link tokens) are read only through functions.

-- Office / leaders send to anyone; a class teacher sends to their own class.
create or replace function public._can_send_form(p_audience jsonb)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_mine text := public._my_class();
begin
  if public.can_message() then return true; end if;
  if v_mine is null then return false; end if;
  if p_audience ->> 'type' = 'classes' then
    return not exists (select 1 from jsonb_array_elements_text(coalesce(p_audience -> 'classes', '[]')) c where upper(btrim(c)) <> upper(btrim(v_mine)))
       and jsonb_array_length(coalesce(p_audience -> 'classes', '[]')) > 0;
  elsif p_audience ->> 'type' = 'students' then
    return not exists (select 1 from jsonb_array_elements_text(coalesce(p_audience -> 'adm_nos', '[]')) a
                        left join public.students s on s.adm_no = a
                       where s.adm_no is null or upper(btrim(coalesce(s.class, ''))) <> upper(btrim(v_mine)));
  end if;
  return false;
end $$;

create or replace function public._form_editable(p_id uuid)
returns public.school_forms language plpgsql stable security definer set search_path = public
as $$
declare f public.school_forms;
begin
  select * into f from public.school_forms where id = p_id and school_id = public._staff_school();
  if f.id is null then raise exception 'Form not found'; end if;
  if not (public.can_message() or f.created_by = auth.uid()) then raise exception 'Only the sender or the office can change this form' using errcode = '42501'; end if;
  return f;
end $$;

-- Create or update a form (draft, or details of an open one).
create or replace function public.save_form(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid := nullif(p ->> 'id', '')::uuid; f public.school_forms; v_aud jsonb;
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_aud := coalesce(p -> 'audience', '{"type":"all"}'::jsonb);
  if coalesce(btrim(p ->> 'title'), '') = '' then raise exception 'Give the form a title'; end if;
  if not public._can_send_form(v_aud) then
    raise exception 'You can send forms to your own class only. The office can send to anyone.' using errcode = '42501';
  end if;
  if coalesce((p ->> 'charge_fees')::boolean, false) and coalesce((p ->> 'cost')::numeric, 0) > 0
     and not (public.can_manage_fees() or public._is_director()) then
    raise exception 'Only the Director, School Admin or Bursar can add form costs to fee accounts' using errcode = '42501';
  end if;
  if v_id is not null then
    f := public._form_editable(v_id);
    if f.status in ('closed', 'cancelled') then raise exception 'This form is closed'; end if;
  end if;
  if v_id is null then
    insert into public.school_forms (school_id, created_by, created_by_name, title) values (v_school, auth.uid(), public._caller_name(), btrim(p ->> 'title'))
    returning id into v_id;
  end if;
  update public.school_forms set
    kind = coalesce(nullif(p ->> 'kind', ''), kind),
    title = left(btrim(p ->> 'title'), 200),
    body = nullif(btrim(coalesce(p ->> 'body', '')), ''),
    event_start = nullif(p ->> 'event_start', '')::timestamptz,
    event_end = nullif(p ->> 'event_end', '')::timestamptz,
    place = nullif(btrim(coalesce(p ->> 'place', '')), ''),
    cost = coalesce(nullif(p ->> 'cost', '')::numeric, 0),
    charge_fees = coalesce((p ->> 'charge_fees')::boolean, false),
    deadline = nullif(p ->> 'deadline', '')::timestamptz,
    audience = case when status = 'draft' then v_aud else audience end,   -- audience is fixed once sent
    questions = coalesce(p -> 'questions', '[]'::jsonb),
    need_signature = coalesce((p ->> 'need_signature')::boolean, true),
    allow_maybe = coalesce((p ->> 'allow_maybe')::boolean, false),
    ask_attending = coalesce((p ->> 'ask_attending')::boolean, false),
    channel = coalesce(nullif(p ->> 'channel', ''), 'app'),
    add_to_calendar = coalesce((p ->> 'add_to_calendar')::boolean, false)
   where id = v_id;
  return v_id;
end $$;

create or replace function public._form_link(p_base text, p_token text)
returns text language sql immutable
as $$ select case when coalesce(btrim(p_base), '') <> '' then rtrim(btrim(p_base), '/') || '/form/' || p_token end $$;

create or replace function public._form_message(f public.school_forms, p_name text, p_link text, p_reminder boolean)
returns text language sql stable
as $$
  select format('%s%s: %s%s%s. %s%s',
    case when p_reminder then 'Reminder - ' else '' end,
    (select school_name from public.schools where id = f.school_id),
    f.title,
    case when f.event_start is not null then ' on ' || to_char(f.event_start at time zone 'Africa/Nairobi', 'Dy DD Mon HH24:MI') else '' end,
    case when f.cost > 0 then ' (KES ' || to_char(f.cost, 'FM999,999,990') || ')' else '' end,
    case f.kind when 'rsvp' then 'Please tell us if you are coming' else format('Please reply for %s', coalesce(p_name, 'your child')) end,
    coalesce(case when f.deadline is not null then ' by ' || to_char(f.deadline at time zone 'Africa/Nairobi', 'Dy DD Mon') end, '')
    || coalesce(': ' || p_link, ' in the School360 app.'));
$$;

-- Send: work out who gets it, give each family a private reply link, notify by app / SMS.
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
           else true end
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

create or replace function public.close_form(p_id uuid, p_cancel boolean default false)
returns void language plpgsql security definer set search_path = public
as $$
declare f public.school_forms; r record;
begin
  f := public._form_editable(p_id);
  update public.school_forms set status = case when p_cancel then 'cancelled' else 'closed' end, closed_at = now() where id = f.id;
  if p_cancel and f.status = 'open' then
    for r in select adm_no from public.school_form_recipients where form_id = f.id loop
      perform public._notify(f.school_id, 'student', r.adm_no, 'Cancelled: ' || left(f.title, 100),
        format('%s has been cancelled. No reply is needed.', f.title), coalesce(public._caller_name(), 'School'));
      if f.channel in ('sms', 'both') then
        perform public._queue_sms(f.school_id, public._parent_phone(r.adm_no), format('%s has been cancelled. No reply is needed.', f.title), 'form-cancel:' || f.id);
      end if;
    end loop;
  end if;
end $$;

create or replace function public.reopen_form(p_id uuid, p_deadline timestamptz default null)
returns void language plpgsql security definer set search_path = public
as $$
declare f public.school_forms;
begin
  f := public._form_editable(p_id);
  if f.status <> 'closed' then raise exception 'Only a closed form can be reopened'; end if;
  update public.school_forms set status = 'open', closed_at = null, deadline = coalesce(p_deadline, deadline) where id = f.id;
end $$;

-- Remind everyone who has not replied.
create or replace function public.remind_form(p_id uuid, p_link_base text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare f public.school_forms; r record; v_n int := 0; v_sms int := 0; v_msg text;
begin
  f := public._form_editable(p_id);
  if f.status <> 'open' then raise exception 'The form is not open'; end if;
  for r in select fr.adm_no, fr.token, s.name from public.school_form_recipients fr join public.students s on s.adm_no = fr.adm_no
            where fr.form_id = f.id and not exists (select 1 from public.school_form_responses x where x.form_id = f.id and x.adm_no = fr.adm_no) loop
    v_msg := public._form_message(f, r.name, public._form_link(p_link_base, r.token), true);
    perform public._notify(f.school_id, 'student', r.adm_no, 'Reminder: ' || left(f.title, 110), v_msg, coalesce(public._caller_name(), 'School'));
    if f.channel in ('sms', 'both') and public._queue_sms(f.school_id, public._parent_phone(r.adm_no), v_msg, 'form-remind:' || f.id) then
      v_sms := v_sms + 1;
    end if;
    update public.school_form_recipients set reminders = reminders + 1 where form_id = f.id and adm_no = r.adm_no;
    v_n := v_n + 1;
  end loop;
  update public.school_forms set reminded_at = now() where id = f.id;
  return jsonb_build_object('reminded', v_n, 'sms', v_sms);
end $$;

-- Every response goes through here (app, private link, or a paper slip entered by staff).
create or replace function public._form_respond(p_form uuid, p_adm text, p_answer text, p_answers jsonb, p_attending int,
  p_signer text, p_relation text, p_signature text, p_note text, p_via text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare f public.school_forms; q jsonb; v_prev public.school_form_responses; v_term record; v_err text; v_charged boolean := false;
begin
  select * into f from public.school_forms where id = p_form for update;
  if f.id is null or not exists (select 1 from public.school_form_recipients where form_id = p_form and adm_no = p_adm) then
    raise exception 'This form was not sent to this student';
  end if;
  if f.status <> 'open' and p_via <> 'paper' then raise exception 'This form is closed. Please contact the school.'; end if;
  if f.deadline is not null and now() > f.deadline and p_via <> 'paper' then raise exception 'The reply deadline has passed. Please contact the school.'; end if;
  if p_answer not in ('yes', 'no', 'maybe') or (p_answer = 'maybe' and not f.allow_maybe) then raise exception 'Choose an answer'; end if;
  if f.need_signature and p_via <> 'paper' and length(btrim(coalesce(p_signer, ''))) < 3 then
    raise exception 'Type your full name to sign';
  end if;
  if p_answer = 'yes' then
    for q in select * from jsonb_array_elements(f.questions) loop
      if coalesce((q ->> 'required')::boolean, false) and coalesce(btrim(p_answers ->> (q ->> 'id')), '') = '' and p_via <> 'paper' then
        raise exception 'Please answer: %', q ->> 'label';
      end if;
    end loop;
  end if;
  select * into v_prev from public.school_form_responses where form_id = p_form and adm_no = p_adm;

  insert into public.school_form_responses (form_id, adm_no, answer, answers, attending, signer_name, signer_relation, signature, note, via, responded_by)
  values (p_form, p_adm, p_answer, coalesce(p_answers, '{}'::jsonb), case when f.ask_attending then p_attending end,
          nullif(btrim(p_signer), ''), nullif(btrim(p_relation), ''), left(p_signature, 20000), nullif(btrim(p_note), ''), p_via, auth.uid())
  on conflict (form_id, adm_no) do update set answer = excluded.answer, answers = excluded.answers, attending = excluded.attending,
    signer_name = excluded.signer_name, signer_relation = excluded.signer_relation,
    signature = coalesce(excluded.signature, school_form_responses.signature), note = excluded.note, via = excluded.via,
    responded_by = excluded.responded_by, updated_at = now();

  -- Cost goes on (or comes off) the fee account.
  if f.charge_fees and f.cost > 0 then
    begin
      select * into v_term from public._current_term(f.school_id);
      if p_answer = 'yes' and not coalesce(v_prev.charged, false) then
        perform public._apply_bill_change(f.school_id, p_adm, v_term.academic_year, v_term.term, f.cost, 'charge', left(f.title, 120), f.id);
        v_charged := true;
        update public.school_form_responses set charged = true, charge_error = null where form_id = p_form and adm_no = p_adm;
      elsif p_answer <> 'yes' and coalesce(v_prev.charged, false) then
        perform public._apply_bill_change(f.school_id, p_adm, v_term.academic_year, v_term.term, -f.cost, 'credit', 'Cancelled: ' || left(f.title, 110), f.id);
        update public.school_form_responses set charged = false, charge_error = null where form_id = p_form and adm_no = p_adm;
      end if;
    exception when others then
      v_err := sqlerrm;
      update public.school_form_responses set charge_error = left(v_err, 300) where form_id = p_form and adm_no = p_adm;
    end;
  end if;
  return jsonb_build_object('ok', true, 'answer', p_answer, 'charged', v_charged, 'charge_error', v_err);
end $$;

-- Parent / student in the app.
create or replace function public.respond_form(p_form uuid, p_answer text, p_answers jsonb default '{}'::jsonb, p_attending int default null,
  p_signer text default null, p_relation text default null, p_signature text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_adm text := public._caller_adm_no();
begin
  if v_adm is null then raise exception 'Sign in as a parent to reply' using errcode = '42501'; end if;
  return public._form_respond(p_form, v_adm, p_answer, p_answers, p_attending, p_signer, p_relation, p_signature, p_note, 'app');
end $$;

-- Staff: enter a paper slip that came back.
create or replace function public.record_paper_response(p_form uuid, p_adm text, p_answer text, p_signer text default null, p_note text default null, p_attending int default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare f public.school_forms;
begin
  select * into f from public.school_forms where id = p_form and school_id = public._staff_school();
  if f.id is null then raise exception 'Form not found'; end if;
  if not (public.can_message() or f.created_by = auth.uid()
          or exists (select 1 from public.students s where s.adm_no = p_adm and upper(btrim(s.class)) = upper(btrim(public._my_class())))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return public._form_respond(p_form, p_adm, p_answer, '{}'::jsonb, p_attending, p_signer, null, null,
                              coalesce(p_note, 'Paper slip entered by ' || coalesce(public._caller_name(), 'staff')), 'paper');
end $$;

-- The family's forms: open ones first, then the last 90 days.
create or replace function public.my_forms()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_adm text := public._caller_adm_no();
begin
  if v_adm is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', f.id, 'kind', f.kind, 'title', f.title, 'body', f.body, 'event_start', f.event_start, 'event_end', f.event_end,
             'place', f.place, 'cost', f.cost, 'charge_fees', f.charge_fees, 'deadline', f.deadline, 'questions', f.questions,
             'need_signature', f.need_signature, 'allow_maybe', f.allow_maybe, 'ask_attending', f.ask_attending, 'status', f.status,
             'sent_by', f.created_by_name, 'published_at', f.published_at,
             'can_reply', f.status = 'open' and (f.deadline is null or now() <= f.deadline),
             'response', (select to_jsonb(x) - 'signature' - 'responded_by' from public.school_form_responses x where x.form_id = f.id and x.adm_no = v_adm))
           order by (f.status = 'open') desc, f.published_at desc)
      from public.school_forms f join public.school_form_recipients r on r.form_id = f.id and r.adm_no = v_adm
     where f.status in ('open', 'closed', 'cancelled') and f.published_at > now() - interval '120 days'), '[]'::jsonb);
end $$;

-- Private reply link from SMS (no sign-in): the token identifies one family for one form.
create or replace function public.form_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare r public.school_form_recipients; f public.school_forms; v_name text;
begin
  select * into r from public.school_form_recipients where token = btrim(coalesce(p_token, ''));
  if r.form_id is null then raise exception 'This link is not valid'; end if;
  select * into f from public.school_forms where id = r.form_id;
  select name into v_name from public.students where adm_no = r.adm_no;
  return jsonb_build_object(
    'school', (select school_name from public.schools where id = f.school_id),
    'student', split_part(coalesce(v_name, ''), ' ', 1), 'class', r.class,
    'kind', f.kind, 'title', f.title, 'body', f.body, 'event_start', f.event_start, 'event_end', f.event_end, 'place', f.place,
    'cost', f.cost, 'charge_fees', f.charge_fees, 'deadline', f.deadline, 'questions', f.questions, 'need_signature', f.need_signature,
    'allow_maybe', f.allow_maybe, 'ask_attending', f.ask_attending, 'status', f.status,
    'can_reply', f.status = 'open' and (f.deadline is null or now() <= f.deadline),
    'response', (select jsonb_build_object('answer', x.answer, 'answers', x.answers, 'attending', x.attending, 'signer_name', x.signer_name,
                                           'responded_at', x.responded_at)
                   from public.school_form_responses x where x.form_id = f.id and x.adm_no = r.adm_no));
end $$;

create or replace function public.respond_by_token(p_token text, p_answer text, p_answers jsonb default '{}'::jsonb, p_attending int default null,
  p_signer text default null, p_relation text default null, p_signature text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare r public.school_form_recipients;
begin
  select * into r from public.school_form_recipients where token = btrim(coalesce(p_token, ''));
  if r.form_id is null then raise exception 'This link is not valid'; end if;
  return public._form_respond(r.form_id, r.adm_no, p_answer, p_answers, p_attending, p_signer, p_relation, p_signature, p_note, 'link');
end $$;

-- Staff: list of forms with reply counts.
create or replace function public.form_list()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_all boolean := public.can_message(); v_mine text := public._my_class();
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', f.id, 'kind', f.kind, 'title', f.title, 'status', f.status, 'deadline', f.deadline, 'event_start', f.event_start,
             'created_by_name', f.created_by_name, 'created_at', f.created_at, 'published_at', f.published_at, 'mine', f.created_by = auth.uid(),
             'recipients', (select count(*) from public.school_form_recipients r where r.form_id = f.id),
             'yes', (select count(*) from public.school_form_responses x where x.form_id = f.id and x.answer = 'yes'),
             'no', (select count(*) from public.school_form_responses x where x.form_id = f.id and x.answer = 'no'),
             'maybe', (select count(*) from public.school_form_responses x where x.form_id = f.id and x.answer = 'maybe'),
             'attending', (select coalesce(sum(x.attending), 0) from public.school_form_responses x where x.form_id = f.id and x.answer = 'yes'))
           order by (f.status = 'open') desc, coalesce(f.published_at, f.created_at) desc)
      from public.school_forms f
     where f.school_id = v_school
       and (v_all or f.created_by = auth.uid()
            or exists (select 1 from public.school_form_recipients r where r.form_id = f.id and upper(btrim(r.class)) = upper(btrim(v_mine))))
     limit 300), '[]'::jsonb);
end $$;

-- Staff: one form, every recipient and their reply, and totals by class.
create or replace function public.form_status(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare f public.school_forms; v_all boolean := public.can_message(); v_mine text := public._my_class();
begin
  select * into f from public.school_forms where id = p_id and school_id = public._staff_school();
  if f.id is null then raise exception 'Form not found'; end if;
  if not (v_all or f.created_by = auth.uid() or v_mine is not null) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'form', to_jsonb(f),
    'can_edit', v_all or f.created_by = auth.uid(),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'adm_no', r.adm_no, 'name', s.name, 'class', r.class, 'reminders', r.reminders,
               'answer', x.answer, 'answers', x.answers, 'attending', x.attending, 'signer_name', x.signer_name,
               'signer_relation', x.signer_relation, 'has_signature', x.signature is not null, 'note', x.note, 'via', x.via,
               'responded_at', x.responded_at, 'charged', x.charged, 'charge_error', x.charge_error)
             order by r.class, s.name)
        from public.school_form_recipients r join public.students s on s.adm_no = r.adm_no
        left join public.school_form_responses x on x.form_id = r.form_id and x.adm_no = r.adm_no
       where r.form_id = f.id and (v_all or f.created_by = auth.uid() or upper(btrim(r.class)) = upper(btrim(v_mine)))), '[]'::jsonb),
    'by_class', coalesce((
      select jsonb_agg(jsonb_build_object('class', class, 'sent', n, 'yes', y, 'no', no, 'maybe', m, 'pending', n - y - no - m, 'attending', att) order by class)
        from (select r.class, count(*) n, count(*) filter (where x.answer = 'yes') y, count(*) filter (where x.answer = 'no') no,
                     count(*) filter (where x.answer = 'maybe') m, coalesce(sum(x.attending) filter (where x.answer = 'yes'), 0) att
                from public.school_form_recipients r left join public.school_form_responses x on x.form_id = r.form_id and x.adm_no = r.adm_no
               where r.form_id = f.id and (v_all or f.created_by = auth.uid() or upper(btrim(r.class)) = upper(btrim(v_mine)))
               group by r.class) c), '[]'::jsonb));
end $$;

-- Staff: a signature drawing (kept out of the big list).
create or replace function public.form_signature(p_id uuid, p_adm text)
returns text language sql stable security definer set search_path = public
as $$
  select x.signature from public.school_form_responses x join public.school_forms f on f.id = x.form_id
   where x.form_id = p_id and x.adm_no = p_adm and f.school_id = public._staff_school();
$$;

-- Staff: a student's signed forms (their file).
create or replace function public.student_forms(p_adm text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('form_id', f.id, 'title', f.title, 'kind', f.kind, 'answer', x.answer,
           'signer_name', x.signer_name, 'via', x.via, 'responded_at', x.responded_at) order by x.responded_at desc), '[]'::jsonb)
    from public.school_form_responses x join public.school_forms f on f.id = x.form_id
   where x.adm_no = p_adm and f.school_id = public._staff_school();
$$;

-- staff_tools: campuses + forms ---------------------------------------------------------------------
create or replace function public.staff_tools()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); t jsonb := public._caller_teacher();
begin
  if v_school is null then return jsonb_build_object('staff', false); end if;
  return jsonb_build_object(
    'staff', true,
    'school_id', v_school,
    'school_name', (select school_name from public.schools where id = v_school),
    'home_school_id', public._home_school(),
    'campuses', (select count(*) from public.campus_access where user_id = auth.uid() and school_id <> public._home_school()),
    'can_add_campus', public._home_is_director(),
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
    'can_see_brief', public._is_director() or public.can_view_insights() or public.can_approve_finance(),
    'can_use_ai', t is not null or public.can_view_insights(),
    'has_bus_duty', exists (select 1 from public.trips tr
                             where tr.school_id = v_school and tr.trip_date = (now() at time zone public._school_tz(v_school))::date
                               and tr.status <> 'cancelled' and public._can_mark_trip(tr.id)),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

-- Grants ----------------------------------------------------------------------------------------------
revoke all on function public._form_respond(uuid, text, text, jsonb, int, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public._form_editable(uuid) from public, anon, authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_home_school', '_home_is_director', 'my_campuses', 'switch_campus',
                                'create_campus', 'campus_link_code', 'link_campus', 'leave_campus', 'group_overview',
                                '_can_send_form', 'save_form', 'publish_form', 'close_form', 'reopen_form', 'remind_form', 'respond_form',
                                'record_paper_response', 'my_forms', 'form_list', 'form_status', 'form_signature', 'student_forms', 'staff_tools') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  -- used by row security everywhere: keep existing grants, just make sure staff have them
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname in ('_staff_school', '_has_role') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  -- the private SMS link works without signing in
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname in ('form_by_token', 'respond_by_token') loop
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;
