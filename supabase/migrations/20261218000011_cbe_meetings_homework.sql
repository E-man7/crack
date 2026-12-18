-- CBE (competency-based) assessment and report cards, KEMIS learner details and export,
-- homework alerts for parents, and parent–teacher meeting booking.
-- Run after 20261218000010_school_groups.sql. Safe to run twice.

-- ═════════════════════════════════════ PART A: LEARNER DETAILS (KEMIS) ═════════════════════════════════════
alter table public.students
  add column if not exists gender text,
  add column if not exists date_of_birth date,
  add column if not exists upi text,                -- learner's Unique Personal Identifier (NEMIS / KEMIS)
  add column if not exists birth_cert_no text,
  add column if not exists assessment_no text,      -- KNEC assessment number
  add column if not exists kemis_updated_at timestamptz;

-- Details given on the admission form carry over to the student.
update public.students s set
  gender = coalesce(s.gender, a.gender), date_of_birth = coalesce(s.date_of_birth, a.date_of_birth),
  upi = coalesce(s.upi, a.upi), birth_cert_no = coalesce(s.birth_cert_no, a.birth_cert_no)
  from public.admission_applications a
 where a.adm_no = s.adm_no and a.status = 'enrolled'
   and (s.gender is null or s.date_of_birth is null or s.upi is null or s.birth_cert_no is null);

create or replace function public._enrolled_details()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'enrolled' and new.adm_no is not null then
    update public.students set gender = coalesce(gender, new.gender), date_of_birth = coalesce(date_of_birth, new.date_of_birth),
           upi = coalesce(upi, new.upi), birth_cert_no = coalesce(birth_cert_no, new.birth_cert_no)
     where adm_no = new.adm_no;
  end if;
  return new;
end $$;
drop trigger if exists enrolled_details on public.admission_applications;
create trigger enrolled_details after update of status, adm_no on public.admission_applications
  for each row execute function public._enrolled_details();

create or replace function public._can_edit_learners()
returns boolean language sql stable security definer set search_path = public
as $$ select public.can_manage_exams() or public.can_manage_admissions() or public._has_role(array['School Admin', 'Secretary']); $$;

create or replace function public.kemis_learners(p_class text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not (public._can_edit_learners() or public._my_class() is not null) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class, 'gender', s.gender,
             'date_of_birth', s.date_of_birth, 'upi', s.upi, 'birth_cert_no', s.birth_cert_no, 'assessment_no', s.assessment_no,
             'missing', array_remove(array[
               case when s.gender is null then 'gender' end, case when s.date_of_birth is null then 'date of birth' end,
               case when s.upi is null then 'UPI' end, case when s.birth_cert_no is null then 'birth certificate' end], null))
           order by s.class, s.name)
      from public.students s
     where s.school_id = v_school
       and (p_class is null or upper(btrim(s.class)) = upper(btrim(p_class)))
       and (public._can_edit_learners() or upper(btrim(s.class)) = upper(btrim(public._my_class())))), '[]'::jsonb);
end $$;

-- Save learner details: rows [{adm_no, gender, date_of_birth, upi, birth_cert_no, assessment_no}]. Only given keys change.
create or replace function public.kemis_save_learners(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); r jsonb; n int := 0; v_bad jsonb := '[]'::jsonb; v_g text; v_dob date; v_mine text := public._my_class();
begin
  if v_school is null or not (public._can_edit_learners() or v_mine is not null) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 3000 then raise exception 'Send at most 3000 learners at a time'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      if not exists (select 1 from public.students where adm_no = r ->> 'adm_no' and school_id = v_school
                      and (public._can_edit_learners() or upper(btrim(class)) = upper(btrim(v_mine)))) then
        raise exception 'not a learner here';
      end if;
      v_g := lower(btrim(coalesce(r ->> 'gender', '')));
      v_g := case when v_g in ('m', 'male', 'boy') then 'male' when v_g in ('f', 'female', 'girl') then 'female' when v_g = '' then null else 'x' end;
      if v_g = 'x' then raise exception 'gender must be male or female'; end if;
      v_dob := nullif(btrim(coalesce(r ->> 'date_of_birth', '')), '')::date;
      if v_dob is not null and (v_dob > public._today() or v_dob < public._today() - 365 * 30) then raise exception 'date of birth looks wrong'; end if;
      update public.students set
        gender = case when r ? 'gender' then v_g else gender end,
        date_of_birth = case when r ? 'date_of_birth' then v_dob else date_of_birth end,
        upi = case when r ? 'upi' then nullif(upper(btrim(r ->> 'upi')), '') else upi end,
        birth_cert_no = case when r ? 'birth_cert_no' then nullif(btrim(r ->> 'birth_cert_no'), '') else birth_cert_no end,
        assessment_no = case when r ? 'assessment_no' then nullif(upper(btrim(r ->> 'assessment_no')), '') else assessment_no end,
        kemis_updated_at = now()
       where adm_no = r ->> 'adm_no';
      n := n + 1;
    exception when others then
      v_bad := v_bad || jsonb_build_object('adm_no', r ->> 'adm_no', 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('saved', n, 'problems', v_bad);
end $$;

-- ═════════════════════════════════════ PART B: CBE ASSESSMENT ═════════════════════════════════════
-- "Grade 5 East" → "Grade 5"; "pp 1" → "PP1"; "Form 2 North" → "Form 2". Anything else stays as it is.
create or replace function public._grade_of(p_class text)
returns text language sql immutable
as $$
  with x as (select upper(regexp_replace(btrim(coalesce(p_class, '')), '\s+', ' ', 'g')) as c)
  select case when c ~ '^PP ?[12]' then 'PP' || substring(c from '^PP ?([12])')
              when c ~ '^GRADE ?[0-9]{1,2}' then 'Grade ' || substring(c from '^GRADE ?([0-9]{1,2})')
              when c ~ '^FORM ?[1-6]' then 'Form ' || substring(c from '^FORM ?([1-6])')
              else nullif(btrim(coalesce(p_class, '')), '') end
    from x;
$$;

-- Junior school (Grades 7–9) uses KNEC's 8-level scale; earlier grades the 4-level rubric.
create or replace function public._cbe_scale(p_grade text)
returns int language sql immutable
as $$ select case when p_grade in ('Grade 7', 'Grade 8', 'Grade 9') then 8 else 4 end $$;

create or replace function public._cbe_label(p_level numeric, p_scale int)
returns jsonb language sql immutable
as $$
  select case when p_level is null then null
              when p_scale = 8 then (array[
                '{"code":"BE2","name":"Below expectations"}', '{"code":"BE1","name":"Below expectations"}',
                '{"code":"AE2","name":"Approaching expectations"}', '{"code":"AE1","name":"Approaching expectations"}',
                '{"code":"ME2","name":"Meeting expectations"}', '{"code":"ME1","name":"Meeting expectations"}',
                '{"code":"EE2","name":"Exceeding expectations"}', '{"code":"EE1","name":"Exceeding expectations"}'])[least(greatest(round(p_level)::int, 1), 8)]::jsonb
              else (array['{"code":"BE","name":"Below expectations"}', '{"code":"AE","name":"Approaching expectations"}',
                          '{"code":"ME","name":"Meeting expectations"}', '{"code":"EE","name":"Exceeding expectations"}'])[least(greatest(round(p_level)::int, 1), 4)]::jsonb end;
$$;

create table if not exists public.cbe_strands (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  grade         text not null,
  learning_area text not null,
  strand        text not null,
  sub_strand    text,
  sort          int not null default 0,
  created_at    timestamptz not null default now()
);
create unique index if not exists cbe_strands_uq on public.cbe_strands
  (school_id, upper(grade), upper(learning_area), upper(strand), upper(coalesce(sub_strand, '')));
create index if not exists cbe_strands_grade_idx on public.cbe_strands (school_id, grade, learning_area, sort);

create table if not exists public.cbe_ratings (
  school_id     uuid not null references public.schools(id) on delete cascade,
  adm_no        text not null,
  strand_id     uuid not null references public.cbe_strands(id) on delete cascade,
  academic_year text not null,
  term          text not null,
  level         int not null check (level between 1 and 8),
  comment       text,
  evidence      text[] not null default '{}',     -- photos in the cbe-evidence bucket
  rated_by      text,
  rated_at      timestamptz not null default now(),
  primary key (adm_no, strand_id, academic_year, term)
);
create index if not exists cbe_ratings_school_idx on public.cbe_ratings (school_id, academic_year, term);

create table if not exists public.cbe_competencies (
  school_id       uuid not null references public.schools(id) on delete cascade,
  adm_no          text not null,
  academic_year   text not null,
  term            text not null,
  ratings         jsonb not null default '{}'::jsonb,    -- core competencies {key: 1-4}
  value_ratings   jsonb not null default '{}'::jsonb,    -- values {key: 1-4}
  teacher_comment text,
  head_comment    text,
  rated_by        text,
  updated_at      timestamptz not null default now(),
  primary key (adm_no, academic_year, term)
);

create table if not exists public.cbe_releases (
  school_id         uuid not null references public.schools(id) on delete cascade,
  class             text not null,
  academic_year     text not null,
  term              text not null,
  published_at      timestamptz not null default now(),
  published_by_name text,
  closing_date      date,
  next_opening      date,
  primary key (school_id, class, academic_year, term)
);

alter table public.cbe_strands enable row level security;
alter table public.cbe_ratings enable row level security;
alter table public.cbe_competencies enable row level security;
alter table public.cbe_releases enable row level security;
revoke all on public.cbe_strands, public.cbe_ratings, public.cbe_competencies, public.cbe_releases from anon, authenticated;

-- Evidence photos: private bucket, folder = school id, then admission number.
insert into storage.buckets (id, name, public) values ('cbe-evidence', 'cbe-evidence', false) on conflict (id) do nothing;
drop policy if exists cbe_evidence_staff_read on storage.objects;
drop policy if exists cbe_evidence_staff_write on storage.objects;
drop policy if exists cbe_evidence_family_read on storage.objects;
create policy cbe_evidence_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'cbe-evidence' and (storage.foldername(name))[1] = (select public._staff_school())::text);
create policy cbe_evidence_staff_write on storage.objects for insert to authenticated
  with check (bucket_id = 'cbe-evidence' and (storage.foldername(name))[1] = (select public._staff_school())::text
              and ((select public._caller_teacher()) is not null or (select public.can_manage_exams())));
