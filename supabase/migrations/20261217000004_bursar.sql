-- Bursar / finance module (all four phases).
--
--   Phase 1  ledger, voids, audit log, daily cashbook + day close, receipts
--            with verification codes, defaulters, bursar dashboard, roles.
--   Phase 2  fee items, fee structure per class/term, billing + invoices,
--            discounts, credit / debit notes, waivers, refunds, transfers,
--            allocation of every shilling to fee items (arrears first).
--   Phase 3  reminders (in-app + SMS outbox), payment plans, statement
--            reconciliation (M-PESA / bank), smarter matching, clearance
--            certificates, sponsors & bursaries.
--   Phase 4  banking + cheques, expenses + petty cash, suppliers, other
--            income, budgets, reports, accounting export, approvals,
--            period lock.
--
-- Payment details (paybill/till, bank accounts, M-PESA keys) can only be
-- changed by the School Director.
--
-- Money model
--   fees rows (one per student per term) stay the balance source every
--   screen already reads. total_fees = what was billed (net of discounts /
--   credits); paid_fees is now DERIVED by _reallocate_student(): opening
--   amounts (imports, legacy) + every valid payment, applied oldest term
--   first and, within a term, by fee-item priority. Overpayment sits as
--   credit on the newest term.
--
-- Safe to re-run.

-- 00. Fees per term (from 20261120000003_fees_terms.sql, which this module needs;
--     safe if that migration already ran) ------------------------------------------------
alter table public.fees
  add column if not exists term text,
  add column if not exists academic_year text,
  add column if not exists school_calendar_id uuid
    references public.school_calendar(id) on delete set null;

-- Backfill (best effort): term from the legacy snapshot label, year from
-- when the row was created (Nairobi time).
update public.fees
   set term = initcap(trim(previous_statements->0->>'term'))
 where term is null
   and jsonb_typeof(previous_statements) = 'array'
   and nullif(trim(previous_statements->0->>'term'), '') is not null;

update public.fees
   set academic_year = extract(year from created_at at time zone 'Africa/Nairobi')::int::text
 where academic_year is null and created_at is not null;

-- Keep term/year filled on new and edited rows.
create or replace function public.fees_fill_term()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.school_calendar_id is not null then
    select coalesce(new.term, c.term_name), coalesce(new.academic_year, c.academic_year)
      into new.term, new.academic_year
      from public.school_calendar c
     where c.id = new.school_calendar_id;
  end if;
  if new.academic_year is null then
    new.academic_year := extract(year from coalesce(new.created_at, now()) at time zone 'Africa/Nairobi')::int::text;
  end if;
  return new;
end $$;

revoke execute on function public.fees_fill_term() from public, anon, authenticated;

drop trigger if exists fees_fill_term on public.fees;
create trigger fees_fill_term
  before insert or update of school_calendar_id, term, academic_year on public.fees
  for each row execute function public.fees_fill_term();

create index if not exists fees_adm_no_idx on public.fees (adm_no);

-- 0. Roles -----------------------------------------------------------------------------

-- School Director (or, in a school that has no Director yet, its School Admin).
create or replace function public._is_director()
returns boolean language sql stable security definer set search_path = public
as $$
  select public._has_role(array['School Director'])
      or (public._has_role(array['School Admin'])
          and not exists (select 1 from public.admin_roles
                           where school_id = public._staff_school() and lower(role) = 'school director'));
$$;

create or replace function public.can_record_payments()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Bursar', 'Accounts Clerk']); $$;

create or replace function public.can_approve_finance()
returns boolean language sql stable security definer set search_path = public
as $$ select public._is_director() or public._has_role(array['School Admin']); $$;

create or replace function public._caller_name()
returns text language sql stable security definer set search_path = public
as $$
  select coalesce(
    (public._caller_admin()).name,
    (select t.name from public.users u join public.teachers t on t.tsc_number = u.tsc_number
      where u.id = auth.uid() limit 1),
    'System');
$$;

create or replace function public.finance_permissions()
returns jsonb language sql stable security definer set search_path = public
as $$
  select case when public._staff_school() is null then null else jsonb_build_object(
    'school_id', public._staff_school(),
    'name', public._caller_name(),
    'can_view', public.can_record_payments(),
    'can_record', public.can_record_payments(),
    'can_manage', public.can_manage_fees(),
    'can_approve', public.can_approve_finance(),
    'is_director', public._is_director(),
    'can_edit_payment_details', public._is_director()) end;
$$;

create or replace function public.my_admin()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
           'id', a.id, 'name', a.name, 'role', a.role, 'admid', a.admid,
           'school_id', a.school_id, 'school_name', s.school_name,
           'can_setup', public.can_setup_school(),
           'can_manage_fees', public.can_manage_fees(),
           'can_record_payments', public.can_record_payments(),
           'can_approve_finance', public.can_approve_finance(),
           'is_director', public._is_director(),
           'can_manage_staff', public.can_manage_staff())
    from public.admin_roles a
    join public.schools s on s.id = a.school_id
   where a.id = (public._caller_admin()).id;
$$;

-- Accounts Clerk: records payments and issues receipts only.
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
  if p_role not in ('School Admin', 'Bursar', 'Accounts Clerk', 'Secretary', 'Transport Manager') then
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

-- 1. Payment details: School Director only ---------------------------------------------
drop policy if exists school_bank_accounts_staff_write on public.school_bank_accounts;
drop policy if exists school_mobile_payments_staff_write on public.school_mobile_payments;
drop policy if exists school_bank_accounts_director_write on public.school_bank_accounts;
drop policy if exists school_mobile_payments_director_write on public.school_mobile_payments;
create policy school_bank_accounts_director_write on public.school_bank_accounts
  for all to authenticated
  using (school_id = (select public._staff_school()) and (select public._is_director()))
  with check (school_id = (select public._staff_school()) and (select public._is_director()));
create policy school_mobile_payments_director_write on public.school_mobile_payments
  for all to authenticated
  using (school_id = (select public._staff_school()) and (select public._is_director()))
  with check (school_id = (select public._staff_school()) and (select public._is_director()));

-- 2. Tables ------------------------------------------------------------------------------
create table if not exists public.finance_settings (
  school_id              uuid primary key references public.schools(id) on delete cascade,
  address                text,
  phone                  text,
  email                  text,
  logo_url               text,
  kra_pin                text,
  receipt_footer         text,
  auto_notify_receipts   boolean not null default true,
  sms_enabled            boolean not null default false,
  books_locked_until     date,
  clearance_threshold    numeric not null default 100 check (clearance_threshold between 0 and 100),
  invoice_due_days       int not null default 14 check (invoice_due_days between 0 and 180),
  petty_cash_float       numeric not null default 0,
  updated_by             uuid references auth.users(id) on delete set null,
  updated_at             timestamptz not null default now()
);

create table if not exists public.finance_counters (
  school_id uuid not null references public.schools(id) on delete cascade,
  kind      text not null,
  year      int  not null,
  last      int  not null default 0,
  primary key (school_id, kind, year)
);

create table if not exists public.finance_audit (
  id          bigserial primary key,
  school_id   uuid references public.schools(id) on delete cascade,
  at          timestamptz not null default now(),
  actor       uuid,
  actor_name  text,
  action      text not null,
  entity      text not null,
  entity_id   text,
  adm_no      text,
  amount      numeric,
  details     jsonb
);
create index if not exists finance_audit_school_idx on public.finance_audit (school_id, at desc);

create table if not exists public.finance_requests (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  request_no        text,
  kind              text not null check (kind in ('void_payment', 'discount', 'credit_note', 'debit_note', 'waiver',
                                                  'refund', 'transfer', 'backdate_payment', 'void_other_income')),
  adm_no            text,
  amount            numeric,
  reason            text not null,
  payload           jsonb not null default '{}'::jsonb,
  status            text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by      uuid references auth.users(id) on delete set null,
  requested_by_name text,
  requested_at      timestamptz not null default now(),
  decided_by        uuid references auth.users(id) on delete set null,
  decided_by_name   text,
  decided_at        timestamptz,
  decision_note     text,
  result            jsonb
);
create index if not exists finance_requests_school_idx on public.finance_requests (school_id, status, requested_at desc);

alter table public.fee_payments
  add column if not exists status        text not null default 'valid',
  add column if not exists void_reason   text,
  add column if not exists voided_by     uuid references auth.users(id) on delete set null,
  add column if not exists voided_at     timestamptz,
  add column if not exists payer_name    text,
  add column if not exists payer_phone   text,
  add column if not exists notes         text,
  add column if not exists cheque_no     text,
  add column if not exists cheque_bank   text,
  add column if not exists cheque_status text,
  add column if not exists deposit_id    uuid,
  add column if not exists sponsor_payment_id uuid,
  add column if not exists cashier_name  text,
  add column if not exists balance_after numeric,
  add column if not exists verify_code   text;
do $$ begin
  alter table public.fee_payments add constraint fee_payments_status_chk check (status in ('valid', 'void'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.fee_payments add constraint fee_payments_cheque_chk
    check (cheque_status is null or cheque_status in ('pending', 'cleared', 'bounced'));
exception when duplicate_object then null; end $$;
update public.fee_payments set verify_code = upper(substr(md5(id::text || random()::text), 1, 10)) where verify_code is null;
alter table public.fee_payments alter column verify_code set default upper(substr(md5(gen_random_uuid()::text), 1, 10));
create unique index if not exists fee_payments_verify_uq on public.fee_payments (verify_code);
create index if not exists fee_payments_paid_on_idx on public.fee_payments (school_id, paid_on desc);

-- Amount paid that did not come through fee_payments (imports, legacy edits).
alter table public.fees add column if not exists opening_paid numeric;

create table if not exists public.fee_items (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  priority    int  not null default 100,    -- lower is paid first
  is_optional boolean not null default false,
  gl_code     text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists fee_items_name_uq on public.fee_items (school_id, lower(name));

create table if not exists public.fee_structure (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  academic_year text not null,
  term          text not null,
  class         text not null,              -- '*' = every class
  fee_item_id   uuid not null references public.fee_items(id) on delete cascade,
  applies_to    text not null default 'all' check (applies_to in ('all', 'day', 'boarder')),
  amount        numeric not null check (amount >= 0),
  created_at    timestamptz not null default now()
);
create unique index if not exists fee_structure_uq
  on public.fee_structure (school_id, academic_year, term, class, fee_item_id, applies_to);

create table if not exists public.student_finance (
  adm_no     text primary key,
  school_id  uuid not null references public.schools(id) on delete cascade,
  boarding   text not null default 'day' check (boarding in ('day', 'boarder')),
  notes      text,
  updated_at timestamptz not null default now()
);

create table if not exists public.student_fee_items (
  school_id   uuid not null references public.schools(id) on delete cascade,
  adm_no      text not null,
  fee_item_id uuid not null references public.fee_items(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (adm_no, fee_item_id)
);

create table if not exists public.invoices (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  invoice_no     text not null,
  adm_no         text not null,
  class          text,
  academic_year  text not null,
  term           text not null,
  issue_date     date not null default ((now() at time zone 'Africa/Nairobi')::date),
  due_date       date,
  subtotal       numeric not null default 0,
  discount_total numeric not null default 0,
  total          numeric not null default 0,
  arrears_bf     numeric not null default 0,
  status         text not null default 'open' check (status in ('open', 'void')),
  verify_code    text not null default upper(substr(md5(gen_random_uuid()::text), 1, 10)),
  sent_at        timestamptz,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create unique index if not exists invoices_open_uq on public.invoices (school_id, adm_no, academic_year, term) where status = 'open';
create unique index if not exists invoices_no_uq on public.invoices (school_id, invoice_no);
create unique index if not exists invoices_verify_uq on public.invoices (verify_code);

create table if not exists public.invoice_lines (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.invoices(id) on delete cascade,
  fee_item_id uuid references public.fee_items(id) on delete set null,
  description text not null,
  kind        text not null default 'charge' check (kind in ('charge', 'discount', 'credit', 'debit')),
  amount      numeric not null,             -- negative for discount / credit
  priority    int not null default 100,
  ref_id      uuid,
  created_at  timestamptz not null default now()
);
create index if not exists invoice_lines_inv_idx on public.invoice_lines (invoice_id);

create table if not exists public.payment_allocations (
  id             bigserial primary key,
  school_id      uuid not null,
  adm_no         text not null,
  source         text not null check (source in ('opening', 'payment', 'transfer_in', 'credit')),
  fee_payment_id uuid references public.fee_payments(id) on delete cascade,
  fees_row       text,          -- fees.id::text, null = prepayment / credit
  invoice_line_id uuid references public.invoice_lines(id) on delete set null,
  fee_item_id    uuid references public.fee_items(id) on delete set null,
  label          text,
  academic_year  text,
  term           text,
  amount         numeric not null
);
create index if not exists payment_allocations_adm_idx on public.payment_allocations (school_id, adm_no);
create index if not exists payment_allocations_pay_idx on public.payment_allocations (fee_payment_id);

create table if not exists public.student_discounts (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  adm_no        text not null,
  fee_item_id   uuid references public.fee_items(id) on delete cascade,   -- null = whole bill
  kind          text not null check (kind in ('percent', 'amount')),
  value         numeric not null check (value > 0),
  academic_year text,          -- null = every year
  term          text,          -- null = every term
  reason        text not null,
  active        boolean not null default true,
  request_id    uuid,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists student_discounts_adm_idx on public.student_discounts (school_id, adm_no);

create table if not exists public.fee_adjustments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  doc_no         text not null,
  kind           text not null check (kind in ('credit_note', 'debit_note', 'waiver', 'refund', 'transfer_out', 'transfer_in')),
  adm_no         text not null,
  amount         numeric not null check (amount > 0),
  academic_year  text,
  term           text,
  fee_item_id    uuid references public.fee_items(id) on delete set null,
  related_adm_no text,
  related_id     uuid,
  method         text,
  reference      text,
  reason         text not null,
  request_id     uuid,
  effective_on   date not null default ((now() at time zone 'Africa/Nairobi')::date),
  status         text not null default 'valid' check (status in ('valid', 'void')),
  created_by     uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at     timestamptz not null default now()
);
create index if not exists fee_adjustments_adm_idx on public.fee_adjustments (school_id, adm_no);

create table if not exists public.sponsors (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  name           text not null,
  kind           text not null default 'Other' check (kind in ('CDF', 'County', 'NGO', 'Church', 'Company', 'Individual', 'Government', 'Other')),
  contact_person text,
  phone          text,
  email          text,
  notes          text,
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

create table if not exists public.sponsorships (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  sponsor_id     uuid not null references public.sponsors(id) on delete cascade,
  adm_no         text not null,
  academic_year  text not null,
  term           text,                       -- null = whole year
  amount_pledged numeric not null check (amount_pledged >= 0),
  notes          text,
  created_at     timestamptz not null default now()
);
create unique index if not exists sponsorships_uq on public.sponsorships (sponsor_id, adm_no, academic_year, coalesce(term, ''));

create table if not exists public.sponsor_payments (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  sponsor_id  uuid not null references public.sponsors(id) on delete restrict,
  doc_no      text not null,
  amount      numeric not null check (amount > 0),
  method      text not null,
  reference   text,
  received_on date not null,
  notes       text,
  status      text not null default 'valid' check (status in ('valid', 'void')),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists public.payment_plans (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  adm_no        text not null,
  academic_year text,
  term          text,
  total         numeric not null check (total > 0),
  start_date    date not null,
  notes         text,
  status        text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  created_by    uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at    timestamptz not null default now()
);
create table if not exists public.payment_plan_installments (
  id          uuid primary key default gen_random_uuid(),
  plan_id     uuid not null references public.payment_plans(id) on delete cascade,
  due_date    date not null,
  amount      numeric not null check (amount > 0),
  reminded_at timestamptz
);
create index if not exists ppi_plan_idx on public.payment_plan_installments (plan_id, due_date);

create table if not exists public.fee_reminders (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  title         text not null,
  message       text not null,
  channel       text not null default 'app' check (channel in ('app', 'sms', 'both')),
  filter        jsonb not null default '{}'::jsonb,
  scheduled_for timestamptz,
  status        text not null default 'scheduled' check (status in ('scheduled', 'sent', 'cancelled')),
  recipients    int,
  sms_queued    int,
  sent_at       timestamptz,
  created_by    uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at    timestamptz not null default now()
);

create table if not exists public.sms_outbox (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  phone        text not null,
  message      text not null,
  status       text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  provider_ref text,
  error        text,
  related      text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
create index if not exists sms_outbox_status_idx on public.sms_outbox (status, created_at);

create table if not exists public.cash_days (
  school_id      uuid not null references public.schools(id) on delete cascade,
  day            date not null,
  expected       jsonb,
  expected_cash  numeric not null default 0,
  counted_cash   numeric not null default 0,
  variance       numeric not null default 0,
  notes          text,
  closed_by      uuid references auth.users(id) on delete set null,
  closed_by_name text,
  closed_at      timestamptz not null default now(),
  primary key (school_id, day)
);

create table if not exists public.bank_deposits (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  deposit_no     text not null,
  bank_account   text not null,
  deposited_on   date not null,
  cash_amount    numeric not null default 0,
  cheque_amount  numeric not null default 0,
  total          numeric not null default 0,
  slip_ref       text,
  status         text not null default 'pending' check (status in ('pending', 'confirmed', 'void')),
  notes          text,
  created_by     uuid references auth.users(id) on delete set null,
  created_by_name text,
  created_at     timestamptz not null default now(),
  confirmed_by   uuid references auth.users(id) on delete set null,
  confirmed_at   timestamptz
);

create table if not exists public.statement_imports (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null references public.schools(id) on delete cascade,
  kind                 text not null check (kind in ('mpesa', 'bank')),
  file_name            text,
  period_from          date,
  period_to            date,
  line_count           int not null default 0,
  matched              int not null default 0,
  missing_in_system    int not null default 0,
  amount_mismatch      int not null default 0,
  missing_in_statement int not null default 0,
  created_by           uuid references auth.users(id) on delete set null,
  created_at           timestamptz not null default now()
);
create table if not exists public.statement_lines (
  id             uuid primary key default gen_random_uuid(),
  import_id      uuid not null references public.statement_imports(id) on delete cascade,
  school_id      uuid not null,
  line_no        int not null,
  trans_date     timestamptz,
  reference      text,
  details        text,
  payer          text,
  account        text,
  amount         numeric not null,
  status         text not null check (status in ('matched', 'missing', 'mismatch', 'posted', 'ignored', 'not_income')),
  fee_payment_id uuid references public.fee_payments(id) on delete set null,
  system_amount  numeric
);
create index if not exists statement_lines_import_idx on public.statement_lines (import_id, line_no);

create table if not exists public.expense_categories (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  gl_code    text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists expense_categories_uq on public.expense_categories (school_id, lower(name));

create table if not exists public.suppliers (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  phone        text,
  email        text,
  kra_pin      text,
  bank_details text,
  notes        text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.expenses (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  voucher_no       text not null,
  category_id      uuid references public.expense_categories(id) on delete set null,
  supplier_id      uuid references public.suppliers(id) on delete set null,
  description      text not null,
  amount           numeric not null check (amount > 0),
  method           text check (method is null or method in ('Cash', 'Petty cash', 'Bank', 'M-PESA', 'Cheque')),
  reference        text,
  spent_on         date not null,
  academic_year    text,
  term             text,
  attachment_path  text,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paid', 'void')),
  requested_by     uuid references auth.users(id) on delete set null,
  requested_by_name text,
  approved_by      uuid references auth.users(id) on delete set null,
  approved_by_name text,
  approved_at      timestamptz,
  paid_by          uuid references auth.users(id) on delete set null,
  paid_at          timestamptz,
  paid_on          date,
  decision_note    text,
  created_at       timestamptz not null default now()
);
create index if not exists expenses_school_idx on public.expenses (school_id, spent_on desc);

create table if not exists public.petty_cash_topups (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  amount        numeric not null check (amount > 0),
  source_method text not null default 'Cash',
  reference     text,
  topped_on     date not null,
  notes         text,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);

create table if not exists public.other_income (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  receipt_no   text not null,
  category     text not null,
  payer        text,
  adm_no       text,
  amount       numeric not null check (amount > 0),
  method       text not null,
  reference    text,
  received_on  date not null,
  notes        text,
  status       text not null default 'valid' check (status in ('valid', 'void')),
  void_reason  text,
  verify_code  text not null default upper(substr(md5(gen_random_uuid()::text), 1, 10)),
  deposit_id   uuid,
  recorded_by  uuid references auth.users(id) on delete set null,
  recorded_by_name text,
  created_at   timestamptz not null default now()
);
create unique index if not exists other_income_verify_uq on public.other_income (verify_code);

create table if not exists public.budgets (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  academic_year text not null,
  term          text not null default '',   -- '' = whole year
  category_id   uuid not null references public.expense_categories(id) on delete cascade,
  amount        numeric not null check (amount >= 0),
  created_at    timestamptz not null default now()
);
create unique index if not exists budgets_uq on public.budgets (school_id, academic_year, term, category_id);

create table if not exists public.clearance_certificates (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  cert_no       text not null,
  adm_no        text not null,
  purpose       text not null,
  academic_year text,
  term          text,
  percent_paid  numeric,
  balance       numeric,
  verify_code   text not null default upper(substr(md5(gen_random_uuid()::text), 1, 10)),
  valid_until   date,
  issued_by     uuid references auth.users(id) on delete set null,
  issued_by_name text,
  issued_at     timestamptz not null default now()
);
create unique index if not exists clearance_verify_uq on public.clearance_certificates (verify_code);

-- 3. Row security --------------------------------------------------------------------------
do $$
declare v_tbl text;
begin
  -- Finance staff of the school read; writes only through functions.
  foreach v_tbl in array array['finance_audit', 'finance_requests', 'payment_allocations', 'fee_adjustments',
      'sponsor_payments', 'fee_reminders', 'sms_outbox', 'cash_days', 'bank_deposits', 'statement_imports',
      'statement_lines', 'expenses', 'petty_cash_topups', 'other_income', 'clearance_certificates',
      'invoices', 'payment_plans', 'student_discounts', 'finance_counters'] loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v_tbl);
    execute format('grant select on public.%I to authenticated', v_tbl);
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_record_payments()))$f$, v_tbl);
  end loop;

  -- Simple setup tables: finance managers edit directly.
  foreach v_tbl in array array['finance_settings', 'fee_items', 'fee_structure', 'student_finance',
      'student_fee_items', 'sponsors', 'sponsorships', 'expense_categories', 'suppliers', 'budgets'] loop
    execute format('alter table public.%I enable row level security', v_tbl);
    execute format('revoke all on public.%I from anon', v_tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', v_tbl);
    execute format('drop policy if exists %1$s_staff_read on public.%1$I', v_tbl);
    execute format('drop policy if exists %1$s_manage on public.%1$I', v_tbl);
    execute format($f$create policy %1$s_staff_read on public.%1$I for select to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_record_payments()))$f$, v_tbl);
    execute format($f$create policy %1$s_manage on public.%1$I for all to authenticated
                     using (school_id = (select public._staff_school()) and (select public.can_manage_fees()))
                     with check (school_id = (select public._staff_school()) and (select public.can_manage_fees()))$f$, v_tbl);
  end loop;
end $$;

-- Families read their own child's bills, plans and certificates.
drop policy if exists invoices_family_read on public.invoices;
create policy invoices_family_read on public.invoices for select to authenticated
  using (status = 'open' and (select public.can_see_student(adm_no)));
alter table public.invoice_lines enable row level security;
revoke all on public.invoice_lines from anon;
revoke insert, update, delete, truncate on public.invoice_lines from authenticated;
grant select on public.invoice_lines to authenticated;
drop policy if exists invoice_lines_read on public.invoice_lines;
create policy invoice_lines_read on public.invoice_lines for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id
                  and ((i.school_id = (select public._staff_school()) and (select public.can_record_payments()))
                       or (i.status = 'open' and public.can_see_student(i.adm_no)))));
drop policy if exists payment_plans_family_read on public.payment_plans;
create policy payment_plans_family_read on public.payment_plans for select to authenticated
  using ((select public.can_see_student(adm_no)));
alter table public.payment_plan_installments enable row level security;
revoke all on public.payment_plan_installments from anon;
revoke insert, update, delete, truncate on public.payment_plan_installments from authenticated;
grant select on public.payment_plan_installments to authenticated;
drop policy if exists ppi_read on public.payment_plan_installments;
create policy ppi_read on public.payment_plan_installments for select to authenticated
  using (exists (select 1 from public.payment_plans p where p.id = plan_id
                  and ((p.school_id = (select public._staff_school()) and (select public.can_record_payments()))
                       or public.can_see_student(p.adm_no))));
drop policy if exists fee_adjustments_family_read on public.fee_adjustments;
create policy fee_adjustments_family_read on public.fee_adjustments for select to authenticated
  using (status = 'valid' and (select public.can_see_student(adm_no)));
drop policy if exists clearance_family_read on public.clearance_certificates;
create policy clearance_family_read on public.clearance_certificates for select to authenticated
  using ((select public.can_see_student(adm_no)));
-- Families keep seeing payments (existing policy), but not voided ones.
drop policy if exists fee_payments_read on public.fee_payments;
create policy fee_payments_read on public.fee_payments for select to authenticated
  using ((school_id = (select public._staff_school()) and (select public.can_record_payments()))
         or (status = 'valid' and (select public.can_see_student(adm_no))));

-- Expense receipts / attachments (private bucket, folder = school id).
insert into storage.buckets (id, name, public)
values ('finance-docs', 'finance-docs', false)
on conflict (id) do nothing;
drop policy if exists finance_docs_read on storage.objects;
drop policy if exists finance_docs_write on storage.objects;
create policy finance_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'finance-docs' and (storage.foldername(name))[1] = (select public._staff_school())::text
         and (select public.can_record_payments()));
create policy finance_docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'finance-docs' and (storage.foldername(name))[1] = (select public._staff_school())::text
              and (select public.can_record_payments()));

-- 4. Audit trail (triggers) -------------------------------------------------------------------
create or replace function public._finance_audit_trg()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_new jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_changes jsonb := '{}'::jsonb;
  v_school uuid;
  k text;
begin
  -- Derived paid_fees recalculation is not a human change.
  if tg_table_name = 'fees' and current_setting('finance.realloc', true) = '1' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_new) loop
      if v_new -> k is distinct from v_old -> k and k not in ('updated_at') then
        v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', v_old -> k, 'to', v_new -> k));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then return null; end if;
  end if;
  v_school := coalesce((v_row ->> 'school_id')::uuid,
                       (select s.school_id from public.students s where s.adm_no = v_row ->> 'adm_no' limit 1));
  insert into public.finance_audit (school_id, actor, actor_name, action, entity, entity_id, adm_no, amount, details)
  values (v_school, auth.uid(), case when auth.uid() is null then 'System' else public._caller_name() end,
          lower(tg_op), tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'school_id'),
          v_row ->> 'adm_no',
          coalesce((v_row ->> 'amount')::numeric, (v_row ->> 'total_fees')::numeric, (v_row ->> 'total')::numeric),
          case tg_op when 'UPDATE' then v_changes
                     when 'INSERT' then v_new - 'consumer_key_id' - 'consumer_secret_id' - 'passkey_id' - 'callback_token' - 'raw'
                     else v_old - 'consumer_key_id' - 'consumer_secret_id' - 'passkey_id' - 'callback_token' - 'raw' end);
  return null;
