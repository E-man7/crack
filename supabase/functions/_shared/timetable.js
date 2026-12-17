// Timetable generator, shared by the app (runs on the device, no CPU cap) and
// the generate-timetable edge function (short budget, for older app versions).
// Plain JavaScript with no imports so both Metro and Deno can load it.
//
// Hard rules (never broken):
//   * a class has at most one lesson per slot; fixed activities (assembly,
//     games, PPI…) block their slots
//   * a teacher has at most one lesson per slot, never teaches when marked
//     unavailable and never exceeds their max lessons per day
//   * a double period is two periods together on one day, never across a break
//   * rooms: at most `count` lessons that need a room type at the same time
//   * locked lessons stay exactly where they are
// Soft goals (minimised by the optimiser):
//   * spread each subject across the week (not twice a day unless it must be)
//   * chosen subjects in the morning
//   * no teacher teaches more than N periods in a row
//   * even daily load for each teacher
//
// Method: greedy most-constrained-first placement with blocker repair and
// randomised restarts (fewest unplaced lessons wins), then simulated
// annealing (moves + swaps) on the best board, which also keeps trying to fit
// anything still unplaced. The best board seen is returned.

export const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** "Form 1A" → "Form 1", "Grade 4 East" → "Grade 4", "PP2 Red" → "PP2". */
export function classLevel(name) {
  const s = String(name || '').trim().replace(/\s+/g, ' ')
  const m = /^\D*\d+/.exec(s)
  return m ? m[0].trim() : s
}

const norm = (s) => String(s ?? '').trim().toLowerCase()
const int = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.floor(n) : d }
const BLOCK = Object.freeze({ block: true })
const isLesson = (x) => x !== null && x !== BLOCK

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Lessons per week for one class: the level's override, else the school default. */
export function lessonsForClass(cls, subjects, levelLessons) {
  const lvl = (levelLessons && levelLessons[classLevel(cls)]) || {}
  return subjects
    .map((s) => {
      const has = Object.prototype.hasOwnProperty.call(lvl, s.name) && lvl[s.name] !== '' && lvl[s.name] != null
      return { name: s.name, lessons: Math.max(0, has ? int(lvl[s.name]) : int(s.lessons)) }
    })
    .filter((s) => s.lessons > 0)
}

class Board {
  constructor(c) {
    this.c = c
    this.classAt = new Map(c.classes.map((k) => [k, new Array(c.S).fill(null)]))
    for (const [cls, cells] of c.fixedCells) {
      const row = this.classAt.get(cls)
      for (const i of cells) row[i] = BLOCK
    }
    this.teacherAt = new Map()
    this.teacherDay = new Map()
    for (const t of c.teacherIds) {
      const row = new Array(c.S).fill(null)
      for (const i of c.unavail.get(t) || []) row[i] = BLOCK
      this.teacherAt.set(t, row)
      this.teacherDay.set(t, new Array(c.D).fill(0))
    }
    this.classDay = new Map(c.classes.map((k) => [k, new Array(c.D).fill(0)]))
    this.sess = new Map()
    this.roomUse = c.rooms.map(() => new Array(c.S).fill(0))
    this.placed = new Set()
  }

  sessArr(key) {
    let a = this.sess.get(key)
    if (!a) { a = new Array(this.c.D).fill(0); this.sess.set(key, a) }
    return a
  }

  fits(u, d, p) {
    const { P, breaksAfter, rooms, maxDay } = this.c
    if (p < 0 || p + u.len > P) return false
    if (u.len === 2 && breaksAfter.has(p + 1)) return false
    const base = d * P + p
    const ca = this.classAt.get(u.cls)
    const ta = u.t == null ? null : this.teacherAt.get(u.t)
    for (let k = 0; k < u.len; k++) {
      if (ca[base + k] !== null) return false
      if (ta && ta[base + k] !== null) return false
      if (u.room >= 0 && this.roomUse[u.room][base + k] >= rooms[u.room].count) return false
    }
    if (ta && this.teacherDay.get(u.t)[d] + u.len > maxDay.get(u.t)) return false
    return true
  }

