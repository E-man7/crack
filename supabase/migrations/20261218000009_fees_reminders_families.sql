-- Fee items for Principals, fee breakdown by item, personalised mass messages, and
-- one parent account for several children.
-- Run after 20261218000007_payroll_conduct_health.sql (and 0008). Safe to run twice.
--
--  1. Fee items and amounts: the Principal can set them too (with the Bursar, School Admin, Director).
--  2. What a student owes, split into this term / earlier terms (arrears) / billed in advance,
--     and item by item (Tuition, Bus, Uniform …), mirroring the allocation engine.
--  3. Personal fields for any message to parents: {name} {first} {adm} {class} {parent} {school}
--     {balance} {arrears} {term_balance} {term_fees} {upcoming} {items} {paybill} {dorm} {route}.
--     Each family's message is filled from the server for THEIR child only.
--  4. Fee reminders use those fields, can go only to families with arrears / this term's balance,
--     keep an example of what was sent, and scheduled ones go out within 10 minutes.
--  5. School messages (Messages hub) use the same fields; fee fields only for finance staff.
--  6. Families: one parent login can hold several children (same school or another campus) and
--     switch between them. Staff can link brothers and sisters.

-- ═════════════════════════════ 1. WHO SETS FEE ITEMS ═════════════════════════════
create or replace function public.can_setup_fees()
returns boolean language sql stable security definer set search_path = public
as $$ select public.can_manage_fees() or public._has_role(array['Principal']); $$;

do $$
declare v_tbl text;
begin
  foreach v_tbl in array array['fee_items', 'fee_structure'] loop
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format('drop policy if exists %1$s_manage on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school())
                            and ((select public.can_record_payments()) or (select public.can_setup_fees())))$f$, v_tbl);
    execute format($f$create policy %1$s_manage on public.%1$I for all to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_setup_fees()))
                     with check (school_id = (select public._staff_school()) and (select public.can_setup_fees()))$f$, v_tbl);
  end loop;
end $$;

create or replace function public.finance_permissions()
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when public._staff_school() is null then null else jsonb_build_object(
    'school_id', public._staff_school(),
    'name', public._caller_name(),
    'can_view', public.can_record_payments(),
    'can_record', public.can_record_payments(),
    'can_manage', public.can_manage_fees(),
    'can_setup_fees', public.can_setup_fees(),
    'can_approve', public.can_approve_finance(),
    'is_director', public._is_director(),
    'can_edit_payment_details', public._is_director()) end;
$$;