end $$;
revoke execute on function public._finance_audit_trg() from public, anon, authenticated;

do $$
declare v_tbl text;
begin
  foreach v_tbl in array array['fee_payments', 'fees', 'fee_items', 'fee_structure', 'invoices', 'fee_adjustments',
      'student_discounts', 'finance_requests', 'expenses', 'other_income', 'bank_deposits', 'cash_days',
      'finance_settings', 'school_mobile_payments', 'school_bank_accounts', 'school_mpesa_settings', 'sponsors',
      'sponsor_payments', 'sponsorships', 'payment_plans', 'budgets', 'suppliers', 'expense_categories',
      'petty_cash_topups', 'student_finance', 'clearance_certificates', 'mpesa_transactions'] loop
    execute format('drop trigger if exists %1$s_finance_audit on public.%1$I', v_tbl);
    execute format('create trigger %1$s_finance_audit after insert or update or delete on public.%1$I
                    for each row execute function public._finance_audit_trg()', v_tbl);
  end loop;
end $$;

-- Changes to paid_fees made outside the allocation engine (imports, old
-- screens) are kept as "opening" money so the engine never loses them.
create or replace function public._fees_track_opening()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if current_setting('finance.realloc', true) = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.opening_paid := coalesce(new.opening_paid, 0) + coalesce(new.paid_fees, 0);
  elsif new.paid_fees is distinct from old.paid_fees then
    new.opening_paid := coalesce(old.opening_paid, 0) + (coalesce(new.paid_fees, 0) - coalesce(old.paid_fees, 0));
  end if;
  return new;
end $$;
revoke execute on function public._fees_track_opening() from public, anon, authenticated;
drop trigger if exists fees_track_opening on public.fees;
create trigger fees_track_opening before insert or update of paid_fees on public.fees
  for each row execute function public._fees_track_opening();

select set_config('finance.realloc', '1', false);  -- no audit noise for the backfill
-- Backfill opening_paid once: what each row shows as paid minus the app
-- payments that were posted to it (payments store the row's term / year).
update public.fees f
   set opening_paid = coalesce(f.paid_fees, 0) - coalesce((
         select sum(p.amount) from public.fee_payments p
          where p.adm_no = f.adm_no and p.term is not distinct from f.term
            and p.academic_year is not distinct from f.academic_year), 0)
 where f.opening_paid is null;
select set_config('finance.realloc', '0', false);

-- 5. Core helpers -------------------------------------------------------------------------------
alter table public.fee_payments add column if not exists print_count int not null default 0;

-- Duplicate references only matter among valid payments (a voided M-PESA code
-- can be recorded again against the right student).
drop index if exists public.fee_payments_reference_uq;
create unique index if not exists fee_payments_reference_valid_uq
  on public.fee_payments (school_id, upper(reference)) where reference is not null and status = 'valid';

create or replace function public._today()
returns date language sql stable as $$ select (now() at time zone 'Africa/Nairobi')::date $$;

-- Next document number: RCT-2026-00001, INV-2026-00001, …
create or replace function public._next_no(p_school uuid, p_kind text)
returns text
language plpgsql security definer
set search_path = public
as $$
declare v_year int := extract(year from public._today())::int; v_last int;
begin
  insert into public.finance_counters (school_id, kind, year, last)
  values (p_school, p_kind, v_year,
          case when p_kind = 'RCT' then coalesce((
            select max(substring(receipt_no from '^RCT-' || v_year || '-(\d+)$')::int)
              from public.fee_payments where school_id = p_school), 0) else 0 end)
  on conflict (school_id, kind, year) do nothing;
  update public.finance_counters set last = last + 1
   where school_id = p_school and kind = p_kind and year = v_year
  returning last into v_last;
  return p_kind || '-' || v_year || '-' || lpad(v_last::text, 5, '0');
end $$;

create or replace function public._fin_audit(p_school uuid, p_action text, p_entity text, p_id text,
                                             p_adm text, p_amount numeric, p_details jsonb)
returns void language sql security definer set search_path = public
as $$
  insert into public.finance_audit (school_id, actor, actor_name, action, entity, entity_id, adm_no, amount, details)
  values (p_school, auth.uid(), case when auth.uid() is null then 'System' else public._caller_name() end,
          p_action, p_entity, p_id, p_adm, p_amount, p_details);
$$;

create or replace function public._books_locked(p_school uuid, p_day date)
returns boolean language sql stable security definer set search_path = public
as $$
  select coalesce(p_day <= (select books_locked_until from public.finance_settings where school_id = p_school), false)
      or exists (select 1 from public.cash_days where school_id = p_school and day = p_day);
$$;

create or replace function public._norm_phone(p text)
returns text language sql immutable
as $$
  select case
    when d ~ '^254[17]\d{8}$' then d
    when d ~ '^0[17]\d{8}$' then '254' || substr(d, 2)
    when d ~ '^[17]\d{8}$' then '254' || d
    else null end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x;
$$;

create or replace function public._parent_phone(p_adm text)
returns text language sql stable security definer set search_path = public
as $$
  select public._norm_phone(emergency_contact_phone_number)
    from public.parents where adm_no = p_adm and emergency_contact_phone_number is not null
   order by emergency_contact_is_primary desc nulls last limit 1;
$$;

create or replace function public._queue_sms(p_school uuid, p_phone text, p_message text, p_related text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_phone text := public._norm_phone(p_phone);
begin
  if v_phone is null or coalesce(btrim(p_message), '') = '' then return false; end if;
  insert into public.sms_outbox (school_id, phone, message, related) values (p_school, v_phone, left(p_message, 459), p_related);
  return true;
end $$;

-- In-app notice to a student / family (existing notifications feed).
create or replace function public._notify_student(p_school uuid, p_adm text, p_title text, p_body text)
returns void language sql security definer set search_path = public
as $$
  insert into public.notifications (title, content, recipient_type, recipient_id, school_id, created_by, created_at)
  values (p_title, p_body, 'student', p_adm, p_school, 'Finance office', now());
$$;

create or replace function public._fmt_kes(n numeric)
returns text language sql immutable
as $$ select 'KES ' || to_char(round(coalesce(n, 0)), 'FM999,999,999,990') $$;

create or replace function public._student_balance(p_adm text)
returns numeric language sql stable security definer set search_path = public
as $$ select coalesce(sum(coalesce(total_fees, 0) - coalesce(paid_fees, 0)), 0) from public.fees where adm_no = p_adm $$;

-- 6. Allocation engine ------------------------------------------------------------------------
-- Rebuilds paid_fees on every fees row of one student, and the per-item
-- allocation of every shilling: opening money stays on its own term, then
-- payments and transfers-in are applied oldest term first, by fee-item
-- priority; refunds and transfers-out come off the newest money; anything
-- left is credit on the newest term. Returns the student's balance.
create or replace function public._reallocate_student(p_school uuid, p_adm text)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  r_id text[] := '{}'; r_total numeric[] := '{}'; r_open numeric[] := '{}'; r_paid numeric[] := '{}';
  r_year text[] := '{}'; r_term text[] := '{}';
  l_row int[] := '{}'; l_id uuid[] := '{}'; l_item uuid[] := '{}'; l_label text[] := '{}'; l_rem numeric[] := '{}';
  p_id uuid[] := '{}'; p_amt numeric[] := '{}'; p_src text[] := '{}';
  f record; l record; p record;
  nr int := 0; nl int := 0; np int := 0; first_l int; i int; j int; k int;
  v_inv uuid; v_credit numeric; v_take numeric; v_amt numeric; v_lines numeric; v_extra numeric;
  v_deduct numeric := 0; v_overflow numeric := 0; v_balance numeric;
begin
  perform set_config('finance.realloc', '1', true);
  delete from public.payment_allocations where school_id = p_school and adm_no = p_adm;

  for f in select id::text as id, coalesce(total_fees, 0) as total, coalesce(opening_paid, 0) as opening,
                  term, academic_year
             from public.fees where adm_no = p_adm
            order by academic_year nulls first, term nulls first, created_at nulls first, id::text loop
    nr := nr + 1;
    r_id[nr] := f.id; r_total[nr] := f.total; r_open[nr] := f.opening; r_paid[nr] := 0;
    r_year[nr] := f.academic_year; r_term[nr] := f.term;
    first_l := nl + 1;
    v_lines := 0;

    select id into v_inv from public.invoices
     where school_id = p_school and adm_no = p_adm and status = 'open'
       and academic_year is not distinct from f.academic_year and term is not distinct from f.term
     limit 1;
    if v_inv is not null then
      -- Discounts / credit notes on the invoice reduce its charges by priority.
      v_credit := coalesce((select -sum(amount) from public.invoice_lines where invoice_id = v_inv and amount < 0), 0);
      for l in select id, fee_item_id, description, amount from public.invoice_lines
                where invoice_id = v_inv and amount > 0 order by priority, created_at, id loop
        v_take := least(l.amount, v_credit);
        v_credit := v_credit - v_take;
        if l.amount - v_take > 0 then
          nl := nl + 1;
          l_row[nl] := nr; l_id[nl] := l.id; l_item[nl] := l.fee_item_id; l_label[nl] := l.description;
          l_rem[nl] := l.amount - v_take;
          v_lines := v_lines + l_rem[nl];
        end if;
      end loop;
    end if;

    -- Billed amount the invoice doesn't explain (imports, manual edits).
    v_extra := f.total - v_lines;
    if v_extra > 0.004 then
      nl := nl + 1;
      l_row[nl] := nr; l_id[nl] := null; l_item[nl] := null;
      l_label[nl] := trim(both ' ' from 'Fees ' || coalesce(f.term, '') || ' ' || coalesce(f.academic_year, ''));
      l_rem[nl] := v_extra;
    elsif v_extra < -0.004 then
      v_extra := -v_extra;
      j := nl;
      while v_extra > 0.004 and j >= first_l loop
        v_take := least(l_rem[j], v_extra);
        l_rem[j] := l_rem[j] - v_take; v_extra := v_extra - v_take; j := j - 1;
      end loop;
    end if;

    -- Opening money stays on its own term first.
    if f.opening > 0 then
      v_amt := f.opening;
      j := first_l;
      while v_amt > 0.004 and j <= nl loop
        if l_rem[j] > 0.004 then
          v_take := least(l_rem[j], v_amt);
          insert into public.payment_allocations (school_id, adm_no, source, fees_row, invoice_line_id, fee_item_id,
                                                  label, academic_year, term, amount)
          values (p_school, p_adm, 'opening', f.id, l_id[j], l_item[j], l_label[j], f.academic_year, f.term, v_take);
          l_rem[j] := l_rem[j] - v_take; v_amt := v_amt - v_take; r_paid[nr] := r_paid[nr] + v_take;
        end if;
        j := j + 1;
      end loop;
      if v_amt > 0.004 then  -- opening overpayment joins the pool
        np := np + 1; p_id[np] := null; p_amt[np] := v_amt; p_src[np] := 'opening';
      end if;
    elsif f.opening < 0 then
      v_deduct := v_deduct - f.opening;
    end if;
  end loop;

  -- Money in, oldest first.
  for p in select x.id, x.amount, x.src from (
             select id, amount, 'payment'::text as src, paid_on as d, created_at
               from public.fee_payments where school_id = p_school and adm_no = p_adm and status = 'valid'
             union all
             select id, amount, 'transfer_in', effective_on, created_at
               from public.fee_adjustments where school_id = p_school and adm_no = p_adm and status = 'valid'
                and kind = 'transfer_in') x
           order by x.d, x.created_at loop
    np := np + 1; p_id[np] := p.id; p_amt[np] := p.amount; p_src[np] := p.src;
  end loop;

  -- Money out (refunds, transfers to siblings) comes off the newest money.
  v_deduct := v_deduct + coalesce((select sum(amount) from public.fee_adjustments
                                    where school_id = p_school and adm_no = p_adm and status = 'valid'
                                      and kind in ('refund', 'transfer_out')), 0);
  k := np;
  while v_deduct > 0.004 and k >= 1 loop
    v_take := least(p_amt[k], v_deduct);
    p_amt[k] := p_amt[k] - v_take; v_deduct := v_deduct - v_take; k := k - 1;
  end loop;

  j := 1;
  for k in 1 .. np loop
    v_amt := p_amt[k];
    while v_amt > 0.004 and j <= nl loop
      if l_rem[j] <= 0.004 then j := j + 1; continue; end if;
      v_take := least(l_rem[j], v_amt);
      insert into public.payment_allocations (school_id, adm_no, source, fee_payment_id, fees_row, invoice_line_id,
                                              fee_item_id, label, academic_year, term, amount)
      values (p_school, p_adm, case p_src[k] when 'payment' then 'payment' when 'transfer_in' then 'transfer_in' else 'opening' end,
              case when p_src[k] = 'payment' then p_id[k] end, r_id[l_row[j]], l_id[j], l_item[j], l_label[j],
              r_year[l_row[j]], r_term[l_row[j]], v_take);
      l_rem[j] := l_rem[j] - v_take; v_amt := v_amt - v_take; r_paid[l_row[j]] := r_paid[l_row[j]] + v_take;
    end loop;
    if v_amt > 0.004 then
      insert into public.payment_allocations (school_id, adm_no, source, fee_payment_id, fees_row, label,
                                              academic_year, term, amount)
      values (p_school, p_adm, 'credit', case when p_src[k] = 'payment' then p_id[k] end,
              case when nr > 0 then r_id[nr] end, 'Prepayment / credit',
              case when nr > 0 then r_year[nr] end, case when nr > 0 then r_term[nr] end, v_amt);
      v_overflow := v_overflow + v_amt;
    end if;
  end loop;

  for i in 1 .. nr loop
    update public.fees
       set paid_fees = r_paid[i] + case when i = nr then v_overflow else 0 end
     where adm_no = p_adm and id::text = r_id[i]
       and paid_fees is distinct from r_paid[i] + case when i = nr then v_overflow else 0 end;
  end loop;

  select coalesce(sum(coalesce(total_fees, 0) - coalesce(paid_fees, 0)), 0) into v_balance
    from public.fees where adm_no = p_adm;
  if nr = 0 then
    v_balance := -coalesce((select sum(amount) from public.payment_allocations
                             where school_id = p_school and adm_no = p_adm), 0);
  end if;
  perform set_config('finance.realloc', '0', true);
  return v_balance;
end $$;

-- 7. Posting a payment ------------------------------------------------------------------------
create or replace function public._post_payment(
  p_school uuid, p_adm_no text, p_amount numeric, p_method text, p_reference text,
  p_paid_on date, p_source text, p_by uuid, p_extra jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_adm text := btrim(p_adm_no);
  v_ref text := nullif(btrim(p_reference), '');
  v_newest record; v_receipt text; v_id uuid; v_balance numeric; v_code text;
  v_student record; v_set public.finance_settings;
  v_extra jsonb := coalesce(p_extra, '{}'::jsonb);
begin
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above zero'; end if;
  if p_method not in ('M-PESA', 'Bank', 'Cash', 'Cheque', 'Other') then raise exception 'Unknown payment method'; end if;
  select name, class into v_student from public.students where adm_no = v_adm and school_id = p_school;
  if not found then raise exception 'No student % at this school', v_adm; end if;
  if v_ref is not null then
    perform pg_advisory_xact_lock(hashtext('payref:' || p_school || ':' || upper(v_ref)));
    if exists (select 1 from public.fee_payments
                where school_id = p_school and upper(reference) = upper(v_ref) and status = 'valid') then
      raise exception 'A payment with reference % is already recorded', v_ref using errcode = '23505';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('student-money:' || v_adm));
  select term, academic_year into v_newest from public.fees where adm_no = v_adm
   order by academic_year desc nulls last, term desc nulls last, created_at desc nulls last limit 1;
  if not found then
    raise exception 'No fee record for % yet. Bill the term or import fees first.', v_adm using errcode = 'P0002';
  end if;

  v_receipt := public._next_no(p_school, 'RCT');
  insert into public.fee_payments (school_id, adm_no, amount, method, reference, term, academic_year, paid_on,
                                   receipt_no, recorded_by, source, payer_name, payer_phone, notes, cheque_no,
                                   cheque_bank, cheque_status, sponsor_payment_id, cashier_name)
  values (p_school, v_adm, p_amount, p_method, v_ref,
          coalesce(nullif(v_extra ->> 'term', ''), v_newest.term),
          coalesce(nullif(v_extra ->> 'academic_year', ''), v_newest.academic_year),
          coalesce(p_paid_on, public._today()), v_receipt, p_by, coalesce(p_source, 'desk'),
          nullif(btrim(v_extra ->> 'payer_name'), ''), public._norm_phone(v_extra ->> 'payer_phone'),
          nullif(btrim(v_extra ->> 'notes'), ''), nullif(btrim(v_extra ->> 'cheque_no'), ''),
          nullif(btrim(v_extra ->> 'cheque_bank'), ''), case when p_method = 'Cheque' then 'pending' end,
          nullif(v_extra ->> 'sponsor_payment_id', '')::uuid,
          coalesce(nullif(v_extra ->> 'cashier_name', ''),
                   case when p_source = 'stk' then 'M-PESA (app)' when p_source = 'c2b' then 'M-PESA (paybill)'
                        when p_by is null then 'System' else public._caller_name() end))
  returning id, verify_code into v_id, v_code;

  v_balance := public._reallocate_student(p_school, v_adm);
  update public.fee_payments set balance_after = v_balance where id = v_id;

  -- Receipt notice to the family.
  select * into v_set from public.finance_settings where school_id = p_school;
  if coalesce(v_set.auto_notify_receipts, true) and coalesce((v_extra ->> 'silent')::boolean, false) = false then
    perform public._notify_student(p_school, v_adm, 'Payment received',
      format('%s received for %s (%s) on %s. Receipt %s. %s',
             public._fmt_kes(p_amount), v_student.name, v_adm, to_char(coalesce(p_paid_on, public._today()), 'DD Mon YYYY'),
             v_receipt, case when v_balance > 0 then 'Balance ' || public._fmt_kes(v_balance) || '.'
                             when v_balance < 0 then 'Credit ' || public._fmt_kes(-v_balance) || '.'
                             else 'Fees fully paid. Thank you.' end));
    if coalesce(v_set.sms_enabled, false) then
      perform public._queue_sms(p_school, coalesce(public._norm_phone(v_extra ->> 'payer_phone'), public._parent_phone(v_adm)),
        format('%s received for %s. Rcpt %s. Bal %s. Verify code %s',
               public._fmt_kes(p_amount), v_student.name, v_receipt, public._fmt_kes(greatest(v_balance, 0)), v_code),
        'receipt:' || v_receipt);
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'receipt_no', v_receipt, 'balance', v_balance, 'verify_code', v_code,
                            'term', v_newest.term, 'academic_year', v_newest.academic_year);
end $$;

-- Old entry point (M-PESA functions use it).
create or replace function public._insert_fee_payment(
  p_school uuid, p_adm_no text, p_amount numeric, p_method text, p_reference text,
  p_paid_on date, p_term text, p_academic_year text, p_source text, p_by uuid)
returns jsonb
language sql security definer
set search_path = public
as $$
  select public._post_payment(p_school, p_adm_no, p_amount, p_method, p_reference, p_paid_on, p_source, p_by,
                              jsonb_build_object('term', p_term, 'academic_year', p_academic_year));
$$;

drop function if exists public.record_fee_payment(text, numeric, text, text, date, text, text);
create or replace function public.record_fee_payment(
  p_adm_no text, p_amount numeric, p_method text default 'M-PESA', p_reference text default null,
  p_paid_on date default null, p_term text default null, p_academic_year text default null,
  p_payer_name text default null, p_payer_phone text default null, p_notes text default null,
  p_cheque_no text default null, p_cheque_bank text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_day date := coalesce(p_paid_on, public._today());
  v_res jsonb;
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can record payments' using errcode = '42501';
  end if;
  if v_day > public._today() then raise exception 'The payment date can''t be in the future'; end if;
  if public._books_locked(v_school, v_day) then
    raise exception 'The books for % are closed. Ask the Director to reopen them.', to_char(v_day, 'DD Mon YYYY');
  end if;
  if v_day < public._today() and not public.can_approve_finance() then
    raise exception 'APPROVAL_REQUIRED: Back-dated payments need approval. Send it for approval instead.';
  end if;
  if p_method = 'M-PESA' and nullif(btrim(p_reference), '') is null then
    raise exception 'Enter the M-PESA transaction code';
  end if;
  if p_method = 'Cheque' and nullif(btrim(p_cheque_no), '') is null then
    raise exception 'Enter the cheque number';
  end if;
  v_res := public._post_payment(v_school, p_adm_no, p_amount, p_method,
                                coalesce(nullif(btrim(p_reference), ''), case when p_method = 'Cheque' then 'CHQ ' || btrim(p_cheque_no) end),
                                v_day, 'desk', auth.uid(),
                                jsonb_build_object('term', p_term, 'academic_year', p_academic_year,
                                                   'payer_name', p_payer_name, 'payer_phone', p_payer_phone,
                                                   'notes', p_notes, 'cheque_no', p_cheque_no, 'cheque_bank', p_cheque_bank));
  if p_method = 'M-PESA' then
    insert into public.mpesa_transactions (school_id, trans_id, source, amount, matched_adm_no,
                                           fee_payment_id, status, note, resolved_by)
    values (v_school, upper(btrim(p_reference)), 'c2b', p_amount, btrim(p_adm_no),
            (v_res ->> 'id')::uuid, 'applied', 'Recorded at the fee desk', auth.uid())
    on conflict (school_id, upper(trans_id)) do update
       set status = 'applied', matched_adm_no = excluded.matched_adm_no,
           fee_payment_id = excluded.fee_payment_id, note = excluded.note, resolved_by = excluded.resolved_by
     where public.mpesa_transactions.status = 'unmatched';
  end if;
  return v_res;
end $$;

-- 8. Approvals (two-person rule) ---------------------------------------------------------------
create or replace function public._fees_row_for(p_adm text, p_year text, p_term text)
returns text language sql stable security definer set search_path = public
as $$
  select id::text from public.fees
   where adm_no = p_adm
     and (p_year is null or academic_year = p_year)
     and (p_term is null or term = p_term)
   order by academic_year desc nulls last, term desc nulls last, created_at desc nulls last
   limit 1;
$$;

create or replace function public._money_in(p_school uuid, p_adm text)
returns numeric language sql stable security definer set search_path = public
as $$
  select coalesce((select sum(coalesce(opening_paid, 0)) from public.fees where adm_no = p_adm), 0)
       + coalesce((select sum(amount) from public.fee_payments where school_id = p_school and adm_no = p_adm and status = 'valid'), 0)
       + coalesce((select sum(case when kind = 'transfer_in' then amount else -amount end) from public.fee_adjustments
                    where school_id = p_school and adm_no = p_adm and status = 'valid'
                      and kind in ('transfer_in', 'transfer_out', 'refund')), 0);
$$;

-- Add a credit / debit line to the term's invoice (if billed) and its fees row.
create or replace function public._apply_bill_change(p_school uuid, p_adm text, p_year text, p_term text,
                                                     p_delta numeric, p_kind text, p_label text, p_ref uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_row text; v_inv uuid; v_total numeric;
begin
  v_row := public._fees_row_for(p_adm, p_year, p_term);
  if v_row is null then
    if p_delta < 0 then raise exception 'There is no bill for % to credit', p_adm; end if;
    insert into public.fees (adm_no, total_fees, paid_fees, term, academic_year)
    values (p_adm, 0, 0, p_term, coalesce(p_year, extract(year from public._today())::text));
    v_row := public._fees_row_for(p_adm, p_year, p_term);
  end if;
  select coalesce(total_fees, 0) into v_total from public.fees where id::text = v_row and adm_no = p_adm;
  if v_total + p_delta < -0.004 then
    raise exception 'That would take the bill below zero (billed %)', public._fmt_kes(v_total);
  end if;
  update public.fees set total_fees = coalesce(total_fees, 0) + p_delta where id::text = v_row and adm_no = p_adm;

  select i.id into v_inv from public.invoices i join public.fees f on f.adm_no = i.adm_no
     and f.academic_year is not distinct from i.academic_year and f.term is not distinct from i.term
   where i.school_id = p_school and i.adm_no = p_adm and i.status = 'open' and f.id::text = v_row limit 1;
  if v_inv is not null then
    insert into public.invoice_lines (invoice_id, description, kind, amount, priority, ref_id)
    values (v_inv, p_label, p_kind, p_delta, 1000, p_ref);
    update public.invoices set
      discount_total = discount_total + case when p_delta < 0 then -p_delta else 0 end,
      subtotal = subtotal + case when p_delta > 0 then p_delta else 0 end,
      total = total + p_delta
     where id = v_inv;
  end if;
end $$;

create or replace function public._execute_finance_request(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  q public.finance_requests;
  v jsonb; v_pay public.fee_payments; v_doc text; v_adj uuid; v_adj2 uuid; v_res jsonb; v_to text;
  v_year text; v_term text; v_bal numeric;
begin
  select * into q from public.finance_requests where id = p_id for update;
  v := q.payload;
  v_year := nullif(v ->> 'academic_year', ''); v_term := nullif(v ->> 'term', '');

  if q.kind = 'void_payment' then
    select * into v_pay from public.fee_payments where id = (v ->> 'payment_id')::uuid and school_id = q.school_id for update;
    if not found or v_pay.status <> 'valid' then raise exception 'That payment is not valid any more'; end if;
    if public._books_locked(q.school_id, v_pay.paid_on) and not public._is_director() then
      raise exception 'The books for % are closed. Only the Director can void it.', v_pay.paid_on;
    end if;
    update public.fee_payments set status = 'void', void_reason = q.reason, voided_by = auth.uid(), voided_at = now()
     where id = v_pay.id;
    -- A Safaricom-confirmed M-PESA payment goes back to the unmatched list to be
    -- re-assigned; a code typed at the desk is simply released.
    update public.mpesa_transactions
       set status = case when v_pay.source in ('stk', 'c2b') then 'unmatched' else 'ignored' end,
           fee_payment_id = null, matched_adm_no = null,
           note = 'Payment ' || v_pay.receipt_no || ' voided: ' || q.reason
     where school_id = q.school_id and fee_payment_id = v_pay.id;
    delete from public.payment_allocations where fee_payment_id = v_pay.id;
    v_bal := public._reallocate_student(q.school_id, v_pay.adm_no);
    return jsonb_build_object('receipt_no', v_pay.receipt_no, 'balance', v_bal);

  elsif q.kind = 'backdate_payment' then
    v_res := public._post_payment(q.school_id, q.adm_no, q.amount, v ->> 'method', v ->> 'reference',
                                  (v ->> 'paid_on')::date, 'desk', q.requested_by, v || jsonb_build_object('cashier_name', q.requested_by_name));
    if v ->> 'method' = 'M-PESA' then
      insert into public.mpesa_transactions (school_id, trans_id, source, amount, matched_adm_no, fee_payment_id, status, note, resolved_by)
      values (q.school_id, upper(btrim(v ->> 'reference')), 'c2b', q.amount, q.adm_no, (v_res ->> 'id')::uuid,
              'applied', 'Recorded at the fee desk', q.requested_by)
      on conflict (school_id, upper(trans_id)) do update
         set status = 'applied', matched_adm_no = excluded.matched_adm_no, fee_payment_id = excluded.fee_payment_id
       where public.mpesa_transactions.status = 'unmatched';
    end if;
    return v_res;

  elsif q.kind = 'discount' then
    insert into public.student_discounts (school_id, adm_no, fee_item_id, kind, value, academic_year, term, reason, request_id, created_by)
    values (q.school_id, q.adm_no, nullif(v ->> 'fee_item_id', '')::uuid, v ->> 'kind', (v ->> 'value')::numeric,
            v_year, v_term, q.reason, q.id, q.requested_by)
    returning id into v_adj;
    -- Re-bill the student's current invoice so the discount shows now.
    if v_year is not null and v_term is not null and exists (
         select 1 from public.invoices where school_id = q.school_id and adm_no = q.adm_no and status = 'open'
            and academic_year = v_year and term = v_term) then
      perform public._bill_student(q.school_id, q.adm_no, v_year, v_term, null, true);
    end if;
    return jsonb_build_object('discount_id', v_adj, 'balance', public._student_balance(q.adm_no));

  elsif q.kind in ('credit_note', 'waiver', 'debit_note') then
    v_doc := public._next_no(q.school_id, case q.kind when 'credit_note' then 'CRN' when 'waiver' then 'WVR' else 'DBN' end);
    insert into public.fee_adjustments (school_id, doc_no, kind, adm_no, amount, academic_year, term, reason, request_id,
                                        created_by, created_by_name)
    values (q.school_id, v_doc, q.kind, q.adm_no, q.amount, v_year, v_term, q.reason, q.id, q.requested_by, q.requested_by_name)
    returning id into v_adj;
    perform public._apply_bill_change(q.school_id, q.adm_no, v_year, v_term,
                                      case when q.kind = 'debit_note' then q.amount else -q.amount end,
                                      case when q.kind = 'debit_note' then 'debit' else 'credit' end,
                                      initcap(replace(q.kind, '_', ' ')) || ' ' || v_doc || ': ' || q.reason, v_adj);
    v_bal := public._reallocate_student(q.school_id, q.adm_no);
    return jsonb_build_object('doc_no', v_doc, 'balance', v_bal);

  elsif q.kind = 'refund' then
    if q.amount > public._money_in(q.school_id, q.adm_no) + 0.004 then
      raise exception 'Refund is more than the money received for %', q.adm_no;
    end if;
    v_doc := public._next_no(q.school_id, 'RFD');
    insert into public.fee_adjustments (school_id, doc_no, kind, adm_no, amount, method, reference, reason, request_id,
                                        created_by, created_by_name)
    values (q.school_id, v_doc, 'refund', q.adm_no, q.amount, v ->> 'method', v ->> 'reference', q.reason, q.id,
            q.requested_by, q.requested_by_name);
    v_bal := public._reallocate_student(q.school_id, q.adm_no);
    return jsonb_build_object('doc_no', v_doc, 'balance', v_bal);

  elsif q.kind = 'transfer' then
    v_to := btrim(v ->> 'to_adm_no');
    if not exists (select 1 from public.students where adm_no = v_to and school_id = q.school_id) then
      raise exception 'No student % at this school', v_to;
    end if;
    if q.amount > public._money_in(q.school_id, q.adm_no) + 0.004 then
      raise exception 'Transfer is more than the money received for %', q.adm_no;
    end if;
    v_doc := public._next_no(q.school_id, 'TRF');
    insert into public.fee_adjustments (school_id, doc_no, kind, adm_no, amount, related_adm_no, reason, request_id, created_by, created_by_name)
    values (q.school_id, v_doc, 'transfer_out', q.adm_no, q.amount, v_to, q.reason, q.id, q.requested_by, q.requested_by_name)
    returning id into v_adj;
    insert into public.fee_adjustments (school_id, doc_no, kind, adm_no, amount, related_adm_no, related_id, reason, request_id, created_by, created_by_name)
    values (q.school_id, v_doc, 'transfer_in', v_to, q.amount, q.adm_no, v_adj, q.reason, q.id, q.requested_by, q.requested_by_name)
    returning id into v_adj2;
    update public.fee_adjustments set related_id = v_adj2 where id = v_adj;
    perform public._reallocate_student(q.school_id, q.adm_no);
    perform public._reallocate_student(q.school_id, v_to);
    return jsonb_build_object('doc_no', v_doc, 'from_balance', public._student_balance(q.adm_no),
                              'to_balance', public._student_balance(v_to));

  elsif q.kind = 'void_other_income' then
    update public.other_income set status = 'void', void_reason = q.reason
     where id = (v ->> 'id')::uuid and school_id = q.school_id and status = 'valid';
    if not found then raise exception 'That receipt is not valid any more'; end if;
    return jsonb_build_object('voided', true);
  end if;
  raise exception 'Unknown request kind %', q.kind;
end $$;

create or replace function public.create_finance_request(
  p_kind text, p_adm_no text, p_amount numeric, p_reason text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_pay public.fee_payments; v_id uuid; v_no text; v_res jsonb; v_amount numeric := p_amount; v_adm text := nullif(btrim(p_adm_no), '');
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can send requests' using errcode = '42501';
  end if;
  if p_kind not in ('void_payment', 'backdate_payment') and not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can request this' using errcode = '42501';
  end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'Give a clear reason'; end if;

  if p_kind = 'void_payment' then
    select * into v_pay from public.fee_payments where id = (p_payload ->> 'payment_id')::uuid and school_id = v_school;
    if not found or v_pay.status <> 'valid' then raise exception 'Payment not found or already void'; end if;
    if exists (select 1 from public.finance_requests where school_id = v_school and status = 'pending'
                 and kind = 'void_payment' and payload ->> 'payment_id' = v_pay.id::text) then
      raise exception 'A void request for % is already waiting', v_pay.receipt_no;
    end if;
    v_amount := v_pay.amount; v_adm := v_pay.adm_no;
    p_payload := p_payload || jsonb_build_object('receipt_no', v_pay.receipt_no);
  elsif p_kind = 'void_other_income' then
    if not exists (select 1 from public.other_income where id = (p_payload ->> 'id')::uuid and school_id = v_school and status = 'valid') then
      raise exception 'Receipt not found or already void';
    end if;
  elsif p_kind = 'backdate_payment' then
    if (p_payload ->> 'paid_on')::date > public._today() then raise exception 'The payment date can''t be in the future'; end if;
    if public._books_locked(v_school, (p_payload ->> 'paid_on')::date) then
      raise exception 'The books for that date are closed. Ask the Director to reopen them.';
    end if;
    if v_amount is null or v_amount <= 0 then raise exception 'Enter the amount'; end if;
  elsif p_kind = 'discount' then
    if p_payload ->> 'kind' not in ('percent', 'amount') or coalesce((p_payload ->> 'value')::numeric, 0) <= 0 then
      raise exception 'Enter the discount as a percentage or an amount';
    end if;
    if p_payload ->> 'kind' = 'percent' and (p_payload ->> 'value')::numeric > 100 then raise exception 'A percentage can''t be above 100'; end if;
  elsif p_kind = 'transfer' then
    if nullif(btrim(p_payload ->> 'to_adm_no'), '') is null or btrim(p_payload ->> 'to_adm_no') = v_adm then
      raise exception 'Choose the student receiving the money';
    end if;
  end if;
  if p_kind not in ('discount', 'void_other_income') and (v_amount is null or v_amount <= 0) then
    raise exception 'Enter an amount above zero';
  end if;
  if v_adm is not null and not exists (select 1 from public.students where adm_no = v_adm and school_id = v_school) then
    raise exception 'No student % at this school', v_adm;
  end if;

  v_no := public._next_no(v_school, 'REQ');
  insert into public.finance_requests (school_id, request_no, kind, adm_no, amount, reason, payload, requested_by, requested_by_name)
  values (v_school, v_no, p_kind, v_adm, v_amount, btrim(p_reason), coalesce(p_payload, '{}'::jsonb), auth.uid(), public._caller_name())
  returning id into v_id;

  -- The Director's own requests need no second signature.
  if public._is_director() then
    v_res := public._execute_finance_request(v_id);
    update public.finance_requests
       set status = 'approved', decided_by = auth.uid(), decided_by_name = public._caller_name(), decided_at = now(),
           decision_note = 'Director', result = v_res
     where id = v_id;
    return jsonb_build_object('id', v_id, 'request_no', v_no, 'status', 'approved', 'result', v_res);
  end if;
  return jsonb_build_object('id', v_id, 'request_no', v_no, 'status', 'pending');
end $$;

create or replace function public.decide_finance_request(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); q public.finance_requests; v_res jsonb;
begin
  if v_school is null or not public.can_approve_finance() then
    raise exception 'Only the Director or School Admin can approve' using errcode = '42501';
  end if;
  select * into q from public.finance_requests where id = p_id and school_id = v_school for update;
  if not found then raise exception 'Request not found'; end if;
  if q.status <> 'pending' then raise exception 'This request is already %', q.status; end if;
  if q.requested_by = auth.uid() and not public._is_director() then
    raise exception 'Someone else must approve your own request';
  end if;
  if p_approve then
    v_res := public._execute_finance_request(p_id);
    update public.finance_requests set status = 'approved', decided_by = auth.uid(), decided_by_name = public._caller_name(),
           decided_at = now(), decision_note = nullif(btrim(p_note), ''), result = v_res
     where id = p_id;
  else
    if coalesce(length(btrim(p_note)), 0) < 3 then raise exception 'Say why it is rejected'; end if;
    update public.finance_requests set status = 'rejected', decided_by = auth.uid(), decided_by_name = public._caller_name(),
           decided_at = now(), decision_note = btrim(p_note)
     where id = p_id;
  end if;
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'result', v_res);
end $$;

create or replace function public.cancel_finance_request(p_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  update public.finance_requests set status = 'cancelled', decided_by = auth.uid(), decided_by_name = public._caller_name(),
         decided_at = now(), decision_note = 'Cancelled'
   where id = p_id and school_id = public._staff_school() and status = 'pending'
     and (requested_by = auth.uid() or public.can_approve_finance());
  if not found then raise exception 'Request not found or not yours to cancel'; end if;
end $$;

-- 9. Cheques -------------------------------------------------------------------------------------
create or replace function public.set_cheque_status(p_payment_id uuid, p_status text, p_reason text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_pay public.fee_payments; v_bal numeric;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can do this' using errcode = '42501';
  end if;
  select * into v_pay from public.fee_payments where id = p_payment_id and school_id = v_school for update;
  if not found or v_pay.method <> 'Cheque' then raise exception 'Cheque payment not found'; end if;
  if p_status = 'cleared' then
    update public.fee_payments set cheque_status = 'cleared' where id = v_pay.id;
    return jsonb_build_object('status', 'cleared');
  elsif p_status = 'bounced' then
    if v_pay.status <> 'valid' then raise exception 'This payment is already void'; end if;
    if coalesce(length(btrim(p_reason)), 0) < 3 then raise exception 'Give the bank''s reason'; end if;
    update public.fee_payments set cheque_status = 'bounced', status = 'void',
           void_reason = 'Cheque bounced: ' || btrim(p_reason), voided_by = auth.uid(), voided_at = now()
     where id = v_pay.id;
    v_bal := public._reallocate_student(v_school, v_pay.adm_no);
    perform public._notify_student(v_school, v_pay.adm_no, 'Cheque returned unpaid',
      format('Cheque %s for %s (receipt %s) was returned by the bank: %s. Balance is now %s. Please contact the finance office.',
             coalesce(v_pay.cheque_no, ''), public._fmt_kes(v_pay.amount), v_pay.receipt_no, btrim(p_reason), public._fmt_kes(v_bal)));
    perform public._fin_audit(v_school, 'cheque.bounced', 'fee_payments', v_pay.id::text, v_pay.adm_no, v_pay.amount,
                              jsonb_build_object('reason', p_reason));
    return jsonb_build_object('status', 'bounced', 'balance', v_bal);
  end if;
  raise exception 'Unknown cheque status';
end $$;

-- 10. Cashbook and day close --------------------------------------------------------------------
create or replace function public.cash_day_summary(p_day date)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v jsonb;
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can see the cashbook' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'day', p_day,
    'fees_by_method', coalesce((select jsonb_object_agg(method, total) from (
        select method, sum(amount) total from public.fee_payments
         where school_id = v_school and status = 'valid' and paid_on = p_day group by method) x), '{}'::jsonb),
    'fees_by_cashier', coalesce((select jsonb_agg(jsonb_build_object('cashier', c, 'count', n, 'total', t)) from (
        select coalesce(cashier_name, '—') c, count(*) n, sum(amount) t from public.fee_payments
         where school_id = v_school and status = 'valid' and paid_on = p_day group by 1 order by 3 desc) x), '[]'::jsonb),
    'other_by_method', coalesce((select jsonb_object_agg(method, total) from (
        select method, sum(amount) total from public.other_income
         where school_id = v_school and status = 'valid' and received_on = p_day group by method) x), '{}'::jsonb),
    'expenses_by_method', coalesce((select jsonb_object_agg(coalesce(method, 'Other'), total) from (
        select method, sum(amount) total from public.expenses
         where school_id = v_school and status = 'paid' and coalesce(paid_on, spent_on) = p_day group by method) x), '{}'::jsonb),
    'cash_in', coalesce((select sum(amount) from public.fee_payments where school_id = v_school and status = 'valid'
                          and paid_on = p_day and method = 'Cash'), 0)
             + coalesce((select sum(amount) from public.other_income where school_id = v_school and status = 'valid'
                          and received_on = p_day and method = 'Cash'), 0),
    'cash_out', coalesce((select sum(amount) from public.expenses where school_id = v_school and status = 'paid'
                           and coalesce(paid_on, spent_on) = p_day and method = 'Cash'), 0)
              + coalesce((select sum(amount) from public.petty_cash_topups where school_id = v_school
                           and topped_on = p_day and source_method = 'Cash'), 0),
    'cash_banked', coalesce((select sum(cash_amount) from public.bank_deposits where school_id = v_school
                              and status <> 'void' and deposited_on = p_day), 0),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'adm_no', p.adm_no,
                              'name', s.name, 'amount', p.amount, 'method', p.method, 'reference', p.reference,
                              'cashier', p.cashier_name, 'status', p.status, 'cheque_no', p.cheque_no) order by p.created_at)
                    from public.fee_payments p left join public.students s on s.adm_no = p.adm_no
                   where p.school_id = v_school and p.paid_on = p_day), '[]'::jsonb),
    'closed', (select to_jsonb(d) from public.cash_days d where d.school_id = v_school and d.day = p_day)
  ) into v;
  return v || jsonb_build_object('expected_cash', (v ->> 'cash_in')::numeric - (v ->> 'cash_out')::numeric - (v ->> 'cash_banked')::numeric);
end $$;

create or replace function public.cashbook(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can see the cashbook' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Choose up to about a year'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'day', d.day,
      'fees', coalesce(f.total, 0), 'fees_count', coalesce(f.n, 0),
      'mpesa', coalesce(f.mpesa, 0), 'cash', coalesce(f.cash, 0), 'bank', coalesce(f.bank, 0),
      'cheque', coalesce(f.cheque, 0), 'other', coalesce(f.other, 0),
      'other_income', coalesce(o.total, 0), 'expenses', coalesce(e.total, 0),
      'closed', c.day is not null, 'variance', c.variance, 'closed_by', c.closed_by_name) order by d.day desc)
    from (select generate_series(p_from, p_to, interval '1 day')::date as day) d
    left join (select paid_on, sum(amount) total, count(*) n,
                      sum(amount) filter (where method = 'M-PESA') mpesa, sum(amount) filter (where method = 'Cash') cash,
                      sum(amount) filter (where method = 'Bank') bank, sum(amount) filter (where method = 'Cheque') cheque,
                      sum(amount) filter (where method = 'Other') other
                 from public.fee_payments where school_id = v_school and status = 'valid' and paid_on between p_from and p_to
                group by paid_on) f on f.paid_on = d.day
    left join (select received_on, sum(amount) total from public.other_income
                where school_id = v_school and status = 'valid' and received_on between p_from and p_to group by 1) o on o.received_on = d.day
    left join (select coalesce(paid_on, spent_on) dd, sum(amount) total from public.expenses
                where school_id = v_school and status = 'paid' and coalesce(paid_on, spent_on) between p_from and p_to group by 1) e on e.dd = d.day
    left join public.cash_days c on c.school_id = v_school and c.day = d.day), '[]'::jsonb);
