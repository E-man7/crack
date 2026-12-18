-- School groups: one owner, several branches (campuses), run from a head office.
-- Run after 20261218000009_fees_reminders_families.sql. Safe to run twice.
--
--   • Group record with branch codes, towns and short names
--   • Group roles (Group Director / Bursar / Academic / Auditor) and staff shared across branches
--   • Fix: an office admin who opens another campus no longer picks up that campus's same-ID admin roles
--   • Group reports, head-office approvals (big expenses, payroll)
--   • Group setup: per area the branch decides, the group gives defaults, or the group decides (branches locked)
--   • Copy setup to a new branch; student transfers with their fee balance
--   • One group paybill (payments routed to the right branch) or each branch its own
--   • Admission numbers per branch or one group sequence; one group admission link with a branch picker
--   • Group name on receipts, invoices and other documents

-- ═════════════════════════════════════ PART A: TABLES ═════════════════════════════════════
create table if not exists public.school_groups (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  short_code      text,
  owner           uuid references auth.users(id) on delete set null,
  head_school     uuid not null references public.schools(id) on delete cascade,   -- head office: the template branch
  logo_url        text,
  motto           text,
  show_on_docs    boolean not null default true,
  policies        jsonb not null default '{}'::jsonb,   -- {area: branch|default|group}
  approvals       jsonb not null default '{}'::jsonb,   -- {expense_over: number|null, payroll: bool}
  fee_collection  text not null default 'branch' check (fee_collection in ('branch', 'group')),
  collect_school  uuid references public.schools(id) on delete set null,
  adm_numbering   text not null default 'branch' check (adm_numbering in ('branch', 'group')),
  adm_prefix      text not null default '' check (adm_prefix ~ '^[A-Z/-]{0,10}$'),
  adm_digits      int not null default 4 check (adm_digits between 1 and 8),
  admission_code  text unique,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists school_groups_owner_uq on public.school_groups (owner) where owner is not null;

create table if not exists public.school_group_members (
  school_id  uuid primary key references public.schools(id) on delete cascade,   -- a school is in one group at most
  group_id   uuid not null references public.school_groups(id) on delete cascade,
  code       text check (code is null or code ~ '^[A-Z0-9]{1,6}$'),
  short_name text,
  town       text,
  joined_at  timestamptz not null default now()
);
create index if not exists school_group_members_group_idx on public.school_group_members (group_id);
create unique index if not exists school_group_members_code_uq on public.school_group_members (group_id, code) where code is not null;

create table if not exists public.group_staff (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid not null references public.school_groups(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null check (role in ('Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor',
                                              'School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Bursar',
                                              'Accounts Clerk', 'Academic Dean', 'Secretary')),
  branches      uuid[],                 -- null = every branch
  added_by_name text,
  created_at    timestamptz not null default now(),
  unique (group_id, user_id, role)
);
create index if not exists group_staff_user_idx on public.group_staff (user_id);

create table if not exists public.group_transfers (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid references public.school_groups(id) on delete set null,
  adm_no       text not null,
  name         text,
  from_school  uuid references public.schools(id) on delete set null,
  to_school    uuid references public.schools(id) on delete set null,
  from_class   text,
  to_class     text,
  balance      numeric,      -- fee balance when moved (it moves with the student)
  money_moved  numeric,      -- money received at the old branch, carried across
  reason       text,
  by_name      text,
  created_at   timestamptz not null default now()
);
create index if not exists group_transfers_group_idx on public.group_transfers (group_id, created_at desc);

alter table public.campus_access add column if not exists via_group uuid references public.school_groups(id) on delete cascade;

alter table public.expenses add column if not exists group_status text check (group_status in ('waiting', 'approved', 'rejected'));
alter table public.expenses add column if not exists branch_approved_by_name text;
alter table public.expenses add column if not exists group_decided_by_name text;
alter table public.expenses add column if not exists group_decided_at timestamptz;
alter table public.payroll_runs add column if not exists group_status text check (group_status in ('waiting', 'approved', 'rejected'));
alter table public.payroll_runs add column if not exists branch_approved_by_name text;
alter table public.payroll_runs add column if not exists group_decided_by_name text;
alter table public.payroll_runs add column if not exists group_decided_at timestamptz;
alter table public.payroll_runs add column if not exists group_note text;

alter table public.school_groups enable row level security;
alter table public.school_group_members enable row level security;
alter table public.group_staff enable row level security;
alter table public.group_transfers enable row level security;
revoke all on public.school_groups, public.school_group_members, public.group_staff, public.group_transfers from anon, authenticated;
-- Everything is read and changed through the functions below.

-- ═════════════════════════════════════ PART B: WHO IS WHO ═════════════════════════════════════
create or replace function public._group_branch_role(p_role text)
returns text language sql immutable
as $$
  select case p_role when 'Group Director' then 'School Director' when 'Group Bursar' then 'Bursar'
                     when 'Group Academic' then 'Academic Dean' when 'Group Auditor' then 'Auditor' else p_role end;
$$;

create or replace function public._role_rank(p_role text)
returns int language sql immutable
as $$
  select coalesce(array_position(array['Group Director', 'School Director', 'School Admin', 'Group Bursar', 'Principal',
                                       'Bursar', 'Deputy Principal', 'Group Academic', 'Academic Dean', 'Accounts Clerk',
                                       'Secretary', 'Group Auditor'], p_role), 99);
$$;

create or replace function public._school_group(p_school uuid)
returns uuid language sql stable security definer set search_path = public
as $$ select group_id from public.school_group_members where school_id = p_school $$;

-- Does the caller hold one of these group roles (whole group)? The owner holds them all.
create or replace function public._group_is(p_group uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = public
as $$
  select p_group is not null and auth.uid() is not null and (
    exists (select 1 from public.school_groups where id = p_group and owner = auth.uid())
    or exists (select 1 from public.group_staff where group_id = p_group and user_id = auth.uid()
                and branches is null and role = any (p_roles)));
$$;

-- The group the caller runs or works for at group level.
create or replace function public._my_group()
returns uuid language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select id from public.school_groups where owner = auth.uid() limit 1),
    (select group_id from public.group_staff where user_id = auth.uid() and role like 'Group %'
      order by public._role_rank(role) limit 1));
$$;

-- Director at a school: their own school, a campus grant, or a group role there.
create or replace function public._director_at(p_school uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select (p_school = public._home_school() and public._home_is_director())
      or exists (select 1 from public.campus_access where user_id = auth.uid() and school_id = p_school and lower(role) = 'school director')
      or exists (select 1 from public.group_staff gs join public.school_group_members m on m.group_id = gs.group_id
                  where gs.user_id = auth.uid() and m.school_id = p_school
                    and (gs.branches is null or p_school = any (gs.branches))
                    and public._group_branch_role(gs.role) = 'School Director');
$$;

-- Roles at the school that is open now.
--  • admin_roles rows count only at the staff member's own school. Office admins are matched by Admin ID,
--    and Admin IDs repeat between schools, so another campus's "A001" must not lend its roles.
--  • campus grants (other schools) and group roles count wherever they were given.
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
         or (u.role = 'admin' and a.admid = u.admid and a.school_id = public._home_school())))
  or exists (
    select 1 from public.campus_access ca
     where ca.user_id = auth.uid() and ca.school_id = public._staff_school()
       and ca.school_id is distinct from public._home_school()
       and ca.via_group is null
       and lower(ca.role) = any (select lower(r) from unnest(p_roles) r))
  or exists (
    select 1 from public.group_staff gs
      join public.school_group_members m on m.group_id = gs.group_id
     where gs.user_id = auth.uid() and m.school_id = public._staff_school()
       and (gs.branches is null or m.school_id = any (gs.branches))
       and lower(public._group_branch_role(gs.role)) = any (select lower(r) from unnest(p_roles) r));
$$;

