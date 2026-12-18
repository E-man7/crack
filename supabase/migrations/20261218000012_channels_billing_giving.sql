-- Parents without the app: WhatsApp (messages + a reply bot) and USSD (*xxx#: balance, pay, results).
-- School360 subscriptions (plans, trial, invoices, M-PESA payment, platform console).
-- Fundraising campaigns (public give page, M-PESA, paybill) and the alumni register.
-- Run after 20261218000011_cbe_meetings_homework.sql. Safe to run twice.

-- ═════════════════════════════════════ PART A: WHATSAPP + USSD FOR PARENTS ═════════════════════════════════════
alter table public.comm_settings add column if not exists parent_channel text not null default 'sms';
do $$ begin
  alter table public.comm_settings add constraint comm_settings_parent_channel_chk check (parent_channel in ('sms', 'whatsapp', 'whatsapp_sms'));
exception when duplicate_object then null; end $$;

alter table public.sms_outbox add column if not exists channel text not null default 'sms';
alter table public.sms_outbox add column if not exists sms_fallback boolean not null default true;
do $$ begin
  alter table public.sms_outbox add constraint sms_outbox_channel_chk check (channel in ('sms', 'whatsapp'));
exception when duplicate_object then null; end $$;

create table if not exists public.wa_optout (
  phone      text primary key,
  created_at timestamptz not null default now()
);
create table if not exists public.parent_chats (
  id         bigserial primary key,
  phone      text not null,
  channel    text not null check (channel in ('whatsapp', 'ussd', 'sms')),
  direction  text not null check (direction in ('in', 'out')),
  body       text,
  school_id  uuid references public.schools(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists parent_chats_phone_idx on public.parent_chats (phone, created_at desc);
create index if not exists parent_chats_school_idx on public.parent_chats (school_id, created_at desc);
alter table public.wa_optout enable row level security;
alter table public.parent_chats enable row level security;
revoke all on public.wa_optout, public.parent_chats from anon, authenticated;

-- Every queued message goes by WhatsApp when the school chose it (unless the parent said STOP).
create or replace function public._outbox_channel()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v text;
begin
  select parent_channel into v from public.comm_settings where school_id = new.school_id;
  if coalesce(v, 'sms') <> 'sms' and not exists (select 1 from public.wa_optout where phone = new.phone) then
    new.channel := 'whatsapp';
    new.sms_fallback := v = 'whatsapp_sms';
  end if;
  return new;
end $$;
drop trigger if exists outbox_channel on public.sms_outbox;
create trigger outbox_channel before insert on public.sms_outbox for each row execute function public._outbox_channel();

-- The children whose parent / guardian uses this phone number.
create or replace function public._bot_children(p_phone text)
returns table (adm_no text, name text, class text, school_id uuid, school text)
language sql stable security definer set search_path = public
as $$
  select distinct on (s.adm_no) s.adm_no, s.name, s.class, s.school_id, sc.school_name
    from public.parents p
    join public.students s on s.adm_no = p.adm_no
    join public.schools sc on sc.id = s.school_id
   where public._norm_phone(p_phone) is not null
     and right(public._norm_phone(p.emergency_contact_phone_number), 9) = right(public._norm_phone(p_phone), 9)
   order by s.adm_no;
$$;

create or replace function public._bot_first(p_name text)
returns text language sql immutable as $$ select coalesce(nullif(split_part(btrim(coalesce(p_name, '')), ' ', 1), ''), 'your child') $$;

create or replace function public._bot_balance(p_adm text)
returns text language plpgsql stable security definer set search_path = public
as $$
declare d record; v_name text;
begin
  select name into v_name from public.students where adm_no = p_adm;
  select * into d from public._fee_due_split(p_adm);
  if d.total_due is null or d.total_due <= 0.5 then
    return public._bot_first(v_name) || ' (' || p_adm || '): no balance. Thank you!';
  end if;
  return public._bot_first(v_name) || ' (' || p_adm || '): balance ' || public._fmt_kes(d.total_due)
      || case when coalesce(d.arrears, 0) > 0.5 then ' incl. arrears ' || public._fmt_kes(d.arrears) else '' end
      || case when coalesce(d.current_due, 0) > 0.5 then '; ' || coalesce(d.cur_term, 'this term') || ' ' || public._fmt_kes(d.current_due) else '' end || '.';
end $$;

create or replace function public._bot_results(p_adm text)
returns text language plpgsql stable security definer set search_path = public
as $$
declare s public.students; e record; v_mean numeric; v_n int; v_rel record;
begin
  select * into s from public.students where adm_no = p_adm;
  select x.* into e from public.exams x
   where x.school_id = s.school_id and x.status = 'published'
     and exists (select 1 from public.exam_marks m where m.exam_id = x.id and m.adm_no = p_adm)
   order by x.created_at desc limit 1;
  select * into v_rel from public.cbe_releases r where r.school_id = s.school_id and upper(r.class) = upper(s.class) order by r.published_at desc limit 1;
  if e.id is null and v_rel.class is null then return public._bot_first(s.name) || ': no results published yet.'; end if;
  if e.id is not null then
    select round(avg(m.score * 100.0 / nullif(e.out_of, 0)), 1), count(*) into v_mean, v_n
      from public.exam_marks m where m.exam_id = e.id and m.adm_no = p_adm and not m.absent and m.score is not null;
    return public._bot_first(s.name) || ', ' || e.name || ': mean ' || coalesce(v_mean::text, '—') || '% in ' || v_n || ' subjects.'
        || case when v_rel.class is not null then ' ' || v_rel.term || ' report card is in the app.' else ' Full results in the app.' end;
  end if;
  return public._bot_first(s.name) || ': the ' || v_rel.term || ' ' || v_rel.academic_year || ' report card is ready in the app.';
end $$;

create or replace function public._bot_attendance(p_adm text)
returns text language sql stable security definer set search_path = public
as $$
  select public._bot_first((select name from public.students where adm_no = p_adm)) || ', last 7 days: '
      || count(*) filter (where lower(status) in ('present', 'late')) || ' present, '
      || count(*) filter (where lower(status) = 'absent') || ' absent'
      || coalesce(' (late ' || nullif(count(*) filter (where lower(status) = 'late'), 0) || ')', '') || '.'
    from public.attendance where adm_no = p_adm and date > public._today() - 7;
$$;

create or replace function public._bot_homework(p_adm text)
returns text language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select public._bot_first(s.name) || ' homework: ' || string_agg(left(a.name, 40) || ' (due ' || to_char(a.deadline at time zone 'Africa/Nairobi', 'DD Mon') || ')', '; ' order by a.deadline)
       from (select x.* from public.assignments x
              where x.school_id = s.school_id and upper(btrim(x.class)) = upper(btrim(s.class)) and x.status is distinct from 'Draft'
                and x.deadline >= now() order by x.deadline limit 4) a),
    public._bot_first(s.name) || ': no homework due.')
    from public.students s where s.adm_no = p_adm;
$$;

create or replace function public._bot_meetings(p_adm text)
returns text language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select string_agg(m.title || ': ' || coalesce(h.name, 'teacher') || ' ' || to_char(sl.starts_at at time zone 'Africa/Nairobi', 'Dy DD Mon HH24:MI'), '; ')
       from public.pt_slots sl join public.pt_meetings m on m.id = sl.meeting_id
       join public.pt_hosts h on h.meeting_id = m.id and h.tsc_number = sl.tsc_number
      where sl.adm_no = p_adm and sl.status = 'booked' and sl.starts_at > now()),
    (select 'Booking open: ' || string_agg(m.title || ' on ' || to_char(m.day, 'Dy DD Mon'), '; ') || '. Book in the app.'
       from public.pt_meetings m join public.students s on s.school_id = m.school_id and s.adm_no = p_adm
      where m.status = 'open' and m.day >= public._today()
        and (cardinality(m.classes) = 0 or upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(m.classes) x))),
    'No meetings booked.');