  put(l) {
    const base = l.d * this.c.P + l.p
    const ca = this.classAt.get(l.cls)
    const ta = l.t == null ? null : this.teacherAt.get(l.t)
    for (let k = 0; k < l.len; k++) {
      ca[base + k] = l
      if (ta) ta[base + k] = l
      if (l.room >= 0) this.roomUse[l.room][base + k]++
    }
    if (ta) this.teacherDay.get(l.t)[l.d] += l.len
    this.classDay.get(l.cls)[l.d] += l.len
    this.sessArr(l.key)[l.d]++
    this.placed.add(l)
  }

  take(l) {
    const base = l.d * this.c.P + l.p
    const ca = this.classAt.get(l.cls)
    const ta = l.t == null ? null : this.teacherAt.get(l.t)
    for (let k = 0; k < l.len; k++) {
      ca[base + k] = null
      if (ta) ta[base + k] = null
      if (l.room >= 0) this.roomUse[l.room][base + k]--
    }
    if (ta) this.teacherDay.get(l.t)[l.d] -= l.len
    this.classDay.get(l.cls)[l.d] -= l.len
    this.sessArr(l.key)[l.d]--
    this.placed.delete(l)
  }

  // ── Soft penalties ──
  sessPen(key, d) {
    const c = (this.sess.get(key) || [])[d] || 0
    if (c <= 1) return 0
    const allowed = Math.ceil((this.c.keyOcc.get(key) || 1) / this.c.D)
    return (c - 1) * 6 + (c > allowed ? (c - allowed) * 40 : 0)
  }

  tPen(t, d) {
    if (t == null) return 0
    const load = this.teacherDay.get(t)[d]
    let pen = load * load * 0.5
    const mc = this.c.maxCons
    if (mc > 0) {
      const ta = this.teacherAt.get(t)
      const P = this.c.P
      let run = 0
      for (let p = 0; p < P; p++) {
        if (isLesson(ta[d * P + p])) { run++; if (run > mc) pen += 15 } else run = 0
      }
    }
    return pen
  }

  lPen(l) {
    const mu = this.c.morningUntil
    return mu > 0 && l.morning && l.p + l.len > mu ? 6 : 0
  }

  localCost(ls, days) {
    const ds = [...new Set(days)]
    const keys = new Set(ls.map((l) => l.key))
    const ts = new Set(ls.map((l) => l.t).filter((t) => t != null))
    let s = 0
    for (const k of keys) for (const d of ds) s += this.sessPen(k, d)
    for (const t of ts) for (const d of ds) s += this.tPen(t, d)
    for (const l of ls) s += this.lPen(l)
    return s
  }

  cost() {
    let s = 0
    for (const k of this.sess.keys()) for (let d = 0; d < this.c.D; d++) s += this.sessPen(k, d)
    for (const t of this.c.teacherIds) for (let d = 0; d < this.c.D; d++) s += this.tPen(t, d)
    for (const l of this.placed) s += this.lPen(l)
    return s
  }

  // ── Greedy placement ──
  runAround(t, d, p, len) {
    const ta = this.teacherAt.get(t)
    const P = this.c.P
    let run = len
    for (let q = p - 1; q >= 0 && isLesson(ta[d * P + q]); q--) run++
    for (let q = p + len; q < P && isLesson(ta[d * P + q]); q++) run++
    return run
  }

  slotScore(u, d, p, r, noise) {
    const c = (this.sess.get(u.key) || [])[d] || 0
    const allowed = Math.ceil((this.c.keyOcc.get(u.key) || 1) / this.c.D)
    let s = c * 50 + (c >= allowed ? 500 : 0) + this.classDay.get(u.cls)[d]
    if (u.t != null) {
      s += this.teacherDay.get(u.t)[d] * 2
      const mc = this.c.maxCons
      if (mc > 0) { const run = this.runAround(u.t, d, p, u.len); if (run > mc) s += 40 * (run - mc) }
    }
    const mu = this.c.morningUntil
    if (mu > 0 && u.morning && p + u.len > mu) s += 25
    return s + r() * noise
  }

