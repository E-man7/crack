-- Online admissions.
--   * A public application form (no sign-in) at <web app>/apply/<code>. Share the link by SMS, WhatsApp or social media.
--   * Applicants list for the office: shortlist, interview / entrance test dates, scores, documents seen,
--     waiting list, offer letters, accept / decline (the family can reply from their private tracking link).
--   * Enrol: creates the student, the parent contact, day / boarder, and bills the entry term from the fee structure.
-- Needs 20261217000004_bursar.sql (_queue_sms, _norm_phone, _next_no, _bill_student, _current_term, _today),
-- 20261218000004_forms_campuses.sql (_staff_school for campuses) and 20261218000005 (staff_tools keys).
-- Safe to run more than once.

-- 1. Who runs admissions ---------------------------------------------------------------------------
create or replace function public.can_manage_admissions()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Secretary', 'Principal', 'Deputy Principal']); $$;

-- 2. Tables -------------------------------------------------------------------------------------------
create table if not exists public.admission_settings (
  school_id        uuid primary key references public.schools(id) on delete cascade,
  public_code      text not null unique,
  is_open          boolean not null default false,
  intro            text,
  classes          text[] not null default '{}',
  boarding_options text not null default 'both' check (boarding_options in ('day', 'boarder', 'both')),
  entry_year       text,
  entry_term       text,
  closes_on        date,
  documents        text[] not null default array['Birth certificate', 'Latest school report', 'Leaving certificate (if transferring)', 'Two passport photos'],
  questions        jsonb not null default '[]'::jsonb,
  application_fee  numeric not null default 0 check (application_fee >= 0),
  fee_instructions text,
  adm_prefix       text not null default '',
  adm_digits       int not null default 4 check (adm_digits between 1 and 8),
  sms_updates      boolean not null default true,
  contact_phone    text,
  offer_terms      text,
  link_base        text,
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);

create table if not exists public.admission_applications (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  ref_no             text not null,
  token              text not null unique,
  status             text not null default 'new' check (status in
                       ('new', 'shortlisted', 'interview', 'waitlisted', 'offered', 'accepted', 'declined', 'rejected', 'withdrawn', 'enrolled')),
  source             text not null default 'online' check (source in ('online', 'office')),
  name               text not null,
  gender             text check (gender in ('male', 'female')),
  date_of_birth      date,
  class_applied      text not null,
  boarding           text check (boarding in ('day', 'boarder')),
  entry_year         text,
  entry_term         text,
  previous_school    text,
  previous_class     text,
  assessment_no      text,
  assessment_result  text,
  upi                text,
  birth_cert_no      text,
  medical_notes      text,
  special_needs      text,
  parent_name        text not null,
  parent_relationship text,
  parent_phone       text not null,
  parent_email       text,
  parent_id_no       text,
  alt_contact_name   text,
  alt_contact_phone  text,
  home_area          text,
  how_heard          text,
  answers            jsonb not null default '{}'::jsonb,
  documents          jsonb not null default '{}'::jsonb,
  app_fee_paid       boolean not null default false,
  app_fee_ref        text,
  interview_at       timestamptz,
  interview_venue    text,
  interview_note     text,
  score              numeric,
  assessment_note    text,
  offer              jsonb,
  offer_sent_at      timestamptz,
  offer_expires      date,
  replied_at         timestamptz,
  reply_note         text,
  decision_note      text,
  adm_no             text,
  enrolled_at        timestamptz,
  created_by         uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (school_id, ref_no)
);
create index if not exists admission_applications_school_idx on public.admission_applications (school_id, status, created_at desc);
create index if not exists admission_applications_phone_idx on public.admission_applications (school_id, parent_phone);

create table if not exists public.admission_events (
  id             bigserial primary key,
  application_id uuid not null references public.admission_applications(id) on delete cascade,
  school_id      uuid not null references public.schools(id) on delete cascade,
  at             timestamptz not null default now(),
  actor          text,
  action         text not null,
  note           text
);
create index if not exists admission_events_app_idx on public.admission_events (application_id, at);

-- Read only through the functions below (the public form never touches the tables).
alter table public.admission_settings enable row level security;
alter table public.admission_applications enable row level security;
alter table public.admission_events enable row level security;
revoke all on public.admission_settings, public.admission_applications, public.admission_events from anon;

drop policy if exists admission_settings_staff_read on public.admission_settings;
create policy admission_settings_staff_read on public.admission_settings for select to authenticated
  using (school_id = public._staff_school() and public.can_manage_admissions());
drop policy if exists admission_applications_staff_read on public.admission_applications;
create policy admission_applications_staff_read on public.admission_applications for select to authenticated
  using (school_id = public._staff_school() and public.can_manage_admissions());
drop policy if exists admission_events_staff_read on public.admission_events;
create policy admission_events_staff_read on public.admission_events for select to authenticated
  using (school_id = public._staff_school() and public.can_manage_admissions());

-- 3. Helpers ------------------------------------------------------------------------------------------
-- The school's settings; created on first use with a random public code and an admission-number
-- pattern guessed from the existing students (e.g. HC0001 → prefix HC, 4 digits).
create or replace function public._adm_settings(p_school uuid)
returns public.admission_settings
language plpgsql security definer set search_path = public
as $$
declare s public.admission_settings; v_prefix text; v_digits int; v_code text;
begin
  select * into s from public.admission_settings where school_id = p_school;
  if found then return s; end if;
  select substring(upper(adm_no) from '^([A-Z/-]*)[0-9]+$'), length(substring(adm_no from '([0-9]+)$'))
    into v_prefix, v_digits
    from public.students where school_id = p_school and upper(adm_no) ~ '^[A-Z/-]{0,10}[0-9]{1,8}$'
   group by 1, 2 order by count(*) desc limit 1;
  loop
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 6));
    exit when not exists (select 1 from public.admission_settings where public_code = v_code);
  end loop;
  insert into public.admission_settings (school_id, public_code, adm_prefix, adm_digits, contact_phone, entry_year)
  values (p_school, v_code, coalesce(v_prefix, ''), least(greatest(coalesce(v_digits, 4), 1), 8),
          (select phone from public.finance_settings where school_id = p_school),
          extract(year from public._today())::text)
  on conflict (school_id) do nothing;
  select * into s from public.admission_settings where school_id = p_school;
  return s;
