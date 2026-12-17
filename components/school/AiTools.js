// AI teaching tools: KICD-aligned lesson plans and schemes of work, question papers with marking
// schemes, and marking help. Everything goes through the ai-assist edge function (the key is on the
// server). Results can be copied, printed / saved as PDF, and kept in "Saved" (optionally shared
// with colleagues at the school).
import React, { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet } from '../finance/ui';
import { loadSchoolDoc, useLoad } from '../finance/lib';
import { printHtml, textDocHtml } from '../finance/docs';
import { Segments } from './ui';
import { invokeFn, rpc, useStaffTools } from './lib';

const TABS = [
  { value: 'lesson_plan', label: 'Lesson plan', icon: 'notebook-edit-outline' },
  { value: 'scheme_of_work', label: 'Scheme of work', icon: 'calendar-text-outline' },
  { value: 'questions', label: 'Questions', icon: 'help-circle-outline' },
  { value: 'marking', label: 'Marking help', icon: 'check-decagram-outline' },
  { value: 'saved', label: 'Saved', icon: 'folder-outline' },
];
const KIND_LABEL = { lesson_plan: 'Lesson plan', scheme_of_work: 'Scheme of work', questions: 'Questions', marking: 'Marking', chat: 'Chat', warnings_summary: 'Early-warning brief' };
const LEVELS = ['PP1', 'PP2', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Form 3', 'Form 4'];
const QTYPES = [{ value: 'mixed', label: 'Mixed' }, { value: 'multiple choice', label: 'Multiple choice' }, { value: 'short answer', label: 'Short answer' },
  { value: 'structured', label: 'Structured' }, { value: 'competency-based tasks', label: 'CBC tasks' }];
const TERMS = [{ value: 'Term 1', label: 'Term 1' }, { value: 'Term 2', label: 'Term 2' }, { value: 'Term 3', label: 'Term 3' }];

export default function AiTools() {
  const tools = useStaffTools();
  const [tab, setTab] = useState('lesson_plan');
  const [f, setF] = useState({ level: 'Grade 7', subject: '', topic: '', notes: '', minutes: '', learners: '', weeks: '10', lessons_per_week: '5',
    term: 'Term 1', count: '10', kind: 'mixed', difficulty: '', question: '', scheme: '', answer: '', max_marks: '10' });
  const [out, setOut] = useState(null);   // { kind, title, text, result, input }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  if (tools && !tools.staff) return <FinPage title="AI teaching tools"><InfoBanner message="For school staff only." /></FinPage>;

  const run = async () => {
    setBusy(true); setErr(''); setOut(null);
    try {
      const input = { ...f, minutes: Number(f.minutes) || undefined, weeks: Number(f.weeks) || 10, lessons_per_week: Number(f.lessons_per_week) || 5,
        count: Number(f.count) || 10, max_marks: Number(f.max_marks) || 10 };
      const r = await invokeFn('ai-assist', { task: tab, input });
      const title = tab === 'marking' ? `Marking: ${f.subject || 'answer'}` : `${KIND_LABEL[tab]}: ${f.level} ${f.subject} – ${f.topic}`.slice(0, 140);
      setOut({ kind: tab, title, text: r.text, result: r.result, input });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <FinPage title="AI teaching tools" subtitle="Drafts that follow the KICD curriculum designs. Always check them against the official design before use.">
      <View style={{ marginTop: space.md }}><Segments value={tab} onChange={(v) => { setTab(v); setOut(null); setErr(''); }} options={TABS} /></View>
      {tab === 'saved' ? <Saved /> : (
        <Card style={{ marginTop: space.md }}>
          {tab !== 'marking' && (
            <>
              <LabeledChips label="Grade / class" value={f.level} onChange={set('level')} options={LEVELS.map((l) => ({ value: l, label: l }))} />
              <Field label="Or type another class" value={LEVELS.includes(f.level) ? '' : f.level} onChangeText={set('level')} placeholder="e.g. Form 2" />
            </>
          )}
          <Field label={tab === 'marking' ? 'Subject (optional)' : 'Subject / learning area'} value={f.subject} onChangeText={set('subject')} placeholder="e.g. Integrated Science" />
          {tab === 'lesson_plan' && (
            <>
              <Field label="Strand / sub-strand or topic" value={f.topic} onChangeText={set('topic')} placeholder="e.g. Mixtures, elements and compounds – Separating mixtures" multiline />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="Minutes" value={f.minutes} onChangeText={set('minutes')} keyboardType="number-pad" placeholder="40" style={{ flex: 1 }} />
                <Field label="Learners" value={f.learners} onChangeText={set('learners')} keyboardType="number-pad" placeholder="40" style={{ flex: 1 }} />
              </View>
            </>
          )}
          {tab === 'scheme_of_work' && (
            <>
              <Field label="Strands / topics for the term" value={f.topic} onChangeText={set('topic')} multiline placeholder="List them, or leave blank for the usual ones" />
              <LabeledChips label="Term" value={f.term} onChange={set('term')} options={TERMS} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="Weeks" value={f.weeks} onChangeText={set('weeks')} keyboardType="number-pad" style={{ flex: 1 }} />
                <Field label="Lessons a week" value={f.lessons_per_week} onChangeText={set('lessons_per_week')} keyboardType="number-pad" style={{ flex: 1 }} />
              </View>
            </>
          )}
          {tab === 'questions' && (
            <>
              <Field label="Topic(s)" value={f.topic} onChangeText={set('topic')} multiline placeholder="e.g. Fractions: addition and subtraction" />
              <LabeledChips label="Type" value={f.kind} onChange={set('kind')} options={QTYPES} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="How many" value={f.count} onChangeText={set('count')} keyboardType="number-pad" style={{ flex: 1 }} />
                <Field label="Difficulty" value={f.difficulty} onChangeText={set('difficulty')} placeholder="mixed" style={{ flex: 2 }} />
              </View>
            </>
          )}
          {tab === 'marking' && (
            <>
              <Field label="Class (optional)" value={f.level} onChangeText={set('level')} />
              <Field label="Question" value={f.question} onChangeText={set('question')} multiline />
              <Field label="Marking scheme / expected answer (recommended)" value={f.scheme} onChangeText={set('scheme')} multiline />
              <Field label="Learner's answer" value={f.answer} onChangeText={set('answer')} multiline placeholder="Type or paste the answer" />
              <Field label="Out of" value={f.max_marks} onChangeText={set('max_marks')} keyboardType="number-pad" style={{ width: 120 }} />
            </>
          )}
          <Field label="Anything else? (optional)" value={f.notes} onChangeText={set('notes')} multiline placeholder="e.g. include a practical activity; learners have no lab" />
          <ErrorBanner message={err} />
          <Button label={busy ? 'Writing… (up to a minute)' : 'Generate'} icon="creation" onPress={run} loading={busy}
            disabled={tab === 'marking' ? !f.answer.trim() || !f.question.trim() : !f.topic.trim() && tab !== 'scheme_of_work'} />
        </Card>
      )}
      {out && <Result out={out} onSaved={() => {}} />}
    </FinPage>
  );
}

function Result({ out }) {
  const c = useColors();
  const [msg, setMsg] = useState('');
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const r = out.result;
  const copy = async () => { await Clipboard.setStringAsync(out.text); setMsg('Copied.'); };
  const print = async () => {
    try { await printHtml(textDocHtml(out.title, KIND_LABEL[out.kind], r ? markingText(r) : out.text, await loadSchoolDoc()), out.kind); } catch (e) { setMsg(e.message); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const sid = await rpc('current_school_id').catch(() => null);
      const { error } = await supabase.from('ai_documents').insert({ school_id: sid, kind: out.kind, title: out.title, input: out.input,
        content: r ? markingText(r) : out.text, shared: share });
      if (error) throw error;
      setMsg('Saved.');
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      <Text style={[type.bodyStrong, { color: c.text }]}>{out.title}</Text>
      {r ? (
        <View style={{ marginTop: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[type.title, { color: c.text }]}>{r.score} / {r.out_of}</Text>
            {!!r.level && <Badge label={r.level} tone="info" />}
            {!!r.confidence && <Muted>confidence: {r.confidence}</Muted>}
          </View>
          {(r.points_awarded || []).map((p) => <Muted key={`a${p}`}>✓ {p}</Muted>)}
          {(r.points_missed || []).map((p) => <Muted key={`m${p}`}>✗ {p}</Muted>)}
          {!!r.feedback && <Text style={[type.body, { color: c.text, marginTop: 6 }]}>{r.feedback}</Text>}
          <InfoBanner message="A suggestion only. You decide the final mark." style={{ marginTop: space.sm }} />
        </View>
      ) : <Text selectable style={[type.body, { color: c.text, marginTop: 8 }]}>{out.text}</Text>}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.md }}>
        <Switch value={share} onValueChange={setShare} />
        <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>Share with colleagues at my school</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
        <Button small icon="content-save-outline" label="Save" onPress={save} loading={busy} />
        <Button small tone="secondary" icon="content-copy" label="Copy" onPress={copy} />
        <Button small tone="secondary" icon="printer" label="Print / PDF" onPress={print} />
      </View>
      {!!msg && <Muted style={{ marginTop: 6 }}>{msg}</Muted>}
    </Card>
  );
}
const markingText = (r) => [`Score: ${r.score} / ${r.out_of}${r.level ? ` (${r.level})` : ''}`,
  ...(r.points_awarded || []).map((p) => `✓ ${p}`), ...(r.points_missed || []).map((p) => `✗ ${p}`), '', r.feedback || ''].join('\n');

function Saved() {
  const c = useColors();
  const [open, setOpen] = useState(null);
  const list = useLoad(async () => {
    const { data, error } = await supabase.from('ai_documents').select('id, kind, title, content, shared, owner, created_at').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    const { data: u } = await supabase.auth.getUser();
    return (data || []).map((d) => ({ ...d, mine: d.owner === u?.user?.id }));
  }, []);
  const del = async (d) => { await supabase.from('ai_documents').delete().eq('id', d.id); setOpen(null); list.refresh(); };
  return (
    <View style={{ marginTop: space.md }}>
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <SectionTitle>Saved and shared</SectionTitle>
      <DataTable rows={list.data || []} keyField="id" onRowPress={setOpen} empty={{ title: 'Nothing saved yet', message: 'Generate something and tap Save.' }} columns={[
        { key: 'title', label: 'Title', flex: 3 },
        { key: 'kind', label: 'Type', render: (d) => KIND_LABEL[d.kind] || d.kind },
        { key: 'who', label: '', render: (d) => (d.mine ? (d.shared ? <Badge label="shared" tone="info" /> : 'Mine') : <Badge label="colleague" tone="neutral" />) },
        { key: 'created_at', label: 'Date', render: (d) => new Date(d.created_at).toLocaleDateString('en-KE') },
      ]} />
      <Sheet visible={!!open} title={open?.title} onClose={() => setOpen(null)} maxWidth={760}
        footer={open && <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button small tone="secondary" icon="content-copy" label="Copy" onPress={() => Clipboard.setStringAsync(open.content)} />
          <Button small tone="secondary" icon="printer" label="Print / PDF" onPress={async () => printHtml(textDocHtml(open.title, KIND_LABEL[open.kind], open.content, await loadSchoolDoc()), open.kind)} />
          {open.mine && <Button small tone="danger" icon="delete-outline" label="Delete" onPress={() => del(open)} />}
        </View>}>
        <Text selectable style={[type.body, { color: c.text }]}>{open?.content}</Text>
      </Sheet>
    </View>
  );
}