-- Group staff get a campus grant at each branch they cover, so they can open (switch to) it.
create or replace function public._group_sync_access(p_group uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  delete from public.campus_access ca
   where ca.via_group = p_group
     and not exists (select 1 from public.group_staff gs
                       join public.school_group_members m on m.group_id = gs.group_id
                      where gs.group_id = p_group and gs.user_id = ca.user_id and m.school_id = ca.school_id
                        and (gs.branches is null or m.school_id = any (gs.branches)));
  insert into public.campus_access (user_id, school_id, role, via_group)
  select distinct on (gs.user_id, m.school_id) gs.user_id, m.school_id, public._group_branch_role(gs.role), p_group
    from public.group_staff gs
    join public.school_group_members m on m.group_id = gs.group_id
   where gs.group_id = p_group and (gs.branches is null or m.school_id = any (gs.branches))
   order by gs.user_id, m.school_id, public._role_rank(gs.role)
  on conflict (user_id, school_id) do update set role = excluded.role
   where public.campus_access.via_group = p_group;
end $$;

-- ═════════════════════════════════════ PART C: SETUP AREAS (copy, defaults, locks) ═════════════════════════════════════
create or replace function public._group_area_label(p_area text)
returns text language sql immutable
as $$
  select case p_area when 'fees' then 'fee items and the fee structure' when 'grading' then 'grading scales'
                     when 'calendar' then 'the term calendar' when 'messages' then 'message templates and alert settings'
                     when 'finance' then 'expense categories and receipt settings' when 'library' then 'library rules'
                     when 'payroll' then 'payroll rates' else p_area end;
$$;

-- Copy rows of one school's setup table to another.
--   p_match: columns that identify "the same row" (e.g. name). Empty = one settings row per school.
--   p_over:  also overwrite rows the branch already has.
--   p_only:  copy only these columns (settings tables with branch-specific fields).
create or replace function public._copy_rows(p_table text, p_src uuid, p_dst uuid, p_match text[], p_over boolean, p_only text[] default null)
returns int language plpgsql security definer set search_path = public
as $$
declare v_cols text[]; v_list text; v_sel text; v_set text; v_set_ex text; v_on text; n int := 0; m int := 0;
begin
  select array_agg(c.column_name::text order by c.ordinal_position) into v_cols
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = p_table and c.is_generated = 'NEVER' and c.is_identity = 'NO'
     and c.column_name::text not in ('id', 'school_id', 'created_at', 'updated_at', 'created_by', 'updated_by')
     and (p_only is null or c.column_name::text = any (p_only));
  if v_cols is null then return 0; end if;
  select string_agg(quote_ident(x), ', '), string_agg('s.' || quote_ident(x), ', ') into v_list, v_sel from unnest(v_cols) as t(x);
  select string_agg(quote_ident(x) || ' = s.' || quote_ident(x), ', '), string_agg(quote_ident(x) || ' = excluded.' || quote_ident(x), ', ')
    into v_set, v_set_ex
    from unnest(v_cols) as t(x) where x <> all (coalesce(p_match, '{}'::text[]));

  if coalesce(array_length(p_match, 1), 0) = 0 then
    if p_over and v_set_ex is not null then
      execute format('insert into public.%I (school_id, %s) select $2, %s from public.%I s where s.school_id = $1 on conflict (school_id) do update set %s',
                     p_table, v_list, v_sel, p_table, v_set_ex) using p_src, p_dst;
    else
      execute format('insert into public.%I (school_id, %s) select $2, %s from public.%I s where s.school_id = $1 on conflict (school_id) do nothing',
                     p_table, v_list, v_sel, p_table) using p_src, p_dst;
    end if;
    get diagnostics n = row_count;
    return n;
  end if;

  select string_agg(format('lower(d.%1$I::text) is not distinct from lower(s.%1$I::text)', x), ' and ') into v_on from unnest(p_match) as t(x);
  if p_over and v_set is not null then
    execute format('update public.%I d set %s from public.%I s where s.school_id = $1 and d.school_id = $2 and %s',
                   p_table, v_set, p_table, v_on) using p_src, p_dst;
    get diagnostics m = row_count;
  end if;
  execute format('insert into public.%I (school_id, %s) select $2, %s from public.%I s where s.school_id = $1 and not exists (select 1 from public.%I d where d.school_id = $2 and %s)',
                 p_table, v_list, v_sel, p_table, p_table, v_on) using p_src, p_dst;
  get diagnostics n = row_count;
  return n + m;
end $$;

-- Copy one setup area from one school to another. Returns rows added or changed.
create or replace function public._copy_area(p_area text, p_src uuid, p_dst uuid, p_over boolean)
returns int language plpgsql security definer set search_path = public
as $$
declare n int := 0; k int := 0;
begin
  if p_src is null or p_dst is null or p_src = p_dst then return 0; end if;
  perform set_config('school360.group_sync', 'on', true);
  if p_area = 'fees' then
    n := public._copy_rows('fee_items', p_src, p_dst, array['name'], p_over);
    insert into public.fee_structure (school_id, academic_year, term, class, fee_item_id, applies_to, amount)
    select p_dst, fs.academic_year, fs.term, fs.class, bi.id, fs.applies_to, fs.amount
      from public.fee_structure fs
      join public.fee_items hi on hi.id = fs.fee_item_id
      join public.fee_items bi on bi.school_id = p_dst and lower(bi.name) = lower(hi.name)
     where fs.school_id = p_src
    on conflict (school_id, academic_year, term, class, fee_item_id, applies_to)
    do update set amount = excluded.amount where p_over and public.fee_structure.amount is distinct from excluded.amount;
    get diagnostics k = row_count; n := n + k;
    if p_over then
      -- Same terms as head office: drop lines head office does not have.
      delete from public.fee_structure d
       using public.fee_items di
       where d.school_id = p_dst and di.id = d.fee_item_id
         and exists (select 1 from public.fee_structure s where s.school_id = p_src and s.academic_year = d.academic_year and s.term = d.term)
         and not exists (select 1 from public.fee_structure s join public.fee_items si on si.id = s.fee_item_id
                          where s.school_id = p_src and s.academic_year = d.academic_year and s.term = d.term and s.class = d.class
                            and s.applies_to = d.applies_to and lower(si.name) = lower(di.name));
      get diagnostics k = row_count; n := n + k;
    end if;
  elsif p_area = 'grading' then
    n := public._copy_rows('grading_scales', p_src, p_dst, array['name'], p_over);
  elsif p_area = 'calendar' then
    n := public._copy_rows('school_calendar', p_src, p_dst, array['term_name', 'academic_year'], p_over);
  elsif p_area = 'messages' then
    n := public._copy_rows('message_templates', p_src, p_dst, array['name'], p_over)
       + public._copy_rows('comm_settings', p_src, p_dst, '{}', p_over, array['attendance_alerts', 'alert_statuses', 'alert_channel',
           'alert_correction', 'chronic_threshold', 'chronic_days', 'results_channel', 'boarding_alert_parent']);
  elsif p_area = 'finance' then
    n := public._copy_rows('expense_categories', p_src, p_dst, array['name'], p_over)
       + public._copy_rows('finance_settings', p_src, p_dst, '{}', p_over, array['receipt_footer', 'auto_notify_receipts', 'sms_enabled',
           'clearance_threshold', 'invoice_due_days']);
  elsif p_area = 'library' then
    n := public._copy_rows('library_settings', p_src, p_dst, '{}', p_over);
  elsif p_area = 'payroll' then
    n := public._copy_rows('payroll_settings', p_src, p_dst, '{}', p_over, array['rates', 'pay_day', 'sms_payslips']);
  else
    raise exception 'Unknown setup area %', p_area;
  end if;
  perform set_config('school360.group_sync', 'off', true);
  return n;
end $$;

-- Head office → branches, for areas the group gives defaults for (add what is missing) or decides (make the same).
create or replace function public._group_push(p_group uuid, p_area text, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups; v_mode text; b record; n int := 0; v_err jsonb := '[]'::jsonb;
begin
  select * into g from public.school_groups where id = p_group;
  if not found then return jsonb_build_object('changed', 0); end if;
  v_mode := coalesce(g.policies ->> p_area, 'branch');
  if v_mode = 'branch' then return jsonb_build_object('changed', 0); end if;
  for b in select m.school_id, s.school_name from public.school_group_members m join public.schools s on s.id = m.school_id
            where m.group_id = p_group and m.school_id <> g.head_school and (p_branch is null or m.school_id = p_branch) loop
    begin
      n := n + public._copy_area(p_area, g.head_school, b.school_id, v_mode = 'group');
    exception when others then
      v_err := v_err || jsonb_build_object('branch', b.school_name, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('changed', n, 'errors', v_err);
end $$;

-- Branches cannot change an area the group decides. Head office (the template) and group pushes can.
create or replace function public._group_area_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_school uuid; g public.school_groups;
begin
  if auth.uid() is null or coalesce(current_setting('school360.group_sync', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then v_school := old.school_id; else v_school := new.school_id; end if;
  select gg.* into g from public.school_group_members m join public.school_groups gg on gg.id = m.group_id where m.school_id = v_school;
  if found and g.head_school <> v_school and coalesce(g.policies ->> tg_argv[0], 'branch') = 'group' then
    raise exception 'Head office (%) sets % for every branch. Ask them, or change it at %.', g.name, public._group_area_label(tg_argv[0]),
      (select school_name from public.schools where id = g.head_school) using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists group_lock on public.fee_items;
create trigger group_lock before insert or update or delete on public.fee_items for each row execute function public._group_area_guard('fees');
drop trigger if exists group_lock on public.fee_structure;
create trigger group_lock before insert or update or delete on public.fee_structure for each row execute function public._group_area_guard('fees');
drop trigger if exists group_lock on public.grading_scales;
create trigger group_lock before insert or update or delete on public.grading_scales for each row execute function public._group_area_guard('grading');
drop trigger if exists group_lock on public.school_calendar;
create trigger group_lock before insert or update or delete on public.school_calendar for each row execute function public._group_area_guard('calendar');
drop trigger if exists group_lock on public.message_templates;
create trigger group_lock before insert or update or delete on public.message_templates for each row execute function public._group_area_guard('messages');
-- Settings rows: a missing row is created on first use, so only edits are blocked.
drop trigger if exists group_lock on public.comm_settings;
create trigger group_lock before update on public.comm_settings for each row execute function public._group_area_guard('messages');
drop trigger if exists group_lock on public.library_settings;
create trigger group_lock before update on public.library_settings for each row execute function public._group_area_guard('library');
drop trigger if exists group_lock on public.payroll_settings;
create trigger group_lock before update of rates, pay_day, sms_payslips on public.payroll_settings for each row execute function public._group_area_guard('payroll');

-- ═════════════════════════════════════ PART D: SETTING UP A GROUP ═════════════════════════════════════
create or replace function public._group_guard(p_roles text[] default array['Group Director'])
returns public.school_groups language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups;
begin
  select * into g from public.school_groups where id = public._my_group();
  if not found then raise exception 'You are not part of a school group' using errcode = '42501'; end if;
  if not public._group_is(g.id, p_roles) then raise exception 'Only % can do this', array_to_string(p_roles, ' or ') using errcode = '42501'; end if;
  return g;
end $$;

create or replace function public.create_group(p_name text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_home uuid := public._home_school(); v_name text := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), ''); v_id uuid;
begin
  if not public._home_is_director() then raise exception 'Only a School Director can start a group' using errcode = '42501'; end if;
  if v_name is null or length(v_name) < 3 then raise exception 'Enter the group name'; end if;
  if public._my_group() is not null then raise exception 'You already run a group'; end if;
  if public._school_group(v_home) is not null then raise exception 'Your school is already in a group'; end if;
  insert into public.school_groups (name, owner, head_school, collect_school) values (v_name, auth.uid(), v_home, v_home) returning id into v_id;
  insert into public.school_group_members (school_id, group_id) values (v_home, v_id);
  -- Every campus the Director already runs becomes a branch.
  insert into public.school_group_members (school_id, group_id)
  select ca.school_id, v_id from public.campus_access ca
   where ca.user_id = auth.uid() and ca.via_group is null and lower(ca.role) = 'school director'
     and not exists (select 1 from public.school_group_members m where m.school_id = ca.school_id)
  on conflict do nothing;
  insert into public.group_staff (group_id, user_id, role, added_by_name) values (v_id, auth.uid(), 'Group Director', public._caller_name())
  on conflict do nothing;
  perform public._group_sync_access(v_id);
  return public.my_group();
end $$;

-- A new or linked campus joins the owner's group automatically; removing it leaves the group.
create or replace function public._campus_group_join()
returns trigger language plpgsql security definer set search_path = public
as $$
declare g uuid;
begin
  if tg_op = 'INSERT' then
    select id into g from public.school_groups where owner = new.user_id;
    if g is not null and lower(new.role) = 'school director'
       and not exists (select 1 from public.school_group_members where school_id = new.school_id) then
      insert into public.school_group_members (school_id, group_id) values (new.school_id, g) on conflict do nothing;
      perform public._group_sync_access(g);
      begin
        perform public._group_push(g, a, new.school_id) from unnest(array['fees', 'grading', 'calendar', 'messages', 'finance', 'library', 'payroll']) as t(a);
      exception when others then null;   -- a setup copy problem must not stop the campus being added
      end;
    end if;
    return new;
  end if;
  select id into g from public.school_groups where owner = old.user_id and head_school <> old.school_id;
  if g is not null and exists (select 1 from public.school_group_members where school_id = old.school_id and group_id = g) then
    delete from public.school_group_members where school_id = old.school_id and group_id = g;
    perform public._group_sync_access(g);
  end if;
  return old;
end $$;
drop trigger if exists campus_group_join on public.campus_access;
create trigger campus_group_join after insert on public.campus_access for each row when (new.via_group is null)
  execute function public._campus_group_join();
drop trigger if exists campus_group_leave on public.campus_access;
create trigger campus_group_leave after delete on public.campus_access for each row when (old.via_group is null)
  execute function public._campus_group_join();

create or replace function public.my_group()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups; v_id uuid := public._my_group();
begin
  if auth.uid() is null then return null; end if;
  if v_id is null then
    return jsonb_build_object('group', null,
      'can_create', public._home_is_director() and public._school_group(public._home_school()) is null,
      'campuses', (select count(*) from public.campus_access where user_id = auth.uid() and via_group is null and lower(role) = 'school director'));
  end if;
  select * into g from public.school_groups where id = v_id;
  return jsonb_build_object(
    'group', to_jsonb(g) - 'owner',
    'is_owner', g.owner = auth.uid(),
    'my_roles', coalesce((select jsonb_agg(role order by public._role_rank(role)) from public.group_staff where group_id = g.id and user_id = auth.uid()), '[]'::jsonb),
    'can_manage', public._group_is(g.id, array['Group Director']),
    'can_approve', public._group_is(g.id, array['Group Director', 'Group Bursar']),
    'can_report', public._group_is(g.id, array['Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor']),
    'open_school', public._staff_school(),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'school_id', s.id, 'name', s.school_name, 'code', m.code, 'short_name', m.short_name, 'town', m.town,
               'head', s.id = g.head_school, 'collects', s.id = g.collect_school,
               'students', (select count(*) from public.students st where st.school_id = s.id),
               'adm_prefix', (select adm_prefix from public.admission_settings a where a.school_id = s.id),
               'admissions_open', (select is_open from public.admission_settings a where a.school_id = s.id),
               'own_mpesa', exists (select 1 from public.school_mpesa_settings x where x.school_id = s.id),
               'can_open', exists (select 1 from public.campus_access ca where ca.user_id = auth.uid() and ca.school_id = s.id)
                           or s.id = public._home_school())
             order by s.id = g.head_school desc, coalesce(m.code, ''), s.school_name)
        from public.school_group_members m join public.schools s on s.id = m.school_id
       where m.group_id = g.id), '[]'::jsonb));