end $$;

create or replace function public.close_cash_day(p_day date, p_counted numeric, p_notes text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v jsonb; v_expected numeric; v_var numeric;
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can close the day' using errcode = '42501';
  end if;
  if p_day > public._today() then raise exception 'You can''t close a day in the future'; end if;
  if exists (select 1 from public.cash_days where school_id = v_school and day = p_day) then
    raise exception '% is already closed', to_char(p_day, 'DD Mon YYYY');
  end if;
  if p_counted is null or p_counted < 0 then raise exception 'Enter the cash counted'; end if;
  v := public.cash_day_summary(p_day);
  v_expected := (v ->> 'expected_cash')::numeric;
  v_var := p_counted - v_expected;
  if abs(v_var) > 0.004 and coalesce(length(btrim(p_notes)), 0) < 4 then
    raise exception 'Cash is % by %. Explain the difference before closing.',
      case when v_var < 0 then 'short' else 'over' end, public._fmt_kes(abs(v_var));
  end if;
  insert into public.cash_days (school_id, day, expected, expected_cash, counted_cash, variance, notes, closed_by, closed_by_name)
  values (v_school, p_day, v - 'payments' - 'closed', v_expected, p_counted, v_var, nullif(btrim(p_notes), ''),
          auth.uid(), public._caller_name());
  return jsonb_build_object('day', p_day, 'expected_cash', v_expected, 'counted_cash', p_counted, 'variance', v_var);
end $$;

create or replace function public.reopen_cash_day(p_day date, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public._is_director() then
    raise exception 'Only the School Director can reopen a closed day' using errcode = '42501';
  end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'Give a reason'; end if;
  delete from public.cash_days where school_id = v_school and day = p_day;
  if not found then raise exception 'That day is not closed'; end if;
  perform public._fin_audit(v_school, 'day.reopened', 'cash_days', p_day::text, null, null, jsonb_build_object('reason', p_reason));
end $$;

-- Lock the books up to a date (end of term / month). Moving the date back
-- (reopening) is Director-only.
create or replace function public.lock_books(p_until date, p_reason text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_old date;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can close the books' using errcode = '42501';
  end if;
  insert into public.finance_settings (school_id) values (v_school) on conflict (school_id) do nothing;
  select books_locked_until into v_old from public.finance_settings where school_id = v_school for update;
  if (p_until is null or p_until < coalesce(v_old, p_until)) and not public._is_director() then
    raise exception 'Only the School Director can reopen closed books' using errcode = '42501';
  end if;
  if p_until > public._today() then raise exception 'You can only close the books up to today'; end if;
  perform set_config('finance.lock', '1', true);
  update public.finance_settings set books_locked_until = p_until, updated_by = auth.uid(), updated_at = now()
   where school_id = v_school;
  perform set_config('finance.lock', '', true);
  perform public._fin_audit(v_school, case when p_until is null or p_until < coalesce(v_old, p_until) then 'books.reopened' else 'books.closed' end,
                            'finance_settings', v_school::text, null, null,
                            jsonb_build_object('from', v_old, 'to', p_until, 'reason', p_reason));
  return jsonb_build_object('books_locked_until', p_until);
end $$;

-- 11. Banking -----------------------------------------------------------------------------------
create or replace function public.create_bank_deposit(p_bank_account text, p_deposited_on date, p_cash_amount numeric,
                                                      p_cheque_ids uuid[], p_slip_ref text, p_notes text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_cheques numeric; v_id uuid; v_no text; v_n int;
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can record deposits' using errcode = '42501';
  end if;
  if coalesce(btrim(p_bank_account), '') = '' then raise exception 'Choose the bank account'; end if;
  if p_deposited_on is null or p_deposited_on > public._today() then raise exception 'Enter the deposit date'; end if;
  select count(*), coalesce(sum(amount), 0) into v_n, v_cheques from public.fee_payments
   where school_id = v_school and id = any(coalesce(p_cheque_ids, '{}')) and method = 'Cheque'
     and status = 'valid' and deposit_id is null;
  if v_n <> coalesce(array_length(p_cheque_ids, 1), 0) then
    raise exception 'Some cheques are already banked or not valid';
  end if;
  if coalesce(p_cash_amount, 0) < 0 or coalesce(p_cash_amount, 0) + v_cheques <= 0 then
    raise exception 'Enter the cash amount or pick cheques';
  end if;
  v_no := public._next_no(v_school, 'DEP');
  insert into public.bank_deposits (school_id, deposit_no, bank_account, deposited_on, cash_amount, cheque_amount, total,
                                    slip_ref, notes, created_by, created_by_name)
  values (v_school, v_no, btrim(p_bank_account), p_deposited_on, coalesce(p_cash_amount, 0), v_cheques,
          coalesce(p_cash_amount, 0) + v_cheques, nullif(btrim(p_slip_ref), ''), nullif(btrim(p_notes), ''),
          auth.uid(), public._caller_name())
  returning id into v_id;
  update public.fee_payments set deposit_id = v_id where id = any(coalesce(p_cheque_ids, '{}')) and school_id = v_school;
  return jsonb_build_object('id', v_id, 'deposit_no', v_no, 'total', coalesce(p_cash_amount, 0) + v_cheques);
end $$;

create or replace function public.set_bank_deposit_status(p_id uuid, p_status text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can do this' using errcode = '42501';
  end if;
  if p_status = 'confirmed' then
    update public.bank_deposits set status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now()
     where id = p_id and school_id = v_school and status = 'pending';
    if not found then raise exception 'Deposit not found or not pending'; end if;
    update public.fee_payments set cheque_status = 'cleared'
     where deposit_id = p_id and school_id = v_school and cheque_status = 'pending';
  elsif p_status = 'void' then
    update public.bank_deposits set status = 'void' where id = p_id and school_id = v_school and status = 'pending';
    if not found then raise exception 'Only pending deposits can be cancelled'; end if;
    update public.fee_payments set deposit_id = null where deposit_id = p_id and school_id = v_school;
  else
    raise exception 'Unknown status';
  end if;
end $$;

create or replace function public.banking_overview()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_record_payments() then
    raise exception 'Only finance staff can see banking' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'cash_on_hand',
        coalesce((select sum(amount) from public.fee_payments where school_id = v_school and status = 'valid' and method = 'Cash'), 0)
      + coalesce((select sum(amount) from public.other_income where school_id = v_school and status = 'valid' and method = 'Cash'), 0)
      - coalesce((select sum(amount) from public.expenses where school_id = v_school and status = 'paid' and method = 'Cash'), 0)
      - coalesce((select sum(amount) from public.petty_cash_topups where school_id = v_school and source_method = 'Cash'), 0)
      - coalesce((select sum(cash_amount) from public.bank_deposits where school_id = v_school and status <> 'void'), 0),
    'cheques_to_bank', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'adm_no', p.adm_no,
          'name', s.name, 'amount', p.amount, 'cheque_no', p.cheque_no, 'cheque_bank', p.cheque_bank, 'paid_on', p.paid_on)
          order by p.paid_on)
        from public.fee_payments p left join public.students s on s.adm_no = p.adm_no
       where p.school_id = v_school and p.method = 'Cheque' and p.status = 'valid' and p.deposit_id is null), '[]'::jsonb),
    'cheques_pending', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'adm_no', p.adm_no,
          'name', s.name, 'amount', p.amount, 'cheque_no', p.cheque_no, 'cheque_bank', p.cheque_bank, 'paid_on', p.paid_on,
          'deposit_id', p.deposit_id) order by p.paid_on)
        from public.fee_payments p left join public.students s on s.adm_no = p.adm_no
       where p.school_id = v_school and p.method = 'Cheque' and p.status = 'valid' and p.cheque_status = 'pending'), '[]'::jsonb),
    'bank_accounts', coalesce((select jsonb_agg(bank_name || ' · ' || account_number) from public.school_bank_accounts
                                where school_id = v_school), '[]'::jsonb));
