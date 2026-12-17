-- Library (catalogue, copies, issue / return, class textbook sets, overdue reminders, fines)
-- and Stores (stock items, deliveries, issues, requisitions, stock take, asset register, reports).
-- Run after 20261218000004_forms_campuses.sql. Safe to run twice.

-- 0. Roles -------------------------------------------------------------------------------------------
create or replace function public.add_school_admin(p_name text, p_role text, p_phone text default null)
returns text language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_next int; v_admid text;
begin
  if v_school is null or not public.can_manage_staff() then
    raise exception 'Only the School Director or School Admin can add admins' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Name is required'; end if;
  if p_role not in ('School Admin', 'Bursar', 'Accounts Clerk', 'Secretary', 'Transport Manager',
                    'Boarding Master', 'Boarding Mistress', 'Matron', 'Nurse', 'Librarian', 'Storekeeper') then
    raise exception 'Unknown admin role %', p_role;
  end if;
  perform pg_advisory_xact_lock(hashtext('admid:' || v_school));
  select coalesce(max(substring(admid from '^A(\d+)$')::int), 0) + 1 into v_next from public.admin_roles where school_id = v_school;
  v_admid := 'A' || lpad(v_next::text, 4, '0');
  insert into public.admin_roles (school_id, name, role, admid, phone, permissions)
  values (v_school, trim(p_name), p_role, v_admid, public._clean_phone(p_phone), '[]'::jsonb);
  return v_admid;
end $$;

create or replace function public.can_manage_library()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Librarian', 'Principal', 'Deputy Principal', 'Director of Studies']); $$;

create or replace function public.can_manage_stores()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Storekeeper', 'Bursar', 'Principal', 'Deputy Principal']); $$;

-- ═══════════════════════════════════════════ LIBRARY ═══════════════════════════════════════════
create table if not exists public.library_settings (
  school_id          uuid primary key references public.schools(id) on delete cascade,
  loan_days          int not null default 14 check (loan_days between 1 and 365),
  textbook_days      int not null default 120 check (textbook_days between 1 and 400),
  max_student_loans  int not null default 3 check (max_student_loans between 1 and 50),
  max_staff_loans    int not null default 10 check (max_staff_loans between 1 and 100),
  fine_per_day       numeric not null default 0 check (fine_per_day >= 0),
  fine_cap           numeric not null default 500 check (fine_cap >= 0),
  charge_to_fees     boolean not null default false,          -- lost / damaged books and fines go on the fee account
  block_if_overdue   boolean not null default true,
  overdue_reminders  boolean not null default true,
  label_prefix       text not null default 'LB',
  updated_at         timestamptz not null default now()
);

create table if not exists public.library_books (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  title      text not null,
  author     text,
  isbn       text,
  publisher  text,
  edition    text,
  subject    text,
  level      text,                    -- e.g. Grade 7, Form 3
  category   text not null default 'textbook' check (category in ('textbook', 'revision', 'reader', 'fiction', 'reference', 'teacher_guide', 'magazine', 'other')),
  shelf      text,
  price      numeric not null default 0 check (price >= 0),
  notes      text,
  created_at timestamptz not null default now()
);
create index if not exists library_books_school_idx on public.library_books (school_id, title);

create table if not exists public.library_copies (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  book_id      uuid not null references public.library_books(id) on delete cascade,
  accession_no text not null,
  status       text not null default 'available' check (status in ('available', 'on_loan', 'lost', 'damaged', 'withdrawn')),
  condition    text not null default 'good' check (condition in ('new', 'good', 'fair', 'poor')),
  source       text,                  -- purchased, donated, KICD / government supply
  acquired_on  date default current_date,
  created_at   timestamptz not null default now(),
  unique (school_id, accession_no)
);
create index if not exists library_copies_book_idx on public.library_copies (book_id);

create table if not exists public.library_loans (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  copy_id        uuid not null references public.library_copies(id) on delete cascade,
  borrower_type  text not null check (borrower_type in ('student', 'staff')),
  adm_no         text,
  tsc_number     text,
  borrower_name  text,
  class          text,
  issued_at      timestamptz not null default now(),
  due_on         date not null,
  returned_at    timestamptz,
  return_condition text,
  renewals       int not null default 0,
  fine           numeric not null default 0,
  fine_status    text not null default 'none' check (fine_status in ('none', 'pending', 'charged', 'paid', 'waived')),
  lost           boolean not null default false,
  issued_by      text,
  returned_by    text,
  note           text,
  last_reminded  date
);
create index if not exists library_loans_open_idx on public.library_loans (school_id, due_on) where returned_at is null;
create index if not exists library_loans_adm_idx on public.library_loans (adm_no);
create unique index if not exists library_loans_one_open_per_copy on public.library_loans (copy_id) where returned_at is null;

