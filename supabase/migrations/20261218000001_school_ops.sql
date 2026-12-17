-- School operations: attendance alerts, bulk messaging (app + SMS), exams
-- (marks entry, analysis, merit lists, report cards, results to parents) and
-- boarding (dorms, beds, roll call, exeats / leave-out, sick bay, pocket money).
--
-- Needs 20261217000004_bursar.sql (sms_outbox, _queue_sms, _parent_phone,
-- _norm_phone, _caller_name, student_finance, verify codes).
-- Safe to re-run.

-- 0. Roles and helpers -------------------------------------------------------------------

-- Office / leadership roles that may message parents and staff.
create or replace function public.can_message()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Secretary', 'Principal', 'Deputy Principal', 'Academic Dean']); $$;

create or replace function public.can_manage_exams()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Academic Dean',
                                    'DeanAcademic', 'Exam Officer', 'Director of Studies']); $$;

create or replace function public.can_manage_boarding()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Boarding Master',
                                    'Boarding Mistress', 'Matron', 'Patron']); $$;

create or replace function public.can_sickbay()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Nurse', 'Matron',
                                    'Boarding Master', 'Boarding Mistress']); $$;

-- The signed-in teacher's row as json (tolerant of optional columns).
create or replace function public._caller_teacher()
returns jsonb language sql stable security definer set search_path = public
as $$
  select to_jsonb(t) from public.teachers t
   where t.tsc_number = public._caller_tsc() and t.school_id = public._staff_school() limit 1;
$$;

-- The class the caller is class teacher of, spelled as in students.class.
create or replace function public._my_class()
returns text language sql stable security definer set search_path = public
as $$
  select coalesce((select s.class from public.students s
                    where s.school_id = public._staff_school()
                      and upper(btrim(s.class)) = upper(btrim(public._caller_teacher() ->> 'class_teacher')) limit 1),
                  nullif(btrim(public._caller_teacher() ->> 'class_teacher'), ''));
$$;

create or replace function public._teacher_phone(t jsonb)
returns text language sql immutable
as $$ select public._norm_phone(coalesce(t ->> 'phone', t ->> 'phone_number', t ->> 'phone_no', t ->> 'mobile', t ->> 'contact')); $$;

-- Office staff may now also be boarding / health staff (non-teaching).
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
  if p_role not in ('School Admin', 'Bursar', 'Accounts Clerk', 'Secretary', 'Transport Manager',
                    'Boarding Master', 'Boarding Mistress', 'Matron', 'Nurse') then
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

-- What the signed-in staff member may open (drives menus).
create or replace function public.staff_tools()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); t jsonb := public._caller_teacher();
begin
  if v_school is null then return jsonb_build_object('staff', false); end if;
  return jsonb_build_object(
    'staff', true,
    'school_id', v_school,
    'can_message', public.can_message(),
    'class_teacher_of', public._my_class(),
    'can_manage_exams', public.can_manage_exams(),
    'can_enter_marks', t is not null or public.can_manage_exams(),
    'can_manage_boarding', public.can_manage_boarding(),
    'can_rollcall', true,
    'can_sickbay', public.can_sickbay(),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

-- In-app notice. Types used by the apps: 'student' (adm_no), 'class' (class name),
-- 'class_teacher' (class name, or null = all staff), 'all'.
create or replace function public._notify(p_school uuid, p_type text, p_rid text, p_title text, p_body text, p_from text)
returns void language sql security definer set search_path = public
as $$
  insert into public.notifications (title, content, recipient_type, recipient_id, school_id, created_by, created_at)
  values (left(p_title, 200), p_body, p_type, p_rid, p_school, coalesce(p_from, 'School'), now());
$$;

create or replace function public._fill_msg(p_text text, p_name text, p_adm text, p_class text, p_school text)
returns text language sql immutable
as $$
  select replace(replace(replace(replace(replace(coalesce(p_text, ''),
         '{name}', coalesce(p_name, '')), '{first}', coalesce(split_part(p_name, ' ', 1), '')),
         '{adm}', coalesce(p_adm, '')), '{class}', coalesce(p_class, '')), '{school}', coalesce(p_school, ''));
$$;

-- 1. Communication settings ------------------------------------------------------------------
create table if not exists public.comm_settings (
  school_id            uuid primary key references public.schools(id) on delete cascade,
  attendance_alerts    boolean not null default true,
  alert_statuses       text[]  not null default array['absent'],
  alert_channel        text    not null default 'app' check (alert_channel in ('app', 'sms', 'both')),
  alert_correction     boolean not null default true,     -- tell parents when an absence is corrected
  chronic_threshold    int     not null default 3 check (chronic_threshold between 0 and 30),
  chronic_days         int     not null default 14 check (chronic_days between 3 and 90),
  results_channel      text    not null default 'app' check (results_channel in ('app', 'sms', 'both')),
  boarding_alert_parent boolean not null default false,   -- SMS parent when a boarder is missing at roll call
  sms_signature        text,
  updated_at           timestamptz not null default now()
);

create table if not exists public.attendance_alerts (
  id        bigserial primary key,
  school_id uuid not null references public.schools(id) on delete cascade,
  adm_no    text not null,
  day       date not null,
  kind      text not null,             -- absent | late | correction | chronic
  session   text,
  channel   text,
  sms       boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists attendance_alerts_once on public.attendance_alerts (school_id, adm_no, day, kind);

create table if not exists public.messages (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  title         text not null,
  body          text not null,
  category      text not null default 'general' check (category in ('general', 'urgent', 'event', 'academic', 'fees', 'transport', 'boarding')),
  channel       text not null default 'app' check (channel in ('app', 'sms', 'both')),
  audience      jsonb not null default '{}'::jsonb,
  audience_label text,
  scheduled_for timestamptz,
  status        text not null default 'scheduled' check (status in ('scheduled', 'sent', 'cancelled')),
  recipients    int,
  sms_queued    int,
  sent_at       timestamptz,
  created_by    uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at    timestamptz not null default now()
);
create index if not exists messages_school_idx on public.messages (school_id, created_at desc);

create table if not exists public.message_templates (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  title      text not null,
  body       text not null,
  created_at timestamptz not null default now()
);

-- 2. Exams ----------------------------------------------------------------------------------
create table if not exists public.grading_scales (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  kind       text not null default 'points' check (kind in ('points', 'cbc')),
  bands      jsonb not null,           -- [{min, grade, points, remark}] highest first
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.exams (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null,
  kind          text not null default 'endterm' check (kind in ('opener', 'cat', 'midterm', 'endterm', 'mock', 'assessment', 'other')),
  academic_year text,
  term          text,
  classes       text[] not null default '{}',
  subjects      text[],                       -- null = any subject
  out_of        numeric not null default 100 check (out_of > 0),
  best_of       int check (best_of is null or best_of between 1 and 20),
  scale_id      uuid references public.grading_scales(id) on delete set null,
  status        text not null default 'entry' check (status in ('draft', 'entry', 'closed', 'published')),
  starts_on     date,
  notes         text,
  created_by    uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at    timestamptz not null default now(),
  published_at  timestamptz
);
create index if not exists exams_school_idx on public.exams (school_id, created_at desc);

create table if not exists public.exam_marks (
  exam_id    uuid not null references public.exams(id) on delete cascade,
  school_id  uuid not null,
  adm_no     text not null,
  subject    text not null,
  score      numeric,
  absent     boolean not null default false,
  entered_by text,
  entered_at timestamptz not null default now(),
  primary key (exam_id, adm_no, subject)
);
create index if not exists exam_marks_adm_idx on public.exam_marks (adm_no);

create table if not exists public.exam_comments (
  exam_id           uuid not null references public.exams(id) on delete cascade,
  adm_no            text not null,
  class_teacher     text,
  principal         text,
  updated_at        timestamptz not null default now(),
  primary key (exam_id, adm_no)
);

-- 3. Boarding --------------------------------------------------------------------------------
create table if not exists public.dormitories (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  gender      text not null default 'mixed' check (gender in ('boys', 'girls', 'mixed')),
  capacity    int not null default 0 check (capacity >= 0),
  patron      text,                  -- name of the patron / matron
  patron_phone text,
  notes       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.boarders (
  adm_no     text primary key,
  school_id  uuid not null references public.schools(id) on delete cascade,
  dorm_id    uuid references public.dormitories(id) on delete set null,
  bed_no     text,
  house      text,
  since      date not null default current_date,
  notes      text,
  updated_at timestamptz not null default now()
);
create index if not exists boarders_dorm_idx on public.boarders (dorm_id);

create table if not exists public.rollcalls (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  dorm_id    uuid not null references public.dormitories(id) on delete cascade,
  day        date not null,
  session    text not null check (session in ('morning', 'evening', 'night')),
  taken_by_name text,
  taken_at   timestamptz not null default now(),
  present    int not null default 0,
  missing    int not null default 0,
  unique (dorm_id, day, session)
);
create table if not exists public.rollcall_marks (
  rollcall_id uuid not null references public.rollcalls(id) on delete cascade,
  adm_no      text not null,
  status      text not null check (status in ('present', 'absent', 'exeat', 'sick_bay', 'excused')),
  note        text,
  primary key (rollcall_id, adm_no)
);

create table if not exists public.exeats (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  pass_no       text not null,
  adm_no        text not null,
  kind          text not null default 'exeat' check (kind in ('exeat', 'half_term', 'medical', 'emergency', 'visiting', 'closing', 'suspension', 'other')),
  reason        text not null,
  leave_at      timestamptz not null,
  due_back      timestamptz,
  picked_by     text,
  picked_phone  text,
  picked_relation text,
  picked_id_no  text,
  status        text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'cancelled', 'out', 'returned')),
  requested_by_name text,
  requested_by_parent boolean not null default false,
  decided_by_name text,
  decided_at    timestamptz,
  decision_note text,
  out_at        timestamptz,
  out_by_name   text,
  in_at         timestamptz,
  in_by_name    text,
  late          boolean not null default false,
  verify_code   text not null default upper(substr(md5(gen_random_uuid()::text), 1, 10)),
  created_at    timestamptz not null default now()
);
create index if not exists exeats_school_idx on public.exeats (school_id, status, leave_at desc);
create index if not exists exeats_adm_idx on public.exeats (adm_no);

create table if not exists public.sickbay_visits (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  adm_no       text not null,
  visited_at   timestamptz not null default now(),
  complaint    text not null,
  temperature  numeric,
  diagnosis    text,
  treatment    text,
  action       text not null default 'returned_to_class'
                 check (action in ('returned_to_class', 'rest_in_dorm', 'admitted', 'sent_home', 'referred')),
  discharged_at timestamptz,
  attended_by_name text,
  parent_notified boolean not null default false,
  confidential boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists sickbay_school_idx on public.sickbay_visits (school_id, visited_at desc);

create table if not exists public.pocket_money (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  adm_no     text not null,
  kind       text not null check (kind in ('deposit', 'withdrawal')),
  amount     numeric not null check (amount > 0),
  method     text,
  reference  text,
  note       text,
  balance_after numeric not null,
  by_name    text,
  created_at timestamptz not null default now()
);
create index if not exists pocket_money_adm_idx on public.pocket_money (school_id, adm_no, created_at desc);

-- 4. RLS ---------------------------------------------------------------------------------------
do $$
declare v_tbl text;
begin
  -- Staff read; writes only through functions.
  foreach v_tbl in array array['attendance_alerts', 'messages', 'exam_marks', 'rollcalls',
                               'exeats', 'sickbay_visits', 'pocket_money'] loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v_tbl);
    execute format('grant select on public.%I to authenticated', v_tbl);
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school()))$f$, v_tbl);
  end loop;
  -- exam_comments has no school_id: follow its exam.
  alter table public.exam_comments enable row level security;
  revoke all on public.exam_comments from anon;
  revoke insert, update, delete, truncate on public.exam_comments from authenticated;
  grant select on public.exam_comments to authenticated;
  drop policy if exists exam_comments_staff_read on public.exam_comments;
  create policy exam_comments_staff_read on public.exam_comments for select to authenticated
    using (exists (select 1 from public.exams x where x.id = exam_id and x.school_id = (select public._staff_school())));
  -- rollcall_marks has no school_id: follow its roll call.
  alter table public.rollcall_marks enable row level security;
  revoke all on public.rollcall_marks from anon;
  revoke insert, update, delete, truncate on public.rollcall_marks from authenticated;
  grant select on public.rollcall_marks to authenticated;
  drop policy if exists rollcall_marks_staff_read on public.rollcall_marks;
  create policy rollcall_marks_staff_read on public.rollcall_marks for select to authenticated
    using (exists (select 1 from public.rollcalls r where r.id = rollcall_id and r.school_id = (select public._staff_school())));

  -- Setup tables edited directly by the right role.
  foreach v_tbl in array array['comm_settings', 'message_templates'] loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', v_tbl);
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format('drop policy if exists %1$s_manage on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school()))$f$, v_tbl);
    execute format($f$create policy %1$s_manage on public.%1$I for all to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_message()))
                     with check (school_id = (select public._staff_school()) and (select public.can_message()))$f$, v_tbl);
  end loop;
  foreach v_tbl in array array['grading_scales', 'exams'] loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', v_tbl);
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format('drop policy if exists %1$s_manage on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school()))$f$, v_tbl);
    execute format($f$create policy %1$s_manage on public.%1$I for all to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_manage_exams()))
                     with check (school_id = (select public._staff_school()) and (select public.can_manage_exams()))$f$, v_tbl);
  end loop;
  foreach v_tbl in array array['dormitories', 'boarders'] loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', v_tbl);
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format('drop policy if exists %1$s_manage on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school()))$f$, v_tbl);
    execute format($f$create policy %1$s_manage on public.%1$I for all to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_manage_boarding()))
                     with check (school_id = (select public._staff_school()) and (select public.can_manage_boarding()))$f$, v_tbl);
  end loop;