end $$;

create or replace function public._adm_classes(p_school uuid)
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(nullif((select classes from public.admission_settings where school_id = p_school), '{}'),
                  (select array_agg(c order by c) from (select distinct class c from public.students
                     where school_id = p_school and coalesce(class, '') <> '') x),
                  '{}');
$$;

create or replace function public._adm_log(p_app uuid, p_school uuid, p_action text, p_note text)
returns void language sql security definer set search_path = public
as $$
  insert into public.admission_events (application_id, school_id, actor, action, note)
  values (p_app, p_school, case when auth.uid() is null then 'Family (online)' else public._caller_name() end, p_action, left(p_note, 1000));
$$;

create or replace function public._adm_link(p_base text, p_token text)
returns text language sql immutable
as $$ select case when coalesce(btrim(p_base), '') <> '' then rtrim(btrim(p_base), '/') || '/application/' || p_token end $$;

create or replace function public._adm_first(p_name text)
returns text language sql immutable
as $$ select left(split_part(btrim(coalesce(p_name, '')), ' ', 1), 30) $$;

-- Entry year / term an offer or bill is for: the offer's, else the settings', else the running term.
create or replace function public._adm_entry(p_school uuid, a public.admission_applications)
returns table (academic_year text, term text)
language plpgsql stable security definer set search_path = public
as $$
declare s public.admission_settings; c record;
begin
  select * into s from public.admission_settings where school_id = p_school;
  select * into c from public._current_term(p_school);
  academic_year := coalesce(nullif(a.offer ->> 'entry_year', ''), a.entry_year, s.entry_year, c.academic_year, extract(year from public._today())::text);
  term := coalesce(nullif(a.offer ->> 'entry_term', ''), a.entry_term, s.entry_term, c.term, 'Term 1');
  return next;
end $$;