create policy cbe_evidence_family_read on storage.objects for select to authenticated
  using (bucket_id = 'cbe-evidence' and (storage.foldername(name))[2] = (select public._caller_adm_no()));

create or replace function public._cbe_can_rate()
returns boolean language sql stable security definer set search_path = public
as $$ select public._staff_school() is not null and (public._caller_teacher() is not null or public.can_manage_exams()); $$;

create or replace function public._cbe_term(p_school uuid, p_year text, p_term text)
returns table (academic_year text, term text)
language sql stable security definer set search_path = public
as $$
  select coalesce(nullif(btrim(p_year), ''), (select t.academic_year from public._current_term(p_school) t), extract(year from public._today())::text),
         coalesce(nullif(btrim(p_term), ''), (select t.term from public._current_term(p_school) t), 'Term 1');
$$;

create or replace function public.cbe_overview()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text;
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, null, null);
  return jsonb_build_object(
    'academic_year', v_year, 'term', v_term,
    'can_manage', public.can_manage_exams(), 'can_rate', public._cbe_can_rate(), 'my_class', public._my_class(),
    'can_edit_learners', public._can_edit_learners(),
    'grades', coalesce((
      select jsonb_agg(jsonb_build_object('grade', g.grade, 'scale', public._cbe_scale(g.grade), 'classes', g.classes, 'students', g.n,
               'areas', coalesce((select jsonb_agg(distinct cs.learning_area) from public.cbe_strands cs
                                   where cs.school_id = v_school and cs.grade = g.grade), '[]'::jsonb),
               'released', coalesce((select jsonb_agg(r.class) from public.cbe_releases r where r.school_id = v_school
                                      and r.academic_year = v_year and r.term = v_term and public._grade_of(r.class) = g.grade), '[]'::jsonb))
             order by g.grade)
        from (select public._grade_of(class) grade, jsonb_agg(distinct class) classes, count(*) n
                from public.students where school_id = v_school and class is not null group by 1) g
       where g.grade is not null), '[]'::jsonb),
    'subjects', public.school_subjects());
end $$;

create or replace function public.cbe_curriculum(p_grade text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('learning_area', a.learning_area, 'strands', a.strands) order by a.learning_area)
      from (select cs.learning_area,
                   jsonb_agg(jsonb_build_object('id', cs.id, 'strand', cs.strand, 'sub_strand', cs.sub_strand, 'sort', cs.sort,
                             'rated', (select count(*) from public.cbe_ratings r where r.strand_id = cs.id))
                             order by cs.sort, cs.strand, cs.sub_strand) strands
              from public.cbe_strands cs where cs.school_id = v_school and cs.grade = p_grade
             group by cs.learning_area) a), '[]'::jsonb);
end $$;