end $$;

create or replace function public.update_group(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(); v_old jsonb := g.policies; v_new jsonb; a text; v_res jsonb := '{}'::jsonb;
        v_coll uuid; v_over numeric;
begin
  if p ? 'name' and length(btrim(coalesce(p ->> 'name', ''))) < 3 then raise exception 'Enter the group name'; end if;
  if p ? 'policies' then
    if exists (select 1 from jsonb_each_text(p -> 'policies') e
                where e.key not in ('fees', 'grading', 'calendar', 'messages', 'finance', 'library', 'payroll')
                   or e.value not in ('branch', 'default', 'group')) then
      raise exception 'Unknown setup choice';
    end if;
    v_new := v_old || (p -> 'policies');
  else
    v_new := v_old;
  end if;
  if p ? 'collect_school' then
    v_coll := nullif(p ->> 'collect_school', '')::uuid;
    if v_coll is not null and not exists (select 1 from public.school_group_members where group_id = g.id and school_id = v_coll) then
      raise exception 'Choose one of the group''s branches to collect fees';
    end if;
  else
    v_coll := g.collect_school;
  end if;
  if coalesce(p ->> 'fee_collection', g.fee_collection) = 'group' and v_coll is null then
    raise exception 'Choose the branch whose paybill / bank accounts the whole group uses';
  end if;
  if (p ->> 'fee_collection') is distinct from null and (p ->> 'fee_collection') is distinct from g.fee_collection
     and not public._director_at(coalesce(v_coll, g.head_school)) then
    raise exception 'Only a School Director can change where fees are paid' using errcode = '42501';
  end if;
  if p ? 'approvals' then
    v_over := nullif(p -> 'approvals' ->> 'expense_over', '')::numeric;
    if v_over is not null and v_over < 0 then raise exception 'Enter a positive amount'; end if;
  end if;

  update public.school_groups set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    short_code = case when p ? 'short_code' then nullif(upper(btrim(p ->> 'short_code')), '') else short_code end,
    motto = case when p ? 'motto' then nullif(btrim(p ->> 'motto'), '') else motto end,
    logo_url = case when p ? 'logo_url' then nullif(btrim(p ->> 'logo_url'), '') else logo_url end,
    show_on_docs = coalesce((p ->> 'show_on_docs')::boolean, show_on_docs),
    policies = v_new,
    approvals = case when p ? 'approvals' then jsonb_build_object('expense_over', v_over,
                       'payroll', coalesce((p -> 'approvals' ->> 'payroll')::boolean, false)) else approvals end,
    fee_collection = coalesce(nullif(p ->> 'fee_collection', ''), fee_collection),
    collect_school = v_coll,
    adm_numbering = coalesce(nullif(p ->> 'adm_numbering', ''), adm_numbering),
    adm_prefix = case when p ? 'adm_prefix' then upper(btrim(coalesce(p ->> 'adm_prefix', ''))) else adm_prefix end,
    adm_digits = coalesce(nullif(p ->> 'adm_digits', '')::int, adm_digits),
    admission_code = case when not (p ? 'group_admissions') then admission_code
                          when (p ->> 'group_admissions')::boolean then coalesce(admission_code, upper(substr(md5(gen_random_uuid()::text), 1, 7)))
                          else null end,
    updated_at = now()
   where id = g.id;

  -- Areas newly given to the group: send head office's setup to the branches now.
  for a in select e.key from jsonb_each_text(v_new) e where e.value <> 'branch' and e.value is distinct from (v_old ->> e.key) loop
    v_res := v_res || jsonb_build_object(a, public._group_push(g.id, a));
  end loop;
  return public.my_group() || jsonb_build_object('pushed', v_res);
end $$;

-- Send head office's setup to the branches again (after head office changes it).
create or replace function public.group_push(p_area text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(); a text; v_res jsonb := '{}'::jsonb;
begin
  for a in select e.key from jsonb_each_text(g.policies) e where e.value <> 'branch' and (p_area is null or e.key = p_area) loop
    v_res := v_res || jsonb_build_object(a, public._group_push(g.id, a));
  end loop;
  return v_res;
end $$;

create or replace function public.group_set_branch(p_school uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(); v_code text; v_prefix text;
begin
  if not exists (select 1 from public.school_group_members where group_id = g.id and school_id = p_school) then
    raise exception 'That school is not in your group';
  end if;
  v_code := nullif(upper(regexp_replace(coalesce(p ->> 'code', ''), '[^A-Za-z0-9]', '', 'g')), '');
  if v_code is not null and length(v_code) > 6 then raise exception 'Branch code: up to 6 letters or numbers'; end if;
  update public.school_group_members set
    code = case when p ? 'code' then v_code else code end,
    short_name = case when p ? 'short_name' then nullif(btrim(p ->> 'short_name'), '') else short_name end,
    town = case when p ? 'town' then nullif(btrim(p ->> 'town'), '') else town end
   where school_id = p_school;
  if p ? 'adm_prefix' then
    v_prefix := upper(btrim(coalesce(p ->> 'adm_prefix', '')));
    if v_prefix !~ '^[A-Z/-]{0,10}$' then raise exception 'Admission prefix: letters only, e.g. KS or KS/'; end if;
    perform public._adm_settings(p_school);
    update public.admission_settings set adm_prefix = v_prefix, updated_at = now() where school_id = p_school;
  end if;
  return public.my_group();
end $$;

create or replace function public.group_remove_branch(p_school uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard();
begin
  if p_school = g.head_school then raise exception 'Head office cannot leave its own group'; end if;
  if p_school = g.collect_school and g.fee_collection = 'group' then raise exception 'This branch collects fees for the group. Choose another branch first.'; end if;
  delete from public.school_group_members where group_id = g.id and school_id = p_school;
  update public.group_staff set branches = array_remove(branches, p_school) where group_id = g.id and branches is not null;
  delete from public.group_staff where group_id = g.id and branches = '{}'::uuid[];
  perform public._group_sync_access(g.id);
  return public.my_group();
end $$;

-- ── Head office staff and staff shared across branches ──
create or replace function public._user_label(p_user uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('email', u.email, 'kind', u.role,
    'name', coalesce(
      (select t.name from public.teachers t where t.tsc_number = u.tsc_number and u.role = 'teacher' limit 1),
      (select a.name from public.admin_roles a join public.schools s on s.id = a.school_id
        where u.role = 'admin' and a.admid = u.admid and s.school_name = u.school limit 1),
      u.email),
    'home', u.school)
    from public.users u where u.id = p_user;
$$;

create or replace function public.group_staff_list()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(array['Group Director', 'Group Auditor']);
begin
  return coalesce((
    select jsonb_agg(public._user_label(gs.user_id) || jsonb_build_object(
             'id', gs.id, 'user_id', gs.user_id, 'role', gs.role, 'is_owner', gs.user_id = g.owner,
             'branches', case when gs.branches is null then null else
               (select jsonb_agg(s.school_name order by s.school_name) from public.schools s where s.id = any (gs.branches)) end,
             'branch_ids', to_jsonb(gs.branches))
           order by public._role_rank(gs.role), gs.created_at)
      from public.group_staff gs where gs.group_id = g.id), '[]'::jsonb);
end $$;

create or replace function public.group_add_staff(p_email text, p_role text, p_branches uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(); v_user uuid; v_br uuid[] := p_branches;
begin
  select id into v_user from public.users
   where lower(btrim(email)) = lower(btrim(coalesce(p_email, ''))) and role in ('admin', 'teacher') limit 1;
  if v_user is null then
    raise exception 'No staff account uses %. Create their account first (Admin → Staff, at any branch), then add them here.', p_email;
  end if;
  if p_role = 'Group Director' and g.owner is distinct from auth.uid() then
    raise exception 'Only the group owner can add another Group Director' using errcode = '42501';
  end if;
  if p_role like 'Group %' then
    v_br := null;
  elsif v_br is null or cardinality(v_br) = 0 then
    raise exception 'Choose the branch(es) this role is for';
  elsif exists (select 1 from unnest(v_br) b where b not in (select school_id from public.school_group_members where group_id = g.id)) then
    raise exception 'Choose branches of this group only';
  end if;
  insert into public.group_staff (group_id, user_id, role, branches, added_by_name)
  values (g.id, v_user, p_role, v_br, public._caller_name())
  on conflict (group_id, user_id, role) do update set branches = excluded.branches;
  perform public._group_sync_access(g.id);
  return public.group_staff_list();
end $$;

create or replace function public.group_remove_staff(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(); r public.group_staff;
begin
  select * into r from public.group_staff where id = p_id and group_id = g.id;
  if not found then raise exception 'Not found'; end if;
  if r.user_id = g.owner and r.role = 'Group Director' then raise exception 'The owner stays Group Director'; end if;
  if r.role = 'Group Director' and g.owner is distinct from auth.uid() then raise exception 'Only the owner can remove a Group Director' using errcode = '42501'; end if;
  delete from public.group_staff where id = p_id;
  perform public._group_sync_access(g.id);
  return public.group_staff_list();
end $$;

-- Copy setup from one branch to another (usually: head office → a new branch). Only adds what is missing.
create or replace function public.copy_setup(p_from uuid, p_to uuid, p_areas text[], p_overwrite boolean default false)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare g uuid := public._school_group(p_to); a text; v_res jsonb := '{}'::jsonb; v_pol text;
begin
  if p_from is null or p_to is null or p_from = p_to then raise exception 'Choose two different branches'; end if;
  if not ((g is not null and g = public._school_group(p_from) and public._group_is(g, array['Group Director']))
          or (public._director_at(p_from) and public._director_at(p_to))) then
    raise exception 'You need Director access at both schools' using errcode = '42501';
  end if;
  foreach a in array coalesce(p_areas, '{}'::text[]) loop
    v_pol := (select policies ->> a from public.school_groups where id = g);
    if v_pol = 'group' and p_from <> (select head_school from public.school_groups where id = g) then
      v_res := v_res || jsonb_build_object(a, jsonb_build_object('error', 'Head office sets this for every branch'));
      continue;
    end if;
    begin
      v_res := v_res || jsonb_build_object(a, jsonb_build_object('changed', public._copy_area(a, p_from, p_to, p_overwrite)));
    exception when others then
      v_res := v_res || jsonb_build_object(a, jsonb_build_object('error', sqlerrm));
    end;
  end loop;
  return v_res;
end $$;

-- ═════════════════════════════════════ PART E: HEAD-OFFICE APPROVALS ═════════════════════════════════════
create or replace function public._group_needs(p_school uuid, p_kind text, p_amount numeric)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups; v_over numeric;
begin
  select gg.* into g from public.school_group_members m join public.school_groups gg on gg.id = m.group_id where m.school_id = p_school;
  if not found then return false; end if;
  if p_kind = 'payroll' then
    if not coalesce((g.approvals ->> 'payroll')::boolean, false) then return false; end if;
    return not public._group_is(g.id, array['Group Director']);
  end if;
  v_over := nullif(g.approvals ->> 'expense_over', '')::numeric;
  if v_over is null or coalesce(p_amount, 0) < v_over then return false; end if;
  return not public._group_is(g.id, array['Group Director', 'Group Bursar']);
end $$;

-- An approval at the branch becomes "waiting for head office" when the group asks for it.
create or replace function public._group_expense_gate()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status <> 'approved' or coalesce(current_setting('school360.group_ok', true), '') = 'on' then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status = 'approved' then return new; end if;
  end if;
  if not public._group_needs(new.school_id, 'expense', new.amount) then return new; end if;
  new.group_status := 'waiting';
  new.branch_approved_by_name := new.approved_by_name;
  new.status := 'pending';
  new.approved_by := null; new.approved_by_name := null; new.approved_at := null;
  return new;
end $$;
drop trigger if exists group_expense_gate on public.expenses;
create trigger group_expense_gate before insert or update of status on public.expenses for each row execute function public._group_expense_gate();

create or replace function public._group_payroll_gate()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'draft' then new.group_status := null; return new; end if;
  if new.status <> 'approved' or old.status = 'approved' or coalesce(current_setting('school360.group_ok', true), '') = 'on' then return new; end if;
  if not public._group_needs(new.school_id, 'payroll', null) then return new; end if;
  new.group_status := 'waiting';
  new.branch_approved_by_name := new.approved_by_name;
  new.status := 'submitted';
  new.approved_by_name := null; new.approved_at := null;
  return new;
end $$;
drop trigger if exists group_payroll_gate on public.payroll_runs;
create trigger group_payroll_gate before update of status on public.payroll_runs for each row execute function public._group_payroll_gate();

create or replace function public.create_expense(p_category_id uuid, p_supplier_id uuid, p_description text, p_amount numeric,
                                                 p_spent_on date, p_method text default null, p_reference text default null,
                                                 p_attachment_path text default null, p_pay_now boolean default false)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid; v_no text; v_term record; v_dir boolean := public._is_director(); v_status text;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can raise expenses' using errcode = '42501';
  end if;
  if coalesce(length(btrim(p_description)), 0) < 3 then raise exception 'Describe the expense'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount'; end if;
  if p_spent_on is null or p_spent_on > public._today() + 60 then raise exception 'Enter the date'; end if;
  if p_category_id is not null and not exists (select 1 from public.expense_categories where id = p_category_id and school_id = v_school) then
    raise exception 'Unknown category';
  end if;
  select * into v_term from public._current_term(v_school);
  v_no := public._next_no(v_school, 'PV');
  insert into public.expenses (school_id, voucher_no, category_id, supplier_id, description, amount, method, reference, spent_on,
                               academic_year, term, attachment_path, status, requested_by, requested_by_name,
                               approved_by, approved_by_name, approved_at)
  values (v_school, v_no, p_category_id, p_supplier_id, btrim(p_description), p_amount, p_method, nullif(btrim(p_reference), ''),
          p_spent_on, v_term.academic_year, v_term.term, p_attachment_path,
          case when v_dir then 'approved' else 'pending' end, auth.uid(), public._caller_name(),
          case when v_dir then auth.uid() end, case when v_dir then public._caller_name() end, case when v_dir then now() end)
  returning id, status into v_id, v_status;
  if v_status = 'approved' and p_pay_now and p_method is not null then
    perform public.pay_expense(v_id, p_method, p_reference, p_spent_on);
  end if;
  return jsonb_build_object('id', v_id, 'voucher_no', v_no, 'status', (select status from public.expenses where id = v_id),
                            'group_status', (select group_status from public.expenses where id = v_id));
end $$;

create or replace function public.decide_expense(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); e public.expenses;
begin
  if v_school is null or not public.can_approve_finance() then
    raise exception 'Only the Director or School Admin can approve expenses' using errcode = '42501';
  end if;
  select * into e from public.expenses where id = p_id and school_id = v_school for update;
  if not found or e.status <> 'pending' then raise exception 'Expense not found or not pending'; end if;
  if e.group_status = 'waiting' and p_approve then
    raise exception 'Already approved here. It is waiting for head office (Group → Approvals).';
  end if;
  if e.requested_by = auth.uid() and not public._is_director() then raise exception 'Someone else must approve your own expense'; end if;
  if not p_approve and coalesce(length(btrim(p_note)), 0) < 3 then raise exception 'Say why it is rejected'; end if;
  update public.expenses set status = case when p_approve then 'approved' else 'rejected' end,
         group_status = case when p_approve then group_status end,
         approved_by = auth.uid(), approved_by_name = public._caller_name(), approved_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_id;
end $$;

create or replace function public.payroll_action(p_run uuid, p_action text, p_note text default null)
returns text language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); r public.payroll_runs; v_dir boolean := public._is_director();
begin
  select * into r from public.payroll_runs where id = p_run and school_id = v_school for update;
  if not found then raise exception 'Payroll not found'; end if;
  if p_action = 'submit' then
    if r.status <> 'draft' then raise exception 'Only a draft can be submitted'; end if;
    if not exists (select 1 from public.payslips where run_id = r.id) then raise exception 'There are no payslips in this payroll'; end if;
    update public.payroll_runs set status = case when v_dir then 'approved' else 'submitted' end,
           submitted_by_name = public._caller_name(), submitted_at = now(),
           approved_by_name = case when v_dir then public._caller_name() end, approved_at = case when v_dir then now() end,
           note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
     where id = r.id;
  elsif p_action in ('approve', 'return', 'reopen') then
    if not v_dir then raise exception 'Only the Director can approve or send back a payroll' using errcode = '42501'; end if;
    if p_action = 'approve' and r.status <> 'submitted' then raise exception 'Only a submitted payroll can be approved'; end if;
    if p_action = 'approve' and r.group_status = 'waiting' then raise exception 'Already approved here. It is waiting for head office (Group → Approvals).'; end if;
    if p_action in ('return', 'reopen') and r.status not in ('submitted', 'approved') then raise exception 'This payroll cannot be sent back'; end if;
    update public.payroll_runs set
      status = case when p_action = 'approve' then 'approved' else 'draft' end,
      approved_by_name = case when p_action = 'approve' then public._caller_name() end,
      approved_at = case when p_action = 'approve' then now() end,
      note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
     where id = r.id;
  else
    raise exception 'Unknown action %', p_action;
  end if;
  return (select case when group_status = 'waiting' then 'waiting for head office' else status end from public.payroll_runs where id = r.id);
end $$;

-- What head office has to decide.
create or replace function public.group_inbox()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(array['Group Director', 'Group Bursar', 'Group Auditor']);
begin
  return jsonb_build_object(
    'can_payroll', public._group_is(g.id, array['Group Director']),
    'can_expense', public._group_is(g.id, array['Group Director', 'Group Bursar']),
    'expenses', coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'expense', 'id', e.id, 'school_id', e.school_id, 'branch', s.school_name,
               'ref', e.voucher_no, 'description', e.description, 'amount', e.amount, 'spent_on', e.spent_on,
               'category', (select name from public.expense_categories c where c.id = e.category_id),
               'supplier', (select name from public.suppliers x where x.id = e.supplier_id),
               'requested_by', e.requested_by_name, 'branch_approved_by', e.branch_approved_by_name, 'created_at', e.created_at)
             order by e.created_at)
        from public.expenses e join public.school_group_members m on m.school_id = e.school_id and m.group_id = g.id
        join public.schools s on s.id = e.school_id
       where e.status = 'pending' and e.group_status = 'waiting'), '[]'::jsonb),
    'payrolls', coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'payroll', 'id', r.id, 'school_id', r.school_id, 'branch', s.school_name,
               'ref', r.period, 'description', 'Payroll ' || r.period, 'amount', (r.totals ->> 'net')::numeric,
               'gross', (r.totals ->> 'gross')::numeric, 'staff', (r.totals ->> 'staff')::int,
               'requested_by', r.submitted_by_name, 'branch_approved_by', r.branch_approved_by_name, 'created_at', r.submitted_at)
             order by r.submitted_at)
        from public.payroll_runs r join public.school_group_members m on m.school_id = r.school_id and m.group_id = g.id
        join public.schools s on s.id = r.school_id
       where r.status = 'submitted' and r.group_status = 'waiting'), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(x order by x ->> 'at' desc) from (
        select jsonb_build_object('kind', 'expense', 'branch', s.school_name, 'ref', e.voucher_no, 'description', e.description,
                 'amount', e.amount, 'result', e.group_status, 'by', e.group_decided_by_name, 'at', e.group_decided_at) x
          from public.expenses e join public.school_group_members m on m.school_id = e.school_id and m.group_id = g.id
          join public.schools s on s.id = e.school_id
         where e.group_decided_at > now() - interval '30 days'
        union all
        select jsonb_build_object('kind', 'payroll', 'branch', s.school_name, 'ref', r.period, 'description', 'Payroll ' || r.period,
                 'amount', (r.totals ->> 'net')::numeric, 'result', r.group_status, 'by', r.group_decided_by_name, 'at', r.group_decided_at)
          from public.payroll_runs r join public.school_group_members m on m.school_id = r.school_id and m.group_id = g.id
          join public.schools s on s.id = r.school_id
         where r.group_decided_at > now() - interval '30 days') t), '[]'::jsonb));