-- ═══════════════════════════════════════════ STORES ═══════════════════════════════════════════
create table if not exists public.store_suppliers (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  phone      text,
  email      text,
  kra_pin    text,
  supplies   text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.store_items (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null,
  code          text,
  category      text not null default 'other' check (category in ('food', 'stationery', 'cleaning', 'uniform', 'lab', 'sports', 'ict', 'maintenance', 'medical', 'furniture', 'fuel', 'other')),
  unit          text not null default 'pcs',
  qty           numeric not null default 0,
  avg_cost      numeric not null default 0,                -- weighted average unit cost
  reorder_level numeric not null default 0,
  location      text,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists store_items_school_idx on public.store_items (school_id, name);

create table if not exists public.store_moves (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  item_id     uuid not null references public.store_items(id) on delete cascade,
  kind        text not null check (kind in ('receive', 'issue', 'return', 'adjust', 'write_off')),
  qty         numeric not null,                 -- signed: + into the store, − out of it
  qty_after   numeric not null,
  unit_cost   numeric not null default 0,
  total_cost  numeric not null default 0,
  supplier_id uuid references public.store_suppliers(id) on delete set null,
  reference   text,                             -- delivery note / invoice / LPO no.
  department  text,                             -- issued to: Kitchen, Science dept, Form 2 East…
  person      text,                             -- who collected / delivered
  reason      text,
  request_id  uuid,
  by_name     text,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists store_moves_item_idx on public.store_moves (item_id, created_at desc);
create index if not exists store_moves_school_idx on public.store_moves (school_id, created_at desc);

create table if not exists public.store_requests (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  department    text not null,
  items         jsonb not null,                -- [{item_id, qty, issued}]
  note          text,
  status        text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'issued', 'cancelled')),
  requested_by  uuid references auth.users(id) on delete set null,
  requested_by_name text,
  decided_by_name text,
  decision_note text,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  issued_at     timestamptz
);

create table if not exists public.school_assets (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  tag           text not null,
  name          text not null,
  category      text not null default 'furniture' check (category in ('furniture', 'ict', 'lab', 'sports', 'kitchen', 'vehicle', 'building', 'music', 'other')),
  location      text,
  assigned_to   text,
  condition     text not null default 'good' check (condition in ('new', 'good', 'fair', 'poor', 'broken')),
  status        text not null default 'in_use' check (status in ('in_use', 'in_store', 'repair', 'lost', 'disposed')),
  serial_no     text,
  purchase_date date,
  cost          numeric not null default 0,
  supplier_id   uuid references public.store_suppliers(id) on delete set null,
  notes         text,
  last_checked  date,
  created_at    timestamptz not null default now(),
  unique (school_id, tag)
);

-- Row security: staff of the school read; writes only through the functions below.
do $$
declare t text;
begin
  foreach t in array array['library_settings', 'library_books', 'library_copies', 'library_loans', 'store_suppliers',
                           'store_items', 'store_moves', 'store_requests', 'school_assets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (school_id = (select public._staff_school()))', t || '_staff_read', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
drop policy if exists library_loans_family_read on public.library_loans;
create policy library_loans_family_read on public.library_loans for select to authenticated using (adm_no = (select public._caller_adm_no()));

-- ═══════════════════════════════════════ LIBRARY FUNCTIONS ═══════════════════════════════════════
create or replace function public._lib_settings(p_school uuid)
returns public.library_settings language plpgsql security definer set search_path = public
as $$
declare s public.library_settings;
begin
  select * into s from public.library_settings where school_id = p_school;
  if s.school_id is null then
    insert into public.library_settings (school_id) values (p_school) on conflict do nothing;
    select * into s from public.library_settings where school_id = p_school;
  end if;
  return s;
end $$;

create or replace function public._lib_guard()
returns uuid language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school();
begin
  if v is null or not public.can_manage_library() then raise exception 'Only the Librarian or school leaders can do this' using errcode = '42501'; end if;
  return v;
end $$;

create or replace function public.save_library_settings(p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard();
begin
  perform public._lib_settings(v);
  update public.library_settings set
    loan_days = coalesce((p ->> 'loan_days')::int, loan_days), textbook_days = coalesce((p ->> 'textbook_days')::int, textbook_days),
    max_student_loans = coalesce((p ->> 'max_student_loans')::int, max_student_loans), max_staff_loans = coalesce((p ->> 'max_staff_loans')::int, max_staff_loans),
    fine_per_day = coalesce((p ->> 'fine_per_day')::numeric, fine_per_day), fine_cap = coalesce((p ->> 'fine_cap')::numeric, fine_cap),
    charge_to_fees = coalesce((p ->> 'charge_to_fees')::boolean, charge_to_fees), block_if_overdue = coalesce((p ->> 'block_if_overdue')::boolean, block_if_overdue),
    overdue_reminders = coalesce((p ->> 'overdue_reminders')::boolean, overdue_reminders),
    label_prefix = coalesce(nullif(upper(regexp_replace(p ->> 'label_prefix', '[^A-Za-z]', '', 'g')), ''), label_prefix), updated_at = now()
   where school_id = v;
end $$;

-- Next free accession numbers: LB000001, LB000002 …
create or replace function public._lib_next_accessions(p_school uuid, p_n int)
returns setof text language plpgsql security definer set search_path = public
as $$
declare v_prefix text := (public._lib_settings(p_school)).label_prefix; v_max int;
begin
  perform pg_advisory_xact_lock(hashtext('accession:' || p_school));
  select coalesce(max(substring(accession_no from '(\d+)$')::int), 0) into v_max
    from public.library_copies where school_id = p_school and accession_no ~ ('^' || v_prefix || '\d+$');
  return query select v_prefix || lpad((v_max + g)::text, 6, '0') from generate_series(1, greatest(p_n, 0)) g;
end $$;

-- Add or update a book; p_copies new copies get accession numbers (or use p_accessions for existing labels).
create or replace function public.save_book(p jsonb, p_copies int default 0, p_accessions text[] default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_new text[];
begin
  if coalesce(btrim(p ->> 'title'), '') = '' then raise exception 'Enter the title'; end if;
  if v_id is null then
    insert into public.library_books (school_id, title) values (v, btrim(p ->> 'title')) returning id into v_id;
  elsif not exists (select 1 from public.library_books where id = v_id and school_id = v) then
    raise exception 'Book not found';
  end if;
  update public.library_books set title = btrim(p ->> 'title'), author = nullif(btrim(p ->> 'author'), ''), isbn = nullif(btrim(p ->> 'isbn'), ''),
    publisher = nullif(btrim(p ->> 'publisher'), ''), edition = nullif(btrim(p ->> 'edition'), ''), subject = nullif(btrim(p ->> 'subject'), ''),
    level = nullif(btrim(p ->> 'level'), ''), category = coalesce(nullif(p ->> 'category', ''), 'textbook'), shelf = nullif(btrim(p ->> 'shelf'), ''),
    price = coalesce(nullif(p ->> 'price', '')::numeric, 0), notes = nullif(btrim(p ->> 'notes'), '')
   where id = v_id;
  if p_accessions is not null and cardinality(p_accessions) > 0 then
    v_new := array(select upper(btrim(a)) from unnest(p_accessions) a where btrim(a) <> '');
  elsif coalesce(p_copies, 0) > 0 then
    if p_copies > 1000 then raise exception 'Add at most 1000 copies at a time'; end if;
    v_new := array(select public._lib_next_accessions(v, p_copies));
  end if;
  if v_new is not null then
    insert into public.library_copies (school_id, book_id, accession_no, source, condition)
    select v, v_id, a, nullif(p ->> 'source', ''), 'new' from unnest(v_new) a;
  end if;
  return jsonb_build_object('id', v_id, 'accessions', coalesce(to_jsonb(v_new), '[]'::jsonb));
exception when unique_violation then
  raise exception 'One of those accession numbers is already used';
end $$;

create or replace function public.set_copy_status(p_copy uuid, p_status text, p_condition text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard();
begin
  if p_status not in ('available', 'damaged', 'withdrawn', 'lost') then raise exception 'Unknown status'; end if;
  if exists (select 1 from public.library_loans where copy_id = p_copy and returned_at is null) then
    raise exception 'This copy is out on loan. Return it (or mark the loan lost) first.';
  end if;
  update public.library_copies set status = p_status, condition = coalesce(p_condition, condition) where id = p_copy and school_id = v;
end $$;

-- Catalogue with copy counts.
create or replace function public.library_catalogue(p_q text default null, p_category text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school(); q text := nullif(btrim(lower(coalesce(p_q, ''))), '');
begin
  if v is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'title') from (
      select jsonb_build_object('id', b.id, 'title', b.title, 'author', b.author, 'isbn', b.isbn, 'publisher', b.publisher, 'edition', b.edition,
             'subject', b.subject, 'level', b.level, 'category', b.category, 'shelf', b.shelf, 'price', b.price, 'notes', b.notes,
             'copies', count(c.id) filter (where c.status <> 'withdrawn'),
             'available', count(c.id) filter (where c.status = 'available'),
             'on_loan', count(c.id) filter (where c.status = 'on_loan'),
             'lost', count(c.id) filter (where c.status in ('lost', 'damaged'))) x
        from public.library_books b left join public.library_copies c on c.book_id = b.id
       where b.school_id = v and (p_category is null or b.category = p_category)
         and (q is null or lower(b.title) like '%' || q || '%' or lower(coalesce(b.author, '')) like '%' || q || '%'
              or lower(coalesce(b.subject, '')) like '%' || q || '%' or b.isbn = q
              or exists (select 1 from public.library_copies c2 where c2.book_id = b.id and lower(c2.accession_no) = q))
       group by b.id
       limit 500) y), '[]'::jsonb);
end $$;

create or replace function public.book_copies(p_book uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'accession_no', c.accession_no, 'status', c.status, 'condition', c.condition,
           'source', c.source, 'acquired_on', c.acquired_on,
           'loan', (select jsonb_build_object('id', l.id, 'borrower_name', l.borrower_name, 'class', l.class, 'adm_no', l.adm_no, 'due_on', l.due_on)
                      from public.library_loans l where l.copy_id = c.id and l.returned_at is null))
         order by c.accession_no), '[]'::jsonb)
    from public.library_copies c where c.book_id = p_book and c.school_id = public._staff_school();
$$;

-- Borrower lookup: student by admission number, or staff by TSC number.
create or replace function public._lib_borrower(p_school uuid, p_who text)
returns table (kind text, adm_no text, tsc text, name text, class text)
language sql stable security definer set search_path = public
as $$
  select 'student', s.adm_no, null::text, s.name, s.class from public.students s
   where s.school_id = p_school and upper(s.adm_no) = upper(btrim(p_who))
  union all
  select 'staff', null, t.tsc_number, t.name, null from public.teachers t
   where t.school_id = p_school and upper(t.tsc_number) = upper(btrim(p_who))
  limit 1;
$$;

create or replace function public.issue_book(p_accession text, p_borrower text, p_due date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard(); s public.library_settings; c public.library_copies; b public.library_books; w record; v_open int; v_due date; v_limit int;
begin
  s := public._lib_settings(v);
  select * into c from public.library_copies where school_id = v and upper(accession_no) = upper(btrim(p_accession)) for update;
  if c.id is null then raise exception 'No copy with accession number %', p_accession; end if;
  if c.status <> 'available' then raise exception 'Copy % is %', c.accession_no, replace(c.status, '_', ' '); end if;
  select * into b from public.library_books where id = c.book_id;
  select * into w from public._lib_borrower(v, p_borrower);
  if w.kind is null then raise exception 'No student or staff member with number %', p_borrower; end if;
  select count(*) into v_open from public.library_loans l where l.school_id = v and l.returned_at is null
     and ((w.kind = 'student' and l.adm_no = w.adm_no) or (w.kind = 'staff' and l.tsc_number = w.tsc));
  -- Class textbooks don't count towards the borrowing limit.
  v_limit := case when w.kind = 'student' then s.max_student_loans else s.max_staff_loans end;
  if b.category <> 'textbook' and v_open >= v_limit then
    raise exception '% already has % books out (limit %)', w.name, v_open, v_limit;
  end if;
  if s.block_if_overdue and exists (select 1 from public.library_loans l where l.school_id = v and l.returned_at is null and l.due_on < current_date
          and ((w.kind = 'student' and l.adm_no = w.adm_no) or (w.kind = 'staff' and l.tsc_number = w.tsc))) then
    raise exception '% has an overdue book. Return it first.', w.name;
  end if;
  v_due := coalesce(p_due, current_date + case when b.category = 'textbook' then s.textbook_days else s.loan_days end);
  insert into public.library_loans (school_id, copy_id, borrower_type, adm_no, tsc_number, borrower_name, class, due_on, issued_by, note)
  values (v, c.id, w.kind, w.adm_no, w.tsc, w.name, w.class, v_due, public._caller_name(), nullif(btrim(p_note), ''));
  update public.library_copies set status = 'on_loan' where id = c.id;
  return jsonb_build_object('title', b.title, 'accession_no', c.accession_no, 'borrower', w.name, 'class', w.class, 'due_on', v_due);
end $$;

-- Return (or lost). Late fine and lost / damaged cost can go on the fee account.
create or replace function public.return_book(p_accession text, p_condition text default 'good', p_lost boolean default false, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard(); s public.library_settings; c public.library_copies; l public.library_loans; b public.library_books;
        v_days int; v_fine numeric := 0; v_charge numeric := 0; v_status text := 'none'; v_term record; v_err text;
begin
  s := public._lib_settings(v);
  select * into c from public.library_copies where school_id = v and upper(accession_no) = upper(btrim(p_accession)) for update;
  if c.id is null then raise exception 'No copy with accession number %', p_accession; end if;
  select * into l from public.library_loans where copy_id = c.id and returned_at is null for update;
  if l.id is null then raise exception 'Copy % is not out on loan', c.accession_no; end if;
  select * into b from public.library_books where id = c.book_id;
  v_days := greatest(current_date - l.due_on, 0);
  if v_days > 0 and s.fine_per_day > 0 and l.borrower_type = 'student' then v_fine := least(v_days * s.fine_per_day, s.fine_cap); end if;
  if (p_lost or p_condition = 'damaged') and l.borrower_type = 'student' then v_charge := b.price; end if;
  if v_fine + v_charge > 0 then v_status := 'pending'; end if;
  if v_fine + v_charge > 0 and s.charge_to_fees and l.adm_no is not null then
    begin
      select * into v_term from public._current_term(v);
      perform public._apply_bill_change(v, l.adm_no, v_term.academic_year, v_term.term, v_fine + v_charge, 'charge',
        left(case when p_lost then 'Lost library book: ' when p_condition = 'damaged' then 'Damaged library book: ' else 'Library fine: ' end || b.title, 120), l.id);
      v_status := 'charged';
    exception when others then v_err := sqlerrm;
    end;
  end if;
  update public.library_loans set returned_at = now(), returned_by = public._caller_name(), return_condition = case when p_lost then 'lost' else p_condition end,
         lost = p_lost, fine = v_fine + v_charge, fine_status = v_status, note = coalesce(nullif(btrim(p_note), ''), note)
   where id = l.id;
  update public.library_copies set status = case when p_lost then 'lost' when p_condition = 'damaged' then 'damaged' else 'available' end,
         condition = case when p_condition in ('new', 'good', 'fair', 'poor') then p_condition else condition end
   where id = c.id;
  if l.adm_no is not null and v_fine + v_charge > 0 then
    perform public._notify(v, 'student', l.adm_no, 'Library charge',
      format('%s: %s for "%s"%s.', l.borrower_name, public._fmt_kes(v_fine + v_charge),
             b.title, case when v_status = 'charged' then ' (added to the fee account)' else ' (please pay at the library)' end), 'Library');
  end if;
  return jsonb_build_object('title', b.title, 'borrower', l.borrower_name, 'days_late', v_days, 'fine', v_fine, 'charge', v_charge,
                            'fine_status', v_status, 'charge_error', v_err);
end $$;

create or replace function public.renew_loan(p_loan uuid, p_days int default null)
returns date language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard(); s public.library_settings; v_due date;
begin
  s := public._lib_settings(v);
  update public.library_loans set due_on = greatest(due_on, current_date) + coalesce(p_days, s.loan_days), renewals = renewals + 1
   where id = p_loan and school_id = v and returned_at is null returning due_on into v_due;
  if v_due is null then raise exception 'Loan not found or already returned'; end if;
  return v_due;
end $$;

create or replace function public.settle_fine(p_loan uuid, p_action text)
returns void language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard();
begin
  if p_action not in ('paid', 'waived') then raise exception 'Unknown action'; end if;
  update public.library_loans set fine_status = p_action where id = p_loan and school_id = v and fine_status = 'pending';
end $$;

-- Hand out a textbook to a whole class: one available copy per student who doesn't already hold this title.
create or replace function public.issue_class_set(p_book uuid, p_class text, p_due date default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._lib_guard(); s public.library_settings; st record; c public.library_copies; v_n int := 0; v_short int := 0; v_due date; b public.library_books;
begin
  s := public._lib_settings(v);
  select * into b from public.library_books where id = p_book and school_id = v;
  if b.id is null then raise exception 'Book not found'; end if;
  v_due := coalesce(p_due, current_date + s.textbook_days);
  for st in select adm_no, name, class from public.students
             where school_id = v and upper(btrim(class)) = upper(btrim(p_class))
               and not exists (select 1 from public.library_loans l join public.library_copies c2 on c2.id = l.copy_id
                                where l.adm_no = students.adm_no and l.returned_at is null and c2.book_id = p_book)
             order by name loop
    select * into c from public.library_copies where book_id = p_book and status = 'available' order by accession_no limit 1 for update skip locked;
    if c.id is null then v_short := v_short + 1; continue; end if;
    insert into public.library_loans (school_id, copy_id, borrower_type, adm_no, borrower_name, class, due_on, issued_by, note)
    values (v, c.id, 'student', st.adm_no, st.name, st.class, v_due, public._caller_name(), 'Class set');
    update public.library_copies set status = 'on_loan' where id = c.id;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('issued', v_n, 'short', v_short, 'due_on', v_due,
    'list', (select coalesce(jsonb_agg(jsonb_build_object('name', l.borrower_name, 'adm_no', l.adm_no, 'accession_no', c3.accession_no) order by l.borrower_name), '[]'::jsonb)
               from public.library_loans l join public.library_copies c3 on c3.id = l.copy_id
              where c3.book_id = p_book and l.returned_at is null and upper(btrim(l.class)) = upper(btrim(p_class))));
end $$;

-- Dashboard: counts, overdue, popular titles, textbook ratio by class.
create or replace function public.library_dashboard()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._staff_school();
begin
  if v is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'can_manage', public.can_manage_library(),
    'settings', to_jsonb(public._lib_settings(v)),
    'titles', (select count(*) from public.library_books where school_id = v),
    'copies', (select count(*) from public.library_copies where school_id = v and status <> 'withdrawn'),
    'on_loan', (select count(*) from public.library_loans where school_id = v and returned_at is null),
    'overdue_count', (select count(*) from public.library_loans where school_id = v and returned_at is null and due_on < current_date),
    'lost', (select count(*) from public.library_copies where school_id = v and status in ('lost', 'damaged')),
    'fines_pending', (select coalesce(sum(fine), 0) from public.library_loans where school_id = v and fine_status = 'pending'),
    'issued_today', (select count(*) from public.library_loans where school_id = v and issued_at::date = current_date),
    'returned_today', (select count(*) from public.library_loans where school_id = v and returned_at::date = current_date),
    'overdue', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'borrower_name', l.borrower_name, 'class', l.class, 'adm_no', l.adm_no,
               'tsc_number', l.tsc_number, 'title', b.title, 'accession_no', c.accession_no, 'due_on', l.due_on, 'days', current_date - l.due_on) order by l.due_on)
          from public.library_loans l join public.library_copies c on c.id = l.copy_id join public.library_books b on b.id = c.book_id
         where l.school_id = v and l.returned_at is null and l.due_on < current_date), '[]'::jsonb),
    'fines', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'borrower_name', l.borrower_name, 'class', l.class, 'title', b.title,
               'fine', l.fine, 'lost', l.lost, 'returned_at', l.returned_at) order by l.returned_at desc)
          from public.library_loans l join public.library_copies c on c.id = l.copy_id join public.library_books b on b.id = c.book_id
         where l.school_id = v and l.fine_status = 'pending'), '[]'::jsonb),
    'popular', coalesce((select jsonb_agg(x) from (select jsonb_build_object('title', b.title, 'loans', count(*)) x
          from public.library_loans l join public.library_copies c on c.id = l.copy_id join public.library_books b on b.id = c.book_id
         where l.school_id = v and l.issued_at > now() - interval '90 days' and b.category <> 'textbook'
         group by b.title order by count(*) desc limit 10) y), '[]'::jsonb),
    'textbooks', coalesce((select jsonb_agg(jsonb_build_object('class', class, 'students', n, 'books_out', k,
               'per_student', round(k::numeric / nullif(n, 0), 1)) order by class)
          from (select s.class, count(distinct s.adm_no) n,
                       (select count(*) from public.library_loans l join public.library_copies c on c.id = l.copy_id join public.library_books b on b.id = c.book_id
                         where l.school_id = v and l.returned_at is null and b.category = 'textbook' and l.class = s.class) k
                  from public.students s where s.school_id = v and s.class is not null group by s.class) z), '[]'::jsonb));