end $$;

-- Boarders are billed as boarders: keep student_finance in step.
create or replace function public._boarders_sync()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.student_finance set boarding = 'day', updated_at = now() where adm_no = old.adm_no;
    return old;
  end if;
  insert into public.student_finance (adm_no, school_id, boarding) values (new.adm_no, new.school_id, 'boarder')
  on conflict (adm_no) do update set boarding = 'boarder', updated_at = now();
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists boarders_sync on public.boarders;
create trigger boarders_sync before insert or update or delete on public.boarders
  for each row execute function public._boarders_sync();
revoke all on function public._boarders_sync() from public, anon, authenticated;

-- 5. Attendance alerts (never blocks saving attendance) -----------------------------------------
create or replace function public._attendance_alert_trg()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  j jsonb := to_jsonb(new);
  v_status text := lower(coalesce(j ->> 'status', ''));
  v_old text := case when tg_op = 'UPDATE' then lower(coalesce(to_jsonb(old) ->> 'status', '')) else '' end;
  v_day date;
  v_session text := j ->> 'session';
  v_adm text := j ->> 'adm_no';
  v_school uuid;
  s public.comm_settings;
  st record;
  v_id bigint;
  v_msg text;
  v_sms boolean := false;
  v_count int;
begin
  begin
    v_day := coalesce(nullif(j ->> 'date', '')::date, current_date);
    select adm_no, name, class, school_id into st from public.students where adm_no = v_adm;
    v_school := coalesce(nullif(j ->> 'school_id', '')::uuid, st.school_id);
    if v_school is null or v_status = v_old then return null; end if;
    select * into s from public.comm_settings where school_id = v_school;
    if s.school_id is null then
      s.attendance_alerts := true; s.alert_statuses := array['absent']; s.alert_channel := 'app';
      s.alert_correction := true; s.chronic_threshold := 3; s.chronic_days := 14;
    end if;
    if not s.attendance_alerts then return null; end if;

    if v_status = any (s.alert_statuses) then
      insert into public.attendance_alerts (school_id, adm_no, day, kind, session, channel)
      values (v_school, v_adm, v_day, v_status, v_session, s.alert_channel)
      on conflict do nothing returning id into v_id;
      if v_id is not null then
        v_msg := format('%s was marked %s%s on %s.%s', coalesce(st.name, v_adm), upper(v_status),
                        case when v_session is not null then ' (' || lower(v_session) || ' session)' else '' end,
                        to_char(v_day, 'Dy DD Mon'),
                        case when v_status = 'absent' then ' If you did not expect this, please contact the school.' else '' end)
                 || coalesce(' ' || s.sms_signature, '');
        if s.alert_channel in ('app', 'both') then
          perform public._notify(v_school, 'student', v_adm, case when v_status = 'absent' then 'Absent from school' else 'Arrived late' end, v_msg, 'Attendance');
        end if;
        if s.alert_channel in ('sms', 'both') then
          v_sms := public._queue_sms(v_school, public._parent_phone(v_adm), v_msg, 'attendance:' || v_id);
          update public.attendance_alerts set sms = v_sms where id = v_id;
        end if;
      end if;
    elsif v_status in ('present', 'excused') and s.alert_correction
          and exists (select 1 from public.attendance_alerts where school_id = v_school and adm_no = v_adm and day = v_day and kind = 'absent') then
      insert into public.attendance_alerts (school_id, adm_no, day, kind, session, channel)
      values (v_school, v_adm, v_day, 'correction', v_session, s.alert_channel)
      on conflict do nothing returning id into v_id;
      if v_id is not null then
        v_msg := format('Correction: %s is %s at school on %s. Sorry for the earlier absence alert.',
                        coalesce(st.name, v_adm), case when v_status = 'excused' then 'excused' else 'present' end, to_char(v_day, 'Dy DD Mon'));
        perform public._notify(v_school, 'student', v_adm, 'Attendance corrected', v_msg, 'Attendance');
        if s.alert_channel in ('sms', 'both') then
          perform public._queue_sms(v_school, public._parent_phone(v_adm), v_msg, 'attendance:' || v_id);
        end if;
      end if;
    end if;

    -- Repeated absence: tell the class teacher once a week.
    if v_status = 'absent' and s.chronic_threshold > 0 then
      select count(distinct a.date) into v_count from public.attendance a
       where a.adm_no = v_adm and lower(a.status) = 'absent' and a.date > v_day - s.chronic_days and a.date <= v_day;
      if v_count >= s.chronic_threshold
         and not exists (select 1 from public.attendance_alerts where school_id = v_school and adm_no = v_adm
                           and kind = 'chronic' and day > v_day - 7) then
        insert into public.attendance_alerts (school_id, adm_no, day, kind) values (v_school, v_adm, v_day, 'chronic') on conflict do nothing;
        perform public._notify(v_school, 'class_teacher', st.class, 'Repeated absence',
          format('%s (%s, %s) has been absent on %s of the last %s days. Please follow up with the family.',
                 coalesce(st.name, v_adm), v_adm, coalesce(st.class, ''), v_count, s.chronic_days), 'Attendance');
      end if;
    end if;
  exception when others then
    raise warning 'attendance alert skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public._attendance_alert_trg() from public, anon, authenticated;