-- Paste strands for a learning area. Each line is "Strand > Sub-strand", or a strand line followed by
-- sub-strand lines that start with "-", "•" or "*". A strand on its own (no sub-strands) is assessed as a whole.
create or replace function public.cbe_add_strands(p_grade text, p_area text, p_lines text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_grade text := nullif(btrim(coalesce(p_grade, '')), '');
        v_area text := nullif(regexp_replace(btrim(coalesce(p_area, '')), '\s+', ' ', 'g'), '');
        l text; v_strand text; v_sub text; v_sort int; v_added int := 0; v_cur text; v_has_sub boolean := false;
begin
  if v_school is null or not public.can_manage_exams() then raise exception 'Only the academic office can change the curriculum' using errcode = '42501'; end if;
  if v_grade is null or v_area is null then raise exception 'Choose the grade and the learning area'; end if;
  select coalesce(max(sort), 0) into v_sort from public.cbe_strands where school_id = v_school and grade = v_grade and upper(learning_area) = upper(v_area);
  for l in select btrim(x, E' \t\r') from regexp_split_to_table(coalesce(p_lines, ''), E'\\n') as t(x) where btrim(x, E' \t\r') <> '' loop
    v_strand := null; v_sub := null;
    if l ~ '^[-•*]' then
      if v_cur is null then continue; end if;
      v_strand := v_cur; v_sub := btrim(regexp_replace(l, '^[-•*]+', ''));
      if not v_has_sub then
        -- the strand had a whole-strand row; it now has sub-strands instead
        delete from public.cbe_strands cs where cs.school_id = v_school and cs.grade = v_grade and upper(cs.learning_area) = upper(v_area)
           and upper(cs.strand) = upper(v_cur) and cs.sub_strand is null
           and not exists (select 1 from public.cbe_ratings r where r.strand_id = cs.id);
        v_has_sub := true;
      end if;
    elsif position('>' in l) > 0 then
      v_strand := btrim(split_part(l, '>', 1)); v_sub := nullif(btrim(substr(l, position('>' in l) + 1)), '');
      v_cur := v_strand; v_has_sub := v_sub is not null;
    else
      v_strand := regexp_replace(l, '^[0-9.]+\s*', ''); v_cur := v_strand; v_has_sub := false;
    end if;
    v_strand := left(btrim(regexp_replace(v_strand, '^[0-9.]+\s*', '')), 200);
    v_sub := left(btrim(regexp_replace(coalesce(v_sub, ''), '^[0-9.]+\s*', '')), 200);
    if v_strand = '' then continue; end if;
    v_sort := v_sort + 1;
    insert into public.cbe_strands (school_id, grade, learning_area, strand, sub_strand, sort)
    values (v_school, v_grade, v_area, v_strand, nullif(v_sub, ''), v_sort)
    on conflict do nothing;
    if found then v_added := v_added + 1; end if;
  end loop;
  return jsonb_build_object('added', v_added, 'curriculum', public.cbe_curriculum(v_grade));
end $$;

create or replace function public.cbe_edit_strand(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare s public.cbe_strands;
begin
  select * into s from public.cbe_strands where id = p_id and school_id = public._staff_school();
  if not found then raise exception 'Not found'; end if;
  if not public.can_manage_exams() then raise exception 'Only the academic office can change the curriculum' using errcode = '42501'; end if;
  if coalesce((p ->> 'delete')::boolean, false) then
    if exists (select 1 from public.cbe_ratings where strand_id = p_id) and not coalesce((p ->> 'force')::boolean, false) then
      raise exception 'Learners have been assessed on this. Delete anyway to remove those ratings too.';
    end if;
    delete from public.cbe_strands where id = p_id;
  else
    update public.cbe_strands set
      strand = coalesce(nullif(btrim(p ->> 'strand'), ''), strand),
      sub_strand = case when p ? 'sub_strand' then nullif(btrim(p ->> 'sub_strand'), '') else sub_strand end,
      learning_area = coalesce(nullif(btrim(p ->> 'learning_area'), ''), learning_area),
      sort = coalesce((p ->> 'sort')::int, sort)
     where id = p_id;
  end if;
  return public.cbe_curriculum(s.grade);
end $$;

create or replace function public.cbe_copy_grade(p_from text, p_to text, p_area text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); n int;
begin
  if v_school is null or not public.can_manage_exams() then raise exception 'Only the academic office can change the curriculum' using errcode = '42501'; end if;
  insert into public.cbe_strands (school_id, grade, learning_area, strand, sub_strand, sort)
  select v_school, p_to, learning_area, strand, sub_strand, sort from public.cbe_strands
   where school_id = v_school and grade = p_from and (p_area is null or learning_area = p_area)
  on conflict do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('added', n, 'curriculum', public.cbe_curriculum(p_to));
end $$;

-- Rating sheet: learners of a class × strands of a learning area.
create or replace function public.cbe_sheet(p_class text, p_area text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_grade text := public._grade_of(p_class); v_year text; v_term text;
begin
  if not public._cbe_can_rate() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  return jsonb_build_object(
    'class', p_class, 'grade', v_grade, 'learning_area', p_area, 'academic_year', v_year, 'term', v_term,
    'scale', public._cbe_scale(v_grade),
    'released', exists (select 1 from public.cbe_releases where school_id = v_school and upper(class) = upper(p_class) and academic_year = v_year and term = v_term),
    'students', coalesce((select jsonb_agg(jsonb_build_object('adm_no', adm_no, 'name', name) order by name)
                            from public.students where school_id = v_school and upper(btrim(class)) = upper(btrim(p_class))), '[]'::jsonb),
    'strands', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'strand', strand, 'sub_strand', sub_strand) order by sort, strand, sub_strand)
                           from public.cbe_strands where school_id = v_school and grade = v_grade and learning_area = p_area), '[]'::jsonb),
    'ratings', coalesce((select jsonb_agg(jsonb_build_object('adm_no', r.adm_no, 'strand_id', r.strand_id, 'level', r.level,
                                                             'comment', r.comment, 'evidence', cardinality(r.evidence)))
                           from public.cbe_ratings r join public.cbe_strands cs on cs.id = r.strand_id
                          where r.school_id = v_school and cs.grade = v_grade and cs.learning_area = p_area
                            and r.academic_year = v_year and r.term = v_term
                            and r.adm_no in (select adm_no from public.students where school_id = v_school and upper(btrim(class)) = upper(btrim(p_class)))), '[]'::jsonb));
end $$;