  bestSlot(u, r, noise, skip) {
    let best = null
    let bestScore = Infinity
    for (let d = 0; d < this.c.D; d++) {
      for (let p = 0; p < this.c.P; p++) {
        if (skip && skip.d === d && skip.p === p) continue
        if (!this.fits(u, d, p)) continue
        const s = this.slotScore(u, d, p, r, noise)
        if (s < bestScore) { bestScore = s; best = { d, p } }
      }
    }
    return best
  }

  relocate(l, r) {
    const from = { d: l.d, p: l.p }
    this.take(l)
    const to = this.bestSlot(l, r, 1, from)
    if (!to) { this.put(l); return false }
    l.d = to.d; l.p = to.p
    this.put(l)
    return true
  }

  /** Free a slot for u by moving the lessons in the way. */
  repair(u, r) {
    const { S, P, breaksAfter } = this.c
    const order = Array.from({ length: S }, (_, i) => i).sort(() => r() - 0.5)
    const ca = this.classAt.get(u.cls)
    const ta = u.t == null ? null : this.teacherAt.get(u.t)
    for (const i of order) {
      const d = Math.floor(i / P)
      const p = i % P
      if (p + u.len > P || (u.len === 2 && breaksAfter.has(p + 1))) continue
      const blockers = []
      let blocked = false
      for (let k = 0; k < u.len && !blocked; k++) {
        for (const x of [ca[i + k], ta ? ta[i + k] : null]) {
          if (x === null) continue
          if (x === BLOCK || x.locked) { blocked = true; break }
          if (!blockers.includes(x)) blockers.push(x)
        }
      }
      if (blocked || blockers.length === 0) continue
      const origins = blockers.map((b) => ({ b, d: b.d, p: b.p }))
      let ok = true
      for (const b of blockers) if (!this.relocate(b, r)) { ok = false; break }
      if (ok && this.fits(u, d, p)) return { d, p }
      for (const o of origins.reverse()) {
        if (o.b.d !== o.d || o.b.p !== o.p) { this.take(o.b); o.b.d = o.d; o.b.p = o.p; this.put(o.b) }
      }
    }
    return null
  }
}

/**
 * input: {
 *   classes: string[], days: string[], periodsPerDay, breaksAfter?: number[] (1-based after_period),
 *   subjects: [{ name, lessons }]            school default lessons per week (0 allowed)
 *   levelLessons?: { [level]: { [subject]: n } }   per class level (see classLevel)
 *   teachers: [{ id, name, subjects, max_lessons_per_day }]
 *   lowerGrades?: { [class]: teacherId }      one teacher teaches everything
 *   assignments?: { "class|subject": teacherId }   manual teacher choice
 *   doubles?: { [subject]: doublesPerWeek }
 *   fixed?: [{ label, day: string|null, period (1-based), levels: string[]|null }]
 *   unavailable?: { [teacherId]: ["Monday:3", "Friday:*", "*:8"] }
 *   rooms?: [{ name, count, subjects: string[] }]
 *   locked?: [{ class_name, subject, teacher_id, day, period }]
 *   prefs?: { morning_subjects: string[], morning_until: n, max_consecutive: n }
 *   timeBudgetMs?, seed?, maxAttempts?, yieldFn?: () => Promise<void>, onProgress?: (fraction) => void
 * }
 * → { lessons, unplaced, errors, warnings, attempts, quality }
 */