drop trigger if exists attendance_alerts_notify on public.attendance;
create trigger attendance_alerts_notify after insert or update of status on public.attendance
  for each row execute function public._attendance_alert_trg();

-- Today's attendance at a glance (for the office and the Director).
create or replace function public.attendance_alert_summary(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_day date := coalesce(p_day, (now() at time zone 'Africa/Nairobi')::date);
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'day', v_day,
    'absent', coalesce((select jsonb_agg(jsonb_build_object('adm_no', a.adm_no, 'name', s.name, 'class', s.class, 'kind', a.kind,
                         'session', a.session, 'sms', a.sms, 'at', a.created_at) order by s.class, s.name)
                        from public.attendance_alerts a join public.students s on s.adm_no = a.adm_no
                       where a.school_id = v_school and a.day = v_day and a.kind in ('absent', 'late')), '[]'::jsonb),
    'chronic', coalesce((select jsonb_agg(jsonb_build_object('adm_no', a.adm_no, 'name', s.name, 'class', s.class, 'day', a.day) order by a.day desc)
                         from public.attendance_alerts a join public.students s on s.adm_no = a.adm_no
                        where a.school_id = v_school and a.kind = 'chronic' and a.day > v_day - 14), '[]'::jsonb),
    'marked_classes', coalesce((select jsonb_agg(distinct s.class) from public.attendance a join public.students s on s.adm_no = a.adm_no
                                where s.school_id = v_school and a.date = v_day), '[]'::jsonb),
    'all_classes', coalesce((select jsonb_agg(distinct class) from public.students where school_id = v_school and class is not null), '[]'::jsonb));
end $$;

-- 6. Bulk messaging -------------------------------------------------------------------------------
-- Audience json: { target: 'parents' | 'staff',
--   classes: [..], boarding: 'day'|'boarder', route_id, dorm_id, adm_nos: [..],
--   min_balance: n, absent_on: 'YYYY-MM-DD' }
create or replace function public._audience_students(p_school uuid, a jsonb)
returns table (adm_no text, name text, class text, phone text)
language sql stable security definer set search_path = public
as $$
  select s.adm_no, s.name, s.class, public._parent_phone(s.adm_no)
    from public.students s
   where s.school_id = p_school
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

create or replace function public._audience_staff(p_school uuid)
returns table (tsc text, name text, phone text)
language sql stable security definer set search_path = public
as $$
  select t.tsc_number::text, t.name, public._teacher_phone(to_jsonb(t)) from public.teachers t where t.school_id = p_school;
$$;

-- May the caller send to this audience? Leadership: anyone. Class teacher: their class's parents.
create or replace function public._may_message(p_audience jsonb)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_class text := public._my_class();
begin
  if public.can_message() then return true; end if;
  return v_class is not null and coalesce(p_audience ->> 'target', 'parents') = 'parents'
     and jsonb_typeof(p_audience -> 'classes') = 'array' and jsonb_array_length(p_audience -> 'classes') = 1
     and p_audience -> 'classes' ->> 0 = v_class;
end $$;

create or replace function public.preview_audience(p_audience jsonb)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public._may_message(p_audience) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(p_audience ->> 'target', 'parents') = 'staff' then
    return (select jsonb_build_object('count', count(*), 'with_phone', count(phone), 'phones', count(distinct phone),
                   'sample', (array_agg(jsonb_build_object('name', name) order by name))[1])
              from public._audience_staff(v_school));
  end if;
  return (select jsonb_build_object('count', count(*), 'with_phone', count(phone), 'phones', count(distinct phone),
                 'classes', count(distinct class),
                 'sample', (array_agg(jsonb_build_object('name', name, 'adm_no', adm_no, 'class', class) order by name))[1])
            from public._audience_students(v_school, p_audience));
end $$;

create or replace function public._deliver_message(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  m public.messages; r record; v_n int := 0; v_sms int := 0; v_school_name text; v_text text; v_personal boolean;
  v_phones text[] := '{}';
begin
  select * into m from public.messages where id = p_id for update;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if m.status <> 'scheduled' then return jsonb_build_object('status', m.status); end if;
  select school_name into v_school_name from public.schools where id = m.school_id;
  v_personal := m.body ~ '\{(name|first|adm|class)\}';
  if coalesce(m.audience ->> 'target', 'parents') = 'staff' then
    if m.channel in ('app', 'both') then
      perform public._notify(m.school_id, 'class_teacher', null, m.title, public._fill_msg(m.body, null, null, null, v_school_name), m.created_by_name);
    end if;
    for r in select * from public._audience_staff(m.school_id) loop
      v_n := v_n + 1;
      if m.channel in ('sms', 'both') and r.phone is not null and not (r.phone = any (v_phones)) then
        if public._queue_sms(m.school_id, r.phone, public._fill_msg(m.body, r.name, null, null, v_school_name), 'message:' || m.id) then
          v_sms := v_sms + 1; v_phones := v_phones || r.phone;
        end if;
      end if;
    end loop;
  else
    for r in select * from public._audience_students(m.school_id, m.audience) loop
      v_text := public._fill_msg(m.body, r.name, r.adm_no, r.class, v_school_name);
      if m.channel in ('app', 'both') then
        perform public._notify(m.school_id, 'student', r.adm_no, m.title, v_text, m.created_by_name);
      end if;
      -- One SMS per phone unless the text is personal (siblings share a parent).
      if m.channel in ('sms', 'both') and r.phone is not null and (v_personal or not (r.phone = any (v_phones))) then
        if public._queue_sms(m.school_id, r.phone, v_text, 'message:' || m.id) then
          v_sms := v_sms + 1; v_phones := v_phones || r.phone;
        end if;
      end if;
      v_n := v_n + 1;
    end loop;
  end if;
  update public.messages set status = 'sent', recipients = v_n, sms_queued = v_sms, sent_at = now() where id = p_id;
  return jsonb_build_object('status', 'sent', 'recipients', v_n, 'sms_queued', v_sms);
end $$;

create or replace function public.send_message(p_title text, p_body text, p_channel text, p_audience jsonb,
                                               p_scheduled_for timestamptz default null, p_category text default 'general',
                                               p_audience_label text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid;
begin
  if v_school is null or not public._may_message(coalesce(p_audience, '{}'::jsonb)) then
    raise exception 'You can only message your own class''s parents' using errcode = '42501';
  end if;
  if coalesce(btrim(p_title), '') = '' or coalesce(length(btrim(p_body)), 0) < 5 then raise exception 'Write a title and message'; end if;
  if p_channel not in ('app', 'sms', 'both') then raise exception 'Choose how to send it'; end if;
  insert into public.messages (school_id, title, body, category, channel, audience, audience_label, scheduled_for, created_by, created_by_name)
  values (v_school, btrim(p_title), btrim(p_body), coalesce(p_category, 'general'), p_channel, coalesce(p_audience, '{}'::jsonb),
          p_audience_label, p_scheduled_for, auth.uid(), public._caller_name())
  returning id into v_id;
  if p_scheduled_for is null or p_scheduled_for <= now() then
    return public._deliver_message(v_id) || jsonb_build_object('id', v_id);
  end if;
  return jsonb_build_object('id', v_id, 'status', 'scheduled');
end $$;

create or replace function public.cancel_message(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.messages set status = 'cancelled'
   where id = p_id and school_id = public._staff_school() and status = 'scheduled'
     and (created_by = auth.uid() or public.can_message());
  if not found then raise exception 'Message not found or already sent'; end if;
end $$;

create or replace function public._process_due_messages(p_school uuid)
returns int language plpgsql security definer set search_path = public
as $$
declare r record; n int := 0;
begin
  for r in select id from public.messages where status = 'scheduled' and scheduled_for <= now()
             and (p_school is null or school_id = p_school) loop
    perform public._deliver_message(r.id); n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.process_due_messages()
returns int language sql security definer set search_path = public
as $$ select case when public._staff_school() is null then 0 else public._process_due_messages(public._staff_school()) end; $$;

-- 7. Exams ------------------------------------------------------------------------------------------
create or replace function public._kcse_bands()
returns jsonb language sql immutable
as $$ select '[{"min":80,"grade":"A","points":12,"remark":"Excellent"},{"min":75,"grade":"A-","points":11,"remark":"Very good"},
  {"min":70,"grade":"B+","points":10,"remark":"Very good"},{"min":65,"grade":"B","points":9,"remark":"Good"},
  {"min":60,"grade":"B-","points":8,"remark":"Good"},{"min":55,"grade":"C+","points":7,"remark":"Fair"},
  {"min":50,"grade":"C","points":6,"remark":"Fair"},{"min":45,"grade":"C-","points":5,"remark":"Average"},
  {"min":40,"grade":"D+","points":4,"remark":"Below average"},{"min":35,"grade":"D","points":3,"remark":"Weak"},
  {"min":30,"grade":"D-","points":2,"remark":"Weak"},{"min":0,"grade":"E","points":1,"remark":"Poor"}]'::jsonb; $$;

create or replace function public._cbc_bands()
returns jsonb language sql immutable
as $$ select '[{"min":80,"grade":"EE","points":4,"remark":"Exceeding expectations"},
  {"min":50,"grade":"ME","points":3,"remark":"Meeting expectations"},
  {"min":30,"grade":"AE","points":2,"remark":"Approaching expectations"},
  {"min":0,"grade":"BE","points":1,"remark":"Below expectations"}]'::jsonb; $$;

-- Every school gets both scales; KCSE is the default.
insert into public.grading_scales (school_id, name, kind, bands, is_default)
select s.id, 'KCSE (8-4-4)', 'points', public._kcse_bands(), true from public.schools s
 where not exists (select 1 from public.grading_scales g where g.school_id = s.id and g.name = 'KCSE (8-4-4)');
insert into public.grading_scales (school_id, name, kind, bands, is_default)
select s.id, 'CBC rubric (EE/ME/AE/BE)', 'cbc', public._cbc_bands(), false from public.schools s
 where not exists (select 1 from public.grading_scales g where g.school_id = s.id and g.name = 'CBC rubric (EE/ME/AE/BE)');

create or replace function public._band(p_bands jsonb, p_pct numeric)
returns jsonb language sql immutable
as $$
  select b from jsonb_array_elements(p_bands) b
   where p_pct >= (b ->> 'min')::numeric order by (b ->> 'min')::numeric desc limit 1;
$$;
-- Grade for an average of points (e.g. mean grade from mean points).
create or replace function public._band_for_points(p_bands jsonb, p_points numeric)
returns jsonb language sql immutable
as $$
  select b from jsonb_array_elements(p_bands) b
   where (b ->> 'points')::numeric <= round(p_points) order by (b ->> 'points')::numeric desc limit 1;
$$;

create or replace function public._exam_scale(p_exam public.exams)
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('name', name, 'kind', kind, 'bands', bands) from public.grading_scales where id = p_exam.scale_id),
    (select jsonb_build_object('name', name, 'kind', kind, 'bands', bands) from public.grading_scales
      where school_id = p_exam.school_id order by is_default desc, created_at limit 1),
    jsonb_build_object('name', 'KCSE (8-4-4)', 'kind', 'points', 'bands', public._kcse_bands()));
