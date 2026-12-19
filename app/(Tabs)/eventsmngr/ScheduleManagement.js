// Timetable studio.
//   View      class / teacher grids; tap a lesson, then an empty slot (move) or
//             another lesson of the class (swap). Moved lessons are locked so
//             regeneration keeps them. Print a class or teacher timetable.
//   Settings  bell schedule, lessons per week (school default + per level),
//             double periods, fixed activities, rooms (labs), preferences,
//             lower grades. Generate runs ON THIS DEVICE (no server CPU cap),
//             shows a preview with quality numbers, and only saves on "Save".
//   Teachers  when each teacher is unavailable, and who teaches what.
//   Cover     arrange substitutes for an absent teacher; teachers see theirs.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../../utils/schoolFilter';
import { computePeriodTimes, loadTimetableSettings, normalizeSettings } from '../../../utils/bellSchedule';
import Screen from '../../../components/layout/Screen';
import { useColors, radius, space } from '../../../constants/theme';
import { type } from '../../../constants/typography';
import { Badge, Button, Card, Chips, ErrorBanner, Field, InfoBanner, Muted, PageSkeleton, SectionTitle, StatTile } from '../../../components/ui/kit';
import { LabeledChips, Sheet } from '../../../components/finance/ui';
import { printHtml } from '../../../components/finance/docs';
import { MultiChips, Segments } from '../../../components/school/ui';
import { useStaffTools } from '../../../components/school/lib';
import { WEEK, classLevel, generateTimetable, lessonsForClass } from '../../../supabase/functions/_shared/timetable';

const ask = (title, msg, ok = 'OK') => new Promise((resolve) => {
  if (Platform.OS === 'web') { resolve(window.confirm(`${title}\n\n${msg}`)); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel', onPress: () => resolve(false) }, { text: ok, onPress: () => resolve(true) }]);
});
const say = (title, msg) => (Platform.OS === 'web' ? window.alert(`${title}\n\n${msg}`) : Alert.alert(title, msg));
const digits = (v) => String(v ?? '').replace(/[^0-9]/g, '');
const sortNum = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const todayKE = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const hue = (str) => { let h = 0; for (let i = 0; i < str.length; i++) h = str.charCodeAt(i) + ((h << 5) - h); return Math.abs(h) % 360; };
const BUDGETS = [{ value: 3000, label: 'Quick (3 s)' }, { value: 10000, label: 'Thorough (10 s)' }, { value: 25000, label: 'Best (25 s)' }];

async function loadAll(schoolId) {
  const classes = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('students').select('class').eq('school_id', schoolId).not('class', 'is', null).order('class').range(from, from + 999);
    if (error) throw error;
    (data || []).forEach((r) => { if (String(r.class).trim()) classes.add(String(r.class).trim()); });
    if (!data || data.length < 1000) break;
  }
  const [t, s, tt, settings] = await Promise.all([
    supabase.from('teachers').select('id, name, tsc_number, subjects, max_lessons_per_day').eq('school_id', schoolId).order('name'),
    supabase.from('subjects').select('subject_name, lessons_per_week').order('subject_name'),
    supabase.from('timetable').select('*').eq('school_id', schoolId),
    loadTimetableSettings(supabase, schoolId),
  ]);
  if (t.error) throw t.error;
  if (s.error) throw s.error;
  if (tt.error) throw tt.error;
  return { classes: [...classes].sort(sortNum), teachers: t.data || [], subjectRows: s.data || [], timetable: tt.data || [], settings };
}

export default function ScheduleManagement({ navigation }) {
  const c = useColors();
  const tools = useStaffTools();
  const [tab, setTab] = useState('view');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [schoolId, setSchoolId] = useState(null);

  const reload = useCallback(async () => {
    try {
      const id = schoolId || (await getCurrentUserSchoolId());
      setSchoolId(id);
      if (!id) throw new Error('No school found for this account.');
      setData(await loadAll(id));
      setErr('');
    } catch (e) { setErr(e.message || String(e)); }
  }, [schoolId]);
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const canEdit = !!tools?.can_manage_timetable;
  return (
    <Screen maxWidth={1200} background={c.bg} topColor={c.card} keyboard>
      <View style={[styles.header, { backgroundColor: c.card, borderColor: c.border }]}>
        <Pressable onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Back" style={{ padding: 6 }}>
          <Icon name="arrow-left" size={22} color={c.text} />
        </Pressable>
        <Text style={[type.heading, { color: c.text, marginLeft: 8, flex: 1 }]}>Timetable</Text>
      </View>
      <View style={{ paddingHorizontal: space.md }}>
        <Segments value={tab} onChange={setTab} options={[
          { value: 'view', label: 'View', icon: 'table' }, { value: 'settings', label: 'Settings & generate', icon: 'cog-outline' },
          { value: 'teachers', label: 'Teachers', icon: 'account-clock-outline' }, { value: 'cover', label: 'Cover', icon: 'account-switch-outline' }]} />
      </View>
      <ErrorBanner message={err} onRetry={reload} style={{ margin: space.md }} />
      {!data ? <PageSkeleton /> : (
        <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: 80 }} keyboardShouldPersistTaps="handled">
          {tab === 'view' && <ViewTab data={data} canEdit={canEdit} onChanged={reload} />}
          {tab === 'settings' && <SettingsTab data={data} schoolId={schoolId} onSaved={() => { reload(); setTab('view'); }} />}
          {tab === 'teachers' && <TeachersTab data={data} schoolId={schoolId} onSaved={reload} />}
          {tab === 'cover' && <CoverTab data={data} tools={tools} canEdit={canEdit} />}
        </ScrollView>
      )}
    </Screen>
  );
}

