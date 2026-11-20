-- Fees per term, so the app can show arrears brought forward from earlier
-- terms and years.
--
-- Until now a `fees` row had no term or year. The only hint was
-- previous_statements[0].term, and its `balance` always equals that row's
-- own total_fees - paid_fees (checked live 2026-11-20), i.e. it is a label
-- for the row, NOT extra money owed.
--
-- New convention: one `fees` row per student per term.
--   term               'Term 1' …
--   academic_year      '2026' or '2025/2026' (same format as school_calendar)
--   school_calendar_id optional link; when set, term/year are filled from it
-- Arrears = unpaid balance on rows for terms before the current one.

begin;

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

commit;

-- Check: every row has a year; most have a term (rows that never had a label stay null).
select count(*) as rows, count(term) as with_term, count(academic_year) as with_year,
       count(school_calendar_id) as linked_to_calendar
  from public.fees;
select academic_year, term, count(*) from public.fees group by 1, 2 order by 1, 2;