export async function generateTimetable(input) {
  const errors = []
  const warnings = []
  const days = input.days || []
  const D = days.length
  const P = int(input.periodsPerDay)
  const S = D * P
  const dayIdx = new Map(days.map((d, i) => [d, i]))
  const classes = [...new Set((input.classes || []).map(String))]
  const classSet = new Set(classes)
  const prefs = input.prefs || {}
  const teachers = input.teachers || []
  const teachersById = new Map(teachers.map((t) => [Number(t.id), t]))
  const tName = (id) => teachersById.get(Number(id))?.name || 'the teacher'
  const maxDay = new Map()
  for (const t of teachers) {
    const m = int(t.max_lessons_per_day, 0)
    maxDay.set(Number(t.id), m > 0 ? Math.min(m, P) : P)
  }
  const weeklyCap = (id) => (maxDay.get(id) ?? P) * D
  const subjects = (input.subjects || []).map((s) => ({ name: String(s.name), lessons: Math.max(0, int(s.lessons)) }))
  const subjectByNorm = new Map(subjects.map((s) => [norm(s.name), s.name]))

  if (D === 0 || P === 0) errors.push('Choose at least one day and one period.')
  if (!classes.length) errors.push('No classes found. Add students to classes first.')

  // ── Rooms ──
  const rooms = (input.rooms || [])
    .map((r) => ({ name: String(r.name || 'Room').trim(), count: int(r.count), subjects: (r.subjects || []).map(String) }))
    .filter((r) => r.count > 0 && r.subjects.length)
  const roomOf = new Map()
  rooms.forEach((r, i) => r.subjects.forEach((s) => { if (!roomOf.has(norm(s))) roomOf.set(norm(s), i) }))

  // ── Fixed activities ──
  const fixedCells = new Map()
  const fixedRows = []
  for (const f of input.fixed || []) {
    const label = String(f.label || '').trim()
    const period = int(f.period)
    if (!label) continue
    if (period < 1 || period > P) { warnings.push(`"${label}" is in period ${period}, which doesn't exist. Skipped.`); continue }
    let dayList
    if (f.day) {
      if (!dayIdx.has(f.day)) { warnings.push(`"${label}" is on ${f.day}, which is not a school day. Skipped.`); continue }
      dayList = [dayIdx.get(f.day)]
    } else dayList = days.map((_, i) => i)
    const lv = Array.isArray(f.levels) && f.levels.length ? new Set(f.levels.map(String)) : null
    for (const cls of classes) {
      if (lv && !lv.has(classLevel(cls)) && !lv.has(cls)) continue
      let cells = fixedCells.get(cls)
      if (!cells) { cells = new Set(); fixedCells.set(cls, cells) }
      for (const d of dayList) {
        const i = d * P + period - 1
        if (cells.has(i)) continue
        cells.add(i)
        fixedRows.push({ class_name: cls, subject: label, teacher_id: null, day: days[d], period, locked: false, fixed: true })
      }
    }
  }

  // ── Teacher unavailability ──
  const unavail = new Map()
  for (const [tid, tokens] of Object.entries(input.unavailable || {})) {
    const id = Number(tid)
    if (!teachersById.has(id)) continue
    const set = new Set()
    for (const tok of tokens || []) {
      const [dRaw, pRaw] = String(tok).split(':')
      const ds = dRaw === '*' ? days.map((_, i) => i) : dayIdx.has(dRaw) ? [dayIdx.get(dRaw)] : []
      const ps = pRaw === '*' || pRaw == null ? Array.from({ length: P }, (_, i) => i) : [int(pRaw) - 1].filter((p) => p >= 0 && p < P)
      for (const d of ds) for (const p of ps) set.add(d * P + p)
    }
    if (set.size) unavail.set(id, set)
  }

  // ── Lessons each class needs ──
  const req = new Map(classes.map((cls) => [cls, lessonsForClass(cls, subjects, input.levelLessons)]))
  const levelProblems = new Map()
  for (const cls of classes) {
    const need = req.get(cls).reduce((n, s) => n + s.lessons, 0)
    const fixedN = (fixedCells.get(cls) || new Set()).size
    if (need + fixedN > S) {
      const lv = classLevel(cls)
      if (!levelProblems.has(lv)) {
        levelProblems.set(lv, `${lv}: needs ${need} lessons${fixedN ? ` + ${fixedN} fixed periods` : ''} a week but there are only ${S} slots (${D} days × ${P} periods). Reduce lessons for ${lv} or add periods.`)
      }
    }
    if (need === 0) warnings.push(`${cls} has no lessons set.`)
  }
  errors.push(...levelProblems.values())

  // ── Locked lessons ──
  const locked = []
  const lockedClassCell = new Set()
  const lockedTeacherCell = new Set()
  const lockedCount = new Map()
  const lockedTeacher = new Map()
  const lockedCells = new Map()
  for (const l of input.locked || []) {
    const cls = String(l.class_name)
    const d = dayIdx.get(l.day)
    const p = int(l.period) - 1
    const t = l.teacher_id == null ? null : Number(l.teacher_id)
    const subj = subjectByNorm.get(norm(l.subject)) || String(l.subject)
    const what = `${cls} ${subj} (${l.day} P${l.period})`
    if (!classSet.has(cls) || d == null || p < 0 || p >= P) { warnings.push(`Locked lesson ${what} no longer fits the school's classes or bell schedule. Dropped.`); continue }
    const i = d * P + p
    if (fixedCells.get(cls)?.has(i)) { warnings.push(`Locked lesson ${what} clashes with a fixed activity. Dropped.`); continue }
    if (lockedClassCell.has(`${cls}|${i}`) || (t != null && lockedTeacherCell.has(`${t}|${i}`))) { warnings.push(`Locked lesson ${what} clashes with another locked lesson. Dropped.`); continue }
    if (t != null && !teachersById.has(t)) { warnings.push(`Locked lesson ${what}: the teacher has left. Dropped.`); continue }
    if (t != null && unavail.get(t)?.has(i)) warnings.push(`Locked lesson ${what} is when ${tName(t)} is marked unavailable. Kept because it is locked.`)
    lockedClassCell.add(`${cls}|${i}`)
    if (t != null) lockedTeacherCell.add(`${t}|${i}`)
    const key = `${cls}\u0000${subj}`
    lockedCount.set(key, (lockedCount.get(key) || 0) + 1)
    if (t != null && !lockedTeacher.has(key)) lockedTeacher.set(key, t)
    if (!lockedCells.has(key)) lockedCells.set(key, [])
    lockedCells.get(key).push(i)
    locked.push({ cls, subject: subj, t, d, p, len: 1, locked: true, key })
  }

  // ── Who teaches what ──
  const load = new Map()
  const addLoad = (id, n) => load.set(id, (load.get(id) || 0) + n)
  const lowerGrades = {}
  for (const [cls, tid] of Object.entries(input.lowerGrades || {})) {
    if (!classSet.has(cls)) { warnings.push(`Lower grade "${cls}" is not a class any more. Ignored.`); continue }
    if (!teachersById.has(Number(tid))) { errors.push(`Lower grade "${cls}": its class teacher is not on this school's staff.`); continue }
    lowerGrades[cls] = Number(tid)
  }
  const pairs = []
  for (const cls of classes) for (const s of req.get(cls)) pairs.push({ cls, subject: s.name, n: s.lessons, key: `${cls}\u0000${s.name}`, t: null })
  const assign = input.assignments || {}
  const qualified = new Map(subjects.map((s) => [s.name, teachers.filter((t) => (t.subjects || []).some((x) => norm(x) === norm(s.name)))]))
  const auto = []
  for (const pr of pairs) {
    const manual = assign[`${pr.cls}|${pr.subject}`]
    if (manual != null && manual !== '' && teachersById.has(Number(manual))) pr.t = Number(manual)
    else if (manual != null && manual !== '') warnings.push(`${pr.cls} ${pr.subject}: the chosen teacher has left; picking another.`)
    if (pr.t == null && lowerGrades[pr.cls] != null) pr.t = lowerGrades[pr.cls]
    if (pr.t == null && lockedTeacher.has(pr.key)) pr.t = lockedTeacher.get(pr.key)
    if (pr.t != null) addLoad(pr.t, pr.n)
    else auto.push(pr)
  }
  const noTeacher = new Map()
  for (const pr of auto) if (!(qualified.get(pr.subject) || []).length) noTeacher.set(pr.subject, (noTeacher.get(pr.subject) || 0) + 1)
  for (const [subject, count] of noTeacher) {
    errors.push(`No teacher teaches "${subject}" (needed by ${count} class${count === 1 ? '' : 'es'}). Teachers choose their subjects on their Timetable screen, or assign one under Teachers.`)
  }
  if (errors.length) return { lessons: [], unplaced: [], errors, warnings, attempts: 0, quality: null }

  auto.sort((a, b) => qualified.get(a.subject).length - qualified.get(b.subject).length || b.n - a.n)
  for (const pr of auto) {
    let best = null
    let bestScore = Infinity
    for (const t of qualified.get(pr.subject)) {
      const id = Number(t.id)
      const l = load.get(id) || 0
      const cap = Math.max(1, weeklyCap(id) - (unavail.get(id)?.size || 0))
      const score = (l + pr.n > cap ? 1000 : 0) + l / cap
      if (score < bestScore) { bestScore = score; best = id }
    }
    pr.t = best
    addLoad(best, pr.n)
  }
  for (const [id, l] of load) {
    const cap = Math.min(weeklyCap(id), S - (unavail.get(id)?.size || 0))
    if (l > cap) warnings.push(`${tName(id)} has ${l} lessons a week but can teach at most ${cap} (max per day and availability). Some lessons may not fit.`)
  }

  // ── Lesson units ──
  const doubles = input.doubles || {}
  const keyOcc = new Map()
  const units = []
  const morningSet = new Set((prefs.morning_subjects || []).map(norm))
  let doubleImpossible = P < 2
  if (!doubleImpossible) {
    doubleImpossible = true
    for (let p = 0; p + 1 < P; p++) if (!new Set((input.breaksAfter || []).map(Number)).has(p + 1)) doubleImpossible = false
  }
  for (const pr of pairs) {
    const wantD = Math.min(Math.max(0, int(doubles[pr.subject])), Math.floor(pr.n / 2))
    if (wantD && doubleImpossible) warnings.push(`Double periods for ${pr.subject} can't fit: no two periods sit together without a break.`)
    const dbl = doubleImpossible ? 0 : wantD
    const lc = lockedCount.get(pr.key) || 0
    let lockedDoubles = 0
    const cells = (lockedCells.get(pr.key) || []).slice().sort((a, b) => a - b)
    for (let k = 0; k + 1 < cells.length; k++) {
      if (cells[k + 1] === cells[k] + 1 && Math.floor(cells[k] / P) === Math.floor(cells[k + 1] / P)) { lockedDoubles++; k++ }
    }
    if (lc > pr.n) warnings.push(`${pr.cls} ${pr.subject}: ${lc} lessons are locked but only ${pr.n} are needed a week.`)
    const n = Math.max(0, pr.n - lc)
    const dLeft = Math.min(Math.max(0, dbl - lockedDoubles), Math.floor(n / 2))
    const singles = n - 2 * dLeft
    keyOcc.set(pr.key, Math.max(1, pr.n - dbl))
    const base = { cls: pr.cls, subject: pr.subject, t: pr.t, key: pr.key, morning: morningSet.has(norm(pr.subject)), room: roomOf.has(norm(pr.subject)) ? roomOf.get(norm(pr.subject)) : -1 }
    for (let i = 0; i < dLeft; i++) units.push({ ...base, len: 2 })
    for (let i = 0; i < singles; i++) units.push({ ...base, len: 1 })
  }
  rooms.forEach((rm, i) => {
    const need = units.filter((u) => u.room === i).reduce((n, u) => n + u.len, 0) + locked.filter((l) => roomOf.get(norm(l.subject)) === i).length
    const have = rm.count * S
    if (need > have) warnings.push(`${rm.name}: ${need} lessons a week need it but ${rm.count} room${rm.count === 1 ? '' : 's'} × ${S} slots = ${have}. Add a ${rm.name.toLowerCase()} or reduce those lessons.`)
  })
  for (const l of locked) {
    if (!keyOcc.has(l.key)) keyOcc.set(l.key, lockedCount.get(l.key) || 1)
    l.morning = morningSet.has(norm(l.subject))
    l.room = roomOf.has(norm(l.subject)) ? roomOf.get(norm(l.subject)) : -1
  }

  const ctx = {
    D, P, S, classes, breaksAfter: new Set((input.breaksAfter || []).map(Number)), maxDay, rooms, unavail, fixedCells, keyOcc,
    teacherIds: teachers.map((t) => Number(t.id)),
    morningUntil: morningSet.size ? Math.max(0, Math.min(P, int(prefs.morning_until))) : 0,
    maxCons: Math.max(0, int(prefs.max_consecutive)),
  }

  // ── Search ──
  const budget = Math.max(200, int(input.timeBudgetMs, 6000))
  const start = Date.now()
  const greedyEnd = start + budget * 0.35
  const end = start + budget
  const maxAttempts = int(input.maxAttempts, 80)
  const yieldFn = input.yieldFn
  const progress = (f) => { try { input.onProgress && input.onProgress(Math.min(1, f)) } catch { /* ignore */ } }
  let lastYield = Date.now()
  const maybeYield = async () => {
    if (yieldFn && Date.now() - lastYield > 40) { await yieldFn(); lastYield = Date.now() }
  }

  const ratio = (t) => (t == null ? 0 : (load.get(t) || 0) / Math.max(1, weeklyCap(t) - (unavail.get(t)?.size || 0)))
  let best = null
  let attempts = 0
  for (let a = 0; a < maxAttempts; a++) {
    attempts++
    const r = rng(int(input.seed, 12345) + a * 7919)
    const noise = a === 0 ? 0.3 : 4
    const board = new Board(ctx)
    for (const l of locked) board.put({ ...l })
    const order = units
      .map((u) => ({ u, k: -(u.len === 2 ? 100 : 0) - (u.room >= 0 ? 5 : 0) - ratio(u.t) * 10 - (keyOcc.get(u.key) || 0) * 0.1 + r() * noise * 0.1 }))
      .sort((x, y) => x.k - y.k)
      .map((x) => x.u)
    const failed = []
    for (const u of order) {
      const slot = board.bestSlot(u, r, noise) || board.repair(u, r)
      if (slot) board.put({ ...u, d: slot.d, p: slot.p, locked: false })
      else failed.push(u)
    }
    if (!best || failed.length < best.failed.length) best = { board, failed, r }
    progress(((Date.now() - start) / budget) * 0.5)
    await maybeYield()
    if (best.failed.length === 0 || Date.now() > greedyEnd) break
  }

  // Simulated annealing on the best board.
  const board = best.board
  let failed = best.failed.slice()
  const r = rng(int(input.seed, 12345) ^ 0x5bd1e995)
  let list = [...board.placed].filter((l) => !l.locked)
  let cost = board.cost()
  const snap = () => ({ pos: list.map((l) => [l, l.d, l.p]), failed: failed.slice(), cost, nFailed: failed.length })
  let bestSnap = snap()
  const T0 = 10
  let T = T0
  const saStart = Date.now()
  let it = 0
  while (list.length) {
    if ((it & 255) === 0) {
      const now = Date.now()
      if (now >= end) break
      const frac = (now - saStart) / Math.max(1, end - saStart)
      T = T0 * (1 - frac) + 0.05
      if (failed.length < bestSnap.nFailed || (failed.length === bestSnap.nFailed && cost < bestSnap.cost - 1e-6)) bestSnap = snap()
      if ((it & 4095) === 0) cost = board.cost()
      progress(0.5 + frac * 0.5)
      await maybeYield()
    }
    it++
    if (failed.length && it % 512 === 0) {
      for (let k = failed.length - 1; k >= 0; k--) {
        const s = board.bestSlot(failed[k], r, 0)
        if (s) {
          const l = { ...failed[k], d: s.d, p: s.p, locked: false }
          board.put(l); list.push(l); failed.splice(k, 1)
        }
      }
      cost = board.cost()
    }
    const l = list[(r() * list.length) | 0]
    if (r() < 0.6 || l.len === 2) {
      const d = (r() * D) | 0
      const p = (r() * P) | 0
      if (d === l.d && p === l.p) continue
      const d1 = l.d
      const p1 = l.p
      const before = board.localCost([l], [d1, d])
      board.take(l)
      if (!board.fits(l, d, p)) { board.put(l); continue }
      l.d = d; l.p = p
      board.put(l)
      const delta = board.localCost([l], [d1, d]) - before
      if (delta <= 0 || r() < Math.exp(-delta / T)) cost += delta
      else { board.take(l); l.d = d1; l.p = p1; board.put(l) }
    } else {
      const m = board.classAt.get(l.cls)[(r() * S) | 0]
      if (!isLesson(m) || m === l || m.locked || m.len !== 1) continue
      if (m.t === l.t && m.subject === l.subject) continue
      const a = { d: l.d, p: l.p }
      const b = { d: m.d, p: m.p }
      const before = board.localCost([l, m], [a.d, b.d])
      board.take(l); board.take(m)
      let ok = false
      if (board.fits(l, b.d, b.p)) {
        l.d = b.d; l.p = b.p; board.put(l)
        if (board.fits(m, a.d, a.p)) { m.d = a.d; m.p = a.p; board.put(m); ok = true }
        else { board.take(l) }
      }
      if (!ok) { l.d = a.d; l.p = a.p; m.d = b.d; m.p = b.p; board.put(l); board.put(m); continue }
      const delta = board.localCost([l, m], [a.d, b.d]) - before
      if (delta <= 0 || r() < Math.exp(-delta / T)) cost += delta
      else {
        board.take(l); board.take(m)
        l.d = a.d; l.p = a.p; m.d = b.d; m.p = b.p
        board.put(l); board.put(m)
      }
    }
  }
  cost = board.cost()
  if (bestSnap.nFailed < failed.length || (bestSnap.nFailed === failed.length && bestSnap.cost < cost - 1e-6)) {
    for (const x of list) board.take(x)
    for (const [x, d, p] of bestSnap.pos) { x.d = d; x.p = p; board.put(x) }
    failed = bestSnap.failed
    list = bestSnap.pos.map(([x]) => x)
    cost = board.cost()
  }
  progress(1)

  // ── Output ──
  const lessons = []
  for (const l of board.placed) {
    for (let k = 0; k < l.len; k++) {
      lessons.push({ class_name: l.cls, subject: l.subject, teacher_id: l.t, day: days[l.d], period: l.p + k + 1, locked: !!l.locked })
    }
  }
  lessons.push(...fixedRows)

  const grouped = new Map()
  for (const u of failed) {
    const g = grouped.get(u.key)
    if (g) { g.missing += u.len; continue }
    const over = (load.get(u.t) || 0) > Math.min(weeklyCap(u.t), S - (unavail.get(u.t)?.size || 0))
    let reason = over ? `${tName(u.t)} has more lessons than their max per day and availability allow`
      : `No slot where both ${u.cls} and ${tName(u.t)} are free`
    if (u.len === 2) reason = `No free double period (two periods together, not across a break) for ${u.cls} and ${tName(u.t)}`
    if (u.room >= 0) reason += ` (or the ${rooms[u.room].name} is full)`
    grouped.set(u.key, { class_name: u.cls, subject: u.subject, teacher_id: u.t, teacher_name: teachersById.get(u.t)?.name || null, missing: u.len, reason })
  }

  // Quality summary for the screen.
  let repeats = 0
  for (const [k, arr] of board.sess) {
    const allowed = Math.ceil((keyOcc.get(k) || 1) / D)
    for (const c of arr) if (c > allowed) repeats += c - allowed
  }
  let longRuns = 0
  if (ctx.maxCons > 0) {
    for (const t of ctx.teacherIds) {
      const ta = board.teacherAt.get(t)
      for (let d = 0; d < D; d++) {
        let run = 0
        let flagged = false
        for (let p = 0; p < P; p++) {
          if (isLesson(ta[d * P + p])) { run++; if (run > ctx.maxCons && !flagged) { longRuns++; flagged = true } } else run = 0
        }
      }
    }
  }
  let late = 0
  for (const l of board.placed) if (board.lPen(l) > 0) late++
  const assignments = pairs.map((pr) => ({ class_name: pr.cls, subject: pr.subject, teacher_id: pr.t, lessons: pr.n }))

  return {
    lessons,
    unplaced: [...grouped.values()],
    errors,
    warnings,
    attempts,
    assignments,
    quality: {
      score: Math.round(cost),
      same_subject_overload: repeats,
      long_runs: longRuns,
      morning_misses: late,
      iterations: it,
      ms: Date.now() - start,
    },
  }
}