// ── View ─────────────────────────────────────────────────────────────────────────────────
function ViewTab({ data, canEdit, onChanged }) {
  const c = useColors();
  const { classes, teachers, timetable, settings } = data;
  const [mode, setMode] = useState('class');
  const [cls, setCls] = useState(classes[0] || '');
  const [tid, setTid] = useState(teachers[0] ? String(teachers[0].id) : '');
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const tName = useMemo(() => Object.fromEntries(teachers.map((t) => [String(t.id), t.name])), [teachers]);
  const days = settings.days;
  const P = Math.max(settings.periods_per_day, ...timetable.map((l) => Number(l.period) || 0));
  const times = useMemo(() => computePeriodTimes(settings, P), [settings, P]);
  const breakAfter = new Map(settings.breaks.map((b) => [b.after_period, b.label]));
  const rows = useMemo(() => timetable.filter((l) => (mode === 'class' ? l.class_name === cls : String(l.teacher_id) === tid)), [timetable, mode, cls, tid]);
  const at = useMemo(() => { const m = {}; rows.forEach((l) => { m[`${l.day}|${l.period}`] = l; }); return m; }, [rows]);
  const load = rows.filter((l) => l.teacher_id != null).length;

  const tap = async (day, period, lesson) => {
    if (!canEdit || mode !== 'class') return;
    if (!sel) { if (lesson && lesson.teacher_id != null) setSel(lesson); return; }
    if (lesson && lesson.id === sel.id) { setSel(null); return; }
    setBusy(true);
    try {
      if (!lesson) await rpc('timetable_move', { p_id: String(sel.id), p_day: day, p_period: period });
      else if (lesson.teacher_id == null) throw new Error('That slot is a fixed activity.');
      else await rpc('timetable_swap', { p_a: String(sel.id), p_b: String(lesson.id) });
      setSel(null);
      await onChanged();
    } catch (e) { say('Can\'t do that', e.message); }
    setBusy(false);
  };
  const lockAll = async (locked) => {
    const ids = rows.filter((l) => l.teacher_id != null).map((l) => String(l.id));
    try { await rpc('timetable_lock', { p_ids: ids, p_locked: locked }); await onChanged(); } catch (e) { say('Error', e.message); }
  };
  const toggleLock = async (l) => {
    try { await rpc('timetable_lock', { p_ids: [String(l.id)], p_locked: !l.locked }); await onChanged(); } catch (e) { say('Error', e.message); }
  };
  const print = async () => {
    const title = mode === 'class' ? cls : tName[tid];
    const head = `<tr><th></th>${Array.from({ length: P }, (_, i) => `<th>P${i + 1}<br/><small>${times[i + 1]?.start || ''}</small></th>`).join('')}</tr>`;
    const body = days.map((d) => `<tr><th>${d}</th>${Array.from({ length: P }, (_, i) => {
      const l = at[`${d}|${i + 1}`];
      return `<td>${l ? `<b>${l.subject}</b><br/><small>${mode === 'class' ? (tName[String(l.teacher_id)] || '') : l.class_name}</small>` : ''}</td>`;
    }).join('')}</tr>`).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Arial;padding:20px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px;text-align:center;font-size:11px}th{background:#eef}</style></head>
      <body><h2>Timetable: ${title}</h2><table>${head}${body}</table><p style="font-size:10px;color:#666">Printed ${new Date().toLocaleString('en-KE')}</p></body></html>`;
    try { await printHtml(html, `timetable-${title}`); } catch (e) { say('Could not print', e.message); }
  };

  if (!timetable.length) return <InfoBanner message="No timetable yet. Open Settings & generate." />;
  return (
    <View>
      <Chips value={mode} onChange={(v) => { setMode(v); setSel(null); }} options={[{ value: 'class', label: 'By class' }, { value: 'teacher', label: 'By teacher' }]} />
      <View style={[styles.pickerBox, { borderColor: c.border, backgroundColor: c.card }]}>
        {mode === 'class' ? (
          <Picker selectedValue={cls} onValueChange={(v) => { setCls(v); setSel(null); }} style={{ color: c.text }}>
            {classes.map((k) => <Picker.Item key={k} label={k} value={k} />)}
          </Picker>
        ) : (
          <Picker selectedValue={tid} onValueChange={(v) => setTid(String(v))} style={{ color: c.text }}>
            {teachers.map((t) => <Picker.Item key={t.id} label={t.name} value={String(t.id)} />)}
          </Picker>
        )}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space.sm }}>
        <Button small tone="secondary" icon="printer-outline" label="Print / PDF" onPress={print} />
        {canEdit && mode === 'class' && <Button small tone="secondary" icon="lock-outline" label="Lock class" onPress={() => lockAll(true)} />}
        {canEdit && mode === 'class' && <Button small tone="ghost" icon="lock-open-outline" label="Unlock class" onPress={() => lockAll(false)} />}
        {mode === 'teacher' && <Badge tone="info" label={`${load} lessons a week`} />}
      </View>
      {canEdit && mode === 'class' && (
        <Muted style={{ marginBottom: space.sm }}>
          {sel ? `Moving ${sel.subject} (${sel.day} P${sel.period}): tap an empty slot to move it, or another lesson to swap. Tap it again to cancel.`
            : 'Tap a lesson to move or swap it. Long-press to lock / unlock. Locked lessons stay put when you regenerate.'}
        </Muted>
      )}
      <ScrollView horizontal>
        <View>
          <View style={styles.gRow}>
            <View style={[styles.gDay, { backgroundColor: c.cardAlt || c.card }]} />
            {Array.from({ length: P }, (_, i) => (
              <View key={i} style={[styles.gHead, { backgroundColor: c.cardAlt || c.card, marginRight: breakAfter.has(i + 1) ? 10 : 3 }]}>
                <Text style={[type.caption, { color: c.text, fontWeight: '700' }]}>P{i + 1}</Text>
                <Text style={[type.caption, { color: c.muted, fontSize: 10 }]}>{times[i + 1]?.start}</Text>
              </View>
            ))}
          </View>
          {days.map((d) => (
            <View key={d} style={styles.gRow}>
              <View style={[styles.gDay, { backgroundColor: c.cardAlt || c.card }]}><Text style={[type.label, { color: c.text }]}>{d.slice(0, 3)}</Text></View>
              {Array.from({ length: P }, (_, i) => {
                const l = at[`${d}|${i + 1}`];
                const fixed = l && l.teacher_id == null;
                const selected = sel && l && sel.id === l.id;
                const h = l ? hue(l.subject) : 0;
                return (
                  <Pressable key={i} disabled={busy} onPress={() => tap(d, i + 1, l)} onLongPress={() => canEdit && l && !fixed && toggleLock(l)}
                    accessibilityLabel={l ? `${d} period ${i + 1}: ${l.subject}` : `${d} period ${i + 1}: free`}
                    style={[styles.gCell, { marginRight: breakAfter.has(i + 1) ? 10 : 3, borderColor: selected ? c.primary : c.border, borderWidth: selected ? 2 : 1,
                      backgroundColor: !l ? 'transparent' : fixed ? (c.cardAlt || '#eee') : `hsla(${h}, 70%, 50%, 0.16)` }]}>
                    {l ? (
                      <>
                        <Text style={[type.caption, { color: c.text, fontWeight: '700' }]} numberOfLines={1}>{l.subject}</Text>
                        {!fixed && <Text style={[type.caption, { color: c.muted, fontSize: 10 }]} numberOfLines={1}>
                          {mode === 'class' ? (tName[String(l.teacher_id)] || '').split(' ')[0] : l.class_name}</Text>}
                        {l.locked && <Icon name="lock" size={10} color={c.muted} style={{ position: 'absolute', top: 2, right: 2 }} />}
                      </>
                    ) : <Text style={[type.caption, { color: c.muted }]}>{sel ? '＋' : ''}</Text>}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(/Could not find the function|PGRST202/.test(error.message) ? 'Run the timetable update (migration 20261218000002) first.' : error.message);
  return data;
}

// ── Settings & generate ────────────────────────────────────────────────────────────────────
function SettingsTab({ data, schoolId, onSaved }) {
  const c = useColors();
  const { classes, teachers, subjectRows, settings: saved } = data;
  const subjectNames = subjectRows.map((s) => s.subject_name);
  const levels = useMemo(() => [...new Set(classes.map(classLevel))].sort(sortNum), [classes]);
  const [days, setDays] = useState(saved.days);
  const [periods, setPeriods] = useState(String(saved.periods_per_day));
  const [lessonMin, setLessonMin] = useState(String(saved.lesson_minutes));
  const [change, setChange] = useState(String(saved.changeover_minutes));
  const [start, setStart] = useState(saved.start_time);
  const [breaks, setBreaks] = useState(saved.breaks);
  const [nb, setNb] = useState({ label: '', after: '', minutes: '20' });
  const [defaults, setDefaults] = useState(() => Object.fromEntries(subjectRows.map((r) => [r.subject_name, String(saved.subject_lessons[r.subject_name] ?? r.lessons_per_week ?? 0)])));
  const [levelLessons, setLevelLessons] = useState(saved.level_lessons || {});
  const [level, setLevel] = useState('');
  const [doubles, setDoubles] = useState(saved.doubles || {});
  const [fixed, setFixed] = useState(saved.fixed_slots || []);
  const [nf, setNf] = useState({ label: '', day: '', period: '1', levels: [] });
  const [rooms, setRooms] = useState(saved.rooms || []);
  const [nr, setNr] = useState({ name: '', count: '1', subjects: [] });
  const [prefs, setPrefs] = useState({ morning_subjects: [], morning_until: 4, max_consecutive: 0, ...(saved.preferences || {}) });
  const [lower, setLower] = useState(saved.lower_grades || {});
  const [budget, setBudget] = useState(10000);
  const [keepLocked, setKeepLocked] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [seed, setSeed] = useState(12345);

  const draft = useMemo(() => normalizeSettings({ days, periods_per_day: periods, lesson_minutes: lessonMin, changeover_minutes: change, start_time: start, breaks }),
    [days, periods, lessonMin, change, start, breaks]);
  const slots = draft.days.length * draft.periods_per_day;
  const subjList = useMemo(() => subjectNames.map((n) => ({ name: n, lessons: parseInt(defaults[n], 10) || 0 })), [subjectNames, defaults]);
  const fixedFor = (lv) => fixed.reduce((n, f) => n + ((!f.levels?.length || f.levels.includes(lv)) ? (f.day ? 1 : draft.days.length) : 0), 0);
  const usedFor = (lv) => lessonsForClass(`${lv}`, subjList, levelLessons).reduce((n, s) => n + s.lessons, 0);

  const config = () => ({
    days: draft.days, periods_per_day: draft.periods_per_day, start_time: draft.start_time, lesson_minutes: draft.lesson_minutes,
    changeover_minutes: draft.changeover_minutes, breaks: draft.breaks,
    subject_lessons: Object.fromEntries(subjList.map((s) => [s.name, s.lessons])),
    lower_grades: Object.fromEntries(Object.entries(lower).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, Number(v)])),
    level_lessons: levelLessons, doubles, fixed_slots: fixed, rooms,
    preferences: { ...prefs, morning_until: Number(prefs.morning_until) || 0, max_consecutive: Number(prefs.max_consecutive) || 0 },
    teacher_unavailable: saved.teacher_unavailable || {}, assignments: saved.assignments || {},
  });

  const validate = () => {
    const p = draft.periods_per_day;
    if (!draft.days.length) return 'Choose the school days.';
    if (p < 1 || p > 14) return 'Periods per day must be 1–14.';
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(start)) return 'Start time must be HH:MM.';
    const late = breaks.find((b) => b.after_period >= p);
    if (late) return `"${late.label}" comes after period ${late.after_period}, but there are only ${p} periods.`;
    const blank = Object.keys(lower).find((k) => !lower[k]);
    if (blank) return `Choose a class teacher for ${blank}, or untick it.`;
    return null;
  };

  const run = async (nextSeed = seed) => {
    const problem = validate();
    if (problem) { say('Check settings', problem); return; }
    setRunning(true); setProgress(0); setResult(null);
    try {
      let locked = [];
      if (keepLocked) {
        const { data: lk } = await supabase.from('timetable').select('class_name, subject, teacher_id, day, period').eq('school_id', schoolId).eq('locked', true);
        locked = lk || [];
      }
      const cfg = config();
      const res = await generateTimetable({
        classes, days: cfg.days, periodsPerDay: cfg.periods_per_day, breaksAfter: cfg.breaks.map((b) => b.after_period),
        subjects: subjList, levelLessons: cfg.level_lessons, teachers, lowerGrades: cfg.lower_grades, assignments: cfg.assignments,
        doubles: cfg.doubles, fixed: cfg.fixed_slots, unavailable: cfg.teacher_unavailable, rooms: cfg.rooms, locked, prefs: cfg.preferences,
        timeBudgetMs: budget, seed: nextSeed, yieldFn: () => new Promise((r) => setTimeout(r, 0)), onProgress: setProgress,
      });
      setResult({ ...res, cfg });
    } catch (e) { say('Could not generate', e.message); }
    setRunning(false);
  };

  const save = async () => {
    const missing = result.unplaced.reduce((n, u) => n + u.missing, 0);
    if (missing && !(await ask('Save with gaps?', `${missing} lesson(s) did not fit. Save the rest anyway?`, 'Save'))) return;
    if (!(await ask('Replace the timetable?', 'The current timetable is replaced for every class and teacher.', 'Replace'))) return;
    setRunning(true);
    try {
      const n = await rpc('replace_timetable', { p_lessons: result.lessons.map(({ fixed: _f, ...l }) => l), p_settings: result.cfg });
      setResult(null);
      say('Timetable saved', `${n} periods saved.`);
      onSaved();
    } catch (e) { say('Saving failed, the old timetable was kept', e.message); }
    setRunning(false);
  };

  const saveSettingsOnly = async () => {
    try {
      const cfg = config();
      const { error } = await supabase.from('timetable_settings').upsert({ school_id: schoolId, ...cfg, updated_at: new Date().toISOString() });
      if (error) throw error;
      say('Settings saved', 'They will be used next time you generate.');
    } catch (e) { say('Could not save', e.message); }
  };

  const tone = (n, cap) => (n > cap ? c.danger : c.muted);
  return (
    <View>
      <Card>
        <SectionTitle style={{ marginTop: 0 }}>Bell schedule</SectionTitle>
        <MultiChips label="School days" options={WEEK.map((d) => ({ value: d, label: d.slice(0, 3) }))} value={days}
          onChange={(v) => setDays(WEEK.filter((d) => v.includes(d)))} />
        <View style={styles.row4}>
          <Field label="Day starts" value={start} onChangeText={setStart} style={styles.f} autoCapitalize="none" />
          <Field label="Periods a day" value={periods} onChangeText={(v) => setPeriods(digits(v))} keyboardType="number-pad" style={styles.f} />
          <Field label="Lesson (min)" value={lessonMin} onChangeText={(v) => setLessonMin(digits(v))} keyboardType="number-pad" style={styles.f} />
          <Field label="Between (min)" value={change} onChangeText={(v) => setChange(digits(v))} keyboardType="number-pad" style={styles.f} />
        </View>
        {breaks.map((b, i) => (
          <View key={`${b.after_period}${i}`} style={styles.item}>
            <Text style={[type.body, { color: c.text, flex: 1 }]}>After P{b.after_period}: {b.label} ({b.minutes} min)</Text>
            <Pressable onPress={() => setBreaks(breaks.filter((_, j) => j !== i))} accessibilityLabel="Remove break"><Icon name="close" size={18} color={c.danger} /></Pressable>
          </View>
        ))}
        <View style={styles.row4}>
          <Field label="Break" value={nb.label} onChangeText={(v) => setNb({ ...nb, label: v })} style={[styles.f, { flex: 2 }]} placeholder="Tea break" />
          <Field label="After P" value={nb.after} onChangeText={(v) => setNb({ ...nb, after: digits(v) })} keyboardType="number-pad" style={styles.f} />
          <Field label="Minutes" value={nb.minutes} onChangeText={(v) => setNb({ ...nb, minutes: digits(v) })} keyboardType="number-pad" style={styles.f} />
          <Button small label="Add" style={{ alignSelf: 'center' }} onPress={() => {
            const a = Number(nb.after); const m = Number(nb.minutes);
            if (!nb.label.trim() || !(a >= 1 && a < draft.periods_per_day) || !(m >= 1 && m <= 240) || breaks.some((b) => b.after_period === a)) { say('Check the break', `Label, a period between 1 and ${draft.periods_per_day - 1} without another break, and 1–240 minutes.`); return; }
            setBreaks([...breaks, { label: nb.label.trim(), after_period: a, minutes: m }].sort((x, y) => x.after_period - y.after_period)); setNb({ label: '', after: '', minutes: '20' });
          }} />
        </View>
        <Muted>{Object.entries(computePeriodTimes(draft)).map(([p, t]) => `P${p} ${t.start}`).join(' · ')}</Muted>
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Lessons per week</SectionTitle>
        <Muted style={{ marginBottom: space.sm }}>Set the school default, then change it for any level (e.g. Form 4 gets 6 Maths, Form 1 drops an elective with 0). Blank = default.</Muted>
        <Chips value={level} onChange={setLevel} options={[{ value: '', label: 'School default' }, ...levels.map((l) => ({ value: l, label: l }))]} />
        {subjectNames.map((n) => {
          const lv = level ? (levelLessons[level] || {}) : null;
          return (
            <View key={n} style={styles.lessonRow}>
              <Text style={[type.body, { color: c.text, flex: 1 }]}>{n}</Text>
              <TextInput value={level ? String(lv[n] ?? '') : defaults[n]} placeholder={level ? defaults[n] : '0'} placeholderTextColor={c.muted} keyboardType="number-pad" maxLength={2}
                onChangeText={(v) => {
                  const d = digits(v);
                  if (!level) setDefaults({ ...defaults, [n]: d });
                  else {
                    const next = { ...(levelLessons[level] || {}) };
                    if (d === '') delete next[n]; else next[n] = Number(d);
                    setLevelLessons({ ...levelLessons, [level]: next });
                  }
                }}
                style={[styles.num, { color: c.text, borderColor: c.border }]} />
              <Text style={[type.caption, { color: c.muted, width: 64 }]}>Doubles</Text>
              <TextInput value={String(doubles[n] ?? '')} placeholder="0" placeholderTextColor={c.muted} keyboardType="number-pad" maxLength={1}
                onChangeText={(v) => { const d = digits(v); const next = { ...doubles }; if (!d || d === '0') delete next[n]; else next[n] = Number(d); setDoubles(next); }}
                style={[styles.num, { color: c.text, borderColor: c.border, width: 44 }]} />
            </View>
          );
        })}
        <View style={{ marginTop: space.sm }}>
          {levels.map((lv) => {
            const used = usedFor(lv) + fixedFor(lv);
            return <Text key={lv} style={[type.caption, { color: tone(used, slots) }]}>{lv}: {usedFor(lv)} lessons + {fixedFor(lv)} fixed = {used} of {slots} slots</Text>;
          })}
        </View>
        <Muted style={{ marginTop: 4 }}>Doubles: how many of the week's lessons are two periods together (e.g. Chemistry 1 = one practical double). Never placed across a break.</Muted>
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Fixed activities</SectionTitle>
        <Muted style={{ marginBottom: space.sm }}>Assembly, games, PPI, clubs… These slots are kept free for the classes chosen.</Muted>
        {fixed.map((f, i) => (
          <View key={i} style={styles.item}>
            <Text style={[type.body, { color: c.text, flex: 1 }]}>{f.label}: {f.day || 'every day'} P{f.period} · {f.levels?.length ? f.levels.join(', ') : 'all classes'}</Text>
            <Pressable onPress={() => setFixed(fixed.filter((_, j) => j !== i))} accessibilityLabel="Remove"><Icon name="close" size={18} color={c.danger} /></Pressable>
          </View>
        ))}
        <View style={styles.row4}>
          <Field label="Activity" value={nf.label} onChangeText={(v) => setNf({ ...nf, label: v })} style={[styles.f, { flex: 2 }]} placeholder="Games" />
          <Field label="Period" value={nf.period} onChangeText={(v) => setNf({ ...nf, period: digits(v) })} keyboardType="number-pad" style={styles.f} />
        </View>
        <LabeledChips label="Day" value={nf.day} onChange={(v) => setNf({ ...nf, day: v })} options={[{ value: '', label: 'Every day' }, ...draft.days.map((d) => ({ value: d, label: d.slice(0, 3) }))]} />
        <MultiChips label="Levels (none = all)" options={levels} value={nf.levels} onChange={(v) => setNf({ ...nf, levels: v })} />
        <Button small icon="plus" label="Add activity" onPress={() => {
          const p = Number(nf.period);
          if (!nf.label.trim() || !(p >= 1 && p <= draft.periods_per_day)) { say('Check the activity', `Give a name and a period between 1 and ${draft.periods_per_day}.`); return; }
          setFixed([...fixed, { label: nf.label.trim(), day: nf.day || null, period: p, levels: nf.levels.length ? nf.levels : null }]);
          setNf({ label: '', day: '', period: '1', levels: [] });
        }} />
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Rooms</SectionTitle>
        <Muted style={{ marginBottom: space.sm }}>Shared rooms such as labs or the computer room: no more lessons at once than there are rooms.</Muted>
        {rooms.map((r, i) => (
          <View key={i} style={styles.item}>
            <Text style={[type.body, { color: c.text, flex: 1 }]}>{r.name} × {r.count}: {r.subjects.join(', ')}</Text>
            <Pressable onPress={() => setRooms(rooms.filter((_, j) => j !== i))} accessibilityLabel="Remove"><Icon name="close" size={18} color={c.danger} /></Pressable>
          </View>
        ))}
        <View style={styles.row4}>
          <Field label="Room" value={nr.name} onChangeText={(v) => setNr({ ...nr, name: v })} style={[styles.f, { flex: 2 }]} placeholder="Science lab" />
          <Field label="How many" value={nr.count} onChangeText={(v) => setNr({ ...nr, count: digits(v) })} keyboardType="number-pad" style={styles.f} />
        </View>
        <MultiChips label="Subjects that need it" options={subjectNames} value={nr.subjects} onChange={(v) => setNr({ ...nr, subjects: v })} />
        <Button small icon="plus" label="Add room" onPress={() => {
          if (!nr.name.trim() || !(Number(nr.count) >= 1) || !nr.subjects.length) { say('Check the room', 'Name, how many, and at least one subject.'); return; }
          setRooms([...rooms, { name: nr.name.trim(), count: Number(nr.count), subjects: nr.subjects }]); setNr({ name: '', count: '1', subjects: [] });
        }} />
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Preferences</SectionTitle>
        <MultiChips label="Subjects best in the morning" options={subjectNames} value={prefs.morning_subjects || []} onChange={(v) => setPrefs({ ...prefs, morning_subjects: v })} />
        <View style={styles.row4}>
          <Field label="Morning ends after period" value={String(prefs.morning_until ?? '')} onChangeText={(v) => setPrefs({ ...prefs, morning_until: digits(v) })} keyboardType="number-pad" style={styles.f} />
          <Field label="Max periods in a row (teacher)" value={String(prefs.max_consecutive || '')} placeholder="No limit" onChangeText={(v) => setPrefs({ ...prefs, max_consecutive: digits(v) })} keyboardType="number-pad" style={styles.f} />
        </View>
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Lower grades</SectionTitle>
        <Muted style={{ marginBottom: space.sm }}>Classes where one class teacher teaches every subject.</Muted>
        {classes.map((k) => {
          const on = k in lower;
          return (
            <View key={k} style={styles.item}>
              <Pressable onPress={() => { const n = { ...lower }; if (on) delete n[k]; else n[k] = ''; setLower(n); }} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                <Icon name={on ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={c.primary} />
              </Pressable>
              <Text style={[type.body, { color: c.text, flex: 1, marginLeft: 8 }]}>{k}</Text>
              {on && (
                <View style={{ flex: 2 }}>
                  <Picker selectedValue={String(lower[k] ?? '')} onValueChange={(v) => setLower({ ...lower, [k]: v })} style={{ color: c.text }}>
                    <Picker.Item label="Choose class teacher" value="" />
                    {teachers.map((t) => <Picker.Item key={t.id} label={t.name} value={String(t.id)} />)}
                  </Picker>
                </View>
              )}
            </View>
          );
        })}
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Generate</SectionTitle>
        <LabeledChips label="Search time" value={budget} onChange={setBudget} options={BUDGETS} />
        <View style={[styles.item, { backgroundColor: 'transparent' }]}>
          <Switch value={keepLocked} onValueChange={setKeepLocked} />
          <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>Keep locked lessons where they are</Text>
        </View>
        {running && (
          <View style={[styles.bar, { backgroundColor: c.border }]}><View style={{ width: `${Math.round(progress * 100)}%`, height: '100%', backgroundColor: c.primary, borderRadius: 4 }} /></View>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button icon="auto-fix" label={running ? `Working… ${Math.round(progress * 100)}%` : 'Generate preview'} onPress={() => run()} loading={running} />
          <Button tone="secondary" icon="content-save-outline" label="Save settings only" onPress={saveSettingsOnly} disabled={running} />
        </View>
        <Muted style={{ marginTop: 6 }}>Runs on this device and nothing changes until you press Save on the preview.</Muted>
      </Card>

      {result && (
        <Sheet visible title={result.errors.length ? 'Can\'t build this timetable' : 'Preview'} onClose={() => setResult(null)} maxWidth={640}
          footer={!result.errors.length && <>
            <Button tone="secondary" icon="dice-multiple-outline" label="Try another arrangement" onPress={() => { const s = Math.floor(Math.random() * 1e9); setSeed(s); run(s); }} style={{ marginRight: 8 }} />
            <Button icon="content-save-outline" label="Save timetable" onPress={save} loading={running} />
          </>}>
          {result.errors.map((e, i) => <InfoBanner key={i} tone="danger" message={e} style={{ marginBottom: 6 }} />)}
          {!result.errors.length && (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
                <StatTile label="Periods placed" value={String(result.lessons.filter((l) => l.teacher_id != null).length)} icon="check-circle-outline" tone="success" />
                <StatTile label="Didn't fit" value={String(result.unplaced.reduce((n, u) => n + u.missing, 0))} icon="alert-circle-outline" tone={result.unplaced.length ? 'danger' : 'success'} />
              </View>
              <SectionTitle>Quality</SectionTitle>
              <Muted>Same subject more often than needed in a day: {result.quality.same_subject_overload}</Muted>
              {Number(result.cfg.preferences.max_consecutive) > 0 && <Muted>Teacher-days over {result.cfg.preferences.max_consecutive} periods in a row: {result.quality.long_runs}</Muted>}
              {(result.cfg.preferences.morning_subjects || []).length > 0 && <Muted>Morning subjects placed after the morning: {result.quality.morning_misses}</Muted>}
              <Muted>Score {result.quality.score} (lower is better) · {result.quality.iterations.toLocaleString()} improvements tried in {(result.quality.ms / 1000).toFixed(1)} s</Muted>
              {result.unplaced.length > 0 && <SectionTitle>Didn't fit</SectionTitle>}
              {result.unplaced.map((u, i) => <Muted key={i}>• {u.class_name} {u.subject}: {u.missing} ({u.reason})</Muted>)}
            </>
          )}
          {result.warnings.length > 0 && <SectionTitle>Notes</SectionTitle>}
          {result.warnings.map((w, i) => <Muted key={i}>• {w}</Muted>)}
        </Sheet>
      )}
    </View>
  );
}

// ── Teachers: availability and assignments ─────────────────────────────────────────────────
function TeachersTab({ data, schoolId, onSaved }) {
  const c = useColors();
  const { teachers, classes, subjectRows, settings, timetable } = data;
  const [tid, setTid] = useState(teachers[0] ? String(teachers[0].id) : '');
  const [un, setUn] = useState(settings.teacher_unavailable || {});
  const [asg, setAsg] = useState(settings.assignments || {});
  const [na, setNa] = useState({ cls: classes[0] || '', subject: subjectRows[0]?.subject_name || '', t: '' });
  const [busy, setBusy] = useState(false);
  const days = settings.days;
  const P = settings.periods_per_day;
  const mine = new Set(un[tid] || []);
  const loadOf = (id) => timetable.filter((l) => String(l.teacher_id) === String(id)).length;
  const tName = Object.fromEntries(teachers.map((t) => [String(t.id), t.name]));
  const toggle = (tok) => {
    const s = new Set(un[tid] || []);
    if (s.has(tok)) s.delete(tok); else s.add(tok);
    const next = { ...un, [tid]: [...s] };
    if (!next[tid].length) delete next[tid];
    setUn(next);
  };
  const off = (d, p) => mine.has(`${d}:*`) || mine.has(`${d}:${p}`) || mine.has(`*:${p}`);
  const save = async () => {
    setBusy(true);
    try {
      const { error } = await supabase.from('timetable_settings').upsert({ school_id: schoolId, teacher_unavailable: un, assignments: asg, updated_at: new Date().toISOString() });
      if (error) throw error;
      say('Saved', 'Used next time you generate. Cover suggestions use availability straight away.');
      onSaved();
    } catch (e) { say('Could not save', e.message); }
    setBusy(false);
  };
  const t = teachers.find((x) => String(x.id) === tid);
  return (
    <View>
      <Card>
        <SectionTitle style={{ marginTop: 0 }}>When a teacher is not available</SectionTitle>
        <View style={[styles.pickerBox, { borderColor: c.border }]}>
          <Picker selectedValue={tid} onValueChange={(v) => setTid(String(v))} style={{ color: c.text }}>
            {teachers.map((x) => <Picker.Item key={x.id} label={`${x.name}${un[x.id]?.length ? ' •' : ''}`} value={String(x.id)} />)}
          </Picker>
        </View>
        {t && <Muted style={{ marginBottom: space.sm }}>{t.name}: {loadOf(t.id)} lessons a week now · max {t.max_lessons_per_day || P} a day · teaches {(t.subjects || []).join(', ') || 'no subjects chosen'}</Muted>}
        <Muted style={{ marginBottom: 6 }}>Tap a day to block the whole day, or single periods (part-time staff, other duties).</Muted>
        <ScrollView horizontal>
          <View>
            {days.map((d) => (
              <View key={d} style={styles.gRow}>
                <Pressable onPress={() => toggle(`${d}:*`)} style={[styles.gDay, { backgroundColor: mine.has(`${d}:*`) ? c.danger : (c.cardAlt || c.card) }]}>
                  <Text style={[type.label, { color: mine.has(`${d}:*`) ? '#fff' : c.text }]}>{d.slice(0, 3)}</Text>
                </Pressable>
                {Array.from({ length: P }, (_, i) => (
                  <Pressable key={i} onPress={() => toggle(`${d}:${i + 1}`)} disabled={mine.has(`${d}:*`)}
                    style={[styles.uCell, { borderColor: c.border, backgroundColor: off(d, i + 1) ? `${c.danger}33` : 'transparent' }]}>
                    <Text style={[type.caption, { color: off(d, i + 1) ? c.danger : c.muted }]}>{off(d, i + 1) ? '✕' : `P${i + 1}`}</Text>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Who teaches what</SectionTitle>
        <Muted style={{ marginBottom: space.sm }}>Normally the generator picks a qualified teacher with the lightest load. Choose here to fix the teacher for a class and subject.</Muted>
        {Object.entries(asg).sort(([a], [b]) => sortNum(a, b)).map(([k, v]) => (
          <View key={k} style={styles.item}>
            <Text style={[type.body, { color: c.text, flex: 1 }]}>{k.replace('|', ' · ')} → {tName[String(v)] || 'teacher left'}</Text>
            <Pressable onPress={() => { const n = { ...asg }; delete n[k]; setAsg(n); }} accessibilityLabel="Remove"><Icon name="close" size={18} color={c.danger} /></Pressable>
          </View>
        ))}
        <View style={styles.row4}>
          {[['cls', classes.map((k) => [k, k])], ['subject', subjectRows.map((s) => [s.subject_name, s.subject_name])],
            ['t', [['', 'Choose teacher'], ...teachers.map((x) => [String(x.id), `${x.name}${(x.subjects || []).some((sb) => sb.toLowerCase() === na.subject.toLowerCase()) ? ' ★' : ''}`])]]]
            .map(([k, opts]) => (
              <View key={k} style={[styles.pickerBox, { flex: 1, minWidth: 150, borderColor: c.border }]}>
                <Picker selectedValue={na[k]} onValueChange={(v) => setNa({ ...na, [k]: String(v) })} style={{ color: c.text }}>
                  {opts.map(([v, l]) => <Picker.Item key={v} label={l} value={v} />)}
                </Picker>
              </View>
            ))}
        </View>
        <Button small icon="plus" label="Assign" disabled={!na.cls || !na.subject || !na.t} onPress={() => setAsg({ ...asg, [`${na.cls}|${na.subject}`]: Number(na.t) })} />
      </Card>
      <Button icon="content-save-outline" label="Save teacher settings" onPress={save} loading={busy} style={{ marginTop: space.md }} />
    </View>
  );
}

// ── Cover ──────────────────────────────────────────────────────────────────────────────────
function CoverTab({ data, tools, canEdit }) {
  const c = useColors();
  const { teachers } = data;
  const [date, setDate] = useState(todayKE());
  const [absent, setAbsent] = useState('');
  const [plan, setPlan] = useState(null);
  const [day, setDay] = useState([]);
  const [mine, setMine] = useState([]);
  const [err, setErr] = useState('');
  const [away, setAway] = useState([]);
  const [auto, setAuto] = useState('');
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const loadAway = useCallback(async () => {
    if (!valid || !canEdit) return;
    try { setAway((await rpc('leave_cover', { p_from: date, p_to: date })) || []); } catch { setAway([]); } // leave not installed yet
  }, [date, valid, canEdit]);
  useEffect(() => { loadAway(); }, [loadAway]);
  const loadDay = useCallback(async () => {
    if (!valid) return;
    try { setDay((await rpc('cover_day', { p_date: date })) || []); } catch (e) { setErr(e.message); }
  }, [date, valid]);
  const loadPlan = useCallback(async () => {
    if (!valid || !absent) { setPlan(null); return; }
    try { setPlan((await rpc('cover_plan', { p_date: date, p_teacher: Number(absent) })) || []); setErr(''); } catch (e) { setErr(e.message); }
  }, [date, absent, valid]);
  useEffect(() => { loadDay(); }, [loadDay]);
  useEffect(() => { loadPlan(); }, [loadPlan]);
  useEffect(() => { rpc('my_cover').then((r) => setMine(r || [])).catch(() => {}); }, []);
  const assign = async (l, coverId) => {
    try {
      await rpc('assign_cover', { p_date: date, p_period: l.period, p_class: l.class_name, p_absent: Number(absent), p_cover: coverId, p_note: null });
      supabase.functions.invoke('sms-send', { body: {} }).catch(() => {});
      await Promise.all([loadPlan(), loadDay(), loadAway()]);
    } catch (e) { say('Could not assign', e.message); }
  };
  const autoCover = async (t) => {
    setAuto(String(t.teacher_id));
    try {
      const r = await rpc('auto_cover', { p_date: date, p_teacher: t.teacher_id });
      supabase.functions.invoke('sms-send', { body: {} }).catch(() => {});
      await Promise.all([loadPlan(), loadDay(), loadAway()]);
      say('Cover arranged', `${r.assigned} lesson${r.assigned === 1 ? '' : 's'} given to free teachers.${r.none_free ? ` ${r.none_free} had nobody free: arrange ${r.none_free === 1 ? 'it' : 'them'} by hand.` : ''}`);
    } catch (e) { say('Could not arrange cover', e.message); }
    setAuto('');
  };
  const remove = async (id) => { try { await rpc('remove_cover', { p_id: id }); await Promise.all([loadPlan(), loadDay()]); } catch (e) { say('Error', e.message); } };
  return (
    <View>
      {mine.length > 0 && (
        <Card style={{ marginBottom: space.md, borderColor: c.warning }}>
          <SectionTitle style={{ marginTop: 0 }}>Your cover lessons</SectionTitle>
          {mine.map((m) => <Text key={m.id} style={[type.body, { color: c.text }]}>{m.date} · P{m.period} · {m.class_name} {m.subject || ''}{m.absent ? ` (for ${m.absent})` : ''}{m.note ? ` · ${m.note}` : ''}</Text>)}
        </Card>
      )}
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" style={{ maxWidth: 220 }} />
      <ErrorBanner message={err} />
      {canEdit ? (
        <Card>
          <SectionTitle style={{ marginTop: 0 }}>Arrange cover</SectionTitle>
          {away.map((t) => (
            <View key={t.teacher_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
              <Text style={[type.body, { color: c.text, flex: 1 }]}>{t.name} is on leave{t.half_day ? ` (${t.half_part || 'half day'})` : ''} · {t.uncovered ? `${t.uncovered} of ${t.lessons} lessons to cover` : t.lessons ? 'all covered' : 'no lessons'}</Text>
              <Button small tone="ghost" label="Choose" onPress={() => setAbsent(String(t.teacher_id))} />
              {t.uncovered > 0 && <Button small icon="auto-fix" label="Cover all" loading={auto === String(t.teacher_id)} disabled={!!auto} onPress={() => autoCover(t)} />}
            </View>
          ))}
          <View style={[styles.pickerBox, { borderColor: c.border }]}>
            <Picker selectedValue={absent} onValueChange={(v) => setAbsent(String(v))} style={{ color: c.text }}>
              <Picker.Item label="Who is absent?" value="" />
              {teachers.map((t) => <Picker.Item key={t.id} label={t.name} value={String(t.id)} />)}
            </Picker>
          </View>
          {plan && !plan.length && <Muted>No lessons for this teacher on that day.</Muted>}
          {(plan || []).map((l) => (
            <View key={l.id} style={[styles.coverRow, { borderColor: c.border }]}>
              <Text style={[type.bodyStrong, { color: c.text }]}>P{l.period} · {l.class_name} · {l.subject}</Text>
              {l.cover ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                  <Badge tone="success" icon="check" label={l.cover.name ? `Covered by ${l.cover.name}` : 'Supervised study'} />
                  <Button small tone="ghost" label="Change" onPress={() => remove(l.cover.id)} />
                </View>
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {l.candidates.map((t) => (
                    <Button key={t.teacher_id} small tone={t.same_subject ? 'success' : 'secondary'} onPress={() => assign(l, t.teacher_id)}
                      label={`${t.name}${t.same_subject ? ' ★' : t.teaches_class ? ' ·class' : ''} (${t.load_today})`} />
                  ))}
                  <Button small tone="ghost" label="Supervised study" onPress={() => assign(l, null)} />
                  {!l.candidates.length && <Muted>No teacher is free then.</Muted>}
                </View>
              )}
            </View>
          ))}
          <Muted style={{ marginTop: 6 }}>★ teaches the subject · class = already teaches this class · (n) lessons that day. The teacher gets a notification and an SMS.</Muted>
        </Card>
      ) : <InfoBanner message="Only the Director, Principal, Deputy or Director of Studies arrange cover." />}
      <SectionTitle>Cover on {date}</SectionTitle>
      {!day.length ? <Muted>None.</Muted> : day.map((d) => (
        <View key={d.id} style={[styles.item, { backgroundColor: c.card }]}>
          <Text style={[type.body, { color: c.text, flex: 1 }]}>P{d.period} · {d.class_name} {d.subject || ''}: {d.cover || 'supervised study'} for {d.absent || '—'}</Text>
          {canEdit && <Pressable onPress={() => remove(d.id)} accessibilityLabel="Remove"><Icon name="close" size={18} color={c.danger} /></Pressable>}
        </View>
      ))}
      {!tools?.staff && <Muted>Sign in as staff to see cover.</Muted>}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth },
  pickerBox: { borderWidth: 1, borderRadius: radius.md, marginVertical: space.sm, overflow: 'hidden' },
  gRow: { flexDirection: 'row', marginBottom: 4 },
  gDay: { width: 52, minHeight: 52, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', marginRight: 3 },
  gHead: { width: 84, minHeight: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  gCell: { width: 84, minHeight: 52, borderRadius: radius.sm, padding: 4, alignItems: 'center', justifyContent: 'center' },
  uCell: { width: 48, minHeight: 44, borderWidth: 1, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', marginRight: 3 },
  row4: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' },
  f: { flex: 1, minWidth: 110 },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 6, borderRadius: radius.sm, marginBottom: 4 },
  lessonRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  num: { width: 56, minHeight: 38, borderWidth: 1, borderRadius: radius.sm, textAlign: 'center' },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden', marginBottom: space.sm },
  coverRow: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: space.sm },
});
