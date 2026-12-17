-- Payroll (Kenyan statutory deductions), discipline & conduct records, and student health records.
-- Needs 20261217000004_bursar.sql (_is_director, _has_role, _next_no, _queue_sms, _books_locked, expenses, _today, _fmt_kes),
-- 20261218000001_school_ops.sql (_notify, can_sickbay, sickbay_visits, _my_class, _caller_teacher),
-- 20261218000004 (campuses), 20261218000005 and 20261218000006 (staff_tools keys). Safe to run more than once.

-- ═════════════════════════════════════════════ PAYROLL ═════════════════════════════════════════════
-- Who sees salaries: the Director (or the School Admin when there is no Director) and the Bursar.
create or replace function public.can_run_payroll()
returns boolean language sql stable security definer set search_path = public
as $$ select public._is_director() or public._has_role(array['Bursar']); $$;

-- Statutory rates are data, not code, so a Finance Act change is a settings edit.
-- Defaults: 2026 (PAYE bands unchanged; NSSF Year 4 from Feb 2026: 6% to KES 108,000; SHIF 2.75% min 300;
-- Affordable Housing Levy 1.5% + 1.5% employer; NITA KES 50 per employee; SHIF and the levy reduce taxable pay).
create table if not exists public.payroll_settings (
  school_id         uuid primary key references public.schools(id) on delete cascade,
  rates             jsonb not null default '{
    "paye_bands": [{"upto": 24000, "rate": 10}, {"upto": 32333, "rate": 25}, {"upto": 500000, "rate": 30},
                   {"upto": 800000, "rate": 32.5}, {"upto": null, "rate": 35}],
    "personal_relief": 2400,
    "nssf_rate": 6, "nssf_lel": 9000, "nssf_uel": 108000,
    "shif_rate": 2.75, "shif_min": 300,
    "housing_rate": 1.5, "housing_employer_rate": 1.5,
    "nita": 50,
    "shif_housing_deductible": true,
    "effective": "2026-02"}'::jsonb,
  employer_pin      text,
  employer_nssf_no  text,
  employer_shif_no  text,
  pay_day           int not null default 28 check (pay_day between 1 and 31),
  sms_payslips      boolean not null default true,
  updated_at        timestamptz not null default now(),
  updated_by        uuid
);

create table if not exists public.payroll_staff (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  staff_no       text,
  name           text not null,
  job_title      text,
  kind           text not null default 'other' check (kind in ('teacher', 'admin', 'driver', 'other')),
  link_key       text,               -- teachers: TSC no.; office staff: admin id (A0001); drivers: drivers.id
  phone          text,
  email          text,
  id_no          text,
  kra_pin        text,
  nssf_no        text,
  shif_no        text,
  pay_method     text not null default 'bank' check (pay_method in ('bank', 'mpesa', 'cash', 'cheque')),
  bank_name      text,
  bank_branch    text,
  bank_account   text,
  mpesa_phone    text,
  employment     text not null default 'permanent' check (employment in ('permanent', 'contract', 'casual', 'intern')),
  basic          numeric not null default 0 check (basic >= 0),
  paye_exempt    boolean not null default false,
  nssf_exempt    boolean not null default false,
  shif_exempt    boolean not null default false,
  housing_exempt boolean not null default false,
  start_date     date,
  end_date       date,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists payroll_staff_school_idx on public.payroll_staff (school_id, active);
create unique index if not exists payroll_staff_link_uq on public.payroll_staff (school_id, kind, link_key) where link_key is not null;

-- Allowances and deductions. period null = every month; 'YYYY-MM' = that month only.
-- balance (deductions) = loan / advance still owed; the monthly amount stops when it reaches 0.
create table if not exists public.payroll_items (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  staff_id   uuid not null references public.payroll_staff(id) on delete cascade,
  kind       text not null check (kind in ('allowance', 'deduction')),
  name       text not null,
  amount     numeric not null check (amount > 0),
  taxable    boolean not null default true,
  balance    numeric check (balance is null or balance >= 0),
  period     text check (period is null or period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  active     boolean not null default true,
  note       text,
  created_at timestamptz not null default now()
);
create index if not exists payroll_items_staff_idx on public.payroll_items (staff_id, active);

create table if not exists public.payroll_runs (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  period           text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status           text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'paid')),
  totals           jsonb not null default '{}'::jsonb,
  rates            jsonb,
  note             text,
  created_by_name  text,
  submitted_by_name text,
  submitted_at     timestamptz,
  approved_by_name text,
  approved_at      timestamptz,
  paid_by_name     text,
  paid_at          timestamptz,
  paid_on          date,
  pay_method       text,
  pay_reference    text,
  expense_id       uuid,
  created_at       timestamptz not null default now(),
  unique (school_id, period)
);

create table if not exists public.payslips (
  id                 uuid primary key default gen_random_uuid(),
  run_id             uuid not null references public.payroll_runs(id) on delete cascade,
  school_id          uuid not null references public.schools(id) on delete cascade,
  staff_id           uuid not null references public.payroll_staff(id) on delete cascade,
  staff_no           text,
  name               text not null,
  job_title          text,
  kra_pin            text,
  nssf_no            text,
  shif_no            text,
  id_no              text,
  phone              text,
  pay_method         text,
  bank_name          text,
  bank_branch        text,
  account            text,
  paye_exempt        boolean not null default false,
  nssf_exempt        boolean not null default false,
  shif_exempt        boolean not null default false,
  housing_exempt     boolean not null default false,
  basic              numeric not null default 0,
  allowances         jsonb not null default '[]'::jsonb,   -- [{name, amount, taxable}]
  other_deductions   jsonb not null default '[]'::jsonb,   -- [{name, amount, item_id}]
  gross              numeric not null default 0,
  taxable_gross      numeric not null default 0,
  nssf               numeric not null default 0,
  nssf_employer      numeric not null default 0,
  shif               numeric not null default 0,
  housing            numeric not null default 0,
  housing_employer   numeric not null default 0,
  taxable_pay        numeric not null default 0,
  paye_before_relief numeric not null default 0,
  relief             numeric not null default 0,
  paye               numeric not null default 0,
  other_total        numeric not null default 0,
  total_deductions   numeric not null default 0,
  net                numeric not null default 0,
  note               text,
  unique (run_id, staff_id)
);
create index if not exists payslips_staff_idx on public.payslips (staff_id);

