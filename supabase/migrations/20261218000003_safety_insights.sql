-- Safety and insights
--   1. Daily arrival notice ("Wanjiku arrived at school at 07:42")
--   2. Bus register: conductor / driver marks students on and off the bus,
--      records who collected each child, parents see trip history
--   3. Director's daily brief (collections, attendance, transport, warnings) by SMS + in app
--   4. Early warnings: students and classes whose attendance or marks are dropping
--   5. AI usage log + saved AI documents (the AI key now lives on the server: ai-assist)
-- Run after 20261218000002_timetable_pro.sql. Safe to run twice.

-- 0. Helpers ------------------------------------------------------------------------------------
create or replace function public._school_tz(p_school uuid)
returns text language sql stable security definer set search_path = public
as $$ select coalesce((select nullif(s.timezone, '') from public.schools s where s.id = p_school), 'Africa/Nairobi'); $$;

-- School leaders who may see school-wide insights.
create or replace function public.can_view_insights()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Academic Dean',
                                    'DeanAcademic', 'Director of Studies']); $$;

-- 1. Arrival notice -------------------------------------------------------------------------------
alter table public.comm_settings add column if not exists arrival_notice   boolean not null default false;
alter table public.comm_settings add column if not exists arrival_channel  text    not null default 'app';
alter table public.comm_settings add column if not exists transport_notice boolean not null default true;   -- on / off the bus
alter table public.comm_settings add column if not exists transport_channel text   not null default 'app';
alter table public.comm_settings add column if not exists director_digest  boolean not null default true;
alter table public.comm_settings add column if not exists digest_channel   text    not null default 'both';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'comm_settings_arrival_channel_chk') then
    alter table public.comm_settings add constraint comm_settings_arrival_channel_chk check (arrival_channel in ('app', 'sms', 'both'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'comm_settings_transport_channel_chk') then
    alter table public.comm_settings add constraint comm_settings_transport_channel_chk check (transport_channel in ('app', 'sms', 'both'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'comm_settings_digest_channel_chk') then
    alter table public.comm_settings add constraint comm_settings_digest_channel_chk check (digest_channel in ('app', 'sms', 'both'));
  end if;
end $$;

-- Sends "{name} arrived at school at HH:MM" once per child per day (kind 'arrival').
-- Used by attendance (teacher marks present) and by the bus register (dropped at school).
create or replace function public._send_arrival(p_school uuid, p_adm text, p_day date, p_at timestamptz, p_how text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare s public.comm_settings; v_id bigint; v_name text; v_msg text; v_sms boolean := false;
begin
  select * into s from public.comm_settings where school_id = p_school;
  if s.school_id is null or not s.arrival_notice or not s.attendance_alerts then return false; end if;
  insert into public.attendance_alerts (school_id, adm_no, day, kind, channel)
  values (p_school, p_adm, p_day, 'arrival', s.arrival_channel)
  on conflict do nothing returning id into v_id;
  if v_id is null then return false; end if;
  select name into v_name from public.students where adm_no = p_adm;
  v_msg := format('%s arrived at school at %s%s.', coalesce(v_name, p_adm),
                  to_char(p_at at time zone public._school_tz(p_school), 'HH24:MI'),
                  coalesce(' ' || p_how, '')) || coalesce(' ' || s.sms_signature, '');
  if s.arrival_channel in ('app', 'both') then
    perform public._notify(p_school, 'student', p_adm, 'Arrived at school', v_msg, 'Attendance');
  end if;
  if s.arrival_channel in ('sms', 'both') then
    v_sms := public._queue_sms(p_school, public._parent_phone(p_adm), v_msg, 'arrival:' || v_id);
    update public.attendance_alerts set sms = v_sms where id = v_id;
  end if;
  return true;
end $$;

-- Attendance trigger, now also sending the arrival notice for 'present'.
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
  v_at timestamptz;
begin
  begin
    v_day := coalesce(nullif(j ->> 'date', '')::date, current_date);
    select adm_no, name, class, school_id into st from public.students where adm_no = v_adm;
    v_school := coalesce(nullif(j ->> 'school_id', '')::uuid, st.school_id);
    if v_school is null or v_status = v_old then return null; end if;
    select * into s from public.comm_settings where school_id = v_school;
    if s.school_id is null then
      s.attendance_alerts := true; s.alert_statuses := array['absent']; s.alert_channel := 'app';
      s.alert_correction := true; s.chronic_threshold := 3; s.chronic_days := 14; s.arrival_notice := false;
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
    elsif v_status = 'present' and coalesce(s.arrival_notice, false) and v_day = (now() at time zone public._school_tz(v_school))::date then
      -- Arrival time: when the bus dropped them at school if the conductor recorded it, else when marked.
      select max(sts.alighted_at) into v_at
        from public.student_trip_status sts join public.trips t on t.id = sts.trip_id
       where sts.student_adm_no = v_adm and t.trip_date = v_day and t.trip_type in ('morning', 'special') and sts.alighted_at is not null;
      perform public._send_arrival(v_school, v_adm, v_day,
        coalesce(v_at, nullif(j ->> 'modified_at', '')::timestamptz, now()), case when v_at is not null then 'by school bus' end);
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

-- 2. Bus register ---------------------------------------------------------------------------------
alter table public.student_trip_status add column if not exists boarded_at         timestamptz;
alter table public.student_trip_status add column if not exists alighted_at        timestamptz;
alter table public.student_trip_status add column if not exists no_show            boolean not null default false;
alter table public.student_trip_status add column if not exists collected_by       text;
alter table public.student_trip_status add column if not exists collected_relation text;
alter table public.student_trip_status add column if not exists collected_phone    text;
alter table public.student_trip_status add column if not exists note               text;
alter table public.student_trip_status add column if not exists marked_by          text;
alter table public.student_trip_status add column if not exists updated_at         timestamptz;

-- Who may mark riders on a trip: the trip's driver, staff assigned to it (conductor / teacher on duty),
-- or the school's transport office.
create or replace function public._can_mark_trip(p_trip uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.trips t
     where t.id = p_trip
       and (exists (select 1 from public.drivers d where d.id = t.driver_id and d.user_id = auth.uid())
         or (t.school_id = public._staff_school()
             and (public._has_role(array['School Director', 'School Admin', 'Transport Manager', 'Principal', 'Deputy Principal', 'Secretary'])
               or exists (select 1 from public.trip_staff_assignments a
                           where a.trip_id = t.id
                             and to_jsonb(a) ->> 'staff_id' = (public._caller_teacher() ->> 'id'))))));
$$;

-- Today's trips the caller can mark (driver, conductor, transport office).
create or replace function public.my_register_trips(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_day date; v_school uuid;
begin
  v_school := coalesce(public._staff_school(), (select d.school_id from public.drivers d where d.user_id = auth.uid() limit 1));
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_day := coalesce(p_day, (now() at time zone public._school_tz(v_school))::date);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', t.id, 'trip_type', t.trip_type, 'status', t.status, 'trip_date', t.trip_date,
             'scheduled_start', t.scheduled_start, 'route', r.name, 'bus', b.plate_number,
             'riders', (select count(*) from public._trip_riders(t.id)),
             'on_board', (select count(*) from public.student_trip_status s where s.trip_id = t.id and s.boarded and not coalesce(s.alighted, false)),
             'dropped', (select count(*) from public.student_trip_status s where s.trip_id = t.id and coalesce(s.alighted, false)))
           order by t.scheduled_start nulls last, r.name)
      from public.trips t
      left join public.routes r on r.id = t.route_id
      left join public.buses b on b.id = t.bus_id
     where t.school_id = v_school and t.trip_date = v_day and t.status <> 'cancelled'
       and public._can_mark_trip(t.id)), '[]'::jsonb);
