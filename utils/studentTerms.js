// School terms and term attendance for a single student.
//
// Attendance is stored one row per session (date + session), with
// `attendance = 1` when the student attended. The term rate is computed the
// same way as the teacher's class overview (app/(Tabs)/teachers/Classes.js):
// rows dated from the term's opening day up to today (or closing day, if the
// term is over), attended rows / all rows.
import supabase from '../app/supabase';
import { toLocalDateStr, dayStr, termForDate } from './classroom';

/**
 * Calendar terms for a school, newest first. Only `active` terms by default;
 * pass { includeArchived: true } for history screens (past years are usually
 * archived). Drafts are never returned.
 */
export async function fetchSchoolTerms(schoolId, { includeArchived = false } = {}) {
  if (!schoolId) return [];
  const { data, error } = await supabase
    .from('school_calendar')
    .select('id, term_name, academic_year, opening_date, closing_date, status')
    .eq('school_id', schoolId)
    .in('status', includeArchived ? ['active', 'archived'] : ['active'])
    .order('opening_date', { ascending: false });
  if (error) throw error;
  return data || [];
}

/** The term containing today, else the most recent term that has started. */
export function pickCurrentTerm(terms, now = new Date()) {
  if (!terms?.length) return null;
  const today = toLocalDateStr(now);
  return termForDate(now, terms)
    || [...terms].sort((a, b) => dayStr(b.opening_date).localeCompare(dayStr(a.opening_date)))
      .find(t => dayStr(t.opening_date) <= today)
    || null;
}

export const termLabel = (term) =>
  term ? [term.term_name, term.academic_year].filter(Boolean).join(' ') : '';

/**
 * Attended / recorded sessions for a student in a calendar term.
 * Returns { attended, total, rate } where rate is 0–100 or null when nothing
 * has been recorded yet.
 */
export async function fetchTermAttendance(admNo, term, now = new Date()) {
  const opening = dayStr(term.opening_date);
  const closing = dayStr(term.closing_date);
  const today = toLocalDateStr(now);
  const end = today < closing ? today : closing;
  if (end < opening) return { attended: 0, total: 0, rate: null };

  const count = (attendedOnly) => {
    let q = supabase
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .eq('adm_no', admNo)
      .gte('date', opening)
      .lte('date', end);
    if (attendedOnly) q = q.eq('attendance', 1);
    return q;
  };
  const [totalRes, attendedRes] = await Promise.all([count(false), count(true)]);
  if (totalRes.error) throw totalRes.error;
  if (attendedRes.error) throw attendedRes.error;
  const total = totalRes.count || 0;
  const attended = attendedRes.count || 0;
  return { attended, total, rate: total > 0 ? (attended / total) * 100 : null };
}

/**
 * Fallback for terms not in the school calendar: count rows tagged with the
 * term name, limited to `year` (by attendance date) when given so the same
 * term name from different years isn't mixed.
 */
export async function fetchAttendanceByTermName(admNo, termName, year = null) {
  const count = (attendedOnly) => {
    let q = supabase
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .eq('adm_no', admNo)
      .ilike('term', termName);
    if (year) q = q.gte('date', `${year}-01-01`).lte('date', `${year}-12-31`);
    if (attendedOnly) q = q.eq('attendance', 1);
    return q;
  };
  const [totalRes, attendedRes] = await Promise.all([count(false), count(true)]);
  if (totalRes.error) throw totalRes.error;
  if (attendedRes.error) throw attendedRes.error;
  const total = totalRes.count || 0;
  const attended = attendedRes.count || 0;
  return { attended, total, rate: total > 0 ? (attended / total) * 100 : null };
}