-- Expected first-term fees from the fee structure (compulsory items only), as on the offer letter.
create or replace function public._adm_fee_estimate(p_school uuid, p_class text, p_boarding text, p_year text, p_term text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with lines as (
    select distinct on (fs.fee_item_id) fi.name, fi.priority, fs.amount
      from public.fee_structure fs join public.fee_items fi on fi.id = fs.fee_item_id
     where fs.school_id = p_school and fs.academic_year = p_year and fs.term = p_term
       and (fs.class = upper(p_class) or fs.class = '*') and fs.applies_to in ('all', coalesce(p_boarding, 'day'))
       and fi.active and not fi.is_optional and fs.amount > 0
     order by fs.fee_item_id, (fs.class = '*'), (fs.applies_to = 'all')
  )
  select jsonb_build_object('year', p_year, 'term', p_term,
           'items', coalesce(jsonb_agg(jsonb_build_object('name', name, 'amount', amount) order by priority, name), '[]'::jsonb),
           'total', coalesce(sum(amount), 0))
    from lines;
$$;

-- Clean and check an application (public form or office). Raises a friendly message on a problem.
create or replace function public._adm_row(p jsonb, s public.admission_settings, p_office boolean)
returns public.admission_applications
language plpgsql stable security definer set search_path = public
as $$
declare
  r public.admission_applications;
  v_classes text[] := public._adm_classes(s.school_id);
  v_ans jsonb := '{}'::jsonb; q jsonb; v_val text;
  t text;
begin
  r.name := nullif(regexp_replace(btrim(coalesce(p ->> 'name', '')), '\s+', ' ', 'g'), '');
  if r.name is null or length(r.name) < 3 or length(r.name) > 120 then raise exception 'Enter the child''s full name'; end if;
  r.class_applied := nullif(upper(btrim(coalesce(p ->> 'class_applied', ''))), '');
  if r.class_applied is null then raise exception 'Choose the class / grade the child is applying for'; end if;
  if not p_office and cardinality(v_classes) > 0 and not (r.class_applied = any (v_classes)) then
    raise exception 'The school is not taking applications for %', r.class_applied;
  end if;
  r.gender := nullif(lower(btrim(coalesce(p ->> 'gender', ''))), '');
  if r.gender is not null and r.gender not in ('male', 'female') then raise exception 'Choose male or female'; end if;
  t := nullif(btrim(coalesce(p ->> 'date_of_birth', '')), '');
  if t is not null then
    begin r.date_of_birth := t::date;
    exception when others then raise exception 'Enter the date of birth as YYYY-MM-DD';
    end;
    if r.date_of_birth > public._today() or r.date_of_birth < public._today() - interval '30 years' then
      raise exception 'Check the date of birth';
    end if;
  end if;
  r.boarding := nullif(lower(btrim(coalesce(p ->> 'boarding', ''))), '');
  if r.boarding is not null and r.boarding not in ('day', 'boarder') then raise exception 'Choose day or boarding'; end if;
  if not p_office and r.boarding is not null and s.boarding_options <> 'both' and r.boarding <> s.boarding_options then
    raise exception 'The school only takes % scholars', case s.boarding_options when 'day' then 'day' else 'boarding' end;
  end if;
  r.entry_year := coalesce(nullif(btrim(coalesce(p ->> 'entry_year', '')), ''), s.entry_year);
  r.entry_term := coalesce(nullif(btrim(coalesce(p ->> 'entry_term', '')), ''), s.entry_term);
  r.previous_school   := nullif(left(btrim(coalesce(p ->> 'previous_school', '')), 150), '');
  r.previous_class    := nullif(left(btrim(coalesce(p ->> 'previous_class', '')), 40), '');
  r.assessment_no     := nullif(left(btrim(coalesce(p ->> 'assessment_no', '')), 40), '');
  r.assessment_result := nullif(left(btrim(coalesce(p ->> 'assessment_result', '')), 200), '');
  r.upi               := nullif(upper(left(btrim(coalesce(p ->> 'upi', '')), 30)), '');
  r.birth_cert_no     := nullif(left(btrim(coalesce(p ->> 'birth_cert_no', '')), 30), '');
  r.medical_notes     := nullif(left(btrim(coalesce(p ->> 'medical_notes', '')), 1000), '');
  r.special_needs     := nullif(left(btrim(coalesce(p ->> 'special_needs', '')), 1000), '');
  r.parent_name := nullif(regexp_replace(btrim(coalesce(p ->> 'parent_name', '')), '\s+', ' ', 'g'), '');
  if r.parent_name is null or length(r.parent_name) < 3 or length(r.parent_name) > 120 then raise exception 'Enter the parent / guardian''s name'; end if;
  r.parent_relationship := nullif(left(btrim(coalesce(p ->> 'parent_relationship', '')), 40), '');
  r.parent_phone := public._norm_phone(p ->> 'parent_phone');
  if r.parent_phone is null then raise exception 'Enter a valid Kenyan mobile number for the parent, e.g. 0712 345 678'; end if;
  r.parent_email := nullif(lower(left(btrim(coalesce(p ->> 'parent_email', '')), 120)), '');
  if r.parent_email is not null and r.parent_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Check the email address'; end if;
  r.parent_id_no      := nullif(left(btrim(coalesce(p ->> 'parent_id_no', '')), 20), '');
  r.alt_contact_name  := nullif(left(btrim(coalesce(p ->> 'alt_contact_name', '')), 120), '');
  r.alt_contact_phone := coalesce(public._norm_phone(p ->> 'alt_contact_phone'), nullif(left(btrim(coalesce(p ->> 'alt_contact_phone', '')), 20), ''));
  r.home_area         := nullif(left(btrim(coalesce(p ->> 'home_area', '')), 120), '');
  r.how_heard         := nullif(left(btrim(coalesce(p ->> 'how_heard', '')), 80), '');
  -- Answers to the school's own questions (only the questions it asked, short text).
  if jsonb_typeof(p -> 'answers') = 'object' then
    for q in select * from jsonb_array_elements(coalesce(s.questions, '[]'::jsonb)) loop
      v_val := left(btrim(coalesce(p -> 'answers' ->> (q ->> 'id'), '')), 1000);
      if v_val <> '' then v_ans := v_ans || jsonb_build_object(q ->> 'id', v_val); end if;
      if not p_office and coalesce((q ->> 'required')::boolean, false) and v_val = '' then
        raise exception 'Please answer: %', q ->> 'label';
      end if;
    end loop;
  end if;
  r.answers := v_ans;
  r.school_id := s.school_id;
  return r;
end $$;

-- Next free admission number in the school's pattern (prefix + zero-padded number).
create or replace function public._next_adm_no(p_school uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare s public.admission_settings := public._adm_settings(p_school); v_n bigint; v text;
begin
  select coalesce(max(substring(upper(adm_no) from '([0-9]{1,12})$')::bigint), 0) into v_n
    from public.students
   where school_id = p_school and upper(adm_no) ~ ('^' || s.adm_prefix || '[0-9]{1,12}$');
  loop
    v_n := v_n + 1;
    v := s.adm_prefix || lpad(v_n::text, s.adm_digits, '0');
    exit when not exists (select 1 from public.students where upper(adm_no) = v)
          and not exists (select 1 from public.admission_applications where upper(adm_no) = v);
  end loop;
  return v;
end $$;

create or replace function public._adm_sms(a public.admission_applications, p_text text)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  if not coalesce((select sms_updates from public.admission_settings where school_id = a.school_id), true) then return false; end if;
  return public._queue_sms(a.school_id, a.parent_phone, p_text, 'admission:' || a.id);
end $$;

create or replace function public._adm_school_name(p_school uuid)
returns text language sql stable security definer set search_path = public
as $$ select coalesce((select school_name from public.schools where id = p_school), 'School') $$;

-- 4. Public (no sign-in) ---------------------------------------------------------------------------
-- What the application page shows. {found:false} for an unknown code.
create or replace function public.admission_portal(p_code text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare s public.admission_settings; f public.finance_settings;
begin
  select * into s from public.admission_settings where public_code = upper(btrim(coalesce(p_code, '')));
  if not found then return jsonb_build_object('found', false); end if;
  select * into f from public.finance_settings where school_id = s.school_id;
  return jsonb_build_object(
    'found', true,
    'school', public._adm_school_name(s.school_id),
    'logo_url', f.logo_url,
    'contact', coalesce(s.contact_phone, f.phone, (select contact_info from public.schools where id = s.school_id)),
    'email', f.email,
    'address', f.address,
    'is_open', s.is_open and (s.closes_on is null or s.closes_on >= public._today()),
    'closes_on', s.closes_on,
    'intro', s.intro,
    'classes', public._adm_classes(s.school_id),
    'boarding_options', s.boarding_options,
    'entry_year', s.entry_year,
    'entry_term', s.entry_term,
    'documents', to_jsonb(s.documents),
    'questions', s.questions,
    'application_fee', s.application_fee,
    'fee_instructions', s.fee_instructions);
end $$;

create or replace function public.submit_application(p_code text, p jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  s public.admission_settings; r public.admission_applications; v_dup text; v_link text;
begin
  select * into s from public.admission_settings where public_code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'This application link is not valid. Ask the school for the right one.'; end if;
  if not s.is_open or (s.closes_on is not null and s.closes_on < public._today()) then
    raise exception 'Applications to % are closed at the moment', public._adm_school_name(s.school_id);
  end if;
  if jsonb_typeof(p) <> 'object' or length(p::text) > 20000 then raise exception 'The application is too long'; end if;
  r := public._adm_row(p, s, false);

  -- Limits against mistakes and abuse.
  select ref_no into v_dup from public.admission_applications
   where school_id = s.school_id and parent_phone = r.parent_phone and lower(name) = lower(r.name)
     and status not in ('rejected', 'withdrawn', 'declined') limit 1;
  if v_dup is not null then
    raise exception 'You have already applied for % (reference %). Use the tracking link in the SMS, or call the school.', r.name, v_dup;
  end if;
  if (select count(*) from public.admission_applications
       where school_id = s.school_id and parent_phone = r.parent_phone and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many applications from this phone number today. Please call the school.';
  end if;
  if (select count(*) from public.admission_applications
       where school_id = s.school_id and source = 'online' and created_at > now() - interval '1 hour') >= 150 then
    raise exception 'The school is receiving a lot of applications right now. Please try again in an hour.';
  end if;

  r.id := gen_random_uuid();
  r.token := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  r.ref_no := public._next_no(s.school_id, 'APP');
  r.status := 'new'; r.source := 'online';
  r.documents := '{}'::jsonb; r.app_fee_paid := false;
  r.created_at := now(); r.updated_at := now();
  insert into public.admission_applications select (r).*;
  perform public._adm_log(r.id, s.school_id, 'submitted', 'Applied online for ' || r.class_applied);

  v_link := public._adm_link(s.link_base, r.token);
  perform public._adm_sms(r, public._adm_school_name(s.school_id) || ': we have received the application for '
    || public._adm_first(r.name) || ' (' || r.class_applied || '). Ref ' || r.ref_no || '.'
    || case when v_link is not null then ' Track it: ' || v_link else ' We will contact you on this number.' end);
  return jsonb_build_object('ref_no', r.ref_no, 'token', r.token, 'school', public._adm_school_name(s.school_id),
                            'application_fee', s.application_fee, 'fee_instructions', s.fee_instructions,
                            'documents', to_jsonb(s.documents));
end $$;

-- The family's tracking page / offer letter (private link from the SMS).
create or replace function public.application_by_token(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare a public.admission_applications; s public.admission_settings; f public.finance_settings; e record; v_fees jsonb;
begin
  select * into a from public.admission_applications where token = btrim(coalesce(p_token, ''));
  if not found then return jsonb_build_object('found', false); end if;
  select * into s from public.admission_settings where school_id = a.school_id;
  select * into f from public.finance_settings where school_id = a.school_id;
  select * into e from public._adm_entry(a.school_id, a);
  if a.status in ('offered', 'accepted', 'enrolled') then
    v_fees := public._adm_fee_estimate(a.school_id, coalesce(a.offer ->> 'class', a.class_applied),
                                       coalesce(a.offer ->> 'boarding', a.boarding), e.academic_year, e.term);
  end if;
  return jsonb_build_object(
    'found', true,
    'school', public._adm_school_name(a.school_id),
    'logo_url', f.logo_url, 'address', f.address, 'email', f.email,
    'contact', coalesce(s.contact_phone, f.phone, (select contact_info from public.schools where id = a.school_id)),
    'ref_no', a.ref_no, 'name', a.name, 'class_applied', a.class_applied, 'boarding', a.boarding,
    'parent_name', a.parent_name, 'status', a.status, 'applied_on', a.created_at,
    'interview_at', a.interview_at, 'interview_venue', a.interview_venue, 'interview_note', a.interview_note,
    'documents', to_jsonb(coalesce(s.documents, '{}')),
    'offer', case when a.status in ('offered', 'accepted', 'declined', 'enrolled') then a.offer end,
    'offer_sent_at', a.offer_sent_at, 'offer_expires', a.offer_expires, 'offer_terms', s.offer_terms,
    'entry_year', e.academic_year, 'entry_term', e.term,
    'fees', v_fees,
    'can_reply', a.status = 'offered' and (a.offer_expires is null or a.offer_expires >= public._today()),
    'adm_no', a.adm_no, 'replied_at', a.replied_at);
end $$;

create or replace function public.reply_offer_by_token(p_token text, p_accept boolean, p_note text default null)
returns text
language plpgsql volatile security definer set search_path = public
as $$
declare a public.admission_applications;
begin
  select * into a from public.admission_applications where token = btrim(coalesce(p_token, '')) for update;
  if not found then raise exception 'This link is not valid'; end if;
  if a.status <> 'offered' then raise exception 'There is no open offer to reply to (status: %)', a.status; end if;
  if a.offer_expires is not null and a.offer_expires < public._today() then
    raise exception 'This offer expired on %. Please call the school.', to_char(a.offer_expires, 'DD Mon YYYY');
  end if;
  update public.admission_applications
     set status = case when p_accept then 'accepted' else 'declined' end, replied_at = now(),
         reply_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), updated_at = now()
   where id = a.id;
  perform public._adm_log(a.id, a.school_id, case when p_accept then 'accepted' else 'declined' end, nullif(btrim(coalesce(p_note, '')), ''));
  return case when p_accept then 'accepted' else 'declined' end;
end $$;

-- 5. Office -------------------------------------------------------------------------------------------
create or replace function public._adm_guard()
returns uuid language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school();
begin
  if v is null or not public.can_manage_admissions() then
    raise exception 'Only the Director, Principal, Deputy, School Admin or Secretary can manage admissions' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public.admission_settings_get()
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); s public.admission_settings;
begin
  s := public._adm_settings(v_school);
  return to_jsonb(s) || jsonb_build_object(
    'known_classes', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from (select distinct class c from public.students
                        where school_id = v_school and coalesce(class, '') <> '') x),
    'next_adm_no', public._next_adm_no(v_school),
    'school', public._adm_school_name(v_school));
end $$;

create or replace function public.save_admission_settings(p jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); s public.admission_settings; v_prefix text; v_q jsonb := '[]'::jsonb; q jsonb; i int := 0;
begin
  s := public._adm_settings(v_school);
  v_prefix := upper(btrim(coalesce(p ->> 'adm_prefix', s.adm_prefix)));
  if v_prefix !~ '^[A-Z/-]{0,10}$' then raise exception 'The admission number prefix can only have letters, / and - (up to 10)'; end if;
  if jsonb_typeof(p -> 'questions') = 'array' then
    for q in select * from jsonb_array_elements(p -> 'questions') loop
      i := i + 1;
      exit when i > 15;
      continue when coalesce(btrim(q ->> 'label'), '') = '';
      v_q := v_q || jsonb_build_array(jsonb_build_object(
        'id', coalesce(nullif(q ->> 'id', ''), 'q' || i), 'label', left(btrim(q ->> 'label'), 200),
        'type', case when q ->> 'type' in ('text', 'yesno', 'choice') then q ->> 'type' else 'text' end,
        'options', case when jsonb_typeof(q -> 'options') = 'array' then q -> 'options' else '[]'::jsonb end,
        'required', coalesce((q ->> 'required')::boolean, false)));
    end loop;
  else
    v_q := s.questions;
  end if;
  update public.admission_settings set
    is_open          = coalesce((p ->> 'is_open')::boolean, is_open),
    intro            = case when p ? 'intro' then nullif(left(btrim(coalesce(p ->> 'intro', '')), 2000), '') else intro end,
    classes          = case when jsonb_typeof(p -> 'classes') = 'array'
                            then array(select distinct upper(btrim(x)) from jsonb_array_elements_text(p -> 'classes') x where btrim(x) <> '')
                            else classes end,
    boarding_options = coalesce(nullif(p ->> 'boarding_options', ''), boarding_options),
    entry_year       = case when p ? 'entry_year' then nullif(btrim(coalesce(p ->> 'entry_year', '')), '') else entry_year end,
    entry_term       = case when p ? 'entry_term' then nullif(btrim(coalesce(p ->> 'entry_term', '')), '') else entry_term end,
    closes_on        = case when p ? 'closes_on' then nullif(p ->> 'closes_on', '')::date else closes_on end,
    documents        = case when jsonb_typeof(p -> 'documents') = 'array'
                            then array(select left(btrim(x), 120) from jsonb_array_elements_text(p -> 'documents') x where btrim(x) <> '' limit 20)
                            else documents end,
    questions        = v_q,
    application_fee  = coalesce(nullif(p ->> 'application_fee', '')::numeric, application_fee),
    fee_instructions = case when p ? 'fee_instructions' then nullif(left(btrim(coalesce(p ->> 'fee_instructions', '')), 500), '') else fee_instructions end,
    adm_prefix       = v_prefix,
    adm_digits       = coalesce(nullif(p ->> 'adm_digits', '')::int, adm_digits),
    sms_updates      = coalesce((p ->> 'sms_updates')::boolean, sms_updates),
    contact_phone    = case when p ? 'contact_phone' then nullif(left(btrim(coalesce(p ->> 'contact_phone', '')), 60), '') else contact_phone end,
    offer_terms      = case when p ? 'offer_terms' then nullif(left(btrim(coalesce(p ->> 'offer_terms', '')), 3000), '') else offer_terms end,
    link_base        = coalesce(nullif(btrim(coalesce(p ->> 'link_base', '')), ''), link_base),
    public_code      = case when coalesce((p ->> 'new_code')::boolean, false)
                            then upper(substr(md5(gen_random_uuid()::text), 1, 6)) else public_code end,
    updated_at = now(), updated_by = auth.uid()
   where school_id = v_school;
  return public.admission_settings_get();
end $$;

-- Applicants list with counts per status. p_year filters by entry year (null = all).
create or replace function public.admission_board(p_year text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); s public.admission_settings;
begin
  s := public._adm_settings(v_school);
  return jsonb_build_object(
    'settings', jsonb_build_object('is_open', s.is_open and (s.closes_on is null or s.closes_on >= public._today()),
                                   'public_code', s.public_code, 'closes_on', s.closes_on, 'entry_year', s.entry_year,
                                   'entry_term', s.entry_term, 'link_base', s.link_base, 'school', public._adm_school_name(v_school)),
    'years', (select coalesce(jsonb_agg(distinct entry_year), '[]'::jsonb) from public.admission_applications
               where school_id = v_school and entry_year is not null),
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
                 select status, count(*) n from public.admission_applications
                  where school_id = v_school and (p_year is null or entry_year = p_year) group by status) x),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
               'id', a.id, 'ref_no', a.ref_no, 'name', a.name, 'gender', a.gender, 'class_applied', a.class_applied,
               'boarding', a.boarding, 'status', a.status, 'source', a.source, 'parent_name', a.parent_name,
               'parent_phone', a.parent_phone, 'previous_school', a.previous_school, 'assessment_result', a.assessment_result,
               'home_area', a.home_area, 'created_at', a.created_at, 'interview_at', a.interview_at, 'score', a.score,
               'app_fee_paid', a.app_fee_paid, 'offer_expires', a.offer_expires, 'adm_no', a.adm_no, 'entry_year', a.entry_year,
               'offer_class', a.offer ->> 'class')
               order by a.created_at desc), '[]'::jsonb)
               from (select * from public.admission_applications
                      where school_id = v_school and (p_year is null or entry_year = p_year)
                      order by created_at desc limit 3000) a));