end $$;

-- Riders on a trip with their marks, and the family's known guardians (for "collected by").
create or replace function public.trip_manifest(p_trip uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare t public.trips;
begin
  if not public._can_mark_trip(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into t from public.trips where id = p_trip;
  return jsonb_build_object(
    'trip', jsonb_build_object('id', t.id, 'trip_type', t.trip_type, 'status', t.status, 'trip_date', t.trip_date,
                               'route', (select name from public.routes where id = t.route_id),
                               'bus', (select plate_number from public.buses where id = t.bus_id)),
    'riders', coalesce((
      select jsonb_agg(jsonb_build_object(
               'adm_no', r.adm_no, 'name', r.name, 'class', st.class, 'leg', r.leg,
               'stop', (select s.name from public.stops s where s.id = r.stop_id),
               'boarded', coalesce(m.boarded, false), 'alighted', coalesce(m.alighted, false), 'no_show', coalesce(m.no_show, false),
               'boarded_at', m.boarded_at, 'alighted_at', m.alighted_at,
               'collected_by', m.collected_by, 'collected_relation', m.collected_relation, 'note', m.note,
               'guardians', coalesce((select jsonb_agg(distinct jsonb_build_object(
                                 'name', coalesce(nullif(to_jsonb(p) ->> 'name', ''), to_jsonb(p) ->> 'emergency_contact_full_name'),
                                 'relation', coalesce(to_jsonb(p) ->> 'relationship', to_jsonb(p) ->> 'emergency_contact_relationship'),
                                 'phone', to_jsonb(p) ->> 'emergency_contact_phone_number'))
                                from public.parents p where p.adm_no = r.adm_no), '[]'::jsonb))
             order by r.leg, (select s.order_number from public.stops s where s.id = r.stop_id) nulls last, r.name)
        from public._trip_riders(p_trip) r
        join public.students st on st.adm_no = r.adm_no
        left join public.student_trip_status m on m.trip_id = p_trip and m.student_adm_no = r.adm_no), '[]'::jsonb));
end $$;

-- p_action: board | alight | no_show | undo
create or replace function public.mark_rider(p_trip uuid, p_adm text, p_action text,
  p_collected_by text default null, p_relation text default null, p_phone text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  t public.trips; v_name text; v_tz text; v_now timestamptz := now(); v_leg text; v_who text;
  s public.comm_settings; v_msg text; v_title text; v_at_school boolean;
  v_adm text := upper(btrim(coalesce(p_adm, '')));
begin
  if not public._can_mark_trip(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_action not in ('board', 'alight', 'no_show', 'undo') then raise exception 'Unknown action %', p_action; end if;
  select * into t from public.trips where id = p_trip;
  -- Accept the admission number in any case, or a QR payload like "ADM:HC0001".
  v_adm := regexp_replace(v_adm, '^.*:', '');
  select r.leg, r.name into v_leg, v_name from public._trip_riders(p_trip) r where upper(r.adm_no) = v_adm limit 1;
  if v_leg is null then
    select adm_no, name into v_adm, v_name from public.students where upper(adm_no) = v_adm and school_id = t.school_id;
    if v_adm is null then raise exception 'No student with that admission number at this school'; end if;
    v_leg := case when t.trip_type = 'afternoon' then 'dropoff' else 'pickup' end;   -- not on this route: still record it
  else
    select adm_no into v_adm from public.students where upper(adm_no) = v_adm;
  end if;
  if p_action = 'alight' and v_leg = 'dropoff' and t.trip_type = 'afternoon' and coalesce(btrim(p_collected_by), '') = '' then
    raise exception 'Record who collected % (name)', coalesce(v_name, v_adm);
  end if;
  v_who := coalesce(public._caller_name(), (select d.full_name from public.drivers d where d.user_id = auth.uid() limit 1), 'Bus crew');

  insert into public.student_trip_status (trip_id, student_adm_no, boarded, alighted)
  values (p_trip, v_adm, false, false) on conflict (trip_id, student_adm_no) do nothing;

  if p_action = 'board' then
    update public.student_trip_status set boarded = true, boarded_at = coalesce(boarded_at, v_now), no_show = false,
           alighted = false, alighted_at = null, marked_by = v_who, updated_at = v_now
     where trip_id = p_trip and student_adm_no = v_adm;
  elsif p_action = 'alight' then
    update public.student_trip_status set boarded = true, boarded_at = coalesce(boarded_at, v_now), alighted = true,
           alighted_at = v_now, no_show = false, marked_by = v_who, updated_at = v_now,
           collected_by = nullif(btrim(p_collected_by), ''), collected_relation = nullif(btrim(p_relation), ''),
           collected_phone = public._norm_phone(p_phone), note = coalesce(nullif(btrim(p_note), ''), note)
     where trip_id = p_trip and student_adm_no = v_adm;
  elsif p_action = 'no_show' then
    update public.student_trip_status set no_show = true, boarded = false, boarded_at = null, alighted = false, alighted_at = null,
           marked_by = v_who, updated_at = v_now, note = coalesce(nullif(btrim(p_note), ''), note)
     where trip_id = p_trip and student_adm_no = v_adm;
  else
    update public.student_trip_status set no_show = false, boarded = false, boarded_at = null, alighted = false, alighted_at = null,
           collected_by = null, collected_relation = null, collected_phone = null, marked_by = v_who, updated_at = v_now
     where trip_id = p_trip and student_adm_no = v_adm;
    return jsonb_build_object('adm_no', v_adm, 'name', v_name, 'action', p_action);
  end if;
  -- Keep the older status column in step where it exists (best effort: its allowed values vary).
  begin
    update public.student_trip_status set status = case p_action when 'alight' then 'completed' when 'board' then 'boarded' else 'absent' end
     where trip_id = p_trip and student_adm_no = v_adm;
  exception when others then null;
  end;

  -- Tell the family.
  begin
    v_tz := public._school_tz(t.school_id);
    select * into s from public.comm_settings where school_id = t.school_id;
    v_at_school := t.trip_type in ('morning', 'special') and v_leg = 'pickup';
    if p_action = 'alight' and v_at_school then
      perform public._send_arrival(t.school_id, v_adm, t.trip_date, v_now, 'by school bus');
    end if;
    if s.school_id is null or coalesce(s.transport_notice, true) then
      if p_action = 'board' then
        v_title := 'On the school bus';
        v_msg := format('%s boarded the school bus%s at %s.', coalesce(v_name, v_adm),
                        coalesce(' (' || (select plate_number from public.buses where id = t.bus_id) || ')', ''),
                        to_char(v_now at time zone v_tz, 'HH24:MI'));
      elsif p_action = 'alight' and not v_at_school then
        v_title := 'Dropped off';
        v_msg := format('%s was dropped off at %s%s.', coalesce(v_name, v_adm), to_char(v_now at time zone v_tz, 'HH24:MI'),
                        coalesce(' and collected by ' || nullif(btrim(p_collected_by), '') || coalesce(' (' || nullif(btrim(p_relation), '') || ')', ''), ''));
      elsif p_action = 'no_show' then
        v_title := 'Not on the bus';
        v_msg := format('%s was not at the pick-up point when the bus came (%s).', coalesce(v_name, v_adm), to_char(v_now at time zone v_tz, 'HH24:MI'));
      end if;
      if v_msg is not null then
        v_msg := v_msg || coalesce(' ' || s.sms_signature, '');
        if coalesce(s.transport_channel, 'app') in ('app', 'both') then
          perform public._notify(t.school_id, 'student', v_adm, v_title, v_msg, 'Transport');
        end if;
        if coalesce(s.transport_channel, 'app') in ('sms', 'both') then
          perform public._queue_sms(t.school_id, public._parent_phone(v_adm), v_msg, 'bus:' || p_trip || ':' || v_adm || ':' || p_action);
        end if;
      end if;
    end if;
  exception when others then
    raise warning 'bus notice skipped: %', sqlerrm;
  end;
  return jsonb_build_object('adm_no', v_adm, 'name', v_name, 'action', p_action, 'leg', v_leg, 'at', v_now);
end $$;

-- Trip history for a child: the parent / student (own adm_no) or staff of the school.
create or replace function public.child_trip_history(p_adm text default null, p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_adm text := coalesce(nullif(btrim(p_adm), ''), public._caller_adm_no()); v_school uuid;
begin
  select school_id into v_school from public.students where adm_no = v_adm;
  if v_school is null then raise exception 'Student not found'; end if;
  if v_adm is distinct from public._caller_adm_no() and v_school is distinct from public._staff_school() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'trip_id', t.id, 'trip_date', t.trip_date, 'trip_type', t.trip_type, 'status', t.status,
             'route', r.name, 'bus', b.plate_number,
             'started', t.actual_start, 'ended', t.actual_end,
             'boarded_at', m.boarded_at, 'alighted_at', m.alighted_at, 'no_show', coalesce(m.no_show, false),
             'collected_by', m.collected_by, 'collected_relation', m.collected_relation,
             'alerts', coalesce((select jsonb_object_agg(a.kind, a.created_at) from public.trip_student_alerts a
                                  where a.trip_id = t.id and a.adm_no = v_adm), '{}'::jsonb))
           order by t.trip_date desc, t.scheduled_start desc nulls last)
      from public.trips t
      left join public.routes r on r.id = t.route_id
      left join public.buses b on b.id = t.bus_id
      left join public.student_trip_status m on m.trip_id = t.id and m.student_adm_no = v_adm
     where t.school_id = v_school
       and t.trip_date >= current_date - least(greatest(coalesce(p_days, 30), 1), 180)
       and (m.trip_id is not null or exists (select 1 from public.trip_student_alerts a where a.trip_id = t.id and a.adm_no = v_adm))),
    '[]'::jsonb);
end $$;

-- 3. Early warnings --------------------------------------------------------------------------------
-- Attendance: last p_window days against the p_window*3 days before. Marks: the student's two most
-- recent exams. Class teachers see their own class; leaders see the school.
create or replace function public.early_warnings(p_window int default 14, p_class text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_lead boolean := public.can_view_insights();
  v_class text := nullif(btrim(p_class), '');
  v_today date;
  w int := least(greatest(coalesce(p_window, 14), 7), 60);
  v_students jsonb; v_classes jsonb;
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not v_lead then
    v_class := public._my_class();
    if v_class is null then raise exception 'Only school leaders and class teachers can see early warnings' using errcode = '42501'; end if;
  end if;
  v_today := (now() at time zone public._school_tz(v_school))::date;

  with st as (
    select s.adm_no, s.name, s.class from public.students s
     where s.school_id = v_school and s.class is not null
       and (v_class is null or upper(btrim(s.class)) = upper(v_class))
  ),
  att as (
    select a.adm_no,
           count(*) filter (where a.date > v_today - w) n_recent,
           count(*) filter (where a.date > v_today - w and lower(a.status) in ('present', 'late')) ok_recent,
           count(distinct a.date) filter (where a.date > v_today - w and lower(a.status) = 'absent') abs_recent,
           count(*) filter (where a.date <= v_today - w) n_prev,
           count(*) filter (where a.date <= v_today - w and lower(a.status) in ('present', 'late')) ok_prev
      from public.attendance a join st on st.adm_no = a.adm_no
     where a.date > v_today - w * 4 and a.date <= v_today
     group by a.adm_no
  ),
  ex as (   -- each student's mean % per exam
    select m.adm_no, e.id exam_id, e.name, coalesce(e.starts_on, e.created_at::date) d,
           avg(m.score * 100.0 / nullif(e.out_of, 0)) pct,
           row_number() over (partition by m.adm_no order by coalesce(e.starts_on, e.created_at::date) desc, e.created_at desc) rn
      from public.exam_marks m join public.exams e on e.id = m.exam_id join st on st.adm_no = m.adm_no
     where e.school_id = v_school and not m.absent and m.score is not null
     group by m.adm_no, e.id, e.name, e.starts_on, e.created_at
  ),
  marks as (
    select adm_no,
           max(pct) filter (where rn = 1) last_pct, max(name) filter (where rn = 1) last_exam,
           max(pct) filter (where rn = 2) prev_pct, max(name) filter (where rn = 2) prev_exam
      from ex where rn <= 2 group by adm_no
  ),
  bal as (
    select f.adm_no, sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)) balance
      from public.fees f join st on st.adm_no = f.adm_no group by f.adm_no
  ),
  scored as (
    select st.adm_no, st.name, st.class,
           round(100.0 * att.ok_recent / nullif(att.n_recent, 0)) att_recent,
           round(100.0 * att.ok_prev / nullif(att.n_prev, 0)) att_prev,
           coalesce(att.abs_recent, 0) abs_recent,
           round(marks.last_pct, 1) last_pct, marks.last_exam, round(marks.prev_pct, 1) prev_pct, marks.prev_exam,
           round(coalesce(bal.balance, 0)) balance
      from st left join att on att.adm_no = st.adm_no left join marks on marks.adm_no = st.adm_no left join bal on bal.adm_no = st.adm_no
  ),
  flagged as (
    select x.*, array_remove(array[
             case when att_recent is not null and att_prev is not null and att_prev - att_recent >= 15
                  then format('Attendance fell from %s%% to %s%%', att_prev, att_recent) end,
             case when abs_recent >= 3 then format('Absent %s days in the last %s days', abs_recent, w) end,
             case when att_recent is not null and att_recent < 80 and not (att_prev is not null and att_prev - att_recent >= 15)
                  then format('Attendance only %s%%', att_recent) end,
             case when last_pct is not null and prev_pct is not null and prev_pct - last_pct >= 10
                  then format('Marks fell from %s%% (%s) to %s%% (%s)', prev_pct, prev_exam, last_pct, last_exam) end,
             case when last_pct is not null and last_pct < 35 then format('Mean only %s%% in %s', last_pct, last_exam) end
           ], null) reasons,
           (case when att_recent is not null and att_prev is not null then greatest(att_prev - att_recent, 0) else 0 end) * 1.0
           + least(abs_recent, 10) * 4
           + (case when last_pct is not null and prev_pct is not null then greatest(prev_pct - last_pct, 0) else 0 end) * 1.5
           + (case when last_pct is not null and last_pct < 35 then 10 else 0 end)
           + (case when att_recent is not null and att_recent < 80 then 80 - att_recent else 0 end) risk
      from scored x
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'adm_no', adm_no, 'name', name, 'class', class, 'att_recent', att_recent, 'att_prev', att_prev,
           'abs_recent', abs_recent, 'last_pct', last_pct, 'last_exam', last_exam, 'prev_pct', prev_pct, 'prev_exam', prev_exam,
           'balance', balance, 'risk', round(risk), 'level', case when risk >= 40 then 'high' when risk >= 20 then 'medium' else 'watch' end,
           'reasons', to_jsonb(reasons)) order by risk desc, name), '[]'::jsonb)
    into v_students
    from (select * from flagged where cardinality(reasons) > 0 order by risk desc limit 300) f;

  -- Classes: attendance now vs before, latest exam mean vs the one before, against the school.
  with cl as (
    select s.class, count(*) n from public.students s
     where s.school_id = v_school and s.class is not null and (v_class is null or upper(btrim(s.class)) = upper(v_class))
     group by s.class
  ),
  ca as (
    select s.class,
           round(100.0 * count(*) filter (where a.date > v_today - w and lower(a.status) in ('present', 'late'))
                 / nullif(count(*) filter (where a.date > v_today - w), 0), 1) att_recent,
           round(100.0 * count(*) filter (where a.date <= v_today - w and lower(a.status) in ('present', 'late'))
                 / nullif(count(*) filter (where a.date <= v_today - w), 0), 1) att_prev
      from public.attendance a join public.students s on s.adm_no = a.adm_no
     where s.school_id = v_school and a.date > v_today - w * 4 and a.date <= v_today
     group by s.class
  ),
  ce as (
    select s.class, e.id, e.name, coalesce(e.starts_on, e.created_at::date) d, avg(m.score * 100.0 / nullif(e.out_of, 0)) pct,
           row_number() over (partition by s.class order by coalesce(e.starts_on, e.created_at::date) desc, e.created_at desc) rn
      from public.exam_marks m join public.exams e on e.id = m.exam_id join public.students s on s.adm_no = m.adm_no
     where e.school_id = v_school and not m.absent and m.score is not null
     group by s.class, e.id, e.name, e.starts_on, e.created_at
  ),
  cm as (
    select class, round(max(pct) filter (where rn = 1), 1) last_pct, max(name) filter (where rn = 1) last_exam,
           round(max(pct) filter (where rn = 2), 1) prev_pct, max(name) filter (where rn = 2) prev_exam
      from ce where rn <= 2 group by class
  ),
  sch as (select avg(last_pct) school_pct, avg(att_recent) school_att from cm full join ca using (class))
  select coalesce(jsonb_agg(jsonb_build_object(
           'class', cl.class, 'students', cl.n, 'att_recent', ca.att_recent, 'att_prev', ca.att_prev,
           'att_change', round(ca.att_recent - ca.att_prev, 1),
           'last_pct', cm.last_pct, 'last_exam', cm.last_exam, 'prev_pct', cm.prev_pct, 'prev_exam', cm.prev_exam,
           'pct_change', round(cm.last_pct - cm.prev_pct, 1),
           'vs_school', round(cm.last_pct - sch.school_pct, 1), 'att_vs_school', round(ca.att_recent - sch.school_att, 1),
           'at_risk', (select count(*) from jsonb_array_elements(v_students) e where e ->> 'class' = cl.class),
           'flag', (coalesce(ca.att_prev - ca.att_recent, 0) >= 5 or coalesce(cm.prev_pct - cm.last_pct, 0) >= 5
                    or coalesce(sch.school_pct - cm.last_pct, 0) >= 10))
           order by cl.class), '[]'::jsonb)
    into v_classes
    from cl left join ca on ca.class = cl.class left join cm on cm.class = cl.class cross join sch;

  return jsonb_build_object('generated_at', now(), 'window_days', w, 'class', v_class, 'school_wide', v_lead and v_class is null,
                            'students', v_students, 'classes', v_classes);
