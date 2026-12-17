// generate-timetable: builds a clash-free timetable for the caller's school and
// saves it atomically.
//
// Security: deployed with verify_jwt = true, and every query runs as the
// signed-in user (anon key + their JWT), so RLS applies. The school always
// comes from the user (_staff_school()), never from the request body. No
// service-role key is used.
//
// The app now generates on the device (components use the same
// _shared/timetable.js with a longer search) and saves via replace_timetable.
// This endpoint stays for older app versions: Supabase caps edge functions at
// about 2 s of CPU, so the search here is short. Settings the old app doesn't
// send (levels, doubles, fixed slots, availability, rooms, assignments,
// preferences) come from the saved timetable_settings. Locked lessons are kept.
//
// Request (POST, JSON):
//   { config: {
//       days: string[], periods_per_day, start_time: 'HH:MM', lesson_minutes,
//       changeover_minutes, breaks: [{ after_period, minutes, label }],
//       subject_lessons: { [subject]: lessonsPerWeek },
//       lower_grades: { [className]: teacherId },
//       allow_partial?: boolean   // save even if some lessons do not fit
//   } }
// Responses:
//   200 { count, unplaced, warnings }              saved
//   400 { error, errors }                          bad settings / impossible setup
//   401 / 403                                      not signed in / not staff
//   422 { error, unplaced, warnings, placed }      not everything fits; nothing saved
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
// @ts-ignore plain JS module shared with the app
import { generateTimetable } from '../_shared/timetable.js'