end $$;

create or replace function public.application_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); a public.admission_applications; s public.admission_settings; e record;
begin
  select * into a from public.admission_applications where id = p_id and school_id = v_school;
  if not found then raise exception 'Application not found'; end if;
  s := public._adm_settings(v_school);
  select * into e from public._adm_entry(v_school, a);
  return to_jsonb(a) || jsonb_build_object(
    'link', public._adm_link(s.link_base, a.token),
    'required_documents', to_jsonb(s.documents),
    'questions', s.questions,
    'offer_terms', s.offer_terms,
    'entry_year_resolved', e.academic_year, 'entry_term_resolved', e.term,
    'fees', public._adm_fee_estimate(v_school, coalesce(a.offer ->> 'class', a.class_applied),
                                     coalesce(a.offer ->> 'boarding', a.boarding, 'day'), e.academic_year, e.term),
    'next_adm_no', case when a.status <> 'enrolled' then public._next_adm_no(v_school) end,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'actor', actor, 'action', action, 'note', note) order by at), '[]'::jsonb)
                 from public.admission_events where application_id = a.id));
end $$;

-- Office: add a walk-in / paper application, or correct an application's details.
create or replace function public.save_application(p jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); s public.admission_settings; r public.admission_applications; v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  s := public._adm_settings(v_school);
  r := public._adm_row(p, s, true);
  if v_id is null then
    r.id := gen_random_uuid();
    r.token := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
    r.ref_no := public._next_no(v_school, 'APP');
    r.status := 'new'; r.source := 'office'; r.created_by := auth.uid();
    r.documents := '{}'::jsonb; r.app_fee_paid := false; r.created_at := now(); r.updated_at := now();
    insert into public.admission_applications select (r).*;
    perform public._adm_log(r.id, v_school, 'submitted', 'Entered at the office for ' || r.class_applied);
    if coalesce((p ->> 'send_sms')::boolean, false) then
      perform public._adm_sms(r, public._adm_school_name(v_school) || ': application for ' || public._adm_first(r.name)
        || ' (' || r.class_applied || ') received. Ref ' || r.ref_no || '.'
        || coalesce(' Track it: ' || public._adm_link(s.link_base, r.token), ''));
    end if;
    return jsonb_build_object('id', r.id, 'ref_no', r.ref_no);
  end if;
  if not exists (select 1 from public.admission_applications where id = v_id and school_id = v_school) then
    raise exception 'Application not found';
  end if;
  update public.admission_applications set
    name = r.name, gender = r.gender, date_of_birth = r.date_of_birth, class_applied = r.class_applied, boarding = r.boarding,
    entry_year = r.entry_year, entry_term = r.entry_term, previous_school = r.previous_school, previous_class = r.previous_class,
    assessment_no = r.assessment_no, assessment_result = r.assessment_result, upi = r.upi, birth_cert_no = r.birth_cert_no,
    medical_notes = r.medical_notes, special_needs = r.special_needs, parent_name = r.parent_name,
    parent_relationship = r.parent_relationship, parent_phone = r.parent_phone, parent_email = r.parent_email,
    parent_id_no = r.parent_id_no, alt_contact_name = r.alt_contact_name, alt_contact_phone = r.alt_contact_phone,
    home_area = r.home_area, how_heard = r.how_heard,
    answers = case when jsonb_typeof(p -> 'answers') = 'object' then r.answers else answers end,
    updated_at = now()
   where id = v_id;
  perform public._adm_log(v_id, v_school, 'edited', null);
  return jsonb_build_object('id', v_id);