end $$;

-- 4. Director's daily brief ------------------------------------------------------------------------
create table if not exists public.director_digests (
  school_id  uuid not null references public.schools(id) on delete cascade,
  day        date not null,
  data       jsonb not null,
  body       text not null,
  sms_count  int not null default 0,
  ai_summary text,
  created_at timestamptz not null default now(),
  primary key (school_id, day)
);
alter table public.director_digests enable row level security;
drop policy if exists director_digests_read on public.director_digests;
create policy director_digests_read on public.director_digests for select to authenticated
  using (school_id = (select public._staff_school()) and ((select public._is_director()) or (select public.can_view_insights())));
grant select on public.director_digests to authenticated;

create or replace function public._digest_data(p_school uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v jsonb; v_week date := p_day - 6;
begin
  select jsonb_build_object(
    'day', p_day,
    'collections', (select jsonb_build_object(
        'total', coalesce(sum(amount) filter (where paid_on = p_day), 0),
        'receipts', count(*) filter (where paid_on = p_day),
        'mpesa', coalesce(sum(amount) filter (where paid_on = p_day and method = 'M-PESA'), 0),
        'cash', coalesce(sum(amount) filter (where paid_on = p_day and method = 'Cash'), 0),
        'bank', coalesce(sum(amount) filter (where paid_on = p_day and method in ('Bank', 'Cheque')), 0),
        'other', coalesce(sum(amount) filter (where paid_on = p_day and method not in ('M-PESA', 'Cash', 'Bank', 'Cheque')), 0),
        'yesterday', coalesce(sum(amount) filter (where paid_on = p_day - 1), 0),
        'week', coalesce(sum(amount) filter (where paid_on between v_week and p_day), 0),
        'month', coalesce(sum(amount) filter (where date_trunc('month', paid_on) = date_trunc('month', p_day)), 0))
      from public.fee_payments where school_id = p_school and status = 'valid' and paid_on between date_trunc('month', p_day)::date - 7 and p_day),
    'outstanding', (select round(coalesce(sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)), 0))
                      from public.fees f join public.students s on s.adm_no = f.adm_no where s.school_id = p_school),
    'unmatched_mpesa', (select count(*) from public.mpesa_transactions where school_id = p_school and status = 'unmatched'),
    'attendance', (select jsonb_build_object(
        'students', (select count(*) from public.students where school_id = p_school),
        'marked', count(distinct a.adm_no),
        'present', count(distinct a.adm_no) filter (where lower(a.status) in ('present', 'late')),
        'absent', count(distinct a.adm_no) filter (where lower(a.status) = 'absent'),
        'late', count(distinct a.adm_no) filter (where lower(a.status) = 'late'),
        'classes_not_marked', (select count(distinct s2.class) from public.students s2
                                where s2.school_id = p_school and s2.class is not null
                                  and not exists (select 1 from public.attendance a2 join public.students s3 on s3.adm_no = a2.adm_no
                                                   where a2.date = p_day and s3.class = s2.class)))
      from public.attendance a join public.students s on s.adm_no = a.adm_no where s.school_id = p_school and a.date = p_day),
    'transport', (select jsonb_build_object(
        'trips', count(*), 'completed', count(*) filter (where t.status = 'completed'),
        'no_shows', (select count(*) from public.student_trip_status m join public.trips t2 on t2.id = m.trip_id
                      where t2.school_id = p_school and t2.trip_date = p_day and m.no_show))
      from public.trips t where t.school_id = p_school and t.trip_date = p_day and t.status <> 'cancelled'),
    'boarding', jsonb_build_object(
        'out_now', (select count(*) from public.exeats where school_id = p_school and status = 'out'),
        'requests', (select count(*) from public.exeats where school_id = p_school and status = 'requested'),
        'sickbay_today', (select count(*) from public.sickbay_visits where school_id = p_school and (visited_at at time zone 'Africa/Nairobi')::date = p_day)))
  into v;
  return v;