end $$;

-- 12. Receipts & verification -----------------------------------------------------------------------
create or replace function public.receipt_details(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_pay public.fee_payments; v jsonb;
begin
  select * into v_pay from public.fee_payments where id = p_payment_id;
  if not found then raise exception 'Receipt not found'; end if;
  if not ((v_pay.school_id = public._staff_school() and public.can_record_payments())
          or (v_pay.status = 'valid' and public.can_see_student(v_pay.adm_no))) then
    raise exception 'Receipt not found';
  end if;
  select jsonb_build_object(
    'payment', to_jsonb(v_pay),
    'student', (select jsonb_build_object('name', name, 'class', class, 'adm_no', adm_no) from public.students where adm_no = v_pay.adm_no),
    'school', (select jsonb_build_object('name', s.school_name, 'contact_info', s.contact_info, 'address', f.address,
                      'phone', f.phone, 'email', f.email, 'logo_url', f.logo_url, 'kra_pin', f.kra_pin, 'footer', f.receipt_footer)
                 from public.schools s left join public.finance_settings f on f.school_id = s.id where s.id = v_pay.school_id),
    'allocations', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(label, 'Fees'), 'term', term,
                       'academic_year', academic_year, 'amount', amount) order by academic_year nulls first, term nulls first, id)
                     from public.payment_allocations where fee_payment_id = v_pay.id), '[]'::jsonb),
    'balance_after', v_pay.balance_after,
    'balance_before', coalesce(v_pay.balance_after, 0) + v_pay.amount,
    'balance_now', public._student_balance(v_pay.adm_no),
    'sponsor', (select s.name from public.sponsor_payments sp join public.sponsors s on s.id = sp.sponsor_id
                 where sp.id = v_pay.sponsor_payment_id)
  ) into v;
  return v;
end $$;

-- Returns how many times it had been printed before (0 = original).
create or replace function public.mark_receipt_printed(p_payment_id uuid)
returns int
language plpgsql security definer
set search_path = public
as $$
declare v_n int;
begin
  update public.fee_payments set print_count = print_count + 1
   where id = p_payment_id
     and ((school_id = public._staff_school() and public.can_record_payments()) or public.can_see_student(adm_no))
  returning print_count - 1 into v_n;
  return coalesce(v_n, 1);
end $$;

create or replace function public._mask_name(p text)
returns text language sql immutable
as $$
  select string_agg(left(w, 1) || repeat('*', greatest(length(w) - 1, 1)), ' ')
    from regexp_split_to_table(btrim(coalesce(p, '')), '\s+') w where w <> '';
$$;

-- Anyone (even signed out) can check a receipt, invoice or certificate code.
create or replace function public.verify_document(p_code text)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); v jsonb;
begin
  if length(v_code) < 8 then return jsonb_build_object('found', false); end if;
  select jsonb_build_object('found', true, 'type', 'Fee receipt', 'number', p.receipt_no, 'amount', p.amount,
           'date', p.paid_on, 'method', p.method, 'status', p.status, 'school', s.school_name,
           'student', public._mask_name(st.name), 'adm_no', left(p.adm_no, 2) || repeat('*', greatest(length(p.adm_no) - 2, 1)))
    into v from public.fee_payments p join public.schools s on s.id = p.school_id
    left join public.students st on st.adm_no = p.adm_no where p.verify_code = v_code;
  if v is not null then return v; end if;
  select jsonb_build_object('found', true, 'type', 'Receipt (' || o.category || ')', 'number', o.receipt_no, 'amount', o.amount,
           'date', o.received_on, 'method', o.method, 'status', o.status, 'school', s.school_name,
           'student', public._mask_name(o.payer))
    into v from public.other_income o join public.schools s on s.id = o.school_id where o.verify_code = v_code;
  if v is not null then return v; end if;
  select jsonb_build_object('found', true, 'type', 'Fee invoice', 'number', i.invoice_no, 'amount', i.total,
           'date', i.issue_date, 'status', i.status, 'school', s.school_name, 'student', public._mask_name(st.name),
           'term', i.term || ' ' || i.academic_year)
    into v from public.invoices i join public.schools s on s.id = i.school_id
    left join public.students st on st.adm_no = i.adm_no where i.verify_code = v_code;
  if v is not null then return v; end if;
  select jsonb_build_object('found', true, 'type', c.purpose || ' certificate', 'number', c.cert_no,
           'date', c.issued_at::date, 'valid_until', c.valid_until,
           'status', case when c.valid_until is not null and c.valid_until < public._today() then 'expired' else 'valid' end,
           'school', s.school_name, 'student', st.name, 'adm_no', c.adm_no, 'class', st.class,
           'percent_paid', c.percent_paid, 'term', nullif(trim(coalesce(c.term, '') || ' ' || coalesce(c.academic_year, '')), ''))
    into v from public.clearance_certificates c join public.schools s on s.id = c.school_id
    left join public.students st on st.adm_no = c.adm_no where c.verify_code = v_code;
  return coalesce(v, jsonb_build_object('found', false));
end $$;

-- 13. Billing ------------------------------------------------------------------------------------
-- Bill one student for a term from the fee structure. Returns what happened:
-- billed | rebilled | skipped_existing | skipped_imported | no_charges.
create or replace function public._bill_student(p_school uuid, p_adm text, p_year text, p_term text,
                                                p_due date, p_rebill boolean)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_class text; v_boarding text; v_inv public.invoices; v_row text; v_sub numeric := 0; v_disc numeric := 0;
  v_amt numeric; v_base numeric; v_total numeric; v_due date; v_arrears numeric; v_cal uuid; v_n int := 0;
  s record; d record; v_inv_id uuid; v_status text;
begin
  select class into v_class from public.students where adm_no = p_adm and school_id = p_school;
  if not found then return 'not_found'; end if;
  v_boarding := coalesce((select boarding from public.student_finance where adm_no = p_adm), 'day');
  select * into v_inv from public.invoices
   where school_id = p_school and adm_no = p_adm and academic_year = p_year and term = p_term and status = 'open';
  if v_inv.id is not null and not p_rebill then return 'skipped_existing'; end if;
  select id::text into v_row from public.fees where adm_no = p_adm and academic_year = p_year and term = p_term
   order by created_at nulls first limit 1;
  if v_row is not null and v_inv.id is null and not p_rebill then return 'skipped_imported'; end if;

  -- Charges: class-specific lines win over "every class" ('*') for the same item.
  create temp table if not exists _bill_lines (fee_item_id uuid, description text, kind text, amount numeric, priority int, ref_id uuid) on commit drop;
  delete from _bill_lines;
  for s in
    select distinct on (fs.fee_item_id, fs.applies_to) fs.fee_item_id, fi.name, fi.priority, fs.amount
      from public.fee_structure fs join public.fee_items fi on fi.id = fs.fee_item_id
     where fs.school_id = p_school and fs.academic_year = p_year and fs.term = p_term
       and (fs.class = v_class or fs.class = '*') and fs.applies_to in ('all', v_boarding) and fi.active
       and (not fi.is_optional or exists (select 1 from public.student_fee_items o where o.adm_no = p_adm and o.fee_item_id = fi.id))
       and fs.amount > 0
     order by fs.fee_item_id, fs.applies_to, (fs.class = '*')
  loop
    insert into _bill_lines values (s.fee_item_id, s.name, 'charge', s.amount, s.priority, null);
    v_sub := v_sub + s.amount; v_n := v_n + 1;
  end loop;
  if v_n = 0 and v_inv.id is null then return 'no_charges'; end if;

  -- Standing discounts (approved).
  for d in select * from public.student_discounts
            where school_id = p_school and adm_no = p_adm and active
              and (academic_year is null or academic_year = p_year) and (term is null or term = p_term) loop
    v_base := case when d.fee_item_id is null then v_sub
                   else coalesce((select sum(amount) from _bill_lines where fee_item_id = d.fee_item_id and kind = 'charge'), 0) end;
    v_amt := case when d.kind = 'percent' then round(v_base * d.value / 100) else least(d.value, v_base) end;
    v_amt := least(v_amt, v_sub - v_disc);
    if v_amt > 0 then
      insert into _bill_lines values (d.fee_item_id, 'Discount: ' || d.reason, 'discount', -v_amt, 999, d.id);
      v_disc := v_disc + v_amt;
    end if;
  end loop;

  v_due := coalesce(p_due, public._today() + coalesce((select invoice_due_days from public.finance_settings where school_id = p_school), 14));
  v_arrears := coalesce((select sum(coalesce(total_fees, 0) - coalesce(paid_fees, 0)) from public.fees
                          where adm_no = p_adm and not (academic_year is not distinct from p_year and term is not distinct from p_term)), 0);

  if v_inv.id is not null then
    -- Keep approved credit / debit notes already on the invoice.
    delete from public.invoice_lines where invoice_id = v_inv.id and kind in ('charge', 'discount');
    v_inv_id := v_inv.id;
    update public.invoices set class = v_class, due_date = coalesce(p_due, due_date), arrears_bf = v_arrears where id = v_inv_id;
    v_status := 'rebilled';
  else
    insert into public.invoices (school_id, invoice_no, adm_no, class, academic_year, term, due_date, arrears_bf, created_by)
    values (p_school, public._next_no(p_school, 'INV'), p_adm, v_class, p_year, p_term, v_due, v_arrears, auth.uid())
    returning id into v_inv_id;
    v_status := 'billed';
  end if;
  insert into public.invoice_lines (invoice_id, fee_item_id, description, kind, amount, priority, ref_id)
  select v_inv_id, fee_item_id, description, kind, amount, priority, ref_id from _bill_lines;

  select coalesce(sum(amount) filter (where amount > 0), 0), coalesce(-sum(amount) filter (where amount < 0), 0), coalesce(sum(amount), 0)
    into v_sub, v_disc, v_total from public.invoice_lines where invoice_id = v_inv_id;
  update public.invoices set subtotal = v_sub, discount_total = v_disc, total = v_total where id = v_inv_id;

  if v_row is not null then
    update public.fees set total_fees = v_total where adm_no = p_adm and id::text = v_row;
  else
    select id into v_cal from public.school_calendar where school_id = p_school and term_name = p_term and academic_year = p_year limit 1;
    insert into public.fees (adm_no, total_fees, paid_fees, term, academic_year, school_calendar_id)
    values (p_adm, v_total, 0, p_term, p_year, v_cal);
  end if;
  perform public._reallocate_student(p_school, p_adm);
  return v_status;
