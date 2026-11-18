-- ============================================================================
-- Assignments: columns used by the teacher Assignments form (both are shown on
-- the students' screen). Safe to run more than once; existing columns are kept.
-- Draft assignments use status = 'Draft'; the students' screen hides them.
-- ============================================================================

alter table public.assignments add column if not exists points integer;
alter table public.assignments add column if not exists description text;
