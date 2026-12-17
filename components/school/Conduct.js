// Discipline and conduct: incidents (with action taken, suspensions, follow-up) and merits / commendations.
//  ConductHome: record for one or many students, dashboard (open cases, suspended now, students of concern, stars).
//  StudentConduct: one student's record (printable). ParentConduct: the family's view (records shown to parents).
// Any staff member can record; a class teacher sees their class; the Principal, Deputy, Discipline Master,
// Dean of Students and Guidance & Counselling see everything and decide suspensions.
import React, { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StudentPicker } from '../finance/ui';
import { loadSchoolDoc, todayISO, useLoad } from '../finance/lib';
import { printHtml, reportHtml } from '../finance/docs';
import { Segments } from './ui';
import { flushSms, rpc } from './lib';

export const INCIDENTS = ['Lateness', 'Absent without permission', 'Uniform / grooming', 'Noise / disruption', 'Incomplete homework', 'Disrespect',
  'Bullying', 'Fighting', 'Exam cheating', 'Phone / gadget', 'Vandalism', 'Theft', 'Substance use', 'Sneaking out', 'Other'];
export const MERITS = ['Academic excellence', 'Most improved', 'Leadership', 'Helpfulness', 'Sports', 'Clubs & arts', 'Good conduct', 'Community service', 'Other'];
const ACTIONS = ['Verbal warning', 'Written warning', 'Counselling', 'Detention', 'Manual work', 'Parent called in', 'Referred to Principal',
  'Suspension', 'Exclusion recommended', 'None'];
const SEV = { minor: { label: 'Minor', tone: 'neutral' }, moderate: { label: 'Moderate', tone: 'warning' }, major: { label: 'Major', tone: 'danger' } };
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