end $$;

-- What a student / staff member has out (staff view), or the family's own (parent view).
create or replace function public.borrower_loans(p_who text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v uuid; v_adm text; w record;
begin
  if p_who is null then
    v_adm := public._caller_adm_no();
    if v_adm is null then raise exception 'Not allowed' using errcode = '42501'; end if;
    select school_id into v from public.students where adm_no = v_adm;
    select 'student' kind, v_adm adm_no, null::text tsc into w;
  else
    v := public._staff_school();
    if v is null then raise exception 'Not allowed' using errcode = '42501'; end if;
    select * into w from public._lib_borrower(v, p_who);
    if w.kind is null then raise exception 'No student or staff member with number %', p_who; end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', b.title, 'author', b.author, 'accession_no', c.accession_no,
           'issued_at', l.issued_at, 'due_on', l.due_on, 'returned_at', l.returned_at, 'fine', l.fine, 'fine_status', l.fine_status,
           'lost', l.lost, 'overdue', l.returned_at is null and l.due_on < current_date, 'borrower_name', l.borrower_name, 'class', l.class)
         order by (l.returned_at is null) desc, l.issued_at desc)
      from public.library_loans l join public.library_copies c on c.id = l.copy_id join public.library_books b on b.id = c.book_id
     where l.school_id = v and ((w.kind = 'student' and l.adm_no = w.adm_no) or (w.kind = 'staff' and l.tsc_number = w.tsc))
       and (l.returned_at is null or l.issued_at > now() - interval '1 year')), '[]'::jsonb);