exception when undefined_column or undefined_table then
  return coalesce(v, jsonb_build_object('day', p_day));
end $$;

create or replace function public._digest_text(d jsonb, p_school_name text)
returns text language sql immutable
as $$
  select format('%s brief %s: Fees %s (%s receipts; M-PESA %s, cash %s). Week %s, month %s. Present %s/%s, absent %s%s.%s%s',
    coalesce(p_school_name, 'School'), to_char((d ->> 'day')::date, 'Dy DD Mon'),
    public._fmt_kes((d -> 'collections' ->> 'total')::numeric), coalesce(d -> 'collections' ->> 'receipts', '0'),
    public._fmt_kes((d -> 'collections' ->> 'mpesa')::numeric), public._fmt_kes((d -> 'collections' ->> 'cash')::numeric),
    public._fmt_kes((d -> 'collections' ->> 'week')::numeric), public._fmt_kes((d -> 'collections' ->> 'month')::numeric),
    coalesce(d -> 'attendance' ->> 'present', '0'), coalesce(d -> 'attendance' ->> 'students', '0'),
    coalesce(d -> 'attendance' ->> 'absent', '0'),
    case when coalesce((d -> 'attendance' ->> 'classes_not_marked')::int, 0) > 0
         then format(' (%s classes not marked)', d -> 'attendance' ->> 'classes_not_marked') else '' end,
    case when coalesce((d ->> 'unmatched_mpesa')::int, 0) > 0 then format(' %s M-PESA payments to match.', d ->> 'unmatched_mpesa') else '' end,
    case when coalesce((d -> 'transport' ->> 'no_shows')::int, 0) > 0 then format(' %s bus no-shows.', d -> 'transport' ->> 'no_shows') else '' end);
