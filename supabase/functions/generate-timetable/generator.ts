// Pure timetable generator: no I/O, so it can be unit-tested outside Deno.
//
// Hard rules (never broken):
//   * a class has at most one lesson per slot (day, period)
//   * a teacher has at most one lesson per slot
//   * a teacher never exceeds their max_lessons_per_day
// Soft goals (scored):
//   * spread each subject across the week (avoid the same subject twice a day)
//   * balance each teacher's and each class's load across days
//
// Teachers are assigned per (class, subject) and kept for the whole week:
//   * lower-grade classes: their class teacher teaches every subject
//   * other classes: a teacher whose `subjects` lists the subject, choosing the
//     least-loaded one that still has weekly capacity
//
// Placement is greedy, most-constrained first, with a one-step repair (move a
// blocking lesson elsewhere) when a lesson has no free slot, and randomised
// restarts. The attempt with the fewest unplaced lessons wins.

export interface Teacher {
  id: number
  name: string
  subjects: string[] | null
  max_lessons_per_day: number | null
}

export interface GeneratorInput {
  classes: string[]
  subjects: { name: string; lessons: number }[]
  teachers: Teacher[]
  days: string[]
  periodsPerDay: number
  /** class name -> teacher id who teaches every subject in that class */
  lowerGrades: Record<string, number>
  maxAttempts?: number
  timeBudgetMs?: number
  seed?: number
}

export interface Lesson {
  class_name: string
  subject: string
  teacher_id: number
  day: string
  period: number
}

export interface Unplaced {
  class_name: string
  subject: string
  teacher_id: number | null
  teacher_name: string | null
  missing: number
  reason: string
}

export interface GeneratorResult {
  lessons: Lesson[]
  unplaced: Unplaced[]
  errors: string[]
  warnings: string[]
  attempts: number
}

const norm = (s: string) => s.trim().toLowerCase()

// Small seeded PRNG (mulberry32) so a given seed is reproducible.
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Unit {
  cls: string
  subject: string
  t: number
  /** lessons per week for this class+subject (for spreading) */
  n: number
}

interface Placed extends Unit {
  d: number
  p: number
}