create or replace function public.fee_structure_summary(p_year text, p_term text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with cls as (select distinct class from public.students where school_id = public._staff_school() and class is not null),
  s as (select fs.*, fi.name, fi.is_optional from public.fee_structure fs join public.fee_items fi on fi.id = fs.fee_item_id
         where fs.school_id = public._staff_school() and fs.academic_year = p_year and fs.term = p_term and fi.active)
  select case when not (public.can_record_payments() or public.can_setup_fees()) then null else coalesce(jsonb_agg(jsonb_build_object(
    'class', c.class,
    'students', (select count(*) from public.students st where st.school_id = public._staff_school() and st.class = c.class),
    'boarders', (select count(*) from public.students st join public.student_finance sf on sf.adm_no = st.adm_no
                  where st.school_id = public._staff_school() and st.class = c.class and sf.boarding = 'boarder'),
    'day_total', (select coalesce(sum(x.amount), 0) from (select distinct on (fee_item_id, applies_to) amount from s
                    where (s.class = c.class or s.class = '*') and applies_to in ('all', 'day') and not is_optional
                    order by fee_item_id, applies_to, (s.class = '*')) x),
    'boarder_total', (select coalesce(sum(x.amount), 0) from (select distinct on (fee_item_id, applies_to) amount from s
                    where (s.class = c.class or s.class = '*') and applies_to in ('all', 'boarder') and not is_optional
                    order by fee_item_id, applies_to, (s.class = '*')) x),
    'invoiced', (select count(*) from public.invoices i where i.school_id = public._staff_school() and i.class = c.class
                   and i.academic_year = p_year and i.term = p_term and i.status = 'open')
  ) order by c.class), '[]'::jsonb) end
  from cls c;
$$;

create or replace function public.copy_fee_structure(p_from_year text, p_from_term text, p_to_year text, p_to_term text,
                                                     p_increase_percent numeric default 0)
returns int
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_n int;
begin
  if v_school is null or not public.can_setup_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.fee_structure (school_id, academic_year, term, class, fee_item_id, applies_to, amount)
  select school_id, btrim(p_to_year), btrim(p_to_term), class, fee_item_id, applies_to,
         round(amount * (1 + coalesce(p_increase_percent, 0) / 100))
    from public.fee_structure where school_id = v_school and academic_year = p_from_year and term = p_from_term
  on conflict (school_id, academic_year, term, class, fee_item_id, applies_to) do update set amount = excluded.amount;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ═════════════════════════════ 2. WHAT IS OWED ═════════════════════════════
-- Balance split: this term, earlier terms (arrears), terms billed in advance.
create or replace function public._fee_due_split(p_adm text)
returns table (total_due numeric, current_due numeric, arrears numeric, upcoming numeric, term_fees numeric,
               cur_year text, cur_term text)
language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid; c record; r record; v_is_current boolean;
begin
  total_due := 0; current_due := 0; arrears := 0; upcoming := 0; term_fees := 0;
  select school_id into v_school from public.students where adm_no = p_adm;
  select * into c from public._current_term(v_school);
  cur_year := c.academic_year; cur_term := c.term;
  for r in select f.academic_year, f.term, coalesce(f.total_fees, 0) as billed,
                  coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0) as due,
                  (select min(sc.opening_date::date) from public.school_calendar sc
                    where sc.school_id = v_school and sc.academic_year = f.academic_year and sc.term_name = f.term) as opens
             from public.fees f where f.adm_no = p_adm loop
    total_due := total_due + r.due;
    v_is_current := c.term is not null and r.term is not distinct from c.term and r.academic_year is not distinct from c.academic_year;
    if v_is_current then
      current_due := current_due + r.due;
      term_fees := term_fees + r.billed;
    elsif c.opening_date is not null and r.opens is not null and r.opens > c.opening_date then
      upcoming := upcoming + r.due;
    else
      arrears := arrears + r.due;
    end if;
  end loop;
  return next;
end $$;