function RecordLine({ r, onPress, showName = true }) {
  const c = useColors();
  return (
    <Card onPress={onPress} style={{ marginBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <Badge label={r.kind === 'merit' ? `Merit +${r.points}` : SEV[r.severity]?.label || 'Incident'} tone={r.kind === 'merit' ? 'success' : SEV[r.severity]?.tone} />
        <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>
          {showName ? `${r.name || r.adm_no} (${r.class || '—'}) · ` : ''}{r.category}
        </Text>
        {r.kind === 'incident' && <Badge label={r.status === 'open' ? 'Open' : 'Resolved'} tone={r.status === 'open' ? 'warning' : 'neutral'} />}
      </View>
      <Muted numberOfLines={2} style={{ marginTop: 2 }}>{fmtDay(r.occurred_on)} · {r.description}</Muted>
      {(r.action || r.suspension_from) && (
        <Muted style={{ fontSize: 12 }}>
          {r.action ? `Action: ${r.action}` : ''}{r.suspension_from ? ` · suspended ${fmtDay(r.suspension_from)}${r.suspension_to ? ` – ${fmtDay(r.suspension_to)}` : ''}` : ''}
        </Muted>
      )}
    </Card>
  );
}

export default function ConductHome({ navigation }) {
  const c = useColors();
  const [days, setDays] = useState('30');
  const [cls, setCls] = useState('');
  const d = useLoad(() => rpc('conduct_dashboard', { p_days: Number(days), p_class: cls || null }), [days, cls]);
  const [adding, setAdding] = useState(null);
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState('all');
  const x = d.data || {};
  const classes = (x.by_class || []).map((k) => k.class).filter(Boolean);
  const recent = (x.recent || []).filter((r) => filter === 'all' || (filter === 'open' ? r.kind === 'incident' && r.status === 'open' : r.kind === filter));
  const done = (text) => { setAdding(null); setOpen(null); setMsg(text); d.refresh(); flushSms(); };
  const printList = async () => printHtml(reportHtml({
    title: 'Conduct records', subtitle: `Last ${days} days${cls ? ` · ${cls}` : ''}`, school: await loadSchoolDoc(),
    columns: ['Date', 'Student', 'Class', 'Type', 'Category', 'Action', 'Status'],
    rows: recent.map((r) => [fmtDay(r.occurred_on), r.name, r.class, r.kind === 'merit' ? 'Merit' : SEV[r.severity]?.label, r.category, r.action || '', r.status]),
  }), 'conduct');

  return (
    <FinPage title="Discipline & conduct" subtitle={x.can_manage ? 'Incidents, actions, suspensions and commendations for the whole school.' : `Incidents and merits${x.my_class ? ` for ${x.my_class}` : ''} and what you recorded.`}
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined}
      actions={(
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button small tone="success" icon="star-plus-outline" label="Merit" onPress={() => setAdding('merit')} />
          <Button small icon="alert-plus-outline" label="Incident" onPress={() => setAdding('incident')} />
        </View>
      )}>
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <View style={{ marginTop: space.md }}>
        <Segments value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: 'Term' }, { value: '365', label: 'Year' }]} />
      </View>
      {x.can_manage && classes.length > 1 && <LabeledChips label="Class" value={cls} onChange={setCls} options={[{ value: '', label: 'All' }, ...classes.map((k) => ({ value: k, label: k }))]} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Incidents" value={String(x.incidents || 0)} icon="alert-outline" tone="danger" />
        <StatTile label="Open cases" value={String(x.open || 0)} icon="folder-open-outline" tone="warning" />
        <StatTile label="Suspended now" value={String((x.suspended_now || []).length)} icon="account-cancel-outline" tone="danger" />
        <StatTile label="Merits" value={String(x.merits || 0)} icon="star-outline" tone="success" />
      </View>

      {(x.suspended_now || []).length > 0 && (
        <>
          <SectionTitle>Suspended now</SectionTitle>
          <DataTable rows={x.suspended_now} keyField="id" onRowPress={(r) => navigation.navigate('SchStudentConduct', { adm: r.adm_no })} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} (${r.class})` }, { key: 'category', label: 'For', flex: 2 },
            { key: 'to', label: 'Back on', render: (r) => fmtDay(r.to) },
          ]} />
        </>
      )}
      {(x.concern || []).length > 0 && (
        <>
          <SectionTitle>Students to watch</SectionTitle>
          <Muted>3 or more incidents, or a major one, in the period. Consider counselling or meeting the parents.</Muted>
          <DataTable rows={x.concern} keyField="adm_no" onRowPress={(r) => navigation.navigate('SchStudentConduct', { adm: r.adm_no })} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} (${r.class})` },
            { key: 'incidents', label: 'Incidents' }, { key: 'major', label: 'Major' },
            { key: 'points', label: 'Points', render: (r) => <Text style={[type.bodyStrong, { color: r.points < 0 ? c.danger : c.success }]}>{r.points}</Text> },
          ]} />
        </>
      )}

      <SectionTitle right={<Button small tone="ghost" icon="printer" label="Print" onPress={printList} />}>Records</SectionTitle>
      <Segments value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'incident', label: 'Incidents' }, { value: 'merit', label: 'Merits' }]} />
      <View style={{ marginTop: space.sm }}>
        {recent.length === 0 && <Muted>Nothing recorded.</Muted>}
        {recent.slice(0, 150).map((r) => <RecordLine key={r.id} r={r} onPress={() => setOpen(r)} />)}
      </View>

      {(x.stars || []).length > 0 && (
        <>
          <SectionTitle>Most commended</SectionTitle>
          <DataTable rows={x.stars} keyField="adm_no" onRowPress={(r) => navigation.navigate('SchStudentConduct', { adm: r.adm_no })} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} (${r.class})` }, { key: 'points', label: 'Merit points' },
          ]} />
        </>
      )}
      {(x.by_category || []).length > 0 && (
        <>
          <SectionTitle>By category</SectionTitle>
          <DataTable rows={x.by_category} keyField="category" columns={[
            { key: 'category', label: 'Category', flex: 2, render: (r) => `${r.kind === 'merit' ? '★ ' : ''}${r.category}` }, { key: 'n', label: 'Records' },
          ]} />
        </>
      )}
      {x.can_manage && (x.by_class || []).length > 0 && (
        <>
          <SectionTitle>By class</SectionTitle>
          <DataTable rows={x.by_class} keyField="class" columns={[
            { key: 'class', label: 'Class' }, { key: 'incidents', label: 'Incidents' }, { key: 'merits', label: 'Merits' }, { key: 'points', label: 'Net points' },
          ]} />
        </>
      )}

      {adding && <RecordSheet kind={adding} canManage={x.can_manage} onClose={() => setAdding(null)} onDone={(n) => done(`${n} record${n === 1 ? '' : 's'} saved.`)} />}
      {open && <DetailSheet r={open} canManage={x.can_manage} onClose={() => setOpen(null)} onDone={done}
        onStudent={() => { setOpen(null); navigation.navigate('SchStudentConduct', { adm: open.adm_no }); }} />}
    </FinPage>
  );
}

function RecordSheet({ kind: initialKind, canManage, onClose, onDone, student }) {
  const c = useColors();
  const [f, setF] = useState({
    kind: initialKind, students: student ? [student] : [], category: '', severity: 'minor', occurred_on: todayISO(), location: '', description: '',
    action: '', suspension_from: '', suspension_to: '', visible_to_parent: true, notify: initialKind === 'merit' ? 'app' : 'none', resolved: false,
  });
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const merit = f.kind === 'merit';
  const save = async () => {
    if (!f.students.length) { setErr('Choose the student(s).'); return; }
    if (!f.category) { setErr('Choose the category.'); return; }
    if (f.description.trim().length < 3) { setErr('Describe what happened.'); return; }
    if (!isDate(f.occurred_on) || (f.suspension_from && !isDate(f.suspension_from)) || (f.suspension_to && !isDate(f.suspension_to))) { setErr('Enter dates as YYYY-MM-DD.'); return; }
    setBusy(true); setErr('');
    try {
      onDone(await rpc('record_conduct', { p: { ...f, adm_nos: f.students.map((s) => s.adm_no), students: undefined,
        severity: merit ? null : f.severity, action: merit ? null : f.action || null,
        suspension_from: f.action === 'Suspension' ? f.suspension_from || null : null, suspension_to: f.action === 'Suspension' ? f.suspension_to || null : null } }));
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible onClose={onClose} title={merit ? 'Record a merit' : 'Record an incident'} maxWidth={640}
      footer={<Button label="Save" icon="check" loading={busy} onPress={save} />}>
      <Segments value={f.kind} onChange={(v) => setF((x) => ({ ...x, kind: v, category: '', notify: v === 'merit' ? 'app' : 'none' }))}
        options={[{ value: 'incident', label: 'Incident', icon: 'alert-outline' }, { value: 'merit', label: 'Merit', icon: 'star-outline' }]} />
      <Text style={[type.bodyStrong, { color: c.text, marginTop: space.md }]}>Student(s)</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 6 }}>
        {f.students.map((s) => (
          <Button key={s.adm_no} small tone="secondary" icon="close" label={`${s.name} (${s.class})`} onPress={() => set('students')(f.students.filter((x) => x.adm_no !== s.adm_no))} />
        ))}
        <Button small tone="ghost" icon="account-plus-outline" label="Add student" onPress={() => setPick(true)} />
      </View>
      <LabeledChips label="Category" value={f.category} onChange={set('category')} options={(merit ? MERITS : INCIDENTS).map((x) => ({ value: x, label: x }))} />
      {!merit && <LabeledChips label="How serious" value={f.severity} onChange={set('severity')} options={Object.entries(SEV).map(([value, s]) => ({ value, label: s.label }))} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Date (YYYY-MM-DD)" value={f.occurred_on} onChangeText={set('occurred_on')} style={{ flex: 1 }} />
        {!merit && <Field label="Where" value={f.location} onChangeText={set('location')} style={{ flex: 1 }} placeholder="Dorm, class, field…" />}
      </View>
      <Field label={merit ? 'What they did' : 'What happened'} value={f.description} onChangeText={set('description')} multiline />
      {!merit && (
        <>
          <LabeledChips label="Action taken" value={f.action} onChange={set('action')}
            options={ACTIONS.filter((a) => canManage || !['Suspension', 'Exclusion recommended'].includes(a)).map((a) => ({ value: a, label: a }))} />
          {f.action === 'Suspension' && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Suspended from" value={f.suspension_from} onChangeText={set('suspension_from')} style={{ flex: 1 }} placeholder="YYYY-MM-DD" />
              <Field label="Back on" value={f.suspension_to} onChangeText={set('suspension_to')} style={{ flex: 1 }} placeholder="YYYY-MM-DD" />
            </View>
          )}
          {!canManage && <Muted>Suspensions are decided by the Principal, Deputy or Discipline Master.</Muted>}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
            <Switch value={f.resolved} onValueChange={set('resolved')} />
            <Muted style={{ marginLeft: 8 }}>Dealt with, nothing more to do</Muted>
          </View>
        </>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
        <Switch value={f.visible_to_parent} onValueChange={set('visible_to_parent')} />
        <Muted style={{ marginLeft: 8, flex: 1 }}>Parents can see this in the app</Muted>
      </View>
      <LabeledChips label="Tell the parent" value={f.notify} onChange={set('notify')}
        options={[{ value: 'none', label: 'No' }, { value: 'app', label: 'App (free)' }, { value: 'sms', label: 'SMS' }, { value: 'both', label: 'App + SMS' }]} />
      <ErrorBanner message={err} />
      <StudentPicker visible={pick} onClose={() => setPick(false)} exclude={f.students.map((s) => s.adm_no)}
        onPick={(s) => { setPick(false); set('students')([...f.students, s]); }} />
    </Sheet>
  );
}

function DetailSheet({ r, canManage, onClose, onDone, onStudent }) {
  const [f, setF] = useState({ action: r.action || '', follow_up: r.follow_up || '', suspension_from: r.suspension_from || '', suspension_to: r.suspension_to || '', visible_to_parent: r.visible_to_parent });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const can = canManage || r.mine;
  const run = async (key, p, text) => {
    setBusy(key); setErr('');
    try { await rpc('update_conduct', { p_id: r.id, p }); onDone(text); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Sheet visible onClose={onClose} title={`${r.name} · ${r.category}`} subtitle={`${r.class || ''} · ${fmtDay(r.occurred_on)} · recorded by ${r.recorded_by_name || '—'}`} maxWidth={620}
      footer={(
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {can && <Button label="Save" icon="check" loading={busy === 'save'} onPress={() => run('save', { ...f, suspension_from: f.action === 'Suspension' ? f.suspension_from || null : null, suspension_to: f.action === 'Suspension' ? f.suspension_to || null : null }, 'Saved.')} />}
          {can && r.kind === 'incident' && <Button tone="secondary" label={r.status === 'open' ? 'Mark resolved' : 'Reopen'} loading={busy === 'st'} onPress={() => run('st', { status: r.status === 'open' ? 'resolved' : 'open' }, 'Updated.')} />}
          <Button tone="ghost" icon="account-details-outline" label="Student record" onPress={onStudent} />
          {canManage && <Button tone="danger" label="Delete" loading={busy === 'del'} onPress={() => run('del', { delete: true }, 'Deleted.')} />}
        </View>
      )}>
      <Text style={type.body}>{r.description}</Text>
      {!!r.location && <Muted>Where: {r.location}</Muted>}
      {r.kind === 'incident' && (
        <>
          <LabeledChips label="Action taken" value={f.action} onChange={can ? set('action') : () => {}}
            options={ACTIONS.filter((a) => canManage || !['Suspension', 'Exclusion recommended'].includes(a) || a === r.action).map((a) => ({ value: a, label: a }))} />
          {f.action === 'Suspension' && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Suspended from" value={f.suspension_from} onChangeText={set('suspension_from')} editable={canManage} style={{ flex: 1 }} />
              <Field label="Back on" value={f.suspension_to} onChangeText={set('suspension_to')} editable={canManage} style={{ flex: 1 }} />
            </View>
          )}
          <Field label="Follow-up / counselling notes (staff only)" value={f.follow_up} onChangeText={set('follow_up')} editable={can} multiline />
        </>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
        <Switch value={f.visible_to_parent} onValueChange={set('visible_to_parent')} disabled={!can} />
        <Muted style={{ marginLeft: 8 }}>Parents can see this</Muted>
      </View>
      {r.parent_notified && <Muted style={{ marginTop: 4 }}>The parent was told when this was recorded.</Muted>}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

export function StudentConduct({ adm }) {
  const d = useLoad(() => rpc('student_conduct', { p_adm: adm }), [adm]);
  const tools = useLoad(() => rpc('conduct_dashboard', { p_days: 1 }).then((x) => x.can_manage).catch(() => false), []);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(null);
  const x = d.data || {};
  const s = x.student || {};
  const print = async () => printHtml(reportHtml({
    title: `Conduct record: ${s.name}`, subtitle: `${s.adm_no} · ${s.class} · net points ${x.points}`, school: await loadSchoolDoc(),
    columns: ['Date', 'Type', 'Category', 'Details', 'Action', 'Status'],
    rows: (x.records || []).map((r) => [fmtDay(r.occurred_on), r.kind === 'merit' ? `Merit +${r.points}` : SEV[r.severity]?.label, r.category, r.description, r.action || '', r.status]),
  }), `conduct-${s.adm_no}`);
  return (
    <FinPage title={s.name || 'Student'} subtitle={s.adm_no ? `${s.adm_no} · ${s.class}` : ''} refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined} maxWidth={820}
      actions={s.adm_no ? (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button small tone="success" icon="star-plus-outline" label="Merit" onPress={() => setAdding('merit')} />
          <Button small icon="alert-plus-outline" label="Incident" onPress={() => setAdding('incident')} />
          <Button small tone="secondary" icon="printer" label="Print" onPress={print} />
        </View>
      ) : null}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Net points" value={String(x.points ?? 0)} icon="scale-balance" tone={(x.points || 0) < 0 ? 'danger' : 'success'} />
        <StatTile label="Incidents" value={String((x.records || []).filter((r) => r.kind === 'incident').length)} icon="alert-outline" tone="warning" />
        <StatTile label="Merits" value={String((x.records || []).filter((r) => r.kind === 'merit').length)} icon="star-outline" tone="success" />
      </View>
      <View style={{ marginTop: space.md }}>
        {(x.records || []).length === 0 && <Muted>No records.</Muted>}
        {(x.records || []).map((r) => <RecordLine key={r.id} r={r} showName={false} onPress={() => setOpen({ ...r, name: s.name, class: s.class, adm_no: s.adm_no })} />)}
      </View>
      {open && <DetailSheet r={open} canManage={!!tools.data} onClose={() => setOpen(null)} onDone={() => { setOpen(null); d.refresh(); }} onStudent={() => setOpen(null)} />}
      {adding && <RecordSheet kind={adding} canManage={!!tools.data} student={s} onClose={() => setAdding(null)} onDone={() => { setAdding(null); d.refresh(); flushSms(); }} />}
    </FinPage>
  );
}

/** Parent / student view. */
export function ParentConduct() {
  const c = useColors();
  const d = useLoad(() => rpc('student_conduct', {}), []);
  const x = d.data || {};
  return (
    <FinPage title="Conduct" subtitle="Commendations and discipline reports from the school." refreshing={d.refreshing} onRefresh={d.refresh}
      error={d.error} loading={d.data === undefined} maxWidth={760}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Merits" value={String((x.records || []).filter((r) => r.kind === 'merit').length)} icon="star-outline" tone="success" />
        <StatTile label="Incidents" value={String((x.records || []).filter((r) => r.kind === 'incident').length)} icon="alert-outline" tone="warning" />
      </View>
      {(x.records || []).some((r) => r.suspension_from && (r.suspension_to || r.suspension_from) >= todayISO()) && (
        <InfoBanner tone="danger" message="There is a current suspension. Please contact the school." style={{ marginTop: space.sm }} />
      )}
      <View style={{ marginTop: space.md }}>
        {(x.records || []).length === 0 && <Text style={[type.body, { color: c.muted }]}>Nothing recorded.</Text>}
        {(x.records || []).map((r) => <RecordLine key={r.id} r={r} showName={false} />)}
      </View>
    </FinPage>
  );
}