$$;

-- Subject teacher for a class (from the generated timetable).
create or replace function public._subject_teacher(p_school uuid, p_class text, p_subject text)
returns text language sql stable security definer set search_path = public
as $$
  select t.name from public.timetable x join public.teachers t on t.id = x.teacher_id
   where t.school_id = p_school and x.class_name = p_class and lower(x.subject) = lower(p_subject)
   group by t.name order by count(*) desc limit 1;
$$;

create or replace function public.exam_entry_sheet(p_exam uuid, p_class text, p_subject text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare e public.exams;
begin
  select * into e from public.exams where id = p_exam and school_id = public._staff_school();
  if not found then raise exception 'Exam not found'; end if;
  return jsonb_build_object(
    'exam', to_jsonb(e),
    'teacher', public._subject_teacher(e.school_id, p_class, p_subject),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'score', m.score, 'absent', coalesce(m.absent, false),
                         'entered_by', m.entered_by, 'entered_at', m.entered_at) order by s.name)
                        from public.students s
                        left join public.exam_marks m on m.exam_id = e.id and m.adm_no = s.adm_no and m.subject = p_subject
                       where s.school_id = e.school_id and s.class = p_class), '[]'::jsonb));
end $$;

create or replace function public.save_marks(p_exam uuid, p_subject text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare e public.exams; r jsonb; v_score numeric; n int := 0; v_by text := public._caller_name();
begin
  select * into e from public.exams where id = p_exam and school_id = public._staff_school();
  if not found then raise exception 'Exam not found'; end if;
  if public._caller_teacher() is null and not public.can_manage_exams() then
    raise exception 'Only teachers can enter marks' using errcode = '42501';
  end if;
  if e.status <> 'entry' and not public.can_manage_exams() then
    raise exception 'Marks entry for this exam is closed';
  end if;
  if e.status = 'published' then raise exception 'This exam is published. Unpublish it to change marks.'; end if;
  if coalesce(btrim(p_subject), '') = '' then raise exception 'Choose the subject'; end if;
  if e.subjects is not null and not (p_subject = any (e.subjects)) then raise exception '% is not in this exam', p_subject; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if not exists (select 1 from public.students where adm_no = r ->> 'adm_no' and school_id = e.school_id
                     and (cardinality(e.classes) = 0 or class = any (e.classes))) then
      raise exception 'Student % is not in this exam', r ->> 'adm_no';
    end if;
    v_score := nullif(r ->> 'score', '')::numeric;
    if v_score is not null and (v_score < 0 or v_score > e.out_of) then
      raise exception 'Mark % for % is outside 0–%', v_score, r ->> 'adm_no', e.out_of;
    end if;
    if v_score is null and not coalesce((r ->> 'absent')::boolean, false) then
      delete from public.exam_marks where exam_id = e.id and adm_no = r ->> 'adm_no' and subject = p_subject;
    else
      insert into public.exam_marks (exam_id, school_id, adm_no, subject, score, absent, entered_by, entered_at)
      values (e.id, e.school_id, r ->> 'adm_no', p_subject, v_score, coalesce((r ->> 'absent')::boolean, false), v_by, now())
      on conflict (exam_id, adm_no, subject) do update
        set score = excluded.score, absent = excluded.absent, entered_by = excluded.entered_by, entered_at = now();
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('saved', n);
end $$;

-- Entry progress: class × subject grid with counts and the subject teacher.
create or replace function public.exam_progress(p_exam uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare e public.exams;
begin
  select * into e from public.exams where id = p_exam and school_id = public._staff_school();
  if not found then raise exception 'Exam not found'; end if;
  return jsonb_build_object(
    'classes', coalesce((select jsonb_agg(jsonb_build_object('class', c, 'students',
                           (select count(*) from public.students where school_id = e.school_id and class = c)) order by c)
                          from unnest(case when cardinality(e.classes) > 0 then e.classes
                                           else (select array_agg(distinct class) from public.students where school_id = e.school_id and class is not null) end) c), '[]'::jsonb),
    'cells', coalesce((select jsonb_agg(jsonb_build_object('class', s.class, 'subject', m.subject, 'entered', count(*),
                         'absent', count(*) filter (where m.absent), 'mean', round(avg(m.score) filter (where not m.absent) * 100 / e.out_of, 1),
                         'teacher', public._subject_teacher(e.school_id, s.class, m.subject), 'last', max(m.entered_at)))
                        from public.exam_marks m join public.students s on s.adm_no = m.adm_no
                       where m.exam_id = e.id group by s.class, m.subject), '[]'::jsonb),
    'subjects', coalesce((select jsonb_agg(distinct subject) from public.exam_marks where exam_id = e.id), '[]'::jsonb));
end $$;

-- What the signed-in teacher teaches (timetable), for marks-entry shortcuts.
create or replace function public.my_teaching()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('class', x.class_name, 'subject', x.subject)), '[]'::jsonb)
    from public.timetable x join public.teachers t on t.id = x.teacher_id
   where t.tsc_number = public._caller_tsc() and t.school_id = public._staff_school() and x.class_name is not null and x.subject is not null;
$$;

-- Subjects offered: the subject list, what teachers teach and the timetable.
create or replace function public.school_subjects()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(distinct s order by s), '[]'::jsonb) from (
    select btrim(subject_name) s from public.subjects where coalesce(btrim(subject_name), '') <> ''
    union select btrim(u) from public.teachers t, unnest(t.subjects) u where t.school_id = public._staff_school() and coalesce(btrim(u), '') <> ''
    union select btrim(x.subject) from public.timetable x join public.teachers t on t.id = x.teacher_id
     where t.school_id = public._staff_school() and coalesce(btrim(x.subject), '') <> '') q;
$$;