create table if not exists public.payroll_remittances (
  id         uuid primary key default gen_random_uuid(),
  run_id     uuid not null references public.payroll_runs(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  kind       text not null check (kind in ('PAYE', 'NSSF', 'SHIF', 'HOUSING', 'NITA', 'OTHER')),
  label      text,
  amount     numeric not null check (amount > 0),
  paid_on    date not null,
  reference  text,
  expense_id uuid,
  recorded_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists payroll_remittances_run_idx on public.payroll_remittances (run_id);

-- Salaries are private: no direct table access at all, only the functions below.
do $$
declare t text;
begin
  foreach t in array array['payroll_settings', 'payroll_staff', 'payroll_items', 'payroll_runs', 'payslips', 'payroll_remittances'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Helpers ----------------------------------------------------------------------------------------------
create or replace function public._pay_guard()
returns uuid language plpgsql stable security definer set search_path = public
as $$
declare v uuid := public._staff_school();
begin
  if v is null or not public.can_run_payroll() then
    raise exception 'Only the Director or the Bursar can open payroll' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public._pay_settings(p_school uuid)
returns public.payroll_settings language plpgsql security definer set search_path = public
as $$
declare s public.payroll_settings;
begin
  select * into s from public.payroll_settings where school_id = p_school;
  if found then return s; end if;
  insert into public.payroll_settings (school_id, employer_pin) values
    (p_school, (select kra_pin from public.finance_settings where school_id = p_school))
  on conflict (school_id) do nothing;
  select * into s from public.payroll_settings where school_id = p_school;
  return s;
end $$;

create or replace function public._paye(p_rates jsonb, p_taxable numeric)
returns numeric language plpgsql immutable
as $$
declare b jsonb; v_prev numeric := 0; v_tax numeric := 0; v_upto numeric;
begin
  if coalesce(p_taxable, 0) <= 0 then return 0; end if;
  for b in select * from jsonb_array_elements(coalesce(p_rates -> 'paye_bands', '[]'::jsonb)) loop
    v_upto := nullif(b ->> 'upto', '')::numeric;
    if v_upto is null or p_taxable <= v_upto then
      return round(v_tax + (p_taxable - v_prev) * (b ->> 'rate')::numeric / 100, 2);
    end if;
    v_tax := v_tax + (v_upto - v_prev) * (b ->> 'rate')::numeric / 100;
    v_prev := v_upto;
  end loop;
  return round(v_tax, 2);
end $$;

create or replace function public._period_label(p text)
returns text language sql stable
as $$ select to_char(to_date(p || '-01', 'YYYY-MM-DD'), 'Mon YYYY') $$;

-- Work out one payslip from its basic, allowances and other deductions, with the run's rates.
create or replace function public._calc_slip(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  s public.payslips; r jsonb; v_allow numeric; v_tax_allow numeric; v_other numeric;
  v_gross numeric; v_nssf numeric; v_shif numeric; v_hous numeric; v_hous_er numeric; v_taxable numeric; v_pb numeric; v_rel numeric;
begin
  select * into s from public.payslips where id = p_id;
  select coalesce(pr.rates, ps.rates) into r from public.payroll_runs pr
    left join public.payroll_settings ps on ps.school_id = pr.school_id where pr.id = s.run_id;
  select coalesce(sum((x ->> 'amount')::numeric), 0),
         coalesce(sum((x ->> 'amount')::numeric) filter (where coalesce((x ->> 'taxable')::boolean, true)), 0)
    into v_allow, v_tax_allow from jsonb_array_elements(s.allowances) x;
  select coalesce(sum((x ->> 'amount')::numeric), 0) into v_other from jsonb_array_elements(s.other_deductions) x;
  v_gross := s.basic + v_allow;
  v_nssf := case when s.nssf_exempt then 0
                 else round(least(v_gross, (r ->> 'nssf_uel')::numeric) * (r ->> 'nssf_rate')::numeric / 100, 2) end;
  v_shif := case when s.shif_exempt or v_gross <= 0 then 0
                 else greatest(round(v_gross * (r ->> 'shif_rate')::numeric / 100, 2), coalesce((r ->> 'shif_min')::numeric, 0)) end;
  v_hous := case when s.housing_exempt then 0 else round(v_gross * (r ->> 'housing_rate')::numeric / 100, 2) end;
  v_hous_er := case when s.housing_exempt then 0 else round(v_gross * coalesce((r ->> 'housing_employer_rate')::numeric, 0) / 100, 2) end;
  v_taxable := greatest(s.basic + v_tax_allow - v_nssf
                        - case when coalesce((r ->> 'shif_housing_deductible')::boolean, true) then v_shif + v_hous else 0 end, 0);
  v_pb := case when s.paye_exempt then 0 else public._paye(r, v_taxable) end;
  v_rel := least(coalesce((r ->> 'personal_relief')::numeric, 0), v_pb);
  update public.payslips set
    gross = v_gross, taxable_gross = s.basic + v_tax_allow, nssf = v_nssf, nssf_employer = v_nssf, shif = v_shif,
    housing = v_hous, housing_employer = v_hous_er, taxable_pay = v_taxable, paye_before_relief = v_pb, relief = v_rel,
    paye = v_pb - v_rel, other_total = v_other,
    total_deductions = v_nssf + v_shif + v_hous + (v_pb - v_rel) + v_other,
    net = v_gross - (v_nssf + v_shif + v_hous + (v_pb - v_rel) + v_other)
   where id = p_id;
end $$;

create or replace function public._run_totals(p_run uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v jsonb; v_nita numeric;
begin
  select coalesce((coalesce(rates, (select rates from public.payroll_settings ps where ps.school_id = pr.school_id)) ->> 'nita')::numeric, 0)
    into v_nita from public.payroll_runs pr where id = p_run;
  select jsonb_build_object(
           'staff', count(*), 'basic', coalesce(sum(basic), 0), 'gross', coalesce(sum(gross), 0), 'net', coalesce(sum(net), 0),
           'paye', coalesce(sum(paye), 0), 'nssf', coalesce(sum(nssf), 0), 'nssf_employer', coalesce(sum(nssf_employer), 0),
           'shif', coalesce(sum(shif), 0), 'housing', coalesce(sum(housing), 0), 'housing_employer', coalesce(sum(housing_employer), 0),
           'other', coalesce(sum(other_total), 0), 'nita', v_nita * count(*),
           'negative', count(*) filter (where net < 0),
           'employer_cost', coalesce(sum(gross + nssf_employer + housing_employer), 0) + v_nita * count(*))
    into v from public.payslips where run_id = p_run;
  update public.payroll_runs set totals = v where id = p_run;
  return v;
end $$;

-- What is owed to each body for a run (employee + employer shares), less what was recorded as paid.
create or replace function public._run_dues(p_run uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  with t as (select totals from public.payroll_runs where id = p_run),
  due as (
    select 'PAYE' kind, (totals ->> 'paye')::numeric amount from t union all
    select 'NSSF', (totals ->> 'nssf')::numeric + (totals ->> 'nssf_employer')::numeric from t union all
    select 'SHIF', (totals ->> 'shif')::numeric from t union all
    select 'HOUSING', (totals ->> 'housing')::numeric + (totals ->> 'housing_employer')::numeric from t union all
    select 'NITA', (totals ->> 'nita')::numeric from t union all
    select 'OTHER', (totals ->> 'other')::numeric from t)
  select coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'due', coalesce(d.amount, 0),
           'paid', coalesce((select sum(amount) from public.payroll_remittances r where r.run_id = p_run and r.kind = d.kind), 0))), '[]'::jsonb)
    from due d;
$$;

-- Staff register ----------------------------------------------------------------------------------------
create or replace function public.payroll_staff_list()
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard();
begin
  perform public._pay_settings(v_school);
  return coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object(
            'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.kind, i.name) from public.payroll_items i where i.staff_id = s.id and i.active), '[]'::jsonb))
            order by s.active desc, s.name)
           from public.payroll_staff s where s.school_id = v_school), '[]'::jsonb);
end $$;

create or replace function public.save_payroll_staff(p jsonb)
returns uuid language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
begin
  if v_name is null then raise exception 'Enter the name'; end if;
  if nullif(p ->> 'basic', '')::numeric < 0 then raise exception 'Basic pay cannot be negative'; end if;
  if v_id is null then
    insert into public.payroll_staff (school_id, name) values (v_school, v_name) returning id into v_id;
  elsif not exists (select 1 from public.payroll_staff where id = v_id and school_id = v_school) then
    raise exception 'Staff member not found';
  end if;
  update public.payroll_staff set
    name = v_name,
    staff_no = nullif(btrim(coalesce(p ->> 'staff_no', '')), ''),
    job_title = nullif(btrim(coalesce(p ->> 'job_title', '')), ''),
    phone = coalesce(public._norm_phone(p ->> 'phone'), nullif(btrim(coalesce(p ->> 'phone', '')), '')),
    email = nullif(lower(btrim(coalesce(p ->> 'email', ''))), ''),
    id_no = nullif(btrim(coalesce(p ->> 'id_no', '')), ''),
    kra_pin = nullif(upper(btrim(coalesce(p ->> 'kra_pin', ''))), ''),
    nssf_no = nullif(btrim(coalesce(p ->> 'nssf_no', '')), ''),
    shif_no = nullif(btrim(coalesce(p ->> 'shif_no', '')), ''),
    pay_method = coalesce(nullif(p ->> 'pay_method', ''), pay_method),
    bank_name = nullif(btrim(coalesce(p ->> 'bank_name', '')), ''),
    bank_branch = nullif(btrim(coalesce(p ->> 'bank_branch', '')), ''),
    bank_account = nullif(btrim(coalesce(p ->> 'bank_account', '')), ''),
    mpesa_phone = public._norm_phone(p ->> 'mpesa_phone'),
    employment = coalesce(nullif(p ->> 'employment', ''), employment),
    basic = coalesce(nullif(p ->> 'basic', '')::numeric, basic),
    paye_exempt = coalesce((p ->> 'paye_exempt')::boolean, paye_exempt),
    nssf_exempt = coalesce((p ->> 'nssf_exempt')::boolean, nssf_exempt),
    shif_exempt = coalesce((p ->> 'shif_exempt')::boolean, shif_exempt),
    housing_exempt = coalesce((p ->> 'housing_exempt')::boolean, housing_exempt),
    start_date = nullif(p ->> 'start_date', '')::date,
    end_date = nullif(p ->> 'end_date', '')::date,
    active = coalesce((p ->> 'active')::boolean, active),
    updated_at = now()
   where id = v_id;
  return v_id;
end $$;

-- Add teachers, office staff and drivers who are not on payroll yet (basic pay 0 until set).
create or replace function public.import_payroll_staff()
returns int language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); n int := 0; k int;
begin
  insert into public.payroll_staff (school_id, name, job_title, kind, link_key)
  select v_school, t.name, 'Teacher', 'teacher', t.tsc_number from public.teachers t
   where t.school_id = v_school and coalesce(t.tsc_number, '') <> ''
     and not exists (select 1 from public.payroll_staff p where p.school_id = v_school and p.kind = 'teacher' and p.link_key = t.tsc_number);
  get diagnostics k = row_count; n := n + k;
  insert into public.payroll_staff (school_id, name, job_title, kind, link_key, phone)
  select v_school, a.name, a.role, 'admin', a.admid, public._norm_phone(a.phone) from public.admin_roles a
   where a.school_id = v_school and coalesce(a.admid, '') <> '' and a.teacher_tsc_number is null
     and lower(a.role) <> 'school director'
     and not exists (select 1 from public.payroll_staff p where p.school_id = v_school and p.kind = 'admin' and p.link_key = a.admid);
  get diagnostics k = row_count; n := n + k;
  insert into public.payroll_staff (school_id, name, job_title, kind, link_key, phone)
  select v_school, d.full_name, 'Driver', 'driver', d.id::text, public._norm_phone(d.phone) from public.drivers d
   where d.school_id = v_school and d.status = 'active'
     and not exists (select 1 from public.payroll_staff p where p.school_id = v_school and p.kind = 'driver' and p.link_key = d.id::text);
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;

