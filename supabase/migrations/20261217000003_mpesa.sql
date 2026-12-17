-- M-PESA payments from inside the app (Safaricom Daraja).
--
--   1. school_mpesa_settings: each school's own Daraja app (paybill or till).
--      Consumer key, consumer secret and passkey live in Supabase Vault; the
--      table only holds their vault ids. Clients never read this table.
--   2. save_mpesa_settings() / mpesa_settings_status(): the bursar / School
--      Admin / Director enters and checks the keys (masked) from the app.
--   3. school_mpesa_online(school): may parents pay from the app?
--   4. mpesa_requests: one row per "Pay with M-PESA" (STK push) prompt.
--   5. mpesa_transactions: every confirmed M-PESA payment, keyed by the M-PESA
--      code, whether it came from the app prompt or straight to the paybill.
--      Payments whose account number matches no student wait here for the
--      bursar ("unmatched").
--   6. _insert_fee_payment(): one place that posts a payment to the student's
--      fee row and issues the receipt (record_fee_payment now uses it too).
--   7. Service-role only: _mpesa_config(), complete_stk_request(),
--      record_c2b_transaction(). Edge functions call these.
--   8. resolve_mpesa_transaction(): the bursar assigns an unmatched payment to
--      a student, or marks it as not a fee payment.
--
-- Safe to re-run.

alter table public.fee_payments add column if not exists source text not null default 'desk';
do $$ begin
  alter table public.fee_payments add constraint fee_payments_source_chk check (source in ('desk', 'stk', 'c2b'));
exception when duplicate_object then null; end $$;

-- 1. Settings ---------------------------------------------------------------------
create table if not exists public.school_mpesa_settings (
  school_id          uuid primary key references public.schools(id) on delete cascade,
  environment        text not null default 'sandbox' check (environment in ('sandbox', 'production')),
  transaction_type   text not null default 'paybill' check (transaction_type in ('paybill', 'till')),
  shortcode          text,          -- paybill number, or the till's store / head-office number
  till_number        text,          -- Buy Goods only: the till parents pay to (PartyB)
  consumer_key_id    uuid,          -- vault.secrets ids
  consumer_secret_id uuid,
  passkey_id         uuid,
  callback_token     text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  enabled            boolean not null default false,
  c2b_registered_at  timestamptz,
  last_test_at       timestamptz,
  last_test_ok       boolean,
  last_test_message  text,
  updated_by         uuid references auth.users(id) on delete set null,
  updated_at         timestamptz not null default now()
);
alter table public.school_mpesa_settings enable row level security;
revoke all on public.school_mpesa_settings from anon, authenticated;
-- No policies: only security-definer functions and the service role touch it.

create or replace function public._vault_put(p_id uuid, p_value text, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if p_value is null or btrim(p_value) = '' then return p_id; end if;  -- keep existing
  if p_id is not null and exists (select 1 from vault.secrets where id = p_id) then
    perform vault.update_secret(p_id, btrim(p_value));
    return p_id;
  end if;
  return vault.create_secret(btrim(p_value), p_name || '_' || replace(gen_random_uuid()::text, '-', ''),
                             'School360 M-PESA credential');
end $$;

-- 2. Save / status -------------------------------------------------------------------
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
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the bursar, School Admin or Director can change M-PESA settings' using errcode = '42501';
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
    -- Changing the shortcode means the paybill URLs must be registered again.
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

-- 3. Parents: can this school take payments from the app?
create or replace function public.school_mpesa_online(p_school uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select enabled from public.school_mpesa_settings where school_id = p_school), false);
$$;