$$;

-- WhatsApp / SMS reply bot. Returns {reply, pay?: {adm_no, amount, phone}}. Called by the whatsapp edge function only.
create or replace function public.parent_bot(p_phone text, p_text text, p_channel text default 'whatsapp')
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_phone text := public._norm_phone(p_phone); v_text text := upper(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')));
        v_cmd text; v_args text[]; kids record; v_list text[] := '{}'; v_reply text; v_n int; v_amount int; v_pick text; v_adm text; v_school uuid;
        v_kids jsonb;
begin
  if v_phone is null then return jsonb_build_object('reply', null); end if;
  select jsonb_agg(to_jsonb(k) order by k.name) into v_kids from public._bot_children(v_phone) k;
  v_n := coalesce(jsonb_array_length(v_kids), 0);
  v_school := (v_kids -> 0 ->> 'school_id')::uuid;
  insert into public.parent_chats (phone, channel, direction, body, school_id) values (v_phone, p_channel, 'in', left(p_text, 1000), v_school);
  v_args := regexp_split_to_array(v_text, ' ');
  v_cmd := v_args[1];

  if v_cmd in ('STOP', 'UNSUBSCRIBE', 'ACHA') then
    insert into public.wa_optout (phone) values (v_phone) on conflict do nothing;
    v_reply := 'Done. School messages will come by SMS instead of WhatsApp. Send START to switch back.';
  elsif v_cmd in ('START', 'ANZA') then
    delete from public.wa_optout where phone = v_phone;
    v_reply := 'Welcome back. School messages will come here on WhatsApp.';
  elsif v_n = 0 then
    v_reply := 'This number is not linked to a student on School360. Please ask the school to update your phone number on your child''s record.';
  elsif v_cmd in ('BALANCE', 'BAL', 'FEES', 'FEE', 'SALIO', 'KARO', '1') then
    select array_agg(public._bot_balance(x ->> 'adm_no')) into v_list from jsonb_array_elements(v_kids) x;
    v_reply := array_to_string(v_list, E'\n') || E'\nTo pay by M-PESA send: PAY <amount>' || case when v_n > 1 then ' <child number>, e.g. PAY 5000 1' else ', e.g. PAY 5000' end;
  elsif v_cmd in ('PAY', 'LIPA', '2') then
    v_amount := nullif(regexp_replace(coalesce(v_args[2], ''), '[^0-9]', '', 'g'), '')::int;
    v_pick := v_args[3];
    if v_amount is null or v_amount < 10 or v_amount > 250000 then
      v_reply := 'Send PAY and the amount, e.g. PAY 5000' || case when v_n > 1 then ' 1 (1 = first child in the list).' else '.' end;
    elsif v_n > 1 and v_pick is null then
      select string_agg(ord || '. ' || (x ->> 'name') || ' (' || (x ->> 'adm_no') || ')', E'\n') into v_reply
        from jsonb_array_elements(v_kids) with ordinality as t(x, ord);
      v_reply := 'Which child? Send PAY ' || v_amount || E' and the number:\n' || v_reply;
    else
      if v_n = 1 then v_adm := v_kids -> 0 ->> 'adm_no';
      elsif v_pick ~ '^[0-9]{1,2}$' and v_pick::int between 1 and v_n then v_adm := v_kids -> (v_pick::int - 1) ->> 'adm_no';
      else select x ->> 'adm_no' into v_adm from jsonb_array_elements(v_kids) x where upper(x ->> 'adm_no') = v_pick;
      end if;
      if v_adm is null then
        v_reply := 'I could not find that child. Send BALANCE to see the list.';
      else
        insert into public.parent_chats (phone, channel, direction, body, school_id) values (v_phone, p_channel, 'out', 'pay ' || v_amount || ' ' || v_adm, v_school);
        return jsonb_build_object('reply', 'Sending an M-PESA prompt for ' || public._fmt_kes(v_amount) || ' (' || v_adm || ') to this number. Enter your PIN to pay.',
                                  'pay', jsonb_build_object('adm_no', v_adm, 'amount', v_amount, 'phone', v_phone));
      end if;
    end if;
  elsif v_cmd in ('RESULTS', 'RESULT', 'MATOKEO', '3') then
    select array_to_string(array_agg(public._bot_results(x ->> 'adm_no')), E'\n') into v_reply from jsonb_array_elements(v_kids) x;
  elsif v_cmd in ('ATTENDANCE', 'MAHUDHURIO', '4') then
    select array_to_string(array_agg(public._bot_attendance(x ->> 'adm_no')), E'\n') into v_reply from jsonb_array_elements(v_kids) x;
  elsif v_cmd in ('HOMEWORK', 'KAZI', '5') then
    select array_to_string(array_agg(public._bot_homework(x ->> 'adm_no')), E'\n') into v_reply from jsonb_array_elements(v_kids) x;
  elsif v_cmd in ('MEETING', 'MEETINGS', 'MKUTANO', '6') then
    select array_to_string(array_agg(public._bot_first(x ->> 'name') || ': ' || public._bot_meetings(x ->> 'adm_no')), E'\n') into v_reply from jsonb_array_elements(v_kids) x;
  else
    select string_agg(x ->> 'name' || ' (' || (x ->> 'school') || ')', ', ') into v_reply from jsonb_array_elements(v_kids) x;
    v_reply := 'Hello from School360 for ' || v_reply || E'.\nReply with:\nBALANCE - fees owed\nPAY 5000 - pay by M-PESA\nRESULTS - latest results\nATTENDANCE - last 7 days\nHOMEWORK - due work\nMEETING - parent meetings\nSTOP - get messages by SMS';
  end if;
  insert into public.parent_chats (phone, channel, direction, body, school_id) values (v_phone, p_channel, 'out', left(v_reply, 1000), v_school);
  return jsonb_build_object('reply', v_reply);
end $$;

-- USSD menu (Africa's Talking). p_text is what the user typed so far, e.g. "" → "1" → "2*1500" → "2*1500*1".
create or replace function public.ussd_menu(p_phone text, p_text text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_phone text := public._norm_phone(p_phone); v_kids jsonb; v_n int; p text[]; i int := 1; v_kid jsonb; v_menu text; v_amount int;
begin
  select jsonb_agg(to_jsonb(k) order by k.name) into v_kids from public._bot_children(v_phone) k;
  v_n := coalesce(jsonb_array_length(v_kids), 0);
  if v_n = 0 then
    return jsonb_build_object('reply', 'END This number is not linked to a student. Ask the school to update your phone number.');
  end if;
  p := case when coalesce(p_text, '') = '' then '{}'::text[] else string_to_array(p_text, '*') end;
  -- pick the child
  if v_n = 1 then
    v_kid := v_kids -> 0;
  else
    if cardinality(p) < 1 then
      select 'CON Choose child:' || E'\n' || string_agg(ord || '. ' || public._bot_first(x ->> 'name') || ' ' || coalesce(x ->> 'class', ''), E'\n')
        into v_menu from jsonb_array_elements(v_kids) with ordinality as t(x, ord) where ord <= 8;
      return jsonb_build_object('reply', v_menu);
    end if;
    if p[1] !~ '^[0-9]$' or p[1]::int < 1 or p[1]::int > v_n then return jsonb_build_object('reply', 'END Invalid choice.'); end if;
    v_kid := v_kids -> (p[1]::int - 1);
    i := 2;
  end if;
  if cardinality(p) < i then
    return jsonb_build_object('reply', 'CON ' || left(v_kid ->> 'school', 30) || ': ' || public._bot_first(v_kid ->> 'name') || E'\n1. Fee balance\n2. Pay fees (M-PESA)\n3. Latest results\n4. Attendance (7 days)\n5. Homework');
  end if;
  insert into public.parent_chats (phone, channel, direction, body, school_id) values (v_phone, 'ussd', 'in', p_text, (v_kid ->> 'school_id')::uuid);
  if p[i] = '1' then return jsonb_build_object('reply', 'END ' || left(public._bot_balance(v_kid ->> 'adm_no'), 170)); end if;
  if p[i] = '3' then return jsonb_build_object('reply', 'END ' || left(public._bot_results(v_kid ->> 'adm_no'), 170)); end if;
  if p[i] = '4' then return jsonb_build_object('reply', 'END ' || left(public._bot_attendance(v_kid ->> 'adm_no'), 170)); end if;
  if p[i] = '5' then return jsonb_build_object('reply', 'END ' || left(public._bot_homework(v_kid ->> 'adm_no'), 170)); end if;
  if p[i] = '2' then
    if cardinality(p) < i + 1 then
      return jsonb_build_object('reply', 'CON ' || left(public._bot_balance(v_kid ->> 'adm_no'), 110) || E'\nEnter amount to pay (KES):');
    end if;
    v_amount := nullif(regexp_replace(p[i + 1], '[^0-9]', '', 'g'), '')::int;
    if v_amount is null or v_amount < 10 or v_amount > 250000 then return jsonb_build_object('reply', 'END Enter an amount between 10 and 250,000.'); end if;
    if cardinality(p) < i + 2 then
      return jsonb_build_object('reply', 'CON Pay ' || public._fmt_kes(v_amount) || ' for ' || public._bot_first(v_kid ->> 'name') || ' (' || (v_kid ->> 'adm_no') || E') from this number?\n1. Yes\n2. No');
    end if;
    if p[i + 2] <> '1' then return jsonb_build_object('reply', 'END Cancelled.'); end if;
    return jsonb_build_object('reply', 'END You will get an M-PESA prompt for ' || public._fmt_kes(v_amount) || '. Enter your PIN to pay.',
                              'pay', jsonb_build_object('adm_no', v_kid ->> 'adm_no', 'amount', v_amount, 'phone', v_phone));
  end if;
  return jsonb_build_object('reply', 'END Invalid choice.');
end $$;

-- Office view: replies parents got on WhatsApp / USSD, and whether WhatsApp is on.
create or replace function public.parent_channel_activity()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_message() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'channel', coalesce((select parent_channel from public.comm_settings where school_id = v_school), 'sms'),
    'whatsapp_sent_7d', (select count(*) from public.sms_outbox where school_id = v_school and channel = 'whatsapp' and status = 'sent' and created_at > now() - interval '7 days'),
    'sms_sent_7d', (select count(*) from public.sms_outbox where school_id = v_school and channel = 'sms' and status = 'sent' and created_at > now() - interval '7 days'),
    'chats_7d', (select count(*) from public.parent_chats where school_id = v_school and direction = 'in' and created_at > now() - interval '7 days'),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('channel', c.channel, 'direction', c.direction, 'body', c.body, 'at', c.created_at,
                          'phone', '…' || right(c.phone, 4)) order by c.id desc)
                          from (select * from public.parent_chats where school_id = v_school order by id desc limit 40) c), '[]'::jsonb));