-- Save ratings: rows [{adm_no, strand_id, level (null = clear), comment}].
create or replace function public.cbe_save(p_class text, p_year text, p_term text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_grade text := public._grade_of(p_class); v_scale int := public._cbe_scale(public._grade_of(p_class));
        v_year text; v_term text; r jsonb; n int := 0; v_level int; v_name text := public._caller_name();
begin
  if not public._cbe_can_rate() then raise exception 'Only teachers can assess learners' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Bad data'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if not exists (select 1 from public.students where adm_no = r ->> 'adm_no' and school_id = v_school and upper(btrim(class)) = upper(btrim(p_class))) then
      continue;
    end if;
    if not exists (select 1 from public.cbe_strands where id = (r ->> 'strand_id')::uuid and school_id = v_school and grade = v_grade) then
      continue;
    end if;
    v_level := nullif(r ->> 'level', '')::int;
    if v_level is null then
      delete from public.cbe_ratings where adm_no = r ->> 'adm_no' and strand_id = (r ->> 'strand_id')::uuid and academic_year = v_year and term = v_term
         and cardinality(evidence) = 0;
    else
      if v_level < 1 or v_level > v_scale then raise exception 'Level must be 1 to %', v_scale; end if;
      insert into public.cbe_ratings (school_id, adm_no, strand_id, academic_year, term, level, comment, rated_by, rated_at)
      values (v_school, r ->> 'adm_no', (r ->> 'strand_id')::uuid, v_year, v_term, v_level, nullif(btrim(coalesce(r ->> 'comment', '')), ''), v_name, now())
      on conflict (adm_no, strand_id, academic_year, term) do update set
        level = excluded.level,
        comment = case when r ? 'comment' then excluded.comment else public.cbe_ratings.comment end,
        rated_by = excluded.rated_by, rated_at = now();
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('saved', n);
end $$;

-- A photo of the learner's work, kept with the strand rating (creates the rating row if needed).
create or replace function public.cbe_add_evidence(p_adm text, p_strand uuid, p_year text, p_term text, p_path text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text; v_level int;
begin
  if not public._cbe_can_rate() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if split_part(coalesce(p_path, ''), '/', 1) <> v_school::text or split_part(p_path, '/', 2) <> p_adm then raise exception 'Bad file'; end if;
  if not exists (select 1 from public.students where adm_no = p_adm and school_id = v_school) then raise exception 'Not found'; end if;
  if not exists (select 1 from public.cbe_strands where id = p_strand and school_id = v_school) then raise exception 'Not found'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  select level into v_level from public.cbe_ratings where adm_no = p_adm and strand_id = p_strand and academic_year = v_year and term = v_term;
  if v_level is null then
    raise exception 'Give the learner a level for this strand first, then add the photo';
  end if;
  update public.cbe_ratings set evidence = array_append(evidence, p_path)
   where adm_no = p_adm and strand_id = p_strand and academic_year = v_year and term = v_term and cardinality(evidence) < 12;
  return jsonb_build_object('ok', true);
end $$;

-- Core competencies and values (KICD), with the class teacher's and head's comments.
create or replace function public.cbe_competency_sheet(p_class text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text;
begin
  if not public._cbe_can_rate() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  return jsonb_build_object('class', p_class, 'academic_year', v_year, 'term', v_term,
    'can_comment', public.can_manage_exams() or upper(btrim(coalesce(public._my_class(), ''))) = upper(btrim(p_class)),
    'can_head_comment', public.can_manage_exams(),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'ratings', coalesce(c.ratings, '{}'::jsonb),
               'values', coalesce(c.value_ratings, '{}'::jsonb), 'teacher_comment', c.teacher_comment, 'head_comment', c.head_comment)
             order by s.name)
        from public.students s
        left join public.cbe_competencies c on c.adm_no = s.adm_no and c.academic_year = v_year and c.term = v_term
       where s.school_id = v_school and upper(btrim(s.class)) = upper(btrim(p_class))), '[]'::jsonb));
end $$;