end $$;

-- Shortlist / waiting list / not successful / withdrawn / back to new, for one or many.
create or replace function public.set_application_status(p_ids uuid[], p_status text, p_note text default null, p_notify boolean default false)
returns int
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); a public.admission_applications; n int := 0; v_school_name text := public._adm_school_name(v_school);
begin
  if p_status not in ('new', 'shortlisted', 'waitlisted', 'rejected', 'withdrawn') then raise exception 'Unknown status %', p_status; end if;
  for a in select * from public.admission_applications where id = any (p_ids) and school_id = v_school and status <> 'enrolled' for update loop
    update public.admission_applications set status = p_status, decision_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), decision_note),
           updated_at = now() where id = a.id;
    perform public._adm_log(a.id, v_school, p_status, nullif(btrim(coalesce(p_note, '')), ''));
    if p_notify and p_status = 'rejected' then
      perform public._adm_sms(a, v_school_name || ': thank you for applying for ' || public._adm_first(a.name) || ' (Ref ' || a.ref_no
        || '). We are sorry we cannot offer a place this time.');
    elsif p_notify and p_status = 'waitlisted' then
      perform public._adm_sms(a, v_school_name || ': ' || public._adm_first(a.name) || ' (Ref ' || a.ref_no
        || ') is on our waiting list. We will contact you if a place opens.');
    elsif p_notify and p_status = 'shortlisted' then
      perform public._adm_sms(a, v_school_name || ': ' || public._adm_first(a.name) || ' (Ref ' || a.ref_no
        || ') has been shortlisted. We will send the interview / assessment date soon.');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.schedule_interview(p_ids uuid[], p_at timestamptz, p_venue text default null,
                                                     p_note text default null, p_notify boolean default true)
