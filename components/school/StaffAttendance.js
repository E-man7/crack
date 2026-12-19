// Staff attendance and leave. Everyone: clock in/out by location or the code on the
// office screen, and ask for leave. Office: register, approvals, report, settings.
// Approved leave shows on Timetable → Cover, and unpaid leave lowers basic pay in payroll.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Switch, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { useKeepAwake } from 'expo-keep-awake';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, RangePicker, ReasonPrompt, Sheet, initialRange, validRange } from '../finance/ui';
import { addDays, exportTable, fmtDate, isISODate, useLoad } from '../finance/lib';
import { MultiChips, Segments } from './ui';
import { rpc, todayKE, useStaffTools } from './lib';
import { QrView } from './QrView';
import { useUser } from '../../app/context/UserContext';

const hm = (v) => (v ? new Date(v).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Nairobi' }) : '—');
const t5 = (v) => String(v || '').slice(0, 5);
const isTime = (v) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(v || '');
const days = (n) => `${Number(n)} day${Number(n) === 1 ? '' : 's'}`;
const LEAVE_TONE = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
const STATUS = { in: ['In', 'success'], out: ['Not in', 'warning'], absent: ['Absent', 'danger'], leave: ['On leave', 'info'] };
const halfText = (q) => (q.half_day ? ` (${q.half_part || 'half day'})` : '');
const WEEK = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']].map(([value, label]) => ({ value, label }));

function Toggle({ label, value, onChange }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
      <Switch value={!!value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

/** This phone's position, or an error a person can act on. */
async function whereAmI(forCode) {
  if (Platform.OS !== 'web' && !(await Location.hasServicesEnabledAsync())) throw new Error('Turn on location (GPS) and try again.');
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') throw new Error(forCode ? 'Allow location for this app. The school checks that you are there when you use the code.' : 'Allow location for this app to clock in, or use the code on the office screen.');
  const got = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: forCode ? Location.Accuracy.Balanced : Location.Accuracy.High }),
    new Promise((_, no) => { setTimeout(() => no(new Error('Could not find your location. Step outside and try again.')), 20000); }),
  ]);
  return { lat: got.coords.latitude, lng: got.coords.longitude, accuracy: got.coords.accuracy, mocked: !!got.mocked };
}

// The office code changes every 30 seconds, so start finding the phone before the button is tapped.
function useWarmLocation() {
  const at = useRef(null);
  const warm = () => {
    if (at.current && Date.now() - at.current.t < 60000) return at.current.p;
    const p = whereAmI(true);
    at.current = { t: Date.now(), p };
    p.catch(() => { at.current = null; }); // ask again next time
    return p;
  };
  return warm;
}
const locArgs = (p) => ({ p_lat: p?.lat ?? null, p_lng: p?.lng ?? null, p_accuracy: p?.accuracy ?? null, p_mocked: p?.mocked ?? false });

export default function StaffAttendance({ tab: initialTab }) {
  const tools = useStaffTools();
  const [tab, setTab] = useState(initialTab || 'me');
  if (!tools) return <FinPage title="Staff attendance & leave" loading />;
  const office = !!tools.can_message;
  const tabs = [{ value: 'me', label: 'Me', icon: 'account-clock-outline' },
    ...(office ? [{ value: 'register', label: 'Register', icon: 'clipboard-account-outline' }] : []),
    ...(tools.can_manage_leave ? [{ value: 'leave', label: tools.leave_waiting ? `Leave (${tools.leave_waiting})` : 'Leave', icon: 'beach' }] : []),
    ...(office ? [{ value: 'report', label: 'Report', icon: 'chart-bar' }, { value: 'code', label: 'Clock-in screen', icon: 'qrcode' }] : []),
    ...(tools.can_manage_leave ? [{ value: 'settings', label: 'Settings', icon: 'cog-outline' }] : [])];
  return (
    <FinPage title="Staff attendance & leave" subtitle="Clock in at school and ask for leave.">
      {tabs.length > 1 && <Segments value={tab} onChange={setTab} options={tabs} />}
      {tab === 'me' && <Me />}
      {tab === 'register' && <Register />}
      {tab === 'leave' && <LeaveDesk />}
      {tab === 'report' && <Report />}
      {tab === 'code' && <CodeScreen />}
      {tab === 'settings' && <Settings />}
    </FinPage>
  );
}

