-- SECURITY FIX. Run this first; it does not depend on 0013 or 0014. Safe to run twice.
-- "if not (a or b)" lets the caller through when the check comes out as null instead of false. That happened when a
-- staff login (no child) asked for a family's records, or a family login (no school post) asked for staff-only ones.
-- It affected fee breakdowns, fee statements, receipts, CBE reports and evidence, payment options, forms, meeting slots
-- and class-teacher messages. Every check below now treats "unknown" as "no".

create or replace function public.can_see_student(p_adm_no text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(p_adm_no = public._caller_adm_no(), false) or public.is_staff_of_student(p_adm_no);
$$;

create or replace function public.is_staff_of(p_school uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(p_school = public._staff_school(), false);
$$;

create or replace function public._conduct_visible(c public.conduct_records)
returns boolean language sql stable security definer set search_path = public
as $$
  select coalesce(c.school_id = public._staff_school()
     and (public.can_manage_discipline() or c.recorded_by = auth.uid()
          or (public._my_class() is not null and upper(c.class) = upper(public._my_class()))), false);
$$;

create or replace function public._may_message(p_audience jsonb)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_class text := public._my_class();
begin
  if public.can_message() then return true; end if;
  return coalesce(v_class is not null and coalesce(p_audience ->> 'target', 'parents') = 'parents'
     and jsonb_typeof(p_audience -> 'classes') = 'array' and jsonb_array_length(p_audience -> 'classes') = 1
     and p_audience -> 'classes' ->> 0 = v_class, false);
end $$;

create or replace function public.student_fee_breakdown(p_adm text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid; s record; d record;
begin
  select st.adm_no, st.name, st.class, st.school_id into s from public.students st where st.adm_no = btrim(p_adm);
  if not found then raise exception 'Student not found'; end if;
  v_school := s.school_id;
  if ((v_school = public._staff_school() and (public.can_record_payments() or public.can_setup_fees()))
          or s.adm_no = public._caller_adm_no()
          or s.adm_no in (select public._my_children_set())) is not true then
    raise exception 'Student not found';
  end if;
  select * into d from public._fee_due_split(s.adm_no);
  return jsonb_build_object(
    'adm_no', s.adm_no, 'name', s.name, 'class', s.class,
    'term', jsonb_build_object('academic_year', d.cur_year, 'term', d.cur_term),
    'total_due', round(d.total_due, 2), 'current_due', round(d.current_due, 2), 'arrears', round(d.arrears, 2),
    'upcoming', round(d.upcoming, 2), 'term_fees', round(d.term_fees, 2),
    'items', public._fee_items_due(s.adm_no));
end $$;

create or replace function public.cbe_report(p_adm text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students; v_year text; v_term text; v_grade text; v_scale int; v_rel public.cbe_releases; v_staff boolean;
begin
  select * into s from public.students where adm_no = p_adm;
  if not found then raise exception 'Not found'; end if;
  v_staff := coalesce(s.school_id = public._staff_school(), false);
  select academic_year, term into v_year, v_term from public._cbe_term(s.school_id, p_year, p_term);
  select * into v_rel from public.cbe_releases r where r.school_id = s.school_id and upper(r.class) = upper(s.class) and r.academic_year = v_year and r.term = v_term;
  if not v_staff and (p_adm in (select t.adm_no from public._my_children_set() as t(adm_no)) and v_rel.class is not null) is not true then
    raise exception 'This report card is not published yet' using errcode = '42501';
  end if;
  v_grade := public._grade_of(s.class); v_scale := public._cbe_scale(v_grade);
  return jsonb_build_object(
    'student', jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class, 'grade', v_grade, 'upi', s.upi,
                                  'assessment_no', s.assessment_no, 'gender', s.gender, 'photo', s.profile_image),
    'academic_year', v_year, 'term', v_term, 'scale', v_scale, 'published', v_rel.class is not null,
    'closing_date', v_rel.closing_date, 'next_opening', v_rel.next_opening,
    'school', (select jsonb_build_object('name', sc.school_name, 'contact_info', sc.contact_info, 'logo_url', f.logo_url,
                                         'address', f.address, 'phone', f.phone, 'email', f.email)
                 from public.schools sc left join public.finance_settings f on f.school_id = sc.id where sc.id = s.school_id),
    'areas', coalesce((
      select jsonb_agg(jsonb_build_object('learning_area', a.learning_area, 'average', round(a.avg_level, 1),
               'label', public._cbe_label(a.avg_level, v_scale), 'strands', a.strands) order by a.learning_area)
        from (select cs.learning_area, avg(r.level) avg_level,
                     jsonb_agg(jsonb_build_object('strand', cs.strand, 'sub_strand', cs.sub_strand, 'level', r.level,
                               'label', public._cbe_label(r.level, v_scale), 'comment', r.comment) order by cs.sort, cs.strand, cs.sub_strand) strands
                from public.cbe_ratings r join public.cbe_strands cs on cs.id = r.strand_id
               where r.adm_no = s.adm_no and r.academic_year = v_year and r.term = v_term
               group by cs.learning_area) a), '[]'::jsonb),
    'competencies', (select jsonb_build_object('ratings', c.ratings, 'values', c.value_ratings,
                                               'teacher_comment', c.teacher_comment, 'head_comment', c.head_comment)
                       from public.cbe_competencies c where c.adm_no = s.adm_no and c.academic_year = v_year and c.term = v_term),
    'attendance', (select jsonb_build_object(
                      'present', count(*) filter (where lower(a.status) in ('present', 'late')),
                      'absent', count(*) filter (where lower(a.status) = 'absent'), 'days', count(distinct a.date))
                     from public.attendance a
                     join (select opening_date::date od, coalesce(closing_date::date, public._today()) cd from public.school_calendar
                            where school_id = s.school_id and term_name = v_term and academic_year = v_year limit 1) t
                       on a.date between t.od and t.cd
                    where a.adm_no = s.adm_no));
end $$;

create or replace function public.cbe_evidence(p_adm text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students; v_year text; v_term text;
begin
  select * into s from public.students where adm_no = p_adm;
  if not found then raise exception 'Not found'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(s.school_id, p_year, p_term);
  if (s.school_id = public._staff_school()
          or (p_adm in (select t.adm_no from public._my_children_set() as t(adm_no))
              and exists (select 1 from public.cbe_releases r where r.school_id = s.school_id and upper(r.class) = upper(s.class)
                           and r.academic_year = v_year and r.term = v_term))) is not true then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('learning_area', cs.learning_area, 'strand', cs.strand, 'sub_strand', cs.sub_strand,
                                    'level', r.level, 'path', e.path) order by cs.learning_area, cs.sort)
                     from public.cbe_ratings r join public.cbe_strands cs on cs.id = r.strand_id, unnest(r.evidence) as e(path)
                    where r.adm_no = p_adm and r.academic_year = v_year and r.term = v_term), '[]'::jsonb);
end $$;

create or replace function public.pt_mark(p_slot uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare sl public.pt_slots; m public.pt_meetings; nx public.pt_slots; v_host text;
begin
  select * into sl from public.pt_slots where id = p_slot for update;
  if not found then raise exception 'Not found'; end if;
  select * into m from public.pt_meetings where id = sl.meeting_id and school_id = public._staff_school();
  if not found then raise exception 'Not found'; end if;
  if (public.can_message() or sl.tsc_number = public._caller_tsc()) is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status not in ('free', 'booked', 'done', 'missed', 'blocked') then raise exception 'Unknown status'; end if;
  if p_status = 'blocked' and sl.adm_no is not null then raise exception 'A family has booked this time. Mark it done or missed instead.'; end if;
  update public.pt_slots set status = case when p_status = 'free' and adm_no is not null then 'booked' else p_status end,
         note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
   where id = sl.id;
  if p_status in ('done', 'missed') then
    select * into nx from public.pt_slots where meeting_id = sl.meeting_id and tsc_number = sl.tsc_number and status = 'booked'
       and starts_at > sl.starts_at order by starts_at limit 1;
    if nx.id is not null then
      select coalesce(h.name, 'the teacher') || coalesce(' (' || h.room || ')', '') into v_host from public.pt_hosts h where h.meeting_id = m.id and h.tsc_number = sl.tsc_number;
      perform public._notify(m.school_id, 'student', nx.adm_no, 'You are next',
        'Please come in now to see ' || v_host || '. Your time: ' || to_char(nx.starts_at at time zone 'Africa/Nairobi', 'HH24:MI') || '.', 'School office');
      if m.sms_next then
        perform public._queue_sms(m.school_id, public._parent_phone(nx.adm_no),
          (select school_name from public.schools where id = m.school_id) || ': you are next to see ' || v_host || '. Please come in now.', 'pt:' || m.id);
      end if;
    end if;
  end if;
  return public.pt_detail(m.id);
end $$;

create or replace function public.fee_payment_options(p_school uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_pay uuid := public._pay_school(p_school);
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  -- Same people who may read the school's own payment details: its members, and parents of its students.
  if (p_school = public.current_school_id() or p_school = public._staff_school()
          or exists (select 1 from public.students s where s.school_id = p_school
                      and s.adm_no in (select t.adm_no from public._my_children_set() as t(adm_no)))) is not true then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'banks', coalesce((select jsonb_agg(to_jsonb(b)) from public.school_bank_accounts b where b.school_id = v_pay), '[]'::jsonb),
    'mobile', coalesce((select jsonb_agg(to_jsonb(x)) from public.school_mobile_payments x where x.school_id = v_pay), '[]'::jsonb),
    'via_group', v_pay <> p_school,
    'paid_to', case when v_pay <> p_school then (select name from public.school_groups g join public.school_group_members m on m.group_id = g.id
                                                  where m.school_id = p_school) end);
end $$;

create or replace function public._form_editable(p_id uuid)
returns public.school_forms language plpgsql stable security definer set search_path = public
as $$
declare f public.school_forms;
begin
  select * into f from public.school_forms where id = p_id and school_id = public._staff_school();
  if f.id is null then raise exception 'Form not found'; end if;
  if (public.can_message() or f.created_by = auth.uid()) is not true then raise exception 'Only the sender or the office can change this form' using errcode = '42501'; end if;
  return f;
end $$;

create or replace function public.record_paper_response(p_form uuid, p_adm text, p_answer text, p_signer text default null, p_note text default null, p_attending int default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare f public.school_forms;
begin
  select * into f from public.school_forms where id = p_form and school_id = public._staff_school();
  if f.id is null then raise exception 'Form not found'; end if;
  if (public.can_message() or f.created_by = auth.uid()
          or exists (select 1 from public.students s where s.adm_no = p_adm and upper(btrim(s.class)) = upper(btrim(public._my_class())))) is not true then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return public._form_respond(p_form, p_adm, p_answer, '{}'::jsonb, p_attending, p_signer, null, null,
                              coalesce(p_note, 'Paper slip entered by ' || coalesce(public._caller_name(), 'staff')), 'paper');
end $$;

create or replace function public.form_status(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare f public.school_forms; v_all boolean := public.can_message(); v_mine text := public._my_class();
begin
  select * into f from public.school_forms where id = p_id and school_id = public._staff_school();
  if f.id is null then raise exception 'Form not found'; end if;
  if (v_all or f.created_by = auth.uid() or v_mine is not null) is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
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
