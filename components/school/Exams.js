// Exams: set up an exam, teachers enter marks per class & subject, the exams
// office tracks completeness, then analyses (merit lists, subject / stream /
// teacher means, grade distribution, most improved), writes remarks, prints
// report forms and publishes results to parents (app and/or SMS).
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet } from '../finance/ui';
import { exportTable, fmtDate, loadRoster, classesOf, useLoad } from '../finance/lib';
import { meritListHtml, printHtml, reportCardsHtml } from '../finance/docs';
import { MultiChips, Segments } from './ui';
import { flushSms, rpc, sortClasses, useStaffTools } from './lib';

const KINDS = [
  { value: 'opener', label: 'Opener' }, { value: 'cat', label: 'CAT' }, { value: 'midterm', label: 'Mid-term' },
  { value: 'endterm', label: 'End-term' }, { value: 'mock', label: 'Mock' }, { value: 'assessment', label: 'CBC assessment' },
  { value: 'other', label: 'Other' },
];
const TERMS = ['Term 1', 'Term 2', 'Term 3'];
const STATUS_LABEL = { draft: 'Draft', entry: 'Marks entry open', closed: 'Entry closed', published: 'Published' };
const STATUS_TONE = { draft: 'neutral', entry: 'info', closed: 'warning', published: 'success' };
const KCSE = [
  { min: 80, grade: 'A', points: 12 }, { min: 75, grade: 'A-', points: 11 }, { min: 70, grade: 'B+', points: 10 }, { min: 65, grade: 'B', points: 9 },
  { min: 60, grade: 'B-', points: 8 }, { min: 55, grade: 'C+', points: 7 }, { min: 50, grade: 'C', points: 6 }, { min: 45, grade: 'C-', points: 5 },
  { min: 40, grade: 'D+', points: 4 }, { min: 35, grade: 'D', points: 3 }, { min: 30, grade: 'D-', points: 2 }, { min: 0, grade: 'E', points: 1 },
];
export const bandFor = (bands, pct) => (pct == null || Number.isNaN(pct) ? null
  : [...(bands || KCSE)].sort((a, b) => b.min - a.min).find((b) => pct >= Number(b.min)) || null);
const n1 = (v) => (v == null || v === '' ? '—' : Number(v).toFixed(1).replace(/\.0$/, ''));
const signed = (v) => (v == null ? '—' : `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)}`);
const ask = (title, msg, ok = 'OK') => new Promise((resolve) => {
  if (Platform.OS === 'web') { resolve(window.confirm(`${title}\n\n${msg}`)); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel', onPress: () => resolve(false) }, { text: ok, onPress: () => resolve(true) }]);
});

async function loadExam(id) {
  const { data, error } = await supabase.from('exams').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Exam not found');
  return data;
}
async function loadScales() {
  const sid = await rpc('current_school_id');
  const { data } = await supabase.from('grading_scales').select('*').eq('school_id', sid).order('is_default', { ascending: false }).order('name');
  return data || [];
}

// ── Exams list ────────────────────────────────────────────────────────────────────────────
export default function ExamsHome({ navigation }) {
  const tools = useStaffTools();
  const [edit, setEdit] = useState(null);
  const [scalesOpen, setScalesOpen] = useState(false);
  const [filter, setFilter] = useState('open');
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('exams').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(200);
    if (e) throw e;
    return rows || [];
  }, []);
  const mgr = !!tools?.can_manage_exams;
  const rows = (data || []).filter((e) => filter === 'all' || (filter === 'open' ? ['draft', 'entry', 'closed'].includes(e.status) : e.status === 'published'));
  return (
    <FinPage title="Exams" subtitle={mgr ? 'Set up exams, follow marks entry, analyse and publish results.' : 'Enter marks for your classes and see the analysis.'}
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading || !tools}
      actions={mgr ? <>
        <Button small icon="plus" label="New exam" onPress={() => setEdit({})} />
        <Button small tone="secondary" icon="tune-variant" label="Grading scales" onPress={() => setScalesOpen(true)} />
      </> : null}>
      <Segments value={filter} onChange={setFilter} options={[
        { value: 'open', label: 'In progress' }, { value: 'published', label: 'Published' }, { value: 'all', label: 'All' }]} />
      <DataTable rows={rows} onRowPress={(e) => navigation.navigate('SchExam', { examId: e.id })}
        empty={{ title: 'No exams here', message: mgr ? 'Create an exam to open marks entry.' : 'The exams office has not opened any exam yet.' }} columns={[
          { key: 'name', label: 'Exam', flex: 2 },
          { key: 'kind', label: 'Type', render: (e) => KINDS.find((k) => k.value === e.kind)?.label || e.kind },
          { key: 'term', label: 'Term', render: (e) => [e.term, e.academic_year].filter(Boolean).join(' ') || '—' },
          { key: 'classes', label: 'Classes', flex: 2, render: (e) => (e.classes?.length ? e.classes.join(', ') : 'All') },
          { key: 'status', label: 'Status', render: (e) => <Badge tone={STATUS_TONE[e.status]} label={STATUS_LABEL[e.status]} /> },
        ]} />
      {edit && <ExamSheet value={edit} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); reload(); if (id) navigation.navigate('SchExam', { examId: id }); }} />}
      {scalesOpen && <ScalesSheet onClose={() => setScalesOpen(false)} />}
    </FinPage>
  );
}