// ── Me: clock in/out, leave balances and requests ─────────────────────────────────────────────
function Me() {
  const c = useColors();
  const h = useLoad(() => rpc('my_staff_home'), []);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [code, setCode] = useState('');
  const [ask, setAsk] = useState(false);
  const warm = useWarmLocation();
  const d = h.data || {};
  if (h.loading) return <Muted style={{ marginTop: space.md }}>Loading…</Muted>;
  if (!d.staff) return <View style={{ marginTop: space.md }}><ErrorBanner message={h.error} onRetry={h.reload} /><InfoBanner message="Your account is not linked to a staff record at this school." /></View>;
  const today = d.today || {};
  const action = today.in_at ? 'out' : 'in';
  const clock = async (method) => {
    setBusy(method); setErr(''); setMsg('');
    try {
      const p = method === 'location' ? await whereAmI() : d.settings?.code_needs_location ? await warm() : null;
      const r = await rpc('staff_clock', { p_action: action, p_method: method, ...locArgs(p), p_code: method === 'code' ? code : null });
      if (!r.ok) setErr(r.error);
      else {
        setCode('');
        setMsg(action === 'in' ? `Clocked in at ${hm(r.in_at)}${r.late_min ? `, ${r.late_min} minutes late` : ''}.` : `Clocked out at ${hm(r.out_at)}.`);
        h.reload();
      }
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const cancel = async (id) => { setBusy(id); setErr(''); try { await rpc('leave_cancel', { p_id: id }); h.reload(); } catch (e) { setErr(e.message); } setBusy(''); };
  const s = d.settings || {};
  return (
    <View style={{ marginTop: space.md }}>
      <Card>
        <Text style={[type.heading, { color: c.text }]}>{today.out_at ? `In ${hm(today.in_at)}, out ${hm(today.out_at)}` : today.in_at ? `In since ${hm(today.in_at)}` : today.marked === 'present' ? 'Marked present by the office' : today.marked === 'absent' ? 'Marked absent by the office' : d.on_leave ? 'You are on leave today' : 'Not clocked in yet'}</Text>
        <Muted>Work starts at {t5(s.work_start)} and ends at {t5(s.work_end)}.{today.late_min ? ` You were ${today.late_min} minutes late.` : ''}</Muted>
        {s.by_location && <Button icon="map-marker-check-outline" label={action === 'in' ? 'Clock in here' : today.out_at ? 'Clock out again' : 'Clock out here'} loading={busy === 'location'} disabled={!!busy} onPress={() => clock('location')} style={{ marginTop: space.md }} />}
        {s.by_code && (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: space.md }}>
            <Field label={s.by_location ? 'Or the 6-digit code on the office screen' : 'The 6-digit code on the office screen'} value={code} onChangeText={(v) => { setCode(v.replace(/\D/g, '').slice(0, 6)); if (v && s.code_needs_location) warm().catch(() => {}); }} keyboardType="number-pad" placeholder="000000" style={{ flex: 1, marginBottom: 0 }} />
            <Button tone="secondary" label={action === 'in' ? 'Clock in' : 'Clock out'} loading={busy === 'code'} disabled={!!busy || code.length !== 6} onPress={() => clock('code')} />
          </View>
        )}
        {!!d.day_off && <InfoBanner message={`Today is a day off: ${d.day_off}.`} style={{ marginTop: space.sm }} />}
        {!s.by_location && !s.by_code && <InfoBanner message="The office has not set up clocking in yet. They can mark you present." />}
        <ErrorBanner message={err || h.error} />
        {!!msg && <InfoBanner tone="success" icon="check-circle-outline" message={msg} style={{ marginTop: space.sm }} />}
        <Muted style={{ fontSize: 12, marginTop: space.sm }}>Your location is checked only when you tap the button. The school keeps the time and how far you were from school.</Muted>
      </Card>

      <SectionTitle right={<Button small icon="plus" label="Ask for leave" onPress={() => setAsk(true)} />}>Leave</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        {(d.types || []).filter((t) => t.days_per_year != null).map((t) => (
          <StatTile key={t.id} label={`${t.name} left`} value={`${Math.max(Number(t.days_per_year) - Number(t.used), 0)} of ${Number(t.days_per_year)}`} icon="calendar-check-outline" />
        ))}
      </View>
      {(d.requests || []).map((q) => (
        <Card key={q.id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{q.type_name} · {days(q.days)}</Text>
              <Muted>{fmtDate(q.starts_on)}{q.ends_on !== q.starts_on ? ` – ${fmtDate(q.ends_on)}` : ''}{halfText(q)}</Muted>
              {!!q.decision_note && <Muted>{q.decided_by_name}: {q.decision_note}</Muted>}
            </View>
            <Badge label={q.status} tone={LEAVE_TONE[q.status]} />
            {(q.status === 'pending' || (q.status === 'approved' && q.starts_on > d.day)) && <Button small tone="ghost" label="Cancel" loading={busy === q.id} onPress={() => cancel(q.id)} />}
          </View>
        </Card>
      ))}
      {!(d.requests || []).length && <Muted>No leave requests yet.</Muted>}

      <SectionTitle>Last 31 days</SectionTitle>
      <DataTable keyField="day" rows={d.recent || []} empty={{ title: 'No days yet', message: 'Days you clock in appear here.' }} columns={[
        { key: 'day', label: 'Day', render: (r) => fmtDate(r.day) }, { key: 'in_at', label: 'In', render: (r) => (r.marked === 'absent' ? 'Absent' : hm(r.in_at)) },
        { key: 'out_at', label: 'Out', render: (r) => hm(r.out_at) }, { key: 'late_min', label: 'Late', render: (r) => (r.late_min ? `${r.late_min} min` : '—') }]} />
      {ask && <LeaveForm types={d.types || []} onClose={() => setAsk(false)} onSaved={(r) => { setAsk(false); setMsg(`Sent. ${days(r.days)} asked for; you will be told when it is decided.`); h.reload(); }} />}
    </View>
  );
}

function LeaveForm({ types, people, onClose, onSaved }) {
  const [f, setF] = useState({ type_id: types[0]?.id || '', starts_on: '', ends_on: '', half_day: false, half_part: '', reason: '', person_key: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const type1 = types.find((t) => t.id === f.type_id);
  const save = async () => {
    if (people && !f.person_key) { setErr('Choose the staff member.'); return; }
    if (!isISODate(f.starts_on) || (f.ends_on && !isISODate(f.ends_on))) { setErr('Enter dates as YYYY-MM-DD.'); return; }
    if (f.half_day && !f.half_part) { setErr('Choose morning or afternoon.'); return; }
    setBusy(true); setErr('');
    try { onSaved(await rpc('leave_ask', { p: f })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={people ? 'Record leave' : 'Ask for leave'} subtitle={people ? 'Recorded as approved. They are told.' : 'The Director, Principal, Deputy or School Admin decides.'} onClose={onClose}
      footer={<><Button tone="secondary" label="Close" onPress={onClose} style={{ marginRight: 8 }} /><Button icon="send" label={people ? 'Record' : 'Send request'} loading={busy} onPress={save} /></>}>
      {people && <LabeledChips label="Staff member" options={people.map((p) => ({ value: p.person_key, label: p.name }))} value={f.person_key} onChange={set('person_key')} />}
      <LabeledChips label="Type of leave" options={types.map((t) => ({ value: t.id, label: t.paid ? t.name : `${t.name} (no pay)` }))} value={f.type_id} onChange={set('type_id')} />
      {type1?.days_per_year != null && type1.used != null && <Muted style={{ marginBottom: space.sm }}>{Math.max(Number(type1.days_per_year) - Number(type1.used), 0)} days left this year.{type1.calendar_days ? ' Weekends count.' : ' Weekends and public holidays are not counted.'}</Muted>}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="First day" value={f.starts_on} onChangeText={set('starts_on')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
        {!f.half_day && <Field label="Last day" value={f.ends_on} onChangeText={set('ends_on')} placeholder="Same day" style={{ flex: 1 }} />}
      </View>
      <Toggle label="Half a day" value={f.half_day} onChange={set('half_day')} />
      {f.half_day && <LabeledChips label="Which half are you away?" options={[{ value: 'morning', label: 'Morning' }, { value: 'afternoon', label: 'Afternoon' }]} value={f.half_part} onChange={set('half_part')} />}
      <Field label="Reason (only the people who decide see it)" value={f.reason} onChangeText={set('reason')} multiline />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Office: today's register ────────────────────────────────────────────────────────────────
function Register() {
  const c = useColors();
  const [day, setDay] = useState(todayKE());
  const [edit, setEdit] = useState(null);
  const [only, setOnly] = useState('all');
  const r = useLoad(() => (isISODate(day) ? rpc('staff_register', { p_day: day }) : Promise.resolve(null)), [day]);
  const d = r.data || {};
  const people = d.people || [];
  const n = (s) => people.filter((p) => p.status === s).length;
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
        <Button small tone="ghost" icon="chevron-left" label="" onPress={() => setDay(addDays(day, -1))} />
        <Field label="Day" value={day} onChangeText={setDay} style={{ width: 150, marginBottom: 0 }} />
        <Button small tone="ghost" icon="chevron-right" label="" disabled={day >= todayKE()} onPress={() => setDay(addDays(day, 1))} />
        <Button small tone="secondary" icon="refresh" label="Refresh" loading={r.refreshing} onPress={r.refresh} />
      </View>
      <ErrorBanner message={r.error} onRetry={r.reload} />
      {r.data && !d.working_day && <InfoBanner message={d.day_off ? `Day off: ${d.day_off}.` : 'This is not a working day.'} style={{ marginTop: space.sm }} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="In" value={String(n('in'))} icon="account-check-outline" tone="success" />
        <StatTile label="Not in" value={String(n('out'))} icon="account-question-outline" tone="warning" />
        <StatTile label="Late" value={String(people.filter((p) => p.late_min > 0).length)} icon="clock-alert-outline" tone="danger" />
        <StatTile label="On leave" value={String(n('leave'))} icon="beach" tone="info" />
      </View>
      <LabeledChips label="Show" value={only} onChange={setOnly} options={[{ value: 'all', label: 'Everyone' }, { value: 'out', label: 'Not in' }, { value: 'late', label: 'Late' }, { value: 'leave', label: 'On leave' }]} />
      {people.filter((p) => only === 'all' || (only === 'late' ? p.late_min > 0 : p.status === only)).map((p) => (
        <Card key={p.person_key} style={{ marginTop: 6 }} onPress={() => setEdit(p)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{p.name}</Text>
              <Muted style={{ fontSize: 12 }}>{p.job}{p.in_at ? ` · in ${hm(p.in_at)}` : ''}{p.out_at ? `, out ${hm(p.out_at)}` : ''}{p.method ? ` · by ${p.method}${p.distance != null ? ` (${p.distance} m)` : ''}` : ''}</Muted>
              {!!(p.edited_by || p.note) && <Muted style={{ fontSize: 12 }}>{p.edited_by ? `Set by ${p.edited_by}` : ''}{p.note ? ` · ${p.note}` : ''}</Muted>}
              {p.changes > 0 && <Muted style={{ fontSize: 12 }}>Changed by the office {p.changes} time{p.changes === 1 ? '' : 's'}</Muted>}
            </View>
            {p.late_min > 0 && <Badge tone="danger" label={`${p.late_min} min late`} />}
            <Badge label={STATUS[p.status][0]} tone={STATUS[p.status][1]} />
          </View>
        </Card>
      ))}
      {edit && <MarkSheet day={day} person={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); r.reload(); }} />}
    </View>
  );
}

function MarkSheet({ day, person, onClose, onSaved }) {
  const [f, setF] = useState({ in: person.in_at ? hm(person.in_at) : '', out: person.out_at ? hm(person.out_at) : '', note: person.note || '' });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const own = !!person.in_at && ['location', 'code'].includes(person.method);
  const log = useLoad(() => (person.changes > 0 ? rpc('staff_att_history', { p_day: day, p_key: person.person_key }) : Promise.resolve([])), [day, person.person_key]);
  const was = (x) => (!x ? 'nothing' : x.marked === 'absent' ? 'absent' : x.in_at ? `in ${hm(x.in_at)}${x.out_at ? `, out ${hm(x.out_at)}` : ''}${['location', 'code'].includes(x.in_method) ? ' (clocked in by phone)' : ''}` : 'present');
  const save = async (status) => {
    if (own && f.note.trim().length < 3) { setErr('They clocked in themselves. Write in the note why you are changing it.'); return; }
    if (status === 'present' && [f.in, f.out].some((v) => v && !isTime(v))) { setErr('Enter times like 07:45.'); return; }
    setBusy(status); setErr('');
    try { await rpc('staff_mark', { p_day: day, p_key: person.person_key, p: { ...f, status } }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <Sheet visible title={person.name} subtitle={fmtDate(day)} onClose={onClose}
      footer={<><Button tone="ghost" label="Clear" loading={busy === 'clear'} onPress={() => save('clear')} style={{ marginRight: 'auto' }} />
        <Button tone="danger" label="Absent" loading={busy === 'absent'} onPress={() => save('absent')} style={{ marginRight: 8 }} />
        <Button icon="check" label="Present" loading={busy === 'present'} onPress={() => save('present')} /></>}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Time in (optional)" value={f.in} onChangeText={(v) => setF((x) => ({ ...x, in: v }))} placeholder="07:45" style={{ flex: 1 }} />
        <Field label="Time out (optional)" value={f.out} onChangeText={(v) => setF((x) => ({ ...x, out: v }))} placeholder="16:30" style={{ flex: 1 }} />
      </View>
      <Field label="Note" value={f.note} onChangeText={(v) => setF((x) => ({ ...x, note: v }))} placeholder="e.g. Phone battery was flat" />
      <ErrorBanner message={err} />
      <Muted>Your name is saved with the change, and what was there before is kept.</Muted>
      {(log.data || []).map((x) => <Muted key={x.at} style={{ fontSize: 12, marginTop: 4 }}>{hm(x.at)} {x.by}: {was(x.before)} → {x.after ? was(x.after) : 'cleared'}{x.note ? ` · ${x.note}` : ''}</Muted>)}
    </Sheet>
  );
}

// ── Office: decide leave ───────────────────────────────────────────────────────────────────
function LeaveDesk() {
  const c = useColors();
  const r = useLoad(() => rpc('staff_register', {}), []);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const [reject, setReject] = useState(null);
  const [add, setAdd] = useState(false);
  const d = r.data || {};
  const finish = (q, res) => { setDone({ ...res, name: q?.name }); r.reload(); };
  const decide = async (q, status, note) => {
    setBusy(q.id); setErr('');
    try { finish(q, await rpc('leave_decide', { p_id: q.id, p_status: status, p_note: note || null })); } catch (e) { setErr(e.message); setBusy(''); if (note) throw e; }
    setBusy('');
  };
  const cover = async () => {
    setBusy('cover'); setErr('');
    try {
      const rows = await rpc('leave_cover', { p_from: done.starts_on > todayKE() ? done.starts_on : todayKE(), p_to: addDays(done.starts_on > todayKE() ? done.starts_on : todayKE(), 13) });
      let given = 0; let none = 0;
      for (const x of (rows || []).filter((y) => y.teacher_id === done.teacher_id && y.uncovered > 0)) {
        const a = await rpc('auto_cover', { p_date: x.date, p_teacher: x.teacher_id }); // one day at a time: each changes who is free
        given += a.assigned; none += a.none_free;
      }
      setDone((x) => ({ ...x, lessons: 0, covered: `${given} lesson${given === 1 ? '' : 's'} given to free teachers${none ? `; ${none} had nobody free` : ''}.` }));
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row' }}><Button small icon="plus" tone="secondary" label="Record leave for someone" onPress={() => setAdd(true)} /></View>
      <ErrorBanner message={err || r.error} onRetry={r.error ? r.reload : undefined} />
      {done && (
        <Card style={{ marginTop: space.sm, borderColor: c.success }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>Leave {done.status}{done.name ? ` for ${done.name}` : ''}</Text>
          {done.lessons > 0 && <Muted>{done.lessons} lesson{done.lessons === 1 ? ' needs' : 's need'} cover.</Muted>}
          {!!done.covered && <Muted>{done.covered}</Muted>}
          {!!done.payroll_already && <InfoBanner tone="warning" message={`This leave is unpaid and the ${done.payroll_already} payroll is already prepared. Rebuild it while it is a draft, or adjust the payslip.`} />}
          {done.lessons > 0 && <Button small icon="auto-fix" label="Arrange cover (next 2 weeks)" loading={busy === 'cover'} onPress={cover} style={{ marginTop: 6, alignSelf: 'flex-start' }} />}
        </Card>
      )}
      {r.data && !(d.leave || []).length && <EmptyState icon="beach" title="No leave requests" message="Requests from staff appear here." />}
      {(d.leave || []).map((q) => (
        <Card key={q.id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{q.name}</Text>
              <Text style={[type.body, { color: c.text }]}>{q.type_name}{q.paid ? '' : ' (no pay)'} · {days(q.days)} · {fmtDate(q.starts_on)}{q.ends_on !== q.starts_on ? ` – ${fmtDate(q.ends_on)}` : ''}{halfText(q)}</Text>
              {!!q.reason && <Muted>{q.reason}</Muted>}
              {!!q.decided_by_name && <Muted style={{ fontSize: 12 }}>{q.status} by {q.decided_by_name}{q.decision_note ? `: ${q.decision_note}` : ''}</Muted>}
            </View>
            <Badge label={q.status} tone={LEAVE_TONE[q.status]} />
          </View>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
            {q.status === 'pending' && <Button small icon="check" label="Approve" loading={busy === q.id} disabled={!!busy} onPress={() => decide(q, 'approved')} />}
            {q.status === 'pending' && <Button small tone="secondary" label="Decline" disabled={!!busy} onPress={() => setReject(q)} />}
            {q.status === 'approved' && q.ends_on >= todayKE() && <Button small tone="ghost" label="Cancel this leave" loading={busy === q.id} onPress={async () => { setBusy(q.id); setErr(''); try { await rpc('leave_cancel', { p_id: q.id }); r.reload(); } catch (e) { setErr(e.message); } setBusy(''); }} />}
          </View>
        </Card>
      ))}
      <ReasonPrompt visible={!!reject} title="Decline leave" message="The staff member sees this note." confirmLabel="Decline" danger minLength={3} onClose={() => setReject(null)} onSubmit={(note) => decide(reject, 'rejected', note)} />
      {add && <LeaveForm types={(d.types || []).filter((t) => t.active)} people={d.people || []} onClose={() => setAdd(false)} onSaved={(res) => { setAdd(false); finish(null, res); }} />}
    </View>
  );
}

// ── Office: report ────────────────────────────────────────────────────────────────────────
function Report() {
  const [range, setRange] = useState(initialRange('month'));
  const r = useLoad(() => (validRange(range) ? rpc('staff_att_report', { p_from: range.from, p_to: range.to }) : Promise.resolve(null)), [range.from, range.to]);
  const [err, setErr] = useState('');
  const d = r.data || {};
  const cols = [['name', 'Name'], ['job', 'Job'], ['present', 'Days in'], ['absent', 'Absent'], ['leave', 'On leave'], ['late', 'Times late'], ['late_min', 'Minutes late'], ['hours', 'Hours']];
  const save = async () => { setErr(''); try { await exportTable(`staff-attendance-${range.from}-${range.to}`, cols.map((x) => x[1]), (d.rows || []).map((x) => cols.map(([k]) => x[k]))); } catch (e) { setErr(e.message); } };
  return (
    <View style={{ marginTop: space.md }}>
      <RangePicker value={range} onChange={setRange} />
      <ErrorBanner message={err || r.error} />
      <Muted>{d.days ?? 0} school days with anyone clocked in. Holidays and days nobody was in are not counted as absence.</Muted>
      <View style={{ flexDirection: 'row', marginTop: 6 }}><Button small tone="secondary" icon="download" label="Export" disabled={!(d.rows || []).length} onPress={save} /></View>
      <DataTable keyField="person_key" rows={d.rows || []} columns={cols.map(([key, label]) => ({ key, label, flex: key === 'name' ? 2 : 1, align: ['name', 'job'].includes(key) ? undefined : 'right' }))} />
    </View>
  );
}

// ── The screen left open at the office: a code and QR that change every 30 seconds ────────────
function AwakeWhileOpen() { useKeepAwake(); return null; }
function CodeScreen() {
  const c = useColors();
  const [x, setX] = useState(null);
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState('');
  const until = useRef(0);
  const busy = useRef(false);
  useEffect(() => {
    let on = true;
    const load = async () => {
      if (busy.current) return;
      busy.current = true;
      try { const r = await rpc('staff_clock_code'); if (on) { until.current = Date.now() + r.seconds * 1000; setX(r); setErr(''); } }
      catch (e) { if (on) { setErr(e.message); until.current = Date.now() + 10000; } }
      busy.current = false;
    };
    load();
    const t = setInterval(() => { const s = Math.ceil((until.current - Date.now()) / 1000); setLeft(Math.max(s, 0)); if (s <= 0) load(); }, 500);
    return () => { on = false; clearInterval(t); };
  }, []);
  return (
    <Card style={{ marginTop: space.md, alignItems: 'center' }}>
      <AwakeWhileOpen />
      <Text style={[type.heading, { color: c.text }]}>{x?.school || 'Staff clock-in'}</Text>
      <Muted>Scan with the phone camera, or type the code in School360 → Staff attendance.</Muted>
      <ErrorBanner message={err} />
      {!!x && !err && (<>
        <View style={{ backgroundColor: '#fff', padding: 14, borderRadius: radius.lg, marginVertical: space.md }}><QrView value={`school360://clock/${x.code}`} size={230} /></View>
        <Text accessibilityLabel={`Code ${x.code.split('').join(' ')}`} style={{ color: c.primary, fontSize: 52, fontWeight: '800', letterSpacing: 8 }}>{x.code}</Text>
        <Muted>New code in {left} seconds</Muted>
      </>)}
      <Muted style={{ fontSize: 12, marginTop: space.md, textAlign: 'center' }}>Leave this open on a computer or tablet at the office. An old photo of the code does not work.</Muted>
    </Card>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────
function Settings() {
  const r = useLoad(() => rpc('staff_register', {}), []);
  const [f, setF] = useState(null);
  const [types, setTypes] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!r.data?.settings) return;
    const s = r.data.settings;
    setF({ ...s, lat: s.lat == null ? '' : String(s.lat), lng: s.lng == null ? '' : String(s.lng), radius_m: String(s.radius_m), grace_min: String(s.grace_min), work_start: t5(s.work_start), work_end: t5(s.work_end) });
    setTypes((r.data.types || []).map((t) => ({ ...t, days_per_year: t.days_per_year == null ? '' : String(Number(t.days_per_year)) })));
  }, [r.data]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const here = async () => {
    setBusy('here'); setErr(''); setMsg('');
    try { const p = await whereAmI(); setF((x) => ({ ...x, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) })); setMsg(`Location found (accurate to about ${Math.round(p.accuracy || 0)} m). Save to use it.`); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const save = async () => {
    setErr(''); setMsg('');
    if (![f.work_start, f.work_end].every(isTime)) { setErr('Enter times like 07:30.'); return; }
    if (!f.work_days.length) { setErr('Choose the working days.'); return; }
    if (types.some((t) => t.days_per_year !== '' && Number.isNaN(Number(t.days_per_year)))) { setErr('Leave days must be a number.'); return; }
    setBusy('save');
    try { await rpc('staff_save_settings', { p: { ...f, types } }); setMsg('Saved.'); await r.reload(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  if (!f) return <View style={{ marginTop: space.md }}><ErrorBanner message={r.error} onRetry={r.reload} /><Muted>Loading…</Muted></View>;
  const upd = (i, k) => (v) => setTypes((l) => l.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  return (
    <View style={{ marginTop: space.md }}>
      <Card>
        <SectionTitle style={{ marginTop: 0 }}>Clocking in</SectionTitle>
        <Toggle label="By location (the phone must be at school)" value={f.by_location} onChange={set('by_location')} />
        {f.by_location && (<>
          <Muted>Stand at the middle of the school and tap the button.</Muted>
          <Button small tone="secondary" icon="crosshairs-gps" label="Use my location now" loading={busy === 'here'} onPress={here} style={{ alignSelf: 'flex-start', marginVertical: 6 }} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Latitude" value={f.lat} onChangeText={set('lat')} style={{ flex: 1 }} />
            <Field label="Longitude" value={f.lng} onChangeText={set('lng')} style={{ flex: 1 }} />
            <Field label="Within (metres)" value={f.radius_m} onChangeText={set('radius_m')} keyboardType="numeric" style={{ flex: 1 }} />
          </View>
        </>)}
        <Toggle label="By the code on the office screen" value={f.by_code} onChange={set('by_code')} />
        {f.by_code && <Toggle label="With the code, also check the phone is at school" value={f.code_needs_location} onChange={set('code_needs_location')} />}
        {f.by_code && f.code_needs_location && !(f.lat && f.lng) && <InfoBanner tone="warning" message="This check starts once the school’s location is saved. Turn on By location, tap Use my location now, then save." />}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
          <Field label="Work starts" value={f.work_start} onChangeText={set('work_start')} style={{ flex: 1 }} />
          <Field label="Late after (min)" value={f.grace_min} onChangeText={set('grace_min')} keyboardType="numeric" style={{ flex: 1 }} />
          <Field label="Work ends" value={f.work_end} onChangeText={set('work_end')} style={{ flex: 1 }} />
        </View>
        <MultiChips label="Working days" options={WEEK} value={f.work_days} onChange={set('work_days')} />
      </Card>
      <Holidays />
      <Card style={{ marginTop: space.sm }}>
        <SectionTitle style={{ marginTop: 0 }}>Types of leave</SectionTitle>
        <Muted>The numbers are starting points from the Employment Act. Check them against your staff contracts. Leave days empty for no limit.</Muted>
        {types.map((t, i) => (
          <View key={t.id || `new${i}`} style={{ marginTop: space.md }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Name" value={t.name} onChangeText={upd(i, 'name')} style={{ flex: 2, marginBottom: 0 }} />
              <Field label="Days a year" value={t.days_per_year} onChangeText={upd(i, 'days_per_year')} keyboardType="numeric" placeholder="No limit" style={{ flex: 1, marginBottom: 0 }} />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {[['paid', 'Paid'], ['calendar_days', 'Weekends count'], ['active', 'In use']].map(([k, label]) => <Pressable key={k} onPress={() => upd(i, k)(!t[k])} accessibilityRole="checkbox" accessibilityState={{ checked: !!t[k] }}><Badge icon={t[k] ? 'check' : undefined} tone={t[k] ? 'success' : 'neutral'} label={label} /></Pressable>)}
            </View>
          </View>
        ))}
        <Button small tone="ghost" icon="plus" label="Add a type" onPress={() => setTypes((l) => [...l, { name: '', days_per_year: '', paid: true, calendar_days: false, active: true }])} style={{ alignSelf: 'flex-start', marginTop: space.sm }} />
      </Card>
      <ErrorBanner message={err} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <Button icon="content-save-outline" label="Save" loading={busy === 'save'} onPress={save} style={{ marginTop: space.md, alignSelf: 'flex-start' }} />
    </View>
  );
}

// Public holidays and the school's own days off: not counted as leave, late or uncovered lessons.
function Holidays() {
  const c = useColors();
  const [year, setYear] = useState(Number(todayKE().slice(0, 4)));
  const l = useLoad(() => rpc('staff_holiday_list', { p_year: year }), [year]);
  const [day, setDay] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const save = async (d, n, off) => {
    if (!isISODate(d)) { setErr('Enter the day as YYYY-MM-DD.'); return; }
    setBusy(d); setErr('');
    try { await rpc('staff_holiday_save', { p_day: d, p_name: n, p_off: off }); setDay(''); setName(''); await l.reload(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <Card style={{ marginTop: space.sm }}>
      <SectionTitle style={{ marginTop: 0 }}>Days off in {year}</SectionTitle>
      <Muted>Not counted as leave, and nobody is late. Kenya’s fixed public holidays are filled in. Add Idd days and any extra holiday the Government announces.</Muted>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
        <Button small tone="ghost" icon="chevron-left" label={String(year - 1)} onPress={() => setYear(year - 1)} />
        <Button small tone="ghost" icon="chevron-right" label={String(year + 1)} onPress={() => setYear(year + 1)} />
      </View>
      {(l.data || []).map((h) => (
        <View key={h.day} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
          <Text style={[type.body, { color: h.off ? c.text : c.muted, flex: 1 }]}>{fmtDate(h.day)} · {h.name}{h.off ? '' : ' (school works)'}</Text>
          {h.own ? <Button small tone="ghost" label="Undo" loading={busy === h.day} onPress={() => save(h.day, h.name, null)} />
            : <Button small tone="ghost" label="We work" loading={busy === h.day} onPress={() => save(h.day, h.name, false)} />}
        </View>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: space.sm }}>
        <Field label="Day" value={day} onChangeText={setDay} placeholder="YYYY-MM-DD" style={{ flex: 1, marginBottom: 0 }} />
        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Idd-ul-Fitr" style={{ flex: 2, marginBottom: 0 }} />
        <Button label="Add" loading={!!day && busy === day} disabled={!day || name.trim().length < 2} onPress={() => save(day, name, true)} />
      </View>
      <ErrorBanner message={err || l.error} />
    </Card>
  );
}

// ── Opened by scanning the office QR code (school360://clock/123456) ──────────────────────────
export function ClockByCode({ navigation, route }) {
  const c = useColors();
  const code = String(route?.params?.code || '');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [today, setToday] = useState(undefined);
  const warm = useWarmLocation();
  const needsLoc = useRef(false);
  useEffect(() => { rpc('my_staff_home').then((h) => { needsLoc.current = !!h?.settings?.code_needs_location; if (needsLoc.current) warm().catch(() => {}); setToday(h?.staff ? h.today || {} : null); }).catch((e) => setRes({ ok: false, error: e.message })); }, []);
  const go = async (action) => {
    setBusy(true);
    try { setRes({ ...(await rpc('staff_clock', { p_action: action, p_method: 'code', p_code: code, ...locArgs(needsLoc.current ? await warm() : null) })), action }); } catch (e) { setRes({ ok: false, error: e.message }); }
    setBusy(false);
  };
  const { user } = useUser();
  const home = () => navigation.reset({ index: 0, routes: [{ name: user?.role === 'admin' ? 'AdminHome' : 'TeacherTabs' }] });
  return (
    <FinPage title="Staff clock-in" maxWidth={520}>
      {today === null && <InfoBanner message="Sign in with a staff account to clock in." />}
      {today && !res && (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.body, { color: c.text }]}>{today.in_at ? `You clocked in at ${hm(today.in_at)}.` : 'You have not clocked in today.'}</Text>
          <Button icon={today.in_at ? 'logout' : 'login'} label={today.in_at ? 'Clock out' : 'Clock in'} loading={busy} onPress={() => go(today.in_at ? 'out' : 'in')} style={{ marginTop: space.md }} />
        </Card>
      )}
      {res && (res.ok
        ? <InfoBanner tone="success" icon="check-circle-outline" style={{ marginTop: space.md }} message={res.action === 'out' ? `Clocked out at ${hm(res.out_at)}.` : `Clocked in at ${hm(res.in_at)}${res.late_min ? `, ${res.late_min} minutes late` : ''}.`} />
        : <ErrorBanner message={res.error} />)}
      <Button tone="secondary" label="Open School360" onPress={home} style={{ marginTop: space.md }} />
    </FinPage>
  );
}