$$;

-- In-app: the Director (or a leader) opens today's brief live.
create or replace function public.director_brief(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_day date; d jsonb; v_name text;
begin
  if v_school is null or not (public._is_director() or public.can_view_insights() or public.can_approve_finance()) then
    raise exception 'Only the School Director and school leaders can see the daily brief' using errcode = '42501';
  end if;
  v_day := coalesce(p_day, (now() at time zone public._school_tz(v_school))::date);
  d := public._digest_data(v_school, v_day);
  select school_name into v_name from public.schools where id = v_school;
  -- Finance totals only for those allowed to see finance.
  if not (public._is_director() or public.can_approve_finance() or public.can_record_payments()) then
    d := d - 'collections' - 'outstanding' - 'unmatched_mpesa';
    return d || jsonb_build_object('text', null, 'past', '[]'::jsonb);
  end if;
  return d || jsonb_build_object('text', public._digest_text(d, v_name),
    'past', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'data', data, 'ai_summary', ai_summary) order by day desc)
                        from (select * from public.director_digests where school_id = v_school and day < v_day order by day desc limit 14) x), '[]'::jsonb));
end $$;

-- Cron: every evening build the brief, keep it and SMS the Director.
create or replace function public._send_director_digests(p_school uuid default null)
returns int language plpgsql security definer set search_path = public
as $$
declare sc record; d jsonb; v_body text; v_day date; v_n int := 0; v_sms int; a record; v_phone text;
begin
  for sc in select s.id, s.school_name from public.schools s
             where (p_school is null or s.id = p_school)
               and coalesce((select c.director_digest from public.comm_settings c where c.school_id = s.id), true)
               and exists (select 1 from public.students st where st.school_id = s.id) loop
    begin
      v_day := (now() at time zone public._school_tz(sc.id))::date;
      if exists (select 1 from public.director_digests where school_id = sc.id and day = v_day) then continue; end if;
      d := public._digest_data(sc.id, v_day);
      v_body := public._digest_text(d, sc.school_name);
      v_sms := 0;
      if coalesce((select c.digest_channel from public.comm_settings c where c.school_id = sc.id), 'both') in ('sms', 'both') then
        for a in select ar.phone, ar.teacher_tsc_number from public.admin_roles ar
                  where ar.school_id = sc.id and lower(ar.role) = 'school director' loop
          v_phone := coalesce(public._norm_phone(a.phone),
                              (select public._teacher_phone(to_jsonb(t)) from public.teachers t where t.tsc_number = a.teacher_tsc_number limit 1));
          if public._queue_sms(sc.id, v_phone, v_body, 'digest:' || v_day) then v_sms := v_sms + 1; end if;
        end loop;
      end if;
      insert into public.director_digests (school_id, day, data, body, sms_count) values (sc.id, v_day, d, v_body, v_sms)
      on conflict do nothing;
      v_n := v_n + 1;
    exception when others then
      raise warning 'digest for % skipped: %', sc.id, sqlerrm;
    end;
  end loop;
  return v_n;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'director-digest';
    perform cron.schedule('director-digest', '30 15 * * *', 'select public._send_director_digests(null)');   -- 18:30 Nairobi
  end if;