export function generateTimetable(input: GeneratorInput): GeneratorResult {
  const errors: string[] = []
  const warnings: string[] = []
  const D = input.days.length
  const P = input.periodsPerDay
  const slots = D * P

  const subjects = input.subjects.filter(s => s.lessons > 0)
  const teachersById = new Map(input.teachers.map(t => [t.id, t]))
  const maxDay = new Map<number, number>()
  for (const t of input.teachers) {
    const m = Number(t.max_lessons_per_day)
    maxDay.set(t.id, Number.isFinite(m) && m > 0 ? Math.min(m, P) : P)
  }
  const weeklyCap = (id: number) => (maxDay.get(id) ?? P) * D

  if (D === 0 || P === 0) errors.push('Choose at least one day and one period.')
  if (input.classes.length === 0) errors.push('No classes found. Add students to classes first.')
  if (subjects.length === 0) errors.push('Set lessons per week for at least one subject.')

  const perClass = subjects.reduce((sum, s) => sum + s.lessons, 0)
  if (perClass > slots) {
    errors.push(
      `Each class needs ${perClass} lessons a week but there are only ${slots} slots ` +
        `(${D} days × ${P} periods). Reduce lessons per week or add periods.`,
    )
  }

  // --- Lower grades -------------------------------------------------------
  const classSet = new Set(input.classes)
  for (const [cls, tid] of Object.entries(input.lowerGrades)) {
    if (!classSet.has(cls)) errors.push(`Lower grade "${cls}" is not a class in this school.`)
    if (!teachersById.has(tid)) errors.push(`Lower grade "${cls}": its class teacher is not on this school's staff.`)
  }

  // --- Assign a teacher to every (class, subject) ------------------------
  const load = new Map<number, number>()
  const addLoad = (id: number, n: number) => load.set(id, (load.get(id) ?? 0) + n)
  const units: Unit[] = []

  for (const cls of input.classes) {
    const tid = input.lowerGrades[cls]
    if (tid == null || !teachersById.has(tid)) continue
    for (const s of subjects) {
      units.push({ cls, subject: s.name, t: tid, n: s.lessons })
      addLoad(tid, s.lessons)
    }
  }

  const qualified = new Map<string, Teacher[]>()
  for (const s of subjects) {
    qualified.set(
      s.name,
      input.teachers.filter(t => (t.subjects ?? []).some(x => norm(String(x)) === norm(s.name))),
    )
  }

  const pairs: { cls: string; subject: string; n: number }[] = []
  for (const cls of input.classes) {
    if (input.lowerGrades[cls] != null) continue
    for (const s of subjects) pairs.push({ cls, subject: s.name, n: s.lessons })
  }

  const noTeacher = new Map<string, number>()
  for (const pr of pairs) {
    if ((qualified.get(pr.subject) ?? []).length === 0) noTeacher.set(pr.subject, (noTeacher.get(pr.subject) ?? 0) + 1)
  }
  for (const [subject, count] of noTeacher) {
    errors.push(
      `No teacher teaches "${subject}" (needed by ${count} class${count === 1 ? '' : 'es'}). ` +
        `Teachers choose their subjects on their Timetable screen.`,
    )
  }

  if (errors.length) return { lessons: [], unplaced: [], errors, warnings, attempts: 0 }

  // Scarcest subjects first so they get first pick of teachers.
  pairs.sort(
    (a, b) => qualified.get(a.subject)!.length - qualified.get(b.subject)!.length || b.n - a.n,
  )
  for (const pr of pairs) {
    const pool = qualified.get(pr.subject)!
    let best = pool[0]
    let bestScore = Infinity
    for (const t of pool) {
      const l = load.get(t.id) ?? 0
      const cap = weeklyCap(t.id)
      const score = (l + pr.n > cap ? 1000 : 0) + l / cap
      if (score < bestScore) { bestScore = score; best = t }
    }
    units.push({ cls: pr.cls, subject: pr.subject, t: best.id, n: pr.n })
    addLoad(best.id, pr.n)
  }

  for (const [id, l] of load) {
    if (l > weeklyCap(id)) {
      const t = teachersById.get(id)!
      warnings.push(
        `${t.name} is assigned ${l} lessons a week but can teach at most ${weeklyCap(id)} ` +
          `(${maxDay.get(id)} a day). Some lessons may not fit.`,
      )
    }
  }

  // --- Expand to one entry per lesson -------------------------------------
  const lessonUnits: Unit[] = []
  for (const u of units) for (let i = 0; i < u.n; i++) lessonUnits.push(u)

  const maxAttempts = input.maxAttempts ?? 60
  const deadline = Date.now() + (input.timeBudgetMs ?? 8000)
  let best: { placed: Placed[]; failed: Unit[] } | null = null
  let attempts = 0

  for (let a = 0; a < maxAttempts; a++) {
    attempts++
    const r = rng((input.seed ?? 12345) + a * 7919)
    const res = attempt(lessonUnits, input.classes, D, P, maxDay, r, a === 0 ? 0.3 : 4, load, weeklyCap)
    if (!best || res.failed.length < best.failed.length) best = res
    if (best.failed.length === 0 || Date.now() > deadline) break
  }

  const lessons: Lesson[] = best!.placed.map(l => ({
    class_name: l.cls,
    subject: l.subject,
    teacher_id: l.t,
    day: input.days[l.d],
    period: l.p + 1,
  }))

  // Group failures for a readable report.
  const grouped = new Map<string, Unplaced>()
  for (const u of best!.failed) {
    const key = `${u.cls}\u0000${u.subject}`
    const g = grouped.get(key)
    if (g) { g.missing++; continue }
    const t = teachersById.get(u.t)
    const over = (load.get(u.t) ?? 0) > weeklyCap(u.t)
    grouped.set(key, {
      class_name: u.cls,
      subject: u.subject,
      teacher_id: u.t,
      teacher_name: t?.name ?? null,
      missing: 1,
      reason: over
        ? `${t?.name ?? 'The teacher'} has more lessons than their max per day allows`
        : `No slot where both ${u.cls} and ${t?.name ?? 'the teacher'} are free`,
    })
  }

  return { lessons, unplaced: [...grouped.values()], errors, warnings, attempts }
}

