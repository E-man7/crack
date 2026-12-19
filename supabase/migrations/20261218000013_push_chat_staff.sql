-- Push notifications for every notice, parent–teacher chat, and staff attendance + leave.
-- Run after 20261218000012_channels_billing_giving.sql. Safe to run twice.

-- ═════════════════════════════════════ PART A: PUSH FOR EVERY NOTICE ═════════════════════════════════════
-- notifications row → push_outbox → (pg_net ping) → push-send edge function → Expo → phone.
do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net could not be enabled (%). Turn it on under Database → Extensions, or push will wait.', sqlerrm;
end $$;

-- The address and shared secret the database uses to wake the push-send function. Nobody but the server reads it.
create table if not exists public.push_config (
  id         boolean primary key default true check (id),
  url        text not null default 'https://mgtkcujpiitudmzldjsy.supabase.co/functions/v1/push-send',
  secret     text not null default md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text),
  updated_at timestamptz not null default now()
);
insert into public.push_config (id) values (true) on conflict do nothing;

create table if not exists public.push_outbox (
  id         bigserial primary key,
  school_id  uuid references public.schools(id) on delete cascade,
  audience   text not null check (audience in ('all', 'class', 'student', 'parent', 'teacher', 'class_teacher', 'user')),
  rid        text,
  title      text not null,
  body       text,
  data       jsonb not null default '{}'::jsonb,
  sender     uuid,
  collapse   text,
  send_after timestamptz not null default now(),
  status     text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  attempts   int not null default 0,
  devices    int,
  error      text,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists push_outbox_due_idx on public.push_outbox (send_after) where status = 'queued';
create index if not exists push_outbox_created_idx on public.push_outbox (created_at);
alter table public.push_config enable row level security;
alter table public.push_outbox enable row level security;
revoke all on public.push_config, public.push_outbox from anon, authenticated;

-- Wake the sender once per transaction. Never fails the caller: the minute sweep retries.
create or replace function public._push_ping()
returns void language plpgsql security definer set search_path = public
as $$
declare c public.push_config; v_tx text := txid_current()::text;
begin
  if current_setting('school360.push_ping', true) is not distinct from v_tx then return; end if;
  perform set_config('school360.push_ping', v_tx, true);
  select * into c from public.push_config where id;
  perform net.http_post(url := c.url, body := '{}'::jsonb, params := '{}'::jsonb,
                        headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.secret),
                        timeout_milliseconds := 5000);
exception when others then
  raise warning 'push ping: %', sqlerrm;
end $$;

create or replace function public._push_queue(p_school uuid, p_audience text, p_rid text, p_title text, p_body text,
                                              p_data jsonb default '{}'::jsonb, p_after timestamptz default null, p_collapse text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_collapse is not null and exists (select 1 from public.push_outbox where status = 'queued' and collapse = p_collapse
                                          and audience = p_audience and rid is not distinct from p_rid) then return; end if;
  insert into public.push_outbox (school_id, audience, rid, title, body, data, sender, collapse, send_after)
  values (p_school, p_audience, p_rid, left(p_title, 120), left(p_body, 400), coalesce(p_data, '{}'::jsonb), auth.uid(), p_collapse, coalesce(p_after, now()));
  if p_after is null or p_after <= now() then perform public._push_ping(); end if;
end $$;

create or replace function public._notification_push()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_type text := replace(coalesce(new.recipient_type, ''), '-', '_');
begin
  -- Live bus alerts are already pushed by the GPS function; don't send them twice.
  if new.created_by = 'transport' and auth.uid() is null then return new; end if;
  if v_type in ('all', 'class', 'student', 'teacher', 'class_teacher') and new.school_id is not null then
    perform public._push_queue(new.school_id, v_type, nullif(btrim(new.recipient_id::text), ''), coalesce(new.title, 'School notice'), new.content,
                               jsonb_build_object('type', 'notice'));
  end if;
  return new;
exception when others then
  raise warning 'push for notice: %', sqlerrm;   -- a push problem must never block the notice itself
  return new;
end $$;
drop trigger if exists notification_push on public.notifications;
create trigger notification_push after insert on public.notifications for each row execute function public._notification_push();

-- A parent / student login's children (same rule as _my_children_set, for any user).
create or replace function public._children_of(p_user uuid)
returns setof text language sql stable security definer set search_path = public
as $$
  with base as (
    select nullif(u.adm_no::text, '') as adm_no from public.users u where u.id = p_user and u.role in ('parent', 'student')
    union
    select pc.adm_no from public.parent_children pc join public.users u on u.id = pc.user_id and u.role = 'parent' where pc.user_id = p_user)
  select adm_no from base where adm_no is not null
  union
  select fl.sibling from public.family_links fl join public.users u on u.id = p_user and u.role = 'parent'
   where fl.adm_no in (select adm_no from base where adm_no is not null);
$$;

-- Who gets a push: user, and the child it is about.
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
           and (p.audience = 'all'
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

-- push-send takes a batch: [{id, messages: [{to, title, body, data}]}]. Rows stay "sending" until push_done.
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
             where o.sender is null or r.user_id <> o.sender or o.audience = 'user'
             order by t.token, r.adm_no) q;
    update public.push_outbox set status = case when v_msgs = '[]'::jsonb then 'sent' else 'sending' end,
           attempts = attempts + 1, claimed_at = now(), devices = jsonb_array_length(v_msgs) where id = o.id;
    if v_msgs <> '[]'::jsonb then v_out := v_out || jsonb_build_array(jsonb_build_object('id', o.id, 'messages', v_msgs)); end if;
  end loop;
  return v_out;
end $$;

create or replace function public.push_done(p_ids bigint[], p_error text default null, p_stale text[] default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.push_outbox set status = case when p_error is null then 'sent' when attempts >= 3 then 'failed' else 'queued' end,
         send_after = case when p_error is null then send_after else now() + interval '2 minutes' end, error = left(p_error, 300)
   where id = any (p_ids) and status = 'sending';
  if p_stale is not null then delete from public.push_tokens where token = any (p_stale); end if;
end $$;

create or replace function public.push_secret_ok(p_secret text)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.push_config where id and secret = p_secret) $$;

create or replace function public._push_sweep()
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.push_outbox set status = case when attempts >= 3 then 'failed' else 'queued' end
   where status = 'sending' and claimed_at < now() - interval '5 minutes';
  delete from public.push_outbox where created_at < now() - interval '7 days' and status in ('sent', 'failed');
  if exists (select 1 from public.push_outbox where status = 'queued' and send_after <= now()) then perform public._push_ping(); end if;
end $$;

-- Settings screen: is push working here?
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
        select coalesce(sum(devices), 0) from public.push_outbox where school_id = v_school and status = 'sent') end,
    'failed_7d', case when v_school is not null and public.can_message() then (
        select count(*) from public.push_outbox where school_id = v_school and status = 'failed') end,
    'waiting', case when v_school is not null and public.can_message() then (
        select count(*) from public.push_outbox where school_id = v_school and status in ('queued', 'sending') and send_after <= now() - interval '2 minutes') end);