end $$;

create or replace function public.group_decide(p_kind text, p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare e public.expenses; r public.payroll_runs; g uuid; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not p_approve and coalesce(length(v_note), 0) < 3 then raise exception 'Say why it is sent back'; end if;
  perform set_config('school360.group_ok', 'on', true);
  if p_kind = 'expense' then
    select * into e from public.expenses where id = p_id for update;
    if not found then raise exception 'Not found'; end if;
    g := public._school_group(e.school_id);
    if not public._group_is(g, array['Group Director', 'Group Bursar']) then raise exception 'Only the Group Director or Group Bursar can decide this' using errcode = '42501'; end if;
    if e.status <> 'pending' or e.group_status is distinct from 'waiting' then raise exception 'This is no longer waiting for head office'; end if;
    update public.expenses set
      status = case when p_approve then 'approved' else 'rejected' end,
      group_status = case when p_approve then 'approved' else 'rejected' end,
      approved_by = auth.uid(), approved_by_name = public._caller_name(), approved_at = now(),
      group_decided_by_name = public._caller_name(), group_decided_at = now(),
      decision_note = coalesce(v_note, decision_note)
     where id = p_id;
  elsif p_kind = 'payroll' then
    select * into r from public.payroll_runs where id = p_id for update;
    if not found then raise exception 'Not found'; end if;
    g := public._school_group(r.school_id);
    if not public._group_is(g, array['Group Director']) then raise exception 'Only the Group Director can approve payroll' using errcode = '42501'; end if;
    if r.status <> 'submitted' or r.group_status is distinct from 'waiting' then raise exception 'This is no longer waiting for head office'; end if;
    update public.payroll_runs set
      status = case when p_approve then 'approved' else 'draft' end,
      approved_by_name = case when p_approve then public._caller_name() end,
      approved_at = case when p_approve then now() end,
      group_decided_by_name = public._caller_name(), group_decided_at = now(), group_note = v_note
     where id = p_id;
    -- the payroll gate clears group_status on the way back to draft; keep the decision visible
    update public.payroll_runs set group_status = case when p_approve then 'approved' else 'rejected' end where id = p_id;
  else
    raise exception 'Unknown item';
  end if;
  perform set_config('school360.group_ok', 'off', true);
  return public.group_inbox();
end $$;

-- ═════════════════════════════════════ PART F: GROUP REPORT ═════════════════════════════════════
create or replace function public.group_report(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(array['Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor']);
        v_from date := coalesce(p_from, date_trunc('month', public._today())::date); v_to date := coalesce(p_to, public._today());
begin
  if v_to < v_from then raise exception 'The end date is before the start date'; end if;
  if v_to - v_from > 400 then raise exception 'Choose at most about a year'; end if;
  return jsonb_build_object('from', v_from, 'to', v_to, 'group', g.name, 'branches', coalesce((
    select jsonb_agg(x order by (x ->> 'head')::boolean desc, x ->> 'name') from (
      select jsonb_build_object(
        'school_id', s.id, 'name', s.school_name, 'code', m.code, 'head', s.id = g.head_school,
        'students', (select count(*) from public.students st where st.school_id = s.id),
        'staff', (select count(*) from public.teachers t where t.school_id = s.id),
        'collected', (select coalesce(sum(amount), 0) from public.fee_payments p
                       where p.school_id = s.id and p.status = 'valid' and p.paid_on between v_from and v_to),
        'receipts', (select count(*) from public.fee_payments p
                      where p.school_id = s.id and p.status = 'valid' and p.paid_on between v_from and v_to),
        'outstanding', (select round(coalesce(sum(greatest(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0), 0)), 0))
                          from public.fees f join public.students st on st.adm_no = f.adm_no where st.school_id = s.id),
        'owing_students', (select count(distinct f.adm_no) from public.fees f join public.students st on st.adm_no = f.adm_no
                            where st.school_id = s.id and coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0) > 0.5),
        'expenses', (select coalesce(sum(amount), 0) from public.expenses e
                      where e.school_id = s.id and e.status in ('approved', 'paid') and e.spent_on between v_from and v_to),
        'payroll', (select coalesce(sum((r.totals ->> 'net')::numeric), 0) from public.payroll_runs r
                     where r.school_id = s.id and r.status in ('approved', 'paid')
                       and r.period between to_char(v_from, 'YYYY-MM') and to_char(v_to, 'YYYY-MM')),
        'attendance_rate', (select round(100.0 * count(*) filter (where lower(a.status) in ('present', 'late')) / nullif(count(*), 0), 1)
                              from public.attendance a join public.students st on st.adm_no = a.adm_no
                             where st.school_id = s.id and a.date between v_from and v_to),
        'applications', (select count(*) from public.admission_applications ap
                          where ap.school_id = s.id and ap.created_at::date between v_from and v_to),
        'admitted', (select count(*) from public.admission_applications ap
                      where ap.school_id = s.id and ap.enrolled_at::date between v_from and v_to),
        'transfers_in', (select count(*) from public.group_transfers t where t.to_school = s.id and t.created_at::date between v_from and v_to),
        'transfers_out', (select count(*) from public.group_transfers t where t.from_school = s.id and t.created_at::date between v_from and v_to),
        'waiting_approval', (select count(*) from public.expenses e where e.school_id = s.id and e.group_status = 'waiting' and e.status = 'pending')
                          + (select count(*) from public.payroll_runs r where r.school_id = s.id and r.group_status = 'waiting' and r.status = 'submitted')) x
        from public.school_group_members m join public.schools s on s.id = m.school_id
       where m.group_id = g.id) t), '[]'::jsonb));