end $$;

-- Daily: remind families of overdue books (once every 3 days per loan).
create or replace function public._library_reminders()
returns int language plpgsql security definer set search_path = public
as $$
declare r record; v_n int := 0;
begin
  for r in select l.id, l.school_id, l.adm_no, l.borrower_name, l.due_on, b.title
             from public.library_loans l join public.library_copies c on c.id = l.copy_id join public.library_books b on b.id = c.book_id
             join public.library_settings s on s.school_id = l.school_id and s.overdue_reminders
            where l.returned_at is null and l.due_on < current_date and l.adm_no is not null
              and (l.last_reminded is null or l.last_reminded <= current_date - 3) loop
    perform public._notify(r.school_id, 'student', r.adm_no, 'Library book overdue',
      format('%s has not returned "%s" (due %s). Please return it to the library.', r.borrower_name, r.title, to_char(r.due_on, 'Dy DD Mon')), 'Library');
    update public.library_loans set last_reminded = current_date where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ═══════════════════════════════════════ STORES FUNCTIONS ═══════════════════════════════════════
create or replace function public._store_guard()
returns uuid language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school();
begin
  if v is null or not public.can_manage_stores() then raise exception 'Only the Storekeeper, Bursar or school leaders can do this' using errcode = '42501'; end if;
  return v;