create or replace function public.cbe_save_competencies(p_class text, p_year text, p_term text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text; r jsonb; n int := 0;
        v_ct boolean := public.can_manage_exams() or upper(btrim(coalesce(public._my_class(), ''))) = upper(btrim(p_class));
        v_head boolean := public.can_manage_exams();
begin
  if not v_ct then raise exception 'Only the class teacher or the academic office can do this' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if not exists (select 1 from public.students where adm_no = r ->> 'adm_no' and school_id = v_school and upper(btrim(class)) = upper(btrim(p_class))) then continue; end if;
    insert into public.cbe_competencies (school_id, adm_no, academic_year, term, ratings, value_ratings, teacher_comment, head_comment, rated_by, updated_at)
    values (v_school, r ->> 'adm_no', v_year, v_term, coalesce(r -> 'ratings', '{}'::jsonb), coalesce(r -> 'values', '{}'::jsonb),
            nullif(btrim(coalesce(r ->> 'teacher_comment', '')), ''), case when v_head then nullif(btrim(coalesce(r ->> 'head_comment', '')), '') end,
            public._caller_name(), now())
    on conflict (adm_no, academic_year, term) do update set
      ratings = case when r ? 'ratings' then excluded.ratings else public.cbe_competencies.ratings end,
      value_ratings = case when r ? 'values' then excluded.value_ratings else public.cbe_competencies.value_ratings end,
      teacher_comment = case when r ? 'teacher_comment' then excluded.teacher_comment else public.cbe_competencies.teacher_comment end,
      head_comment = case when v_head and r ? 'head_comment' then nullif(btrim(coalesce(r ->> 'head_comment', '')), '') else public.cbe_competencies.head_comment end,
      rated_by = excluded.rated_by, updated_at = now();
    n := n + 1;
  end loop;
  return jsonb_build_object('saved', n);
end $$;

-- Publish (or withdraw) a class's report cards to parents.
create or replace function public.cbe_release(p_class text, p_year text, p_term text, p_publish boolean, p_closing date default null, p_next date default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text;
begin
  if v_school is null or not public.can_manage_exams() then raise exception 'Only the academic office can publish report cards' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  if p_publish then
    insert into public.cbe_releases (school_id, class, academic_year, term, published_by_name, closing_date, next_opening)
    values (v_school, p_class, v_year, v_term, public._caller_name(), p_closing, p_next)
    on conflict (school_id, class, academic_year, term) do update set published_at = now(), published_by_name = excluded.published_by_name,
      closing_date = coalesce(excluded.closing_date, public.cbe_releases.closing_date), next_opening = coalesce(excluded.next_opening, public.cbe_releases.next_opening);
    perform public._notify(v_school, 'class', p_class, v_term || ' report card is ready',
      'The ' || v_term || ' ' || v_year || ' report card is in the app (menu → Report cards).', 'Academic office');
  else
    delete from public.cbe_releases where school_id = v_school and upper(class) = upper(p_class) and academic_year = v_year and term = v_term;
  end if;
  return jsonb_build_object('published', p_publish);
end $$;

-- One learner's report card. Staff of the school, or the family once the class report is published.
create or replace function public.cbe_report(p_adm text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students; v_year text; v_term text; v_grade text; v_scale int; v_rel public.cbe_releases; v_staff boolean;
begin
  select * into s from public.students where adm_no = p_adm;
  if not found then raise exception 'Not found'; end if;
  v_staff := s.school_id = public._staff_school();
  select academic_year, term into v_year, v_term from public._cbe_term(s.school_id, p_year, p_term);
  select * into v_rel from public.cbe_releases r where r.school_id = s.school_id and upper(r.class) = upper(s.class) and r.academic_year = v_year and r.term = v_term;
  if not v_staff and not (p_adm in (select t.adm_no from public._my_children_set() as t(adm_no)) and v_rel.class is not null) then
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

create or replace function public.cbe_class_reports(p_class text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if not public._cbe_can_rate() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(public.cbe_report(adm_no, p_year, p_term) order by name)
                     from public.students where school_id = v_school and upper(btrim(class)) = upper(btrim(p_class))), '[]'::jsonb);
end $$;

-- How a class / grade is doing: learners at each level per learning area (each learner's area average).
create or replace function public.cbe_analysis(p_class text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text; v_scale int;
begin
  if not public._cbe_can_rate() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  v_scale := public._cbe_scale(public._grade_of(p_class));
  return jsonb_build_object('scale', v_scale, 'areas', coalesce((
    select jsonb_agg(jsonb_build_object('learning_area', x.learning_area, 'learners', x.n, 'mean', round(x.mean, 2),
             'label', public._cbe_label(x.mean, v_scale), 'levels', x.levels) order by x.learning_area)
      from (select learning_area, count(*) n, avg(lv) mean,
                   jsonb_object_agg(code, c) levels
              from (select learning_area, adm_no, lv, public._cbe_label(lv, v_scale) ->> 'code' code,
                           count(*) over (partition by learning_area, public._cbe_label(lv, v_scale) ->> 'code') c
                      from (select cs.learning_area, r.adm_no, avg(r.level) lv
                              from public.cbe_ratings r join public.cbe_strands cs on cs.id = r.strand_id
                              join public.students s on s.adm_no = r.adm_no
                             where s.school_id = v_school and upper(btrim(s.class)) = upper(btrim(p_class))
                               and r.academic_year = v_year and r.term = v_term
                             group by cs.learning_area, r.adm_no) per_learner) labelled
             group by learning_area) x), '[]'::jsonb));
end $$;

-- KEMIS / KNEC upload sheet: learner details and each learning area's level.
create or replace function public.kemis_export(p_class text default null, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_year text; v_term text;
begin
  if v_school is null or not (public._can_edit_learners() or public.can_manage_exams()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(v_school, p_year, p_term);
  return jsonb_build_object('academic_year', v_year, 'term', v_term,
    'school', (select school_name from public.schools where id = v_school),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('upi', s.upi, 'assessment_no', s.assessment_no, 'adm_no', s.adm_no, 'name', s.name,
               'gender', s.gender, 'date_of_birth', s.date_of_birth, 'birth_cert_no', s.birth_cert_no, 'grade', public._grade_of(s.class),
               'class', s.class, 'learning_area', a.learning_area, 'level', round(a.lv), 'average', round(a.lv, 2),
               'code', public._cbe_label(a.lv, public._cbe_scale(public._grade_of(s.class))) ->> 'code')
             order by s.class, s.name, a.learning_area)
        from public.students s
        join (select r.adm_no, cs.learning_area, avg(r.level) lv
                from public.cbe_ratings r join public.cbe_strands cs on cs.id = r.strand_id
               where r.school_id = v_school and r.academic_year = v_year and r.term = v_term
               group by r.adm_no, cs.learning_area) a on a.adm_no = s.adm_no
       where s.school_id = v_school and (p_class is null or upper(btrim(s.class)) = upper(btrim(p_class)))), '[]'::jsonb));
end $$;

-- Family: published report cards of the active child.
create or replace function public.my_cbe_reports()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('academic_year', r.academic_year, 'term', r.term, 'class', r.class, 'published_at', r.published_at)
                            order by r.published_at desc), '[]'::jsonb)
    from public.students s
    join public.cbe_releases r on r.school_id = s.school_id and upper(r.class) = upper(s.class)
   where s.adm_no = public._caller_adm_no()
     and exists (select 1 from public.cbe_ratings x where x.adm_no = s.adm_no and x.academic_year = r.academic_year and x.term = r.term);
$$;

create or replace function public.cbe_evidence(p_adm text, p_year text default null, p_term text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students; v_year text; v_term text;
begin
  select * into s from public.students where adm_no = p_adm;
  if not found then raise exception 'Not found'; end if;
  select academic_year, term into v_year, v_term from public._cbe_term(s.school_id, p_year, p_term);
  if not (s.school_id = public._staff_school()
          or (p_adm in (select t.adm_no from public._my_children_set() as t(adm_no))
              and exists (select 1 from public.cbe_releases r where r.school_id = s.school_id and upper(r.class) = upper(s.class)
                           and r.academic_year = v_year and r.term = v_term))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('learning_area', cs.learning_area, 'strand', cs.strand, 'sub_strand', cs.sub_strand,
                                    'level', r.level, 'path', e.path) order by cs.learning_area, cs.sort)
                     from public.cbe_ratings r join public.cbe_strands cs on cs.id = r.strand_id, unnest(r.evidence) as e(path)
                    where r.adm_no = p_adm and r.academic_year = v_year and r.term = v_term), '[]'::jsonb);
end $$;

-- ═════════════════════════════════════ PART C: HOMEWORK ALERTS ═════════════════════════════════════
alter table public.comm_settings add column if not exists homework_sms boolean not null default false;

-- When homework is published: the class's families see it in the app (and by SMS / WhatsApp if the school turns that on).
create or replace function public._homework_published()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_due text; v_sms boolean; s record; v_school_name text;
begin
  if new.status is null or new.status = 'Draft' or new.class is null or new.school_id is null then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status is not null and old.status <> 'Draft' then return new; end if;
  end if;
  v_due := to_char(new.deadline at time zone 'Africa/Nairobi', 'Dy DD Mon HH24:MI');
  perform public._notify(new.school_id, 'class', new.class, 'New homework: ' || coalesce(new.name, 'Assignment'),
    coalesce(array_to_string(new.subjects, ', ') || ' · ', '') || 'Due ' || coalesce(v_due, 'soon') || '. Open Assignments to see it.', 'Homework');
  select coalesce(homework_sms, false) into v_sms from public.comm_settings where school_id = new.school_id;
  if coalesce(v_sms, false) then
    select school_name into v_school_name from public.schools where id = new.school_id;
    for s in select st.adm_no, split_part(btrim(st.name), ' ', 1) as first from public.students st
              where st.school_id = new.school_id and upper(btrim(st.class)) = upper(btrim(new.class)) loop
      perform public._queue_sms(new.school_id, public._parent_phone(s.adm_no),
        v_school_name || ': new homework for ' || s.first || coalesce(' (' || array_to_string(new.subjects, ', ') || ')', '') || ': '
        || left(coalesce(new.name, ''), 80) || '. Due ' || coalesce(v_due, 'soon') || '.', 'homework:' || new.id);
    end loop;
  end if;
  return new;
exception when others then
  return new;   -- an alert problem must never stop the teacher saving homework
end $$;
drop trigger if exists homework_published on public.assignments;
create trigger homework_published after insert or update of status on public.assignments
  for each row execute function public._homework_published();