create or replace function public.save_payroll_item(p jsonb)
returns uuid language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_staff uuid := nullif(p ->> 'staff_id', '')::uuid;
begin
  if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'Name the allowance or deduction'; end if;
  if coalesce(nullif(p ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if v_id is null then
    if not exists (select 1 from public.payroll_staff where id = v_staff and school_id = v_school) then raise exception 'Staff member not found'; end if;
    insert into public.payroll_items (school_id, staff_id, kind, name, amount)
    values (v_school, v_staff, coalesce(p ->> 'kind', 'allowance'), btrim(p ->> 'name'), (p ->> 'amount')::numeric) returning id into v_id;
  elsif not exists (select 1 from public.payroll_items where id = v_id and school_id = v_school) then
    raise exception 'Item not found';
  end if;
  update public.payroll_items set
    name = btrim(p ->> 'name'), amount = (p ->> 'amount')::numeric,
    taxable = coalesce((p ->> 'taxable')::boolean, true),
    balance = nullif(p ->> 'balance', '')::numeric,
    period = nullif(p ->> 'period', ''),
    note = nullif(btrim(coalesce(p ->> 'note', '')), ''),
    active = coalesce((p ->> 'active')::boolean, true)
   where id = v_id;
  return v_id;
end $$;

create or replace function public.payroll_settings_get()
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard();
begin
  return to_jsonb(public._pay_settings(v_school)) || jsonb_build_object('can_approve', public._is_director());
end $$;

create or replace function public.save_payroll_settings(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); b jsonb; v_prev numeric := 0;
begin
  perform public._pay_settings(v_school);
  if jsonb_typeof(p -> 'rates') = 'object' then
    if jsonb_typeof(p -> 'rates' -> 'paye_bands') <> 'array' or jsonb_array_length(p -> 'rates' -> 'paye_bands') < 1 then
      raise exception 'Enter the PAYE bands';
    end if;
    for b in select * from jsonb_array_elements(p -> 'rates' -> 'paye_bands') loop
      if nullif(b ->> 'rate', '') is null or (b ->> 'rate')::numeric not between 0 and 100 then raise exception 'Each PAYE band needs a rate between 0 and 100'; end if;
      if nullif(b ->> 'upto', '') is not null then
        if (b ->> 'upto')::numeric <= v_prev then raise exception 'PAYE bands must go up in order'; end if;
        v_prev := (b ->> 'upto')::numeric;
      end if;
    end loop;
    if nullif(p -> 'rates' -> 'paye_bands' -> -1 ->> 'upto', '') is not null then raise exception 'The last PAYE band must have no upper limit'; end if;
    update public.payroll_settings set rates = rates || (p -> 'rates') where school_id = v_school;
  end if;
  update public.payroll_settings set
    employer_pin = case when p ? 'employer_pin' then nullif(upper(btrim(coalesce(p ->> 'employer_pin', ''))), '') else employer_pin end,
    employer_nssf_no = case when p ? 'employer_nssf_no' then nullif(btrim(coalesce(p ->> 'employer_nssf_no', '')), '') else employer_nssf_no end,
    employer_shif_no = case when p ? 'employer_shif_no' then nullif(btrim(coalesce(p ->> 'employer_shif_no', '')), '') else employer_shif_no end,
    pay_day = coalesce(nullif(p ->> 'pay_day', '')::int, pay_day),
    sms_payslips = coalesce((p ->> 'sms_payslips')::boolean, sms_payslips),
    updated_at = now(), updated_by = auth.uid()
   where school_id = v_school;
  return public.payroll_settings_get();
end $$;

-- Payroll runs -------------------------------------------------------------------------------------------
create or replace function public.payroll_home()
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); s public.payroll_settings := public._pay_settings(v_school);
begin
  return jsonb_build_object(
    'can_approve', public._is_director(),
    'staff_active', (select count(*) from public.payroll_staff where school_id = v_school and active),
    'staff_no_pay', (select count(*) from public.payroll_staff where school_id = v_school and active and basic = 0),
    'rates_effective', s.rates ->> 'effective',
    'runs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'period', r.period, 'label', public._period_label(r.period),
               'status', r.status, 'totals', r.totals, 'paid_on', r.paid_on, 'approved_by_name', r.approved_by_name,
               'dues', public._run_dues(r.id)) order by r.period desc)
             from public.payroll_runs r where r.school_id = v_school), '[]'::jsonb));
end $$;

create or replace function public.prepare_payroll(p_period text, p_rebuild boolean default false)
returns uuid language plpgsql volatile security definer set search_path = public
as $$
declare
  v_school uuid := public._pay_guard(); v_run public.payroll_runs; st record; v_slip uuid;
  v_start date; v_end date; v_allow jsonb; v_ded jsonb;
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
    insert into public.payslips (run_id, school_id, staff_id, staff_no, name, job_title, kra_pin, nssf_no, shif_no, id_no, phone,
                                 pay_method, bank_name, bank_branch, account, paye_exempt, nssf_exempt, shif_exempt, housing_exempt,
                                 basic, allowances, other_deductions)
    values (v_run.id, v_school, st.id, st.staff_no, st.name, st.job_title, st.kra_pin, st.nssf_no, st.shif_no, st.id_no, st.phone,
            st.pay_method, st.bank_name, st.bank_branch,
            case st.pay_method when 'bank' then st.bank_account when 'mpesa' then coalesce(st.mpesa_phone, st.phone) end,
            st.paye_exempt, st.nssf_exempt, st.shif_exempt, st.housing_exempt, st.basic, v_allow, v_ded)
    returning id into v_slip;
    perform public._calc_slip(v_slip);
  end loop;
  perform public._run_totals(v_run.id);
  return v_run.id;