end $$;

create or replace function public.push_test()
returns int language plpgsql security definer set search_path = public
as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select count(*) into n from public.push_tokens where user_id = auth.uid();
  if n > 0 then
    perform public._push_queue(public._staff_school(), 'user', auth.uid()::text, 'Test notification', 'Push notifications are working on this phone.',
                               jsonb_build_object('type', 'test'), null, 'test:' || auth.uid());
  end if;
  return n;
end $$;

-- ═════════════════════════════════════ PART B: PARENT–TEACHER CHAT ═════════════════════════════════════
create table if not exists public.chat_settings (
  school_id       uuid primary key references public.schools(id) on delete cascade,
  enabled         boolean not null default true,
  parents_start   boolean not null default true,      -- false: only teachers open a conversation
  quiet_from      time not null default '18:30',
  quiet_to        time not null default '07:00',
  quiet_weekends  boolean not null default true,
  updated_at      timestamptz not null default now()
);
create table if not exists public.chat_threads (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  adm_no          text not null,
  teacher_tsc     text not null,
  last_at         timestamptz,
  last_side       text,
  last_body       text,
  parent_read_at  timestamptz,
  teacher_read_at timestamptz,
  closed          boolean not null default false,
  closed_by_name  text,
  reported_at     timestamptz,
  reported_by     text,
  report_reason   text,
  created_at      timestamptz not null default now(),
  unique (school_id, adm_no, teacher_tsc)
);
create index if not exists chat_threads_teacher_idx on public.chat_threads (teacher_tsc, last_at desc);
create index if not exists chat_threads_adm_idx on public.chat_threads (adm_no, last_at desc);
create table if not exists public.chat_messages (
  id              bigserial primary key,
  thread_id       uuid not null references public.chat_threads(id) on delete cascade,
  side            text not null check (side in ('parent', 'teacher')),
  sender_id       uuid,
  sender_name     text,
  body            text not null check (length(body) between 1 and 2000),
  created_at      timestamptz not null default now(),
  removed_at      timestamptz,
  removed_by_name text
);
create index if not exists chat_messages_thread_idx on public.chat_messages (thread_id, id desc);
create index if not exists chat_messages_sender_idx on public.chat_messages (sender_id, created_at desc);
-- Every time the office opens a conversation it is written down.
create table if not exists public.chat_reviews (
  id            bigserial primary key,
  thread_id     uuid not null references public.chat_threads(id) on delete cascade,
  school_id     uuid not null,
  reviewer      uuid,
  reviewer_name text,
  reason        text not null,
  created_at    timestamptz not null default now()
);
create index if not exists chat_reviews_thread_idx on public.chat_reviews (thread_id, created_at desc);
do $$ declare t text; begin
  foreach t in array array['chat_settings', 'chat_threads', 'chat_messages', 'chat_reviews'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

create or replace function public.can_review_chat()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal']) $$;

create or replace function public._chat_settings(p_school uuid)
returns public.chat_settings language plpgsql stable security definer set search_path = public
as $$
declare s public.chat_settings;
begin
  select * into s from public.chat_settings where school_id = p_school;
  if not found then
    s.school_id := p_school; s.enabled := true; s.parents_start := true; s.quiet_from := '18:30'; s.quiet_to := '07:00'; s.quiet_weekends := true;
  end if;
  return s;
end $$;

-- When the next notification may ring: null = now.
create or replace function public._chat_quiet_until(p_school uuid, p_at timestamptz default now())
returns timestamptz language plpgsql stable security definer set search_path = public
as $$
declare s public.chat_settings := public._chat_settings(p_school); tz text := coalesce(public._school_tz(p_school), 'Africa/Nairobi');
        l timestamp := p_at at time zone tz; e timestamp; t time := l::time;
begin
  if s.quiet_from < s.quiet_to then
    if t >= s.quiet_from and t < s.quiet_to then e := l::date + s.quiet_to; end if;
  elsif s.quiet_from > s.quiet_to then
    if t >= s.quiet_from then e := (l::date + 1) + s.quiet_to; elsif t < s.quiet_to then e := l::date + s.quiet_to; end if;
  end if;
  if s.quiet_weekends then
    if e is null and extract(isodow from l) >= 6 then e := l::date + s.quiet_to; end if;
    while e is not null and extract(isodow from e) >= 6 loop e := e + interval '1 day'; end loop;
  end if;
  if e is null or e <= l then return null; end if;
  return e at time zone tz;
end $$;

-- The teachers of a child: class teacher + everyone who teaches the class on the timetable.
create or replace function public._chat_teachers(p_adm text)
returns table (tsc text, name text, subjects text, is_class_teacher boolean) language sql stable security definer set search_path = public
as $$
  select t.tsc_number::text, t.name,
         (select string_agg(distinct x.subject, ', ') from public.timetable x where x.teacher_id = t.id and x.school_id = s.school_id
             and upper(btrim(x.class_name)) = upper(btrim(s.class))),
         coalesce(upper(btrim(t.class_teacher)) = upper(btrim(s.class)), false)
    from public.students s join public.teachers t on t.school_id = s.school_id
   where s.adm_no::text = p_adm and t.tsc_number is not null
     and (upper(btrim(t.class_teacher)) = upper(btrim(s.class))
          or exists (select 1 from public.timetable x where x.teacher_id = t.id and x.school_id = s.school_id
                      and upper(btrim(x.class_name)) = upper(btrim(s.class))));
$$;

create or replace function public._is_parent()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.users where id = auth.uid() and role = 'parent') $$;