-- 4. App payment prompts -----------------------------------------------------------------
create table if not exists public.mpesa_requests (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  adm_no              text not null,
  phone               text not null,
  amount              integer not null check (amount between 1 and 250000),
  checkout_request_id text unique,
  merchant_request_id text,
  status              text not null default 'pending'
                      check (status in ('pending', 'success', 'failed', 'cancelled', 'timeout')),
  result_code         text,
  result_desc         text,
  mpesa_receipt       text,
  fee_payment_id      uuid references public.fee_payments(id) on delete set null,
  receipt_no          text,
  requested_by        uuid references auth.users(id) on delete set null,
  last_query_at       timestamptz,
  created_at          timestamptz not null default now(),
  completed_at        timestamptz
);
create index if not exists mpesa_requests_user_idx on public.mpesa_requests (requested_by, created_at desc);
create index if not exists mpesa_requests_adm_idx on public.mpesa_requests (adm_no, created_at desc);
alter table public.mpesa_requests enable row level security;
revoke all on public.mpesa_requests from anon;
revoke insert, update, delete, truncate on public.mpesa_requests from authenticated;
grant select on public.mpesa_requests to authenticated;
drop policy if exists mpesa_requests_read on public.mpesa_requests;
create policy mpesa_requests_read on public.mpesa_requests
  for select to authenticated
  using (requested_by = (select auth.uid()) or (select public.can_see_student(adm_no)));

-- 5. Confirmed M-PESA payments ------------------------------------------------------------
create table if not exists public.mpesa_transactions (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  trans_id        text not null,                 -- M-PESA code, e.g. SLK4H7XYZ2
  source          text not null check (source in ('stk', 'c2b')),
  amount          numeric not null,
  bill_ref        text,                          -- account number the payer typed
  msisdn          text,                          -- payer phone (Safaricom may mask / hash it)
  payer_name      text,
  trans_time      timestamptz,
  matched_adm_no  text,
  fee_payment_id  uuid references public.fee_payments(id) on delete set null,
  status          text not null check (status in ('applied', 'unmatched', 'ignored')),
  note            text,
  resolved_by     uuid references auth.users(id) on delete set null,
  raw             jsonb,
  created_at      timestamptz not null default now()
);
create unique index if not exists mpesa_transactions_trans_uq on public.mpesa_transactions (school_id, upper(trans_id));
create index if not exists mpesa_transactions_status_idx on public.mpesa_transactions (school_id, status, created_at desc);
alter table public.mpesa_transactions enable row level security;
revoke all on public.mpesa_transactions from anon;
revoke insert, update, delete, truncate on public.mpesa_transactions from authenticated;
grant select on public.mpesa_transactions to authenticated;
drop policy if exists mpesa_transactions_read on public.mpesa_transactions;
create policy mpesa_transactions_read on public.mpesa_transactions
  for select to authenticated
  using (school_id = (select public._staff_school()) and (select public.can_manage_fees()));

-- Masked settings for the admin screen.
create or replace function public.mpesa_settings_status()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public._staff_school() is null or not public.can_manage_fees() then null else (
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
                     where t.school_id = s.school_id and t.status = 'unmatched')
    ), jsonb_build_object('configured', false))
    from (select 1) one
    left join public.school_mpesa_settings s on s.school_id = public._staff_school()
  ) end;
$$;

-- 6. Post a payment + issue a receipt (internal) -------------------------------------------
create or replace function public._insert_fee_payment(
  p_school uuid, p_adm_no text, p_amount numeric, p_method text, p_reference text,
  p_paid_on date, p_term text, p_academic_year text, p_source text, p_by uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_fee record; v_next int; v_receipt text; v_balance numeric; v_id uuid;
  v_adm text := btrim(p_adm_no);
begin
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above zero'; end if;
  if p_method not in ('M-PESA', 'Bank', 'Cash', 'Cheque', 'Other') then raise exception 'Unknown payment method'; end if;
  if not exists (select 1 from public.students where adm_no = v_adm and school_id = p_school) then
    raise exception 'No student % at this school', v_adm;
  end if;
  if nullif(btrim(p_reference), '') is not null then
    perform pg_advisory_xact_lock(hashtext('payref:' || p_school || ':' || upper(btrim(p_reference))));
    if exists (select 1 from public.fee_payments
                where school_id = p_school and upper(reference) = upper(btrim(p_reference))) then
      raise exception 'A payment with reference % is already recorded', btrim(p_reference) using errcode = '23505';
    end if;
  end if;

  select ctid, id, term, academic_year into v_fee
    from public.fees
   where adm_no = v_adm
     and (p_term is null or term = p_term)
     and (p_academic_year is null or academic_year = p_academic_year)
   order by academic_year desc nulls last, term desc nulls last, created_at desc nulls last
   limit 1
   for update;
  if not found then
    raise exception 'No fee record for % yet. Import or add the term''s fees first.', v_adm using errcode = 'P0002';
  end if;

  update public.fees set paid_fees = coalesce(paid_fees, 0) + p_amount where ctid = v_fee.ctid
  returning coalesce(total_fees, 0) - coalesce(paid_fees, 0) into v_balance;

  perform pg_advisory_xact_lock(hashtext('receipt:' || p_school));
  select count(*) + 1 into v_next from public.fee_payments where school_id = p_school;
  v_receipt := 'RCT-' || to_char(now() at time zone 'Africa/Nairobi', 'YYYY') || '-' || lpad(v_next::text, 5, '0');

  insert into public.fee_payments (school_id, adm_no, amount, method, reference, term, academic_year,
                                   paid_on, receipt_no, recorded_by, source)
  values (p_school, v_adm, p_amount, p_method, nullif(btrim(p_reference), ''),
          v_fee.term, v_fee.academic_year,
          coalesce(p_paid_on, (now() at time zone 'Africa/Nairobi')::date), v_receipt, p_by, coalesce(p_source, 'desk'))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'receipt_no', v_receipt, 'balance', v_balance,
                            'term', v_fee.term, 'academic_year', v_fee.academic_year);