end $$;

create or replace function public.payroll_run(p_run uuid)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); r public.payroll_runs; s public.payroll_settings;
begin
  select * into r from public.payroll_runs where id = p_run and school_id = v_school;
  if not found then raise exception 'Payroll not found'; end if;
  s := public._pay_settings(v_school);
  return to_jsonb(r) || jsonb_build_object(
    'label', public._period_label(r.period),
    'can_approve', public._is_director(),
    'employer_pin', s.employer_pin, 'employer_nssf_no', s.employer_nssf_no, 'employer_shif_no', s.employer_shif_no,
    'dues', public._run_dues(r.id),
    'slips', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from public.payslips x where x.run_id = r.id), '[]'::jsonb),
    'remittances', coalesce((select jsonb_agg(to_jsonb(m) order by m.paid_on) from public.payroll_remittances m where m.run_id = r.id), '[]'::jsonb));
end $$;

-- Change one payslip in a draft: basic, allowances [{name, amount, taxable}], other deductions [{name, amount}], note.
create or replace function public.adjust_payslip(p_id uuid, p jsonb)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); v_run uuid;
begin
  select s.run_id into v_run from public.payslips s join public.payroll_runs r on r.id = s.run_id
   where s.id = p_id and s.school_id = v_school and r.status = 'draft';
  if not found then raise exception 'Only a draft payroll can be changed'; end if;
  update public.payslips set
    basic = coalesce(nullif(p ->> 'basic', '')::numeric, basic),
    allowances = case when jsonb_typeof(p -> 'allowances') = 'array' then
                   (select coalesce(jsonb_agg(jsonb_build_object('name', btrim(x ->> 'name'), 'amount', (x ->> 'amount')::numeric,
                                                                 'taxable', coalesce((x ->> 'taxable')::boolean, true), 'item_id', x -> 'item_id')), '[]'::jsonb)
                      from jsonb_array_elements(p -> 'allowances') x
                     where coalesce(btrim(x ->> 'name'), '') <> '' and coalesce(nullif(x ->> 'amount', '')::numeric, 0) > 0)
                 else allowances end,
    other_deductions = case when jsonb_typeof(p -> 'other_deductions') = 'array' then
                   (select coalesce(jsonb_agg(jsonb_build_object('name', btrim(x ->> 'name'), 'amount', (x ->> 'amount')::numeric, 'item_id', x -> 'item_id')), '[]'::jsonb)
                      from jsonb_array_elements(p -> 'other_deductions') x
                     where coalesce(btrim(x ->> 'name'), '') <> '' and coalesce(nullif(x ->> 'amount', '')::numeric, 0) > 0)
                 else other_deductions end,
    note = case when p ? 'note' then nullif(btrim(coalesce(p ->> 'note', '')), '') else note end
   where id = p_id;
  if (select basic from public.payslips where id = p_id) < 0 then raise exception 'Basic pay cannot be negative'; end if;
  perform public._calc_slip(p_id);
  perform public._run_totals(v_run);
end $$;

create or replace function public.remove_payslip(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); v_run uuid;
begin
  select s.run_id into v_run from public.payslips s join public.payroll_runs r on r.id = s.run_id
   where s.id = p_id and s.school_id = v_school and r.status = 'draft';
  if not found then raise exception 'Only a draft payroll can be changed'; end if;
  delete from public.payslips where id = p_id;
  perform public._run_totals(v_run);
end $$;

-- draft → submitted (Bursar) → approved (Director) → paid. The Director's own submit approves at once.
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
    return case when v_dir then 'approved' else 'submitted' end;
  elsif p_action in ('approve', 'return', 'reopen') then
    if not v_dir then raise exception 'Only the Director can approve or send back a payroll' using errcode = '42501'; end if;
    if p_action = 'approve' and r.status <> 'submitted' then raise exception 'Only a submitted payroll can be approved'; end if;
    if p_action in ('return', 'reopen') and r.status not in ('submitted', 'approved') then raise exception 'This payroll cannot be sent back'; end if;
    update public.payroll_runs set
      status = case when p_action = 'approve' then 'approved' else 'draft' end,
      approved_by_name = case when p_action = 'approve' then public._caller_name() end,
      approved_at = case when p_action = 'approve' then now() end,
      note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
     where id = r.id;
    return case when p_action = 'approve' then 'approved' else 'draft' end;
  end if;
  raise exception 'Unknown action %', p_action;
end $$;