-- 'parent' | 'teacher' | null for the signed-in user on a conversation.
create or replace function public._chat_side(t public.chat_threads)
returns text language sql stable security definer set search_path = public
as $$
  select case
    when public._is_parent() and t.adm_no in (select public._my_children_set()) then 'parent'
    when t.teacher_tsc = public._caller_tsc() and exists (select 1 from public.teachers x where x.tsc_number::text = t.teacher_tsc and x.school_id = t.school_id) then 'teacher'
  end;
$$;

create or replace function public._chat_row(t public.chat_threads, p_side text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', t.id, 'adm_no', t.adm_no, 'student', s.name, 'class', s.class,
    'teacher', te.name, 'teacher_tsc', t.teacher_tsc,
    'subjects', (select q.subjects from public._chat_teachers(t.adm_no) q where q.tsc = t.teacher_tsc limit 1),
    'last_at', t.last_at, 'last_body', t.last_body, 'last_side', t.last_side, 'closed', t.closed, 'reported', t.reported_at is not null,
    'unread', (select count(*) from public.chat_messages m where m.thread_id = t.id and m.removed_at is null and m.side <> p_side
                and m.created_at > coalesce(case p_side when 'parent' then t.parent_read_at else t.teacher_read_at end, '-infinity')))
    from (select 1) one left join public.students s on s.adm_no::text = t.adm_no
    left join lateral (select name from public.teachers where tsc_number::text = t.teacher_tsc and school_id = t.school_id limit 1) te on true;
$$;

create or replace function public.chat_unread()
returns int language sql stable security definer set search_path = public
as $$
  select count(*)::int from public.chat_messages m join public.chat_threads t on t.id = m.thread_id
   where m.removed_at is null and (
     (m.side = 'teacher' and public._is_parent() and t.adm_no in (select public._my_children_set()) and m.created_at > coalesce(t.parent_read_at, '-infinity'))
     or (m.side = 'parent' and t.teacher_tsc = public._caller_tsc() and m.created_at > coalesce(t.teacher_read_at, '-infinity')));
$$;

-- Conversations + the people you may write to.
create or replace function public.chat_home()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_tsc text := public._caller_tsc(); v_school uuid; s public.chat_settings;
begin
  if public._is_parent() then
    return jsonb_build_object('side', 'parent',
      'threads', coalesce((select jsonb_agg(public._chat_row(t, 'parent') order by t.last_at desc nulls last)
                             from public.chat_threads t where t.adm_no in (select public._my_children_set())), '[]'::jsonb),
      'children', coalesce((select jsonb_agg(jsonb_build_object('adm_no', st.adm_no, 'name', st.name, 'class', st.class,
                              'enabled', (public._chat_settings(st.school_id)).enabled, 'can_start', (public._chat_settings(st.school_id)).parents_start,
                              'teachers', coalesce((select jsonb_agg(to_jsonb(q) order by q.is_class_teacher desc, q.name) from public._chat_teachers(st.adm_no::text) q), '[]'::jsonb))
                            order by st.name)
                             from public.students st where st.adm_no::text in (select public._my_children_set())), '[]'::jsonb));
  end if;
  v_school := public._staff_school();
  if v_school is null then return jsonb_build_object('side', null); end if;
  s := public._chat_settings(v_school);
  return jsonb_build_object('side', case when v_tsc is not null then 'teacher' end, 'enabled', s.enabled, 'can_review', public.can_review_chat(),
    'settings', case when public.can_review_chat() then to_jsonb(s) end,
    'quiet_until', public._chat_quiet_until(v_school),
    'threads', case when v_tsc is null then '[]'::jsonb else coalesce((select jsonb_agg(public._chat_row(t, 'teacher') order by t.last_at desc nulls last)
                  from public.chat_threads t where t.teacher_tsc = v_tsc and t.school_id = v_school), '[]'::jsonb) end);
end $$;

-- A teacher looks for a learner they teach.
create or replace function public.chat_students(p_q text default null)
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(x.j order by x.class, x.name), '[]'::jsonb) from (
    select s.class, s.name, jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class,
             'has_parent', exists (select 1 from public.users u where u.adm_no::text = s.adm_no::text and u.role = 'parent')
                           or exists (select 1 from public.parent_children pc where pc.adm_no = s.adm_no::text)
                           or exists (select 1 from public.family_links fl join public.users u on u.adm_no::text = fl.adm_no and u.role = 'parent'
                                       where fl.sibling = s.adm_no::text)) j
      from public.students s join public.teachers t on t.school_id = s.school_id and t.tsc_number::text = public._caller_tsc()
     where s.school_id = public._staff_school()
       and (upper(btrim(t.class_teacher)) = upper(btrim(s.class))
            or exists (select 1 from public.timetable x where x.teacher_id = t.id and x.school_id = s.school_id and upper(btrim(x.class_name)) = upper(btrim(s.class))))
       and (coalesce(btrim(p_q), '') = '' or s.name ilike '%' || btrim(p_q) || '%' or s.adm_no::text ilike btrim(p_q) || '%' or upper(btrim(s.class)) = upper(btrim(p_q)))
     order by s.class, s.name limit 80) x;
$$;