end $$;

-- ═════════════════════════════════════ PART G: STUDENT TRANSFERS ═════════════════════════════════════
-- The student keeps their admission number, history and parent login. Money received at the old branch
-- moves with them (transfer out there, transfer in at the new branch), so the balance is the same after the move.
create or replace function public.transfer_student(p_adm text, p_to uuid, p_class text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare s public.students; v_adm text := btrim(coalesce(p_adm, '')); v_from uuid; g uuid; v_class text := nullif(btrim(coalesce(p_class, '')), '');
        v_money numeric; v_bal numeric; v_doc text; a1 uuid; a2 uuid; v_to_name text; v_from_name text; v_reason text;
begin
  select * into s from public.students where adm_no = v_adm for update;
  if not found then raise exception 'No student %', v_adm; end if;
  v_from := s.school_id;
  if p_to is null or v_from = p_to then raise exception 'Choose the branch to move to'; end if;
  g := public._school_group(v_from);
  if g is null or g is distinct from public._school_group(p_to) then raise exception 'Both schools must be branches of the same group'; end if;
  if not (public._group_is(g, array['Group Director']) or (public._director_at(v_from) and public._director_at(p_to))) then
    raise exception 'Only the Group Director, or a Director of both branches, can move students' using errcode = '42501';
  end if;
  if v_class is null then raise exception 'Choose the class at the new branch'; end if;
  select school_name into v_from_name from public.schools where id = v_from;
  select school_name into v_to_name from public.schools where id = p_to;
  v_reason := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Branch transfer');

  perform public._reallocate_student(v_from, v_adm);
  v_bal := public._student_balance(v_adm);
  v_money := public._money_in(v_from, v_adm) - coalesce((select sum(coalesce(opening_paid, 0)) from public.fees where adm_no = v_adm), 0);
  if v_money > 0.004 then
    v_doc := public._next_no(v_from, 'TRF');
    insert into public.fee_adjustments (school_id, doc_no, kind, adm_no, amount, related_adm_no, reason, created_by, created_by_name)
    values (v_from, v_doc, 'transfer_out', v_adm, v_money, v_adm, 'Moved to ' || v_to_name || ': ' || v_reason, auth.uid(), public._caller_name())
    returning id into a1;
    insert into public.fee_adjustments (school_id, doc_no, kind, adm_no, amount, related_adm_no, related_id, reason, created_by, created_by_name)
    values (p_to, public._next_no(p_to, 'TRF'), 'transfer_in', v_adm, v_money, v_adm, a1, 'Moved from ' || v_from_name || ': ' || v_reason,
            auth.uid(), public._caller_name())
    returning id into a2;
    update public.fee_adjustments set related_id = a2 where id = a1;
  end if;

  update public.students set school_id = p_to, class = v_class,
         route_id = null, dropoff_route_id = null, pickup_stop_id = null, dropoff_stop_id = null
   where adm_no = v_adm;
  update public.student_finance set school_id = p_to, updated_at = now() where adm_no = v_adm;
  delete from public.student_fee_items where adm_no = v_adm and school_id = v_from;   -- optional items were the old branch's
  delete from public.boarders where adm_no = v_adm;                                     -- the new branch gives a bed
  update public.parents set school = v_to_name, grade = v_class where adm_no = v_adm;
  update public.users set school = v_to_name where adm_no = v_adm;
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('school_id', p_to, 'school', v_to_name)
   where raw_user_meta_data ->> 'adm_no' = v_adm;

  perform public._reallocate_student(v_from, v_adm);
  perform public._reallocate_student(p_to, v_adm);

  insert into public.group_transfers (group_id, adm_no, name, from_school, to_school, from_class, to_class, balance, money_moved, reason, by_name)
  values (g, v_adm, s.name, v_from, p_to, s.class, v_class, v_bal, greatest(coalesce(v_money, 0), 0), v_reason, public._caller_name());
  perform public._notify_student(p_to, v_adm, 'Moved to ' || v_to_name,
    coalesce(s.name, v_adm) || ' is now at ' || v_to_name || ' (' || v_class || '). Fee balance carried over: ' || public._fmt_kes(public._student_balance(v_adm)) || '.');
  return jsonb_build_object('adm_no', v_adm, 'to', v_to_name, 'class', v_class, 'balance', public._student_balance(v_adm),
                            'money_moved', greatest(coalesce(v_money, 0), 0));
end $$;

create or replace function public.group_transfers_list()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(array['Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor']);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'adm_no', t.adm_no, 'name', t.name,
             'from', (select school_name from public.schools where id = t.from_school),
             'to', (select school_name from public.schools where id = t.to_school),
             'from_class', t.from_class, 'to_class', t.to_class, 'balance', t.balance, 'money_moved', t.money_moved,
             'reason', t.reason, 'by', t.by_name, 'at', t.created_at) order by t.created_at desc)
      from (select * from public.group_transfers where group_id = g.id order by created_at desc limit 200) t), '[]'::jsonb);