end $$;

create or replace function public.bill_term(p_year text, p_term text, p_classes text[] default null,
                                            p_due_date date default null, p_rebill boolean default false,
                                            p_adm_nos text[] default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); st record; v_res text; v jsonb := '{}'::jsonb; v_total numeric;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can bill a term' using errcode = '42501';
  end if;
  if coalesce(btrim(p_year), '') = '' or coalesce(btrim(p_term), '') = '' then raise exception 'Choose the year and term'; end if;
  if not exists (select 1 from public.fee_structure where school_id = v_school and academic_year = p_year and term = p_term) then
    raise exception 'Set the fee structure for % % first', p_term, p_year;
  end if;
  for st in select adm_no from public.students
             where school_id = v_school
               and (p_classes is null or class = any(p_classes))
               and (p_adm_nos is null or adm_no = any(p_adm_nos))
             order by class, adm_no loop
    v_res := public._bill_student(v_school, st.adm_no, btrim(p_year), btrim(p_term), p_due_date, p_rebill);
    v := jsonb_set(v, array[v_res], to_jsonb(coalesce((v ->> v_res)::int, 0) + 1));
  end loop;
  select coalesce(sum(total), 0) into v_total from public.invoices
   where school_id = v_school and academic_year = p_year and term = p_term and status = 'open';
  perform public._fin_audit(v_school, 'term.billed', 'invoices', p_term || ' ' || p_year, null, v_total,
                            v || jsonb_build_object('classes', p_classes, 'rebill', p_rebill));
  return v || jsonb_build_object('term_total', v_total);
end $$;

-- What a term's structure adds up to per class (before billing).
create or replace function public.fee_structure_summary(p_year text, p_term text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with cls as (select distinct class from public.students where school_id = public._staff_school() and class is not null),
  s as (select fs.*, fi.name, fi.is_optional from public.fee_structure fs join public.fee_items fi on fi.id = fs.fee_item_id
         where fs.school_id = public._staff_school() and fs.academic_year = p_year and fs.term = p_term and fi.active)
  select case when not public.can_record_payments() then null else coalesce(jsonb_agg(jsonb_build_object(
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
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.fee_structure (school_id, academic_year, term, class, fee_item_id, applies_to, amount)
  select school_id, btrim(p_to_year), btrim(p_to_term), class, fee_item_id, applies_to,
         round(amount * (1 + coalesce(p_increase_percent, 0) / 100))
    from public.fee_structure where school_id = v_school and academic_year = p_from_year and term = p_from_term
  on conflict (school_id, academic_year, term, class, fee_item_id, applies_to) do update set amount = excluded.amount;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.invoice_details(p_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_inv public.invoices;
begin
  select * into v_inv from public.invoices where id = p_id;
  if not found or not ((v_inv.school_id = public._staff_school() and public.can_record_payments())
                       or (v_inv.status = 'open' and public.can_see_student(v_inv.adm_no))) then
    raise exception 'Invoice not found';
  end if;
  return jsonb_build_object(
    'invoice', to_jsonb(v_inv),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('description', description, 'kind', kind, 'amount', amount)
                         order by priority, created_at) from public.invoice_lines where invoice_id = p_id), '[]'::jsonb),
    'student', (select jsonb_build_object('name', name, 'class', class, 'adm_no', adm_no) from public.students where adm_no = v_inv.adm_no),
    'school', (select jsonb_build_object('name', s.school_name, 'contact_info', s.contact_info, 'address', f.address,
                      'phone', f.phone, 'email', f.email, 'logo_url', f.logo_url, 'kra_pin', f.kra_pin, 'footer', f.receipt_footer)
                 from public.schools s left join public.finance_settings f on f.school_id = s.id where s.id = v_inv.school_id),
    'pay_to', coalesce((select jsonb_agg(jsonb_build_object('type', 'mobile', 'name', coalesce(provider, 'M-PESA'),
                          'number', paybill_number, 'note', account_reference) order by is_primary desc)
                        from public.school_mobile_payments where school_id = v_inv.school_id), '[]'::jsonb)
             || coalesce((select jsonb_agg(jsonb_build_object('type', 'bank', 'name', bank_name, 'number', account_number,
                          'note', account_name) order by is_primary desc)
                        from public.school_bank_accounts where school_id = v_inv.school_id), '[]'::jsonb),
    'term_paid', coalesce((select paid_fees from public.fees where adm_no = v_inv.adm_no
                            and academic_year = v_inv.academic_year and term = v_inv.term limit 1), 0),
    'balance_now', public._student_balance(v_inv.adm_no));
end $$;

create or replace function public.send_invoices(p_year text, p_term text, p_channel text default 'app', p_classes text[] default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); r record; v_n int := 0; v_sms int := 0; v_bal numeric;
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  for r in select i.*, s.name from public.invoices i join public.students s on s.adm_no = i.adm_no
            where i.school_id = v_school and i.academic_year = p_year and i.term = p_term and i.status = 'open'
              and (p_classes is null or i.class = any(p_classes)) loop
    v_bal := public._student_balance(r.adm_no);
    if p_channel in ('app', 'both') then
      perform public._notify_student(v_school, r.adm_no, format('%s %s fees', r.term, r.academic_year),
        format('Invoice %s for %s: %s for %s %s%s. Total due now %s by %s. Pay with M-PESA in the app or use the admission number %s as the account.',
               r.invoice_no, r.name, public._fmt_kes(r.total), r.term, r.academic_year,
               case when r.arrears_bf > 0 then ' plus arrears ' || public._fmt_kes(r.arrears_bf) else '' end,
               public._fmt_kes(greatest(v_bal, 0)), to_char(r.due_date, 'DD Mon YYYY'), r.adm_no));
    end if;
    if p_channel in ('sms', 'both') and public._queue_sms(v_school, public._parent_phone(r.adm_no),
         format('%s %s fees for %s: %s. Total due %s by %s. Acc: %s', r.term, r.academic_year, r.name,
                public._fmt_kes(r.total), public._fmt_kes(greatest(v_bal, 0)), to_char(r.due_date, 'DD Mon'), r.adm_no),
         'invoice:' || r.invoice_no) then
      v_sms := v_sms + 1;
    end if;
    update public.invoices set sent_at = now() where id = r.id;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('sent', v_n, 'sms_queued', v_sms);
end $$;

-- 14. Sponsors & bursaries --------------------------------------------------------------------------
create or replace function public.record_sponsor_payment(p_sponsor_id uuid, p_amount numeric, p_method text, p_reference text,
                                                         p_received_on date, p_allocations jsonb, p_notes text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school(); v_sp public.sponsors; v_id uuid; v_doc text; a jsonb; v_sum numeric := 0;
  v_res jsonb; v_out jsonb := '[]'::jsonb; v_method text;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can record sponsor payments' using errcode = '42501';
  end if;
  select * into v_sp from public.sponsors where id = p_sponsor_id and school_id = v_school;
  if not found then raise exception 'Sponsor not found'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount received'; end if;
  if p_received_on is null or p_received_on > public._today() then raise exception 'Enter the date received'; end if;
  if public._books_locked(v_school, p_received_on) then raise exception 'The books for that date are closed'; end if;
  v_method := case when p_method in ('M-PESA', 'Bank', 'Cash', 'Cheque') then p_method else 'Other' end;
  for a in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    if coalesce((a ->> 'amount')::numeric, 0) <= 0 then raise exception 'Each student needs an amount'; end if;
    v_sum := v_sum + (a ->> 'amount')::numeric;
  end loop;
  if abs(v_sum - p_amount) > 0.004 then
    raise exception 'Split the full % across students (now %)', public._fmt_kes(p_amount), public._fmt_kes(v_sum);
  end if;
  v_doc := public._next_no(v_school, 'SPN');
  insert into public.sponsor_payments (school_id, sponsor_id, doc_no, amount, method, reference, received_on, notes, created_by)
  values (v_school, p_sponsor_id, v_doc, p_amount, v_method, nullif(btrim(p_reference), ''), p_received_on, nullif(btrim(p_notes), ''), auth.uid())
  returning id into v_id;
  for a in select * from jsonb_array_elements(p_allocations) loop
    v_res := public._post_payment(v_school, a ->> 'adm_no', (a ->> 'amount')::numeric, v_method,
                                  v_doc || '/' || btrim(a ->> 'adm_no'), p_received_on, 'desk', auth.uid(),
                                  jsonb_build_object('sponsor_payment_id', v_id, 'payer_name', v_sp.name,
                                                     'notes', 'Sponsor ' || v_sp.name || coalesce(' · ' || nullif(btrim(p_reference), ''), ''),
                                                     'cheque_no', case when v_method = 'Cheque' then p_reference end));
    v_out := v_out || jsonb_build_array(v_res || jsonb_build_object('adm_no', a ->> 'adm_no', 'amount', (a ->> 'amount')::numeric));
  end loop;
  return jsonb_build_object('doc_no', v_doc, 'id', v_id, 'receipts', v_out);
end $$;

create or replace function public.sponsors_overview(p_year text default null)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when not public.can_record_payments() then null else coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'kind', s.kind, 'contact_person', s.contact_person, 'phone', s.phone, 'email', s.email,
    'notes', s.notes, 'active', s.active,
    'students', (select count(distinct adm_no) from public.sponsorships x where x.sponsor_id = s.id
                  and (p_year is null or x.academic_year = p_year)),
    'pledged', (select coalesce(sum(amount_pledged), 0) from public.sponsorships x where x.sponsor_id = s.id
                 and (p_year is null or x.academic_year = p_year)),
    'received', (select coalesce(sum(amount), 0) from public.sponsor_payments x where x.sponsor_id = s.id and x.status = 'valid'
                  and (p_year is null or extract(year from x.received_on)::text = left(p_year, 4))),
    'last_payment', (select max(received_on) from public.sponsor_payments x where x.sponsor_id = s.id and x.status = 'valid')
  ) order by s.name), '[]'::jsonb) end
  from public.sponsors s where s.school_id = public._staff_school();
$$;

-- 15. Payment plans -----------------------------------------------------------------------------------
create or replace function public.create_payment_plan(p_adm_no text, p_year text, p_term text, p_installments jsonb, p_notes text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid; a jsonb; v_total numeric := 0; v_n int := 0; v_start date; v_name text; v_lines text := '';
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select name into v_name from public.students where adm_no = btrim(p_adm_no) and school_id = v_school;
  if not found then raise exception 'No student % at this school', p_adm_no; end if;
  if exists (select 1 from public.payment_plans where school_id = v_school and adm_no = btrim(p_adm_no) and status = 'active') then
    raise exception 'This student already has an active plan. Cancel it first.';
  end if;
  for a in select * from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb)) loop
    if (a ->> 'due_date') is null or coalesce((a ->> 'amount')::numeric, 0) <= 0 then raise exception 'Each instalment needs a date and amount'; end if;
    v_total := v_total + (a ->> 'amount')::numeric; v_n := v_n + 1;
    v_start := least(coalesce(v_start, (a ->> 'due_date')::date), (a ->> 'due_date')::date);
  end loop;
  if v_n = 0 then raise exception 'Add at least one instalment'; end if;
  insert into public.payment_plans (school_id, adm_no, academic_year, term, total, start_date, notes, created_by, created_by_name)
  values (v_school, btrim(p_adm_no), nullif(p_year, ''), nullif(p_term, ''), v_total, least(v_start, public._today()),
          nullif(btrim(p_notes), ''), auth.uid(), public._caller_name())
  returning id into v_id;
  for a in select * from jsonb_array_elements(p_installments) order by (value ->> 'due_date')::date loop
    insert into public.payment_plan_installments (plan_id, due_date, amount) values (v_id, (a ->> 'due_date')::date, (a ->> 'amount')::numeric);
    v_lines := v_lines || to_char((a ->> 'due_date')::date, 'DD Mon') || ': ' || public._fmt_kes((a ->> 'amount')::numeric) || '; ';
  end loop;
  perform public._notify_student(v_school, btrim(p_adm_no), 'Fee payment plan agreed',
    format('Payment plan for %s: %s in %s instalments. %s', v_name, public._fmt_kes(v_total), v_n, rtrim(v_lines, '; ')));
  return jsonb_build_object('id', v_id, 'total', v_total, 'installments', v_n);
end $$;

create or replace function public.cancel_payment_plan(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.payment_plans set status = 'cancelled' where id = p_id and school_id = public._staff_school() and status = 'active';
  if not found then raise exception 'Plan not found or not active'; end if;
end $$;

create or replace function public._plan_state(p_plan uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'paid', paid, 'due_to_date', due,
    'overdue', greatest(due - paid, 0),
    'next', (select jsonb_build_object('due_date', due_date, 'amount', amount) from public.payment_plan_installments
              where plan_id = p.id and due_date >= public._today() order by due_date limit 1),
    'state', case when p.status <> 'active' then p.status when paid >= p.total then 'completed'
                  when due - paid > 0.5 then 'overdue' else 'on_track' end)
  from public.payment_plans p,
  lateral (select coalesce((select sum(amount) from public.fee_payments fp
                             where fp.school_id = p.school_id and fp.adm_no = p.adm_no and fp.status = 'valid'
                               and fp.paid_on >= p.start_date), 0) as paid,
                  coalesce((select sum(amount) from public.payment_plan_installments i
                             where i.plan_id = p.id and i.due_date <= public._today()), 0) as due) x
  where p.id = p_plan;
$$;

create or replace function public.payment_plans_overview(p_status text default 'active')
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  -- Close plans that are fully paid.
  update public.payment_plans p set status = 'completed'
   where p.school_id = v_school and p.status = 'active' and (public._plan_state(p.id) ->> 'state') = 'completed';
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'adm_no', p.adm_no, 'name', s.name, 'class', s.class, 'total', p.total, 'status', p.status,
      'start_date', p.start_date, 'notes', p.notes, 'created_by_name', p.created_by_name, 'created_at', p.created_at,
      'term', nullif(trim(coalesce(p.term, '') || ' ' || coalesce(p.academic_year, '')), ''),
      'balance', public._student_balance(p.adm_no),
      'installments', (select jsonb_agg(jsonb_build_object('due_date', due_date, 'amount', amount) order by due_date)
                         from public.payment_plan_installments where plan_id = p.id)) || public._plan_state(p.id)
      order by p.created_at desc)
    from public.payment_plans p left join public.students s on s.adm_no = p.adm_no
   where p.school_id = v_school and (p_status is null or p.status = p_status)), '[]'::jsonb);
end $$;

-- 16. Defaulters, aging and reminders ---------------------------------------------------------------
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
          or not exists (select 1 from public.payment_plans pp where pp.adm_no = s.adm_no and pp.status = 'active'));
$$;

create or replace function public.defaulters(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'adm_no', d.adm_no, 'name', d.name, 'class', d.class, 'billed', d.billed, 'paid', d.paid, 'balance', d.balance,
      'percent', d.percent, 'phone', d.phone,
      'last_payment', (select max(paid_on) from public.fee_payments p where p.adm_no = d.adm_no and p.status = 'valid'),
      'has_plan', exists (select 1 from public.payment_plans pp where pp.adm_no = d.adm_no and pp.status = 'active'),
      'sponsor', (select string_agg(distinct sp.name, ', ') from public.sponsorships x join public.sponsors sp on sp.id = x.sponsor_id
                   where x.adm_no = d.adm_no),
      'bounced', exists (select 1 from public.fee_payments p where p.adm_no = d.adm_no and p.cheque_status = 'bounced'))
      order by d.balance desc)
    from public._defaulter_rows(v_school, p_filter) d), '[]'::jsonb);
end $$;

create or replace function public.debt_aging()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_days int;
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_days := coalesce((select invoice_due_days from public.finance_settings where school_id = v_school), 14);
  return (
    with rows as (
      select f.adm_no, coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0) as due,
             public._today() - coalesce(i.due_date, (coalesce(f.created_at, now()) at time zone 'Africa/Nairobi')::date + v_days) as age
        from public.fees f join public.students s on s.adm_no = f.adm_no and s.school_id = v_school
        left join public.invoices i on i.school_id = v_school and i.adm_no = f.adm_no and i.status = 'open'
             and i.academic_year is not distinct from f.academic_year and i.term is not distinct from f.term
       where coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0) > 0.5),
    per as (
      select adm_no,
             sum(due) filter (where age <= 0) b_current, sum(due) filter (where age between 1 and 30) b_30,
             sum(due) filter (where age between 31 and 60) b_60, sum(due) filter (where age between 61 and 90) b_90,
             sum(due) filter (where age > 90) b_90p, sum(due) total, max(age) oldest
        from rows group by adm_no)
    select jsonb_build_object(
      'totals', jsonb_build_object('current', coalesce(sum(b_current), 0), 'd30', coalesce(sum(b_30), 0), 'd60', coalesce(sum(b_60), 0),
                                   'd90', coalesce(sum(b_90), 0), 'd90p', coalesce(sum(b_90p), 0), 'total', coalesce(sum(total), 0),
                                   'students', count(*)),
      'students', coalesce(jsonb_agg(jsonb_build_object('adm_no', p.adm_no, 'name', s.name, 'class', s.class,
                    'current', coalesce(b_current, 0), 'd30', coalesce(b_30, 0), 'd60', coalesce(b_60, 0), 'd90', coalesce(b_90, 0),
                    'd90p', coalesce(b_90p, 0), 'total', total, 'oldest_days', greatest(oldest, 0)) order by total desc), '[]'::jsonb))
      from per p join public.students s on s.adm_no = p.adm_no);
end $$;

create or replace function public._fill_template(p_tpl text, p_name text, p_adm text, p_class text, p_balance numeric,
                                                 p_billed numeric, p_paid numeric, p_school_name text, p_paybill text)
returns text language sql immutable
as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(p_tpl,
           '{name}', coalesce(p_name, '')), '{adm}', coalesce(p_adm, '')), '{class}', coalesce(p_class, '')),
           '{balance}', public._fmt_kes(p_balance)), '{billed}', public._fmt_kes(p_billed)),
           '{paid}', public._fmt_kes(p_paid)), '{school}', coalesce(p_school_name, '')), '{paybill}', coalesce(p_paybill, ''));
$$;