create or replace function public.chat_open(p_adm text, p_tsc text default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_school uuid; v_tsc text; v_parent boolean := public._is_parent(); s public.chat_settings; v_id uuid;
begin
  select school_id into v_school from public.students where adm_no::text = p_adm;
  if v_school is null then raise exception 'Student not found'; end if;
  if v_parent then
    if p_adm not in (select public._my_children_set()) then raise exception 'Student not found' using errcode = '42501'; end if;
    v_tsc := p_tsc;
  else
    v_tsc := public._caller_tsc();
    if v_tsc is null or v_school is distinct from public._staff_school() then raise exception 'Only teachers and parents can use chat' using errcode = '42501'; end if;
  end if;
  if not exists (select 1 from public._chat_teachers(p_adm) q where q.tsc = v_tsc) then
    raise exception '%', case when v_parent then 'That teacher does not teach this child' else 'You can only write to parents of learners you teach' end;
  end if;
  select id into v_id from public.chat_threads where school_id = v_school and adm_no = p_adm and teacher_tsc = v_tsc;
  if v_id is not null then return v_id; end if;
  s := public._chat_settings(v_school);
  if not s.enabled then raise exception 'The school has turned chat off'; end if;
  if v_parent and not s.parents_start then raise exception 'At this school the teacher starts the conversation. Please call the office.'; end if;
  insert into public.chat_threads (school_id, adm_no, teacher_tsc) values (v_school, p_adm, v_tsc)
  on conflict (school_id, adm_no, teacher_tsc) do update set teacher_tsc = excluded.teacher_tsc returning id into v_id;
  return v_id;
end $$;

-- Messages of one conversation (newest page, or older than p_before) and mark it read.
create or replace function public.chat_thread(p_id uuid, p_before bigint default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads; v_side text; s public.chat_settings; v_linked boolean;
begin
  select * into t from public.chat_threads where id = p_id;
  v_side := public._chat_side(t);
  if t.id is null or v_side is null then raise exception 'Conversation not found' using errcode = '42501'; end if;
  if v_side = 'parent' then update public.chat_threads set parent_read_at = now() where id = t.id;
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
  else v_name := 'Parent'; end if;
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

-- Either side can ask the office to look.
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
  perform public._notify_office(t.school_id, array['School Director', 'School Admin', 'Principal', 'Deputy Principal'],
                                'Chat reported', 'A parent–teacher conversation was reported to the office. Open Chat → Office review.');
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
       where t.school_id = v_school
         and (coalesce(btrim(p_q), '') = '' or s.name ilike '%' || btrim(p_q) || '%' or te.name ilike '%' || btrim(p_q) || '%' or t.adm_no ilike btrim(p_q) || '%')
       order by (t.reported_at is not null) desc, t.last_at desc nulls last limit 200) x), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('by', r.reviewer_name, 'reason', r.reason, 'at', r.created_at,
                 'student', (select s.name from public.chat_threads t join public.students s on s.adm_no::text = t.adm_no where t.id = r.thread_id)) order by r.id desc)
                 from (select * from public.chat_reviews where school_id = v_school order by id desc limit 50) r), '[]'::jsonb));
end $$;

-- The office reads a conversation: a reason is required and kept.
create or replace function public.chat_review(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare t public.chat_threads;
begin
  select * into t from public.chat_threads where id = p_id and school_id = public._staff_school();
  if t.id is null or not public.can_review_chat() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why you are opening this conversation'; end if;
  insert into public.chat_reviews (thread_id, school_id, reviewer, reviewer_name, reason) values (t.id, t.school_id, auth.uid(), public._caller_name(), left(btrim(p_reason), 300));
  return public._chat_row(t, 'teacher') || jsonb_build_object('reported_at', t.reported_at, 'reported_by', t.reported_by, 'report_reason', t.report_reason,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'side', m.side, 'name', m.sender_name, 'body', m.body, 'removed', m.removed_at is not null,
                            'removed_by', m.removed_by_name, 'at', m.created_at) order by m.id)
                            from (select * from public.chat_messages where thread_id = t.id order by id desc limit 500) m), '[]'::jsonb));
end $$;