end $$;

create or replace function public.set_parent_channel(p_channel text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public._is_director() and not public._has_role(array['School Admin', 'Principal']) then
    raise exception 'Only the Director, Principal or School Admin can change this' using errcode = '42501';
  end if;
  if p_channel not in ('sms', 'whatsapp', 'whatsapp_sms') then raise exception 'Unknown channel'; end if;
  insert into public.comm_settings (school_id, parent_channel) values (v_school, p_channel)
  on conflict (school_id) do update set parent_channel = excluded.parent_channel, updated_at = now();
  return public.parent_channel_activity();
end $$;

-- ═════════════════════════════════════ PART B: SCHOOL360 SUBSCRIPTIONS ═════════════════════════════════════
create table if not exists public.platform_admins (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
create table if not exists public.platform_settings (
  id             boolean primary key default true check (id),
  trial_days     int not null default 30 check (trial_days between 0 and 365),
  grace_days     int not null default 14 check (grace_days between 0 and 120),
  paybill        text,            -- shown to schools for manual payment
  account_hint   text not null default 'Invoice number',
  support_phone  text,
  updated_at     timestamptz not null default now()
);
insert into public.platform_settings (id) values (true) on conflict do nothing;
-- Billing is PAUSED until the owner turns it on: every school counts as free, nothing locks, no trial clock.
alter table public.platform_settings add column if not exists billing_on boolean not null default false;
create table if not exists public.platform_plans (
  code              text primary key,
  name              text not null,
  price_per_student numeric not null default 0 check (price_per_student >= 0),   -- per term
  min_per_term      numeric not null default 0 check (min_per_term >= 0),
  description       text,
  active            boolean not null default true,
  sort              int not null default 0
);
-- Starting prices: change them in the Platform console before billing anyone.
insert into public.platform_plans (code, name, price_per_student, min_per_term, description, sort) values
  ('standard', 'Standard', 80, 5000, 'Everything in School360, per learner per term', 1)
on conflict (code) do nothing;

create table if not exists public.school_subscriptions (
  school_id      uuid primary key references public.schools(id) on delete cascade,
  plan_code      text references public.platform_plans(code) on delete set null default 'standard',
  status         text not null default 'trial' check (status in ('trial', 'active', 'free', 'suspended')),
  trial_ends     date,
  paid_until     date,
  price_override numeric check (price_override is null or price_override >= 0),   -- per learner per term
  note           text,
  updated_at     timestamptz not null default now()
);
-- Schools already using School360 keep working as they are (free) until the owner sets them up.
insert into public.school_subscriptions (school_id, status)
select id, 'free' from public.schools on conflict do nothing;

create or replace function public._school_trial()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.school_subscriptions (school_id, status, trial_ends)
  select new.id, case when s.billing_on then 'trial' else 'free' end,
         case when s.billing_on then public._today() + s.trial_days end
    from public.platform_settings s where s.id
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists school_trial on public.schools;
create trigger school_trial after insert on public.schools for each row execute function public._school_trial();

create table if not exists public.subscription_invoices (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  invoice_no   text not null unique,
  period       text not null,
  students     int not null default 0,
  rate         numeric not null default 0,
  amount       numeric not null check (amount >= 0),
  paid_amount  numeric not null default 0,
  due_on       date,
  covers_until date,
  status       text not null default 'unpaid' check (status in ('unpaid', 'paid', 'void')),
  created_at   timestamptz not null default now(),
  paid_at      timestamptz,
  note         text,
  unique (school_id, period)
);
create table if not exists public.subscription_payments (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  invoice_id          uuid references public.subscription_invoices(id) on delete set null,
  amount              numeric not null check (amount > 0),
  method              text not null default 'M-PESA',
  reference           text,
  phone               text,
  status              text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  checkout_request_id text unique,
  result_desc         text,
  recorded_by_name    text,
  created_by          uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now(),
  completed_at        timestamptz
);
alter table public.platform_admins enable row level security;
alter table public.platform_settings enable row level security;
alter table public.platform_plans enable row level security;
alter table public.school_subscriptions enable row level security;
alter table public.subscription_invoices enable row level security;
alter table public.subscription_payments enable row level security;
revoke all on public.platform_admins, public.platform_settings, public.platform_plans, public.school_subscriptions,
  public.subscription_invoices, public.subscription_payments from anon, authenticated;

create or replace function public._is_platform_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.platform_admins where user_id = auth.uid()) $$;

-- free | active | trial | grace | locked
create or replace function public._sub_state(p_school uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.school_subscriptions; v_grace int; v_end date; v_state text; v_left int; v_unpaid numeric;
begin
  if not coalesce((select billing_on from public.platform_settings where id), false) then return jsonb_build_object('state', 'free', 'paused', true); end if;
  select * into s from public.school_subscriptions where school_id = p_school;
  if not found then return jsonb_build_object('state', 'free'); end if;
  select grace_days into v_grace from public.platform_settings where id;
  v_unpaid := coalesce((select sum(amount - paid_amount) from public.subscription_invoices where school_id = p_school and status = 'unpaid'), 0);
  if s.status = 'free' then v_state := 'free';
  elsif s.status = 'suspended' then v_state := 'locked';
  elsif s.paid_until is not null and s.paid_until >= public._today() then v_state := 'active'; v_left := s.paid_until - public._today();
  elsif s.status = 'trial' and s.trial_ends is not null and s.trial_ends >= public._today() then v_state := 'trial'; v_left := s.trial_ends - public._today();
  else
    v_end := greatest(coalesce(s.trial_ends, '1900-01-01'::date), coalesce(s.paid_until, '1900-01-01'::date));
    if v_end + coalesce(v_grace, 14) >= public._today() then v_state := 'grace'; v_left := v_end + coalesce(v_grace, 14) - public._today();
    else v_state := 'locked'; end if;
  end if;
  return jsonb_build_object('state', v_state, 'days_left', v_left, 'trial_ends', s.trial_ends, 'paid_until', s.paid_until,
                            'unpaid', v_unpaid, 'suspended', s.status = 'suspended');
end $$;

create or replace function public.my_subscription()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.school_subscriptions; pl public.platform_plans; st public.platform_settings;
begin
  if v_school is null then return jsonb_build_object('platform_admin', public._is_platform_admin()); end if;
  select * into s from public.school_subscriptions where school_id = v_school;
  select * into pl from public.platform_plans where code = s.plan_code;
  select * into st from public.platform_settings where id;
  return jsonb_build_object(
    'school', (select school_name from public.schools where id = v_school),
    'state', public._sub_state(v_school),
    'plan', case when pl.code is not null then jsonb_build_object('name', pl.name, 'rate', coalesce(s.price_override, pl.price_per_student), 'min', pl.min_per_term) end,
    'students', (select count(*) from public.students where school_id = v_school),
    'can_pay', public._is_director() or public._has_role(array['School Admin']),
    'platform_admin', public._is_platform_admin(),
    'paybill', st.paybill, 'account_hint', st.account_hint, 'support_phone', st.support_phone,
    'invoices', case when public._is_director() or public._has_role(array['School Admin']) or public.can_record_payments() then coalesce((
       select jsonb_agg(to_jsonb(i) order by i.created_at desc) from public.subscription_invoices i where i.school_id = v_school and i.status <> 'void'), '[]'::jsonb) end);
end $$;

-- The Director pays an invoice by M-PESA (the pay-platform edge function calls this with the user's token).
create or replace function public.sub_start_payment(p_invoice uuid, p_phone text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare i public.subscription_invoices; v_id uuid; v_phone text := public._norm_phone(p_phone);
begin
  if not (public._is_director() or public._has_role(array['School Admin'])) then raise exception 'Only the Director or School Admin can pay' using errcode = '42501'; end if;
  select * into i from public.subscription_invoices where id = p_invoice and school_id = public._staff_school();
  if not found or i.status <> 'unpaid' then raise exception 'Invoice not found or already paid'; end if;
  if v_phone is null then raise exception 'Enter a Safaricom number like 0712 345 678'; end if;
  if (select count(*) from public.subscription_payments where school_id = i.school_id and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Too many attempts. Try again in a few minutes.';
  end if;
  insert into public.subscription_payments (school_id, invoice_id, amount, phone, created_by)
  values (i.school_id, i.id, ceil(i.amount - i.paid_amount), v_phone, auth.uid()) returning id into v_id;
  return jsonb_build_object('id', v_id, 'amount', ceil(i.amount - i.paid_amount), 'account', i.invoice_no, 'phone', v_phone);
end $$;

create or replace function public._sub_apply_payment(p_payment uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare pm public.subscription_payments; i public.subscription_invoices;
begin
  select * into pm from public.subscription_payments where id = p_payment;
  if pm.invoice_id is null then return; end if;
  update public.subscription_invoices set paid_amount = paid_amount + pm.amount,
         status = case when paid_amount + pm.amount >= amount - 0.5 then 'paid' else status end,
         paid_at = case when paid_amount + pm.amount >= amount - 0.5 then now() else paid_at end
   where id = pm.invoice_id returning * into i;
  if i.status = 'paid' then
    update public.school_subscriptions set status = case when status = 'free' then status else 'active' end,
           paid_until = greatest(coalesce(paid_until, i.covers_until), coalesce(i.covers_until, paid_until)), updated_at = now()
     where school_id = i.school_id;
  end if;
end $$;

-- M-PESA result (service role only).
create or replace function public.sub_complete_payment(p_checkout text, p_result_code text, p_result_desc text, p_receipt text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare pm public.subscription_payments;
begin
  select * into pm from public.subscription_payments where checkout_request_id = p_checkout for update;
  if not found or pm.status <> 'pending' then return jsonb_build_object('ok', true, 'reason', 'unknown or done'); end if;
  update public.subscription_payments set status = case when p_result_code = '0' then 'paid' else 'failed' end,
         result_desc = p_result_desc, reference = coalesce(p_receipt, reference), completed_at = now()
   where id = pm.id;
  if p_result_code = '0' then perform public._sub_apply_payment(pm.id); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ── Platform console (School360 owner) ──
create or replace function public._platform_guard()
returns void language plpgsql stable security definer set search_path = public
as $$ begin if not public._is_platform_admin() then raise exception 'School360 owners only' using errcode = '42501'; end if; end $$;

create or replace function public.platform_overview()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  perform public._platform_guard();
  return jsonb_build_object(
    'settings', (select to_jsonb(s) from public.platform_settings s where id),
    'plans', coalesce((select jsonb_agg(to_jsonb(p) order by p.sort, p.code) from public.platform_plans p), '[]'::jsonb),
    'schools', coalesce((
      select jsonb_agg(jsonb_build_object('school_id', sc.id, 'name', sc.school_name, 'registered_at', sc.registered_at,
               'students', (select count(*) from public.students st where st.school_id = sc.id),
               'staff', (select count(*) from public.teachers t where t.school_id = sc.id),
               'status', ss.status, 'plan_code', ss.plan_code, 'trial_ends', ss.trial_ends, 'paid_until', ss.paid_until,
               'price_override', ss.price_override, 'note', ss.note, 'state', public._sub_state(sc.id),
               'group', (select g.name from public.school_group_members m join public.school_groups g on g.id = m.group_id where m.school_id = sc.id),
               'last_active', (select max(created_at) from public.notifications n where n.school_id = sc.id))
             order by sc.school_name)
        from public.schools sc left join public.school_subscriptions ss on ss.school_id = sc.id), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('school', (select school_name from public.schools where id = i.school_id)) order by i.created_at desc)
                            from (select * from public.subscription_invoices order by created_at desc limit 300) i), '[]'::jsonb),
    'totals', jsonb_build_object(
      'unpaid', (select coalesce(sum(amount - paid_amount), 0) from public.subscription_invoices where status = 'unpaid'),
      'paid_30d', (select coalesce(sum(amount), 0) from public.subscription_payments where status = 'paid' and completed_at > now() - interval '30 days')));
end $$;

create or replace function public.platform_set_school(p_school uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform public._platform_guard();
  insert into public.school_subscriptions (school_id) values (p_school) on conflict do nothing;
  update public.school_subscriptions set
    status = coalesce(nullif(p ->> 'status', ''), status),
    plan_code = case when p ? 'plan_code' then nullif(p ->> 'plan_code', '') else plan_code end,
    trial_ends = case when p ? 'trial_ends' then nullif(p ->> 'trial_ends', '')::date else trial_ends end,
    paid_until = case when p ? 'paid_until' then nullif(p ->> 'paid_until', '')::date else paid_until end,
    price_override = case when p ? 'price_override' then nullif(p ->> 'price_override', '')::numeric else price_override end,
    note = case when p ? 'note' then nullif(btrim(p ->> 'note'), '') else note end,
    updated_at = now()
   where school_id = p_school;
  return public.platform_overview();
end $$;

create or replace function public.platform_save_settings(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare pl jsonb;
begin
  perform public._platform_guard();
  update public.platform_settings set
    billing_on = coalesce((p ->> 'billing_on')::boolean, billing_on),
    trial_days = coalesce(nullif(p ->> 'trial_days', '')::int, trial_days),
    grace_days = coalesce(nullif(p ->> 'grace_days', '')::int, grace_days),
    paybill = case when p ? 'paybill' then nullif(btrim(p ->> 'paybill'), '') else paybill end,
    account_hint = coalesce(nullif(btrim(p ->> 'account_hint'), ''), account_hint),
    support_phone = case when p ? 'support_phone' then nullif(btrim(p ->> 'support_phone'), '') else support_phone end,
    updated_at = now()
   where id;
  for pl in select * from jsonb_array_elements(coalesce(p -> 'plans', '[]'::jsonb)) loop
    insert into public.platform_plans (code, name, price_per_student, min_per_term, description, active, sort)
    values (lower(btrim(pl ->> 'code')), btrim(pl ->> 'name'), coalesce((pl ->> 'price_per_student')::numeric, 0), coalesce((pl ->> 'min_per_term')::numeric, 0),
            pl ->> 'description', coalesce((pl ->> 'active')::boolean, true), coalesce((pl ->> 'sort')::int, 0))
    on conflict (code) do update set name = excluded.name, price_per_student = excluded.price_per_student, min_per_term = excluded.min_per_term,
      description = excluded.description, active = excluded.active, sort = excluded.sort;
  end loop;
  return public.platform_overview();
end $$;

-- Bill a term: one invoice per paying school (skips free / suspended schools and ones already billed for that period).
create or replace function public.platform_bill(p_period text, p_due date, p_covers_until date, p_schools uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare r record; n int := 0; v_no int;
begin
  perform public._platform_guard();
  if not (select billing_on from public.platform_settings where id) then raise exception 'Billing is paused. Turn it on in Plans & settings first.'; end if;
  if coalesce(btrim(p_period), '') = '' or p_covers_until is null then raise exception 'Enter the period and the date it covers until'; end if;
  select coalesce(max(substring(invoice_no from '([0-9]+)$')::int), 0) into v_no from public.subscription_invoices;
  for r in select sc.id, (select count(*) from public.students st where st.school_id = sc.id) n_students,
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

create or replace function public.platform_record_payment(p_invoice uuid, p_amount numeric, p_method text, p_reference text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare i public.subscription_invoices; v_id uuid;
begin
  perform public._platform_guard();
  select * into i from public.subscription_invoices where id = p_invoice;
  if not found then raise exception 'Invoice not found'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount'; end if;
  insert into public.subscription_payments (school_id, invoice_id, amount, method, reference, status, recorded_by_name, completed_at, created_by)
  values (i.school_id, i.id, p_amount, coalesce(nullif(p_method, ''), 'Bank'), nullif(btrim(p_reference), ''), 'paid', public._caller_name(), now(), auth.uid())
  returning id into v_id;
  perform public._sub_apply_payment(v_id);
  return public.platform_overview();
end $$;

create or replace function public.platform_void_invoice(p_invoice uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform public._platform_guard();
  update public.subscription_invoices set status = 'void' where id = p_invoice and status = 'unpaid';
  return public.platform_overview();
end $$;

-- ═════════════════════════════════════ PART C: FUNDRAISING AND ALUMNI ═════════════════════════════════════
create table if not exists public.giving_settings (
  school_id     uuid primary key references public.schools(id) on delete cascade,
  public_code   text not null unique,
  alumni_open   boolean not null default true,
  thank_you_sms boolean not null default true,
  alumni_intro  text,
  updated_at    timestamptz not null default now()
);
create table if not exists public.campaigns (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  code            text not null unique check (code ~ '^[A-Z0-9]{4,10}$'),
  title           text not null,
  story           text,
  target          numeric check (target is null or target > 0),
  ends_on         date,
  cover_url       text,
  status          text not null default 'draft' check (status in ('draft', 'live', 'closed')),
  show_donors     boolean not null default true,
  created_by_name text,
  created_at      timestamptz not null default now()
);
create index if not exists campaigns_school_idx on public.campaigns (school_id, created_at desc);
create table if not exists public.donations (
  id                  uuid primary key default gen_random_uuid(),
  campaign_id         uuid not null references public.campaigns(id) on delete cascade,
  school_id           uuid not null references public.schools(id) on delete cascade,
  donor_name          text,
  phone               text,
  email               text,
  amount              numeric not null check (amount > 0),
  anonymous           boolean not null default false,
  message             text,
  method              text not null default 'M-PESA',
  reference           text,
  status              text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'void')),
  checkout_request_id text unique,
  result_desc         text,
  source              text not null default 'online' check (source in ('online', 'paybill', 'office')),
  recorded_by_name    text,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz
);
create index if not exists donations_campaign_idx on public.donations (campaign_id, status, created_at desc);
create unique index if not exists donations_reference_uq on public.donations (school_id, upper(reference)) where reference is not null and status = 'paid';
create table if not exists public.alumni (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  phone       text,
  email       text,
  year_left   int check (year_left is null or year_left between 1900 and 2100),
  last_class  text,
  adm_no      text,
  town        text,
  occupation  text,
  employer    text,
  consent     boolean not null default true,
  status      text not null default 'new' check (status in ('new', 'verified', 'hidden')),
  created_at  timestamptz not null default now()
);
create index if not exists alumni_school_idx on public.alumni (school_id, year_left);
alter table public.giving_settings enable row level security;
alter table public.campaigns enable row level security;
alter table public.donations enable row level security;
alter table public.alumni enable row level security;
revoke all on public.giving_settings, public.campaigns, public.donations, public.alumni from anon, authenticated;

create or replace function public._giving_settings(p_school uuid)
returns public.giving_settings language plpgsql security definer set search_path = public
as $$
declare g public.giving_settings; v_code text;
begin
  select * into g from public.giving_settings where school_id = p_school;
  if found then return g; end if;
  loop
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 6));
    exit when not exists (select 1 from public.giving_settings where public_code = v_code);
  end loop;
  insert into public.giving_settings (school_id, public_code) values (p_school, v_code) on conflict do nothing;
  select * into g from public.giving_settings where school_id = p_school;
  return g;
end $$;

create or replace function public.can_manage_giving()
returns boolean language sql stable security definer set search_path = public
as $$ select public._is_director() or public.can_manage_fees() or public._has_role(array['Principal']) $$;

create or replace function public._campaign_raised(p_id uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('raised', coalesce(sum(amount), 0), 'donors', count(*))
    from public.donations where campaign_id = p_id and status = 'paid';
$$;

-- Staff: campaigns, totals, alumni count, public links.
create or replace function public.giving_overview()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); g public.giving_settings;
begin
  if v_school is null or not (public.can_manage_giving() or public.can_message()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  g := public._giving_settings(v_school);
  return jsonb_build_object('settings', to_jsonb(g), 'can_manage', public.can_manage_giving(), 'can_message', public.can_message(),
    'online', public.school_mpesa_online(v_school),
    'paybill', (select shortcode from public.school_mpesa_settings where school_id = public._pay_school(v_school) and transaction_type = 'paybill'),
    'alumni', (select count(*) from public.alumni where school_id = v_school and status <> 'hidden'),
    'alumni_new', (select count(*) from public.alumni where school_id = v_school and status = 'new'),
    'campaigns', coalesce((select jsonb_agg(to_jsonb(c) || public._campaign_raised(c.id) order by c.created_at desc)
                             from public.campaigns c where c.school_id = v_school), '[]'::jsonb));
end $$;

create or replace function public.campaign_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_code text;
begin
  if v_school is null or not public.can_manage_giving() then raise exception 'Only the Director, Principal or Bursar can run fundraising' using errcode = '42501'; end if;
  if length(btrim(coalesce(p ->> 'title', ''))) < 3 then raise exception 'Give the campaign a title'; end if;
  if v_id is null then
    loop
      v_code := 'G' || upper(substr(md5(gen_random_uuid()::text), 1, 5));
      exit when not exists (select 1 from public.campaigns where code = v_code);
    end loop;
    insert into public.campaigns (school_id, code, title, created_by_name) values (v_school, v_code, btrim(p ->> 'title'), public._caller_name()) returning id into v_id;
  elsif not exists (select 1 from public.campaigns where id = v_id and school_id = v_school) then
    raise exception 'Not found';
  end if;
  update public.campaigns set
    title = left(btrim(p ->> 'title'), 150),
    story = nullif(btrim(coalesce(p ->> 'story', '')), ''),
    target = nullif(p ->> 'target', '')::numeric,
    ends_on = nullif(p ->> 'ends_on', '')::date,
    cover_url = nullif(btrim(coalesce(p ->> 'cover_url', '')), ''),
    show_donors = coalesce((p ->> 'show_donors')::boolean, show_donors),
    status = coalesce(nullif(p ->> 'status', ''), status)
   where id = v_id;
  return public.giving_overview();
end $$;

create or replace function public.campaign_donations(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.campaigns where id = p_id and school_id = public._staff_school()) or not public.can_manage_giving() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc) from public.donations d where d.campaign_id = p_id and d.status <> 'pending'), '[]'::jsonb);
end $$;

-- Cash / bank / cheque gifts handed to the office.
create or replace function public.donation_record(p_campaign uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare c public.campaigns;
begin
  select * into c from public.campaigns where id = p_campaign and school_id = public._staff_school();
  if not found or not public.can_manage_giving() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce((p ->> 'amount')::numeric, 0) <= 0 then raise exception 'Enter the amount'; end if;
  insert into public.donations (campaign_id, school_id, donor_name, phone, amount, anonymous, message, method, reference, status, source, recorded_by_name, paid_at)
  values (c.id, c.school_id, nullif(btrim(p ->> 'donor_name'), ''), public._norm_phone(p ->> 'phone'), (p ->> 'amount')::numeric,
          coalesce((p ->> 'anonymous')::boolean, false), nullif(btrim(coalesce(p ->> 'message', '')), ''), coalesce(nullif(p ->> 'method', ''), 'Cash'),
          nullif(btrim(coalesce(p ->> 'reference', '')), ''), 'paid', 'office', public._caller_name(), now());
  perform public._donation_thanks(c.id, public._norm_phone(p ->> 'phone'), nullif(btrim(p ->> 'donor_name'), ''), (p ->> 'amount')::numeric);
  return public.campaign_donations(c.id);
end $$;

create or replace function public.donation_void(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_manage_giving() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.donations set status = 'void' where id = p_id and school_id = public._staff_school() and source = 'office';
  if not found then raise exception 'Only gifts recorded by the office can be voided here'; end if;
end $$;

create or replace function public._donation_thanks(p_campaign uuid, p_phone text, p_name text, p_amount numeric)
returns void language plpgsql security definer set search_path = public
as $$
declare c public.campaigns; g public.giving_settings;
begin
  select * into c from public.campaigns where id = p_campaign;
  g := public._giving_settings(c.school_id);
  if not g.thank_you_sms or p_phone is null then return; end if;
  perform public._queue_sms(c.school_id, p_phone, (select school_name from public.schools where id = c.school_id) || ': thank you'
    || coalesce(' ' || public._bot_first(p_name), '') || ' for your gift of ' || public._fmt_kes(p_amount) || ' to ' || c.title || '.', 'gift:' || c.id);
end $$;

-- Public give page (no sign-in).
create or replace function public.giving_page(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare c public.campaigns; v_pay uuid; m public.school_mpesa_settings;
begin
  select * into c from public.campaigns where code = upper(btrim(coalesce(p_code, ''))) and status <> 'draft';
  if not found then return jsonb_build_object('found', false); end if;
  v_pay := public._pay_school(c.school_id);
  select * into m from public.school_mpesa_settings where school_id = v_pay;
  return jsonb_build_object('found', true, 'code', c.code, 'title', c.title, 'story', c.story, 'target', c.target, 'ends_on', c.ends_on,
    'cover_url', c.cover_url, 'open', c.status = 'live' and (c.ends_on is null or c.ends_on >= public._today()),
    'school', (select school_name from public.schools where id = c.school_id),
    'logo_url', (select logo_url from public.finance_settings where school_id = c.school_id),
    'progress', public._campaign_raised(c.id),
    'online', coalesce(m.enabled, false),
    'paybill', case when m.transaction_type = 'paybill' then m.shortcode end,
    'till', case when m.transaction_type = 'till' then m.till_number end,
    'donors', case when c.show_donors then coalesce((
       select jsonb_agg(jsonb_build_object('name', case when d.anonymous or d.donor_name is null then 'Well-wisher' else public._mask_name(d.donor_name) end,
                        'amount', d.amount, 'message', left(d.message, 140), 'at', d.paid_at) order by d.paid_at desc)
         from (select * from public.donations where campaign_id = c.id and status = 'paid' order by paid_at desc limit 20) d), '[]'::jsonb) end);
end $$;

-- pay-donate edge function (service role): create the pending gift, then the STK push.
create or replace function public.donation_start(p_code text, p_name text, p_phone text, p_amount int, p_anonymous boolean, p_message text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare c public.campaigns; v_phone text := public._norm_phone(p_phone); v_id uuid;
begin
  select * into c from public.campaigns where code = upper(btrim(coalesce(p_code, ''))) and status = 'live' and (ends_on is null or ends_on >= public._today());
  if not found then raise exception 'This campaign is not taking gifts now'; end if;
  if v_phone is null then raise exception 'Enter a Safaricom number like 0712 345 678'; end if;
  if p_amount is null or p_amount < 10 or p_amount > 250000 then raise exception 'Enter an amount between KES 10 and 250,000'; end if;
  if (select count(*) from public.donations where phone = v_phone and created_at > now() - interval '1 hour') >= 6 then
    raise exception 'Too many attempts from this number. Try again later.';
  end if;
  insert into public.donations (campaign_id, school_id, donor_name, phone, amount, anonymous, message, status, source)
  values (c.id, c.school_id, nullif(left(btrim(coalesce(p_name, '')), 80), ''), v_phone, p_amount, coalesce(p_anonymous, false),
          nullif(left(btrim(coalesce(p_message, '')), 280), ''), 'pending', 'online')
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'school_id', c.school_id, 'code', c.code, 'phone', v_phone, 'amount', p_amount);
end $$;

create or replace function public.donation_set_checkout(p_id uuid, p_checkout text)
returns void language sql security definer set search_path = public
as $$ update public.donations set checkout_request_id = p_checkout where id = p_id and status = 'pending' $$;

create or replace function public.donation_complete(p_checkout text, p_result_code text, p_result_desc text, p_receipt text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare d public.donations;
begin
  select * into d from public.donations where checkout_request_id = p_checkout for update;
  if not found or d.status <> 'pending' then return jsonb_build_object('ok', true); end if;
  update public.donations set status = case when p_result_code = '0' then 'paid' else 'failed' end, result_desc = p_result_desc,
         reference = coalesce(upper(p_receipt), reference), paid_at = case when p_result_code = '0' then now() end
   where id = d.id;
  if p_result_code = '0' then perform public._donation_thanks(d.campaign_id, d.phone, d.donor_name, d.amount); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.donation_status(p_id uuid)
returns jsonb language sql stable security definer set search_path = public
as $$ select jsonb_build_object('status', status, 'result_desc', result_desc) from public.donations where id = p_id $$;

-- Paybill gifts: account number = campaign code (or GIVE + code). Unmatched student payments fall through to this.
create or replace function public.record_c2b_transaction(
  p_school uuid, p_trans_id text, p_amount numeric, p_bill_ref text, p_msisdn text,
  p_name text, p_trans_time timestamptz, p_raw jsonb default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_adm text; v_res jsonb; v_note text; v_target uuid := p_school; g uuid := public._school_group(p_school);
  v_schools uuid[]; v_cands text[]; c public.campaigns; v_ref text := upper(regexp_replace(coalesce(p_bill_ref, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if p_trans_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'Bad C2B payload';
  end if;
  if g is not null then
    select array_agg(school_id) into v_schools from public.school_group_members where group_id = g;
  else
    v_schools := array[p_school];
  end if;
  perform pg_advisory_xact_lock(hashtext('mpesa:' || upper(p_trans_id)));
  if exists (select 1 from public.mpesa_transactions where school_id = any (v_schools) and upper(trans_id) = upper(p_trans_id)) then
    return jsonb_build_object('ok', true, 'reason', 'duplicate');
  end if;

  v_adm := public._match_student(p_school, p_bill_ref);
  if v_adm is null and g is not null then
    select array_agg(distinct x) into v_cands
      from (select public._match_student(sid, p_bill_ref) as x from unnest(v_schools) as t(sid) where sid <> p_school) q
     where x is not null;
    if coalesce(array_length(v_cands, 1), 0) = 1 then v_adm := v_cands[1]; end if;
    if coalesce(array_length(v_cands, 1), 0) > 1 then v_note := 'Account number matches students at more than one branch'; end if;
  end if;
  -- Not a student: a fundraising campaign of these schools? (codes start with a letter, e.g. GK3F9A)
  if v_adm is null and v_note is null then
  select * into c from public.campaigns
   where school_id = any (v_schools) and status <> 'draft' and (code = v_ref or 'GIVE' || code = v_ref) limit 1;
  if c.id is not null then
    insert into public.donations (campaign_id, school_id, donor_name, phone, amount, method, reference, status, source, paid_at)
    values (c.id, c.school_id, nullif(btrim(coalesce(p_name, '')), ''), public._norm_phone(p_msisdn), p_amount, 'M-PESA', upper(p_trans_id), 'paid', 'paybill', now());
    insert into public.mpesa_transactions (school_id, trans_id, source, amount, bill_ref, msisdn, payer_name, trans_time, status, note, raw)
    values (c.school_id, upper(p_trans_id), 'c2b', p_amount, p_bill_ref, p_msisdn, p_name, p_trans_time, 'ignored', 'Donation: ' || c.title, p_raw);
    perform public._donation_thanks(c.id, public._norm_phone(p_msisdn), p_name, p_amount);
    return jsonb_build_object('ok', true, 'donation', c.code);
  end if;
  end if;

  if v_adm is not null then
    select school_id into v_target from public.students where adm_no = v_adm;
    begin
      v_res := public._insert_fee_payment(v_target, v_adm, p_amount, 'M-PESA', upper(p_trans_id),
                                          (coalesce(p_trans_time, now()) at time zone 'Africa/Nairobi')::date,
                                          null, null, 'c2b', null);
    exception when others then
      v_res := null; v_note := sqlerrm;
    end;
  else
    v_note := coalesce(v_note, 'Account number does not match a student');
  end if;

  insert into public.mpesa_transactions (school_id, trans_id, source, amount, bill_ref, msisdn, payer_name,
                                         trans_time, matched_adm_no, fee_payment_id, status, note, raw)
  values (case when v_res is not null then v_target else p_school end, upper(p_trans_id), 'c2b', p_amount, p_bill_ref, p_msisdn, p_name, p_trans_time,
          case when v_res is not null then v_adm end, (v_res->>'id')::uuid,
          case when v_res is not null then 'applied' else 'unmatched' end, v_note, p_raw);

  return jsonb_build_object('ok', true, 'applied', v_res is not null, 'adm_no', v_adm, 'school_id', v_target);
end $$;
revoke all on function public.record_c2b_transaction(uuid, text, numeric, text, text, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.record_c2b_transaction(uuid, text, numeric, text, text, text, timestamptz, jsonb) to service_role;

-- Alumni: public sign-up page and the school's register.
create or replace function public.alumni_portal(p_code text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when g.school_id is null then jsonb_build_object('found', false) else jsonb_build_object(
    'found', true, 'open', g.alumni_open, 'intro', g.alumni_intro,
    'school', (select school_name from public.schools where id = g.school_id),
    'logo_url', (select logo_url from public.finance_settings where school_id = g.school_id),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'title', c.title) order by c.created_at desc)
                             from public.campaigns c where c.school_id = g.school_id and c.status = 'live'), '[]'::jsonb)) end
    from (select 1) one left join public.giving_settings g on g.public_code = upper(btrim(coalesce(p_code, '')));
$$;

create or replace function public.alumni_register(p_code text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.giving_settings; v_phone text := public._norm_phone(p ->> 'phone'); v_year int := nullif(p ->> 'year_left', '')::int;
begin
  select * into g from public.giving_settings where public_code = upper(btrim(coalesce(p_code, '')));
  if not found or not g.alumni_open then raise exception 'This alumni link is not open'; end if;
  if length(btrim(coalesce(p ->> 'name', ''))) < 3 then raise exception 'Enter your full name'; end if;
  if v_phone is null and coalesce(btrim(p ->> 'email'), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a phone number or an email address'; end if;
  if v_year is not null and (v_year < 1900 or v_year > extract(year from public._today())::int) then raise exception 'Check the year you left'; end if;
  if (select count(*) from public.alumni where school_id = g.school_id and created_at > now() - interval '1 hour') >= 200 then
    raise exception 'Many people are signing up right now. Please try again later.';
  end if;
  if v_phone is not null and exists (select 1 from public.alumni where school_id = g.school_id and phone = v_phone) then
    update public.alumni set name = left(btrim(p ->> 'name'), 120), email = coalesce(nullif(lower(btrim(p ->> 'email')), ''), email),
           year_left = coalesce(v_year, year_left), last_class = coalesce(nullif(btrim(p ->> 'last_class'), ''), last_class),
           town = coalesce(nullif(btrim(p ->> 'town'), ''), town), occupation = coalesce(nullif(btrim(p ->> 'occupation'), ''), occupation),
           employer = coalesce(nullif(btrim(p ->> 'employer'), ''), employer), consent = coalesce((p ->> 'consent')::boolean, consent)
     where school_id = g.school_id and phone = v_phone;
    return jsonb_build_object('ok', true, 'updated', true);
  end if;
  insert into public.alumni (school_id, name, phone, email, year_left, last_class, adm_no, town, occupation, employer, consent)
  values (g.school_id, left(btrim(p ->> 'name'), 120), v_phone, nullif(lower(btrim(p ->> 'email')), ''), v_year,
          nullif(btrim(p ->> 'last_class'), ''), nullif(upper(btrim(p ->> 'adm_no')), ''), nullif(btrim(p ->> 'town'), ''),
          nullif(btrim(p ->> 'occupation'), ''), nullif(btrim(p ->> 'employer'), ''), coalesce((p ->> 'consent')::boolean, true));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.alumni_list(p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not (public.can_manage_giving() or public.can_message()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.year_left desc nulls last, a.name) from public.alumni a
                    where a.school_id = v_school and a.status <> 'hidden'
                      and (coalesce(btrim(p_q), '') = '' or a.name ilike '%' || btrim(p_q) || '%' or a.occupation ilike '%' || btrim(p_q) || '%'
                           or a.town ilike '%' || btrim(p_q) || '%' or a.year_left::text = btrim(p_q))), '[]'::jsonb);
end $$;

create or replace function public.alumni_set(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not (public.can_manage_giving() or public.can_message()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status not in ('new', 'verified', 'hidden') then raise exception 'Unknown status'; end if;
  update public.alumni set status = p_status where id = p_id and school_id = public._staff_school();
end $$;

-- SMS to alumni who agreed to be contacted. {name} becomes each person's first name.
create or replace function public.alumni_message(p_text text, p_year int default null, p_ids uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); a record; n int := 0;
begin
  if v_school is null or not public.can_message() then raise exception 'Only the office can message alumni' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_text, ''))) < 5 then raise exception 'Write the message'; end if;
  for a in select * from public.alumni where school_id = v_school and status <> 'hidden' and consent and phone is not null
            and (p_year is null or year_left = p_year) and (p_ids is null or id = any (p_ids)) loop
    if public._queue_sms(v_school, a.phone, replace(p_text, '{name}', public._bot_first(a.name)), 'alumni') then n := n + 1; end if;
  end loop;
  return jsonb_build_object('queued', n);
end $$;

create or replace function public.giving_save_settings(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_manage_giving() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._giving_settings(v_school);
  update public.giving_settings set alumni_open = coalesce((p ->> 'alumni_open')::boolean, alumni_open),
         thank_you_sms = coalesce((p ->> 'thank_you_sms')::boolean, thank_you_sms),
         alumni_intro = case when p ? 'alumni_intro' then nullif(btrim(p ->> 'alumni_intro'), '') else alumni_intro end, updated_at = now()
   where school_id = v_school;
  return public.giving_overview();
end $$;

-- ═════════════════════════════════════ PART D: HUB FLAGS, GRANTS ═════════════════════════════════════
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

revoke execute on function public.parent_bot(text, text, text), public.ussd_menu(text, text), public.sub_complete_payment(text, text, text, text),
  public.donation_start(text, text, text, int, boolean, text), public.donation_set_checkout(uuid, text),
  public.donation_complete(text, text, text, text), public._sub_apply_payment(uuid), public._donation_thanks(uuid, text, text, numeric),
  public._bot_children(text) from public, anon, authenticated;
grant execute on function public.parent_bot(text, text, text), public.ussd_menu(text, text), public.sub_complete_payment(text, text, text, text),
  public.donation_start(text, text, text, int, boolean, text), public.donation_set_checkout(uuid, text),
  public.donation_complete(text, text, text, text) to service_role;
grant execute on function public.parent_channel_activity(), public.set_parent_channel(text), public.my_subscription(), public.sub_start_payment(uuid, text),
  public.platform_overview(), public.platform_set_school(uuid, jsonb), public.platform_save_settings(jsonb),
  public.platform_bill(text, date, date, uuid[]), public.platform_record_payment(uuid, numeric, text, text), public.platform_void_invoice(uuid),
  public.giving_overview(), public.campaign_save(jsonb), public.campaign_donations(uuid), public.donation_record(uuid, jsonb), public.donation_void(uuid),
  public.alumni_list(text), public.alumni_set(uuid, text), public.alumni_message(text, int, uuid[]), public.giving_save_settings(jsonb) to authenticated;
grant execute on function public.giving_page(text), public.alumni_portal(text), public.alumni_register(text, jsonb), public.donation_status(uuid) to anon, authenticated;