create or replace function public._deliver_reminder(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  rm public.fee_reminders; d record; v_n int := 0; v_sms int := 0; v_school_name text; v_paybill text; v_msg text;
begin
  select * into rm from public.fee_reminders where id = p_id for update;
  if rm.status <> 'scheduled' then return jsonb_build_object('status', rm.status); end if;
  select school_name into v_school_name from public.schools where id = rm.school_id;
  select paybill_number into v_paybill from public.school_mobile_payments where school_id = rm.school_id order by is_primary desc limit 1;
  for d in select * from public._defaulter_rows(rm.school_id, rm.filter) loop
    v_msg := public._fill_template(rm.message, d.name, d.adm_no, d.class, d.balance, d.billed, d.paid, v_school_name, v_paybill);
    if rm.channel in ('app', 'both') then
      perform public._notify_student(rm.school_id, d.adm_no, rm.title, v_msg);
    end if;
    if rm.channel in ('sms', 'both') and public._queue_sms(rm.school_id, d.phone, v_msg, 'reminder:' || rm.id) then
      v_sms := v_sms + 1;
    end if;
    v_n := v_n + 1;
  end loop;
  update public.fee_reminders set status = 'sent', recipients = v_n, sms_queued = v_sms, sent_at = now() where id = p_id;
  return jsonb_build_object('status', 'sent', 'recipients', v_n, 'sms_queued', v_sms);
end $$;

create or replace function public.send_fee_reminder(p_title text, p_message text, p_channel text, p_filter jsonb,
                                                    p_scheduled_for timestamptz default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid;
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(btrim(p_title), '') = '' or coalesce(length(btrim(p_message)), 0) < 10 then raise exception 'Write a title and message'; end if;
  if p_channel not in ('app', 'sms', 'both') then raise exception 'Choose how to send it'; end if;
  insert into public.fee_reminders (school_id, title, message, channel, filter, scheduled_for, created_by, created_by_name)
  values (v_school, btrim(p_title), btrim(p_message), p_channel, coalesce(p_filter, '{}'::jsonb), p_scheduled_for, auth.uid(), public._caller_name())
  returning id into v_id;
  if p_scheduled_for is null or p_scheduled_for <= now() then
    return public._deliver_reminder(v_id) || jsonb_build_object('id', v_id);
  end if;
  return jsonb_build_object('id', v_id, 'status', 'scheduled');
end $$;

create or replace function public.cancel_fee_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.fee_reminders set status = 'cancelled' where id = p_id and school_id = public._staff_school() and status = 'scheduled';
  if not found then raise exception 'Reminder not found or already sent'; end if;
end $$;

-- Scheduled reminders + payment-plan instalment nudges.
create or replace function public._process_due_reminders(p_school uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare r record; v_n int := 0; v_plans int := 0; v_state jsonb; v_name text;
begin
  for r in select id from public.fee_reminders
            where status = 'scheduled' and scheduled_for <= now() and (p_school is null or school_id = p_school) loop
    perform public._deliver_reminder(r.id); v_n := v_n + 1;
  end loop;
  for r in select i.id, i.due_date, i.amount, p.adm_no, p.school_id, p.id as plan_id
             from public.payment_plan_installments i join public.payment_plans p on p.id = i.plan_id
            where p.status = 'active' and (p_school is null or p.school_id = p_school)
              and i.due_date <= public._today() + 2
              and (i.reminded_at is null or i.reminded_at < now() - interval '3 days') loop
    v_state := public._plan_state(r.plan_id);
    if (v_state ->> 'state') = 'completed' then continue; end if;
    if r.due_date < public._today() and (v_state ->> 'overdue')::numeric <= 0.5 then
      update public.payment_plan_installments set reminded_at = now() where id = r.id; continue;
    end if;
    select name into v_name from public.students where adm_no = r.adm_no;
    perform public._notify_student(r.school_id, r.adm_no, 'Fee instalment due',
      format('Instalment of %s for %s is due %s.%s', public._fmt_kes(r.amount), v_name, to_char(r.due_date, 'DD Mon YYYY'),
             case when (v_state ->> 'overdue')::numeric > 0.5 then ' Overdue on the plan: ' || public._fmt_kes((v_state ->> 'overdue')::numeric) || '.' else '' end));
    if coalesce((select sms_enabled from public.finance_settings where school_id = r.school_id), false) then
      perform public._queue_sms(r.school_id, public._parent_phone(r.adm_no),
        format('Reminder: fee instalment %s for %s due %s. Acc %s', public._fmt_kes(r.amount), v_name, to_char(r.due_date, 'DD Mon'), r.adm_no),
        'plan:' || r.plan_id);
    end if;
    update public.payment_plan_installments set reminded_at = now() where id = r.id;
    v_plans := v_plans + 1;
  end loop;
  return jsonb_build_object('reminders', v_n, 'plan_nudges', v_plans);
end $$;

create or replace function public.process_due_reminders()
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  if public._staff_school() is null or not public.can_record_payments() then return null; end if;
  return public._process_due_reminders(public._staff_school());
end $$;

-- 17. Statements and clearance -----------------------------------------------------------------------
create or replace function public.student_statement(p_adm_no text)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid; v_entries jsonb;
begin
  select school_id into v_school from public.students where adm_no = p_adm_no;
  if v_school is null or not ((v_school = public._staff_school() and public.can_record_payments()) or public.can_see_student(p_adm_no)) then
    raise exception 'Student not found';
  end if;
  with e as (
    -- Bills: invoiced terms show charges and discounts; older terms show the billed total.
    select coalesce(i.issue_date, (coalesce(f.created_at, now()) at time zone 'Africa/Nairobi')::date) d, 1 ord,
           case when i.id is not null then 'Invoice ' || i.invoice_no || ' · ' || i.term || ' ' || i.academic_year
                else 'Fees billed · ' || trim(coalesce(f.term, '') || ' ' || coalesce(f.academic_year, '')) end as description,
           case when i.id is not null then i.subtotal
                else coalesce(f.total_fees, 0)
                   + coalesce((select sum(case when a.kind = 'debit_note' then -a.amount else a.amount end) from public.fee_adjustments a
                                where a.adm_no = f.adm_no and a.status = 'valid' and a.kind in ('credit_note', 'waiver', 'debit_note')
                                  and a.academic_year is not distinct from f.academic_year and a.term is not distinct from f.term), 0) end as debit,
           0::numeric credit, null::text ref
      from public.fees f
      left join public.invoices i on i.school_id = v_school and i.adm_no = f.adm_no and i.status = 'open'
           and i.academic_year is not distinct from f.academic_year and i.term is not distinct from f.term
     where f.adm_no = p_adm_no
    union all
    select i.issue_date, 2, l.description, case when l.amount > 0 then l.amount else 0 end, case when l.amount < 0 then -l.amount else 0 end, null
      from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
     where i.school_id = v_school and i.adm_no = p_adm_no and i.status = 'open' and l.kind in ('discount', 'credit', 'debit')
    union all
    select a.effective_on, 2, initcap(replace(a.kind, '_', ' ')) || ' ' || a.doc_no || ': ' || a.reason,
           case when a.kind = 'debit_note' then a.amount else 0 end, case when a.kind in ('credit_note', 'waiver') then a.amount else 0 end, a.doc_no
      from public.fee_adjustments a
     where a.school_id = v_school and a.adm_no = p_adm_no and a.status = 'valid' and a.kind in ('credit_note', 'waiver', 'debit_note')
       and not exists (select 1 from public.invoices i where i.school_id = v_school and i.adm_no = a.adm_no and i.status = 'open'
                         and i.academic_year is not distinct from a.academic_year and i.term is not distinct from a.term)
    union all
    select (coalesce(f.created_at, now()) at time zone 'Africa/Nairobi')::date, 3,
           'Payments brought forward · ' || trim(coalesce(f.term, '') || ' ' || coalesce(f.academic_year, '')),
           case when f.opening_paid < 0 then -f.opening_paid else 0 end, case when f.opening_paid > 0 then f.opening_paid else 0 end, null
      from public.fees f where f.adm_no = p_adm_no and coalesce(f.opening_paid, 0) <> 0
    union all
    select p.paid_on, 4, 'Payment ' || p.receipt_no || ' · ' || p.method || coalesce(' ' || p.reference, ''), 0, p.amount, p.receipt_no
      from public.fee_payments p where p.school_id = v_school and p.adm_no = p_adm_no and p.status = 'valid'
    union all
    select a.effective_on, 5,
           case a.kind when 'refund' then 'Refund ' || a.doc_no when 'transfer_out' then 'Transfer to ' || a.related_adm_no || ' ' || a.doc_no
                       else 'Transfer from ' || a.related_adm_no || ' ' || a.doc_no end,
           case when a.kind in ('refund', 'transfer_out') then a.amount else 0 end, case when a.kind = 'transfer_in' then a.amount else 0 end, a.doc_no
      from public.fee_adjustments a
     where a.school_id = v_school and a.adm_no = p_adm_no and a.status = 'valid' and a.kind in ('refund', 'transfer_out', 'transfer_in'))
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'description', description, 'debit', debit, 'credit', credit,
                                               'ref', ref, 'balance', bal) order by d, ord, description), '[]'::jsonb)
    into v_entries
    from (select *, sum(debit - credit) over (order by d, ord, description rows unbounded preceding) bal from e
           where debit <> 0 or credit <> 0) x;
  return jsonb_build_object(
    'student', (select jsonb_build_object('name', name, 'class', class, 'adm_no', adm_no) from public.students where adm_no = p_adm_no),
    'school', (select jsonb_build_object('name', s.school_name, 'contact_info', s.contact_info, 'address', f.address,
                      'phone', f.phone, 'email', f.email, 'logo_url', f.logo_url, 'footer', f.receipt_footer)
                 from public.schools s left join public.finance_settings f on f.school_id = s.id where s.id = v_school),
    'entries', v_entries,
    'balance', public._student_balance(p_adm_no),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('term', term, 'academic_year', academic_year, 'billed', total_fees,
                          'paid', paid_fees, 'balance', coalesce(total_fees, 0) - coalesce(paid_fees, 0))
                          order by academic_year nulls first, term nulls first) from public.fees where adm_no = p_adm_no), '[]'::jsonb),
    'by_item', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'amount', amt) order by amt desc)
                          from (select coalesce(label, 'Fees') label, sum(amount) amt from public.payment_allocations
                                 where school_id = v_school and adm_no = p_adm_no group by 1) x), '[]'::jsonb));
end $$;

create or replace function public.issue_clearance(p_adm_nos text[], p_purpose text, p_threshold numeric default null,
                                                  p_valid_until date default null, p_year text default null, p_term text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school(); v_thr numeric; a text; v_billed numeric; v_paid numeric; v_pct numeric;
  v_ok jsonb := '[]'::jsonb; v_no jsonb := '[]'::jsonb; v_id uuid; v_doc text; v_code text; v_name text; v_class text;
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(btrim(p_purpose), '') = '' then raise exception 'Choose what the certificate is for'; end if;
  v_thr := coalesce(p_threshold, (select clearance_threshold from public.finance_settings where school_id = v_school), 100);
  foreach a in array coalesce(p_adm_nos, '{}') loop
    select name, class into v_name, v_class from public.students where adm_no = a and school_id = v_school;
    if not found then continue; end if;
    select coalesce(sum(total_fees), 0), coalesce(sum(paid_fees), 0) into v_billed, v_paid from public.fees where adm_no = a;
    v_pct := case when v_billed > 0 then least(round(v_paid * 100 / v_billed, 1), 100) else 100 end;
    if v_pct + 0.0001 >= v_thr then
      v_doc := public._next_no(v_school, 'CLR');
      insert into public.clearance_certificates (school_id, cert_no, adm_no, purpose, academic_year, term, percent_paid, balance,
                                                 valid_until, issued_by, issued_by_name)
      values (v_school, v_doc, a, btrim(p_purpose), p_year, p_term, v_pct, v_billed - v_paid, p_valid_until, auth.uid(), public._caller_name())
      returning id, verify_code into v_id, v_code;
      v_ok := v_ok || jsonb_build_array(jsonb_build_object('id', v_id, 'cert_no', v_doc, 'verify_code', v_code, 'adm_no', a,
                                                           'name', v_name, 'class', v_class, 'percent_paid', v_pct, 'balance', v_billed - v_paid));
    else
      v_no := v_no || jsonb_build_array(jsonb_build_object('adm_no', a, 'name', v_name, 'class', v_class, 'percent_paid', v_pct,
                                                           'balance', v_billed - v_paid));
    end if;
  end loop;
  return jsonb_build_object('issued', v_ok, 'not_eligible', v_no, 'threshold', v_thr);
end $$;

-- 18. Current term ------------------------------------------------------------------------------
create or replace function public._current_term(p_school uuid)
returns table (term text, academic_year text, opening_date date, closing_date date)
language sql stable security definer
set search_path = public
as $$
  select term_name, academic_year, opening_date::date, closing_date::date
    from public.school_calendar
   where school_id = p_school and status in ('active', 'archived')
   order by (public._today() between opening_date::date and coalesce(closing_date::date, opening_date::date + 120)) desc,
            (opening_date::date <= public._today()) desc, opening_date desc
   limit 1;
$$;

-- 19. Smarter matching --------------------------------------------------------------------------
create or replace function public.suggest_students(p_ref text default null, p_phone text default null,
                                                   p_name text default null, p_amount numeric default null)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[\s\-_./#]', '', 'g'));
  v_digits text := regexp_replace(coalesce(p_ref, ''), '\D', '', 'g');
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9);
  v_words text[] := (select array_agg(lower(w)) from regexp_split_to_table(coalesce(p_name, ''), '\s+') w where length(w) >= 3);
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((
    with c as (
      select s.adm_no, 100 score, 'Account number matches admission number' why from public.students s
       where s.school_id = v_school and v_ref <> '' and upper(regexp_replace(s.adm_no, '[\s\-_./#]', '', 'g')) = v_ref
      union all
      select s.adm_no, 75, 'Digits match admission number' from public.students s
       where s.school_id = v_school and length(v_digits) >= 2 and regexp_replace(s.adm_no, '\D', '', 'g') = v_digits
      union all
      select s.adm_no, 45, 'Admission number appears in the account text' from public.students s
       where s.school_id = v_school and length(v_ref) >= 3 and length(s.adm_no) >= 3
         and (v_ref like '%' || upper(regexp_replace(s.adm_no, '[\s\-_./#]', '', 'g')) || '%')
      union all
      select p.adm_no, 90, 'Parent phone on record' from public.parents p join public.students s on s.adm_no = p.adm_no
       where s.school_id = v_school and length(v_phone) = 9 and right(regexp_replace(coalesce(p.emergency_contact_phone_number, ''), '\D', '', 'g'), 9) = v_phone
      union all
      select distinct x.adm_no, 85, 'Paid from this phone before' from (
        select adm_no, payer_phone ph from public.fee_payments where school_id = v_school and status = 'valid'
        union all select adm_no, phone from public.mpesa_requests where school_id = v_school and status = 'success'
        union all select matched_adm_no, msisdn from public.mpesa_transactions where school_id = v_school and status = 'applied') x
       where length(v_phone) = 9 and right(regexp_replace(coalesce(x.ph, ''), '\D', '', 'g'), 9) = v_phone and x.adm_no is not null
      union all
      select distinct x.adm_no, 60, 'Same payer name paid before' from (
        select adm_no, payer_name nm from public.fee_payments where school_id = v_school and status = 'valid' and payer_name is not null
        union all select matched_adm_no, payer_name from public.mpesa_transactions where school_id = v_school and status = 'applied') x
       where v_words is not null and x.adm_no is not null and lower(coalesce(x.nm, '')) like '%' || v_words[1] || '%'
         and (array_length(v_words, 1) < 2 or lower(x.nm) like '%' || v_words[array_length(v_words, 1)] || '%')
      union all
      select p.adm_no, 50, 'Payer name matches the parent' from public.parents p join public.students s on s.adm_no = p.adm_no
       where s.school_id = v_school and v_words is not null
         and (select count(*) from unnest(v_words) w where lower(coalesce(p.name, '') || ' ' || coalesce(p.emergency_contact_full_name, '')) like '%' || w || '%') >= least(2, array_length(v_words, 1))
      union all
      select s.adm_no, 30, 'Shares a surname with the student' from public.students s
       where s.school_id = v_school and v_words is not null
         and (select count(*) from unnest(v_words) w where lower(s.name) ~ ('\m' || w || '\M')) >= 1
      union all
      select f.adm_no, 15, 'Amount equals the balance' from (
        select f.adm_no, sum(coalesce(total_fees, 0) - coalesce(paid_fees, 0)) bal from public.fees f
          join public.students s on s.adm_no = f.adm_no and s.school_id = v_school group by f.adm_no) f
       where p_amount is not null and abs(f.bal - p_amount) < 0.5 and f.bal > 0)
    select jsonb_agg(row_to_json(r)::jsonb order by r.score desc) from (
      select c.adm_no, s.name, s.class, least(sum(c.score), 100) score, array_agg(distinct c.why) reasons,
             public._student_balance(c.adm_no) balance
        from c join public.students s on s.adm_no = c.adm_no and s.school_id = v_school
       group by c.adm_no, s.name, s.class order by sum(c.score) desc limit 6) r), '[]'::jsonb);
end $$;

-- Paybill confirmations: try the digits / prefix rules too, but only when one student fits.
create or replace function public._match_student(p_school uuid, p_ref text)
returns text
language sql stable security definer
set search_path = public
as $$
  with r as (select upper(regexp_replace(coalesce(p_ref, ''), '[\s\-_./#]', '', 'g')) as k,
                    regexp_replace(coalesce(p_ref, ''), '\D', '', 'g') as d),
  exact as (
    select s.adm_no from public.students s, r
     where s.school_id = p_school and r.k <> ''
       and (upper(regexp_replace(s.adm_no, '[\s\-_./#]', '', 'g')) = r.k
            or upper(regexp_replace(s.adm_no, '[\s\-_./#]', '', 'g')) = regexp_replace(r.k, '^(ADM|ADMNO|ADMISSION|NO)', ''))),
  digits as (
    select s.adm_no from public.students s, r
     where s.school_id = p_school and length(r.d) >= 2 and regexp_replace(s.adm_no, '\D', '', 'g') = r.d)
  select coalesce((select min(adm_no) from exact),
                  (select min(adm_no) from digits having count(*) = 1));
$$;

-- 20. Statement reconciliation ----------------------------------------------------------------
create or replace function public.reconcile_statement(p_kind text, p_file_name text, p_lines jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school(); v_id uuid; l jsonb; i int := 0; v_ref text; v_amt numeric; v_date timestamptz;
  v_pay record; v_status text; v_from date; v_to date; v_match uuid; v_sys numeric; v_mt text;
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_kind not in ('mpesa', 'bank') then raise exception 'Choose M-PESA or bank'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 20000 then
    raise exception 'No money-in lines found in the file';
  end if;
  insert into public.statement_imports (school_id, kind, file_name, created_by) values (v_school, p_kind, p_file_name, auth.uid())
  returning id into v_id;

  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_ref := nullif(upper(btrim(l ->> 'reference')), '');
    v_amt := (l ->> 'amount')::numeric;
    v_date := nullif(l ->> 'date', '')::timestamptz;
    v_match := null; v_sys := null; v_status := 'missing'; v_mt := null;
    if v_amt is null or v_amt <= 0 then continue; end if;
    v_from := least(v_from, v_date::date); v_to := greatest(v_to, v_date::date);
    if v_from is null then v_from := v_date::date; end if;
    if v_to is null then v_to := v_date::date; end if;

    -- By reference (M-PESA code, cheque number, bank reference).
    if v_ref is not null then
      select id, amount into v_pay from public.fee_payments
       where school_id = v_school and status = 'valid'
         and (upper(reference) = v_ref or upper(cheque_no) = v_ref or upper(reference) = 'CHQ ' || v_ref)
       limit 1;
      if found then v_match := v_pay.id; v_sys := v_pay.amount; end if;
      if v_match is null then
        select amount into v_sys from public.other_income where school_id = v_school and status = 'valid' and upper(reference) = v_ref limit 1;
        if found then v_status := case when abs(v_sys - v_amt) < 0.5 then 'matched' else 'mismatch' end; end if;
        select status into v_mt from public.mpesa_transactions where school_id = v_school and upper(trans_id) = v_ref;
        if v_mt = 'ignored' then v_status := 'not_income'; end if;
        if p_kind = 'bank' and v_status = 'missing' then
          select total into v_sys from public.bank_deposits where school_id = v_school and status <> 'void' and upper(slip_ref) = v_ref limit 1;
          if found then v_status := case when abs(v_sys - v_amt) < 0.5 then 'matched' else 'mismatch' end; end if;
        end if;
      end if;
    end if;
    -- Bank: a deposit or bank payment of the same amount within 3 days.
    if p_kind = 'bank' and v_match is null and v_status = 'missing' and v_date is not null then
      select id, amount into v_pay from public.fee_payments p
       where p.school_id = v_school and p.status = 'valid' and p.method = 'Bank' and abs(p.amount - v_amt) < 0.5
         and abs(p.paid_on - v_date::date) <= 3
         and not exists (select 1 from public.statement_lines sl where sl.import_id = v_id and sl.fee_payment_id = p.id)
       order by abs(p.paid_on - v_date::date) limit 1;
      if found then v_match := v_pay.id; v_sys := v_pay.amount;
      else
        select total into v_sys from public.bank_deposits where school_id = v_school and status <> 'void'
           and abs(total - v_amt) < 0.5 and abs(deposited_on - v_date::date) <= 3 limit 1;
        if found then v_status := 'matched'; end if;
      end if;
    end if;
    if v_match is not null then v_status := case when abs(v_sys - v_amt) < 0.5 then 'matched' else 'mismatch' end; end if;

    insert into public.statement_lines (import_id, school_id, line_no, trans_date, reference, details, payer, account, amount,
                                        status, fee_payment_id, system_amount)
    values (v_id, v_school, i, v_date, v_ref, left(l ->> 'details', 300), left(l ->> 'payer', 120), left(l ->> 'account', 60),
            v_amt, v_status, v_match, v_sys);
  end loop;

  update public.statement_imports si set
    period_from = v_from, period_to = v_to,
    line_count = (select count(*) from public.statement_lines where import_id = v_id),
    matched = (select count(*) from public.statement_lines where import_id = v_id and status = 'matched'),
    missing_in_system = (select count(*) from public.statement_lines where import_id = v_id and status = 'missing'),
    amount_mismatch = (select count(*) from public.statement_lines where import_id = v_id and status = 'mismatch'),
    missing_in_statement = (select count(*) from public.fee_payments p
                             where p.school_id = v_school and p.status = 'valid' and p.paid_on between v_from and v_to
                               and p.method = case when p_kind = 'mpesa' then 'M-PESA' else 'Bank' end
                               and not exists (select 1 from public.statement_lines sl where sl.import_id = v_id and sl.fee_payment_id = p.id))
   where id = v_id;
  return (select to_jsonb(si) from public.statement_imports si where id = v_id);
end $$;

create or replace function public.statement_import_details(p_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); si public.statement_imports;
begin
  select * into si from public.statement_imports where id = p_id and school_id = v_school;
  if not found or not public.can_record_payments() then raise exception 'Import not found'; end if;
  return jsonb_build_object(
    'import', to_jsonb(si),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('receipt_no', p.receipt_no, 'adm_no', p.adm_no)
                         order by (l.status = 'matched'), l.line_no)
                       from public.statement_lines l left join public.fee_payments p on p.id = l.fee_payment_id
                      where l.import_id = p_id), '[]'::jsonb),
    'missing_in_statement', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'adm_no', p.adm_no,
                                        'name', s.name, 'amount', p.amount, 'reference', p.reference, 'paid_on', p.paid_on,
                                        'cashier', p.cashier_name) order by p.paid_on)
       from public.fee_payments p left join public.students s on s.adm_no = p.adm_no
      where p.school_id = v_school and p.status = 'valid' and p.paid_on between si.period_from and si.period_to
        and p.method = case when si.kind = 'mpesa' then 'M-PESA' else 'Bank' end
        and not exists (select 1 from public.statement_lines sl where sl.import_id = p_id and sl.fee_payment_id = p.id)), '[]'::jsonb));
end $$;