end $$;

-- 5. AI: usage limits and saved documents --------------------------------------------------------
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null default current_date,
  task    text not null default 'chat',
  calls   int  not null default 0,
  primary key (user_id, day, task)
);
alter table public.ai_usage enable row level security;
drop policy if exists ai_usage_own on public.ai_usage;
create policy ai_usage_own on public.ai_usage for select to authenticated using (user_id = (select auth.uid()));
grant select on public.ai_usage to authenticated;

-- Called by the ai-assist function with the user's token: counts the call or refuses past the day's limit.
create or replace function public.ai_take(p_task text, p_limit int default 80)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_calls int; v_role text; v_school uuid := public._staff_school();
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select role into v_role from public.users where id = auth.uid();
  if v_school is null and coalesce(v_role, '') not in ('teacher', 'admin') then
    raise exception 'AI tools are for school staff' using errcode = '42501';
  end if;
  if p_task = 'warnings_summary' and not (public.can_view_insights() or public._is_director() or public._my_class() is not null) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  insert into public.ai_usage (user_id, day, task, calls) values (auth.uid(), current_date, coalesce(p_task, 'chat'), 1)
  on conflict (user_id, day, task) do update set calls = ai_usage.calls + 1
  returning calls into v_calls;
  if (select sum(calls) from public.ai_usage where user_id = auth.uid() and day = current_date) > least(greatest(coalesce(p_limit, 80), 1), 500) then
    raise exception 'Daily AI limit reached. Try again tomorrow.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('school_id', v_school, 'calls', v_calls,
    'school_name', (select school_name from public.schools where id = v_school),
    'teacher', public._caller_teacher() ->> 'name');