returns int
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard(); a public.admission_applications; n int := 0;
        v_when text := to_char(p_at at time zone 'Africa/Nairobi', 'Dy DD Mon YYYY "at" HH24:MI');
        v_school_name text := public._adm_school_name(v_school); s public.admission_settings;
begin
  if p_at is null then raise exception 'Choose the date and time'; end if;
  s := public._adm_settings(v_school);
  for a in select * from public.admission_applications
            where id = any (p_ids) and school_id = v_school and status in ('new', 'shortlisted', 'interview', 'waitlisted') for update loop
    update public.admission_applications set status = 'interview', interview_at = p_at,
           interview_venue = nullif(left(btrim(coalesce(p_venue, '')), 150), ''),
           interview_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), updated_at = now()
     where id = a.id;
    perform public._adm_log(a.id, v_school, 'interview', v_when || coalesce(' · ' || nullif(btrim(coalesce(p_venue, '')), ''), ''));
    if p_notify then
      perform public._adm_sms(a, v_school_name || ': ' || public._adm_first(a.name) || ' (Ref ' || a.ref_no || ') is invited for an interview / assessment on '
        || v_when || coalesce(' at ' || nullif(btrim(coalesce(p_venue, '')), ''), '') || '.'
        || coalesce(' ' || nullif(left(btrim(coalesce(p_note, '')), 120), ''), '')
        || coalesce(' Details: ' || public._adm_link(s.link_base, a.token), ''));
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Score / notes from the interview or entrance test, documents seen, application fee.
create or replace function public.record_assessment(p_id uuid, p jsonb)
returns void
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard();
begin
  update public.admission_applications set
    score           = case when p ? 'score' then nullif(p ->> 'score', '')::numeric else score end,
    assessment_note = case when p ? 'assessment_note' then nullif(left(btrim(coalesce(p ->> 'assessment_note', '')), 1000), '') else assessment_note end,
    documents       = case when jsonb_typeof(p -> 'documents') = 'object' then p -> 'documents' else documents end,
    app_fee_paid    = coalesce((p ->> 'app_fee_paid')::boolean, app_fee_paid),
    app_fee_ref     = case when p ? 'app_fee_ref' then nullif(left(btrim(coalesce(p ->> 'app_fee_ref', '')), 60), '') else app_fee_ref end,
    updated_at = now()
   where id = p_id and school_id = v_school;
  if not found then raise exception 'Application not found'; end if;
  perform public._adm_log(p_id, v_school, 'assessed',
    nullif(concat_ws(' · ', case when p ? 'score' and nullif(p ->> 'score', '') is not null then 'Score ' || (p ->> 'score') end,
                     case when (p ->> 'app_fee_paid')::boolean then 'Application fee paid' end), ''));
