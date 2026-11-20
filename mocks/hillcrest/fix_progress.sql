-- Hillcrest mock data: make reports match the app's convention so Progress,
-- teacher class views and subject analytics show per-subject results.
--
-- seed.sql inserted ONE report per student: report_type 'Term Mean',
-- period 'Term 1 2026', created at seed time (2026-11-20). The app expects one
-- report per SUBJECT with period = the bare term name ('Term 1'), which is how
-- teachers' screens (Classes.js, Dashboard.js) look reports up.
--
-- This replaces those 72 rows with one row per subject (792) built from the
-- seeded `scores` (all Term 1 data, matching grades.term = 'Term 1'), dated
-- inside Term 1 2026 so Progress files them under "Term 1 2026".
-- rollback.sql still removes everything (reports cascade from students).

begin;

delete from public.reports
 where adm_no like 'HC0%' and report_type = 'Term Mean' and period = 'Term 1 2026';

insert into public.reports (adm_no, report_type, score, period, created_at)
select sc.adm_no, sub.subject_name, sc.score, 'Term 1', timestamptz '2026-03-27 10:00:00+03'
  from public.scores sc
  join public.subjects sub on sub.id = sc.subject_id
 where sc.adm_no like 'HC0%';

-- Expect: 792 reports, 72 students, 11 subjects, period 'Term 1' only.
select count(*) as reports, count(distinct adm_no) as students,
       count(distinct report_type) as subjects, string_agg(distinct period, ', ') as periods
  from public.reports where adm_no like 'HC0%';

commit;