-- Full analysis of one exam (no permission check: wrappers check).
create or replace function public._exam_analysis(p_exam uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  e public.exams; v_scale jsonb; v_bands jsonb; v_kind text; v_prev uuid; v_prev_scale jsonb; v_out jsonb;
begin
  select * into e from public.exams where id = p_exam;
  if not found then return null; end if;
  v_scale := public._exam_scale(e); v_bands := v_scale -> 'bands'; v_kind := v_scale ->> 'kind';
  -- Previous comparable exam: latest earlier closed/published exam sharing a class.
  select id into v_prev from public.exams x
   where x.school_id = e.school_id and x.id <> e.id and x.status in ('closed', 'published') and x.created_at < e.created_at
     and (cardinality(x.classes) = 0 or cardinality(e.classes) = 0 or x.classes && e.classes)
   order by x.created_at desc limit 1;

  with marks as (
    select m.adm_no, s.name, s.class, m.subject, m.score, m.absent,
           case when m.absent or m.score is null then null else round(m.score * 100 / e.out_of, 1) end pct
      from public.exam_marks m join public.students s on s.adm_no = m.adm_no
     where m.exam_id = e.id),
  graded as (
    select mk.*, public._band(v_bands, mk.pct) b from marks mk),
  ranked_subj as (
    select g.*, (g.b ->> 'points')::numeric pts,
           row_number() over (partition by g.adm_no order by (g.b ->> 'points')::numeric desc nulls last, g.pct desc nulls last) rn
      from graded g),
  per_student as (
    select adm_no, max(name) name, max(class) class,
           count(*) filter (where pct is not null) subjects,
           sum(score) filter (where pct is not null) total,
           round(avg(pct) filter (where pct is not null), 2) mean_pct,
           round(avg(pts) filter (where pct is not null and (e.best_of is null or rn <= e.best_of)), 3) mean_points,
           jsonb_object_agg(subject, jsonb_build_object('score', score, 'pct', pct, 'absent', absent,
                            'grade', b ->> 'grade', 'points', (b ->> 'points')::numeric)) subj
      from ranked_subj group by adm_no),
  sorted as (
    select p.*,
           case when v_kind = 'cbc' then public._band(v_bands, p.mean_pct) else public._band_for_points(v_bands, p.mean_points) end mb,
           rank() over (partition by p.class order by case when v_kind = 'cbc' then p.mean_pct else p.mean_points end desc nulls last, p.total desc nulls last) class_pos,
           count(*) over (partition by p.class) class_size,
           rank() over (order by case when v_kind = 'cbc' then p.mean_pct else p.mean_points end desc nulls last, p.total desc nulls last) overall_pos,
           count(*) over () overall_size
      from per_student p where p.subjects > 0),
  prev as (
    select m.adm_no,
           round(avg(m.score * 100 / x.out_of) filter (where not m.absent and m.score is not null), 2) mean_pct
      from public.exam_marks m join public.exams x on x.id = m.exam_id
     where m.exam_id = v_prev group by m.adm_no),
  students_json as (
    select jsonb_agg(jsonb_build_object(
             'adm_no', s.adm_no, 'name', s.name, 'class', s.class, 'subjects', s.subjects, 'total', s.total,
             'mean_pct', s.mean_pct, 'mean_points', s.mean_points, 'mean_grade', s.mb ->> 'grade', 'remark', s.mb ->> 'remark',
             'class_pos', s.class_pos, 'class_size', s.class_size, 'overall_pos', s.overall_pos, 'overall_size', s.overall_size,
             'prev_mean_pct', pv.mean_pct, 'deviation', case when pv.mean_pct is null then null else round(s.mean_pct - pv.mean_pct, 2) end,
             'marks', s.subj) order by s.overall_pos, s.name) j
      from sorted s left join prev pv on pv.adm_no = s.adm_no),
  subj_json as (
    select jsonb_agg(jsonb_build_object('subject', subject, 'entries', n, 'absent', ab, 'mean_pct', mp,
             'grade', public._band(v_bands, mp) ->> 'grade', 'top', top, 'low', low, 'distribution', dist) order by mp desc nulls last) j
      from (select g.subject, count(*) filter (where g.pct is not null) n, count(*) filter (where g.absent) ab,
                   round(avg(g.pct), 2) mp, max(g.pct) top, min(g.pct) low,
                   (select jsonb_object_agg(gr, c) from (select g2.b ->> 'grade' gr, count(*) c from graded g2
                      where g2.subject = g.subject and g2.pct is not null group by 1) d) dist
              from graded g group by g.subject) x),
  class_subj_json as (
    select jsonb_agg(jsonb_build_object('class', class, 'subject', subject, 'entries', n, 'mean_pct', mp,
             'grade', public._band(v_bands, mp) ->> 'grade', 'teacher', public._subject_teacher(e.school_id, class, subject))
             order by class, mp desc nulls last) j
      from (select class, subject, count(*) filter (where pct is not null) n, round(avg(pct), 2) mp
              from graded group by class, subject) x),
  class_json as (
    select jsonb_agg(jsonb_build_object('class', class, 'students', n, 'mean_pct', mp, 'mean_points', mpts,
             'mean_grade', case when v_kind = 'cbc' then public._band(v_bands, mp) ->> 'grade' else public._band_for_points(v_bands, mpts) ->> 'grade' end,
             'rank', rk) order by rk) j
      from (select class, count(*) n, round(avg(mean_pct), 2) mp, round(avg(mean_points), 3) mpts,
                   rank() over (order by case when v_kind = 'cbc' then avg(mean_pct) else avg(mean_points) end desc nulls last) rk
              from sorted group by class) x),
  dist_json as (
    select jsonb_object_agg(g, c) j from (select mb ->> 'grade' g, count(*) c from sorted group by 1) x)
  select jsonb_build_object(
    'exam', to_jsonb(e), 'scale', v_scale,
    'previous_exam', (select jsonb_build_object('id', id, 'name', name) from public.exams where id = v_prev),
    'summary', (select jsonb_build_object('students', count(*), 'mean_pct', round(avg(mean_pct), 2), 'mean_points', round(avg(mean_points), 3),
                  'mean_grade', case when v_kind = 'cbc' then public._band(v_bands, avg(mean_pct)) ->> 'grade'
                                     else public._band_for_points(v_bands, avg(mean_points)) ->> 'grade' end) from sorted),
    'students', coalesce((select j from students_json), '[]'::jsonb),
    'subjects', coalesce((select j from subj_json), '[]'::jsonb),
    'class_subjects', coalesce((select j from class_subj_json), '[]'::jsonb),
    'classes', coalesce((select j from class_json), '[]'::jsonb),
    'distribution', coalesce((select j from dist_json), '{}'::jsonb),
    'comments', coalesce((select jsonb_object_agg(adm_no, jsonb_build_object('class_teacher', class_teacher, 'principal', principal))
                            from public.exam_comments where exam_id = e.id), '{}'::jsonb),
    'school', (select jsonb_build_object('name', s.school_name, 'contact_info', s.contact_info, 'logo_url', f.logo_url,
                      'address', f.address, 'phone', f.phone, 'email', f.email)
                 from public.schools s left join public.finance_settings f on f.school_id = s.id where s.id = e.school_id))
  into v_out;
  return v_out;
end $$;

create or replace function public.exam_analysis(p_exam uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.exams where id = p_exam and school_id = public._staff_school()) then
    raise exception 'Exam not found';
  end if;
  return public._exam_analysis(p_exam);
end $$;

create or replace function public.save_exam_comments(p_exam uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = public
as $$
declare e public.exams; r jsonb; n int := 0; v_class text := public._my_class(); v_mgr boolean := public.can_manage_exams();
begin
  select * into e from public.exams where id = p_exam and school_id = public._staff_school();
  if not found then raise exception 'Exam not found'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if not v_mgr and not exists (select 1 from public.students where adm_no = r ->> 'adm_no' and class = v_class and school_id = e.school_id) then
      raise exception 'You can only comment on your own class' using errcode = '42501';
    end if;
    insert into public.exam_comments (exam_id, adm_no, class_teacher, principal)
    values (e.id, r ->> 'adm_no', nullif(btrim(r ->> 'class_teacher'), ''), case when v_mgr then nullif(btrim(r ->> 'principal'), '') end)
    on conflict (exam_id, adm_no) do update
      set class_teacher = coalesce(nullif(btrim(r ->> 'class_teacher'), ''), public.exam_comments.class_teacher),
          principal = case when v_mgr then coalesce(nullif(btrim(r ->> 'principal'), ''), public.exam_comments.principal) else public.exam_comments.principal end,
          updated_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.set_exam_status(p_exam uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare e public.exams;
begin
  if not public.can_manage_exams() then raise exception 'Only the exams office can change this' using errcode = '42501'; end if;
  if p_status not in ('draft', 'entry', 'closed') then raise exception 'Unknown status'; end if;
  update public.exams set status = p_status, published_at = case when p_status <> 'published' then null else published_at end
   where id = p_exam and school_id = public._staff_school() returning * into e;
  if not found then raise exception 'Exam not found'; end if;
  return to_jsonb(e);
end $$;

-- Publish: parents see results (app) and optionally get an SMS summary.
create or replace function public.publish_exam(p_exam uuid, p_channel text default 'app')
returns jsonb language plpgsql security definer set search_path = public
as $$
declare e public.exams; a jsonb; s jsonb; v_msg text; n int := 0; v_sms int := 0; v_subj text;
begin
  if not public.can_manage_exams() then raise exception 'Only the exams office can publish results' using errcode = '42501'; end if;
  select * into e from public.exams where id = p_exam and school_id = public._staff_school() for update;
  if not found then raise exception 'Exam not found'; end if;
  if p_channel not in ('none', 'app', 'sms', 'both') then raise exception 'Choose how to tell parents'; end if;
  update public.exams set status = 'published', published_at = now() where id = e.id;
  a := public._exam_analysis(e.id);
  if p_channel <> 'none' then
    for s in select * from jsonb_array_elements(a -> 'students') loop
      select string_agg(k || ' ' || coalesce(v ->> 'grade', 'X'), ', ' order by k) into v_subj
        from jsonb_each(s -> 'marks') as x(k, v);
      v_msg := format('%s results for %s: mean grade %s (%s%%), position %s of %s in %s.%s',
                      e.name, s ->> 'name', coalesce(s ->> 'mean_grade', '-'), coalesce(s ->> 'mean_pct', '-'),
                      s ->> 'class_pos', s ->> 'class_size', s ->> 'class',
                      case when s ->> 'deviation' is not null then format(' Change since last exam: %s%%.', s ->> 'deviation') else '' end);
      if p_channel in ('app', 'both') then
        perform public._notify(e.school_id, 'student', s ->> 'adm_no', 'Exam results: ' || e.name, v_msg || ' ' || coalesce(v_subj, ''), 'Exams office');
      end if;
      if p_channel in ('sms', 'both') and public._queue_sms(e.school_id, public._parent_phone(s ->> 'adm_no'), left(v_msg || ' ' || coalesce(v_subj, ''), 459), 'exam:' || e.id) then
        v_sms := v_sms + 1;
      end if;
      n := n + 1;
    end loop;
  end if;
  return jsonb_build_object('published', true, 'students', n, 'sms_queued', v_sms);
end $$;

-- Parents / students: published results for their child.
create or replace function public.my_exam_results(p_adm_no text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid; r record; a jsonb; v_out jsonb := '[]'::jsonb; me jsonb;
begin
  if not public.can_see_student(p_adm_no) then raise exception 'Not found'; end if;
  select school_id into v_school from public.students where adm_no = p_adm_no;
  for r in select x.id from public.exams x
            where x.school_id = v_school and x.status = 'published'
              and exists (select 1 from public.exam_marks m where m.exam_id = x.id and m.adm_no = p_adm_no)
            order by x.published_at desc limit 12 loop
    a := public._exam_analysis(r.id);
    select s into me from jsonb_array_elements(a -> 'students') s where s ->> 'adm_no' = p_adm_no;
    if me is null then continue; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'exam', jsonb_build_object('id', a -> 'exam' ->> 'id', 'name', a -> 'exam' ->> 'name', 'term', a -> 'exam' ->> 'term',
                                 'academic_year', a -> 'exam' ->> 'academic_year', 'out_of', a -> 'exam' -> 'out_of',
                                 'published_at', a -> 'exam' ->> 'published_at'),
      'scale', a -> 'scale', 'me', me, 'school', a -> 'school',
      'class_mean', (select c -> 'mean_pct' from jsonb_array_elements(a -> 'classes') c where c ->> 'class' = me ->> 'class'),
      'subject_means', (select jsonb_object_agg(c ->> 'subject', c -> 'mean_pct') from jsonb_array_elements(a -> 'class_subjects') c
                         where c ->> 'class' = me ->> 'class'),
      'comments', a -> 'comments' -> p_adm_no));
  end loop;
  return v_out;
end $$;

-- 8. Boarding --------------------------------------------------------------------------------------
create or replace function public.rollcall_sheet(p_dorm uuid, p_day date, p_session text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); d public.dormitories; rc public.rollcalls;
begin
  select * into d from public.dormitories where id = p_dorm and school_id = v_school;
  if not found then raise exception 'Dormitory not found'; end if;
  select * into rc from public.rollcalls where dorm_id = p_dorm and day = p_day and session = p_session;
  return jsonb_build_object(
    'dorm', to_jsonb(d), 'rollcall', case when rc.id is null then null else to_jsonb(rc) end,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'adm_no', b.adm_no, 'name', s.name, 'class', s.class, 'bed_no', b.bed_no,
        'saved', m.status, 'note', m.note,
        'suggested', case
          when exists (select 1 from public.exeats x where x.adm_no = b.adm_no and x.status = 'out') then 'exeat'
          when exists (select 1 from public.sickbay_visits v where v.adm_no = b.adm_no and v.action = 'admitted' and v.discharged_at is null) then 'sick_bay'
          else 'present' end) order by b.bed_no nulls last, s.name)
      from public.boarders b join public.students s on s.adm_no = b.adm_no
      left join public.rollcall_marks m on m.rollcall_id = rc.id and m.adm_no = b.adm_no
     where b.dorm_id = p_dorm), '[]'::jsonb));