end $$;

-- Offer a place. p_offer: {class, boarding, entry_year, entry_term, report_date, expires, requirements, note}.
-- Empty class / boarding = what each family applied for.
create or replace function public.make_offer(p_ids uuid[], p_offer jsonb, p_notify boolean default true)
returns int
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_school uuid := public._adm_guard(); s public.admission_settings; a public.admission_applications; n int := 0;
  v_offer jsonb; v_exp date; v_school_name text := public._adm_school_name(v_school); v_class text; v_link text; e record;
begin
  s := public._adm_settings(v_school);
  v_exp := nullif(p_offer ->> 'expires', '')::date;
  if v_exp is not null and v_exp < public._today() then raise exception 'The reply-by date is in the past'; end if;
  for a in select * from public.admission_applications
            where id = any (p_ids) and school_id = v_school and status in ('new', 'shortlisted', 'interview', 'waitlisted', 'offered', 'declined') for update loop
    v_class := coalesce(nullif(upper(btrim(coalesce(p_offer ->> 'class', ''))), ''), a.class_applied);
    v_offer := jsonb_strip_nulls(jsonb_build_object(
      'class', v_class,
      'boarding', coalesce(nullif(p_offer ->> 'boarding', ''), a.boarding, case when s.boarding_options = 'boarder' then 'boarder' else 'day' end),
      'entry_year', coalesce(nullif(p_offer ->> 'entry_year', ''), a.entry_year, s.entry_year),
      'entry_term', coalesce(nullif(p_offer ->> 'entry_term', ''), a.entry_term, s.entry_term),
      'report_date', nullif(p_offer ->> 'report_date', ''),
      'requirements', nullif(left(btrim(coalesce(p_offer ->> 'requirements', '')), 3000), ''),
      'note', nullif(left(btrim(coalesce(p_offer ->> 'note', '')), 1000), ''),
      'signed_by', public._caller_name()));
    update public.admission_applications set status = 'offered', offer = v_offer, offer_sent_at = now(), offer_expires = v_exp,
           replied_at = null, reply_note = null, updated_at = now() where id = a.id;
    perform public._adm_log(a.id, v_school, 'offered', v_class || coalesce(', reply by ' || to_char(v_exp, 'DD Mon YYYY'), ''));
    if p_notify then
      a.offer := v_offer;
      select * into e from public._adm_entry(v_school, a);
      v_link := public._adm_link(s.link_base, a.token);
      perform public._adm_sms(a, v_school_name || ': good news! ' || public._adm_first(a.name) || ' has been offered a place in ' || v_class
        || ' for ' || e.term || ' ' || e.academic_year || '.'
        || case when v_link is not null then ' See the offer letter and accept' || coalesce(' by ' || to_char(v_exp, 'DD Mon'), '') || ': ' || v_link
                else ' Please call the school to accept' || coalesce(' by ' || to_char(v_exp, 'DD Mon'), '') || '.' end);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- The family replied at the office or by phone.
create or replace function public.record_offer_reply(p_id uuid, p_accept boolean, p_note text default null)
returns void
language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._adm_guard();
begin
  update public.admission_applications
     set status = case when p_accept then 'accepted' else 'declined' end, replied_at = now(),
         reply_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), updated_at = now()
   where id = p_id and school_id = v_school and status in ('offered', 'accepted', 'declined');
  if not found then raise exception 'There is no offer on this application'; end if;
  perform public._adm_log(p_id, v_school, case when p_accept then 'accepted' else 'declined' end,
                          'Recorded by the office' || coalesce(': ' || nullif(btrim(coalesce(p_note, '')), ''), ''));
end $$;

