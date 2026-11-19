-- ============================================================================
-- Fix for …20261119000002: its RLS policies call public._staff_school()
-- directly, but …0001 revoked EXECUTE on it from authenticated, so every table
-- using it failed with "permission denied for function _staff_school"
-- (timetable, students, notifications, assignments, attendance, storage, …).
--
-- Safe to expose: it only returns the signed-in caller's own school (or NULL),
-- the same value require_staff_school() already gives signed-in users.
-- Run once in the SQL Editor.
-- ============================================================================

grant execute on function public._staff_school() to authenticated;