end $$;

create or replace function public.save_rollcall(p_dorm uuid, p_day date, p_session text, p_marks jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_school uuid := public._staff_school(); d public.dormitories; v_id uuid; r jsonb; v_missing jsonb := '[]'::jsonb;
  s public.comm_settings; v_name text; v_present int := 0; v_miss int := 0;
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into d from public.dormitories where id = p_dorm and school_id = v_school;
  if not found then raise exception 'Dormitory not found'; end if;
  if p_session not in ('morning', 'evening', 'night') then raise exception 'Choose the roll call'; end if;
  insert into public.rollcalls (school_id, dorm_id, day, session, taken_by_name)
  values (v_school, p_dorm, p_day, p_session, public._caller_name())
  on conflict (dorm_id, day, session) do update set taken_by_name = excluded.taken_by_name, taken_at = now()
  returning id into v_id;
  select * into s from public.comm_settings where school_id = v_school;
  for r in select * from jsonb_array_elements(coalesce(p_marks, '[]'::jsonb)) loop
    if not exists (select 1 from public.boarders where adm_no = r ->> 'adm_no' and dorm_id = p_dorm) then continue; end if;
    insert into public.rollcall_marks (rollcall_id, adm_no, status, note)
    values (v_id, r ->> 'adm_no', r ->> 'status', nullif(btrim(r ->> 'note'), ''))
    on conflict (rollcall_id, adm_no) do update set status = excluded.status, note = excluded.note;
    if r ->> 'status' = 'absent' then
      v_miss := v_miss + 1;
      select name into v_name from public.students where adm_no = r ->> 'adm_no';
      v_missing := v_missing || jsonb_build_array(jsonb_build_object('adm_no', r ->> 'adm_no', 'name', v_name));
      if coalesce(s.boarding_alert_parent, false) then
        perform public._queue_sms(v_school, public._parent_phone(r ->> 'adm_no'),
          format('%s was not at the %s roll call in %s on %s. The school is following up. Please call the school if you know where they are.',
                 v_name, p_session, d.name, to_char(p_day, 'DD Mon')), 'rollcall:' || v_id);
        perform public._notify(v_school, 'student', r ->> 'adm_no', 'Missing at roll call',
          format('%s was not at the %s roll call in %s on %s.', v_name, p_session, d.name, to_char(p_day, 'DD Mon')), 'Boarding');
      end if;
    elsif r ->> 'status' = 'present' then v_present := v_present + 1;
    end if;
  end loop;
  update public.rollcalls set present = v_present, missing = v_miss where id = v_id;
  if v_miss > 0 then
    perform public._notify(v_school, 'class_teacher', null, format('%s missing at %s roll call', v_miss, d.name),
      format('%s roll call (%s, %s): %s', d.name, p_session, to_char(p_day, 'DD Mon'),
             (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(v_missing) x)), 'Boarding');
  end if;
  return jsonb_build_object('id', v_id, 'present', v_present, 'missing', v_missing);
end $$;

create or replace function public._pass_no(p_school uuid)
returns text language sql security definer set search_path = public
as $$
  select 'EXT-' || to_char(now() at time zone 'Africa/Nairobi', 'YYYY') || '-' ||
         lpad((coalesce((select count(*) from public.exeats where school_id = p_school
                         and created_at >= date_trunc('year', now())), 0) + 1)::text, 5, '0');
$$;

-- Staff, or a parent for their own child (stays 'requested' until approved).
create or replace function public.request_exeat(p_adm_no text, p_kind text, p_reason text, p_leave_at timestamptz,
                                                p_due_back timestamptz, p_picked_by text default null, p_picked_phone text default null,
                                                p_picked_relation text default null, p_picked_id_no text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid; v_staff boolean; v_id uuid; v_no text; v_auto boolean;
begin
  select school_id into v_school from public.students where adm_no = btrim(p_adm_no);
  if v_school is null then raise exception 'Student not found'; end if;
  v_staff := coalesce(v_school = public._staff_school(), false);
  if not v_staff and not public.can_see_student(p_adm_no) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 3 then raise exception 'Give the reason'; end if;
  if p_leave_at is null then raise exception 'Choose when the student leaves'; end if;
  if p_due_back is not null and p_due_back <= p_leave_at then raise exception 'Return must be after leaving'; end if;
  if exists (select 1 from public.exeats where adm_no = btrim(p_adm_no) and status in ('requested', 'approved', 'out')) then
    raise exception 'This student already has an open exeat';
  end if;
  v_auto := v_staff and public.can_manage_boarding();
  v_no := public._pass_no(v_school);
  insert into public.exeats (school_id, pass_no, adm_no, kind, reason, leave_at, due_back, picked_by, picked_phone, picked_relation,
                             picked_id_no, status, requested_by_name, requested_by_parent, decided_by_name, decided_at)
  values (v_school, v_no, btrim(p_adm_no), coalesce(p_kind, 'exeat'), btrim(p_reason), p_leave_at, p_due_back, nullif(btrim(p_picked_by), ''),
          nullif(btrim(p_picked_phone), ''), nullif(btrim(p_picked_relation), ''), nullif(btrim(p_picked_id_no), ''),
          case when v_auto then 'approved' else 'requested' end,
          case when v_staff then public._caller_name() else 'Parent' end, not v_staff,
          case when v_auto then public._caller_name() end, case when v_auto then now() end)
  returning id into v_id;
  if not v_staff then
    perform public._notify(v_school, 'class_teacher', null, 'Exeat request', format('Parent of %s asked for an exeat (%s): %s',
      (select name from public.students where adm_no = btrim(p_adm_no)), coalesce(p_kind, 'exeat'), btrim(p_reason)), 'Boarding');
  end if;
  return jsonb_build_object('id', v_id, 'pass_no', v_no, 'status', case when v_auto then 'approved' else 'requested' end);
end $$;

create or replace function public.decide_exeat(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare x public.exeats;
begin
  if not public.can_manage_boarding() then raise exception 'Only boarding staff can approve exeats' using errcode = '42501'; end if;
  update public.exeats set status = case when p_approve then 'approved' else 'rejected' end, decided_by_name = public._caller_name(),
         decided_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_id and school_id = public._staff_school() and status = 'requested' returning * into x;
  if not found then raise exception 'Exeat not found or already decided'; end if;
  perform public._notify(x.school_id, 'student', x.adm_no, case when p_approve then 'Exeat approved' else 'Exeat not approved' end,
    format('%s %s (%s). %s', x.pass_no, case when p_approve then 'is approved' else 'was not approved' end, x.kind, coalesce(p_note, '')), 'Boarding');
end $$;

create or replace function public.cancel_exeat(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare x public.exeats;
begin
  select * into x from public.exeats where id = p_id;
  if not found or not (coalesce(x.school_id = public._staff_school(), false) or public.can_see_student(x.adm_no)) then raise exception 'Not found'; end if;
  update public.exeats set status = 'cancelled' where id = p_id and status in ('requested', 'approved');
  if not found then raise exception 'This exeat can no longer be cancelled'; end if;
end $$;

-- Gate: student leaves / comes back. Parents are told both times.
create or replace function public.exeat_gate(p_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare x public.exeats; v_name text; v_phone text; v_msg text;
begin
  select * into x from public.exeats where id = p_id and school_id = public._staff_school() for update;
  if not found then raise exception 'Exeat not found'; end if;
  select name into v_name from public.students where adm_no = x.adm_no;
  v_phone := coalesce(public._norm_phone(x.picked_phone), public._parent_phone(x.adm_no));
  if p_action = 'out' then
    if x.status <> 'approved' then raise exception 'Only approved exeats can leave (status: %)', x.status; end if;
    update public.exeats set status = 'out', out_at = now(), out_by_name = public._caller_name() where id = x.id;
    v_msg := format('%s left school at %s%s on exeat %s. Due back %s.', v_name, to_char(now() at time zone 'Africa/Nairobi', 'HH24:MI DD Mon'),
                    coalesce(' with ' || x.picked_by, ''), x.pass_no,
                    coalesce(to_char(x.due_back at time zone 'Africa/Nairobi', 'HH24:MI DD Mon'), 'as agreed'));
  elsif p_action = 'in' then
    if x.status <> 'out' then raise exception 'This student is not signed out'; end if;
    update public.exeats set status = 'returned', in_at = now(), in_by_name = public._caller_name(),
           late = x.due_back is not null and now() > x.due_back + interval '15 minutes' where id = x.id;
    v_msg := format('%s is back in school (%s) at %s.%s', v_name, x.pass_no, to_char(now() at time zone 'Africa/Nairobi', 'HH24:MI DD Mon'),
                    case when x.due_back is not null and now() > x.due_back + interval '15 minutes' then ' Returned late.' else '' end);
  else
    raise exception 'Unknown action';
  end if;
  perform public._notify(x.school_id, 'student', x.adm_no, case when p_action = 'out' then 'Left school' else 'Back in school' end, v_msg, 'Boarding');
  perform public._queue_sms(x.school_id, public._parent_phone(x.adm_no), v_msg, 'exeat:' || x.id);
  return jsonb_build_object('status', case when p_action = 'out' then 'out' else 'returned' end, 'message', v_msg);
end $$;

-- QR on the gate pass (no sign-in).
create or replace function public.verify_pass(p_code text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce((select jsonb_build_object('found', true, 'type', 'Exeat / gate pass', 'number', x.pass_no, 'school', s.school_name,
                    'student', st.name, 'class', st.class, 'adm_no', x.adm_no, 'kind', x.kind,
                    'status', case when x.status in ('approved', 'out') and (x.due_back is null or x.due_back > now()) then 'valid'
                                   when x.status in ('approved', 'out') then 'expired' else x.status end,
                    'leave_at', x.leave_at, 'due_back', x.due_back, 'picked_by', x.picked_by, 'date', x.leave_at::date)
                     from public.exeats x join public.schools s on s.id = x.school_id join public.students st on st.adm_no = x.adm_no
                    where x.verify_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))),
                  jsonb_build_object('found', false));
$$;

create or replace function public.record_sickbay(p_adm_no text, p_complaint text, p_temperature numeric, p_diagnosis text,
                                                 p_treatment text, p_action text, p_notify_parent boolean default true,
                                                 p_confidential boolean default false)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid; v_name text; v_msg text;
begin
  if v_school is null or not public.can_sickbay() then raise exception 'Only the nurse or boarding staff can record sick bay visits' using errcode = '42501'; end if;
  select name into v_name from public.students where adm_no = btrim(p_adm_no) and school_id = v_school;
  if not found then raise exception 'Student not found'; end if;
  if coalesce(length(btrim(p_complaint)), 0) < 2 then raise exception 'Describe the complaint'; end if;
  insert into public.sickbay_visits (school_id, adm_no, complaint, temperature, diagnosis, treatment, action, attended_by_name,
                                     parent_notified, confidential,
                                     discharged_at)
  values (v_school, btrim(p_adm_no), btrim(p_complaint), p_temperature, nullif(btrim(p_diagnosis), ''), nullif(btrim(p_treatment), ''),
          coalesce(p_action, 'returned_to_class'), public._caller_name(), coalesce(p_notify_parent, false), coalesce(p_confidential, false),
          case when coalesce(p_action, 'returned_to_class') in ('returned_to_class', 'sent_home', 'referred') then now() end)
  returning id into v_id;
  if coalesce(p_notify_parent, false) then
    v_msg := format('%s visited the school sick bay today%s. %s', v_name,
                    case when p_confidential then '' else ' (' || btrim(p_complaint) || ')' end,
                    case coalesce(p_action, 'returned_to_class')
                      when 'admitted' then 'They are resting in the sick bay and being monitored.'
                      when 'sent_home' then 'Please arrange to pick them up.'
                      when 'referred' then 'They have been referred to hospital. The school will call you.'
                      when 'rest_in_dorm' then 'They are resting in the dormitory.'
                      else 'They were treated and returned to class.' end);
    perform public._notify(v_school, 'student', btrim(p_adm_no), 'Sick bay visit', v_msg, 'School nurse');
    if coalesce(p_action, '') in ('sent_home', 'referred', 'admitted') then
      perform public._queue_sms(v_school, public._parent_phone(btrim(p_adm_no)), v_msg, 'sickbay:' || v_id);
    end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.discharge_sickbay(p_id uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_sickbay() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.sickbay_visits set discharged_at = now(), treatment = coalesce(treatment || E'\n', '') || coalesce(nullif(btrim(p_note), ''), 'Discharged')
   where id = p_id and school_id = public._staff_school() and discharged_at is null;
  if not found then raise exception 'Visit not found or already discharged'; end if;
end $$;

create or replace function public.pocket_money_post(p_adm_no text, p_kind text, p_amount numeric, p_method text default null,
                                                    p_reference text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_bal numeric; v_new numeric; v_id uuid;
begin
  if v_school is null or not (public.can_manage_boarding() or public.can_record_payments()) then
    raise exception 'Only boarding or finance staff can handle pocket money' using errcode = '42501';
  end if;
  if not exists (select 1 from public.students where adm_no = btrim(p_adm_no) and school_id = v_school) then raise exception 'Student not found'; end if;
  if p_kind not in ('deposit', 'withdrawal') then raise exception 'Choose deposit or withdrawal'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount'; end if;
  perform pg_advisory_xact_lock(hashtext('pocket:' || btrim(p_adm_no)));
  select coalesce((select balance_after from public.pocket_money where school_id = v_school and adm_no = btrim(p_adm_no)
                   order by created_at desc limit 1), 0) into v_bal;
  v_new := v_bal + case when p_kind = 'deposit' then p_amount else -p_amount end;
  if v_new < 0 then raise exception 'Only % available', v_bal; end if;
  insert into public.pocket_money (school_id, adm_no, kind, amount, method, reference, note, balance_after, by_name)
  values (v_school, btrim(p_adm_no), p_kind, p_amount, p_method, nullif(btrim(p_reference), ''), nullif(btrim(p_note), ''), v_new, public._caller_name())
  returning id into v_id;
  if p_kind = 'deposit' then
    perform public._notify(v_school, 'student', btrim(p_adm_no), 'Pocket money received',
      format('KES %s added to pocket money. Balance KES %s.', to_char(p_amount, 'FM999,999,990'), to_char(v_new, 'FM999,999,990')), 'Boarding');
  end if;
  return jsonb_build_object('id', v_id, 'balance', v_new);
end $$;

create or replace function public.boarding_dashboard()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_today date := (now() at time zone 'Africa/Nairobi')::date;
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'boarders', (select count(*) from public.boarders where school_id = v_school),
    'unassigned', (select count(*) from public.student_finance f where f.school_id = v_school and f.boarding = 'boarder'
                     and not exists (select 1 from public.boarders b where b.adm_no = f.adm_no and b.dorm_id is not null)),
    'dorms', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'gender', d.gender, 'capacity', d.capacity,
                        'patron', d.patron, 'patron_phone', d.patron_phone, 'active', d.active, 'notes', d.notes,
                        'occupied', (select count(*) from public.boarders b where b.dorm_id = d.id),
                        'last_rollcall', (select jsonb_build_object('day', r.day, 'session', r.session, 'present', r.present, 'missing', r.missing,
                                            'by', r.taken_by_name, 'at', r.taken_at)
                                            from public.rollcalls r where r.dorm_id = d.id order by r.day desc, r.taken_at desc limit 1))
                        order by d.name) from public.dormitories d where d.school_id = v_school), '[]'::jsonb),
    'out_now', (select count(*) from public.exeats where school_id = v_school and status = 'out'),
    'overdue', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'pass_no', x.pass_no, 'adm_no', x.adm_no, 'name', s.name,
                          'due_back', x.due_back, 'picked_phone', x.picked_phone) order by x.due_back)
                         from public.exeats x join public.students s on s.adm_no = x.adm_no
                        where x.school_id = v_school and x.status = 'out' and x.due_back < now()), '[]'::jsonb),
    'requests', (select count(*) from public.exeats where school_id = v_school and status = 'requested'),
    'leaving_today', (select count(*) from public.exeats where school_id = v_school and status = 'approved'
                        and (leave_at at time zone 'Africa/Nairobi')::date <= v_today),
    'in_sickbay', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'adm_no', v.adm_no, 'name', s.name, 'complaint',
                             case when v.confidential then 'Confidential' else v.complaint end, 'since', v.visited_at))
                            from public.sickbay_visits v join public.students s on s.adm_no = v.adm_no
                           where v.school_id = v_school and v.action = 'admitted' and v.discharged_at is null), '[]'::jsonb),
    'sickbay_today', (select count(*) from public.sickbay_visits where school_id = v_school
                        and (visited_at at time zone 'Africa/Nairobi')::date = v_today),
    'missing_last_night', coalesce((select jsonb_agg(jsonb_build_object('adm_no', m.adm_no, 'name', s.name, 'dorm', d.name, 'session', r.session))
                            from public.rollcalls r join public.rollcall_marks m on m.rollcall_id = r.id and m.status = 'absent'
                            join public.students s on s.adm_no = m.adm_no join public.dormitories d on d.id = r.dorm_id
                           where r.school_id = v_school and r.day >= v_today - 1), '[]'::jsonb),
    'pocket_total', (select coalesce(sum(balance_after), 0) from (select distinct on (adm_no) balance_after from public.pocket_money
                       where school_id = v_school order by adm_no, created_at desc) x));