end $$;

-- Find a student anywhere in the group (for the transfer screen).
create or replace function public.group_find_student(p_q text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare g public.school_groups := public._group_guard(array['Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor']);
        v_q text := btrim(coalesce(p_q, ''));
begin
  if length(v_q) < 2 then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('adm_no', st.adm_no, 'name', st.name, 'class', st.class, 'school_id', st.school_id,
             'branch', sc.school_name, 'balance', public._student_balance(st.adm_no)) order by st.name)
      from (select * from public.students st
             where st.school_id in (select school_id from public.school_group_members where group_id = g.id)
               and (upper(st.adm_no) = upper(v_q) or st.name ilike '%' || v_q || '%')
             order by st.name limit 30) st
      join public.schools sc on sc.id = st.school_id), '[]'::jsonb);
end $$;

-- Classes at a branch (for choosing the class at the new branch).
create or replace function public.group_branch_classes(p_school uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when public._group_is(public._school_group(p_school), array['Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor'])
                   or public._director_at(p_school)
    then coalesce((select jsonb_agg(distinct class order by class) from public.students where school_id = p_school and class is not null), '[]'::jsonb)
    else '[]'::jsonb end;
$$;

-- ═════════════════════════════════════ PART H: ONE PAYBILL FOR THE GROUP ═════════════════════════════════════
-- Which school's M-PESA / bank details a branch uses.
create or replace function public._pay_school(p_school uuid)
returns uuid language sql stable security definer set search_path = public
as $$
  select coalesce((select g.collect_school from public.school_group_members m join public.school_groups g on g.id = m.group_id
                    where m.school_id = p_school and g.fee_collection = 'group' and g.collect_school is not null), p_school);
$$;

-- The branch keeps its own school_id (receipts, callbacks and books stay with the branch); the paybill is the group's.
create or replace function public._mpesa_config(p_school uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
           'school_id', p_school, 'pay_school_id', s.school_id, 'environment', s.environment,
           'transaction_type', s.transaction_type, 'shortcode', s.shortcode, 'till_number', s.till_number,
           'callback_token', s.callback_token, 'enabled', s.enabled,
           'consumer_key', (select decrypted_secret from vault.decrypted_secrets where id = s.consumer_key_id),
           'consumer_secret', (select decrypted_secret from vault.decrypted_secrets where id = s.consumer_secret_id),
           'passkey', (select decrypted_secret from vault.decrypted_secrets where id = s.passkey_id))
    from public.school_mpesa_settings s
   where s.school_id = public._pay_school(p_school);
$$;
revoke all on function public._mpesa_config(uuid) from public, anon, authenticated;

create or replace function public.school_mpesa_online(p_school uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select enabled from public.school_mpesa_settings where school_id = public._pay_school(p_school)), false);
$$;