create or replace function public.resolve_statement_line(p_line_id uuid, p_action text, p_adm_no text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); l public.statement_lines; si public.statement_imports; v_res jsonb; v_day date;
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into l from public.statement_lines where id = p_line_id and school_id = v_school for update;
  if not found then raise exception 'Line not found'; end if;
  select * into si from public.statement_imports where id = l.import_id;
  if p_action in ('ignored', 'not_income') then
    update public.statement_lines set status = p_action where id = l.id;
    if si.kind = 'mpesa' and l.reference is not null then
      update public.mpesa_transactions set status = 'ignored', note = 'Not a fee payment (statement)', resolved_by = auth.uid()
       where school_id = v_school and upper(trans_id) = l.reference and status = 'unmatched';
    end if;
    return jsonb_build_object('status', p_action);
  elsif p_action = 'assign' then
    if l.status not in ('missing') then raise exception 'Only lines missing from the system can be posted'; end if;
    v_day := coalesce(l.trans_date at time zone 'Africa/Nairobi', now() at time zone 'Africa/Nairobi')::date;
    if public._books_locked(v_school, v_day) then raise exception 'The books for % are closed', v_day; end if;
    v_res := public._post_payment(v_school, p_adm_no, l.amount, case when si.kind = 'mpesa' then 'M-PESA' else 'Bank' end,
                                  l.reference, v_day, case when si.kind = 'mpesa' then 'c2b' else 'desk' end, auth.uid(),
                                  jsonb_build_object('payer_name', l.payer, 'notes', 'From ' || si.kind || ' statement'));
    update public.statement_lines set status = 'posted', fee_payment_id = (v_res ->> 'id')::uuid, system_amount = l.amount where id = l.id;
    if si.kind = 'mpesa' and l.reference is not null then
      insert into public.mpesa_transactions (school_id, trans_id, source, amount, bill_ref, payer_name, trans_time,
                                             matched_adm_no, fee_payment_id, status, note, resolved_by)
      values (v_school, l.reference, 'c2b', l.amount, l.account, l.payer, l.trans_date, btrim(p_adm_no), (v_res ->> 'id')::uuid,
              'applied', 'Posted from statement', auth.uid())
      on conflict (school_id, upper(trans_id)) do update
         set status = 'applied', matched_adm_no = excluded.matched_adm_no, fee_payment_id = excluded.fee_payment_id,
             note = excluded.note, resolved_by = excluded.resolved_by
       where public.mpesa_transactions.status = 'unmatched';
    end if;
    return v_res;
  end if;
  raise exception 'Unknown action';
end $$;

-- 21. Expenses, petty cash, suppliers ---------------------------------------------------------
create or replace function public.create_expense(p_category_id uuid, p_supplier_id uuid, p_description text, p_amount numeric,
                                                 p_spent_on date, p_method text default null, p_reference text default null,
                                                 p_attachment_path text default null, p_pay_now boolean default false)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid; v_no text; v_term record; v_dir boolean := public._is_director();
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
  returning id into v_id;
  if v_dir and p_pay_now and p_method is not null then
    perform public.pay_expense(v_id, p_method, p_reference, p_spent_on);
  end if;
  return jsonb_build_object('id', v_id, 'voucher_no', v_no, 'status', (select status from public.expenses where id = v_id));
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
  if e.requested_by = auth.uid() and not public._is_director() then raise exception 'Someone else must approve your own expense'; end if;
  if not p_approve and coalesce(length(btrim(p_note)), 0) < 3 then raise exception 'Say why it is rejected'; end if;
  update public.expenses set status = case when p_approve then 'approved' else 'rejected' end,
         approved_by = auth.uid(), approved_by_name = public._caller_name(), approved_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_id;
end $$;

create or replace function public.petty_cash_balance(p_school uuid)
returns numeric language sql stable security definer set search_path = public
as $$
  select coalesce((select sum(amount) from public.petty_cash_topups where school_id = p_school), 0)
       - coalesce((select sum(amount) from public.expenses where school_id = p_school and status = 'paid' and method = 'Petty cash'), 0);
$$;

create or replace function public.pay_expense(p_id uuid, p_method text, p_reference text default null, p_paid_on date default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); e public.expenses; v_day date := coalesce(p_paid_on, public._today());
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into e from public.expenses where id = p_id and school_id = v_school for update;
  if not found or e.status <> 'approved' then raise exception 'Only approved expenses can be paid'; end if;
  if p_method not in ('Cash', 'Petty cash', 'Bank', 'M-PESA', 'Cheque') then raise exception 'Choose how it was paid'; end if;
  if public._books_locked(v_school, v_day) then raise exception 'The books for % are closed', v_day; end if;
  if p_method = 'Petty cash' and public.petty_cash_balance(v_school) < e.amount then
    raise exception 'Petty cash has only %. Top it up first.', public._fmt_kes(public.petty_cash_balance(v_school));
  end if;
  update public.expenses set status = 'paid', method = p_method, reference = coalesce(nullif(btrim(p_reference), ''), reference),
         paid_by = auth.uid(), paid_at = now(), paid_on = v_day
   where id = p_id;
end $$;

create or replace function public.void_expense(p_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); e public.expenses;
begin
  if v_school is null or not public.can_approve_finance() then raise exception 'Only the Director or School Admin can void expenses' using errcode = '42501'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 4 then raise exception 'Give a reason'; end if;
  select * into e from public.expenses where id = p_id and school_id = v_school for update;
  if not found or e.status = 'void' then raise exception 'Expense not found'; end if;
  if e.status = 'paid' and public._books_locked(v_school, coalesce(e.paid_on, e.spent_on)) and not public._is_director() then
    raise exception 'The books for that date are closed';
  end if;
  update public.expenses set status = 'void', decision_note = btrim(p_reason) where id = p_id;
end $$;

create or replace function public.add_petty_topup(p_amount numeric, p_source_method text, p_reference text, p_date date, p_notes text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_manage_fees() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount'; end if;
  if public._books_locked(v_school, coalesce(p_date, public._today())) then raise exception 'The books for that date are closed'; end if;
  insert into public.petty_cash_topups (school_id, amount, source_method, reference, topped_on, notes, created_by)
  values (v_school, p_amount, coalesce(p_source_method, 'Cash'), nullif(btrim(p_reference), ''), coalesce(p_date, public._today()),
          nullif(btrim(p_notes), ''), auth.uid());
end $$;

create or replace function public.petty_cash_summary()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'float', coalesce((select petty_cash_float from public.finance_settings where school_id = v_school), 0),
    'balance', public.petty_cash_balance(v_school),
    'topups', coalesce((select jsonb_agg(to_jsonb(t) order by t.topped_on desc) from (select * from public.petty_cash_topups
                         where school_id = v_school order by topped_on desc limit 30) t), '[]'::jsonb),
    'spent_this_month', coalesce((select sum(amount) from public.expenses where school_id = v_school and status = 'paid'
                                   and method = 'Petty cash' and paid_on >= date_trunc('month', public._today())::date), 0));
end $$;

create or replace function public.supplier_overview()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when not public.can_record_payments() then null else coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'name', s.name, 'phone', s.phone, 'email', s.email, 'kra_pin', s.kra_pin, 'bank_details', s.bank_details,
    'notes', s.notes, 'active', s.active,
    'owed', (select coalesce(sum(amount), 0) from public.expenses e where e.supplier_id = s.id and e.status = 'approved'),
    'paid', (select coalesce(sum(amount), 0) from public.expenses e where e.supplier_id = s.id and e.status = 'paid'),
    'pending', (select coalesce(sum(amount), 0) from public.expenses e where e.supplier_id = s.id and e.status = 'pending'),
    'last_paid', (select max(paid_on) from public.expenses e where e.supplier_id = s.id and e.status = 'paid')
  ) order by s.name), '[]'::jsonb) end
  from public.suppliers s where s.school_id = public._staff_school();
$$;

-- 22. Other income -------------------------------------------------------------------------------
create or replace function public.record_other_income(p_category text, p_payer text, p_adm_no text, p_amount numeric, p_method text,
                                                      p_reference text, p_received_on date, p_notes text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_day date := coalesce(p_received_on, public._today()); v_id uuid; v_no text; v_code text;
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Only finance staff can record income' using errcode = '42501'; end if;
  if coalesce(btrim(p_category), '') = '' then raise exception 'Choose what the money is for'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount'; end if;
  if p_method not in ('M-PESA', 'Bank', 'Cash', 'Cheque', 'Other') then raise exception 'Choose how it was paid'; end if;
  if v_day > public._today() then raise exception 'The date can''t be in the future'; end if;
  if public._books_locked(v_school, v_day) then raise exception 'The books for % are closed', v_day; end if;
  if v_day < public._today() and not public.can_approve_finance() then
    raise exception 'Back-dated receipts need the Director or School Admin';
  end if;
  if nullif(btrim(p_adm_no), '') is not null and not exists (select 1 from public.students where adm_no = btrim(p_adm_no) and school_id = v_school) then
    raise exception 'No student % at this school', p_adm_no;
  end if;
  v_no := public._next_no(v_school, 'OIR');
  insert into public.other_income (school_id, receipt_no, category, payer, adm_no, amount, method, reference, received_on, notes,
                                   recorded_by, recorded_by_name)
  values (v_school, v_no, btrim(p_category), nullif(btrim(p_payer), ''), nullif(btrim(p_adm_no), ''), p_amount, p_method,
          nullif(btrim(p_reference), ''), v_day, nullif(btrim(p_notes), ''), auth.uid(), public._caller_name())
  returning id, verify_code into v_id, v_code;
  return jsonb_build_object('id', v_id, 'receipt_no', v_no, 'verify_code', v_code);
end $$;

-- 23. Budgets ------------------------------------------------------------------------------------
create or replace function public.budget_vs_actual(p_year text, p_term text default null)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when not public.can_record_payments() then null else coalesce(jsonb_agg(jsonb_build_object(
    'category_id', c.id, 'category', c.name,
    'budget', coalesce(b.amount, 0),
    'spent', coalesce(x.spent, 0), 'committed', coalesce(x.committed, 0),
    'remaining', coalesce(b.amount, 0) - coalesce(x.spent, 0) - coalesce(x.committed, 0),
    'percent', case when coalesce(b.amount, 0) > 0 then round((coalesce(x.spent, 0) + coalesce(x.committed, 0)) * 100 / b.amount, 1) end
  ) order by c.name), '[]'::jsonb) end
  from public.expense_categories c
  left join public.budgets b on b.category_id = c.id and b.academic_year = p_year and b.term = coalesce(p_term, '')
  left join lateral (select sum(amount) filter (where status = 'paid') spent,
                            sum(amount) filter (where status in ('approved', 'pending')) committed
                       from public.expenses e where e.category_id = c.id and e.academic_year = p_year
                        and (p_term is null or e.term = p_term)) x on true
  where c.school_id = public._staff_school() and (c.active or b.amount is not null or x.spent is not null);
$$;

-- 24. Reports -------------------------------------------------------------------------------------
-- Every report returns { title, columns, rows, totals }.
create or replace function public.finance_report(p_kind text, p_from date, p_to date, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_rows jsonb; v_cols jsonb; v_title text; v_term record;
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a date range'; end if;

  if p_kind = 'collections_daily' then
    v_title := 'Daily collections';
    v_cols := '["Date","Receipts","M-PESA","Cash","Bank","Cheque","Other","Total"]';
    select coalesce(jsonb_agg(jsonb_build_array(paid_on, n, mp, ca, ba, ch, ot, tot) order by paid_on), '[]') into v_rows from (
      select paid_on, count(*) n, coalesce(sum(amount) filter (where method = 'M-PESA'), 0) mp,
             coalesce(sum(amount) filter (where method = 'Cash'), 0) ca, coalesce(sum(amount) filter (where method = 'Bank'), 0) ba,
             coalesce(sum(amount) filter (where method = 'Cheque'), 0) ch, coalesce(sum(amount) filter (where method = 'Other'), 0) ot,
             sum(amount) tot
        from public.fee_payments where school_id = v_school and status = 'valid' and paid_on between p_from and p_to group by paid_on) x;

  elsif p_kind = 'by_method' then
    v_title := 'Collections by payment method';
    v_cols := '["Method","Receipts","Total","Share %"]';
    select coalesce(jsonb_agg(jsonb_build_array(method, n, tot, share) order by tot desc), '[]') into v_rows from (
      select method, n, tot, round(tot * 100 / nullif(sum(tot) over (), 0), 1) share from (
        select method, count(*) n, sum(amount) tot from public.fee_payments
         where school_id = v_school and status = 'valid' and paid_on between p_from and p_to group by method) y) x;

  elsif p_kind = 'by_source' then
    v_title := 'Collections by channel';
    v_cols := '["Channel","Receipts","Total"]';
    select coalesce(jsonb_agg(jsonb_build_array(case source when 'stk' then 'Paid in the app' when 'c2b' then 'Paybill (automatic)' else 'Fee desk' end, n, tot) order by tot desc), '[]')
      into v_rows from (select source, count(*) n, sum(amount) tot from public.fee_payments
       where school_id = v_school and status = 'valid' and paid_on between p_from and p_to group by source) x;

  elsif p_kind = 'by_cashier' then
    v_title := 'Collections by cashier';
    v_cols := '["Cashier","Receipts","Cash","Other methods","Total"]';
    select coalesce(jsonb_agg(jsonb_build_array(c, n, ca, tot - ca, tot) order by tot desc), '[]') into v_rows from (
      select coalesce(cashier_name, '—') c, count(*) n, coalesce(sum(amount) filter (where method = 'Cash'), 0) ca, sum(amount) tot
        from public.fee_payments where school_id = v_school and status = 'valid' and paid_on between p_from and p_to group by 1) x;

  elsif p_kind = 'by_item' then
    v_title := 'Collections by fee item';
    v_cols := '["Fee item","Amount","Share %"]';
    select coalesce(jsonb_agg(jsonb_build_array(lbl, amt, share) order by amt desc), '[]') into v_rows from (
      select lbl, amt, round(amt * 100 / nullif(sum(amt) over (), 0), 1) share from (
        select coalesce(fi.name, a.label, 'Fees') lbl, sum(a.amount) amt
          from public.payment_allocations a join public.fee_payments p on p.id = a.fee_payment_id
          left join public.fee_items fi on fi.id = a.fee_item_id
         where a.school_id = v_school and p.status = 'valid' and p.paid_on between p_from and p_to group by 1) y) x;

  elsif p_kind = 'by_class' then
    v_title := 'Fees by class';
    v_cols := '["Class","Students","Billed","Paid","Balance","Collected in period","Rate %"]';
    select coalesce(jsonb_agg(jsonb_build_array(class, n, billed, paid, billed - paid, coll,
             case when billed > 0 then round(paid * 100 / billed, 1) end) order by class), '[]') into v_rows from (
      select s.class, count(distinct s.adm_no) n,
             coalesce(sum(f.total_fees), 0) billed, coalesce(sum(f.paid_fees), 0) paid,
             coalesce((select sum(p.amount) from public.fee_payments p join public.students s2 on s2.adm_no = p.adm_no
                        where p.school_id = v_school and p.status = 'valid' and s2.class = s.class
                          and p.paid_on between p_from and p_to), 0) coll
        from public.students s left join public.fees f on f.adm_no = s.adm_no
       where s.school_id = v_school
         and (nullif(p_params ->> 'academic_year', '') is null or f.academic_year = p_params ->> 'academic_year')
         and (nullif(p_params ->> 'term', '') is null or f.term = p_params ->> 'term')
       group by s.class) x;

  elsif p_kind = 'discounts' then
    v_title := 'Discounts, waivers and credit notes';
    v_cols := '["Date","Adm No","Name","Class","Type","Detail","Amount"]';
    select coalesce(jsonb_agg(jsonb_build_array(d, adm_no, name, class, typ, det, amt) order by d), '[]') into v_rows from (
      select i.issue_date d, i.adm_no, s.name, s.class, 'Discount' typ, l.description det, -l.amount amt
        from public.invoice_lines l join public.invoices i on i.id = l.invoice_id left join public.students s on s.adm_no = i.adm_no
       where i.school_id = v_school and i.status = 'open' and l.kind = 'discount' and i.issue_date between p_from and p_to
      union all
      select a.effective_on, a.adm_no, s.name, s.class, initcap(replace(a.kind, '_', ' ')), a.doc_no || ': ' || a.reason, a.amount
        from public.fee_adjustments a left join public.students s on s.adm_no = a.adm_no
       where a.school_id = v_school and a.status = 'valid' and a.kind in ('credit_note', 'waiver') and a.effective_on between p_from and p_to) x;

  elsif p_kind = 'adjustments' then
    v_title := 'Adjustments, refunds and transfers';
    v_cols := '["Date","Document","Type","Adm No","Name","Amount","Reason","By"]';
    select coalesce(jsonb_agg(jsonb_build_array(a.effective_on, a.doc_no, initcap(replace(a.kind, '_', ' ')), a.adm_no, s.name, a.amount,
             a.reason, a.created_by_name) order by a.effective_on, a.doc_no), '[]') into v_rows
      from public.fee_adjustments a left join public.students s on s.adm_no = a.adm_no
     where a.school_id = v_school and a.status = 'valid' and a.effective_on between p_from and p_to;

  elsif p_kind = 'voids' then
    v_title := 'Voided receipts';
    v_cols := '["Receipt","Paid on","Adm No","Name","Amount","Method","Reason","Voided"]';
    select coalesce(jsonb_agg(jsonb_build_array(p.receipt_no, p.paid_on, p.adm_no, s.name, p.amount, p.method, p.void_reason,
             to_char(p.voided_at at time zone 'Africa/Nairobi', 'YYYY-MM-DD HH24:MI')) order by p.voided_at), '[]') into v_rows
      from public.fee_payments p left join public.students s on s.adm_no = p.adm_no
     where p.school_id = v_school and p.status = 'void' and (p.voided_at at time zone 'Africa/Nairobi')::date between p_from and p_to;

  elsif p_kind = 'other_income' then
    v_title := 'Other income';
    v_cols := '["Category","Receipts","Total"]';
    select coalesce(jsonb_agg(jsonb_build_array(category, n, tot) order by tot desc), '[]') into v_rows from (
      select category, count(*) n, sum(amount) tot from public.other_income
       where school_id = v_school and status = 'valid' and received_on between p_from and p_to group by category) x;

  elsif p_kind = 'expenses_by_category' then
    v_title := 'Expenses by category';
    v_cols := '["Category","Vouchers","Paid","Approved, not paid"]';
    select coalesce(jsonb_agg(jsonb_build_array(cat, n, paid, owed) order by paid desc), '[]') into v_rows from (
      select coalesce(c.name, 'Uncategorised') cat, count(*) n,
             coalesce(sum(e.amount) filter (where e.status = 'paid'), 0) paid,
             coalesce(sum(e.amount) filter (where e.status = 'approved'), 0) owed
        from public.expenses e left join public.expense_categories c on c.id = e.category_id
       where e.school_id = v_school and e.status in ('paid', 'approved') and coalesce(e.paid_on, e.spent_on) between p_from and p_to
       group by 1) x;

  elsif p_kind = 'income_vs_expense' then
    v_title := 'Income and expenditure';
    v_cols := '["Month","Fee income","Other income","Expenses","Surplus / deficit"]';
    select coalesce(jsonb_agg(jsonb_build_array(to_char(m, 'Mon YYYY'), fi, oi, ex, fi + oi - ex) order by m), '[]') into v_rows from (
      select m,
             coalesce((select sum(amount) from public.fee_payments where school_id = v_school and status = 'valid'
                        and paid_on between greatest(m, p_from) and least((m + interval '1 month - 1 day')::date, p_to)), 0) fi,
             coalesce((select sum(amount) from public.other_income where school_id = v_school and status = 'valid'
                        and received_on between greatest(m, p_from) and least((m + interval '1 month - 1 day')::date, p_to)), 0) oi,
             coalesce((select sum(amount) from public.expenses where school_id = v_school and status = 'paid'
                        and coalesce(paid_on, spent_on) between greatest(m, p_from) and least((m + interval '1 month - 1 day')::date, p_to)), 0) ex
        from (select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date m) months) x;

  elsif p_kind = 'general_ledger' then
    -- Double entry for accounting software (QuickBooks / Sage / Excel).
    v_title := 'General ledger journal';
    v_cols := '["Date","Document","Account","Description","Debit","Credit"]';
    select coalesce(jsonb_agg(jsonb_build_array(d, doc, acc, descr, dr, cr) order by d, doc, dr desc), '[]') into v_rows from (
      select p.paid_on d, p.receipt_no doc,
             case p.method when 'Cash' then 'Cash on hand' when 'M-PESA' then 'M-PESA (paybill)' when 'Cheque' then 'Cheques in hand' else 'Bank' end acc,
             'Fees received ' || p.adm_no descr, p.amount dr, 0::numeric cr
        from public.fee_payments p where p.school_id = v_school and p.status = 'valid' and p.paid_on between p_from and p_to
      union all
      select p.paid_on, p.receipt_no, 'Fees receivable', 'Fees received ' || p.adm_no, 0, p.amount
        from public.fee_payments p where p.school_id = v_school and p.status = 'valid' and p.paid_on between p_from and p_to
      union all
      select i.issue_date, i.invoice_no, 'Fees receivable', 'Fees billed ' || i.adm_no || ' ' || i.term || ' ' || i.academic_year, l.amount, 0
        from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
       where i.school_id = v_school and i.status = 'open' and l.amount > 0 and i.issue_date between p_from and p_to
      union all
      select i.issue_date, i.invoice_no, 'Fee income: ' || coalesce(fi.name, l.description), 'Fees billed ' || i.adm_no, 0, l.amount
        from public.invoices i join public.invoice_lines l on l.invoice_id = i.id left join public.fee_items fi on fi.id = l.fee_item_id
       where i.school_id = v_school and i.status = 'open' and l.amount > 0 and i.issue_date between p_from and p_to
      union all
      select i.issue_date, i.invoice_no, 'Discounts and waivers allowed', l.description, -l.amount, 0
        from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
       where i.school_id = v_school and i.status = 'open' and l.amount < 0 and i.issue_date between p_from and p_to
      union all
      select i.issue_date, i.invoice_no, 'Fees receivable', l.description, 0, -l.amount
        from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
       where i.school_id = v_school and i.status = 'open' and l.amount < 0 and i.issue_date between p_from and p_to
      union all
      select a.effective_on, a.doc_no, 'Fees receivable', 'Refund ' || a.adm_no, a.amount, 0
        from public.fee_adjustments a where a.school_id = v_school and a.status = 'valid' and a.kind = 'refund' and a.effective_on between p_from and p_to
      union all
      select a.effective_on, a.doc_no, case a.method when 'Cash' then 'Cash on hand' when 'M-PESA' then 'M-PESA (paybill)' else 'Bank' end,
             'Refund ' || a.adm_no, 0, a.amount
        from public.fee_adjustments a where a.school_id = v_school and a.status = 'valid' and a.kind = 'refund' and a.effective_on between p_from and p_to
      union all
      select o.received_on, o.receipt_no, case o.method when 'Cash' then 'Cash on hand' when 'M-PESA' then 'M-PESA (paybill)' when 'Cheque' then 'Cheques in hand' else 'Bank' end,
             o.category || coalesce(' · ' || o.payer, ''), o.amount, 0
        from public.other_income o where o.school_id = v_school and o.status = 'valid' and o.received_on between p_from and p_to
      union all
      select o.received_on, o.receipt_no, 'Other income: ' || o.category, coalesce(o.payer, o.category), 0, o.amount
        from public.other_income o where o.school_id = v_school and o.status = 'valid' and o.received_on between p_from and p_to
      union all
      select coalesce(e.paid_on, e.spent_on), e.voucher_no, 'Expense: ' || coalesce(c.name, 'Uncategorised'), e.description, e.amount, 0
        from public.expenses e left join public.expense_categories c on c.id = e.category_id
       where e.school_id = v_school and e.status = 'paid' and coalesce(e.paid_on, e.spent_on) between p_from and p_to
      union all
      select coalesce(e.paid_on, e.spent_on), e.voucher_no,
             case e.method when 'Cash' then 'Cash on hand' when 'Petty cash' then 'Petty cash' when 'M-PESA' then 'M-PESA (paybill)' else 'Bank' end,
             e.description, 0, e.amount
        from public.expenses e where e.school_id = v_school and e.status = 'paid' and coalesce(e.paid_on, e.spent_on) between p_from and p_to
      union all
      select d.deposited_on, d.deposit_no, 'Bank', 'Deposit ' || d.bank_account, d.total, 0
        from public.bank_deposits d where d.school_id = v_school and d.status <> 'void' and d.deposited_on between p_from and p_to
      union all
      select d.deposited_on, d.deposit_no, 'Cash on hand', 'Deposit ' || d.bank_account, 0, d.cash_amount
        from public.bank_deposits d where d.school_id = v_school and d.status <> 'void' and d.cash_amount > 0 and d.deposited_on between p_from and p_to
      union all
      select d.deposited_on, d.deposit_no, 'Cheques in hand', 'Deposit ' || d.bank_account, 0, d.cheque_amount
        from public.bank_deposits d where d.school_id = v_school and d.status <> 'void' and d.cheque_amount > 0 and d.deposited_on between p_from and p_to
      union all
      select t.topped_on, 'PETTY', 'Petty cash', 'Petty cash top-up', t.amount, 0
        from public.petty_cash_topups t where t.school_id = v_school and t.topped_on between p_from and p_to
      union all
      select t.topped_on, 'PETTY', case t.source_method when 'Cash' then 'Cash on hand' when 'M-PESA' then 'M-PESA (paybill)' else 'Bank' end,
             'Petty cash top-up', 0, t.amount
        from public.petty_cash_topups t where t.school_id = v_school and t.topped_on between p_from and p_to) x;

  elsif p_kind = 'term_summary' then
    -- Board of Management summary for a term.
    select * into v_term from public._current_term(v_school);
    return jsonb_build_object(
      'title', 'Term finance summary',
      'term', coalesce(nullif(p_params ->> 'term', ''), v_term.term), 'academic_year', coalesce(nullif(p_params ->> 'academic_year', ''), v_term.academic_year),
      'students', (select count(*) from public.students where school_id = v_school),
      'billed', (select coalesce(sum(f.total_fees), 0) from public.fees f join public.students s on s.adm_no = f.adm_no
                  where s.school_id = v_school and f.academic_year = coalesce(nullif(p_params ->> 'academic_year', ''), v_term.academic_year)
                    and f.term = coalesce(nullif(p_params ->> 'term', ''), v_term.term)),
      'paid', (select coalesce(sum(f.paid_fees), 0) from public.fees f join public.students s on s.adm_no = f.adm_no
                where s.school_id = v_school and f.academic_year = coalesce(nullif(p_params ->> 'academic_year', ''), v_term.academic_year)
                  and f.term = coalesce(nullif(p_params ->> 'term', ''), v_term.term)),
      'outstanding_all', (select coalesce(sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)), 0) from public.fees f
                           join public.students s on s.adm_no = f.adm_no where s.school_id = v_school),
      'collected', (select coalesce(sum(amount), 0) from public.fee_payments where school_id = v_school and status = 'valid' and paid_on between p_from and p_to),
      'other_income', (select coalesce(sum(amount), 0) from public.other_income where school_id = v_school and status = 'valid' and received_on between p_from and p_to),
      'expenses', (select coalesce(sum(amount), 0) from public.expenses where school_id = v_school and status = 'paid' and coalesce(paid_on, spent_on) between p_from and p_to),
      'discounts', (select coalesce(sum(-l.amount), 0) from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
                     where i.school_id = v_school and i.status = 'open' and l.amount < 0 and i.issue_date between p_from and p_to),
      'sponsor_income', (select coalesce(sum(amount), 0) from public.sponsor_payments where school_id = v_school and status = 'valid' and received_on between p_from and p_to),
      'defaulters', (select count(*) from public._defaulter_rows(v_school, '{}'::jsonb)),
      'by_method', public.finance_report('by_method', p_from, p_to, '{}') -> 'rows',
      'by_item', public.finance_report('by_item', p_from, p_to, '{}') -> 'rows',
      'by_class', public.finance_report('by_class', p_from, p_to, p_params) -> 'rows',
      'expenses_by_category', public.finance_report('expenses_by_category', p_from, p_to, '{}') -> 'rows',
      'aging', public.debt_aging() -> 'totals');
  else
    raise exception 'Unknown report %', p_kind;
  end if;
  return jsonb_build_object('title', v_title, 'columns', v_cols, 'rows', v_rows, 'from', p_from, 'to', p_to);