end $$;

-- Boarders (billed as boarders, or in boarders) without a dorm yet.
create or replace function public.unassigned_boarders()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class) order by s.class, s.name), '[]'::jsonb)
    from public.students s
   where s.school_id = public._staff_school()
     and (exists (select 1 from public.student_finance f where f.adm_no = s.adm_no and f.boarding = 'boarder')
          or exists (select 1 from public.boarders b where b.adm_no = s.adm_no))
     and not exists (select 1 from public.boarders b where b.adm_no = s.adm_no and b.dorm_id is not null);
$$;

-- Parents: boarding details for their child.
create or replace function public.my_boarding(p_adm_no text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.can_see_student(p_adm_no) then raise exception 'Not found'; end if;
  return jsonb_build_object(
    'student', (select jsonb_build_object('name', name, 'class', class) from public.students where adm_no = p_adm_no),
    'school', (select jsonb_build_object('name', s.school_name, 'contact_info', s.contact_info, 'logo_url', f.logo_url,
                      'address', f.address, 'phone', f.phone, 'email', f.email)
                 from public.students st join public.schools s on s.id = st.school_id
                 left join public.finance_settings f on f.school_id = s.id where st.adm_no = p_adm_no),
    'boarder', (select jsonb_build_object('dorm', d.name, 'bed_no', b.bed_no, 'house', b.house, 'patron', d.patron, 'patron_phone', d.patron_phone)
                  from public.boarders b left join public.dormitories d on d.id = b.dorm_id where b.adm_no = p_adm_no),
    'is_boarder', exists (select 1 from public.student_finance where adm_no = p_adm_no and boarding = 'boarder')
                  or exists (select 1 from public.boarders where adm_no = p_adm_no),
    'exeats', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'pass_no', pass_no, 'kind', kind, 'reason', reason, 'status', status,
                          'leave_at', leave_at, 'due_back', due_back, 'out_at', out_at, 'in_at', in_at, 'picked_by', picked_by,
                          'decision_note', decision_note, 'verify_code', case when status in ('approved', 'out') then verify_code end)
                          order by created_at desc)
                         from (select * from public.exeats where adm_no = p_adm_no order by created_at desc limit 10) x), '[]'::jsonb),
    'pocket', jsonb_build_object(
      'balance', coalesce((select balance_after from public.pocket_money where adm_no = p_adm_no order by created_at desc limit 1), 0),
      'recent', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'note', note, 'at', created_at) order by created_at desc)
                           from (select * from public.pocket_money where adm_no = p_adm_no order by created_at desc limit 10) x), '[]'::jsonb)),
    'sickbay', coalesce((select jsonb_agg(jsonb_build_object('at', visited_at, 'complaint', case when confidential then 'Visit recorded' else complaint end,
                           'action', action, 'discharged_at', discharged_at) order by visited_at desc)
                          from (select * from public.sickbay_visits where adm_no = p_adm_no and parent_notified
                                 order by visited_at desc limit 5) x), '[]'::jsonb));
