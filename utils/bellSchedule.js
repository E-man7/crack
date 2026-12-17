// Shared bell schedule: the single source of lesson times for every screen
// (admin timetable, teacher timetable, dashboard, lesson reminders).
//
// Settings live in public.timetable_settings (one row per school) and are saved
// by the generate-timetable edge function. Until a school saves its own, the
// defaults below apply. They match the old hard-coded times exactly.
//
// A break sits AFTER `after_period`: { after_period: 3, minutes: 20 } means
// period 3 ends, 20 minutes of break, then period 4 starts.

export const DEFAULT_TIMETABLE_SETTINGS = Object.freeze({
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  periods_per_day: 8,
  start_time: '08:00',
  lesson_minutes: 40,
  changeover_minutes: 5,
  breaks: [
    { after_period: 3, minutes: 20, label: 'Tea Break' },
    { after_period: 6, minutes: 80, label: 'Lunch Break' },
  ],
  subject_lessons: {},
  lower_grades: {},
});

const toInt = (v, fallback) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

/** Fill gaps in a timetable_settings row (or null) with the defaults. */
export function normalizeSettings(row) {
  const d = DEFAULT_TIMETABLE_SETTINGS;
  const s = row || {};
  return {
    days: Array.isArray(s.days) && s.days.length ? s.days : d.days,
    periods_per_day: toInt(s.periods_per_day, d.periods_per_day),
    start_time: String(s.start_time || d.start_time).slice(0, 5),
    lesson_minutes: toInt(s.lesson_minutes, d.lesson_minutes),
    changeover_minutes: toInt(s.changeover_minutes, d.changeover_minutes),
    breaks: (Array.isArray(s.breaks) ? s.breaks : d.breaks)
      .map(b => ({
        after_period: toInt(b.after_period ?? b.period, 0),
        minutes: toInt(b.minutes, 20),
        label: b.label || b.type || 'Break',
      }))
      .filter(b => b.after_period > 0)
      .sort((a, b) => a.after_period - b.after_period),
    subject_lessons: s.subject_lessons && typeof s.subject_lessons === 'object' ? s.subject_lessons : {},
    lower_grades: s.lower_grades && typeof s.lower_grades === 'object' ? s.lower_grades : {},
    // Advanced generator settings (timetable_pro migration).
    level_lessons: s.level_lessons && typeof s.level_lessons === 'object' && !Array.isArray(s.level_lessons) ? s.level_lessons : {},
    doubles: s.doubles && typeof s.doubles === 'object' && !Array.isArray(s.doubles) ? s.doubles : {},
    fixed_slots: Array.isArray(s.fixed_slots) ? s.fixed_slots : [],
    teacher_unavailable: s.teacher_unavailable && typeof s.teacher_unavailable === 'object' && !Array.isArray(s.teacher_unavailable) ? s.teacher_unavailable : {},
    rooms: Array.isArray(s.rooms) ? s.rooms : [],
    assignments: s.assignments && typeof s.assignments === 'object' && !Array.isArray(s.assignments) ? s.assignments : {},
    preferences: s.preferences && typeof s.preferences === 'object' && !Array.isArray(s.preferences) ? s.preferences : {},
  };
}

const pad = n => String(n).padStart(2, '0');
const fmt = mins => `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;

/**
 * { 1: { start: '08:00', end: '08:40' }, … } for periods 1..periods_per_day.
 * Pass `extraPeriods` to also time periods beyond periods_per_day.
 */
export function computePeriodTimes(settings, extraPeriods = 0) {
  const s = normalizeSettings(settings);
  const [h, m] = s.start_time.split(':').map(Number);
  const breakAfter = new Map(s.breaks.map(b => [b.after_period, b.minutes]));
  const times = {};
  let cursor = (h || 0) * 60 + (m || 0);
  const total = Math.max(s.periods_per_day, extraPeriods);
  for (let p = 1; p <= total; p++) {
    times[p] = { start: fmt(cursor), end: fmt(cursor + s.lesson_minutes) };
    cursor += s.lesson_minutes + (breakAfter.has(p) ? breakAfter.get(p) : s.changeover_minutes);
  }
  return times;
}

/**
 * The signed-in user's school settings (RLS limits the row to their school).
 * Never throws: falls back to the defaults on error or when none are saved.
 */
export async function loadTimetableSettings(supabase, schoolId) {
  try {
    let query = supabase.from('timetable_settings').select('*').limit(1);
    if (schoolId) query = query.eq('school_id', schoolId);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    return normalizeSettings(data);
  } catch (error) {
    console.warn('[bellSchedule] Using default bell schedule:', error?.message || error);
    return normalizeSettings(null);
  }
}