-- Item by item (Tuition, Bus, Uniform …) for every billed term, in the same order and with
-- the same discount handling as _reallocate_student, so it always adds up to the balance.
create or replace function public._fee_items_due(p_adm text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_school uuid; f record; l record; v_inv uuid; v_credit numeric; v_take numeric; v_lines numeric; v_extra numeric;
  v_rem numeric; v_alloc numeric; arr jsonb; v_out jsonb := '[]'::jsonb; i int; v_b numeric; v_p numeric;
begin
  select school_id into v_school from public.students where adm_no = p_adm;
  for f in select id::text as id, coalesce(total_fees, 0) as total, academic_year, term
             from public.fees where adm_no = p_adm
            order by academic_year nulls first, term nulls first, created_at nulls first, id::text loop
    arr := '[]'::jsonb; v_lines := 0; v_inv := null;
    select id into v_inv from public.invoices
     where school_id = v_school and adm_no = p_adm and status = 'open'
       and academic_year is not distinct from f.academic_year and term is not distinct from f.term
     limit 1;
    if v_inv is not null then
      v_credit := coalesce((select -sum(amount) from public.invoice_lines where invoice_id = v_inv and amount < 0), 0);
      for l in select id, description, amount from public.invoice_lines
                where invoice_id = v_inv and amount > 0 order by priority, created_at, id loop
        v_take := least(l.amount, v_credit);
        v_credit := v_credit - v_take;
        if l.amount - v_take > 0 then
          v_alloc := coalesce((select sum(a.amount) from public.payment_allocations a
                                where a.school_id = v_school and a.adm_no = p_adm and a.invoice_line_id = l.id), 0);
          arr := arr || jsonb_build_array(jsonb_build_object('item', l.description, 'billed', l.amount - v_take, 'paid', v_alloc));
          v_lines := v_lines + (l.amount - v_take);
        end if;
      end loop;
    end if;
    v_extra := f.total - v_lines;
    if v_extra > 0.004 then
      v_alloc := coalesce((select sum(a.amount) from public.payment_allocations a
                            where a.school_id = v_school and a.adm_no = p_adm and a.fees_row = f.id
                              and a.invoice_line_id is null and a.source <> 'credit'), 0);
      arr := arr || jsonb_build_array(jsonb_build_object(
        'item', case when v_inv is null then 'School fees' else 'Other charges' end, 'billed', v_extra, 'paid', v_alloc));
    elsif v_extra < -0.004 then
      v_rem := -v_extra;
      i := jsonb_array_length(arr) - 1;
      while v_rem > 0.004 and i >= 0 loop
        v_take := least((arr -> i ->> 'billed')::numeric, v_rem);
        arr := jsonb_set(arr, array[i::text, 'billed'], to_jsonb((arr -> i ->> 'billed')::numeric - v_take));
        v_rem := v_rem - v_take;
        i := i - 1;
      end loop;
    end if;
    for i in 0 .. jsonb_array_length(arr) - 1 loop
      v_b := (arr -> i ->> 'billed')::numeric;
      v_p := least((arr -> i ->> 'paid')::numeric, v_b);
      if v_b > 0.004 then
        v_out := v_out || jsonb_build_array(jsonb_build_object(
          'academic_year', f.academic_year, 'term', f.term, 'item', arr -> i ->> 'item',
          'billed', round(v_b, 2), 'paid', round(v_p, 2), 'due', round(greatest(v_b - v_p, 0), 2)));
      end if;
    end loop;
  end loop;
  return v_out;
end $$;

-- ═════════════════════════════ 6a. FAMILIES (needed by access checks below) ═════════════════════════════
-- Brothers and sisters, linked by the school office (both directions are stored).
create table if not exists public.family_links (
  adm_no     text not null,
  sibling    text not null,
  linked_by  text,
  created_at timestamptz not null default now(),
  primary key (adm_no, sibling),
  check (adm_no <> sibling)
);
-- Children a parent added to their own login (matched by the parent's phone or email on file).
create table if not exists public.parent_children (
  user_id    uuid not null references auth.users(id) on delete cascade,
  adm_no     text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, adm_no)
);
-- Which child the parent is looking at now (none = the child they signed up with).
create table if not exists public.parent_active_child (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  adm_no     text not null,
  updated_at timestamptz not null default now()
);
alter table public.family_links enable row level security;
alter table public.parent_children enable row level security;
alter table public.parent_active_child enable row level security;
revoke all on public.family_links, public.parent_children, public.parent_active_child from anon, authenticated;
create index if not exists family_links_sibling_idx on public.family_links (sibling);

-- Every child on the caller's parent login: the sign-up child, children they added,
-- and brothers/sisters the school linked to any of those.
create or replace function public._my_children_set()
returns setof text
language sql stable security definer set search_path = public
as $$
  with base as (
    select nullif(u.adm_no, '') as adm_no from public.users u where u.id = auth.uid() and u.role = 'parent'
    union
    select pc.adm_no from public.parent_children pc
      join public.users u on u.id = pc.user_id and u.role = 'parent'
     where pc.user_id = auth.uid())
  select adm_no from base where adm_no is not null
  union
  select fl.sibling from public.family_links fl where fl.adm_no in (select adm_no from base where adm_no is not null);
$$;

-- The child the signed-in parent (or student) is acting for. Every family RLS check uses this.
create or replace function public._caller_adm_no()
returns text
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select pa.adm_no from public.parent_active_child pa
      where pa.user_id = auth.uid()
        and pa.adm_no in (select public._my_children_set())),
    (select nullif(u.adm_no, '') from public.users u where u.id = auth.uid() and u.role in ('parent', 'student')));
$$;