end $$;

-- 9. Scheduled work (pg_cron if available) ---------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'school-messages';
    perform cron.schedule('school-messages', '*/10 * * * *', 'select public._process_due_messages(null)');
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;

-- 10. Grants ------------------------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_caller_teacher', '_my_class', '_notify', '_audience_students', '_audience_staff', '_may_message',
                                '_deliver_message', '_process_due_messages', '_exam_scale', '_subject_teacher', '_exam_analysis',
                                '_pass_no') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('can_message', 'can_manage_exams', 'can_manage_boarding', 'can_sickbay', 'staff_tools',
                                'attendance_alert_summary', 'preview_audience', 'send_message', 'cancel_message', 'process_due_messages',
                                'exam_entry_sheet', 'save_marks', 'my_teaching', 'school_subjects', 'exam_progress', 'exam_analysis', 'save_exam_comments', 'set_exam_status',
                                'publish_exam', 'my_exam_results', 'rollcall_sheet', 'save_rollcall', 'request_exeat', 'decide_exeat',
                                'cancel_exeat', 'exeat_gate', 'record_sickbay', 'discharge_sickbay', 'pocket_money_post',
                                'boarding_dashboard', 'my_boarding', 'unassigned_boarders') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
grant execute on function public._process_due_messages(uuid) to service_role;
grant execute on function public._fill_msg(text, text, text, text, text), public._band(jsonb, numeric),
                          public._band_for_points(jsonb, numeric), public._kcse_bands(), public._cbc_bands(),
                          public._teacher_phone(jsonb) to authenticated, service_role;
revoke all on function public.verify_pass(text) from public;
grant execute on function public.verify_pass(text) to anon, authenticated;