create or replace function public.chat_office_action(p_id uuid, p_action text, p_message bigint default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_review_chat() or not exists (select 1 from public.chat_threads where id = p_id and school_id = public._staff_school()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_action = 'close' then update public.chat_threads set closed = true, closed_by_name = public._caller_name() where id = p_id;
  elsif p_action = 'reopen' then update public.chat_threads set closed = false, closed_by_name = null where id = p_id;
  elsif p_action = 'resolve' then update public.chat_threads set reported_at = null, reported_by = null, report_reason = null where id = p_id;
  elsif p_action = 'remove' then
    update public.chat_messages set removed_at = now(), removed_by_name = public._caller_name() where id = p_message and thread_id = p_id and removed_at is null;
    update public.chat_threads t set last_body = (select left(m.body, 120) from public.chat_messages m where m.thread_id = t.id and m.removed_at is null order by m.id desc limit 1)
     where t.id = p_id;
  else raise exception 'Unknown action'; end if;
end $$;

create or replace function public.chat_save_settings(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.chat_settings;
begin
  if v_school is null or not public.can_review_chat() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.chat_settings (school_id) values (v_school) on conflict do nothing;
  update public.chat_settings set enabled = coalesce((p ->> 'enabled')::boolean, enabled), parents_start = coalesce((p ->> 'parents_start')::boolean, parents_start),
         quiet_from = coalesce(nullif(p ->> 'quiet_from', '')::time, quiet_from), quiet_to = coalesce(nullif(p ->> 'quiet_to', '')::time, quiet_to),
         quiet_weekends = coalesce((p ->> 'quiet_weekends')::boolean, quiet_weekends), updated_at = now()
   where school_id = v_school returning * into s;
  return to_jsonb(s);
end $$;

-- ═════════════════════════════════════ PART C: STAFF ATTENDANCE AND LEAVE ═════════════════════════════════════
create table if not exists public.staff_att_settings (
  school_id   uuid primary key references public.schools(id) on delete cascade,
  lat         double precision check (lat between -90 and 90),
  lng         double precision check (lng between -180 and 180),
  radius_m    int not null default 200 check (radius_m between 50 and 5000),
  by_location boolean not null default true,
  by_code     boolean not null default true,
  work_start  time not null default '07:30',
  grace_min   int not null default 10 check (grace_min between 0 and 240),
  work_end    time not null default '16:30',
  work_days   int[] not null default '{1,2,3,4,5}',            -- 1 = Monday … 7 = Sunday
  secret      text not null default md5(gen_random_uuid()::text || random()::text),
  updated_at  timestamptz not null default now()
);
create table if not exists public.staff_attendance (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  person_key   text not null,                                   -- teacher:<TSC> | admin:<admin id> | staff:<payroll id>
  name         text,
  day          date not null,
  in_at        timestamptz,
  out_at       timestamptz,
  in_method    text,
  out_method   text,
  in_distance  int,
  out_distance int,
  late_min     int not null default 0,
  marked       text check (marked in ('present', 'absent')),    -- set by the office
  edited_by_name text,
  note         text,
  unique (school_id, person_key, day)
);
create index if not exists staff_attendance_day_idx on public.staff_attendance (school_id, day);
create table if not exists public.staff_code_tries (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index if not exists staff_code_tries_idx on public.staff_code_tries (user_id, at);
create table if not exists public.leave_types (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null,
  days_per_year numeric check (days_per_year is null or days_per_year >= 0),   -- null = no limit
  paid          boolean not null default true,
  calendar_days boolean not null default false,                                -- maternity etc. count weekends too
  active        boolean not null default true,
  sort          int not null default 0,
  unique (school_id, name)
);
create table if not exists public.leave_requests (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  person_key      text not null,
  name            text not null,
  user_id         uuid,
  type_id         uuid references public.leave_types(id) on delete set null,
  type_name       text not null,
  paid            boolean not null default true,
  starts_on       date not null,
  ends_on         date not null,
  half_day        boolean not null default false,
  days            numeric not null,
  reason          text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by_name text,
  decided_at      timestamptz,
  decision_note   text,
  created_at      timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index if not exists leave_requests_school_idx on public.leave_requests (school_id, status, starts_on);
create index if not exists leave_requests_person_idx on public.leave_requests (person_key, starts_on);
do $$ declare t text; begin
  foreach t in array array['staff_att_settings', 'staff_attendance', 'staff_code_tries', 'leave_types', 'leave_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Leave and attendance only. Not can_manage_staff(), which also guards who may hand out school roles.
create or replace function public.can_manage_leave()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal']) $$;

-- Tell the people holding a role: teachers with the role in their inbox (and push), office staff by push.
create or replace function public._notify_office(p_school uuid, p_roles text[], p_title text, p_body text)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  for r in select distinct a.teacher_tsc_number::text tsc from public.admin_roles a
            where a.school_id = p_school and a.teacher_tsc_number is not null and lower(a.role) = any (select lower(x) from unnest(p_roles) x) loop
    perform public._notify(p_school, 'teacher', r.tsc, p_title, p_body, 'School360');
  end loop;
  for r in select distinct u.id from public.admin_roles a join public.schools s on s.id = a.school_id
             join public.users u on u.admid = a.admid and u.role = 'admin' and u.school = s.school_name
            where a.school_id = p_school and a.admid is not null and lower(a.role) = any (select lower(x) from unnest(p_roles) x) loop
    perform public._push_queue(p_school, 'user', r.id::text, p_title, p_body, jsonb_build_object('type', 'office'));
  end loop;
end $$;

create or replace function public._notify_person(p_school uuid, p_key text, p_user uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_key like 'teacher:%' then perform public._notify(p_school, 'teacher', substr(p_key, 9), p_title, p_body, 'School office');
  elsif p_user is not null then perform public._push_queue(p_school, 'user', p_user::text, p_title, p_body, jsonb_build_object('type', 'leave')); end if;
end $$;

-- Everyone who works here: teachers, office staff, and others on the payroll list (names only, never pay).
create or replace function public._staff_people(p_school uuid)
returns table (person_key text, name text, job text, teacher_id bigint) language sql stable security definer set search_path = public
as $$
  select 'teacher:' || t.tsc_number, t.name,
         coalesce((select string_agg(distinct a.role, ', ') from public.admin_roles a where a.school_id = p_school and a.teacher_tsc_number::text = t.tsc_number::text), 'Teacher'), t.id::bigint
    from public.teachers t where t.school_id = p_school and t.tsc_number is not null
  union all
  select 'admin:' || a.admid, min(a.name), string_agg(distinct a.role, ', '), null
    from public.admin_roles a where a.school_id = p_school and a.admid is not null and a.teacher_tsc_number is null group by a.admid
  union all
  select 'staff:' || p.id, p.name, coalesce(p.job_title, initcap(p.kind)), null
    from public.payroll_staff p where p.school_id = p_school and p.active and p.kind in ('other', 'driver');
$$;

create or replace function public._my_person_key()
returns text language sql stable security definer set search_path = public
as $$ select coalesce('teacher:' || public._caller_tsc(), 'admin:' || (public._caller_admin()).admid) $$;

create or replace function public._att_settings(p_school uuid)
returns public.staff_att_settings language plpgsql security definer set search_path = public
as $$
declare s public.staff_att_settings;
begin
  insert into public.staff_att_settings (school_id) values (p_school) on conflict do nothing;
  select * into s from public.staff_att_settings where school_id = p_school;
  return s;
end $$;

create or replace function public._leave_types(p_school uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from public.leave_types where school_id = p_school) then return; end if;
  -- Starting points from the Employment Act; every school can change them.
  insert into public.leave_types (school_id, name, days_per_year, paid, calendar_days, sort) values
    (p_school, 'Annual leave', 21, true, false, 1), (p_school, 'Sick leave', 14, true, false, 2),
    (p_school, 'Maternity leave', 90, true, true, 3), (p_school, 'Paternity leave', 14, true, true, 4),
    (p_school, 'Compassionate leave', 5, true, false, 5), (p_school, 'Official duty / training', null, true, false, 6),
    (p_school, 'Unpaid leave', null, false, false, 7)
  on conflict do nothing;
end $$;

create or replace function public._work_days_between(p_school uuid, p_from date, p_to date)
returns int language sql stable security definer set search_path = public
as $$
  select count(*)::int from generate_series(p_from, p_to, interval '1 day') d
   where extract(isodow from d)::int = any (coalesce((select work_days from public.staff_att_settings where school_id = p_school), '{1,2,3,4,5}'));
$$;

create or replace function public._on_leave(p_school uuid, p_key text, p_day date)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.leave_requests where school_id = p_school and person_key = p_key and status = 'approved' and p_day between starts_on and ends_on) $$;

-- For parents in chat: the teacher is away until this date (no reason given).
create or replace function public._away_until(p_school uuid, p_key text)
returns date language sql stable security definer set search_path = public
as $$ select max(ends_on) from public.leave_requests where school_id = p_school and person_key = p_key and status = 'approved' and not half_day
        and (now() at time zone public._school_tz(p_school))::date between starts_on and ends_on $$;

-- The 6-digit code on the office screen: changes every 30 seconds.
create or replace function public._staff_code(p_secret text, p_window bigint)
returns text language sql immutable
as $$ select lpad(((('x' || substr(md5(p_secret || ':' || p_window), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0') $$;

create or replace function public.staff_clock_code()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.staff_att_settings; w bigint := floor(extract(epoch from clock_timestamp()) / 30);
begin
  if v_school is null or not public.can_message() then raise exception 'Only the office can show the code' using errcode = '42501'; end if;
  s := public._att_settings(v_school);
  if not s.by_code then raise exception 'Clocking in by code is turned off'; end if;
  return jsonb_build_object('code', public._staff_code(s.secret, w), 'seconds', 30 - (extract(epoch from clock_timestamp())::bigint % 30),
                            'school', (select school_name from public.schools where id = v_school));
end $$;

-- Clock in or out. Problems come back as {ok:false, error} so wrong codes are still counted.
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
  else raise exception 'Unknown method'; end if;

  l := now() at time zone public._school_tz(v_school); d := l::date;
  select * into r from public.staff_attendance where school_id = v_school and person_key = v_key and day = d for update;
  if p_action = 'in' then
    if r.in_at is not null then return jsonb_build_object('ok', true, 'already', true, 'in_at', r.in_at, 'late_min', r.late_min); end if;
    if extract(isodow from l)::int = any (s.work_days) and not public._on_leave(v_school, v_key, d) and l::time > s.work_start + make_interval(mins => s.grace_min) then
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

-- My page: today, this month, leave balances and requests.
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
    'settings', jsonb_build_object('work_start', s.work_start, 'work_end', s.work_end, 'grace_min', s.grace_min, 'by_code', s.by_code, 'by_location', s.by_location and s.lat is not null, 'radius_m', s.radius_m),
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
declare v_school uuid; v_key text; v_name text; v_user uuid; t public.leave_types; a date := nullif(p ->> 'starts_on', '')::date; b date; v_half boolean := coalesce((p ->> 'half_day')::boolean, false);
        v_days numeric; v_used numeric; v_id uuid; v_for_other boolean := coalesce(p ->> 'person_key', '') <> '';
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
  if v_days = 0 then raise exception 'Those are not working days'; end if;
  if v_half then v_days := 0.5; end if;
  if exists (select 1 from public.leave_requests where school_id = v_school and person_key = v_key and status in ('pending', 'approved') and starts_on <= b and ends_on >= a) then
    raise exception 'There is already a leave request for those dates';
  end if;
  if t.days_per_year is not null then
    select coalesce(sum(days), 0) into v_used from public.leave_requests where school_id = v_school and person_key = v_key and type_id = t.id
       and status in ('pending', 'approved') and extract(year from starts_on) = extract(year from a);
    if v_used + v_days > t.days_per_year then raise exception 'Only % days of % left this year (you asked for %)', greatest(t.days_per_year - v_used, 0), lower(t.name), v_days; end if;
  end if;
  insert into public.leave_requests (school_id, person_key, name, user_id, type_id, type_name, paid, starts_on, ends_on, half_day, days, reason)
  values (v_school, v_key, v_name, v_user, t.id, t.name, t.paid, a, b, v_half, v_days, nullif(left(btrim(coalesce(p ->> 'reason', '')), 500), '')) returning id into v_id;
  if v_for_other then return public.leave_decide(v_id, 'approved', 'Recorded by the office'); end if;
  perform public._notify_office(v_school, array['School Director', 'Principal', 'Deputy Principal', 'School Admin'], 'Leave request waiting', 'A staff member has asked for leave. Open Staff attendance → Leave.');
  return jsonb_build_object('id', v_id, 'days', v_days);
end $$;

-- Lessons on the timetable in a date range for a teacher that nobody covers yet.
create or replace function public._uncovered(p_school uuid, p_teacher bigint, p_from date, p_to date)
returns int language sql stable security definer set search_path = public
as $$
  select count(*)::int from generate_series(p_from, p_to, interval '1 day') g
    join public.timetable x on x.school_id = p_school and x.teacher_id = p_teacher and x.day = public._weekday(g::date)
   where not exists (select 1 from public.timetable_cover c where c.school_id = p_school and c.day_date = g::date and c.class_name = x.class_name and c.period = x.period);
$$;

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

-- Teachers away in the coming days and the lessons still to cover.
create or replace function public.leave_cover(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not (public.can_manage_timetable() or public.can_manage_leave()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('date', g.d, 'teacher_id', sp.teacher_id, 'name', sp.name, 'half_day', q.half_day,
             'lessons', (select count(*) from public.timetable x where x.school_id = v_school and x.teacher_id = sp.teacher_id and x.day = public._weekday(g.d)),
             'uncovered', public._uncovered(v_school, sp.teacher_id, g.d, g.d)) order by g.d, sp.name)
      from (select generate_series(p_from, least(p_to, p_from + 60), interval '1 day')::date d) g
      join public.leave_requests q on q.school_id = v_school and q.status = 'approved' and g.d between q.starts_on and q.ends_on
      join public._staff_people(v_school) sp on sp.person_key = q.person_key and sp.teacher_id is not null), '[]'::jsonb);
end $$;

-- Give every uncovered lesson of an absent teacher that day to the best free teacher.
create or replace function public.auto_cover(p_date date, p_teacher bigint)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare l jsonb; v_best bigint; n int := 0; v_none int := 0; v_period int;
begin
  if not public.can_manage_timetable() then raise exception 'Only the Director, Principal or Director of Studies can arrange cover' using errcode = '42501'; end if;
  for v_period in select (x ->> 'period')::int from jsonb_array_elements(public.cover_plan(p_date, p_teacher)) x where jsonb_typeof(x -> 'cover') is distinct from 'object' loop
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

-- Office: who is in today.
create or replace function public.staff_register(p_day date default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); d date; s public.staff_att_settings;
begin
  if v_school is null or not public.can_message() then raise exception 'Not allowed' using errcode = '42501'; end if;
  s := public._att_settings(v_school); perform public._leave_types(v_school);
  d := coalesce(p_day, (now() at time zone public._school_tz(v_school))::date);
  return jsonb_build_object('day', d, 'can_manage', public.can_manage_leave(), 'working_day', extract(isodow from d)::int = any (s.work_days),
    'settings', to_jsonb(s) - 'secret',
    'types', case when public.can_manage_leave() then (select jsonb_agg(to_jsonb(t) order by t.sort, t.name) from public.leave_types t where t.school_id = v_school) end,
    'people', coalesce((select jsonb_agg(jsonb_build_object('person_key', p.person_key, 'name', p.name, 'job', p.job,
                 'in_at', a.in_at, 'out_at', a.out_at, 'late_min', a.late_min, 'method', a.in_method, 'distance', a.in_distance, 'note', a.note, 'edited_by', a.edited_by_name,
                 'status', case when a.in_at is not null or a.marked = 'present' then 'in' when a.marked = 'absent' then 'absent'
                                when public._on_leave(v_school, p.person_key, d) then 'leave' else 'out' end) order by p.name)
                 from public._staff_people(v_school) p left join public.staff_attendance a on a.school_id = v_school and a.person_key = p.person_key and a.day = d), '[]'::jsonb),
    'leave', case when public.can_manage_leave() then coalesce((select jsonb_agg(to_jsonb(q) - 'user_id' order by (q.status = 'pending') desc, q.starts_on desc)
                 from (select * from public.leave_requests where school_id = v_school and (status = 'pending' or ends_on > d - 90) order by (status = 'pending') desc, starts_on desc limit 200) q), '[]'::jsonb) end);
end $$;

create or replace function public.staff_mark(p_day date, p_key text, p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_name text; v_tz text := public._school_tz(v_school); s public.staff_att_settings; v_in timestamptz; v_out timestamptz; v_st text := p ->> 'status'; v_late int := 0;
begin
  if v_school is null or not public.can_message() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select q.name into v_name from public._staff_people(v_school) q where q.person_key = p_key;
  if v_name is null then raise exception 'Staff member not found'; end if;
  if p_key = public._my_person_key() and not public._is_director() then raise exception 'Someone else has to correct your own attendance' using errcode = '42501'; end if;
  if p_day > public._today() then raise exception 'That day has not come yet'; end if;
  if v_st = 'clear' then delete from public.staff_attendance where school_id = v_school and person_key = p_key and day = p_day; return; end if;
  if v_st not in ('present', 'absent') then raise exception 'Choose present or absent'; end if;
  s := public._att_settings(v_school);
  if v_st = 'present' then
    v_in := (p_day + nullif(p ->> 'in', '')::time) at time zone v_tz; v_out := (p_day + nullif(p ->> 'out', '')::time) at time zone v_tz;
    if v_out < v_in then raise exception 'The time out is before the time in'; end if;
    if nullif(p ->> 'in', '')::time > s.work_start + make_interval(mins => s.grace_min) then v_late := floor(extract(epoch from (nullif(p ->> 'in', '')::time - s.work_start)) / 60); end if;
  end if;
  insert into public.staff_attendance (school_id, person_key, name, day, in_at, out_at, in_method, late_min, marked, edited_by_name, note)
  values (v_school, p_key, v_name, p_day, v_in, v_out, 'office', v_late, v_st, public._caller_name(), nullif(left(btrim(coalesce(p ->> 'note', '')), 200), ''))
  on conflict (school_id, person_key, day) do update set in_at = excluded.in_at, out_at = excluded.out_at, in_method = 'office', in_distance = null, late_min = excluded.late_min,
    marked = excluded.marked, edited_by_name = excluded.edited_by_name, note = excluded.note;
end $$;

-- Summary per person. School days = working days on which at least one person was in, so holidays don't count as absence.
create or replace function public.staff_att_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_days date[]; b date := least(p_to, public._today());
begin
  if v_school is null or not public.can_message() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 370 then raise exception 'Choose dates up to a year apart'; end if;
  select coalesce(array_agg(distinct a.day), '{}') into v_days from public.staff_attendance a
   where a.school_id = v_school and a.day between p_from and b and (a.in_at is not null or a.marked = 'present')
     and extract(isodow from a.day)::int = any (coalesce((select work_days from public.staff_att_settings where school_id = v_school), '{1,2,3,4,5}'));
  return jsonb_build_object('days', cardinality(v_days), 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('person_key', x.person_key, 'name', x.name, 'job', x.job, 'present', x.present, 'late', x.late, 'late_min', x.late_min, 'leave', x.on_leave,
             'absent', greatest(cardinality(v_days) - x.present_wd - x.on_leave, 0), 'hours', x.hours) order by x.name)
      from (select p.person_key, p.name, p.job,
                   count(a.id) filter (where a.in_at is not null or a.marked = 'present') present,
                   count(a.id) filter (where (a.in_at is not null or a.marked = 'present') and a.day = any (v_days)) present_wd,
                   count(a.id) filter (where a.late_min > 0) late, coalesce(sum(a.late_min), 0) late_min,
                   round((coalesce(sum(extract(epoch from (a.out_at - a.in_at))), 0) / 3600)::numeric, 1) hours,
                   (select count(*) from unnest(v_days) u where public._on_leave(v_school, p.person_key, u)
                       and not exists (select 1 from public.staff_attendance z where z.school_id = v_school and z.person_key = p.person_key and z.day = u and (z.in_at is not null or z.marked = 'present'))) on_leave
              from public._staff_people(v_school) p
              left join public.staff_attendance a on a.school_id = v_school and a.person_key = p.person_key and a.day between p_from and b
             group by p.person_key, p.name, p.job) x), '[]'::jsonb));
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

-- Payroll: approved unpaid leave lowers basic pay for that month (working days away ÷ working days in the month).
create or replace function public._unpaid_days(p_school uuid, p_key text, p_from date, p_to date)
returns numeric language sql stable security definer set search_path = public
as $$
  select coalesce(sum(case when q.half_day then 0.5 else public._work_days_between(p_school, greatest(q.starts_on, p_from), least(q.ends_on, p_to)) end), 0)
    from public.leave_requests q where q.school_id = p_school and q.person_key = p_key and q.status = 'approved' and not q.paid and q.starts_on <= p_to and q.ends_on >= p_from;
$$;

create or replace function public.prepare_payroll(p_period text, p_rebuild boolean default false)
returns uuid language plpgsql volatile security definer set search_path = public
as $$
declare
  v_school uuid := public._pay_guard(); v_run public.payroll_runs; st record; v_slip uuid;
  v_start date; v_end date; v_allow jsonb; v_ded jsonb;
  v_key text; v_away numeric; v_month int; v_basic numeric; v_note text;
begin
  if coalesce(p_period, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose the month'; end if;
  v_start := to_date(p_period || '-01', 'YYYY-MM-DD');
  v_end := (v_start + interval '1 month - 1 day')::date;
  select * into v_run from public.payroll_runs where school_id = v_school and period = p_period for update;
  if found and v_run.status <> 'draft' then
    raise exception 'The % payroll is already %. Ask the Director to send it back to draft first.', public._period_label(p_period), v_run.status;
  end if;
  if found and not p_rebuild then return v_run.id; end if;
  if found then
    delete from public.payslips where run_id = v_run.id;
    update public.payroll_runs set rates = (public._pay_settings(v_school)).rates where id = v_run.id;
  else
    insert into public.payroll_runs (school_id, period, rates, created_by_name)
    values (v_school, p_period, (public._pay_settings(v_school)).rates, public._caller_name()) returning * into v_run;
  end if;

  for st in select * from public.payroll_staff
             where school_id = v_school and active
               and (start_date is null or start_date <= v_end) and (end_date is null or end_date >= v_start) loop
    select coalesce(jsonb_agg(jsonb_build_object('name', name, 'amount', amount, 'taxable', taxable, 'item_id', id) order by name), '[]'::jsonb)
      into v_allow from public.payroll_items
     where staff_id = st.id and active and kind = 'allowance' and (period is null or period = p_period);
    select coalesce(jsonb_agg(jsonb_build_object('name', name, 'amount', least(amount, coalesce(balance, amount)), 'item_id', id) order by name), '[]'::jsonb)
      into v_ded from public.payroll_items
     where staff_id = st.id and active and kind = 'deduction' and (period is null or period = p_period) and coalesce(balance, 1) > 0;
    continue when st.basic = 0 and v_allow = '[]'::jsonb;
    -- Unpaid leave this month.
    v_key := case when st.kind in ('teacher', 'admin') then st.kind || ':' || st.link_key else 'staff:' || st.id end;
    v_away := coalesce(public._unpaid_days(v_school, v_key, v_start, v_end), 0);
    v_month := public._work_days_between(v_school, v_start, v_end);
    v_basic := st.basic; v_note := null;
    if v_away > 0 and v_month > 0 then
      v_basic := round(st.basic * greatest(0, 1 - v_away / v_month), 2);
      v_note := 'Unpaid leave: ' || trim_scale(v_away) || ' of ' || v_month || ' working days, ' || public._fmt_kes(st.basic - v_basic) || ' off basic pay';
    end if;
    insert into public.payslips (run_id, school_id, staff_id, staff_no, name, job_title, kra_pin, nssf_no, shif_no, id_no, phone,
                                 pay_method, bank_name, bank_branch, account, paye_exempt, nssf_exempt, shif_exempt, housing_exempt,
                                 basic, allowances, other_deductions, note)
    values (v_run.id, v_school, st.id, st.staff_no, st.name, st.job_title, st.kra_pin, st.nssf_no, st.shif_no, st.id_no, st.phone,
            st.pay_method, st.bank_name, st.bank_branch,
            case st.pay_method when 'bank' then st.bank_account when 'mpesa' then coalesce(st.mpesa_phone, st.phone) end,
            st.paye_exempt, st.nssf_exempt, st.shif_exempt, st.housing_exempt, v_basic, v_allow, v_ded, v_note)
    returning id into v_slip;
    perform public._calc_slip(v_slip);
  end loop;
  perform public._run_totals(v_run.id);
  return v_run.id;
end $$;

-- ═════════════════════════════════════ GRANTS AND CRON ═════════════════════════════════════
do $$ declare f text; begin
  -- Server-only helpers.
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('_push_ping', '_push_queue', '_notification_push', '_children_of', '_push_users', 'push_claim', 'push_done', 'push_secret_ok', '_push_sweep',
                              '_chat_settings', '_chat_quiet_until', '_chat_teachers', '_chat_side', '_chat_row', '_notify_office', '_notify_person', '_staff_people', '_att_settings', '_leave_types',
                              '_work_days_between', '_on_leave', '_away_until', '_staff_code', '_uncovered', '_unpaid_days', '_my_person_key', '_is_parent') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('push_claim', 'push_done', 'push_secret_ok') loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('push_status', 'push_test', 'can_review_chat', 'chat_unread', 'chat_home', 'chat_students', 'chat_open', 'chat_thread', 'chat_send', 'chat_report', 'chat_office_list',
                              'chat_review', 'chat_office_action', 'chat_save_settings', 'can_manage_leave', 'staff_clock_code', 'staff_clock', 'my_staff_home', 'leave_ask', 'leave_decide', 'leave_cancel',
                              'leave_cover', 'auto_cover', 'staff_register', 'staff_mark', 'staff_att_report', 'staff_save_settings') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('push-sweep', '* * * * *', 'select public._push_sweep()');
  else
    raise notice 'pg_cron is off: chat messages sent in quiet hours will ring with the next notice instead of at opening time.';
  end if;
end $$;