create or replace function public._expense_category(p_school uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v uuid;
begin
  select id into v from public.expense_categories where school_id = p_school and lower(name) = lower(p_name);
  if v is null then
    insert into public.expense_categories (school_id, name) values (p_school, p_name)
    on conflict do nothing returning id into v;
    if v is null then select id into v from public.expense_categories where school_id = p_school and lower(name) = lower(p_name); end if;
  end if;
  return v;
end $$;

create or replace function public._payroll_expense(p_school uuid, p_cat text, p_desc text, p_amount numeric, p_method text,
                                                   p_ref text, p_day date)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_id uuid; v_term record; v_method text;
begin
  v_method := case lower(coalesce(p_method, '')) when 'mpesa' then 'M-PESA' when 'm-pesa' then 'M-PESA' when 'cash' then 'Cash'
                                                  when 'cheque' then 'Cheque' else 'Bank' end;
  select * into v_term from public._current_term(p_school);
  insert into public.expenses (school_id, voucher_no, category_id, description, amount, method, reference, spent_on, academic_year, term,
                               status, requested_by, requested_by_name, approved_by, approved_by_name, approved_at,
                               paid_by, paid_at, paid_on)
  values (p_school, public._next_no(p_school, 'PV'), public._expense_category(p_school, p_cat), p_desc, p_amount, v_method,
          nullif(btrim(coalesce(p_ref, '')), ''), p_day, v_term.academic_year, v_term.term,
          'paid', auth.uid(), public._caller_name(), auth.uid(), public._caller_name(), now(), auth.uid(), now(), p_day)
  returning id into v_id;
  return v_id;
end $$;

-- Mark an approved payroll paid: loan balances go down, net pay is posted as an expense, staff get an SMS.
create or replace function public.mark_payroll_paid(p_run uuid, p_paid_on date, p_method text, p_reference text default null,
                                                    p_notify boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  v_school uuid := public._pay_guard(); r public.payroll_runs; x record; d jsonb; v_exp uuid; v_sms int := 0;
  v_school_name text := (select school_name from public.schools where id = v_school);
begin
  select * into r from public.payroll_runs where id = p_run and school_id = v_school for update;
  if not found then raise exception 'Payroll not found'; end if;
  if r.status <> 'approved' then raise exception 'The Director must approve this payroll before it is paid'; end if;
  if p_paid_on is null then raise exception 'Enter the date paid'; end if;
  if public._books_locked(v_school, p_paid_on) and not public._is_director() then
    raise exception 'The books for % are closed. Only the Director can post to that date.', p_paid_on;
  end if;
  -- Loans / advances: reduce what is still owed.
  for x in select * from public.payslips where run_id = r.id loop
    for d in select * from jsonb_array_elements(x.other_deductions) loop
      if nullif(d ->> 'item_id', '') is not null then
        update public.payroll_items set balance = greatest(balance - (d ->> 'amount')::numeric, 0),
               active = case when balance is not null and balance - (d ->> 'amount')::numeric <= 0 then false else active end
         where id = (d ->> 'item_id')::uuid and balance is not null;
      end if;
    end loop;
  end loop;
  if coalesce((r.totals ->> 'net')::numeric, 0) > 0 then
    v_exp := public._payroll_expense(v_school, 'Salaries & wages',
      'Net salaries ' || public._period_label(r.period) || ' (' || (r.totals ->> 'staff') || ' staff)',
      (r.totals ->> 'net')::numeric, p_method, p_reference, p_paid_on);
  end if;
  update public.payroll_runs set status = 'paid', paid_on = p_paid_on, paid_at = now(), paid_by_name = public._caller_name(),
         pay_method = p_method, pay_reference = nullif(btrim(coalesce(p_reference, '')), ''), expense_id = v_exp
   where id = r.id;
  if p_notify and coalesce((select sms_payslips from public.payroll_settings where school_id = v_school), true) then
    for x in select * from public.payslips where run_id = r.id and phone is not null and net > 0 loop
      if public._queue_sms(v_school, x.phone, v_school_name || ': your ' || public._period_label(r.period) || ' salary has been paid. Net '
           || public._fmt_kes(x.net) || '. See the payslip in the School360 app.', 'payslip:' || x.id) then
        v_sms := v_sms + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('expense_id', v_exp, 'sms', v_sms);
end $$;

-- Record a payment to KRA (PAYE, housing levy), NSSF, SHA (SHIF), NITA, or a SACCO / other (posted as an expense).
create or replace function public.record_remittance(p_run uuid, p_kind text, p_amount numeric, p_paid_on date,
                                                    p_reference text default null, p_label text default null)
returns uuid language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._pay_guard(); r public.payroll_runs; v_id uuid; v_exp uuid; v_desc text;
begin
  select * into r from public.payroll_runs where id = p_run and school_id = v_school;
  if not found then raise exception 'Payroll not found'; end if;
  if r.status <> 'paid' then raise exception 'Mark the payroll paid first'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if p_paid_on is null then raise exception 'Enter the date paid'; end if;
  if public._books_locked(v_school, p_paid_on) and not public._is_director() then
    raise exception 'The books for % are closed. Only the Director can post to that date.', p_paid_on;
  end if;
  v_desc := case p_kind when 'PAYE' then 'PAYE' when 'NSSF' then 'NSSF contributions' when 'SHIF' then 'SHIF (SHA) contributions'
                        when 'HOUSING' then 'Affordable Housing Levy' when 'NITA' then 'NITA levy'
                        else coalesce(nullif(btrim(coalesce(p_label, '')), ''), 'Staff deductions remitted') end
            || ' for ' || public._period_label(r.period);
  v_exp := public._payroll_expense(v_school, case when p_kind = 'OTHER' then 'Staff deductions remitted' else 'Statutory deductions' end,
                                   v_desc, p_amount, 'Bank', p_reference, p_paid_on);
  insert into public.payroll_remittances (run_id, school_id, kind, label, amount, paid_on, reference, expense_id, recorded_by_name)
  values (r.id, v_school, p_kind, nullif(btrim(coalesce(p_label, '')), ''), p_amount, p_paid_on, nullif(btrim(coalesce(p_reference, '')), ''),
          v_exp, public._caller_name())
  returning id into v_id;
  return v_id;
end $$;

-- The signed-in staff member's own payslips (paid payrolls only), with the school letterhead.
create or replace function public._my_payroll_ids()
returns setof uuid language sql stable security definer set search_path = public
as $$
  select p.id from public.payroll_staff p
   where (p.kind = 'teacher' and p.link_key = public._caller_tsc())
      or (p.kind = 'admin' and p.link_key = (public._caller_admin()).admid and p.school_id = (public._caller_admin()).school_id)
      or (p.kind = 'driver' and p.link_key in (select d.id::text from public.drivers d where d.user_id = auth.uid()));
$$;

create or replace function public.my_payslips()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object(
           'period', r.period, 'label', public._period_label(r.period), 'paid_on', r.paid_on,
           'school', sc.school_name, 'employer_pin', ps.employer_pin,
           'logo_url', f.logo_url, 'address', f.address, 'school_phone', f.phone, 'school_email', f.email)
           order by r.period desc), '[]'::jsonb)
    from public.payslips s join public.payroll_runs r on r.id = s.run_id and r.status = 'paid'
    join public.schools sc on sc.id = s.school_id
    left join public.payroll_settings ps on ps.school_id = s.school_id
    left join public.finance_settings f on f.school_id = s.school_id
   where s.staff_id in (select public._my_payroll_ids());
$$;

-- P9 (tax deduction card) data for a year: one card per staff member, a row per paid month.
create or replace function public.payroll_p9(p_year int, p_staff uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_admin boolean := public.can_run_payroll();
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not v_admin and (p_staff is null or p_staff not in (select public._my_payroll_ids())) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'year', p_year,
    'employer', (select jsonb_build_object('name', sc.school_name, 'pin', ps.employer_pin) from public.schools sc
                   left join public.payroll_settings ps on ps.school_id = sc.id
                  where sc.id = coalesce((select school_id from public.payroll_staff where id = p_staff), v_school)),
    'cards', coalesce((select jsonb_agg(card order by card ->> 'name') from (
      select jsonb_build_object('staff_id', st.id, 'name', st.name, 'kra_pin', st.kra_pin, 'staff_no', st.staff_no,
               'months', jsonb_agg(jsonb_build_object('period', r.period, 'label', public._period_label(r.period), 'basic', s.basic,
                           'benefits', s.taxable_gross - s.basic, 'gross', s.taxable_gross, 'nssf', s.nssf, 'shif', s.shif, 'housing', s.housing,
                           'taxable', s.taxable_pay, 'tax', s.paye_before_relief, 'relief', s.relief, 'paye', s.paye) order by r.period),
               'total_taxable', sum(s.taxable_pay), 'total_paye', sum(s.paye), 'total_gross', sum(s.taxable_gross)) card
        from public.payslips s join public.payroll_runs r on r.id = s.run_id and r.status = 'paid'
        join public.payroll_staff st on st.id = s.staff_id
       where r.period like p_year || '-%'
         and ((v_admin and s.school_id = v_school and (p_staff is null or s.staff_id = p_staff))
              or (not v_admin and s.staff_id = p_staff))
       group by st.id) z), '[]'::jsonb));
end $$;

-- ════════════════════════════════════════ DISCIPLINE & CONDUCT ════════════════════════════════════════
create or replace function public.can_manage_discipline()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Discipline Master',
                                    'Dean of Students', 'Guidance & Counselling']); $$;

create table if not exists public.conduct_records (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  adm_no           text not null,
  class            text,
  kind             text not null check (kind in ('incident', 'merit')),
  category         text not null,
  severity         text check (severity in ('minor', 'moderate', 'major')),
  points           int not null default 0,
  occurred_on      date not null,
  location         text,
  description      text not null,
  action           text,
  suspension_from  date,
  suspension_to    date,
  status           text not null default 'open' check (status in ('open', 'resolved')),
  follow_up        text,
  visible_to_parent boolean not null default true,
  parent_notified  boolean not null default false,
  recorded_by      uuid,
  recorded_by_name text,
  resolved_by_name text,
  resolved_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists conduct_school_idx on public.conduct_records (school_id, occurred_on desc);
create index if not exists conduct_adm_idx on public.conduct_records (adm_no, occurred_on desc);
alter table public.conduct_records enable row level security;
revoke all on public.conduct_records from anon, authenticated;

-- Leaders see everything; a class teacher sees their class; anyone sees what they recorded.
create or replace function public._conduct_visible(c public.conduct_records)
returns boolean language sql stable security definer set search_path = public
as $$
  select c.school_id = public._staff_school()
     and (public.can_manage_discipline() or c.recorded_by = auth.uid()
          or (public._my_class() is not null and upper(c.class) = upper(public._my_class())));
$$;

create or replace function public.record_conduct(p jsonb)
returns int language plpgsql volatile security definer set search_path = public
as $$
declare
  v_school uuid := public._staff_school(); v_lead boolean := public.can_manage_discipline();
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'incident'); v_sev text := nullif(p ->> 'severity', '');
  v_action text := nullif(btrim(coalesce(p ->> 'action', '')), ''); v_day date := coalesce(nullif(p ->> 'occurred_on', '')::date, public._today());
  v_points int; v_notify text := coalesce(nullif(p ->> 'notify', ''), 'none'); v_adm text; st record; v_id uuid; n int := 0;
  v_msg text; v_school_name text := (select school_name from public.schools where id = v_school);