-- Enrol: student + parent contact + day / boarder + first fee bill. Returns the admission number and the bill.
create or replace function public.enrol_applicant(p_id uuid, p_adm_no text default null, p_class text default null,
                                                  p_boarding text default null, p_bill boolean default true)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_school uuid := public._adm_guard(); a public.admission_applications; e record;
  v_adm text; v_class text; v_boarding text; v_bill text; v_bill_err text; v_total numeric; v_school_name text;
begin
  select * into a from public.admission_applications where id = p_id and school_id = v_school for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status = 'enrolled' then raise exception '% is already enrolled as %', a.name, a.adm_no; end if;
  if a.status in ('rejected', 'withdrawn', 'declined') then
    raise exception 'This application is %. Offer a place again first.', a.status;
  end if;
  v_school_name := public._adm_school_name(v_school);
  v_class := coalesce(nullif(upper(btrim(coalesce(p_class, ''))), ''), nullif(a.offer ->> 'class', ''), a.class_applied);
  v_boarding := coalesce(nullif(p_boarding, ''), nullif(a.offer ->> 'boarding', ''), a.boarding, 'day');
  if v_boarding not in ('day', 'boarder') then raise exception 'Choose day or boarder'; end if;

  v_adm := nullif(upper(btrim(coalesce(p_adm_no, ''))), '');
  if v_adm is null then
    v_adm := public._next_adm_no(v_school);
  elsif v_adm !~ '^[A-Z0-9/-]{1,20}$' then
    raise exception 'Admission numbers can only have letters, numbers, / and -';
  elsif exists (select 1 from public.students where upper(adm_no) = v_adm) then
    raise exception 'Admission number % is already taken', v_adm;
  end if;

  insert into public.students (adm_no, name, class, school_id) values (v_adm, a.name, v_class, v_school);
  if not exists (select 1 from public.parents where adm_no = v_adm) then
    insert into public.parents (adm_no, name, email, grade, school, emergency_contact_full_name, emergency_contact_relationship,
                                emergency_contact_phone_number, emergency_contact_is_primary)
    values (v_adm, a.parent_name, a.parent_email, v_class, v_school_name, a.parent_name, coalesce(a.parent_relationship, 'Parent'),
            a.parent_phone, true);
  end if;
  insert into public.student_finance (adm_no, school_id, boarding, notes, updated_at)
  values (v_adm, v_school, v_boarding, 'Admitted from application ' || a.ref_no, now())
  on conflict (adm_no) do update set boarding = excluded.boarding, updated_at = now();

  a.offer := coalesce(a.offer, '{}'::jsonb) || jsonb_build_object('class', v_class, 'boarding', v_boarding);
  select * into e from public._adm_entry(v_school, a);
  if p_bill then
    begin
      v_bill := public._bill_student(v_school, v_adm, e.academic_year, e.term, null, false);
      select total into v_total from public.invoices
       where school_id = v_school and adm_no = v_adm and academic_year = e.academic_year and term = e.term and status = 'open' limit 1;
    exception when others then
      v_bill := 'failed'; v_bill_err := sqlerrm;
    end;
  end if;

  update public.admission_applications set status = 'enrolled', adm_no = v_adm, enrolled_at = now(), offer = a.offer, updated_at = now()
   where id = a.id;
  perform public._adm_log(a.id, v_school, 'enrolled', 'Admission no. ' || v_adm || ', ' || v_class || ', ' || v_boarding
    || case when v_bill = 'billed' then ', billed ' || public._fmt_kes(v_total) || ' for ' || e.term || ' ' || e.academic_year else '' end);
  perform public._adm_sms(a, v_school_name || ': ' || public._adm_first(a.name) || ' is now admitted. Admission no. ' || v_adm
    || ', ' || v_class || '.' || case when v_bill = 'billed' and v_total > 0
       then ' ' || e.term || ' fees: ' || public._fmt_kes(v_total) || '. Use the admission no. when paying.' else '' end);
  return jsonb_build_object('adm_no', v_adm, 'class', v_class, 'boarding', v_boarding, 'bill', coalesce(v_bill, 'not_billed'),
                            'bill_total', v_total, 'bill_error', v_bill_err, 'year', e.academic_year, 'term', e.term);
end $$;

-- 6. staff_tools: + admissions ------------------------------------------------------------------------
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
    'can_manage_library', public.can_manage_library(),
    'can_manage_stores', public.can_manage_stores(),
    'can_manage_admissions', v_adm,
    'admissions_new', case when v_adm then (select count(*) from public.admission_applications
                                             where school_id = v_school and status in ('new', 'accepted')) end,
    'has_bus_duty', exists (select 1 from public.trips tr
                             where tr.school_id = v_school and tr.trip_date = (now() at time zone public._school_tz(v_school))::date
                               and tr.status <> 'cancelled' and public._can_mark_trip(tr.id)),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

-- 7. Grants -------------------------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure::text sig, p.proname from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('can_manage_admissions', '_adm_settings', '_adm_classes', '_adm_log', '_adm_entry', '_adm_fee_estimate',
                                '_adm_row', '_next_adm_no', '_adm_sms', '_adm_school_name', '_adm_guard',
                                'admission_portal', 'submit_application', 'application_by_token', 'reply_offer_by_token',
                                'admission_settings_get', 'save_admission_settings', 'admission_board', 'application_detail',
                                'save_application', 'set_application_status', 'schedule_interview', 'record_assessment',
                                'make_offer', 'record_offer_reply', 'enrol_applicant', 'staff_tools') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname in ('admission_portal', 'submit_application', 'application_by_token', 'reply_offer_by_token') then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.proname in ('can_manage_admissions', 'admission_settings_get', 'save_admission_settings', 'admission_board',
                        'application_detail', 'save_application', 'set_application_status', 'schedule_interview',
                        'record_assessment', 'make_offer', 'record_offer_reply', 'enrol_applicant', 'staff_tools') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