-- 17:00 every day: learners with homework due tomorrow that is not handed in yet.
create or replace function public._homework_due_reminders()
returns int language plpgsql security definer set search_path = public
as $$
declare a record; n int := 0;
begin
  for a in select x.id, x.school_id, x.class, x.name, x.deadline, st.adm_no
             from public.assignments x
             join public.students st on st.school_id = x.school_id and upper(btrim(st.class)) = upper(btrim(x.class))
            where x.status is distinct from 'Draft'
              and (x.deadline at time zone 'Africa/Nairobi')::date = public._today() + 1
              and not exists (select 1 from public.submissions sb where sb.assignment_id = x.id and sb.student_adm_no = st.adm_no) loop
    perform public._notify(a.school_id, 'student', a.adm_no, 'Homework due tomorrow',
      coalesce(a.name, 'Homework') || ' is due ' || to_char(a.deadline at time zone 'Africa/Nairobi', 'Dy HH24:MI') || ' and has not been handed in yet.', 'Homework');
    n := n + 1;
  end loop;
  return n;
end $$;

-- ═════════════════════════════════════ PART D: PARENT–TEACHER MEETINGS ═════════════════════════════════════
create table if not exists public.pt_meetings (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  title           text not null,
  day             date not null,
  start_time      time not null,
  end_time        time not null,
  slot_minutes    int not null default 10 check (slot_minutes between 3 and 60),
  gap_minutes     int not null default 0 check (gap_minutes between 0 and 30),
  classes         text[] not null default '{}',             -- empty = every class
  hosts_mode      text not null default 'class_teacher' check (hosts_mode in ('class_teacher', 'chosen')),
  place           text,
  notes           text,
  sms_invite      boolean not null default false,
  sms_reminders   boolean not null default false,
  sms_next        boolean not null default false,           -- SMS "you are next"
  status          text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  created_by_name text,
  created_at      timestamptz not null default now()
);
create table if not exists public.pt_hosts (
  meeting_id  uuid not null references public.pt_meetings(id) on delete cascade,
  tsc_number  text not null,
  name        text,
  room        text,
  classes     text[] not null default '{}',     -- class_teacher mode: the class they meet parents of
  primary key (meeting_id, tsc_number)
);
create table if not exists public.pt_slots (
  id          uuid primary key default gen_random_uuid(),
  meeting_id  uuid not null references public.pt_meetings(id) on delete cascade,
  tsc_number  text not null,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  adm_no      text,
  booked_by   uuid references auth.users(id) on delete set null,
  booked_at   timestamptz,
  status      text not null default 'free' check (status in ('free', 'booked', 'done', 'missed', 'blocked')),
  note        text,
  unique (meeting_id, tsc_number, starts_at)
);
create unique index if not exists pt_slots_one_per_host on public.pt_slots (meeting_id, tsc_number, adm_no) where adm_no is not null;
create index if not exists pt_slots_meeting_idx on public.pt_slots (meeting_id, tsc_number, starts_at);
alter table public.pt_meetings enable row level security;
alter table public.pt_hosts enable row level security;
alter table public.pt_slots enable row level security;
revoke all on public.pt_meetings, public.pt_hosts, public.pt_slots from anon, authenticated;

create or replace function public._pt_guard(p_id uuid)
returns public.pt_meetings language plpgsql stable security definer set search_path = public
as $$
declare m public.pt_meetings;
begin
  select * into m from public.pt_meetings where id = p_id and school_id = public._staff_school();
  if not found then raise exception 'Meeting not found'; end if;
  if not public.can_message() then raise exception 'Only the office can change meetings' using errcode = '42501'; end if;
  return m;
end $$;

create or replace function public.pt_list()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_tsc text := public._caller_tsc();
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('can_manage', public.can_message(), 'meetings', coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'day', m.day, 'start_time', m.start_time, 'end_time', m.end_time,
             'status', m.status, 'classes', m.classes, 'place', m.place, 'slot_minutes', m.slot_minutes,
             'hosts', (select count(*) from public.pt_hosts h where h.meeting_id = m.id),
             'booked', (select count(*) from public.pt_slots sl where sl.meeting_id = m.id and sl.adm_no is not null),
             'slots', (select count(*) from public.pt_slots sl where sl.meeting_id = m.id and sl.status <> 'blocked'),
             'i_host', exists (select 1 from public.pt_hosts h where h.meeting_id = m.id and h.tsc_number = v_tsc))
           order by m.day desc, m.start_time)
      from public.pt_meetings m where m.school_id = v_school and (public.can_message() or m.status <> 'draft')), '[]'::jsonb));
end $$;

-- Create / update a draft. p: {id?, title, day, start_time, end_time, slot_minutes, gap_minutes, classes[], hosts_mode,
--   hosts:[{tsc_number, room, classes[]}], place, notes, sms_invite, sms_reminders, sms_next}
create or replace function public.pt_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid := nullif(p ->> 'id', '')::uuid; m public.pt_meetings; h jsonb;
begin
  if v_school is null or not public.can_message() then raise exception 'Only the office can arrange meetings' using errcode = '42501'; end if;
  if coalesce(btrim(p ->> 'title'), '') = '' then raise exception 'Give the meeting a title'; end if;
  if (p ->> 'day') is null or (p ->> 'day')::date < public._today() then raise exception 'Choose a day from today on'; end if;
  if (p ->> 'end_time')::time <= (p ->> 'start_time')::time then raise exception 'The end time must be after the start time'; end if;
  if v_id is not null then
    m := public._pt_guard(v_id);
  else
    insert into public.pt_meetings (school_id, title, day, start_time, end_time, created_by_name)
    values (v_school, btrim(p ->> 'title'), (p ->> 'day')::date, (p ->> 'start_time')::time, (p ->> 'end_time')::time, public._caller_name())
    returning id into v_id;
    select * into m from public.pt_meetings where id = v_id;
  end if;
  update public.pt_meetings set
    title = left(btrim(p ->> 'title'), 150),
    day = case when status = 'draft' then (p ->> 'day')::date else day end,
    start_time = case when status = 'draft' then (p ->> 'start_time')::time else start_time end,
    end_time = case when status = 'draft' then (p ->> 'end_time')::time else end_time end,
    slot_minutes = case when status = 'draft' then coalesce(nullif(p ->> 'slot_minutes', '')::int, slot_minutes) else slot_minutes end,
    gap_minutes = case when status = 'draft' then coalesce(nullif(p ->> 'gap_minutes', '')::int, gap_minutes) else gap_minutes end,
    classes = case when status = 'draft' then coalesce((select array_agg(x) from jsonb_array_elements_text(p -> 'classes') x), '{}') else classes end,
    hosts_mode = case when status = 'draft' then coalesce(nullif(p ->> 'hosts_mode', ''), hosts_mode) else hosts_mode end,
    place = nullif(btrim(coalesce(p ->> 'place', '')), ''),
    notes = nullif(btrim(coalesce(p ->> 'notes', '')), ''),
    sms_invite = coalesce((p ->> 'sms_invite')::boolean, sms_invite),
    sms_reminders = coalesce((p ->> 'sms_reminders')::boolean, sms_reminders),
    sms_next = coalesce((p ->> 'sms_next')::boolean, sms_next)
   where id = v_id;
  if m.status = 'draft' and jsonb_typeof(p -> 'hosts') = 'array' then
    delete from public.pt_hosts where meeting_id = v_id;
    for h in select * from jsonb_array_elements(p -> 'hosts') loop
      insert into public.pt_hosts (meeting_id, tsc_number, name, room, classes)
      select v_id, t.tsc_number, t.name, nullif(btrim(coalesce(h ->> 'room', '')), ''),
             coalesce((select array_agg(x) from jsonb_array_elements_text(h -> 'classes') x), '{}')
        from public.teachers t where t.tsc_number = h ->> 'tsc_number' and t.school_id = v_school
      on conflict do nothing;
    end loop;
  end if;
  return v_id;