-- Paybill payments: the account number (admission number) decides the branch.
create or replace function public.record_c2b_transaction(
  p_school uuid, p_trans_id text, p_amount numeric, p_bill_ref text, p_msisdn text,
  p_name text, p_trans_time timestamptz, p_raw jsonb default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_adm text; v_res jsonb; v_note text; v_target uuid := p_school; g uuid := public._school_group(p_school);
  v_schools uuid[]; v_cands text[];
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
grant execute on function public._mpesa_config(uuid), public.record_c2b_transaction(uuid, text, numeric, text, text, text, timestamptz, jsonb) to service_role;

-- How a family pays: the branch's own details, or the group's.
create or replace function public.fee_payment_options(p_school uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_pay uuid := public._pay_school(p_school);
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  -- Same people who may read the school's own payment details: its members, and parents of its students.
  if not (p_school = public.current_school_id() or p_school = public._staff_school()
          or exists (select 1 from public.students s where s.school_id = p_school
                      and s.adm_no in (select t.adm_no from public._my_children_set() as t(adm_no)))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'banks', coalesce((select jsonb_agg(to_jsonb(b)) from public.school_bank_accounts b where b.school_id = v_pay), '[]'::jsonb),
    'mobile', coalesce((select jsonb_agg(to_jsonb(x)) from public.school_mobile_payments x where x.school_id = v_pay), '[]'::jsonb),
    'via_group', v_pay <> p_school,
    'paid_to', case when v_pay <> p_school then (select name from public.school_groups g join public.school_group_members m on m.group_id = g.id
                                                  where m.school_id = p_school) end);
end $$;

-- ═════════════════════════════════════ PART I: ADMISSIONS ═════════════════════════════════════
-- Next admission number: the branch's own prefix and sequence, or one sequence for the whole group.
create or replace function public._next_adm_no(p_school uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare s public.admission_settings := public._adm_settings(p_school); g public.school_groups; v_n bigint; v text;
        v_prefix text := s.adm_prefix; v_digits int := s.adm_digits; v_schools uuid[] := array[p_school];
begin
  select gg.* into g from public.school_group_members m join public.school_groups gg on gg.id = m.group_id where m.school_id = p_school;
  if found and g.adm_numbering = 'group' then
    v_prefix := g.adm_prefix; v_digits := g.adm_digits;
    select array_agg(school_id) into v_schools from public.school_group_members where group_id = g.id;
    perform pg_advisory_xact_lock(hashtext('admno:' || g.id));
  else
    perform pg_advisory_xact_lock(hashtext('admno:' || p_school));
  end if;
  select coalesce(max(substring(upper(adm_no) from '([0-9]{1,12})$')::bigint), 0) into v_n
    from public.students
   where school_id = any (v_schools) and upper(adm_no) ~ ('^' || v_prefix || '[0-9]{1,12}$');
  loop
    v_n := v_n + 1;
    v := v_prefix || lpad(v_n::text, v_digits, '0');
    exit when not exists (select 1 from public.students where upper(adm_no) = v)
          and not exists (select 1 from public.admission_applications where upper(adm_no) = v);
  end loop;
  return v;
end $$;

-- One group link: the family picks the branch, then fills that branch's form.
create or replace function public.admission_portal(p_code text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare s public.admission_settings; f public.finance_settings; g public.school_groups; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  select * into s from public.admission_settings where public_code = v_code;
  if not found then
    select * into g from public.school_groups where admission_code = v_code;
    if not found then return jsonb_build_object('found', false); end if;
    return jsonb_build_object(
      'found', true, 'group', true, 'school', g.name, 'logo_url', g.logo_url, 'motto', g.motto,
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object('code', a.public_code, 'name', sc.school_name, 'short_name', m.short_name, 'town', m.town,
                 'is_open', a.is_open and (a.closes_on is null or a.closes_on >= public._today()),
                 'classes', public._adm_classes(sc.id)) order by coalesce(m.short_name, sc.school_name))
          from public.school_group_members m
          join public.schools sc on sc.id = m.school_id
          join public.admission_settings a on a.school_id = m.school_id
         where m.group_id = g.id), '[]'::jsonb));
  end if;
  select * into f from public.finance_settings where school_id = s.school_id;
  select gg.* into g from public.school_group_members m join public.school_groups gg on gg.id = m.group_id where m.school_id = s.school_id;
  return jsonb_build_object(
    'found', true,
    'school', public._adm_school_name(s.school_id),
    'group_name', case when g.show_on_docs then g.name end,
    'logo_url', coalesce(f.logo_url, g.logo_url),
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

-- ═════════════════════════════════════ PART J: BRANDING, FAMILIES, HUB ═════════════════════════════════════
-- Group name / logo for document letterheads (staff: the open school; families: the child's school).
create or replace function public.doc_branding()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := coalesce(public._staff_school(), (select school_id from public.students where adm_no = public._caller_adm_no()));
        g public.school_groups; m public.school_group_members;
begin
  if v_school is null then return null; end if;
  select * into m from public.school_group_members where school_id = v_school;
  if not found then return null; end if;
  select * into g from public.school_groups where id = m.group_id;
  if not g.show_on_docs then return null; end if;
  return jsonb_build_object('group_name', g.name, 'logo_url', g.logo_url, 'motto', g.motto,
                            'branch_code', m.code, 'branch_name', coalesce(m.short_name, (select school_name from public.schools where id = v_school)));
end $$;

-- Brothers and sisters at other branches of the same group are found too.
create or replace function public._family_candidates()
returns setof text
language sql stable security definer set search_path = public
as $$
  with mine as (select t.adm_no from public._my_children_set() as t(adm_no)),
  own as (select distinct s.school_id from public.students s where s.adm_no in (select adm_no from mine)),
  schools as (select school_id from own
              union
              select m2.school_id from public.school_group_members m1
                join public.school_group_members m2 on m2.group_id = m1.group_id
               where m1.school_id in (select school_id from own)),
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

create or replace function public.link_siblings(p_adm text, p_sibling text, p_link boolean default true)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); a text := btrim(coalesce(p_adm, '')); b text := btrim(coalesce(p_sibling, ''));
        g uuid := public._school_group(public._staff_school());
begin
  if v_school is null or not public._may_link_family() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if a = b then raise exception 'Choose a different student'; end if;
  if not exists (select 1 from public.students where adm_no = a and school_id = v_school) then
    raise exception 'No student % at this school', a;
  end if;
  if not exists (select 1 from public.students where adm_no = b
                  and (school_id = v_school
                       or school_id in (select school_id from public.campus_access where user_id = auth.uid())
                       or (g is not null and school_id in (select school_id from public.school_group_members where group_id = g)))) then
    raise exception 'No student % at this school or its group', b;
  end if;
  if p_link then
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

-- Short group summary for the School hub.
create or replace function public._group_brief()
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when g.id is null then null else jsonb_build_object(
           'id', g.id, 'name', g.name,
           'manage', public._group_is(g.id, array['Group Director']),
           'approve', public._group_is(g.id, array['Group Director', 'Group Bursar']),
           'waiting', case when public._group_is(g.id, array['Group Director', 'Group Bursar']) then
             (select count(*) from public.expenses e join public.school_group_members m on m.school_id = e.school_id
               where m.group_id = g.id and e.group_status = 'waiting' and e.status = 'pending')
             + (select count(*) from public.payroll_runs r join public.school_group_members m on m.school_id = r.school_id
                 where m.group_id = g.id and r.group_status = 'waiting' and r.status = 'submitted') end) end
    from (select public._my_group() as id) x left join public.school_groups g on g.id = x.id;
$$;

-- School hub flags, now with the group summary.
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

grant execute on function public.my_group(), public.create_group(text), public.update_group(jsonb), public.group_push(text),
  public.group_set_branch(uuid, jsonb), public.group_remove_branch(uuid), public.group_staff_list(),
  public.group_add_staff(text, text, uuid[]), public.group_remove_staff(uuid), public.copy_setup(uuid, uuid, text[], boolean),
  public.group_inbox(), public.group_decide(text, uuid, boolean, text), public.group_report(date, date),
  public.transfer_student(text, uuid, text, text), public.group_transfers_list(), public.group_find_student(text),
  public.group_branch_classes(uuid), public.fee_payment_options(uuid), public.doc_branding() to authenticated;
revoke execute on function public._copy_rows(text, uuid, uuid, text[], boolean, text[]), public._copy_area(text, uuid, uuid, boolean),
  public._group_push(uuid, text, uuid), public._group_sync_access(uuid) from public, anon, authenticated;