begin
  if v_school is null then raise exception 'Only school staff can record conduct' using errcode = '42501'; end if;
  if v_kind not in ('incident', 'merit') then raise exception 'Choose incident or merit'; end if;
  if coalesce(btrim(p ->> 'category'), '') = '' then raise exception 'Choose the category'; end if;
  if length(btrim(coalesce(p ->> 'description', ''))) < 3 then raise exception 'Describe what happened'; end if;
  if v_day > public._today() then raise exception 'The date cannot be in the future'; end if;
  if v_kind = 'incident' and coalesce(v_sev, '') not in ('minor', 'moderate', 'major') then raise exception 'Choose how serious it was'; end if;
  if not v_lead and (v_action in ('Suspension', 'Exclusion recommended') or nullif(p ->> 'suspension_from', '') is not null) then
    raise exception 'Only the Principal, Deputy or Discipline Master can suspend. Record the incident and they will decide.' using errcode = '42501';
  end if;
  v_points := coalesce(nullif(p ->> 'points', '')::int,
                       case when v_kind = 'merit' then 2 when v_sev = 'major' then -5 when v_sev = 'moderate' then -3 else -1 end);
  if v_kind = 'merit' then v_points := abs(v_points); v_sev := null; else v_points := -abs(v_points); end if;
  if jsonb_typeof(p -> 'adm_nos') <> 'array' or jsonb_array_length(p -> 'adm_nos') = 0 then raise exception 'Choose the student(s)'; end if;
  if jsonb_array_length(p -> 'adm_nos') > 60 then raise exception 'At most 60 students at once'; end if;

  for v_adm in select btrim(x) from jsonb_array_elements_text(p -> 'adm_nos') x loop
    select adm_no, name, class into st from public.students where adm_no = v_adm and school_id = v_school;
    if not found then raise exception 'Student % not found', v_adm; end if;
    insert into public.conduct_records (school_id, adm_no, class, kind, category, severity, points, occurred_on, location, description,
                                        action, suspension_from, suspension_to, status, visible_to_parent, parent_notified,
                                        recorded_by, recorded_by_name)
    values (v_school, st.adm_no, st.class, v_kind, left(btrim(p ->> 'category'), 80), v_sev, v_points, v_day,
            nullif(left(btrim(coalesce(p ->> 'location', '')), 120), ''), left(btrim(p ->> 'description'), 2000), v_action,
            nullif(p ->> 'suspension_from', '')::date, nullif(p ->> 'suspension_to', '')::date,
            case when v_kind = 'merit' or coalesce((p ->> 'resolved')::boolean, false) then 'resolved' else 'open' end,
            coalesce((p ->> 'visible_to_parent')::boolean, true), v_notify <> 'none', auth.uid(), public._caller_name())
    returning id into v_id;
    if v_notify <> 'none' then
      v_msg := case when v_kind = 'merit'
        then v_school_name || ': well done! ' || split_part(st.name, ' ', 1) || ' was commended for ' || lower(btrim(p ->> 'category')) || ' today.'
        else v_school_name || ': ' || split_part(st.name, ' ', 1) || ' (' || st.class || ') - ' || btrim(p ->> 'category') || ' on '
             || to_char(v_day, 'DD Mon') || '.' || coalesce(' Action: ' || v_action || '.', '')
             || case when nullif(p ->> 'suspension_from', '') is not null
                     then ' Suspended ' || to_char((p ->> 'suspension_from')::date, 'DD Mon') || coalesce(' to ' || to_char(nullif(p ->> 'suspension_to', '')::date, 'DD Mon'), '') || '.'
                     else '' end
             || ' Please contact the school.' end;
      if v_notify in ('app', 'both') then
        perform public._notify(v_school, 'student', st.adm_no, case when v_kind = 'merit' then 'Commendation' else 'Conduct report' end, v_msg, public._caller_name());
      end if;
      if v_notify in ('sms', 'both') then
        perform public._queue_sms(v_school, public._parent_phone(st.adm_no), v_msg, 'conduct:' || v_id);
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.update_conduct(p_id uuid, p jsonb)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare c public.conduct_records; v_lead boolean := public.can_manage_discipline();
begin
  select * into c from public.conduct_records where id = p_id;
  if not found or not public._conduct_visible(c) then raise exception 'Record not found'; end if;
  if not v_lead and c.recorded_by is distinct from auth.uid() then raise exception 'Only school leaders can change this record' using errcode = '42501'; end if;
  if p ? 'delete' then
    if not v_lead then raise exception 'Only school leaders can delete a record' using errcode = '42501'; end if;
    delete from public.conduct_records where id = p_id;
    return;
  end if;
  if not v_lead and (p ->> 'action' in ('Suspension', 'Exclusion recommended') or nullif(p ->> 'suspension_from', '') is not null) then
    raise exception 'Only the Principal, Deputy or Discipline Master can suspend' using errcode = '42501';
  end if;
  update public.conduct_records set
    action = case when p ? 'action' then nullif(btrim(coalesce(p ->> 'action', '')), '') else action end,
    follow_up = case when p ? 'follow_up' then nullif(left(btrim(coalesce(p ->> 'follow_up', '')), 2000), '') else follow_up end,
    suspension_from = case when p ? 'suspension_from' then nullif(p ->> 'suspension_from', '')::date else suspension_from end,
    suspension_to = case when p ? 'suspension_to' then nullif(p ->> 'suspension_to', '')::date else suspension_to end,
    visible_to_parent = coalesce((p ->> 'visible_to_parent')::boolean, visible_to_parent),
    status = coalesce(nullif(p ->> 'status', ''), status),
    resolved_by_name = case when p ->> 'status' = 'resolved' and status <> 'resolved' then public._caller_name() else resolved_by_name end,
    resolved_at = case when p ->> 'status' = 'resolved' and status <> 'resolved' then now()
                       when p ->> 'status' = 'open' then null else resolved_at end
   where id = p_id;
end $$;

create or replace function public.conduct_dashboard(p_days int default 30, p_class text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_from date := public._today() - greatest(coalesce(p_days, 30), 1);
begin
  if v_school is null then raise exception 'Only school staff can see conduct records' using errcode = '42501'; end if;
  return (with r as (
      select c.*, s.name from public.conduct_records c left join public.students s on s.adm_no = c.adm_no
       where c.school_id = v_school and public._conduct_visible(c) and (p_class is null or upper(c.class) = upper(p_class)))
    select jsonb_build_object(
      'can_manage', public.can_manage_discipline(),
      'my_class', public._my_class(),
      'incidents', (select count(*) from r where kind = 'incident' and occurred_on >= v_from),
      'merits', (select count(*) from r where kind = 'merit' and occurred_on >= v_from),
      'open', (select count(*) from r where kind = 'incident' and status = 'open'),
      'suspended_now', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'adm_no', adm_no, 'name', name, 'class', class,
                          'from', suspension_from, 'to', suspension_to, 'category', category))
                         from r where suspension_from is not null and suspension_from <= public._today()
                           and coalesce(suspension_to, suspension_from) >= public._today()), '[]'::jsonb),
      'by_category', coalesce((select jsonb_agg(x order by (x ->> 'n')::int desc) from (
                         select jsonb_build_object('category', category, 'kind', kind, 'n', count(*)) x
                           from r where occurred_on >= v_from group by category, kind) y), '[]'::jsonb),
      'by_class', coalesce((select jsonb_agg(x order by x ->> 'class') from (
                         select jsonb_build_object('class', class, 'incidents', count(*) filter (where kind = 'incident'),
                                'merits', count(*) filter (where kind = 'merit'), 'points', sum(points)) x
                           from r where occurred_on >= v_from group by class) y), '[]'::jsonb),
      'concern', coalesce((select jsonb_agg(x order by (x ->> 'points')::int) from (
                         select jsonb_build_object('adm_no', adm_no, 'name', max(name), 'class', max(class),
                                'incidents', count(*) filter (where kind = 'incident'),
                                'major', count(*) filter (where severity = 'major'), 'points', sum(points)) x
                           from r where occurred_on >= v_from group by adm_no
                          having count(*) filter (where kind = 'incident') >= 3 or count(*) filter (where severity = 'major') >= 1
                          limit 50) y), '[]'::jsonb),
      'stars', coalesce((select jsonb_agg(x order by (x ->> 'points')::int desc) from (
                         select jsonb_build_object('adm_no', adm_no, 'name', max(name), 'class', max(class), 'points', sum(points)) x
                           from r where kind = 'merit' and occurred_on >= v_from group by adm_no
                          order by sum(points) desc limit 10) y), '[]'::jsonb),
      'recent', coalesce((select jsonb_agg(to_jsonb(z) order by z.occurred_on desc, z.created_at desc) from (
                         select id, adm_no, name, class, kind, category, severity, points, occurred_on, location, description, action,
                                suspension_from, suspension_to, status, follow_up, visible_to_parent, parent_notified, recorded_by_name,
                                created_at, (recorded_by = auth.uid()) as mine
                           from r order by occurred_on desc, created_at desc limit 300) z), '[]'::jsonb)));