end $$;

-- 25. Bursar dashboard ------------------------------------------------------------------------------
create or replace function public.bursar_dashboard()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_term record; v_today date := public._today();
begin
  if v_school is null or not public.can_record_payments() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into v_term from public._current_term(v_school);
  return jsonb_build_object(
    'today', (select jsonb_build_object('total', coalesce(sum(amount), 0), 'count', count(*)) from public.fee_payments
               where school_id = v_school and status = 'valid' and paid_on = v_today),
    'week', (select coalesce(sum(amount), 0) from public.fee_payments where school_id = v_school and status = 'valid'
              and paid_on >= date_trunc('week', v_today)::date),
    'month', (select coalesce(sum(amount), 0) from public.fee_payments where school_id = v_school and status = 'valid'
               and paid_on >= date_trunc('month', v_today)::date),
    'term', jsonb_build_object('term', v_term.term, 'academic_year', v_term.academic_year,
      'billed', (select coalesce(sum(f.total_fees), 0) from public.fees f join public.students s on s.adm_no = f.adm_no
                  where s.school_id = v_school and f.academic_year = v_term.academic_year and f.term = v_term.term),
      'paid', (select coalesce(sum(f.paid_fees), 0) from public.fees f join public.students s on s.adm_no = f.adm_no
                where s.school_id = v_school and f.academic_year = v_term.academic_year and f.term = v_term.term),
      'collected', (select coalesce(sum(amount), 0) from public.fee_payments where school_id = v_school and status = 'valid'
                     and paid_on >= coalesce(v_term.opening_date, date_trunc('month', v_today)::date))),
    'outstanding', (select coalesce(sum(greatest(b, 0)), 0) from (select sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)) b
                     from public.fees f join public.students s on s.adm_no = f.adm_no where s.school_id = v_school group by f.adm_no) x),
    'credit', (select coalesce(sum(-least(b, 0)), 0) from (select sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)) b
                from public.fees f join public.students s on s.adm_no = f.adm_no where s.school_id = v_school group by f.adm_no) x),
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'total', coalesce(t, 0)) order by d), '[]'::jsonb) from (
               select g::date d, (select sum(amount) from public.fee_payments where school_id = v_school and status = 'valid' and paid_on = g::date) t
                 from generate_series(v_today - 29, v_today, interval '1 day') g) x),
    'by_method', (select coalesce(jsonb_object_agg(method, tot), '{}'::jsonb) from (select method, sum(amount) tot from public.fee_payments
                   where school_id = v_school and status = 'valid' and paid_on >= date_trunc('month', v_today)::date group by method) x),
    'classes_owing', (select coalesce(jsonb_agg(jsonb_build_object('class', class, 'balance', bal, 'students', n) order by bal desc), '[]'::jsonb) from (
                       select s.class, sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)) bal, count(distinct s.adm_no) filter
                              (where coalesce(f.total_fees, 0) > coalesce(f.paid_fees, 0)) n
                         from public.students s join public.fees f on f.adm_no = s.adm_no where s.school_id = v_school
                        group by s.class having sum(coalesce(f.total_fees, 0) - coalesce(f.paid_fees, 0)) > 0 order by 2 desc limit 6) x),
    'alerts', jsonb_build_object(
      'unmatched_mpesa', (select count(*) from public.mpesa_transactions where school_id = v_school and status = 'unmatched'),
      'pending_approvals', (select count(*) from public.finance_requests where school_id = v_school and status = 'pending'),
      'pending_expenses', (select count(*) from public.expenses where school_id = v_school and status = 'pending'),
      'cheques_pending', (select count(*) from public.fee_payments where school_id = v_school and status = 'valid' and cheque_status = 'pending'),
      'plans_overdue', (select count(*) from public.payment_plans p where p.school_id = v_school and p.status = 'active'
                         and (public._plan_state(p.id) ->> 'state') = 'overdue'),
      'unclosed_days', (select count(distinct paid_on) from public.fee_payments p where p.school_id = v_school and p.status = 'valid'
                         and p.method = 'Cash' and p.paid_on between v_today - 14 and v_today - 1
                         and not exists (select 1 from public.cash_days d where d.school_id = v_school and d.day = p.paid_on)),
      'today_closed', exists (select 1 from public.cash_days where school_id = v_school and day = v_today),
      'sms_queued', (select count(*) from public.sms_outbox where school_id = v_school and status = 'queued'),
      'not_billed', case when v_term.term is null then 0 else (select count(*) from public.students s where s.school_id = v_school
                     and not exists (select 1 from public.fees f where f.adm_no = s.adm_no and f.academic_year = v_term.academic_year and f.term = v_term.term)) end),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'adm_no', p.adm_no, 'name', s.name,
                 'amount', p.amount, 'method', p.method, 'source', p.source, 'paid_on', p.paid_on, 'created_at', p.created_at) order by p.created_at desc), '[]'::jsonb)
                 from (select * from public.fee_payments where school_id = v_school and status = 'valid' order by created_at desc limit 8) p
                 left join public.students s on s.adm_no = p.adm_no),
    'books_locked_until', (select books_locked_until from public.finance_settings where school_id = v_school));
end $$;

-- 26. M-PESA settings: School Director only ------------------------------------------------------------
create or replace function public.save_mpesa_settings(
  p_environment text, p_transaction_type text, p_shortcode text, p_till_number text default null,
  p_consumer_key text default null, p_consumer_secret text default null, p_passkey text default null,
  p_enabled boolean default true)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_row public.school_mpesa_settings;
  v_short text := regexp_replace(coalesce(p_shortcode, ''), '\s', '', 'g');
  v_till text := nullif(regexp_replace(coalesce(p_till_number, ''), '\s', '', 'g'), '');
begin
  if v_school is null or not public._is_director() then
    raise exception 'Only the School Director can change payment details' using errcode = '42501';
  end if;
  if p_environment not in ('sandbox', 'production') then raise exception 'Choose sandbox or production'; end if;
  if p_transaction_type not in ('paybill', 'till') then raise exception 'Choose paybill or till'; end if;
  if v_short !~ '^\d{5,7}$' then raise exception 'Enter the paybill / store number (5–7 digits)'; end if;
  if p_transaction_type = 'till' and (v_till is null or v_till !~ '^\d{5,8}$') then
    raise exception 'Enter the till number parents pay to';
  end if;

  insert into public.school_mpesa_settings (school_id) values (v_school) on conflict (school_id) do nothing;
  select * into v_row from public.school_mpesa_settings where school_id = v_school for update;

  update public.school_mpesa_settings set
    environment        = p_environment,
    transaction_type   = p_transaction_type,
    shortcode          = v_short,
    till_number        = case when p_transaction_type = 'till' then v_till end,
    consumer_key_id    = public._vault_put(v_row.consumer_key_id, p_consumer_key, 'mpesa_key'),
    consumer_secret_id = public._vault_put(v_row.consumer_secret_id, p_consumer_secret, 'mpesa_secret'),
    passkey_id         = public._vault_put(v_row.passkey_id, p_passkey, 'mpesa_passkey'),
    c2b_registered_at  = case when v_row.shortcode is distinct from v_short
                              or v_row.environment is distinct from p_environment then null
                              else v_row.c2b_registered_at end,
    last_test_ok       = null,
    updated_by         = auth.uid(),
    updated_at         = now()
  where school_id = v_school
  returning * into v_row;

  update public.school_mpesa_settings
     set enabled = coalesce(p_enabled, true)
                   and consumer_key_id is not null and consumer_secret_id is not null and passkey_id is not null
   where school_id = v_school;

  return public.mpesa_settings_status();
end $$;

create or replace function public.mpesa_settings_status()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public._staff_school() is null or not public.can_record_payments() then null else (
    select coalesce(jsonb_build_object(
      'configured', true,
      'environment', s.environment,
      'transaction_type', s.transaction_type,
      'shortcode', s.shortcode,
      'till_number', s.till_number,
      'has_consumer_key', s.consumer_key_id is not null,
      'has_consumer_secret', s.consumer_secret_id is not null,
      'has_passkey', s.passkey_id is not null,
      'enabled', s.enabled,
      'c2b_registered_at', s.c2b_registered_at,
      'last_test_at', s.last_test_at,
      'last_test_ok', s.last_test_ok,
      'last_test_message', s.last_test_message,
      'unmatched', (select count(*) from public.mpesa_transactions t
                     where t.school_id = s.school_id and t.status = 'unmatched'),
      'can_edit', public._is_director()
    ), jsonb_build_object('configured', false, 'can_edit', public._is_director()))
    from (select 1) one
    left join public.school_mpesa_settings s on s.school_id = public._staff_school()
  ) end;
$$;

-- Unmatched M-PESA payments: Bursar / Admin / Director assign them.
create or replace function public.resolve_mpesa_transaction(p_id uuid, p_adm_no text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare v_school uuid := public._staff_school(); t public.mpesa_transactions; v_res jsonb;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the Bursar, School Admin or Director can assign payments' using errcode = '42501';
  end if;
  select * into t from public.mpesa_transactions where id = p_id and school_id = v_school for update;
  if not found then raise exception 'Payment not found'; end if;
  if t.status <> 'unmatched' then raise exception 'This payment is already %', t.status; end if;
  if nullif(btrim(p_adm_no), '') is null then
    update public.mpesa_transactions set status = 'ignored', note = 'Not a fee payment', resolved_by = auth.uid() where id = t.id;
    return jsonb_build_object('status', 'ignored');
  end if;
  v_res := public._post_payment(v_school, p_adm_no, t.amount, 'M-PESA', t.trans_id,
                                (coalesce(t.trans_time, t.created_at) at time zone 'Africa/Nairobi')::date, t.source, auth.uid(),
                                jsonb_build_object('payer_name', t.payer_name, 'payer_phone', t.msisdn));
  update public.mpesa_transactions
     set status = 'applied', matched_adm_no = btrim(p_adm_no), fee_payment_id = (v_res ->> 'id')::uuid,
         resolved_by = auth.uid(), note = 'Assigned by ' || public._caller_name()
   where id = t.id;
  update public.mpesa_requests set fee_payment_id = (v_res ->> 'id')::uuid, receipt_no = v_res ->> 'receipt_no'
   where school_id = v_school and upper(mpesa_receipt) = upper(t.trans_id) and fee_payment_id is null;
  return v_res;
end $$;

-- 27. Seed sensible defaults for every school (once) ------------------------------------------------
insert into public.finance_settings (school_id) select id from public.schools on conflict do nothing;
insert into public.expense_categories (school_id, name)
select s.id, c from public.schools s,
  unnest(array['Food & provisions', 'Salaries & wages', 'Fuel & transport', 'Repairs & maintenance', 'Utilities',
               'Stationery & printing', 'Teaching materials', 'Exams', 'Medical', 'Sports & activities', 'Bank charges', 'Other']) c
on conflict do nothing;

select set_config('finance.realloc', '1', false);
-- Rebuild allocations for everyone so paid_fees follows the new rules.
do $$
declare r record;
begin
  for r in select distinct s.school_id, f.adm_no from public.fees f join public.students s on s.adm_no = f.adm_no
            where s.school_id is not null loop
    perform public._reallocate_student(r.school_id, r.adm_no);
  end loop;
end $$;

select set_config('finance.realloc', '0', false);

-- 28. Daily scheduled reminders (if pg_cron is available) ------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'finance-reminders';
    perform cron.schedule('finance-reminders', '0 5 * * *', 'select public._process_due_reminders(null)');
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;

-- 28b. Stop a standing discount (future billing only; past invoices are untouched) -------------------
create or replace function public.end_student_discount(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public
as $$
declare v_sid uuid := public._staff_school(); d public.student_discounts;
begin
  if not public.can_approve_finance() then raise exception 'Only the Director or School Admin can stop a discount' using errcode = '42501'; end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'Give a reason'; end if;
  update public.student_discounts set active = false
   where id = p_id and school_id = v_sid and active returning * into d;
  if d.id is null then raise exception 'Discount not found or already stopped'; end if;
  perform public._fin_audit(v_sid, 'discount_ended', 'student_discounts', d.id::text, d.adm_no, d.value,
                            jsonb_build_object('reason', p_reason, 'kind', d.kind));
end $$;

-- 28c. The lock date only changes through lock_books() (so only the Director can reopen) -----------------
create or replace function public._finance_settings_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.books_locked_until is distinct from old.books_locked_until
     and coalesce(current_setting('finance.lock', true), '') <> '1' then
    raise exception 'Use "Close the books" to change the lock date' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.books_locked_until is not null and coalesce(current_setting('finance.lock', true), '') <> '1' then
    new.books_locked_until := null;
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists finance_settings_guard on public.finance_settings;
create trigger finance_settings_guard before insert or update on public.finance_settings
  for each row execute function public._finance_settings_guard();
revoke all on function public._finance_settings_guard() from public, anon, authenticated;

-- 29. Grants ---------------------------------------------------------------------------------------
do $$
declare f record;
begin
  -- Internal helpers: nobody calls these directly.
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_next_no', '_fin_audit', '_books_locked', '_queue_sms', '_notify_student', '_reallocate_student',
                                '_post_payment', '_insert_fee_payment', '_fees_row_for', '_money_in', '_apply_bill_change',
                                '_execute_finance_request', '_bill_student', '_plan_state', '_defaulter_rows', '_fill_template',
                                '_deliver_reminder', '_process_due_reminders', '_current_term', '_match_student', '_parent_phone',
                                'petty_cash_balance', '_student_balance') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  -- App functions: signed-in users (each checks the caller's role itself).
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_is_director', 'can_record_payments', 'can_approve_finance', '_caller_name', 'finance_permissions',
                                'my_admin', 'add_school_admin', 'record_fee_payment', 'create_finance_request', 'decide_finance_request',
                                'cancel_finance_request', 'set_cheque_status', 'cash_day_summary', 'cashbook', 'close_cash_day',
                                'reopen_cash_day', 'lock_books', 'create_bank_deposit', 'set_bank_deposit_status', 'banking_overview',
                                'receipt_details', 'mark_receipt_printed', 'bill_term', 'fee_structure_summary', 'copy_fee_structure',
                                'invoice_details', 'send_invoices', 'record_sponsor_payment', 'sponsors_overview', 'create_payment_plan',
                                'cancel_payment_plan', 'payment_plans_overview', 'defaulters', 'debt_aging', 'send_fee_reminder',
                                'cancel_fee_reminder', 'process_due_reminders', 'student_statement', 'issue_clearance',
                                'suggest_students', 'reconcile_statement', 'statement_import_details', 'resolve_statement_line',
                                'create_expense', 'decide_expense', 'pay_expense', 'void_expense', 'add_petty_topup',
                                'petty_cash_summary', 'supplier_overview', 'record_other_income', 'budget_vs_actual',
                                'finance_report', 'bursar_dashboard', 'save_mpesa_settings', 'mpesa_settings_status',
                                'resolve_mpesa_transaction', 'end_student_discount') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

grant execute on function public._insert_fee_payment(uuid, text, numeric, text, text, date, text, text, text, uuid) to service_role;
grant execute on function public._process_due_reminders(uuid) to service_role;
grant execute on function public._today(), public._norm_phone(text), public._fmt_kes(numeric), public._mask_name(text) to authenticated, service_role;
revoke all on function public.verify_document(text) from public;
grant execute on function public.verify_document(text) to anon, authenticated;