end $$;

create table if not exists public.ai_documents (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  school_id  uuid references public.schools(id) on delete cascade,
  kind       text not null check (kind in ('lesson_plan', 'scheme_of_work', 'questions', 'marking', 'chat', 'warnings_summary')),
  title      text not null,
  input      jsonb not null default '{}'::jsonb,
  content    text not null,
  shared     boolean not null default false,     -- visible to colleagues at the same school
  created_at timestamptz not null default now()
);
create index if not exists ai_documents_owner_idx on public.ai_documents (owner, created_at desc);
alter table public.ai_documents enable row level security;
drop policy if exists ai_documents_read on public.ai_documents;
create policy ai_documents_read on public.ai_documents for select to authenticated
  using (owner = (select auth.uid()) or (shared and school_id = (select public._staff_school())));
drop policy if exists ai_documents_write on public.ai_documents;
create policy ai_documents_write on public.ai_documents for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
grant select, insert, update, delete on public.ai_documents to authenticated;

-- The AI summary of the brief is saved by the Director's app.
create or replace function public.save_brief_summary(p_day date, p_summary text)
returns void language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); d jsonb; v_name text;
begin
  if v_school is null or not (public._is_director() or public.can_view_insights()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.director_digests where school_id = v_school and day = p_day) then
    d := public._digest_data(v_school, p_day);
    select school_name into v_name from public.schools where id = v_school;
    insert into public.director_digests (school_id, day, data, body) values (v_school, p_day, d, public._digest_text(d, v_name))
    on conflict do nothing;
  end if;
  update public.director_digests set ai_summary = left(p_summary, 4000) where school_id = v_school and day = p_day;