end $$;

-- One student's record. Staff: what they may see. Parent / student (p_adm null): their own, only records shown to parents.
create or replace function public.student_conduct(p_adm text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_adm text; v_parent boolean := false;
begin
  if p_adm is null then
    v_adm := public._caller_adm_no(); v_parent := true;
    if v_adm is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  else
    v_adm := btrim(p_adm);
    if public._staff_school() is null or not exists (select 1 from public.students where adm_no = v_adm and school_id = public._staff_school()) then
      raise exception 'Student not found';
    end if;
  end if;
  return jsonb_build_object(
    'student', (select jsonb_build_object('adm_no', adm_no, 'name', name, 'class', class) from public.students where adm_no = v_adm),
    'records', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'category', c.category, 'severity', c.severity,
                   'points', c.points, 'occurred_on', c.occurred_on, 'description', c.description, 'action', c.action,
                   'suspension_from', c.suspension_from, 'suspension_to', c.suspension_to, 'status', c.status,
                   'follow_up', case when v_parent then null else c.follow_up end, 'location', c.location,
                   'recorded_by_name', case when v_parent then null else c.recorded_by_name end, 'visible_to_parent', c.visible_to_parent)
                   order by c.occurred_on desc, c.created_at desc)
                 from public.conduct_records c
                where c.adm_no = v_adm
                  and ((v_parent and c.visible_to_parent) or (not v_parent and public._conduct_visible(c)))), '[]'::jsonb),
    'points', (select coalesce(sum(points), 0) from public.conduct_records c where c.adm_no = v_adm
                 and ((v_parent and c.visible_to_parent) or (not v_parent and public._conduct_visible(c)))));
end $$;

-- ═══════════════════════════════════════════ HEALTH RECORDS ═══════════════════════════════════════════
create table if not exists public.student_health (
  adm_no            text primary key,
  school_id         uuid not null references public.schools(id) on delete cascade,
  blood_group       text,
  allergies         text,
  conditions        text,
  medications       text,
  disability        text,
  dietary           text,
  doctor_name       text,
  doctor_phone      text,
  hospital          text,
  insurance_no      text,
  emergency_note    text,
  immunisations     jsonb not null default '[]'::jsonb,
  updated_at        timestamptz not null default now(),
  updated_by_name   text,
  parent_updated_at timestamptz,
  needs_review      boolean not null default false
);
create index if not exists student_health_school_idx on public.student_health (school_id);

create table if not exists public.medication_log (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  adm_no        text not null,
  medicine      text not null,
  dose          text,
  given_at      timestamptz not null default now(),
  given_by_name text,
  note          text
);
create index if not exists medication_log_school_idx on public.medication_log (school_id, given_at desc);
create index if not exists medication_log_adm_idx on public.medication_log (adm_no, given_at desc);
alter table public.student_health enable row level security;
alter table public.medication_log enable row level security;
revoke all on public.student_health, public.medication_log from anon, authenticated;

create or replace function public._health_fields(h public.student_health, p jsonb)
returns public.student_health language plpgsql stable
as $$
begin
  h.blood_group    := case when p ? 'blood_group' then nullif(upper(btrim(coalesce(p ->> 'blood_group', ''))), '') else h.blood_group end;
  h.allergies      := case when p ? 'allergies' then nullif(left(btrim(coalesce(p ->> 'allergies', '')), 1000), '') else h.allergies end;
  h.conditions     := case when p ? 'conditions' then nullif(left(btrim(coalesce(p ->> 'conditions', '')), 1000), '') else h.conditions end;
  h.medications    := case when p ? 'medications' then nullif(left(btrim(coalesce(p ->> 'medications', '')), 1000), '') else h.medications end;
  h.disability     := case when p ? 'disability' then nullif(left(btrim(coalesce(p ->> 'disability', '')), 500), '') else h.disability end;
  h.dietary        := case when p ? 'dietary' then nullif(left(btrim(coalesce(p ->> 'dietary', '')), 500), '') else h.dietary end;
  h.doctor_name    := case when p ? 'doctor_name' then nullif(left(btrim(coalesce(p ->> 'doctor_name', '')), 120), '') else h.doctor_name end;
  h.doctor_phone   := case when p ? 'doctor_phone' then nullif(left(btrim(coalesce(p ->> 'doctor_phone', '')), 30), '') else h.doctor_phone end;
  h.hospital       := case when p ? 'hospital' then nullif(left(btrim(coalesce(p ->> 'hospital', '')), 150), '') else h.hospital end;
  h.insurance_no   := case when p ? 'insurance_no' then nullif(left(btrim(coalesce(p ->> 'insurance_no', '')), 60), '') else h.insurance_no end;
  h.emergency_note := case when p ? 'emergency_note' then nullif(left(btrim(coalesce(p ->> 'emergency_note', '')), 1000), '') else h.emergency_note end;
  if jsonb_typeof(p -> 'immunisations') = 'array' then
    h.immunisations := (select coalesce(jsonb_agg(jsonb_build_object('name', left(btrim(x ->> 'name'), 80), 'date', nullif(x ->> 'date', ''))), '[]'::jsonb)
                          from jsonb_array_elements(p -> 'immunisations') x where coalesce(btrim(x ->> 'name'), '') <> '');
  end if;
  return h;
end $$;