end $$;

-- Open for booking: add class teachers as hosts (if that mode), make the slots, invite the families.
create or replace function public.pt_open(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare m public.pt_meetings := public._pt_guard(p_id); h record; t timestamptz; v_end timestamptz; n int := 0; c text;
        v_school_name text; st record;
begin
  if m.status <> 'draft' then raise exception 'This meeting is already open'; end if;
  if m.hosts_mode = 'class_teacher' then
    insert into public.pt_hosts (meeting_id, tsc_number, name, classes)
    select m.id, t2.tsc_number, t2.name, array[st2.class]
      from public.teachers t2
      join lateral (select s.class from public.students s where s.school_id = m.school_id
                     and upper(btrim(s.class)) = upper(btrim(t2.class_teacher)) limit 1) st2 on true
     where t2.school_id = m.school_id and coalesce(btrim(t2.class_teacher), '') <> ''
       and (cardinality(m.classes) = 0 or upper(btrim(st2.class)) in (select upper(btrim(x)) from unnest(m.classes) x))
    on conflict (meeting_id, tsc_number) do update set classes = excluded.classes;
  end if;
  if not exists (select 1 from public.pt_hosts where meeting_id = m.id) then
    raise exception 'No teachers to meet. Choose the teachers, or give the classes class teachers first.';
  end if;
  for h in select * from public.pt_hosts where meeting_id = m.id loop
    t := (m.day + m.start_time) at time zone 'Africa/Nairobi';
    v_end := (m.day + m.end_time) at time zone 'Africa/Nairobi';
    while t + make_interval(mins => m.slot_minutes) <= v_end loop
      insert into public.pt_slots (meeting_id, tsc_number, starts_at, ends_at) values (m.id, h.tsc_number, t, t + make_interval(mins => m.slot_minutes))
      on conflict do nothing;
      n := n + 1;
      t := t + make_interval(mins => m.slot_minutes + m.gap_minutes);
    end loop;
  end loop;
  update public.pt_meetings set status = 'open' where id = m.id;
  select school_name into v_school_name from public.schools where id = m.school_id;
  for c in select distinct s.class from public.students s where s.school_id = m.school_id and s.class is not null
            and (cardinality(m.classes) = 0 or upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(m.classes) x)) loop
    perform public._notify(m.school_id, 'class', c, m.title, 'On ' || to_char(m.day, 'Dy DD Mon') || ', ' || to_char(m.start_time, 'HH24:MI')
      || '–' || to_char(m.end_time, 'HH24:MI') || coalesce(' at ' || m.place, '') || '. Book your time with the teacher in the app (Meetings).', 'School office');
  end loop;
  if m.sms_invite then
    for st in select s.adm_no from public.students s where s.school_id = m.school_id
               and (cardinality(m.classes) = 0 or upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(m.classes) x)) loop
      perform public._queue_sms(m.school_id, public._parent_phone(st.adm_no), v_school_name || ': ' || m.title || ' on ' || to_char(m.day, 'Dy DD Mon')
        || ' from ' || to_char(m.start_time, 'HH24:MI') || '. Book a time in the School360 app (Meetings).', 'pt:' || m.id);
    end loop;
  end if;
  return jsonb_build_object('slots', n);
end $$;

create or replace function public.pt_close(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare m public.pt_meetings := public._pt_guard(p_id);
begin
  update public.pt_meetings set status = 'closed' where id = m.id;
end $$;

create or replace function public.pt_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare m public.pt_meetings := public._pt_guard(p_id);
begin
  if m.status <> 'draft' and exists (select 1 from public.pt_slots where meeting_id = m.id and adm_no is not null) then
    raise exception 'Families have booked. Close the meeting instead.';
  end if;
  delete from public.pt_meetings where id = m.id;
end $$;

-- Office view and the teacher's own day.
create or replace function public.pt_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare m public.pt_meetings; v_tsc text := public._caller_tsc(); v_all boolean := public.can_message();
begin
  select * into m from public.pt_meetings where id = p_id and school_id = public._staff_school();
  if not found then raise exception 'Meeting not found'; end if;
  return jsonb_build_object('meeting', to_jsonb(m), 'can_manage', v_all, 'my_tsc', v_tsc,
    'hosts', coalesce((
      select jsonb_agg(jsonb_build_object('tsc_number', h.tsc_number, 'name', h.name, 'room', h.room, 'classes', h.classes,
               'slots', coalesce((select jsonb_agg(jsonb_build_object('id', sl.id, 'starts_at', sl.starts_at, 'ends_at', sl.ends_at,
                                   'status', sl.status, 'adm_no', sl.adm_no, 'note', sl.note,
                                   'student', (select name from public.students where adm_no = sl.adm_no),
                                   'class', (select class from public.students where adm_no = sl.adm_no),
                                   'parent', (select coalesce(p.name, p.emergency_contact_full_name) from public.parents p where p.adm_no = sl.adm_no limit 1))
                                 order by sl.starts_at)
                            from public.pt_slots sl where sl.meeting_id = m.id and sl.tsc_number = h.tsc_number), '[]'::jsonb))
             order by (h.tsc_number = v_tsc) desc, h.name)
        from public.pt_hosts h where h.meeting_id = m.id and (v_all or h.tsc_number = v_tsc)), '[]'::jsonb));
end $$;

-- Teacher (or office) marks a slot; the next family is told they are next.
create or replace function public.pt_mark(p_slot uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare sl public.pt_slots; m public.pt_meetings; nx public.pt_slots; v_host text;
begin
  select * into sl from public.pt_slots where id = p_slot for update;
  if not found then raise exception 'Not found'; end if;
  select * into m from public.pt_meetings where id = sl.meeting_id and school_id = public._staff_school();
  if not found then raise exception 'Not found'; end if;
  if not (public.can_message() or sl.tsc_number = public._caller_tsc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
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

-- Family: meetings for the active child, free times, and their bookings.
create or replace function public.pt_parent()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students;
begin
  select * into s from public.students where adm_no = public._caller_adm_no();
  if not found then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'day', m.day, 'start_time', m.start_time, 'end_time', m.end_time,
             'place', m.place, 'notes', m.notes, 'status', m.status,
             'hosts', coalesce((
               select jsonb_agg(jsonb_build_object('tsc_number', h.tsc_number, 'name', h.name, 'room', h.room,
                        'mine', (select jsonb_build_object('id', sl.id, 'starts_at', sl.starts_at, 'status', sl.status)
                                   from public.pt_slots sl where sl.meeting_id = m.id and sl.tsc_number = h.tsc_number and sl.adm_no = s.adm_no),
                        'free', coalesce((select jsonb_agg(jsonb_build_object('id', sl.id, 'starts_at', sl.starts_at) order by sl.starts_at)
                                            from public.pt_slots sl where sl.meeting_id = m.id and sl.tsc_number = h.tsc_number
                                             and sl.status = 'free' and sl.starts_at > now()), '[]'::jsonb))
                      order by h.name)
                 from public.pt_hosts h
                where h.meeting_id = m.id
                  and (m.hosts_mode = 'chosen' or upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(h.classes) x))), '[]'::jsonb))
           order by m.day)
      from public.pt_meetings m
     where m.school_id = s.school_id and m.status = 'open' and m.day >= public._today()
       and (cardinality(m.classes) = 0 or upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(m.classes) x))), '[]'::jsonb);