type Teacher = { id: number; name: string; subjects: string[] | null; max_lessons_per_day: number | null }

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const int = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN)
const inRange = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Please sign in again.' })

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

  let body: any
  try {
    body = await req.json()
  } catch {
    return json(400, { error: 'Request body must be JSON.' })
  }
  const c = body?.config ?? body ?? {}

  // --- Who is calling? ------------------------------------------------------
  const { data: schoolId, error: schoolErr } = await supabase.rpc('_staff_school')
  if (schoolErr) return json(500, { error: `Could not check your school: ${schoolErr.message}` })
  if (!schoolId) return json(403, { error: 'Only school staff can generate the timetable.' })

  // --- Validate settings ----------------------------------------------------
  const errors: string[] = []
  const days: string[] = Array.isArray(c.days) ? c.days.map(String) : WEEK.slice(0, 5)
  if (!days.length || days.some(d => !WEEK.includes(d)) || new Set(days).size !== days.length) {
    errors.push('Days must be distinct weekday names (Monday…Sunday).')
  }
  const periodsPerDay = int(c.periods_per_day ?? 8)
  if (!inRange(periodsPerDay, 1, 14)) errors.push('Periods per day must be between 1 and 14.')
  const lessonMinutes = int(c.lesson_minutes ?? 40)
  if (!inRange(lessonMinutes, 10, 180)) errors.push('Lesson length must be 10–180 minutes.')
  const changeover = int(c.changeover_minutes ?? 5)
  if (!inRange(changeover, 0, 60)) errors.push('Time between lessons must be 0–60 minutes.')
  const startTime = String(c.start_time ?? '08:00')
  const tm = /^(\d{1,2}):(\d{2})$/.exec(startTime)
  if (!tm || Number(tm[1]) > 23 || Number(tm[2]) > 59) errors.push('Start time must be HH:MM.')

  const breaks: { after_period: number; minutes: number; label: string }[] = []
  for (const b of Array.isArray(c.breaks) ? c.breaks : []) {
    const after = int(b?.after_period)
    const minutes = int(b?.minutes)
    const label = String(b?.label ?? 'Break').trim().slice(0, 40) || 'Break'
    if (!inRange(after, 1, Math.max(1, periodsPerDay - 1))) {
      errors.push(`"${label}" must come after a period between 1 and ${periodsPerDay - 1}.`)
    } else if (!inRange(minutes, 1, 240)) {
      errors.push(`"${label}" must last 1–240 minutes.`)
    } else if (breaks.some(x => x.after_period === after)) {
      errors.push(`Two breaks come after period ${after}.`)
    } else {
      breaks.push({ after_period: after, minutes, label })
    }
  }
  breaks.sort((a, b) => a.after_period - b.after_period)
  if (errors.length) return json(400, { error: errors[0], errors })

  // --- Load school data (as the user, so RLS applies) ----------------------
  const [teachersRes, subjectsRes] = await Promise.all([
    supabase.from('teachers').select('id, name, subjects, max_lessons_per_day').eq('school_id', schoolId),
    supabase.from('subjects').select('subject_name, lessons_per_week').order('subject_name'),
  ])
  if (teachersRes.error) return json(500, { error: `Could not load teachers: ${teachersRes.error.message}` })
  if (subjectsRes.error) return json(500, { error: `Could not load subjects: ${subjectsRes.error.message}` })
  const teachers = (teachersRes.data ?? []) as Teacher[]

  // Distinct classes, paging past the API's row limit.
  const classSet = new Set<string>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('students')
      .select('class')
      .eq('school_id', schoolId)
      .not('class', 'is', null)
      .order('class')
      .range(from, from + 999)
    if (error) return json(500, { error: `Could not load classes: ${error.message}` })
    for (const row of data ?? []) if (String(row.class).trim()) classSet.add(String(row.class).trim())
    if (!data || data.length < 1000) break
  }
  const classes = [...classSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  // Lessons per week: the school's override, else the global subjects table.
  const overrides = c.subject_lessons && typeof c.subject_lessons === 'object' ? c.subject_lessons : {}
  const subjectLessons: Record<string, number> = {}
  const subjects = (subjectsRes.data ?? []).map((s: any) => {
    const raw = Object.prototype.hasOwnProperty.call(overrides, s.subject_name)
      ? int(overrides[s.subject_name])
      : int(s.lessons_per_week)
    const lessons = inRange(raw, 0, 40) ? raw : 0
    subjectLessons[s.subject_name] = lessons
    return { name: String(s.subject_name), lessons }
  })

  const lowerGrades: Record<string, number> = {}
  for (const [cls, tid] of Object.entries(c.lower_grades ?? {})) {
    const id = int(tid)
    if (!Number.isInteger(id)) {
      errors.push(`Choose a class teacher for lower grade "${cls}".`)
      continue
    }
    lowerGrades[cls] = id
  }
  if (errors.length) return json(400, { error: errors[0], errors })

  // --- Saved advanced settings and locked lessons ---------------------------
  const { data: saved } = await supabase.from('timetable_settings').select('*').eq('school_id', schoolId).maybeSingle()
  const pick = (k: string, d: unknown) => (c[k] !== undefined ? c[k] : (saved as any)?.[k] ?? d)
  const advanced = {
    level_lessons: pick('level_lessons', {}),
    doubles: pick('doubles', {}),
    fixed_slots: pick('fixed_slots', []),
    teacher_unavailable: pick('teacher_unavailable', {}),
    rooms: pick('rooms', []),
    assignments: pick('assignments', {}),
    preferences: pick('preferences', {}),
  }
  let locked: unknown[] = []
  if (c.keep_locked !== false) {
    const { data: lk } = await supabase.from('timetable').select('class_name, subject, teacher_id, day, period')
      .eq('school_id', schoolId).eq('locked', true)
    locked = lk ?? []
  }

  // --- Generate -------------------------------------------------------------
  const result = await generateTimetable({
    classes,
    subjects,
    teachers,
    days,
    periodsPerDay,
    breaksAfter: breaks.map(b => b.after_period),
    lowerGrades,
    levelLessons: advanced.level_lessons,
    doubles: advanced.doubles,
    fixed: advanced.fixed_slots,
    unavailable: advanced.teacher_unavailable,
    rooms: advanced.rooms,
    assignments: advanced.assignments,
    prefs: advanced.preferences,
    locked,
    timeBudgetMs: 1200,
  })
  if (result.errors.length) return json(400, { error: result.errors[0], errors: result.errors, warnings: result.warnings })

  const missing = result.unplaced.reduce((n, u) => n + u.missing, 0)
  if (missing > 0 && c.allow_partial !== true) {
    return json(422, {
      error: `${missing} lesson${missing === 1 ? '' : 's'} could not be fitted. Nothing was saved.`,
      unplaced: result.unplaced,
      warnings: result.warnings,
      placed: result.lessons.length,
    })
  }

  // --- Save atomically (old timetable is only removed if this succeeds) -----
  const settings = {
    days,
    periods_per_day: periodsPerDay,
    start_time: startTime,
    lesson_minutes: lessonMinutes,
    changeover_minutes: changeover,
    breaks,
    subject_lessons: subjectLessons,
    lower_grades: lowerGrades,
    ...advanced,
  }
  const { data: count, error: saveErr } = await supabase.rpc('replace_timetable', {
    p_lessons: result.lessons,
    p_settings: settings,
  })
  if (saveErr) {
    const status = saveErr.code === '42501' ? 403 : saveErr.code === '23505' ? 409 : 500
    return json(status, { error: `Saving failed, the old timetable was kept: ${saveErr.message}` })
  }

  return json(200, {
    count,
    unplaced: result.unplaced,
    warnings: result.warnings,
    attempts: result.attempts,
    quality: result.quality,
  })
})