function attempt(
  units: Unit[],
  classes: string[],
  D: number,
  P: number,
  maxDay: Map<number, number>,
  r: () => number,
  noise: number,
  load: Map<number, number>,
  weeklyCap: (id: number) => number,
): { placed: Placed[]; failed: Unit[] } {
  const S = D * P
  const classAt = new Map<string, (Placed | null)[]>(classes.map(c => [c, new Array(S).fill(null)]))
  const teacherAt = new Map<number, (Placed | null)[]>()
  const teacherDay = new Map<number, number[]>()
  const classDay = new Map<string, number[]>(classes.map(c => [c, new Array(D).fill(0)]))
  const subjDay = new Map<string, number[]>()
  const key = (u: Unit) => `${u.cls}\u0000${u.subject}`

  for (const u of units) {
    if (!teacherAt.has(u.t)) {
      teacherAt.set(u.t, new Array(S).fill(null))
      teacherDay.set(u.t, new Array(D).fill(0))
    }
    if (!subjDay.has(key(u))) subjDay.set(key(u), new Array(D).fill(0))
  }

  const cap = (t: number) => maxDay.get(t) ?? P
  const canPlace = (u: Unit, d: number, p: number) => {
    const i = d * P + p
    return classAt.get(u.cls)![i] === null && teacherAt.get(u.t)![i] === null && teacherDay.get(u.t)![d] < cap(u.t)
  }
  const put = (l: Placed) => {
    const i = l.d * P + l.p
    classAt.get(l.cls)![i] = l
    teacherAt.get(l.t)![i] = l
    teacherDay.get(l.t)![l.d]++
    classDay.get(l.cls)![l.d]++
    subjDay.get(key(l))![l.d]++
  }
  const take = (l: Placed) => {
    const i = l.d * P + l.p
    classAt.get(l.cls)![i] = null
    teacherAt.get(l.t)![i] = null
    teacherDay.get(l.t)![l.d]--
    classDay.get(l.cls)![l.d]--
    subjDay.get(key(l))![l.d]--
  }
  const score = (u: Unit, d: number) => {
    const same = subjDay.get(key(u))![d]
    const perDay = Math.ceil(u.n / D)
    return (
      same * 50 +
      (same >= perDay ? 500 : 0) +
      teacherDay.get(u.t)![d] * 2 +
      classDay.get(u.cls)![d] +
      r() * noise
    )
  }
  const bestSlot = (u: Unit, skip?: { d: number; p: number }) => {
    let best: { d: number; p: number } | null = null
    let bestScore = Infinity
    for (let d = 0; d < D; d++) {
      for (let p = 0; p < P; p++) {
        if (skip && skip.d === d && skip.p === p) continue
        if (!canPlace(u, d, p)) continue
        const s = score(u, d)
        if (s < bestScore) { bestScore = s; best = { d, p } }
      }
    }
    return best
  }
  /** Move a placed lesson to another free slot; returns false (and leaves it) if none. */
  const relocate = (l: Placed) => {
    take(l)
    const to = bestSlot(l, { d: l.d, p: l.p })
    if (!to) { put(l); return false }
    l.d = to.d
    l.p = to.p
    put(l)
    return true
  }

  // Most constrained first: busiest teachers (relative to capacity), then
  // subjects with many lessons. Random jitter varies the order per attempt.
  const order = units
    .map(u => ({ u, k: -((load.get(u.t) ?? 0) / weeklyCap(u.t)) * 10 - u.n * 0.1 + r() * noise * 0.1 }))
    .sort((a, b) => a.k - b.k)
    .map(x => x.u)

  const placed: Placed[] = []
  const failed: Unit[] = []

  for (const u of order) {
    const slot = bestSlot(u)
    if (slot) {
      const l = { ...u, ...slot }
      put(l)
      placed.push(l)
      continue
    }

    // Repair: free a slot by moving whatever blocks it (class or teacher clash).
    let done = false
    const tried = Array.from({ length: S }, (_, i) => i).sort(() => r() - 0.5)
    for (const i of tried) {
      const d = Math.floor(i / P)
      const p = i % P
      const blockers = [classAt.get(u.cls)![i], teacherAt.get(u.t)![i]].filter(
        (x, idx, arr): x is Placed => x !== null && arr.indexOf(x) === idx,
      )
      if (blockers.length === 0) continue // free but the teacher's day is full
      const origins = blockers.map(b => ({ b, d: b.d, p: b.p }))
      let ok = true
      for (const b of blockers) if (!relocate(b)) { ok = false; break }
      if (ok && canPlace(u, d, p)) {
        const l = { ...u, d, p }
        put(l)
        placed.push(l)
        done = true
        break
      }
      // Undo any moves, newest first.
      for (const o of origins.reverse()) {
        if (o.b.d !== o.d || o.b.p !== o.p) {
          take(o.b)
          o.b.d = o.d
          o.b.p = o.p
          put(o.b)
        }
      }
    }
    if (!done) failed.push(u)
  }

  return { placed, failed }
}