function ExamSheet({ value, onClose, onSaved }) {
  const yr = String(new Date().getFullYear());
  const [f, setF] = useState({
    name: '', kind: 'endterm', academic_year: yr, term: 'Term 1', classes: [], subjects: [], out_of: '100', best_of: '', scale_id: null, notes: '',
    ...value, out_of: String(value.out_of ?? 100), best_of: value.best_of ? String(value.best_of) : '',
    classes: value.classes || [], subjects: value.subjects || [],
  });
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [scales, setScales] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadRoster().then((r) => setClasses(classesOf(r))).catch(() => {});
    rpc('school_subjects').then((s) => setSubjects(s || [])).catch(() => {});
    loadScales().then(setScales).catch(() => {});
  }, []);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    const out = Number(f.out_of);
    const best = f.best_of ? Number(f.best_of) : null;
    if (!f.name.trim()) { setErr('Name the exam, e.g. "Form 3 End of Term 1 2027".'); return; }
    if (!(out > 0)) { setErr('Marks out of must be more than 0.'); return; }
    if (best != null && !(best >= 1 && best <= 20)) { setErr('Best-of must be between 1 and 20 subjects.'); return; }
    setBusy(true); setErr('');
    const sid = await rpc('current_school_id');
    const row = {
      name: f.name.trim(), kind: f.kind, academic_year: f.academic_year || null, term: f.term || null, classes: f.classes,
      subjects: f.subjects.length ? f.subjects : null, out_of: out, best_of: best, scale_id: f.scale_id || null, notes: f.notes || null,
    };
    const res = value.id ? await supabase.from('exams').update(row).eq('id', value.id).select('id').maybeSingle()
      : await supabase.from('exams').insert({ ...row, school_id: sid, status: 'entry' }).select('id').maybeSingle();
    setBusy(false);
    if (res.error) setErr(res.error.message); else onSaved(value.id ? null : res.data?.id);
  };
  return (
    <Sheet visible title={value.id ? 'Edit exam' : 'New exam'} onClose={onClose} maxWidth={640}
      footer={<Button label={value.id ? 'Save' : 'Create and open marks entry'} onPress={save} loading={busy} />}>
      <Field label="Exam name" value={f.name} onChangeText={set('name')} placeholder="e.g. End of Term 1 2027" />
      <LabeledChips label="Type" value={f.kind} onChange={set('kind')} options={KINDS} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Year" value={f.academic_year || ''} onChangeText={set('academic_year')} keyboardType="number-pad" style={{ flex: 1 }} />
        <Field label="Marks out of" value={f.out_of} onChangeText={(v) => set('out_of')(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
        <Field label="Best of (subjects)" value={f.best_of} onChangeText={(v) => set('best_of')(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ flex: 1 }} placeholder="All" />
      </View>
      <LabeledChips label="Term" value={f.term} onChange={set('term')} options={TERMS} />
      <MultiChips label="Classes (none = all classes)" options={classes} value={f.classes} onChange={set('classes')} />
      <MultiChips label="Subjects (none = any subject)" options={subjects} value={f.subjects} onChange={set('subjects')} />
      {scales.length > 0 && <LabeledChips label="Grading" value={f.scale_id || scales.find((s) => s.is_default)?.id || scales[0].id} onChange={set('scale_id')}
        options={scales.map((s) => ({ value: s.id, label: s.name }))} />}
      <Field label="Notes (optional)" value={f.notes || ''} onChangeText={set('notes')} multiline />
      <Muted>Best-of: for KCSE-style mean grades, e.g. 7 counts each student's best 7 subjects. Leave blank to use all.</Muted>
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function ScalesSheet({ onClose }) {
  const c = useColors();
  const [scales, setScales] = useState(null);
  const [sel, setSel] = useState(null);
  const [bands, setBands] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = () => loadScales().then((s) => { setScales(s); if (!sel && s[0]) { setSel(s[0].id); setBands(s[0].bands); } });
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (id) => { setSel(id); setBands((scales || []).find((s) => s.id === id)?.bands || []); };
  const cur = (scales || []).find((s) => s.id === sel);
  const upd = (i, k, v) => setBands((b) => b.map((x, j) => (j === i ? { ...x, [k]: k === 'grade' || k === 'remark' ? v : v.replace(/[^0-9.]/g, '') } : x)));
  const save = async (makeDefault) => {
    const clean = bands.map((b) => ({ ...b, min: Number(b.min), points: Number(b.points) })).sort((a, b) => b.min - a.min);
    if (clean.some((b) => !String(b.grade).trim() || Number.isNaN(b.min) || Number.isNaN(b.points))) { setErr('Every band needs a minimum %, a grade and points.'); return; }
    if (!clean.some((b) => b.min === 0)) { setErr('The lowest band must start at 0%.'); return; }
    setBusy(true); setErr('');
    try {
      if (makeDefault) {
        await supabase.from('grading_scales').update({ is_default: false }).eq('school_id', cur.school_id).neq('id', cur.id);
      }
      const { error } = await supabase.from('grading_scales').update({ bands: clean, ...(makeDefault ? { is_default: true } : {}) }).eq('id', cur.id);
      if (error) throw error;
      await reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title="Grading scales" subtitle="Grade boundaries used for subject grades and mean grades." onClose={onClose} maxWidth={620}
      footer={cur ? <>{!cur.is_default && <Button label="Make default" tone="secondary" onPress={() => save(true)} style={{ marginRight: 8 }} />}<Button label="Save bands" onPress={() => save(false)} loading={busy} /></> : null}>
      {!scales ? <Muted>Loading…</Muted> : (
        <>
          <LabeledChips label="Scale" value={sel} onChange={pick} options={scales.map((s) => ({ value: s.id, label: `${s.name}${s.is_default ? ' (default)' : ''}` }))} />
          <View style={[styles.bandHead, { borderColor: c.border }]}>
            {['From %', 'Grade', 'Points', 'Remark', ''].map((h) => <Text key={h} style={[type.label, { color: c.muted, flex: h === 'Remark' ? 2 : 1 }]}>{h}</Text>)}
          </View>
          {bands.map((b, i) => (
            <View key={i} style={styles.bandRow}>
              <TextInput value={String(b.min)} onChangeText={(v) => upd(i, 'min', v)} keyboardType="decimal-pad" style={[styles.cell, { color: c.text, borderColor: c.border }]} />
              <TextInput value={String(b.grade)} onChangeText={(v) => upd(i, 'grade', v)} style={[styles.cell, { color: c.text, borderColor: c.border }]} />
              <TextInput value={String(b.points)} onChangeText={(v) => upd(i, 'points', v)} keyboardType="decimal-pad" style={[styles.cell, { color: c.text, borderColor: c.border }]} />
              <TextInput value={String(b.remark || '')} onChangeText={(v) => upd(i, 'remark', v)} style={[styles.cell, { flex: 2, color: c.text, borderColor: c.border }]} />
              <Pressable onPress={() => setBands((x) => x.filter((_, j) => j !== i))} accessibilityLabel="Remove band" style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ color: c.danger, fontSize: 18 }}>×</Text>
              </Pressable>
            </View>
          ))}
          <Button small tone="ghost" icon="plus" label="Add band" onPress={() => setBands((b) => [...b, { min: '', grade: '', points: '', remark: '' }])} />
          <ErrorBanner message={err} />
        </>
      )}
    </Sheet>
  );
}

// ── One exam: status, enter marks, completeness grid ────────────────────────────────────────
export function ExamDetail({ navigation, examId }) {
  const c = useColors();
  const tools = useStaffTools();
  const [edit, setEdit] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [cls, setCls] = useState('');
  const [subj, setSubj] = useState('');
  const [subjects, setSubjects] = useState([]);
  const [teaching, setTeaching] = useState([]);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const [exam, progress] = await Promise.all([loadExam(examId), rpc('exam_progress', { p_exam: examId })]);
    return { exam, progress };
  }, [examId]);
  useEffect(() => {
    rpc('school_subjects').then((s) => setSubjects(s || [])).catch(() => {});
    rpc('my_teaching').then((t) => setTeaching(t || [])).catch(() => {});
  }, []);
  const mgr = !!tools?.can_manage_exams;
  const exam = data?.exam;
  const prog = data?.progress || {};
  const classes = (prog.classes || []).map((x) => x.class);
  const subjList = exam?.subjects?.length ? exam.subjects : sortClasses([...(prog.subjects || []), ...subjects]);
  const cells = useMemo(() => {
    const m = {};
    (prog.cells || []).forEach((x) => { m[`${x.class}|${x.subject}`] = x; });
    return m;
  }, [prog.cells]);
  const sizes = Object.fromEntries((prog.classes || []).map((x) => [x.class, Number(x.students)]));
  const mine = teaching.filter((t) => classes.includes(t.class) && (!exam?.subjects?.length || exam.subjects.includes(t.subject)));
  const gridSubjects = sortClasses([...(prog.subjects || []), ...(exam?.subjects || [])]);
  const totalCells = classes.length * gridSubjects.length;
  const doneCells = Object.values(cells).filter((x) => Number(x.entered) >= (sizes[x.class] || 0) && sizes[x.class] > 0).length;
  const canEnter = exam && (exam.status === 'entry' || (mgr && exam.status !== 'published'));

  const setStatus = async (s) => {
    try { await rpc('set_exam_status', { p_exam: examId, p_status: s }); reload(); } catch (e) { Alert.alert('Could not update', e.message); }
  };
  const remove = async () => {
    if (!(await ask('Delete exam?', 'This deletes the exam and every mark entered for it.', 'Delete'))) return;
    const { error: e } = await supabase.from('exams').delete().eq('id', examId);
    if (e) Alert.alert('Could not delete', e.message); else navigation.goBack();
  };
  const open = (k, s) => navigation.navigate('SchMarks', { examId, className: k, subject: s });

  return (
    <FinPage title={exam?.name || 'Exam'} subtitle={exam ? `${KINDS.find((k) => k.value === exam.kind)?.label || exam.kind} · ${[exam.term, exam.academic_year].filter(Boolean).join(' ')} · out of ${exam.out_of}${exam.best_of ? ` · best ${exam.best_of}` : ''}` : ''}
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={exam && <>
        <Badge tone={STATUS_TONE[exam.status]} label={STATUS_LABEL[exam.status]} />
        <Button small icon="chart-box-outline" label="Analysis & report forms" onPress={() => navigation.navigate('SchAnalysis', { examId })} />
        {mgr && exam.status === 'entry' && <Button small tone="secondary" icon="lock-outline" label="Close entry" onPress={() => setStatus('closed')} />}
        {mgr && ['closed', 'draft'].includes(exam.status) && <Button small tone="secondary" icon="lock-open-outline" label="Reopen entry" onPress={() => setStatus('entry')} />}
        {mgr && exam.status !== 'published' && <Button small tone="success" icon="send-check-outline" label="Publish results" onPress={() => setPublishing(true)} />}
        {mgr && exam.status === 'published' && <Button small tone="secondary" icon="undo" label="Unpublish" onPress={() => setStatus('closed')} />}
        {mgr && <Button small tone="ghost" icon="pencil-outline" label="Edit" onPress={() => setEdit(true)} />}
        {mgr && exam.status !== 'published' && <Button small tone="ghost" icon="delete-outline" label="Delete" onPress={remove} />}
      </>}>
      {exam && (
        <>
          {exam.status === 'published' && <InfoBanner tone="success" message={`Published ${fmtDate(exam.published_at)}. Parents can see these results. Unpublish to change marks.`} style={{ marginTop: space.md }} />}
          {exam.status === 'closed' && !mgr && <InfoBanner tone="warning" message="Marks entry is closed. Ask the exams office to reopen it." style={{ marginTop: space.md }} />}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
            <StatTile label="Classes" value={String(classes.length)} icon="google-classroom" />
            <StatTile label="Class-subjects complete" value={`${doneCells} / ${totalCells || '—'}`} icon="progress-check" tone={totalCells && doneCells === totalCells ? 'success' : 'warning'} />
          </View>

          {canEnter && (
            <Card style={{ marginTop: space.md }}>
              <SectionTitle style={{ marginTop: 0 }}>Enter marks</SectionTitle>
              {mine.length > 0 && (
                <>
                  <Muted style={{ marginBottom: 6 }}>Your classes (from the timetable):</Muted>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.md }}>
                    {mine.map((t) => {
                      const cell = cells[`${t.class}|${t.subject}`];
                      const full = cell && Number(cell.entered) >= (sizes[t.class] || 0);
                      return <Button key={`${t.class}|${t.subject}`} small tone={full ? 'success' : 'secondary'} icon={full ? 'check' : 'pencil-outline'}
                        label={`${t.class} · ${t.subject}`} onPress={() => open(t.class, t.subject)} />;
                    })}
                  </View>
                </>
              )}
              <LabeledChips label="Class" value={cls} onChange={setCls} options={classes} />
              <LabeledChips label="Subject" value={subj} onChange={setSubj} options={subjList} />
              <Button label="Open marks sheet" icon="table-edit" disabled={!cls || !subj} onPress={() => open(cls, subj)} />
            </Card>
          )}

          <SectionTitle>Marks entry progress</SectionTitle>
          {!gridSubjects.length ? <Muted>No marks entered yet.</Muted> : (
            <View style={[styles.grid, { borderColor: c.border }]}>
              <View style={[styles.gridRow, { backgroundColor: c.cardAlt || c.card }]}>
                <Text style={[styles.gridHead, type.label, { color: c.text }]}>Class</Text>
                {gridSubjects.map((s) => <Text key={s} style={[styles.gridCell, type.caption, { color: c.muted, fontWeight: '700' }]} numberOfLines={1}>{s.slice(0, 8)}</Text>)}
              </View>
              {classes.map((k) => (
                <View key={k} style={[styles.gridRow, { borderColor: c.border }]}>
                  <Text style={[styles.gridHead, type.label, { color: c.text }]}>{k} <Text style={{ color: c.muted }}>({sizes[k] || 0})</Text></Text>
                  {gridSubjects.map((s) => {
                    const x = cells[`${k}|${s}`];
                    const got = Number(x?.entered || 0);
                    const tone = !got ? c.muted : got >= (sizes[k] || 0) ? c.success : c.warning;
                    return (
                      <Pressable key={s} disabled={!canEnter} onPress={() => open(k, s)} style={[styles.gridCell, { borderColor: c.border }]}
                        accessibilityLabel={`${k} ${s}: ${got} of ${sizes[k] || 0}`}>
                        <Text style={[type.caption, { color: tone, fontWeight: '700' }]}>{got ? `${got}/${sizes[k] || 0}` : '—'}</Text>
                        {x?.mean != null && <Text style={[type.caption, { color: c.muted }]}>{n1(x.mean)}%</Text>}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          )}
          <Muted style={{ marginTop: 6 }}>Green: every student has a mark (or is marked absent). Amber: partly entered. Tap a cell to open it.</Muted>
          {(prog.cells || []).length > 0 && (
            <>
              <SectionTitle>Who entered what</SectionTitle>
              <DataTable rows={(prog.cells || []).map((x) => ({ ...x, id: `${x.class}|${x.subject}` }))} limit={300} columns={[
                { key: 'class', label: 'Class' }, { key: 'subject', label: 'Subject', flex: 2 },
                { key: 'entered', label: 'Entered', align: 'right', render: (x) => `${x.entered}/${sizes[x.class] || 0}` },
                { key: 'mean', label: 'Mean %', align: 'right', render: (x) => n1(x.mean) },
                { key: 'teacher', label: 'Teacher', flex: 2, render: (x) => x.teacher || '—' },
              ]} />
            </>
          )}
        </>
      )}
      {edit && exam && <ExamSheet value={exam} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {publishing && exam && <PublishSheet exam={exam} incomplete={totalCells - doneCells} onClose={() => setPublishing(false)} onDone={() => { setPublishing(false); reload(); }} />}
    </FinPage>
  );
}

function PublishSheet({ exam, incomplete, onClose, onDone }) {
  const [channel, setChannel] = useState('app');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await rpc('publish_exam', { p_exam: exam.id, p_channel: channel });
      if (r?.sms_queued) await flushSms();
      Alert.alert('Results published', `${r?.students ?? 0} students${r?.sms_queued ? `, ${r.sms_queued} SMS queued` : ''}.`);
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={`Publish ${exam.name}`} onClose={onClose}
      footer={<Button label="Publish" tone="success" icon="send-check-outline" onPress={go} loading={busy} />}>
      {incomplete > 0 && <InfoBanner tone="warning" message={`${incomplete} class-subject sheet(s) are not complete. Students missing a mark are ranked on the subjects they have.`} style={{ marginBottom: space.md }} />}
      <LabeledChips label="Tell parents" value={channel} onChange={setChannel} options={[
        { value: 'app', label: 'App notification' }, { value: 'both', label: 'App + SMS' }, { value: 'sms', label: 'SMS only' }, { value: 'none', label: 'Don\'t notify' }]} />
      <Muted>Parents see each subject's mark and grade, the mean grade, class position and change since the last exam in the app. The SMS gives the mean grade, position and subject grades.</Muted>
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Marks sheet ─────────────────────────────────────────────────────────────────────────────
export function MarksEntry({ navigation, examId, className, subject }) {
  const c = useColors();
  const tools = useStaffTools();
  const [rows, setRows] = useState(null);
  const [dirty, setDirty] = useState({});
  const [bands, setBands] = useState(KCSE);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [paste, setPaste] = useState(false);
  const { data, error, loading, reload } = useLoad(() => rpc('exam_entry_sheet', { p_exam: examId, p_class: className, p_subject: subject }), [examId, className, subject]);
  useEffect(() => { if (data) { setRows(data.rows.map((r) => ({ ...r, score: r.score == null ? '' : String(r.score) }))); setDirty({}); } }, [data]);
  useEffect(() => {
    const sid = data?.exam?.scale_id;
    loadScales().then((s) => setBands((s.find((x) => x.id === sid) || s.find((x) => x.is_default) || s[0])?.bands || KCSE)).catch(() => {});
  }, [data?.exam?.scale_id]);
  const exam = data?.exam;
  const out = Number(exam?.out_of || 100);
  const locked = exam && (exam.status === 'published' || (exam.status !== 'entry' && !tools?.can_manage_exams));
  const set = (adm, patch) => {
    setRows((l) => l.map((r) => (r.adm_no === adm ? { ...r, ...patch } : r)));
    setDirty((d) => ({ ...d, [adm]: true }));
  };
  const stats = useMemo(() => {
    const v = (rows || []).filter((r) => !r.absent && r.score !== '' && !Number.isNaN(Number(r.score))).map((r) => Number(r.score));
    return { n: v.length, abs: (rows || []).filter((r) => r.absent).length, mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null,
      hi: v.length ? Math.max(...v) : null, lo: v.length ? Math.min(...v) : null };
  }, [rows]);
  const bad = (rows || []).filter((r) => r.score !== '' && (Number.isNaN(Number(r.score)) || Number(r.score) < 0 || Number(r.score) > out));
  const save = async () => {
    setErr('');
    if (bad.length) { setErr(`Fix ${bad.length} mark(s) outside 0–${out}: ${bad.slice(0, 3).map((r) => r.name).join(', ')}…`); return; }
    const changed = rows.filter((r) => dirty[r.adm_no]).map((r) => ({ adm_no: r.adm_no, score: r.absent ? null : (r.score === '' ? null : Number(r.score)), absent: !!r.absent }));
    if (!changed.length) { setErr('Nothing changed.'); return; }
    setBusy(true);
    try { const r = await rpc('save_marks', { p_exam: examId, p_subject: subject, p_rows: changed }); setDirty({}); await reload(); Alert.alert('Saved', `${r?.saved ?? changed.length} mark(s) saved.`); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const applyPaste = (text) => {
    const byAdm = Object.fromEntries((rows || []).map((r) => [String(r.adm_no).toUpperCase(), r]));
    const byName = Object.fromEntries((rows || []).map((r) => [String(r.name || '').trim().toUpperCase(), r]));
    let hit = 0; const miss = [];
    text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line) => {
      const parts = line.split(/[,\t;]+/).map((x) => x.trim());
      if (parts.length < 2) return;
      const key = parts[0].toUpperCase();
      const r = byAdm[key] || byName[key];
      const val = parts[parts.length - 1].toUpperCase();
      if (!r) { if (!/^(ADM|NAME)/i.test(key)) miss.push(parts[0]); return; }
      if (['ABS', 'X', 'ABSENT'].includes(val)) set(r.adm_no, { absent: true, score: '' });
      else if (!Number.isNaN(Number(val))) set(r.adm_no, { absent: false, score: String(Number(val)) });
      else return;
      hit += 1;
    });
    setPaste(false);
    Alert.alert('Pasted', `${hit} mark(s) filled.${miss.length ? ` Not found: ${miss.slice(0, 5).join(', ')}${miss.length > 5 ? '…' : ''}` : ''} Review, then Save.`);
  };
  const nDirty = Object.keys(dirty).length;
  return (
    <FinPage title={`${className} · ${subject}`} subtitle={exam ? `${exam.name} · out of ${out}${data?.teacher ? ` · ${data.teacher}` : ''}` : ''} loading={loading || !rows} error={error} onRetry={reload}
      actions={!locked && <>
        <Button small icon="content-save-outline" label={nDirty ? `Save ${nDirty} change${nDirty > 1 ? 's' : ''}` : 'Save'} onPress={save} loading={busy} disabled={!nDirty} />
        <Button small tone="secondary" icon="clipboard-text-outline" label="Paste from Excel" onPress={() => setPaste(true)} />
        <Button small tone="ghost" icon="arrow-left" label="Back" onPress={() => (nDirty ? ask('Leave without saving?', `${nDirty} unsaved change(s) will be lost.`, 'Leave').then((y) => y && navigation.goBack()) : navigation.goBack())} />
      </>}>
      {locked && <InfoBanner tone="warning" message={exam?.status === 'published' ? 'Results are published. Marks can\'t be changed.' : 'Marks entry is closed.'} style={{ marginTop: space.md }} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Entered" value={`${stats.n + stats.abs} / ${(rows || []).length}`} icon="counter" tone={stats.n + stats.abs === (rows || []).length ? 'success' : 'warning'} />
        <StatTile label="Mean" value={stats.mean == null ? '—' : `${n1(stats.mean)} (${bandFor(bands, (stats.mean * 100) / out)?.grade || '—'})`} icon="chart-bell-curve" />
        <StatTile label="Highest / lowest" value={stats.hi == null ? '—' : `${stats.hi} / ${stats.lo}`} icon="swap-vertical" />
      </View>
      <ErrorBanner message={err} />
      {(rows || []).map((r, i) => {
        const pct = r.absent || r.score === '' ? null : (Number(r.score) * 100) / out;
        const g = bandFor(bands, pct);
        const invalid = r.score !== '' && (Number.isNaN(Number(r.score)) || Number(r.score) < 0 || Number(r.score) > out);
        return (
          <View key={r.adm_no} style={[styles.markRow, { borderColor: c.border, backgroundColor: dirty[r.adm_no] ? `${c.primary}10` : 'transparent' }]}>
            <Text style={[type.caption, { color: c.muted, width: 26 }]}>{i + 1}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]} numberOfLines={1}>{r.name}</Text>
              <Text style={[type.caption, { color: c.muted }]}>{r.adm_no}{r.entered_by ? ` · ${r.entered_by}` : ''}</Text>
            </View>
            <TextInput value={r.absent ? 'ABS' : r.score} editable={!locked && !r.absent} keyboardType="decimal-pad" selectTextOnFocus
              onChangeText={(v) => set(r.adm_no, { score: v.replace(/[^0-9.]/g, '') })} accessibilityLabel={`Mark for ${r.name}`}
              style={[styles.markInput, { color: c.text, borderColor: invalid ? c.danger : c.border, backgroundColor: c.input || c.card }]} />
            <Text style={[type.bodyStrong, { width: 36, textAlign: 'center', color: g ? c.text : c.muted }]}>{r.absent ? 'X' : g?.grade || '—'}</Text>
            {!locked && (
              <Pressable onPress={() => set(r.adm_no, { absent: !r.absent, score: '' })} accessibilityRole="checkbox" accessibilityState={{ checked: !!r.absent }}
                style={[styles.absBtn, { borderColor: r.absent ? c.danger : c.border, backgroundColor: r.absent ? `${c.danger}18` : 'transparent' }]}>
                <Text style={[type.caption, { color: r.absent ? c.danger : c.muted, fontWeight: '700' }]}>ABS</Text>
              </Pressable>
            )}
          </View>
        );
      })}
      {!locked && nDirty > 0 && <Button label={`Save ${nDirty} change${nDirty > 1 ? 's' : ''}`} icon="content-save-outline" onPress={save} loading={busy} style={{ marginTop: space.md }} />}
      {paste && <PasteSheet onClose={() => setPaste(false)} onApply={applyPaste} />}
    </FinPage>
  );
}
function PasteSheet({ onClose, onApply }) {
  const [t, setT] = useState('');
  return (
    <Sheet visible title="Paste marks" subtitle="Copy two columns from Excel or Google Sheets: admission number (or full name) and mark. Use ABS for absent." onClose={onClose}
      footer={<Button label="Fill marks" onPress={() => onApply(t)} disabled={!t.trim()} />}>
      <Field label="Marks" value={t} onChangeText={setT} multiline inputStyle={{ minHeight: 200, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}
        placeholder={'HC0001\t67\nHC0002\t81\nHC0003\tABS'} autoCapitalize="characters" autoCorrect={false} />
    </Sheet>
  );
}

// ── Analysis ────────────────────────────────────────────────────────────────────────────────
export function ExamAnalysis({ navigation, examId }) {
  const c = useColors();
  const tools = useStaffTools();
  const [view, setView] = useState('merit');
  const [cls, setCls] = useState('');
  const [student, setStudent] = useState(null);
  const [busy, setBusy] = useState('');
  const { data: a, error, loading, refreshing, refresh, reload } = useLoad(() => rpc('exam_analysis', { p_exam: examId }), [examId]);
  const classes = sortClasses((a?.classes || []).map((x) => x.class));
  const students = useMemo(() => (a?.students || []).filter((s) => !cls || s.class === cls)
    .sort((x, y) => (cls ? x.class_pos - y.class_pos : x.overall_pos - y.overall_pos)), [a, cls]);
  const subjects = useMemo(() => sortClasses(students.flatMap((s) => Object.keys(s.marks || {}))), [students]);
  const cbc = a?.scale?.kind === 'cbc';
  const mgr = !!tools?.can_manage_exams;
  const teachers = useMemo(() => {
    const m = {};
    (a?.class_subjects || []).filter((x) => !cls || x.class === cls).forEach((x) => {
      const k = x.teacher || 'Not on timetable';
      m[k] = m[k] || { teacher: k, entries: 0, sum: 0, items: [] };
      m[k].entries += Number(x.entries || 0); m[k].sum += Number(x.mean_pct || 0) * Number(x.entries || 0);
      m[k].items.push(`${x.class} ${x.subject}`);
    });
    return Object.values(m).map((t) => ({ ...t, id: t.teacher, mean_pct: t.entries ? t.sum / t.entries : null }))
      .sort((x, y) => (y.mean_pct ?? -1) - (x.mean_pct ?? -1));
  }, [a, cls]);
  const summary = useMemo(() => {
    if (!cls) return a?.summary || {};
    const k = (a?.classes || []).find((x) => x.class === cls) || {};
    return { students: k.students, mean_pct: k.mean_pct, mean_points: k.mean_points, mean_grade: k.mean_grade };
  }, [a, cls]);
  const dist = useMemo(() => {
    const m = {};
    students.forEach((s) => { if (s.mean_grade) m[s.mean_grade] = (m[s.mean_grade] || 0) + 1; });
    return (a?.scale?.bands || []).map((b) => ({ grade: b.grade, n: m[b.grade] || 0 }));
  }, [a, students]);

  const csv = () => exportTable(`merit-${a.exam.name}${cls ? `-${cls}` : ''}`,
    ['Class pos', 'Overall pos', 'Adm', 'Name', 'Class', ...subjects, 'Total', 'Mean %', ...(cbc ? [] : ['Points']), 'Grade', 'Change'],
    students.map((s) => [s.class_pos, s.overall_pos, s.adm_no, s.name, s.class,
      ...subjects.map((k) => { const m = s.marks?.[k]; return !m ? '' : m.absent ? 'X' : `${m.score} ${m.grade || ''}`.trim(); }),
      s.total, s.mean_pct, ...(cbc ? [] : [s.mean_points]), s.mean_grade, s.deviation]));
  const print = async (kind, list = students) => {
    setBusy(kind);
    try {
      if (kind === 'merit') await printHtml(meritListHtml(a, list, { title: `Merit list${cls ? ` · ${cls}` : ''}` }), `merit-list${cls ? `-${cls}` : ''}`);
      else await printHtml(reportCardsHtml(a, list), `report-forms${cls ? `-${cls}` : ''}`);
    } catch (e) { Alert.alert('Could not create PDF', e.message); }
    setBusy('');
  };

  return (
    <FinPage title={a?.exam ? `${a.exam.name}: analysis` : 'Analysis'} subtitle={a?.previous_exam ? `Change is compared with ${a.previous_exam.name}.` : 'No earlier exam to compare with yet.'}
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={a && <>
        <Button small icon="file-pdf-box" label="Report forms" onPress={() => print('cards')} loading={busy === 'cards'} disabled={!students.length} />
        <Button small tone="secondary" icon="format-list-numbered" label="Merit list PDF" onPress={() => print('merit')} loading={busy === 'merit'} disabled={!students.length} />
        <Button small tone="secondary" icon="file-delimited-outline" label="CSV" onPress={csv} disabled={!students.length} />
      </>}>
      {a && (
        <>
          <LabeledChips label="Class" value={cls} onChange={setCls} options={[{ value: '', label: 'All classes' }, ...classes]} style={{ marginTop: space.md }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
            <StatTile label="Students" value={String(summary.students ?? 0)} icon="account-group-outline" />
            <StatTile label="Mean" value={summary.mean_pct == null ? '—' : `${n1(summary.mean_pct)}%`} icon="chart-bell-curve" />
            {!cbc && <StatTile label="Mean points" value={summary.mean_points == null ? '—' : Number(summary.mean_points).toFixed(3)} icon="numeric" />}
            <StatTile label="Mean grade" value={summary.mean_grade || '—'} icon="alpha-a-box-outline" tone="success" />
          </View>
          <View style={[styles.dist, { borderColor: c.border }]}>
            {dist.map((d) => {
              const max = Math.max(1, ...dist.map((x) => x.n));
              return (
                <View key={d.grade} style={styles.distCol}>
                  <Text style={[type.caption, { color: c.muted }]}>{d.n}</Text>
                  <View style={{ height: 70, justifyContent: 'flex-end' }}><View style={{ height: Math.max(2, (d.n / max) * 70), width: 16, borderRadius: 4, backgroundColor: c.primary }} /></View>
                  <Text style={[type.caption, { color: c.text, fontWeight: '700' }]}>{d.grade}</Text>
                </View>
              );
            })}
          </View>
          <Segments value={view} onChange={setView} options={[
            { value: 'merit', label: 'Merit list' }, { value: 'subjects', label: 'Subjects' }, { value: 'streams', label: 'Classes' },
            { value: 'teachers', label: 'Teachers' }, { value: 'improved', label: 'Improvement' }, { value: 'remarks', label: 'Remarks' }]} />
          <View style={{ marginTop: space.md }}>
            {view === 'merit' && (
              <DataTable rows={students} keyField="adm_no" onRowPress={setStudent} limit={2000} empty={{ title: 'No marks yet' }} columns={[
                { key: 'name', label: 'Student', flex: 2, render: (s) => `${cls ? s.class_pos : s.overall_pos}. ${s.name}` },
                { key: 'class', label: 'Class' },
                { key: 'total', label: 'Total', align: 'right', render: (s) => n1(s.total) },
                { key: 'mean_pct', label: 'Mean %', align: 'right', render: (s) => n1(s.mean_pct) },
                ...(cbc ? [] : [{ key: 'mean_points', label: 'Points', align: 'right', render: (s) => (s.mean_points == null ? '—' : Number(s.mean_points).toFixed(2)) }]),
                { key: 'mean_grade', label: 'Grade', render: (s) => <Badge tone="info" label={s.mean_grade || '—'} /> },
                { key: 'class_pos', label: 'Class pos', align: 'right', render: (s) => `${s.class_pos}/${s.class_size}` },
                { key: 'deviation', label: 'Change', align: 'right', render: (s) => <Text style={[type.bodyStrong, { color: s.deviation == null ? c.muted : s.deviation >= 0 ? c.success : c.danger }]}>{signed(s.deviation)}</Text> },
              ]} />
            )}
            {view === 'subjects' && (
              <DataTable rows={(cls ? (a.class_subjects || []).filter((x) => x.class === cls) : a.subjects || []).map((x) => ({ ...x, id: `${x.class || ''}${x.subject}` }))}
                columns={[
                  { key: 'subject', label: 'Subject', flex: 2 },
                  { key: 'entries', label: 'Entries', align: 'right' },
                  { key: 'mean_pct', label: 'Mean %', align: 'right', render: (x) => n1(x.mean_pct) },
                  { key: 'grade', label: 'Grade', render: (x) => <Badge tone="info" label={x.grade || '—'} /> },
                  ...(cls ? [{ key: 'teacher', label: 'Teacher', flex: 2, render: (x) => x.teacher || '—' }]
                    : [{ key: 'top', label: 'Top / low %', align: 'right', render: (x) => `${n1(x.top)} / ${n1(x.low)}` },
                      { key: 'absent', label: 'Absent', align: 'right' }]),
                ]} />
            )}
            {view === 'streams' && (
              <DataTable rows={(a.classes || []).map((x) => ({ ...x, id: x.class }))} columns={[
                { key: 'class', label: 'Class', flex: 2, render: (x) => `${x.rank}. ${x.class}` },
                { key: 'students', label: 'Students', align: 'right' },
                { key: 'mean_pct', label: 'Mean %', align: 'right', render: (x) => n1(x.mean_pct) },
                ...(cbc ? [] : [{ key: 'mean_points', label: 'Points', align: 'right', render: (x) => (x.mean_points == null ? '—' : Number(x.mean_points).toFixed(3)) }]),
                { key: 'mean_grade', label: 'Grade', render: (x) => <Badge tone="info" label={x.mean_grade || '—'} /> },
              ]} />
            )}
            {view === 'teachers' && (
              <DataTable rows={teachers} columns={[
                { key: 'teacher', label: 'Teacher', flex: 2 },
                { key: 'mean_pct', label: 'Mean %', align: 'right', render: (t) => n1(t.mean_pct) },
                { key: 'grade', label: 'Grade', render: (t) => bandFor(a.scale?.bands, t.mean_pct)?.grade || '—' },
                { key: 'entries', label: 'Entries', align: 'right' },
                { key: 'items', label: 'Classes', flex: 3, render: (t) => t.items.join(', ') },
              ]} />
            )}
            {view === 'improved' && <Improvement students={students} onPress={setStudent} />}
            {view === 'remarks' && <Remarks a={a} students={students} mgr={mgr} myClass={tools?.class_teacher_of} onSaved={reload} />}
          </View>
        </>
      )}
      {student && a && (
        <Sheet visible title={student.name} subtitle={`${student.adm_no} · ${student.class} · position ${student.class_pos}/${student.class_size}`} onClose={() => setStudent(null)}
          footer={<Button label="Report form PDF" icon="file-pdf-box" onPress={() => print('cards', [student])} loading={busy === 'cards'} />}>
          <KV label="Mean" value={`${n1(student.mean_pct)}% · ${student.mean_grade || '—'}${cbc ? '' : ` · ${student.mean_points ?? '—'} pts`}`} strong />
          <KV label="Overall position" value={`${student.overall_pos} of ${student.overall_size}`} />
          <KV label="Change since last exam" value={student.deviation == null ? '—' : `${signed(student.deviation)}%`} />
          <SectionTitle>Subjects</SectionTitle>
          {Object.entries(student.marks || {}).sort(([x], [y]) => x.localeCompare(y)).map(([k, m]) => (
            <KV key={k} label={k} value={m.absent ? 'Absent' : `${m.score} · ${n1(m.pct)}% · ${m.grade || '—'}`} />
          ))}
        </Sheet>
      )}
    </FinPage>
  );
}

function Improvement({ students, onPress }) {
  const withDev = students.filter((s) => s.deviation != null);
  if (!withDev.length) return <Muted>Change is shown once the same students sat an earlier exam.</Muted>;
  const up = [...withDev].sort((x, y) => y.deviation - x.deviation).slice(0, 15);
  const down = [...withDev].sort((x, y) => x.deviation - y.deviation).filter((s) => s.deviation < 0).slice(0, 15);
  const cols = [
    { key: 'name', label: 'Student', flex: 2 }, { key: 'class', label: 'Class' },
    { key: 'prev_mean_pct', label: 'Before %', align: 'right', render: (s) => n1(s.prev_mean_pct) },
    { key: 'mean_pct', label: 'Now %', align: 'right', render: (s) => n1(s.mean_pct) },
    { key: 'deviation', label: 'Change', align: 'right', render: (s) => signed(s.deviation) },
  ];
  return (
    <>
      <SectionTitle style={{ marginTop: 0 }}>Most improved</SectionTitle>
      <DataTable rows={up} keyField="adm_no" onRowPress={onPress} columns={cols} />
      <SectionTitle>Dropped the most (follow up)</SectionTitle>
      <DataTable rows={down} keyField="adm_no" onRowPress={onPress} columns={cols} empty={{ title: 'No one dropped' }} />
    </>
  );
}

const AUTO = (s) => {
  const d = s.deviation;
  const base = { A: 'Excellent work. Keep it up.', 'A-': 'Excellent performance. Aim higher.', 'B+': 'Very good. You can reach an A.', B: 'Good work. Keep pushing.',
    'B-': 'Good effort. More consistency needed.', 'C+': 'Fair. Work harder in weak subjects.', C: 'Average. More effort needed.', 'C-': 'Below your potential. Work harder.',
    'D+': 'Weak. Seek help from your teachers.', D: 'Poor. Serious effort required.', 'D-': 'Very weak. Needs close support.', E: 'Very poor. Parent meeting needed.',
    EE: 'Exceeding expectations. Well done.', ME: 'Meeting expectations. Keep it up.', AE: 'Approaching expectations. More practice needed.', BE: 'Below expectations. Needs support.' }[s.mean_grade] || '';
  return `${base}${d != null && d >= 5 ? ' Great improvement.' : d != null && d <= -5 ? ' Dropped since last exam.' : ''}`.trim();
};
function Remarks({ a, students, mgr, myClass, onSaved }) {
  const c = useColors();
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const mineOnly = !mgr;
  const list = mineOnly ? students.filter((s) => String(s.class).toUpperCase() === String(myClass || '').toUpperCase()) : students;
  const get = (s, k) => edits[s.adm_no]?.[k] ?? a.comments?.[s.adm_no]?.[k] ?? '';
  const set = (s, k, v) => setEdits((e) => ({ ...e, [s.adm_no]: { ...(e[s.adm_no] || {}), [k]: v } }));
  const fill = () => list.forEach((s) => { if (!get(s, 'class_teacher')) set(s, 'class_teacher', AUTO(s)); });
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const rows = Object.entries(edits).map(([adm_no, v]) => ({ adm_no, ...v }));
      await rpc('save_exam_comments', { p_exam: a.exam.id, p_rows: rows });
      setEdits({}); onSaved();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  if (mineOnly && !myClass) return <Muted>Only class teachers and the exams office write remarks.</Muted>;
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: space.md }}>
        <Button small tone="secondary" icon="auto-fix" label="Suggest remarks for blanks" onPress={fill} />
        <Button small icon="content-save-outline" label={`Save${Object.keys(edits).length ? ` (${Object.keys(edits).length})` : ''}`} onPress={save} loading={busy} disabled={!Object.keys(edits).length} />
      </View>
      <ErrorBanner message={err} />
      {list.map((s) => (
        <Card key={s.adm_no} style={{ marginBottom: space.sm }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{s.class_pos}. {s.name} <Text style={{ color: c.muted }}>· {s.class} · {s.mean_grade} · {signed(s.deviation)}</Text></Text>
          <TextInput value={get(s, 'class_teacher')} onChangeText={(v) => set(s, 'class_teacher', v)} placeholder="Class teacher's remark" multiline
            placeholderTextColor={c.muted} style={[styles.remark, { color: c.text, borderColor: c.border }]} />
          {mgr && <TextInput value={get(s, 'principal')} onChangeText={(v) => set(s, 'principal', v)} placeholder="Principal's remark" multiline
            placeholderTextColor={c.muted} style={[styles.remark, { color: c.text, borderColor: c.border }]} />}
        </Card>
      ))}
    </View>
  );
}

// ── Parent / student: results card ───────────────────────────────────────────────────────────
export function ResultsCard({ admNo }) {
  const c = useColors();
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!admNo) return;
    rpc('my_exam_results', { p_adm_no: admNo }).then((r) => setList(r || [])).catch(() => setList([]));
  }, [admNo]);
  if (!list || !list.length) return null;
  const r = list[open];
  const me = r.me || {};
  const cbc = r.scale?.kind === 'cbc';
  const pdf = async () => {
    setBusy(true);
    try {
      const a = { exam: r.exam, scale: r.scale, school: r.school, comments: { [admNo]: r.comments || {} },
        class_subjects: Object.entries(r.subject_means || {}).map(([subject, mean_pct]) => ({ class: me.class, subject, mean_pct })) };
      await printHtml(reportCardsHtml(a, [me]), `report-${admNo}-${r.exam.name}`);
    } catch (e) { Alert.alert('Could not create PDF', e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={[type.heading, { color: c.text }]}>Exam results</Text>
        <Button small tone="secondary" icon="file-pdf-box" label="Report form" onPress={pdf} loading={busy} />
      </View>
      {list.length > 1 && <LabeledChips label="" value={open} onChange={setOpen} options={list.map((x, i) => ({ value: i, label: x.exam.name }))} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: 4 }}>
        <StatTile label="Mean grade" value={me.mean_grade || '—'} icon="alpha-a-box-outline" tone="success" />
        <StatTile label="Position" value={`${me.class_pos ?? '—'} / ${me.class_size ?? '—'}`} icon="podium" />
        <StatTile label="Mean" value={`${n1(me.mean_pct)}%`} icon="chart-bell-curve" />
        <StatTile label="Change" value={me.deviation == null ? '—' : `${signed(me.deviation)}%`} icon="trending-up" tone={me.deviation == null ? 'primary' : me.deviation >= 0 ? 'success' : 'danger'} />
      </View>
      {Object.entries(me.marks || {}).sort(([x], [y]) => x.localeCompare(y)).map(([k, m]) => {
        const cm = r.subject_means?.[k];
        return (
          <View key={k} style={[styles.resRow, { borderColor: c.border }]}>
            <Text style={[type.body, { color: c.text, flex: 2 }]}>{k}</Text>
            <Text style={[type.body, { color: c.text, flex: 1, textAlign: 'right' }]}>{m.absent ? 'Absent' : `${m.score}`}</Text>
            <Text style={[type.bodyStrong, { color: c.text, width: 44, textAlign: 'center' }]}>{m.absent ? 'X' : m.grade || '—'}</Text>
            <Text style={[type.caption, { color: c.muted, flex: 1, textAlign: 'right' }]}>class {n1(cm)}%</Text>
          </View>
        );
      })}
      {!cbc && me.mean_points != null && <Muted style={{ marginTop: 6 }}>Mean points {Number(me.mean_points).toFixed(3)} · overall {me.overall_pos}/{me.overall_size}</Muted>}
      {!!r.comments?.class_teacher && <Muted style={{ marginTop: 6 }}>Class teacher: {r.comments.class_teacher}</Muted>}
      {!!r.comments?.principal && <Muted style={{ marginTop: 2 }}>Principal: {r.comments.principal}</Muted>}
    </Card>
  );
}

const styles = StyleSheet.create({
  grid: { borderWidth: 1, borderRadius: radius.md, overflow: 'hidden' },
  gridRow: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: StyleSheet.hairlineWidth },
  gridHead: { width: 110, padding: 8 },
  gridCell: { flex: 1, minWidth: 54, padding: 6, alignItems: 'center', justifyContent: 'center', borderLeftWidth: StyleSheet.hairlineWidth },
  markRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  markInput: { width: 72, minHeight: 42, borderWidth: 1, borderRadius: radius.sm, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  absBtn: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 8, minHeight: 36, justifyContent: 'center' },
  bandHead: { flexDirection: 'row', gap: 6, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 6 },
  bandRow: { flexDirection: 'row', gap: 6, marginBottom: 6, alignItems: 'center' },
  cell: { flex: 1, borderWidth: 1, borderRadius: radius.sm, minHeight: 38, paddingHorizontal: 6 },
  dist: { flexDirection: 'row', justifyContent: 'space-around', borderWidth: 1, borderRadius: radius.md, paddingVertical: space.sm, marginTop: space.sm },
  distCol: { alignItems: 'center', gap: 2 },
  remark: { borderWidth: 1, borderRadius: radius.sm, minHeight: 44, padding: 8, marginTop: 6 },
  resRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
});