end $$;

-- 6. staff_tools: what the app shows ---------------------------------------------------------------
create or replace function public.staff_tools()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); t jsonb := public._caller_teacher();
begin
  if v_school is null then return jsonb_build_object('staff', false); end if;
  return jsonb_build_object(
    'staff', true,
    'school_id', v_school,
    'teacher_id', t ->> 'id',
    'tsc', t ->> 'tsc_number',
    'can_message', public.can_message(),
    'class_teacher_of', public._my_class(),
    'can_manage_exams', public.can_manage_exams(),
    'can_enter_marks', t is not null or public.can_manage_exams(),
    'can_manage_boarding', public.can_manage_boarding(),
    'can_manage_timetable', public.can_manage_timetable(),
    'can_rollcall', true,
    'can_sickbay', public.can_sickbay(),
    'can_view_insights', public.can_view_insights(),
    'is_director', public._is_director(),
    'can_see_brief', public._is_director() or public.can_view_insights() or public.can_approve_finance(),
    'can_use_ai', t is not null or public.can_view_insights(),
    'has_bus_duty', exists (select 1 from public.trips tr
                             where tr.school_id = v_school and tr.trip_date = (now() at time zone public._school_tz(v_school))::date
                               and tr.status <> 'cancelled' and public._can_mark_trip(tr.id)),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

-- 7. Grants -------------------------------------------------------------------------------------------
revoke all on function public._send_arrival(uuid, text, date, timestamptz, text) from public, anon, authenticated;
revoke all on function public._digest_data(uuid, date) from public, anon, authenticated;
revoke all on function public._send_director_digests(uuid) from public, anon, authenticated;
grant execute on function public._send_director_digests(uuid) to service_role;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_school_tz', 'can_view_insights', '_can_mark_trip', 'my_register_trips', 'trip_manifest', 'mark_rider',
                                'child_trip_history', 'early_warnings', 'director_brief', 'ai_take', 'save_brief_summary',
                                'staff_tools', '_digest_text') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