end $$;

create or replace function public.save_store_item(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard(); v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'Enter the item name'; end if;
  if v_id is null then
    insert into public.store_items (school_id, name) values (v, btrim(p ->> 'name')) returning id into v_id;
  end if;
  update public.store_items set name = btrim(p ->> 'name'), code = nullif(btrim(p ->> 'code'), ''),
    category = coalesce(nullif(p ->> 'category', ''), 'other'), unit = coalesce(nullif(btrim(p ->> 'unit'), ''), 'pcs'),
    reorder_level = coalesce(nullif(p ->> 'reorder_level', '')::numeric, 0), location = nullif(btrim(p ->> 'location'), ''),
    active = coalesce((p ->> 'active')::boolean, true)
   where id = v_id and school_id = v;
  if not found then raise exception 'Item not found'; end if;
  return v_id;
end $$;

create or replace function public.save_supplier(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard(); v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'Enter the supplier name'; end if;
  if v_id is null then insert into public.store_suppliers (school_id, name) values (v, btrim(p ->> 'name')) returning id into v_id; end if;
  update public.store_suppliers set name = btrim(p ->> 'name'), phone = public._norm_phone(p ->> 'phone'), email = nullif(btrim(p ->> 'email'), ''),
    kra_pin = nullif(upper(btrim(p ->> 'kra_pin')), ''), supplies = nullif(btrim(p ->> 'supplies'), ''), active = coalesce((p ->> 'active')::boolean, true)
   where id = v_id and school_id = v;
  return v_id;
end $$;

-- One stock movement. Receipts update the weighted average cost; issues are costed at it.
create or replace function public._store_move(p_school uuid, p_item uuid, p_kind text, p_qty numeric, p_unit_cost numeric,
  p_supplier uuid, p_ref text, p_dept text, p_person text, p_reason text, p_request uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare i public.store_items; v_signed numeric; v_after numeric; v_cost numeric;
begin
  select * into i from public.store_items where id = p_item and school_id = p_school for update;
  if i.id is null then raise exception 'Item not found'; end if;
  if p_qty is null or (p_kind <> 'adjust' and p_qty <= 0) then raise exception 'Enter a quantity for %', i.name; end if;
  v_signed := case p_kind when 'receive' then p_qty when 'return' then p_qty when 'adjust' then p_qty else -p_qty end;
  v_after := i.qty + v_signed;
  if v_after < 0 then raise exception 'Only % % of % in stock', trim(to_char(i.qty, 'FM999999990.##')), i.unit, i.name; end if;
  v_cost := case when p_kind = 'receive' then coalesce(p_unit_cost, i.avg_cost) else i.avg_cost end;
  update public.store_items set qty = v_after,
    avg_cost = case when p_kind = 'receive' and v_after > 0
                    then round(((greatest(i.qty, 0) * i.avg_cost) + (p_qty * coalesce(p_unit_cost, i.avg_cost))) / v_after, 4) else avg_cost end
   where id = i.id;
  insert into public.store_moves (school_id, item_id, kind, qty, qty_after, unit_cost, total_cost, supplier_id, reference, department, person, reason, request_id, by_name, created_by)
  values (p_school, i.id, p_kind, v_signed, v_after, v_cost, round(abs(v_signed) * v_cost, 2), p_supplier, nullif(btrim(p_ref), ''),
          nullif(btrim(p_dept), ''), nullif(btrim(p_person), ''), nullif(btrim(p_reason), ''), p_request, public._caller_name(), auth.uid());
  return jsonb_build_object('item', i.name, 'qty_after', v_after, 'unit', i.unit, 'low', v_after <= i.reorder_level and i.reorder_level > 0);
end $$;

-- Receive a delivery: p_lines [{item_id, qty, unit_cost}]
create or replace function public.receive_stock(p_lines jsonb, p_supplier uuid default null, p_ref text default null, p_person text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard(); l jsonb; v_total numeric := 0; v_n int := 0;
begin
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    perform public._store_move(v, (l ->> 'item_id')::uuid, 'receive', (l ->> 'qty')::numeric, nullif(l ->> 'unit_cost', '')::numeric,
                               p_supplier, p_ref, null, p_person, null, null);
    v_total := v_total + coalesce((l ->> 'qty')::numeric * nullif(l ->> 'unit_cost', '')::numeric, 0);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Add at least one item'; end if;
  return jsonb_build_object('lines', v_n, 'total', v_total);
end $$;

-- Issue out of the store: p_lines [{item_id, qty}]
create or replace function public.issue_stock(p_lines jsonb, p_department text, p_person text default null, p_reason text default null, p_request uuid default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard(); l jsonb; v_n int := 0; v_low jsonb := '[]'::jsonb; r jsonb;
begin
  if coalesce(btrim(p_department), '') = '' then raise exception 'Who is it for? (department, class or person)'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if coalesce((l ->> 'qty')::numeric, 0) <= 0 then continue; end if;
    r := public._store_move(v, (l ->> 'item_id')::uuid, 'issue', (l ->> 'qty')::numeric, null, null, null, p_department, p_person, p_reason, p_request);
    if (r ->> 'low')::boolean then v_low := v_low || jsonb_build_array(r ->> 'item'); end if;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Add at least one item'; end if;
  return jsonb_build_object('lines', v_n, 'low', v_low);
end $$;

create or replace function public.adjust_stock(p_item uuid, p_kind text, p_qty numeric, p_reason text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard();
begin
  if p_kind not in ('return', 'write_off', 'adjust') then raise exception 'Unknown adjustment'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason'; end if;
  return public._store_move(v, p_item, p_kind, p_qty, null, null, null, null, null, p_reason, null);
end $$;

-- Stock take: p_counts [{item_id, counted}] → one adjustment per difference.
create or replace function public.stock_take(p_counts jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard(); l jsonb; i public.store_items; v_diff numeric; v_rows jsonb := '[]'::jsonb; v_value numeric := 0;
begin
  for l in select * from jsonb_array_elements(coalesce(p_counts, '[]'::jsonb)) loop
    if nullif(l ->> 'counted', '') is null then continue; end if;
    select * into i from public.store_items where id = (l ->> 'item_id')::uuid and school_id = v;
    if i.id is null then continue; end if;
    v_diff := (l ->> 'counted')::numeric - i.qty;
    if v_diff <> 0 then
      perform public._store_move(v, i.id, 'adjust', v_diff, null, null, null, null, null, coalesce('Stock take: ' || nullif(btrim(p_note), ''), 'Stock take'), null);
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('item', i.name, 'unit', i.unit, 'system', i.qty, 'counted', (l ->> 'counted')::numeric,
                                                              'difference', v_diff, 'value', round(v_diff * i.avg_cost, 2)));
      v_value := v_value + v_diff * i.avg_cost;
    end if;
  end loop;
  return jsonb_build_object('differences', v_rows, 'value', round(v_value, 2));
end $$;

-- Requisitions: any staff member asks; the store approves and issues.
create or replace function public.request_stock(p_department text, p_items jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v uuid := public._staff_school(); v_id uuid;
begin
  if v is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(btrim(p_department), '') = '' then raise exception 'Which department or class is it for?'; end if;
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then raise exception 'Add at least one item'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) x
              where not exists (select 1 from public.store_items i where i.id = (x ->> 'item_id')::uuid and i.school_id = v)
                 or coalesce((x ->> 'qty')::numeric, 0) <= 0) then
    raise exception 'Check the items and quantities';
  end if;
  insert into public.store_requests (school_id, department, items, note, requested_by, requested_by_name)
  values (v, btrim(p_department), p_items, nullif(btrim(p_note), ''), auth.uid(), public._caller_name()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.decide_stock_request(p_id uuid, p_action text, p_note text default null, p_items jsonb default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v uuid; r public.store_requests; v_res jsonb;
begin
  v := public._staff_school();
  select * into r from public.store_requests where id = p_id and school_id = v for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if p_action = 'cancel' then
    if r.requested_by is distinct from auth.uid() and not public.can_manage_stores() then raise exception 'Not allowed' using errcode = '42501'; end if;
    if r.status not in ('requested', 'approved') then raise exception 'Too late to cancel'; end if;
    update public.store_requests set status = 'cancelled', decided_at = now() where id = p_id;
    return jsonb_build_object('status', 'cancelled');
  end if;
  perform public._store_guard();
  if p_action = 'reject' then
    if r.status not in ('requested', 'approved') then raise exception 'Already %', r.status; end if;
    update public.store_requests set status = 'rejected', decided_by_name = public._caller_name(), decision_note = nullif(btrim(p_note), ''), decided_at = now() where id = p_id;
    return jsonb_build_object('status', 'rejected');
  elsif p_action = 'approve' then
    if r.status <> 'requested' then raise exception 'Already %', r.status; end if;
    update public.store_requests set status = 'approved', decided_by_name = public._caller_name(), decision_note = nullif(btrim(p_note), ''), decided_at = now(),
           items = coalesce(p_items, items) where id = p_id;
    return jsonb_build_object('status', 'approved');
  elsif p_action = 'issue' then
    if r.status not in ('requested', 'approved') then raise exception 'Already %', r.status; end if;
    v_res := public.issue_stock(coalesce(p_items, r.items), r.department, r.requested_by_name, 'Requisition' || coalesce(': ' || r.note, ''), r.id);
    update public.store_requests set status = 'issued', items = coalesce(p_items, items), issued_at = now(),
           decided_by_name = coalesce(decided_by_name, public._caller_name()), decided_at = coalesce(decided_at, now()) where id = p_id;
    return v_res || jsonb_build_object('status', 'issued');
  end if;
  raise exception 'Unknown action';
end $$;

create or replace function public.save_asset(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v uuid := public._store_guard(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_tag text := upper(btrim(coalesce(p ->> 'tag', ''))); v_n int;
begin
  if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'Enter the asset name'; end if;
  if v_tag = '' then
    perform pg_advisory_xact_lock(hashtext('asset:' || v));
    select coalesce(max(substring(tag from '^AST(\d+)$')::int), 0) + 1 into v_n from public.school_assets where school_id = v;
    v_tag := 'AST' || lpad(v_n::text, 5, '0');
  end if;
  if v_id is null then
    insert into public.school_assets (school_id, tag, name) values (v, v_tag, btrim(p ->> 'name')) returning id into v_id;
  end if;
  update public.school_assets set tag = v_tag, name = btrim(p ->> 'name'), category = coalesce(nullif(p ->> 'category', ''), 'other'),
    location = nullif(btrim(p ->> 'location'), ''), assigned_to = nullif(btrim(p ->> 'assigned_to'), ''),
    condition = coalesce(nullif(p ->> 'condition', ''), 'good'), status = coalesce(nullif(p ->> 'status', ''), 'in_use'),
    serial_no = nullif(btrim(p ->> 'serial_no'), ''), purchase_date = nullif(p ->> 'purchase_date', '')::date,
    cost = coalesce(nullif(p ->> 'cost', '')::numeric, 0), supplier_id = nullif(p ->> 'supplier_id', '')::uuid,
    notes = nullif(btrim(p ->> 'notes'), ''), last_checked = coalesce(nullif(p ->> 'last_checked', '')::date, last_checked)
   where id = v_id and school_id = v;
  return v_id;
exception when unique_violation then raise exception 'Asset tag % is already used', v_tag;
end $$;

create or replace function public.stores_dashboard()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school();
begin
  if v is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'can_manage', public.can_manage_stores(),
    'items', (select count(*) from public.store_items where school_id = v and active),
    'value', (select round(coalesce(sum(qty * avg_cost), 0)) from public.store_items where school_id = v and active),
    'low', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'qty', qty, 'unit', unit, 'reorder_level', reorder_level) order by qty / nullif(reorder_level, 0))
                       from public.store_items where school_id = v and active and reorder_level > 0 and qty <= reorder_level), '[]'::jsonb),
    'requests', (select count(*) from public.store_requests where school_id = v and status in ('requested', 'approved')),
    'issued_month', (select round(coalesce(sum(total_cost), 0)) from public.store_moves where school_id = v and kind = 'issue'
                      and date_trunc('month', created_at) = date_trunc('month', now())),
    'received_month', (select round(coalesce(sum(total_cost), 0)) from public.store_moves where school_id = v and kind = 'receive'
                        and date_trunc('month', created_at) = date_trunc('month', now())),
    'assets', (select count(*) from public.school_assets where school_id = v and status <> 'disposed'),
    'assets_value', (select round(coalesce(sum(cost), 0)) from public.school_assets where school_id = v and status <> 'disposed'),
    'assets_attention', (select count(*) from public.school_assets where school_id = v and (status in ('repair', 'lost') or condition = 'broken')));
end $$;

-- Reports: { title, columns, rows }
create or replace function public.stores_report(p_kind text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school(); v_rows jsonb; v_cols jsonb; v_title text;
begin
  if v is null or not (public.can_manage_stores() or public.can_approve_finance()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_kind = 'valuation' then
    v_title := 'Stock valuation';
    v_cols := '["Item","Category","In stock","Unit","Avg cost","Value"]';
    select coalesce(jsonb_agg(jsonb_build_array(name, category, qty, unit, round(avg_cost, 2), round(qty * avg_cost, 2)) order by category, name), '[]') into v_rows
      from public.store_items where school_id = v and active;
  elsif p_kind = 'consumption' then
    v_title := 'Consumption by department';
    v_cols := '["Department","Item","Quantity","Unit","Cost"]';
    select coalesce(jsonb_agg(jsonb_build_array(d, n, q, u, c) order by d, c desc), '[]') into v_rows from (
      select coalesce(m.department, '—') d, i.name n, -sum(m.qty) q, i.unit u, round(sum(m.total_cost), 2) c
        from public.store_moves m join public.store_items i on i.id = m.item_id
       where m.school_id = v and m.kind = 'issue' and m.created_at::date between p_from and p_to group by 1, 2, 4) x;
  elsif p_kind = 'category' then
    v_title := 'Spending by category';
    v_cols := '["Category","Received (cost)","Issued (cost)","Written off"]';
    select coalesce(jsonb_agg(jsonb_build_array(cat, rc, ic, wo) order by ic desc), '[]') into v_rows from (
      select i.category cat, round(coalesce(sum(m.total_cost) filter (where m.kind = 'receive'), 0), 2) rc,
             round(coalesce(sum(m.total_cost) filter (where m.kind = 'issue'), 0), 2) ic,
             round(coalesce(sum(m.total_cost) filter (where m.kind = 'write_off'), 0), 2) wo
        from public.store_moves m join public.store_items i on i.id = m.item_id
       where m.school_id = v and m.created_at::date between p_from and p_to group by 1) x;
  elsif p_kind = 'deliveries' then
    v_title := 'Deliveries received';
    v_cols := '["Date","Supplier","Reference","Item","Quantity","Unit cost","Total"]';
    select coalesce(jsonb_agg(jsonb_build_array(to_char(m.created_at at time zone 'Africa/Nairobi', 'YYYY-MM-DD'), coalesce(s.name, '—'), coalesce(m.reference, ''),
             i.name, m.qty, m.unit_cost, m.total_cost) order by m.created_at desc), '[]') into v_rows
      from public.store_moves m join public.store_items i on i.id = m.item_id left join public.store_suppliers s on s.id = m.supplier_id
     where m.school_id = v and m.kind = 'receive' and m.created_at::date between p_from and p_to;
  elsif p_kind = 'movements' then
    v_title := 'All stock movements';
    v_cols := '["Date","Item","Type","Quantity","Balance","To / from","By","Reason"]';
    select coalesce(jsonb_agg(jsonb_build_array(to_char(m.created_at at time zone 'Africa/Nairobi', 'YYYY-MM-DD HH24:MI'), i.name, m.kind, m.qty, m.qty_after,
             coalesce(m.department, s.name, m.person, ''), coalesce(m.by_name, ''), coalesce(m.reason, m.reference, '')) order by m.created_at desc), '[]') into v_rows
      from public.store_moves m join public.store_items i on i.id = m.item_id left join public.store_suppliers s on s.id = m.supplier_id
     where m.school_id = v and m.created_at::date between p_from and p_to;
  elsif p_kind = 'assets' then
    v_title := 'Asset register';
    v_cols := '["Tag","Asset","Category","Location","Assigned to","Condition","Status","Bought","Cost"]';
    select coalesce(jsonb_agg(jsonb_build_array(tag, name, category, coalesce(location, ''), coalesce(assigned_to, ''), condition, status,
             coalesce(purchase_date::text, ''), cost) order by tag), '[]') into v_rows
      from public.school_assets where school_id = v;
  else
    raise exception 'Unknown report';
  end if;
  return jsonb_build_object('title', v_title, 'columns', v_cols, 'rows', v_rows);
end $$;

-- staff_tools: library + stores -----------------------------------------------------------------------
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
    'can_manage_library', public.can_manage_library(),
    'can_manage_stores', public.can_manage_stores(),
    'has_bus_duty', exists (select 1 from public.trips tr
                             where tr.school_id = v_school and tr.trip_date = (now() at time zone public._school_tz(v_school))::date
                               and tr.status <> 'cancelled' and public._can_mark_trip(tr.id)),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

-- Daily overdue-book reminders (07:00 Nairobi) if scheduled jobs are on.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'library-reminders';
    perform cron.schedule('library-reminders', '0 4 * * *', 'select public._library_reminders()');
  end if;
end $$;

-- Grants ------------------------------------------------------------------------------------------------
revoke all on function public._lib_settings(uuid) from public, anon, authenticated;
revoke all on function public._lib_next_accessions(uuid, int) from public, anon, authenticated;
revoke all on function public._lib_borrower(uuid, text) from public, anon, authenticated;
revoke all on function public._library_reminders() from public, anon, authenticated;
revoke all on function public._store_move(uuid, uuid, text, numeric, numeric, uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public._library_reminders() to service_role;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('add_school_admin', 'can_manage_library', 'can_manage_stores', '_lib_guard', 'save_library_settings', 'save_book',
                                'set_copy_status', 'library_catalogue', 'book_copies', 'issue_book', 'return_book', 'renew_loan', 'settle_fine',
                                'issue_class_set', 'library_dashboard', 'borrower_loans', '_store_guard', 'save_store_item', 'save_supplier',
                                'receive_stock', 'issue_stock', 'adjust_stock', 'stock_take', 'request_stock', 'decide_stock_request', 'save_asset',
                                'stores_dashboard', 'stores_report', 'staff_tools') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