end $$;

-- record_fee_payment (bursar at the desk) now goes through the same path.
create or replace function public.record_fee_payment(
  p_adm_no text, p_amount numeric, p_method text default 'M-PESA', p_reference text default null,
  p_paid_on date default null, p_term text default null, p_academic_year text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  v_res jsonb;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the bursar, School Admin or Director can record payments' using errcode = '42501';
  end if;
  v_res := public._insert_fee_payment(v_school, p_adm_no, p_amount, p_method, p_reference,
                                      p_paid_on, p_term, p_academic_year, 'desk', auth.uid());
  -- A code the bursar types by hand that later arrives from Safaricom is then
  -- recognised as already recorded.
  if p_method = 'M-PESA' and nullif(btrim(p_reference), '') is not null then
    insert into public.mpesa_transactions (school_id, trans_id, source, amount, matched_adm_no,
                                           fee_payment_id, status, note, resolved_by)
    values (v_school, upper(btrim(p_reference)), 'c2b', p_amount, btrim(p_adm_no),
            (v_res->>'id')::uuid, 'applied', 'Recorded at the fee desk', auth.uid())
    on conflict (school_id, upper(trans_id)) do update
       set status = 'applied', matched_adm_no = excluded.matched_adm_no,
           fee_payment_id = excluded.fee_payment_id, note = excluded.note, resolved_by = excluded.resolved_by
     where public.mpesa_transactions.status = 'unmatched';
  end if;
  return v_res - 'id';
end $$;

-- Match what the payer typed as the account number to a student.
create or replace function public._match_student(p_school uuid, p_ref text)
returns text
language sql stable security definer
set search_path = public
as $$
  with r as (select upper(regexp_replace(coalesce(p_ref, ''), '[\s\-_./#]', '', 'g')) as k)
  select s.adm_no from public.students s, r
   where s.school_id = p_school and r.k <> ''
     and (upper(regexp_replace(s.adm_no, '[\s\-_./#]', '', 'g')) = r.k
          or upper(regexp_replace(s.adm_no, '[\s\-_./#]', '', 'g')) = regexp_replace(r.k, '^(ADM|ADMNO|ADMISSION|NO)', ''))
   order by s.adm_no
   limit 1;
$$;

-- 7. Service role only ------------------------------------------------------------------
create or replace function public._mpesa_config(p_school uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
           'school_id', s.school_id, 'environment', s.environment,
           'transaction_type', s.transaction_type, 'shortcode', s.shortcode, 'till_number', s.till_number,
           'callback_token', s.callback_token, 'enabled', s.enabled,
           'consumer_key', (select decrypted_secret from vault.decrypted_secrets where id = s.consumer_key_id),
           'consumer_secret', (select decrypted_secret from vault.decrypted_secrets where id = s.consumer_secret_id),
           'passkey', (select decrypted_secret from vault.decrypted_secrets where id = s.passkey_id))
    from public.school_mpesa_settings s
   where s.school_id = p_school;
$$;

-- STK result from Safaricom. Idempotent: a repeated callback changes nothing.
create or replace function public.complete_stk_request(
  p_checkout_request_id text, p_result_code text, p_result_desc text,
  p_receipt text default null, p_amount numeric default null, p_phone text default null,
  p_paid_at timestamptz default null, p_raw jsonb default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  r public.mpesa_requests;
  v_status text;
  v_res jsonb;
  v_note text;
begin
  select * into r from public.mpesa_requests where checkout_request_id = p_checkout_request_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_request'); end if;
  -- A late success still counts even if the app already gave up on the prompt.
  if r.status <> 'pending' and not (p_result_code = '0' and r.status in ('timeout', 'failed')) then
    return jsonb_build_object('ok', true, 'reason', 'already_done', 'status', r.status);
  end if;

  v_status := case p_result_code
                when '0' then 'success'
                when '1032' then 'cancelled'
                when '1037' then 'timeout'
                else 'failed' end;

  if v_status <> 'success' then
    update public.mpesa_requests
       set status = v_status, result_code = p_result_code, result_desc = p_result_desc, completed_at = now()
     where id = r.id;
    return jsonb_build_object('ok', true, 'status', v_status);
  end if;

  if p_receipt is null then raise exception 'Successful STK result without a receipt'; end if;
  perform pg_advisory_xact_lock(hashtext('mpesa:' || r.school_id || ':' || upper(p_receipt)));

  -- Already seen (e.g. the paybill confirmation arrived first)?
  if exists (select 1 from public.mpesa_transactions where school_id = r.school_id and upper(trans_id) = upper(p_receipt)) then
    update public.mpesa_requests
       set status = 'success', result_code = p_result_code, result_desc = p_result_desc,
           mpesa_receipt = upper(p_receipt), completed_at = now(),
           (fee_payment_id, receipt_no) = (select t.fee_payment_id, fp.receipt_no
                                             from public.mpesa_transactions t
                                             left join public.fee_payments fp on fp.id = t.fee_payment_id
                                            where t.school_id = r.school_id and upper(t.trans_id) = upper(p_receipt))
     where id = r.id;
    return jsonb_build_object('ok', true, 'status', 'success', 'reason', 'duplicate');
  end if;

  begin
    v_res := public._insert_fee_payment(r.school_id, r.adm_no, coalesce(p_amount, r.amount), 'M-PESA',
                                        upper(p_receipt),
                                        (coalesce(p_paid_at, now()) at time zone 'Africa/Nairobi')::date,
                                        null, null, 'stk', r.requested_by);
  exception when others then
    v_res := null; v_note := sqlerrm;
  end;

  insert into public.mpesa_transactions (school_id, trans_id, source, amount, bill_ref, msisdn, trans_time,
                                         matched_adm_no, fee_payment_id, status, note, raw)
  values (r.school_id, upper(p_receipt), 'stk', coalesce(p_amount, r.amount), r.adm_no, coalesce(p_phone, r.phone),
          coalesce(p_paid_at, now()), case when v_res is not null then r.adm_no end,
          (v_res->>'id')::uuid, case when v_res is not null then 'applied' else 'unmatched' end, v_note, p_raw)
  on conflict do nothing;

  update public.mpesa_requests
     set status = 'success', result_code = p_result_code, result_desc = p_result_desc,
         mpesa_receipt = upper(p_receipt), completed_at = now(),
         fee_payment_id = (v_res->>'id')::uuid, receipt_no = v_res->>'receipt_no'
   where id = r.id;

  return jsonb_build_object('ok', true, 'status', 'success', 'applied', v_res is not null,
                            'receipt_no', v_res->>'receipt_no', 'note', v_note);
end $$;

-- Paybill / till confirmation (customer paid outside the app). Idempotent.
create or replace function public.record_c2b_transaction(
  p_school uuid, p_trans_id text, p_amount numeric, p_bill_ref text, p_msisdn text,
  p_name text, p_trans_time timestamptz, p_raw jsonb default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_adm text;
  v_res jsonb;
  v_note text;
begin
  if p_trans_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'Bad C2B payload';
  end if;
  perform pg_advisory_xact_lock(hashtext('mpesa:' || p_school || ':' || upper(p_trans_id)));
  if exists (select 1 from public.mpesa_transactions where school_id = p_school and upper(trans_id) = upper(p_trans_id)) then
    return jsonb_build_object('ok', true, 'reason', 'duplicate');
  end if;

  v_adm := public._match_student(p_school, p_bill_ref);
  if v_adm is not null then
    begin
      v_res := public._insert_fee_payment(p_school, v_adm, p_amount, 'M-PESA', upper(p_trans_id),
                                          (coalesce(p_trans_time, now()) at time zone 'Africa/Nairobi')::date,
                                          null, null, 'c2b', null);
    exception when others then
      v_res := null; v_note := sqlerrm;
    end;
  else
    v_note := 'Account number does not match a student';
  end if;

  insert into public.mpesa_transactions (school_id, trans_id, source, amount, bill_ref, msisdn, payer_name,
                                         trans_time, matched_adm_no, fee_payment_id, status, note, raw)
  values (p_school, upper(p_trans_id), 'c2b', p_amount, p_bill_ref, p_msisdn, p_name, p_trans_time,
          case when v_res is not null then v_adm end, (v_res->>'id')::uuid,
          case when v_res is not null then 'applied' else 'unmatched' end, v_note, p_raw);

  return jsonb_build_object('ok', true, 'applied', v_res is not null, 'adm_no', v_adm);
end $$;

-- 8. Bursar resolves an unmatched payment ----------------------------------------------------
create or replace function public.resolve_mpesa_transaction(p_id uuid, p_adm_no text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_school uuid := public._staff_school();
  t public.mpesa_transactions;
  v_res jsonb;
begin
  if v_school is null or not public.can_manage_fees() then
    raise exception 'Only the bursar, School Admin or Director can assign payments' using errcode = '42501';
  end if;
  select * into t from public.mpesa_transactions where id = p_id and school_id = v_school for update;
  if not found then raise exception 'Payment not found'; end if;
  if t.status <> 'unmatched' then raise exception 'This payment is already %', t.status; end if;

  if nullif(btrim(p_adm_no), '') is null then
    update public.mpesa_transactions set status = 'ignored', note = 'Not a fee payment', resolved_by = auth.uid()
     where id = t.id;
    return jsonb_build_object('status', 'ignored');
  end if;

  v_res := public._insert_fee_payment(v_school, p_adm_no, t.amount, 'M-PESA', t.trans_id,
                                      (coalesce(t.trans_time, t.created_at) at time zone 'Africa/Nairobi')::date,
                                      null, null, t.source, auth.uid());
  update public.mpesa_transactions
     set status = 'applied', matched_adm_no = btrim(p_adm_no), fee_payment_id = (v_res->>'id')::uuid,
         resolved_by = auth.uid(), note = 'Assigned by the bursar'
   where id = t.id;
  update public.mpesa_requests set fee_payment_id = (v_res->>'id')::uuid, receipt_no = v_res->>'receipt_no'
   where school_id = v_school and upper(mpesa_receipt) = upper(t.trans_id) and fee_payment_id is null;
  return v_res - 'id';
end $$;

-- Grants -----------------------------------------------------------------------------------
revoke all on function
  public._vault_put(uuid, text, text),
  public._insert_fee_payment(uuid, text, numeric, text, text, date, text, text, text, uuid),
  public._match_student(uuid, text),
  public._mpesa_config(uuid),
  public.complete_stk_request(text, text, text, text, numeric, text, timestamptz, jsonb),
  public.record_c2b_transaction(uuid, text, numeric, text, text, text, timestamptz, jsonb)
from public, anon, authenticated;

grant execute on function
  public._mpesa_config(uuid),
  public.complete_stk_request(text, text, text, text, numeric, text, timestamptz, jsonb),
  public.record_c2b_transaction(uuid, text, numeric, text, text, text, timestamptz, jsonb)
to service_role;

revoke all on function
  public.save_mpesa_settings(text, text, text, text, text, text, text, boolean),
  public.mpesa_settings_status(),
  public.school_mpesa_online(uuid),
  public.resolve_mpesa_transaction(uuid, text),
  public.record_fee_payment(text, numeric, text, text, date, text, text)
from public, anon;

grant execute on function
  public.save_mpesa_settings(text, text, text, text, text, text, text, boolean),
  public.mpesa_settings_status(),
  public.school_mpesa_online(uuid),
  public.resolve_mpesa_transaction(uuid, text),
  public.record_fee_payment(text, numeric, text, text, date, text, text)
to authenticated;