-- What a student owes, for staff of the school or the student's family.
create or replace function public.student_fee_breakdown(p_adm text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid; s record; d record;
begin
  select st.adm_no, st.name, st.class, st.school_id into s from public.students st where st.adm_no = btrim(p_adm);
  if not found then raise exception 'Student not found'; end if;
  v_school := s.school_id;
  if not ((v_school = public._staff_school() and (public.can_record_payments() or public.can_setup_fees()))
          or s.adm_no = public._caller_adm_no()
          or s.adm_no in (select public._my_children_set())) then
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

-- ═════════════════════════════ 3. PERSONAL FIELDS FOR MESSAGES ═════════════════════════════
create or replace function public._fee_placeholders()
returns text language sql immutable
as $$ select '\{(balance|arrears|term_balance|term_fees|upcoming|items|billed|paid)\}' $$;

-- Values for one student. Fee values only when p_with_fees (they cost a little to work out).
create or replace function public._student_fields(p_adm text, p_with_fees boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare s record; v jsonb; d record; v_items text;
begin
  select st.adm_no, st.name, st.class, st.school_id, to_jsonb(st) as j into s from public.students st where st.adm_no = p_adm;
  if not found then return '{}'::jsonb; end if;
  v := jsonb_build_object(
    'name', coalesce(s.name, ''),
    'first', coalesce(split_part(btrim(s.name), ' ', 1), ''),
    'adm', s.adm_no,
    'class', coalesce(s.class, ''),
    'school', coalesce((select school_name from public.schools where id = s.school_id), ''),
    'parent', coalesce((select coalesce(nullif(btrim(p.name), ''), nullif(btrim(p.emergency_contact_full_name), '')) from public.parents p
                         where p.adm_no = s.adm_no order by p.emergency_contact_is_primary desc nulls last limit 1), 'Parent'),
    'paybill', coalesce((select paybill_number from public.school_mobile_payments where school_id = s.school_id
                          order by is_primary desc limit 1), ''),
    'dorm', coalesce((select dm.name from public.boarders b join public.dormitories dm on dm.id = b.dorm_id
                       where b.adm_no = s.adm_no), ''),
    'route', coalesce((select to_jsonb(r) ->> 'name' from public.routes r where r.id::text = s.j ->> 'route_id'), ''));
  if p_with_fees then
    select * into d from public._fee_due_split(s.adm_no);
    select string_agg(x.item || ' ' || public._fmt_kes(x.due), ', ' order by x.first_seen) into v_items
      from (select e ->> 'item' as item, sum((e ->> 'due')::numeric) as due, min(ord) as first_seen
              from jsonb_array_elements(public._fee_items_due(s.adm_no)) with ordinality as t(e, ord)
             group by e ->> 'item') x
     where x.due > 0.5;
    v := v || jsonb_build_object(
      'balance', public._fmt_kes(greatest(d.total_due, 0)),
      'arrears', public._fmt_kes(greatest(d.arrears, 0)),
      'term_balance', public._fmt_kes(greatest(d.current_due, 0)),
      'term_fees', public._fmt_kes(d.term_fees),
      'upcoming', public._fmt_kes(greatest(d.upcoming, 0)),
      'items', coalesce(v_items, ''),
      'billed', public._fmt_kes((select coalesce(sum(total_fees), 0) from public.fees where adm_no = s.adm_no)),
      'paid', public._fmt_kes((select coalesce(sum(paid_fees), 0) from public.fees where adm_no = s.adm_no)));
  end if;
  return v;
end $$;

-- Replace {key} with the value for that key; unknown placeholders are left as typed.
create or replace function public._merge(p_text text, p_fields jsonb)
returns text language plpgsql immutable
as $$
declare k text; val text; t text := coalesce(p_text, '');
begin
  if position('{' in t) = 0 then return t; end if;
  for k, val in select key, value from jsonb_each_text(coalesce(p_fields, '{}'::jsonb)) loop
    t := replace(t, '{' || k || '}', coalesce(val, ''));
  end loop;
  return t;
end $$;

-- ═════════════════════════════ 4. FEE REMINDERS ═════════════════════════════
alter table public.fee_reminders add column if not exists example text;

-- Same as before plus "only": 'any' (default: anyone owing), 'arrears' (owes for earlier terms),
-- 'current' (owes for this term).
create or replace function public._defaulter_rows(p_school uuid, p_filter jsonb)
returns table (adm_no text, name text, class text, billed numeric, paid numeric, balance numeric, percent numeric, phone text)
language sql stable security definer
set search_path = public
as $$
  select s.adm_no, s.name, s.class, x.billed, x.paid, x.billed - x.paid,
         case when x.billed > 0 then round(x.paid * 100 / x.billed, 1) else 100 end,
         public._parent_phone(s.adm_no)
    from public.students s
    join lateral (select coalesce(sum(coalesce(f.total_fees, 0)), 0) billed, coalesce(sum(coalesce(f.paid_fees, 0)), 0) paid
                    from public.fees f where f.adm_no = s.adm_no
                     and (nullif(p_filter ->> 'academic_year', '') is null or f.academic_year = p_filter ->> 'academic_year')
                     and (nullif(p_filter ->> 'term', '') is null or f.term = p_filter ->> 'term')) x on true
   where s.school_id = p_school
     and x.billed - x.paid > greatest(coalesce((p_filter ->> 'min_balance')::numeric, 0), 0.5)
     and (nullif(p_filter ->> 'max_percent', '') is null
          or (case when x.billed > 0 then x.paid * 100 / x.billed else 100 end) < (p_filter ->> 'max_percent')::numeric)
     and (p_filter -> 'classes' is null or jsonb_array_length(p_filter -> 'classes') = 0
          or s.class in (select jsonb_array_elements_text(p_filter -> 'classes')))
     and (p_filter -> 'adm_nos' is null or s.adm_no in (select jsonb_array_elements_text(p_filter -> 'adm_nos')))
     and (coalesce((p_filter ->> 'exclude_plans')::boolean, false) = false
          or not exists (select 1 from public.payment_plans pp where pp.adm_no = s.adm_no and pp.status = 'active'))
     and (coalesce(nullif(p_filter ->> 'only', ''), 'any') = 'any'
          or (p_filter ->> 'only' = 'arrears' and (select d.arrears from public._fee_due_split(s.adm_no) d) > 0.5)
          or (p_filter ->> 'only' = 'current' and (select d.current_due from public._fee_due_split(s.adm_no) d) > 0.5));
$$;

-- Each family's text is filled from the server for their own child at the moment of sending;
-- families who no longer owe (by the filter) are skipped.
create or replace function public._deliver_reminder(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  rm public.fee_reminders; d record; v_n int := 0; v_sms int := 0; v_msg text; v_example text; v_fees boolean;
begin
  select * into rm from public.fee_reminders where id = p_id for update;
  if rm.status <> 'scheduled' then return jsonb_build_object('status', rm.status); end if;
  v_fees := rm.message ~ public._fee_placeholders();
  for d in select x.* from public._defaulter_rows(rm.school_id, rm.filter) x order by x.class, x.name loop
    v_msg := public._merge(rm.message, public._student_fields(d.adm_no, v_fees));
    if v_example is null then v_example := v_msg; end if;
    if rm.channel in ('app', 'both') then
      perform public._notify_student(rm.school_id, d.adm_no, rm.title, v_msg);
    end if;
    if rm.channel in ('sms', 'both') and public._queue_sms(rm.school_id, d.phone, v_msg, 'reminder:' || rm.id) then
      v_sms := v_sms + 1;
    end if;
    v_n := v_n + 1;
  end loop;
  update public.fee_reminders set status = 'sent', recipients = v_n, sms_queued = v_sms, sent_at = now(), example = v_example
   where id = p_id;
  return jsonb_build_object('status', 'sent', 'recipients', v_n, 'sms_queued', v_sms, 'example', v_example);
end $$;

-- Before sending: how many families, and the exact text the first one would get.
create or replace function public.reminder_preview(p_message text, p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_count int; v_phone int; v_total numeric; v_adm text; v_name text;
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select count(*), count(phone), coalesce(sum(balance), 0) into v_count, v_phone, v_total
    from public._defaulter_rows(v_school, coalesce(p_filter, '{}'::jsonb));
  select d.adm_no, d.name into v_adm, v_name
    from public._defaulter_rows(v_school, coalesce(p_filter, '{}'::jsonb)) d order by d.class, d.name limit 1;
  return jsonb_build_object(
    'count', v_count, 'with_phone', v_phone, 'no_phone', v_count - v_phone, 'total', v_total,
    'sample', case when v_adm is null then null else jsonb_build_object(
      'adm_no', v_adm, 'name', v_name,
      'text', public._merge(p_message, public._student_fields(v_adm, coalesce(p_message, '') ~ public._fee_placeholders())))
    end);
end $$;

-- Scheduled reminders: every 10 minutes instead of once a day at 08:00.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'finance-reminders';
    perform cron.schedule('finance-reminders', '*/10 * * * *', 'select public._process_due_reminders(null)');
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;

-- ═════════════════════════════ 5. SCHOOL MESSAGES ═════════════════════════════
create or replace function public._deliver_message(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  m public.messages; r record; v_n int := 0; v_sms int := 0; v_school_name text; v_text text; v_personal boolean;
  v_fees boolean; v_phones text[] := '{}';
begin
  select * into m from public.messages where id = p_id for update;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if m.status <> 'scheduled' then return jsonb_build_object('status', m.status); end if;
  select school_name into v_school_name from public.schools where id = m.school_id;
  v_personal := m.body ~ '\{[a-z_]+\}';
  v_fees := m.body ~ public._fee_placeholders();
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
      -- Filled for THIS student only, from the server.
      v_text := case when v_personal then public._merge(m.body, public._student_fields(r.adm_no, v_fees))
                     else public._fill_msg(m.body, r.name, r.adm_no, r.class, v_school_name) end;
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
  if p_body ~ public._fee_placeholders() and not public.can_record_payments() then
    raise exception 'Only finance staff can put fee balances in a message' using errcode = '42501';
  end if;
  insert into public.messages (school_id, title, body, category, channel, audience, audience_label, scheduled_for, created_by, created_by_name)
  values (v_school, btrim(p_title), btrim(p_body), coalesce(p_category, 'general'), p_channel, coalesce(p_audience, '{}'::jsonb),
          p_audience_label, p_scheduled_for, auth.uid(), public._caller_name())
  returning id into v_id;
  if p_scheduled_for is null or p_scheduled_for <= now() then
    return public._deliver_message(v_id) || jsonb_build_object('id', v_id);
  end if;
  return jsonb_build_object('id', v_id, 'status', 'scheduled');
end $$;

-- The exact text the first family in the audience would get.
create or replace function public.preview_message(p_body text, p_audience jsonb)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_adm text; v_name text;
begin
  if v_school is null or not public._may_message(coalesce(p_audience, '{}'::jsonb)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(p_audience ->> 'target', 'parents') = 'staff' then
    return jsonb_build_object('text', public._fill_msg(p_body, (select name from public._audience_staff(v_school) order by name limit 1),
                                                       null, null, (select school_name from public.schools where id = v_school)));
  end if;
  if coalesce(p_body, '') ~ public._fee_placeholders() and not public.can_record_payments() then
    raise exception 'Only finance staff can put fee balances in a message' using errcode = '42501';
  end if;
  select a.adm_no, a.name into v_adm, v_name
    from public._audience_students(v_school, coalesce(p_audience, '{}'::jsonb)) a order by a.class, a.name limit 1;
  if v_adm is null then return jsonb_build_object('text', null); end if;
  return jsonb_build_object('name', v_name, 'adm_no', v_adm,
    'text', public._merge(p_body, public._student_fields(v_adm, coalesce(p_body, '') ~ public._fee_placeholders())));
end $$;

-- ═════════════════════════════ 6b. FAMILIES: PARENT SIDE ═════════════════════════════
-- Children the caller may add themselves: same school (or a school one of their children is at),
-- whose parent phone or email on file matches one of theirs.
create or replace function public._family_candidates()
returns setof text
language sql stable security definer set search_path = public
as $$
  with mine as (select t.adm_no from public._my_children_set() as t(adm_no)),
  schools as (select distinct s.school_id from public.students s where s.adm_no in (select adm_no from mine)),
  phones as (select distinct right(public._norm_phone(p.emergency_contact_phone_number), 9) as ph
               from public.parents p where p.adm_no in (select adm_no from mine)
                and public._norm_phone(p.emergency_contact_phone_number) is not null),
  me as (select lower(btrim(email)) as email from auth.users where id = auth.uid())
  select distinct s.adm_no
    from public.students s
    join public.parents p on p.adm_no = s.adm_no
   where s.school_id in (select school_id from schools)
     and s.adm_no not in (select adm_no from mine)
     and (right(public._norm_phone(p.emergency_contact_phone_number), 9) in (select ph from phones)
          or (nullif(btrim(p.email), '') is not null and lower(btrim(p.email)) = (select email from me)));
$$;

create or replace function public._child_card(p_adm text)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class, 'school_id', s.school_id,
           'school_name', sc.school_name, 'profile_image', to_jsonb(s) ->> 'profile_image',
           'balance', round(d.total_due, 2), 'arrears', round(d.arrears, 2), 'current_due', round(d.current_due, 2))
    from public.students s
    join public.schools sc on sc.id = s.school_id
    cross join lateral public._fee_due_split(s.adm_no) d
   where s.adm_no = p_adm;
$$;

create or replace function public.my_children()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_home text; v_active text := public._caller_adm_no();
begin
  select nullif(adm_no, '') into v_home from public.users where id = auth.uid() and role = 'parent';
  if v_home is null then raise exception 'Only parent accounts have children to switch between' using errcode = '42501'; end if;
  return jsonb_build_object(
    'active', v_active,
    'children', coalesce((select jsonb_agg(public._child_card(t.c) || jsonb_build_object('home', t.c = v_home, 'active', t.c = v_active)
                                           order by t.c <> v_home, t.c)
                            from public._my_children_set() as t(c)
                           where exists (select 1 from public.students st where st.adm_no = t.c)), '[]'::jsonb),
    'suggestions', coalesce((select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class,
                                                                  'school_name', sc.school_name) order by s.name)
                               from public._family_candidates() as t(c)
                               join public.students s on s.adm_no = t.c
                               join public.schools sc on sc.id = s.school_id), '[]'::jsonb));
end $$;

create or replace function public.link_child(p_adm text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_adm text := btrim(coalesce(p_adm, ''));
begin
  if not exists (select 1 from public.users where id = auth.uid() and role = 'parent') then
    raise exception 'Only parent accounts can add a child' using errcode = '42501';
  end if;
  if v_adm in (select public._my_children_set()) then return public.my_children(); end if;
  if v_adm not in (select public._family_candidates()) then
    raise exception 'We could not match % to your phone number or email at the school. Ask the school office to link your children.', v_adm
      using errcode = '42501';
  end if;
  insert into public.parent_children (user_id, adm_no) values (auth.uid(), v_adm) on conflict do nothing;
  return public.my_children();
end $$;

create or replace function public.unlink_child(p_adm text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from public.users where id = auth.uid() and role = 'parent' and adm_no = btrim(p_adm)) then
    raise exception 'This is the child your account was opened with; it can''t be removed';
  end if;
  delete from public.parent_children where user_id = auth.uid() and adm_no = btrim(p_adm);
  if exists (select 1 from public.parent_active_child where user_id = auth.uid() and adm_no = btrim(p_adm))
     and btrim(p_adm) not in (select public._my_children_set()) then
    perform public.switch_child(null);
  end if;
  return public.my_children();
end $$;

-- Switch the child the app shows. Also updates the login's details so screens that read
-- them follow after the app refreshes its session.
create or replace function public.switch_child(p_adm text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_home text; v_adm text := nullif(btrim(coalesce(p_adm, '')), ''); s record;
begin
  select nullif(adm_no, '') into v_home from public.users where id = auth.uid() and role = 'parent';
  if v_home is null then raise exception 'Only parent accounts can switch child' using errcode = '42501'; end if;
  v_adm := coalesce(v_adm, v_home);
  if v_adm <> v_home and v_adm not in (select public._my_children_set()) then
    raise exception 'That child is not on your account' using errcode = '42501';
  end if;
  if v_adm = v_home then
    delete from public.parent_active_child where user_id = auth.uid();
  else
    insert into public.parent_active_child (user_id, adm_no) values (auth.uid(), v_adm)
    on conflict (user_id) do update set adm_no = excluded.adm_no, updated_at = now();
  end if;
  select st.adm_no, st.name, st.school_id, sc.school_name into s
    from public.students st join public.schools sc on sc.id = st.school_id where st.adm_no = v_adm;
  update auth.users
     set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
                              || jsonb_build_object('adm_no', s.adm_no, 'school_id', s.school_id, 'school', s.school_name)
   where id = auth.uid();
  return jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'school_id', s.school_id, 'school_name', s.school_name);
end $$;

-- ═════════════════════════════ 6c. FAMILIES: SCHOOL OFFICE ═════════════════════════════
create or replace function public._may_link_family()
returns boolean language sql stable security definer set search_path = public
as $$ select public.can_record_payments() or public.can_setup_school() or public._has_role(array['Principal', 'Deputy Principal', 'Secretary']); $$;

-- A student's brothers and sisters: linked ones, plus students whose parent has the same phone (suggested).
create or replace function public.student_family(p_adm text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_ph text;
begin
  if v_school is null or not public._may_link_family()
     or not exists (select 1 from public.students where adm_no = btrim(p_adm) and school_id = v_school) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select right(public._parent_phone(btrim(p_adm)), 9) into v_ph;
  return jsonb_build_object(
    'linked', coalesce((select jsonb_agg(public._child_card(fl.sibling) order by fl.sibling)
                          from public.family_links fl where fl.adm_no = btrim(p_adm)
                           and exists (select 1 from public.students where adm_no = fl.sibling)), '[]'::jsonb),
    'suggested', coalesce((select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class) order by s.name)
                             from public.students s
                            where s.school_id = v_school and s.adm_no <> btrim(p_adm) and v_ph is not null
                              and right(public._parent_phone(s.adm_no), 9) = v_ph
                              and not exists (select 1 from public.family_links fl where fl.adm_no = btrim(p_adm) and fl.sibling = s.adm_no)),
                          '[]'::jsonb),
    'parent_accounts', (select count(*) from public.users u where u.role = 'parent'
                          and (u.adm_no = btrim(p_adm) or exists (select 1 from public.parent_children pc
                                                                   where pc.user_id = u.id and pc.adm_no = btrim(p_adm)))));
end $$;

-- Link two students as brothers/sisters (same school, or a campus the caller can open).
-- Every parent login of either child then sees both.
create or replace function public.link_siblings(p_adm text, p_sibling text, p_link boolean default true)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); a text := btrim(coalesce(p_adm, '')); b text := btrim(coalesce(p_sibling, ''));
begin
  if v_school is null or not public._may_link_family() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if a = b then raise exception 'Choose a different student'; end if;
  if not exists (select 1 from public.students where adm_no = a and school_id = v_school) then
    raise exception 'No student % at this school', a;
  end if;
  if not exists (select 1 from public.students where adm_no = b
                  and (school_id = v_school
                       or school_id in (select school_id from public.campus_access where user_id = auth.uid()))) then
    raise exception 'No student % at this school or your campuses', b;
  end if;
  if p_link then
    -- Join the two families: everyone already linked to either becomes linked to all.
    insert into public.family_links (adm_no, sibling, linked_by)
    select x, y, public._caller_name()
      from (select a as m union select b union select sibling from public.family_links where adm_no in (a, b)) g1(x)
      cross join (select a as m union select b union select sibling from public.family_links where adm_no in (a, b)) g2(y)
     where x <> y
    on conflict do nothing;
  else
    delete from public.family_links where (adm_no = a and sibling = b) or (adm_no = b and sibling = a);
  end if;
  return public.student_family(a);
end $$;

-- ═════════════════════════════ 7. HUB TILE FOR FINANCE ═════════════════════════════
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

-- ═════════════════════════════ GRANTS ═════════════════════════════
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as sig, p.proname from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('can_setup_fees', 'finance_permissions', 'fee_structure_summary', 'copy_fee_structure',
                                '_fee_due_split', '_fee_items_due', 'student_fee_breakdown', '_fee_placeholders', '_student_fields',
                                '_merge', '_defaulter_rows', '_deliver_reminder', 'reminder_preview', '_deliver_message',
                                'send_message', 'preview_message', '_my_children_set', '_caller_adm_no', '_family_candidates',
                                '_child_card', 'my_children', 'link_child', 'unlink_child', 'switch_child', '_may_link_family',
                                'student_family', 'link_siblings', 'staff_tools') loop
    execute format('revoke all on function %s from public, anon', r.sig);
    if left(r.proname, 1) <> '_' or r.proname in ('_caller_adm_no') then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end $$;

-- _caller_adm_no and _my_children_set are used inside row-level security policies, which run
-- as the signed-in user, so they must stay executable by authenticated.
grant execute on function public._my_children_set() to authenticated;
grant execute on function public._caller_adm_no() to authenticated;

notify pgrst, 'reload schema';