end $$;

create or replace function public.pt_book(p_slot uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare s public.students; sl public.pt_slots; m public.pt_meetings; v_host public.pt_hosts;
begin
  select * into s from public.students where adm_no = public._caller_adm_no();
  if not found then raise exception 'Only families can book' using errcode = '42501'; end if;
  select * into sl from public.pt_slots where id = p_slot for update;
  if not found then raise exception 'That time is no longer available'; end if;
  select * into m from public.pt_meetings where id = sl.meeting_id and school_id = s.school_id and status = 'open';
  if not found then raise exception 'Booking is closed'; end if;
  if sl.status <> 'free' or sl.starts_at <= now() then raise exception 'That time has just been taken. Choose another.'; end if;
  select * into v_host from public.pt_hosts where meeting_id = m.id and tsc_number = sl.tsc_number;
  if m.hosts_mode = 'class_teacher' and not upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(v_host.classes) x) then
    raise exception 'Book with your child''s class teacher';
  end if;
  -- one time per teacher: moving to a new time frees the old one
  update public.pt_slots set adm_no = null, booked_by = null, booked_at = null, status = 'free'
   where meeting_id = m.id and tsc_number = sl.tsc_number and adm_no = s.adm_no and status = 'booked';
  update public.pt_slots set adm_no = s.adm_no, booked_by = auth.uid(), booked_at = now(), status = 'booked' where id = sl.id;
  perform public._notify(m.school_id, 'student', s.adm_no, 'Meeting booked',
    m.title || ': ' || coalesce(v_host.name, 'teacher') || coalesce(' (' || v_host.room || ')', '') || ' at '
    || to_char(sl.starts_at at time zone 'Africa/Nairobi', 'Dy DD Mon HH24:MI') || '.', 'School office');
  return public.pt_parent();
end $$;

create or replace function public.pt_cancel(p_slot uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  update public.pt_slots set adm_no = null, booked_by = null, booked_at = null, status = 'free'
   where id = p_slot and adm_no = public._caller_adm_no() and status = 'booked' and starts_at > now();
  if not found then raise exception 'This booking cannot be cancelled'; end if;
  return public.pt_parent();
end $$;

-- 08:00: tomorrow's bookings get a reminder.
create or replace function public._pt_reminders()
returns int language plpgsql security definer set search_path = public
as $$
declare r record; n int := 0;
begin
  for r in select sl.adm_no, sl.starts_at, m.school_id, m.title, m.place, m.sms_reminders, h.name, h.room,
                  (select school_name from public.schools where id = m.school_id) school_name
             from public.pt_slots sl join public.pt_meetings m on m.id = sl.meeting_id
             join public.pt_hosts h on h.meeting_id = m.id and h.tsc_number = sl.tsc_number
            where m.status = 'open' and m.day = public._today() + 1 and sl.status = 'booked' loop
    perform public._notify(r.school_id, 'student', r.adm_no, 'Meeting tomorrow',
      r.title || ': ' || coalesce(r.name, 'teacher') || ' at ' || to_char(r.starts_at at time zone 'Africa/Nairobi', 'HH24:MI') || coalesce(', ' || r.room, '') || '.', 'School office');
    if r.sms_reminders then
      perform public._queue_sms(r.school_id, public._parent_phone(r.adm_no), r.school_name || ': reminder, ' || r.title || ' tomorrow at '
        || to_char(r.starts_at at time zone 'Africa/Nairobi', 'HH24:MI') || ' with ' || coalesce(r.name, 'the teacher') || coalesce(' (' || r.room || ')', '') || '.', 'pt');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Teachers to choose as hosts.
create or replace function public.pt_teachers()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('tsc_number', tsc_number, 'name', name, 'class_teacher', nullif(btrim(class_teacher), '')) order by name), '[]'::jsonb)
    from public.teachers where school_id = public._staff_school();
$$;

-- ═════════════════════════════════════ PART E: SCHEDULES, GRANTS ═════════════════════════════════════
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('homework-due', 'pt-reminders');
    perform cron.schedule('homework-due', '0 14 * * *', 'select public._homework_due_reminders()');   -- 17:00 Nairobi
    perform cron.schedule('pt-reminders', '0 5 * * *', 'select public._pt_reminders()');              -- 08:00 Nairobi
  end if;
end $$;

grant execute on function public.kemis_learners(text), public.kemis_save_learners(jsonb), public.kemis_export(text, text, text),
  public.cbe_overview(), public.cbe_curriculum(text), public.cbe_add_strands(text, text, text), public.cbe_edit_strand(uuid, jsonb),
  public.cbe_copy_grade(text, text, text), public.cbe_sheet(text, text, text, text), public.cbe_save(text, text, text, jsonb),
  public.cbe_add_evidence(text, uuid, text, text, text), public.cbe_competency_sheet(text, text, text),
  public.cbe_save_competencies(text, text, text, jsonb), public.cbe_release(text, text, text, boolean, date, date),
  public.cbe_report(text, text, text), public.cbe_class_reports(text, text, text), public.cbe_analysis(text, text, text),
  public.my_cbe_reports(), public.cbe_evidence(text, text, text),
  public.pt_list(), public.pt_save(jsonb), public.pt_open(uuid), public.pt_close(uuid), public.pt_delete(uuid), public.pt_detail(uuid),
  public.pt_mark(uuid, text, text), public.pt_parent(), public.pt_book(uuid), public.pt_cancel(uuid), public.pt_teachers() to authenticated;
revoke execute on function public._homework_due_reminders(), public._pt_reminders() from public, anon, authenticated;