create or replace function public._health_upsert(p_school uuid, p_adm text, p jsonb, p_by_parent boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare h public.student_health;
begin
  select * into h from public.student_health where adm_no = p_adm;
  if not found then h.adm_no := p_adm; h.immunisations := '[]'::jsonb; end if;
  h := public._health_fields(h, p);
  h.school_id := p_school;
  h.updated_at := now();
  h.updated_by_name := case when p_by_parent then 'Parent' else public._caller_name() end;
  h.parent_updated_at := case when p_by_parent then now() else h.parent_updated_at end;
  h.needs_review := p_by_parent;
  insert into public.student_health select (h).*
  on conflict (adm_no) do update set
    school_id = excluded.school_id, blood_group = excluded.blood_group, allergies = excluded.allergies, conditions = excluded.conditions,
    medications = excluded.medications, disability = excluded.disability, dietary = excluded.dietary, doctor_name = excluded.doctor_name,
    doctor_phone = excluded.doctor_phone, hospital = excluded.hospital, insurance_no = excluded.insurance_no,
    emergency_note = excluded.emergency_note, immunisations = excluded.immunisations, updated_at = excluded.updated_at,
    updated_by_name = excluded.updated_by_name, parent_updated_at = excluded.parent_updated_at, needs_review = excluded.needs_review;
end $$;

create or replace function public.save_health_profile(p_adm text, p jsonb)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_sickbay() then raise exception 'Only the nurse or school leaders can edit health records' using errcode = '42501'; end if;
  if not exists (select 1 from public.students where adm_no = btrim(p_adm) and school_id = v_school) then raise exception 'Student not found'; end if;
  perform public._health_upsert(v_school, btrim(p_adm), p, false);
end $$;

-- Parent: update their child's allergies, conditions, doctor, etc. The nurse is asked to review.
create or replace function public.parent_update_health(p jsonb)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare v_adm text := public._caller_adm_no(); v_school uuid;
begin
  if v_adm is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  select school_id into v_school from public.students where adm_no = v_adm;
  perform public._health_upsert(v_school, v_adm, p - 'immunisations', true);
end $$;

create or replace function public.give_medication(p_adm text, p_medicine text, p_dose text default null, p_note text default null)
returns uuid language plpgsql volatile security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid;
begin
  if v_school is null or not public.can_sickbay() then raise exception 'Only the nurse or school leaders can record medicine' using errcode = '42501'; end if;
  if not exists (select 1 from public.students where adm_no = btrim(p_adm) and school_id = v_school) then raise exception 'Student not found'; end if;
  if coalesce(btrim(p_medicine), '') = '' then raise exception 'Enter the medicine'; end if;
  insert into public.medication_log (school_id, adm_no, medicine, dose, given_by_name, note)
  values (v_school, btrim(p_adm), left(btrim(p_medicine), 120), nullif(left(btrim(coalesce(p_dose, '')), 60), ''), public._caller_name(),
          nullif(left(btrim(coalesce(p_note, '')), 500), ''))
  returning id into v_id;
  return v_id;
end $$;

-- A student's health record. Nurse / leaders: everything. Other staff: the alerts they need (allergies,
-- conditions, medicines, emergency note). Parent / student (p_adm null): their own profile and recent visits.
create or replace function public.health_profile(p_adm text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_adm text; v_parent boolean := false; v_full boolean; h public.student_health;
begin
  if p_adm is null then
    v_adm := public._caller_adm_no(); v_parent := true;
    if v_adm is null then raise exception 'Not allowed' using errcode = '42501'; end if;
    v_full := true;
  else
    v_adm := btrim(p_adm);
    if public._staff_school() is null or not exists (select 1 from public.students where adm_no = v_adm and school_id = public._staff_school()) then
      raise exception 'Student not found';
    end if;
    v_full := public.can_sickbay();
  end if;
  select * into h from public.student_health where adm_no = v_adm;
  return jsonb_build_object(
    'can_edit', not v_parent and public.can_sickbay(),
    'student', (select jsonb_build_object('adm_no', adm_no, 'name', name, 'class', class) from public.students where adm_no = v_adm),
    'parent_phone', case when v_full and not v_parent then public._parent_phone(v_adm) end,
    'profile', case when h.adm_no is null then null
                    when v_full then to_jsonb(h)
                    else jsonb_build_object('allergies', h.allergies, 'conditions', h.conditions, 'medications', h.medications,
                                            'emergency_note', h.emergency_note, 'blood_group', h.blood_group, 'dietary', h.dietary) end,
    'visits', case when v_full then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', visited_at,
                 'complaint', case when v_parent and confidential then 'Visit recorded' else complaint end,
                 'diagnosis', case when v_parent then null else diagnosis end, 'treatment', case when v_parent then null else treatment end,
                 'temperature', temperature, 'action', action, 'attended_by_name', attended_by_name) order by visited_at desc)
               from (select * from public.sickbay_visits where adm_no = v_adm and (not v_parent or parent_notified)
                      order by visited_at desc limit 50) x), '[]'::jsonb) end,
    'medicines', case when v_full and not v_parent then coalesce((select jsonb_agg(to_jsonb(m) order by m.given_at desc)
               from (select * from public.medication_log where adm_no = v_adm order by given_at desc limit 50) m), '[]'::jsonb) end);
end $$;

create or replace function public.health_dashboard(p_class text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_full boolean := public.can_sickbay(); v_class text := p_class;
begin
  if v_school is null then raise exception 'Only school staff can see health alerts' using errcode = '42501'; end if;
  return jsonb_build_object(
    'can_manage', v_full,
    'my_class', public._my_class(),
    'students', (select count(*) from public.students where school_id = v_school),
    'profiles', (select count(*) from public.student_health h where h.school_id = v_school),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class, 'allergies', h.allergies,
                 'conditions', h.conditions, 'medications', h.medications, 'emergency_note', h.emergency_note, 'dietary', h.dietary)
                 order by s.class, s.name)
               from public.student_health h join public.students s on s.adm_no = h.adm_no and s.school_id = v_school
              where (v_class is null or upper(s.class) = upper(v_class))
                and coalesce(h.allergies, h.conditions, h.medications, h.emergency_note, h.disability) is not null), '[]'::jsonb),
    'to_review', case when v_full then coalesce((select jsonb_agg(jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class,
                 'at', h.parent_updated_at) order by h.parent_updated_at desc)
               from public.student_health h join public.students s on s.adm_no = h.adm_no
              where h.school_id = v_school and h.needs_review), '[]'::jsonb) end,
    'visits_30', case when v_full then (select count(*) from public.sickbay_visits where school_id = v_school and visited_at > now() - interval '30 days') end,
    'in_sickbay', case when v_full then (select count(*) from public.sickbay_visits where school_id = v_school and action = 'admitted' and discharged_at is null) end,
    'frequent', case when v_full then coalesce((select jsonb_agg(x order by (x ->> 'visits')::int desc) from (
                 select jsonb_build_object('adm_no', v.adm_no, 'name', max(s.name), 'class', max(s.class), 'visits', count(*)) x
                   from public.sickbay_visits v join public.students s on s.adm_no = v.adm_no
                  where v.school_id = v_school and v.visited_at > now() - interval '30 days'
                  group by v.adm_no having count(*) >= 3 limit 30) y), '[]'::jsonb) end,
    'complaints', case when v_full then coalesce((select jsonb_agg(x order by (x ->> 'n')::int desc) from (
                 select jsonb_build_object('complaint', lower(btrim(complaint)), 'n', count(*)) x
                   from public.sickbay_visits where school_id = v_school and visited_at > now() - interval '30 days'
                  group by lower(btrim(complaint)) order by count(*) desc limit 10) y), '[]'::jsonb) end,
    'meds_today', case when v_full then coalesce((select jsonb_agg(jsonb_build_object('adm_no', m.adm_no, 'name', s.name, 'class', s.class,
                 'medicine', m.medicine, 'dose', m.dose, 'at', m.given_at, 'by', m.given_by_name) order by m.given_at desc)
               from public.medication_log m join public.students s on s.adm_no = m.adm_no
              where m.school_id = v_school and (m.given_at at time zone 'Africa/Nairobi')::date = public._today()), '[]'::jsonb) end);
end $$;

-- Nurse confirms a parent's changes were read.
create or replace function public.review_health(p_adm text)
returns void language plpgsql volatile security definer set search_path = public
as $$
begin
  if public._staff_school() is null or not public.can_sickbay() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.student_health set needs_review = false where adm_no = btrim(p_adm) and school_id = public._staff_school();
end $$;

-- ═══════════════════════════════════════════ staff_tools ═══════════════════════════════════════════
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

-- ═══════════════════════════════════════════ Grants ═══════════════════════════════════════════
do $$
declare f record;
begin
  for f in select p.oid::regprocedure::text sig, p.proname from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('can_run_payroll', '_pay_guard', '_pay_settings', '_paye', '_calc_slip', '_run_totals', '_run_dues',
                                'payroll_staff_list', 'save_payroll_staff', 'import_payroll_staff', 'save_payroll_item', 'payroll_settings_get',
                                'save_payroll_settings', 'payroll_home', 'prepare_payroll', 'payroll_run', 'adjust_payslip', 'remove_payslip',
                                'payroll_action', '_expense_category', '_payroll_expense', 'mark_payroll_paid', 'record_remittance',
                                '_my_payroll_ids', 'my_payslips', 'payroll_p9',
                                'can_manage_discipline', '_conduct_visible', 'record_conduct', 'update_conduct', 'conduct_dashboard', 'student_conduct',
                                '_health_fields', '_health_upsert', 'save_health_profile', 'parent_update_health', 'give_medication',
                                'health_profile', 'health_dashboard', 'review_health', 'staff_tools') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname !~ '^_' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
