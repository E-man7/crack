// Boarding: dormitories and beds, roll call (morning / evening / night),
// exeats with gate passes (QR-verifiable, parent told on leaving and
// returning), sick bay, and pocket money. Plus the parent's boarding card.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, ReasonPrompt, Sheet, StudentField } from '../finance/ui';
import { formatKes, loadRoster, classesOf, loadSchoolDoc, METHODS, useLoad } from '../finance/lib';
import { gatePassHtml, printHtml } from '../finance/docs';
import { HubTile, Segments } from './ui';
import { flushSms, fmtWhen, keToIso, rpc, todayKE, useStaffTools } from './lib';

const SESSIONS = [{ value: 'morning', label: 'Morning' }, { value: 'evening', label: 'Evening prep' }, { value: 'night', label: 'Lights out' }];
const MARKS = [
  { value: 'present', label: 'Present', icon: 'check', tone: 'success' },
  { value: 'absent', label: 'Missing', icon: 'alert', tone: 'danger' },
  { value: 'exeat', label: 'On exeat', icon: 'exit-run', tone: 'info' },
  { value: 'sick_bay', label: 'Sick bay', icon: 'medical-bag', tone: 'warning' },
  { value: 'excused', label: 'Excused', icon: 'account-clock', tone: 'neutral' },
];
const EXEAT_KINDS = [
  { value: 'exeat', label: 'Exeat' }, { value: 'half_term', label: 'Half term' }, { value: 'medical', label: 'Medical' },
  { value: 'emergency', label: 'Emergency' }, { value: 'visiting', label: 'Visiting day' }, { value: 'closing', label: 'Closing' },
  { value: 'suspension', label: 'Suspension' }, { value: 'other', label: 'Other' },
];
const SICK_ACTIONS = [
  { value: 'returned_to_class', label: 'Back to class' }, { value: 'rest_in_dorm', label: 'Rest in dorm' },
  { value: 'admitted', label: 'Admitted to sick bay' }, { value: 'sent_home', label: 'Sent home' }, { value: 'referred', label: 'Referred to hospital' },
];
const EXEAT_TONE = { requested: 'warning', approved: 'info', out: 'danger', returned: 'success', rejected: 'neutral', cancelled: 'neutral' };
const ask = (title, msg, ok = 'OK') => new Promise((resolve) => {
  if (Platform.OS === 'web') { resolve(window.confirm(`${title}\n\n${msg}`)); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel', onPress: () => resolve(false) }, { text: ok, onPress: () => resolve(true) }]);
});
async function loadDorms() {
  const sid = await rpc('current_school_id');
  const { data, error } = await supabase.from('dormitories').select('*').eq('school_id', sid).order('name');
  if (error) throw error;
  return data || [];
}
async function nameMap() {
  const roster = await loadRoster();
  const m = Object.fromEntries(roster.map((r) => [r.adm_no, r]));
  return (a) => m[a] || { adm_no: a, name: a, class: '' };
}

// ── Hub ────────────────────────────────────────────────────────────────────────────────
export default function BoardingHome({ navigation }) {
  const c = useColors();
  const tools = useStaffTools();
  const { data: d, error, loading, refreshing, refresh } = useLoad(() => rpc('boarding_dashboard'), []);
  const go = (s, p) => navigation.navigate(s, p);
  const dorms = d?.dorms || [];
  const cap = dorms.reduce((a, x) => a + Number(x.capacity || 0), 0);
  return (
    <FinPage title="Boarding" subtitle="Dormitories, roll call, exeats, sick bay and pocket money." refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}>
      {d && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.md }}>
            <StatTile label="Boarders" value={`${d.boarders}${cap ? ` / ${cap} beds` : ''}`} icon="bunk-bed-outline" />
            <StatTile label="Out on exeat" value={String(d.out_now)} icon="exit-run" tone="info" />
            <StatTile label="Overdue back" value={String((d.overdue || []).length)} icon="clock-alert-outline" tone={(d.overdue || []).length ? 'danger' : 'success'} />
            <StatTile label="In sick bay" value={String((d.in_sickbay || []).length)} icon="medical-bag" tone="warning" />
          </View>
          {d.unassigned > 0 && <InfoBanner tone="warning" message={`${d.unassigned} boarder(s) have no dormitory yet.`} style={{ marginTop: space.sm }}>
            <Button small tone="secondary" label="Allocate" onPress={() => go('SchDorms')} /></InfoBanner>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
            <HubTile icon="clipboard-check-outline" label="Roll call" hint="Morning, evening prep and lights-out checks per dorm" onPress={() => go('SchRollcall')} />
            <HubTile icon="exit-run" label="Exeats & gate passes" hint="Requests, approvals, sign out and back in" badge={d.requests} onPress={() => go('SchExeats')} />
            <HubTile icon="medical-bag" label="Sick bay" hint="Visits, treatment, admissions; parents told" onPress={() => go('SchSickbay')} tone="warning" />
            <HubTile icon="wallet-outline" label="Pocket money" hint={`Held for students: ${formatKes(d.pocket_total)}`} onPress={() => go('SchPocket')} tone="success" />
            {tools?.can_manage_boarding && <HubTile icon="bunk-bed-outline" label="Dormitories & beds" hint="Houses, capacity, patrons, who sleeps where" onPress={() => go('SchDorms')} />}
          </View>
          {(d.overdue || []).length > 0 && (
            <>
              <SectionTitle>Overdue back from exeat</SectionTitle>
              <DataTable rows={d.overdue} onRowPress={() => go('SchExeats', { tab: 'out' })} columns={[
                { key: 'name', label: 'Student', flex: 2 }, { key: 'pass_no', label: 'Pass' },
                { key: 'due_back', label: 'Was due', render: (x) => fmtWhen(x.due_back) }, { key: 'picked_phone', label: 'Contact', render: (x) => x.picked_phone || '—' },
              ]} />
            </>
          )}
          {(d.missing_last_night || []).length > 0 && (
            <>
              <SectionTitle>Missing at roll call (last 24 h)</SectionTitle>
              <DataTable rows={d.missing_last_night.map((x, i) => ({ ...x, id: `${x.adm_no}${i}` }))} columns={[
                { key: 'name', label: 'Student', flex: 2 }, { key: 'dorm', label: 'Dorm' }, { key: 'session', label: 'Roll call' },
              ]} />
            </>
          )}
          <SectionTitle>Dormitories</SectionTitle>
          {!dorms.length ? <Muted>No dormitories yet.{tools?.can_manage_boarding ? ' Add them under Dormitories & beds.' : ''}</Muted> : dorms.map((x) => {
            const full = x.capacity ? Math.min(1, x.occupied / x.capacity) : 0;
            return (
              <Card key={x.id} style={{ marginBottom: space.sm }} onPress={() => go('SchRollcall', { dormId: x.id })}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{x.name} <Text style={{ color: c.muted }}>· {x.gender}</Text></Text>
                  <Text style={[type.body, { color: c.text }]}>{x.occupied}{x.capacity ? ` / ${x.capacity}` : ''}</Text>
                </View>
                {!!x.capacity && <View style={[styles.bar, { backgroundColor: c.border }]}><View style={{ width: `${full * 100}%`, height: '100%', backgroundColor: full >= 1 ? c.danger : c.primary, borderRadius: 4 }} /></View>}
                <Muted>{x.patron ? `Patron: ${x.patron}` : 'No patron set'}{x.last_rollcall ? ` · Last roll call ${x.last_rollcall.session} ${x.last_rollcall.day}: ${x.last_rollcall.present} present, ${x.last_rollcall.missing} missing` : ' · No roll call yet'}</Muted>
              </Card>
            );
          })}
        </>
      )}
    </FinPage>
  );
}

// ── Dormitories & allocation ─────────────────────────────────────────────────────────────────
export function Dorms() {
  const tools = useStaffTools();
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(null);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const [dorms, dash, unassigned] = await Promise.all([loadDorms(), rpc('boarding_dashboard'), rpc('unassigned_boarders')]);
    const occ = Object.fromEntries((dash?.dorms || []).map((x) => [x.id, x.occupied]));
    return { dorms: dorms.map((x) => ({ ...x, occupied: occ[x.id] || 0 })), unassigned: unassigned || [] };
  }, []);
  const can = !!tools?.can_manage_boarding;
  return (
    <FinPage title="Dormitories & beds" subtitle="Who sleeps where. Adding a student here bills them as a boarder." refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={can ? <Button small icon="plus" label="Add dormitory" onPress={() => setEdit({})} /> : null}>
      {!can && <InfoBanner message="Only the Boarding Master, Matron, Patron, Principal or Director can change dorms." style={{ marginTop: space.md }} />}
      <DataTable rows={data?.dorms || []} onRowPress={setOpen} empty={{ title: 'No dormitories yet' }} columns={[
        { key: 'name', label: 'Dormitory', flex: 2 },
        { key: 'gender', label: 'For' },
        { key: 'occupied', label: 'Beds used', align: 'right', render: (x) => `${x.occupied}${x.capacity ? ` / ${x.capacity}` : ''}` },
        { key: 'patron', label: 'Patron', flex: 2, render: (x) => [x.patron, x.patron_phone].filter(Boolean).join(' · ') || '—' },
        { key: 'active', label: '', render: (x) => (x.active ? null : <Badge label="Closed" />) },
      ]} />
      {(data?.unassigned || []).length > 0 && (
        <>
          <SectionTitle>Boarders without a dorm ({data.unassigned.length})</SectionTitle>
          <DataTable rows={data.unassigned} keyField="adm_no" limit={300} columns={[{ key: 'name', label: 'Student', flex: 2 }, { key: 'adm_no', label: 'Adm' }, { key: 'class', label: 'Class' }]} />
          <Muted>Open a dormitory to add them.</Muted>
        </>
      )}
      {edit && <DormSheet value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {open && <DormMembers dorm={open} can={can} unassigned={data?.unassigned || []} onEdit={() => { setEdit(open); setOpen(null); }} onClose={() => { setOpen(null); reload(); }} />}
    </FinPage>
  );
}
function DormSheet({ value, onClose, onSaved }) {
  const [f, setF] = useState({ name: '', gender: 'mixed', capacity: '', patron: '', patron_phone: '', notes: '', active: true, ...value, capacity: value.capacity ? String(value.capacity) : '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.name.trim()) { setErr('Name the dormitory.'); return; }
    setBusy(true); setErr('');
    const sid = await rpc('current_school_id');
    const row = { name: f.name.trim(), gender: f.gender, capacity: Number(f.capacity) || 0, patron: f.patron || null, patron_phone: f.patron_phone || null, notes: f.notes || null, active: f.active };
    const { error } = value.id ? await supabase.from('dormitories').update(row).eq('id', value.id) : await supabase.from('dormitories').insert({ ...row, school_id: sid });
    setBusy(false);
    if (error) setErr(error.message); else onSaved();
  };
  return (
    <Sheet visible title={value.id ? `Edit ${value.name}` : 'New dormitory'} onClose={onClose}
      footer={<>{value.id && <Button label={f.active ? 'Close dorm' : 'Reopen'} tone="ghost" onPress={() => setF({ ...f, active: !f.active })} style={{ marginRight: 8 }} />}<Button label="Save" onPress={save} loading={busy} /></>}>
      <Field label="Name" value={f.name} onChangeText={set('name')} placeholder="e.g. Kilimanjaro" />
      <LabeledChips label="For" value={f.gender} onChange={set('gender')} options={[{ value: 'boys', label: 'Boys' }, { value: 'girls', label: 'Girls' }, { value: 'mixed', label: 'Mixed' }]} />
      <Field label="Beds (capacity)" value={f.capacity} onChangeText={(v) => set('capacity')(v.replace(/\D/g, ''))} keyboardType="number-pad" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Patron / matron" value={f.patron || ''} onChangeText={set('patron')} style={{ flex: 1 }} />
        <Field label="Patron phone" value={f.patron_phone || ''} onChangeText={set('patron_phone')} keyboardType="phone-pad" style={{ flex: 1 }} />
      </View>
      <Field label="Notes" value={f.notes || ''} onChangeText={set('notes')} multiline />
      {!f.active && <InfoBanner tone="warning" message="Closed dorms are hidden from roll call." />}
      <ErrorBanner message={err} />
    </Sheet>
  );
}
function DormMembers({ dorm, can, unassigned, onEdit, onClose }) {
  const c = useColors();
  const [rows, setRows] = useState(null);
  const [pick, setPick] = useState(null);
  const [bed, setBed] = useState('');
  const [cls, setCls] = useState('');
  const [classes, setClasses] = useState([]);
  const [err, setErr] = useState('');
  const load = async () => {
    const { data, error } = await supabase.from('boarders').select('*').eq('dorm_id', dorm.id).order('bed_no');
    if (error) { setErr(error.message); return; }
    const who = await nameMap();
    setRows((data || []).map((b) => ({ ...b, ...who(b.adm_no), bed_no: b.bed_no })));
  };
  useEffect(() => { load(); loadRoster().then((r) => setClasses(classesOf(r))).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async (list) => {
    setErr('');
    const room = dorm.capacity ? dorm.capacity - (rows || []).length : Infinity;
    if (list.length > room) { setErr(`Only ${room} bed(s) left in ${dorm.name}.`); return; }
    const sid = await rpc('current_school_id');
    const { error } = await supabase.from('boarders').upsert(list.map((s) => ({
      adm_no: s.adm_no, school_id: sid, dorm_id: dorm.id, bed_no: list.length === 1 ? (bed.trim() || null) : null,
    })));
    if (error) setErr(error.message); else { setPick(null); setBed(''); load(); }
  };
  const addClass = async () => {
    const roster = await loadRoster();
    const taken = new Set((rows || []).map((r) => r.adm_no));
    const list = roster.filter((r) => r.class === cls && !taken.has(r.adm_no));
    if (!list.length) { setErr('Everyone in that class is already here.'); return; }
    if (await ask(`Add ${list.length} students?`, `All of ${cls} will be boarders in ${dorm.name} and billed as boarders.`, 'Add')) add(list);
  };
  const setBedNo = async (r, v) => { await supabase.from('boarders').update({ bed_no: v || null }).eq('adm_no', r.adm_no); };
  const remove = async (r) => {
    if (!(await ask(`Remove ${r.name}?`, 'They become a day scholar for billing. To move dorms, add them to the other dorm instead.', 'Remove'))) return;
    const { error } = await supabase.from('boarders').delete().eq('adm_no', r.adm_no);
    if (error) setErr(error.message); else load();
  };
  const unassignedNotHere = unassigned.filter((u) => !(rows || []).some((r) => r.adm_no === u.adm_no));
  return (
    <Sheet visible title={dorm.name} subtitle={`${(rows || []).length}${dorm.capacity ? ` / ${dorm.capacity}` : ''} beds used`} onClose={onClose} maxWidth={680}
      footer={can ? <Button label="Edit dorm" tone="secondary" icon="pencil-outline" onPress={onEdit} /> : null}>
      {can && (
        <Card style={{ marginBottom: space.md }}>
          <StudentField label="Add a student" value={pick} onChange={setPick} />
          {pick && (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
              <Field label="Bed no." value={bed} onChangeText={setBed} style={{ flex: 1 }} placeholder="e.g. 12A" />
              <Button label="Add" onPress={() => add([pick])} style={{ marginBottom: space.md }} />
            </View>
          )}
          {unassignedNotHere.length > 0 && (
            <>
              <Muted style={{ marginBottom: 6 }}>Boarders without a dorm — tap to add:</Muted>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {unassignedNotHere.slice(0, 40).map((u) => <Button key={u.adm_no} small tone="secondary" icon="plus" label={`${u.name} (${u.class})`} onPress={() => add([u])} />)}
              </View>
            </>
          )}
          <LabeledChips label="Or add a whole class" value={cls} onChange={setCls} options={classes} style={{ marginTop: space.md }} />
          {!!cls && <Button small label={`Add all of ${cls}`} onPress={addClass} />}
        </Card>
      )}
      <ErrorBanner message={err} />
      {!rows ? <Muted>Loading…</Muted> : !rows.length ? <Muted>No one here yet.</Muted> : rows.map((r) => (
        <View key={r.adm_no} style={[styles.memberRow, { borderColor: c.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
            <Muted>{r.adm_no} · {r.class}</Muted>
          </View>
          <Field value={r.bed_no || ''} placeholder="Bed" editable={can} style={{ width: 80, marginBottom: 0 }}
            onChangeText={(v) => setRows((l) => l.map((x) => (x.adm_no === r.adm_no ? { ...x, bed_no: v } : x)))} onBlur={() => setBedNo(r, r.bed_no)} />
          {can && <Pressable onPress={() => remove(r)} accessibilityLabel={`Remove ${r.name}`} style={{ padding: 8 }}><Icon name="close" size={20} color={c.danger} /></Pressable>}
        </View>
      ))}
    </Sheet>
  );
}

// ── Roll call ────────────────────────────────────────────────────────────────────────────
export function Rollcall({ dormId }) {
  const c = useColors();
  const [dorms, setDorms] = useState(null);
  const [dorm, setDorm] = useState(dormId || '');
  const [session, setSession] = useState(() => { const h = new Date(Date.now() + 3 * 3600e3).getUTCHours(); return h < 12 ? 'morning' : h < 20 ? 'evening' : 'night'; });
  const [day, setDay] = useState(todayKE());
  const [marks, setMarks] = useState({});
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { loadDorms().then((d) => { const act = d.filter((x) => x.active); setDorms(act); if (!dorm && act[0]) setDorm(act[0].id); }).catch((e) => setErr(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sheet = useLoad(() => (dorm ? rpc('rollcall_sheet', { p_dorm: dorm, p_day: day, p_session: session }) : Promise.resolve(null)), [dorm, day, session]);
  useEffect(() => {
    const rows = sheet.data?.rows || [];
    setMarks(Object.fromEntries(rows.map((r) => [r.adm_no, r.saved || r.suggested || 'present'])));
    setNotes(Object.fromEntries(rows.map((r) => [r.adm_no, r.note || ''])));
  }, [sheet.data]);
  const rows = sheet.data?.rows || [];
  const count = (s) => rows.filter((r) => marks[r.adm_no] === s).length;
  const cycle = (adm) => setMarks((m) => {
    const order = MARKS.map((x) => x.value);
    return { ...m, [adm]: order[(order.indexOf(m[adm]) + 1) % order.length] };
  });
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await rpc('save_rollcall', { p_dorm: dorm, p_day: day, p_session: session,
        p_marks: rows.map((x) => ({ adm_no: x.adm_no, status: marks[x.adm_no], note: notes[x.adm_no] || null })) });
      await flushSms();
      Alert.alert('Roll call saved', `${r.present} present${r.missing?.length ? `, ${r.missing.length} missing: ${r.missing.map((m) => m.name).join(', ')}. Boarding staff have been alerted.` : '.'}`);
      sheet.reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <FinPage title="Roll call" subtitle="Tap a student to change: present → missing → exeat → sick bay → excused." error={sheet.error} onRetry={sheet.reload}>
      {dorms && !dorms.length && <InfoBanner message="No dormitories yet. Ask the Boarding Master to add them." style={{ marginTop: space.md }} />}
      {!!dorms?.length && (
        <View style={{ marginTop: space.md }}>
          <LabeledChips label="Dormitory" value={dorm} onChange={setDorm} options={dorms.map((d) => ({ value: d.id, label: d.name }))} />
          <LabeledChips label="Roll call" value={session} onChange={setSession} options={SESSIONS} />
          <Field label="Date" value={day} onChangeText={setDay} style={{ width: 160 }} autoCapitalize="none" />
        </View>
      )}
      {sheet.data?.rollcall && <InfoBanner tone="info" message={`Already taken by ${sheet.data.rollcall.taken_by_name || '—'} at ${fmtWhen(sheet.data.rollcall.taken_at)}. Saving again updates it.`} />}
      <ErrorBanner message={err} />
      {rows.length > 0 && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: space.sm }}>
            {MARKS.map((m) => <Badge key={m.value} tone={m.tone} icon={m.icon} label={`${m.label} ${count(m.value)}`} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: space.sm }}>
            <Button small tone="secondary" icon="check-all" label="Mark rest present" onPress={() => setMarks((m) => Object.fromEntries(rows.map((r) => [r.adm_no, ['exeat', 'sick_bay'].includes(m[r.adm_no]) ? m[r.adm_no] : 'present'])))} />
          </View>
          {rows.map((r) => {
            const m = MARKS.find((x) => x.value === marks[r.adm_no]) || MARKS[0];
            const col = m.tone === 'neutral' ? c.muted : c[m.tone];
            return (
              <View key={r.adm_no} style={[styles.rcRow, { borderColor: c.border }]}>
                <Pressable onPress={() => cycle(r.adm_no)} style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 10 }} accessibilityRole="button"
                  accessibilityLabel={`${r.name}: ${m.label}. Tap to change.`}>
                  <View style={[styles.rcIcon, { backgroundColor: `${col}22` }]}><Icon name={m.icon} size={20} color={col} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
                    <Muted>{r.bed_no ? `Bed ${r.bed_no} · ` : ''}{r.class} · {m.label}{r.suggested !== 'present' && !r.saved ? ' (auto)' : ''}</Muted>
                  </View>
                </Pressable>
                {marks[r.adm_no] !== 'present' && (
                  <Field value={notes[r.adm_no] || ''} onChangeText={(v) => setNotes((n) => ({ ...n, [r.adm_no]: v }))} placeholder="Note" style={{ width: 130, marginBottom: 0 }} />
                )}
              </View>
            );
          })}
          <Button label="Save roll call" icon="content-save-outline" onPress={save} loading={busy} style={{ marginTop: space.md }} />
        </>
      )}
      {dorm && !sheet.loading && !rows.length && <Muted style={{ marginTop: space.md }}>No boarders in this dorm yet.</Muted>}
    </FinPage>
  );
}

// ── Exeats ───────────────────────────────────────────────────────────────────────────────
export function Exeats({ tab: initialTab }) {
  const c = useColors();
  const tools = useStaffTools();
  const [tab, setTab] = useState(initialTab || 'requested');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('exeats').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(400);
    if (e) throw e;
    const who = await nameMap();
    return (rows || []).map((x) => ({ ...x, name: who(x.adm_no).name, class: who(x.adm_no).class }));
  }, []);
  const can = !!tools?.can_manage_boarding;
  const all = data || [];
  const lists = {
    requested: all.filter((x) => x.status === 'requested'),
    approved: all.filter((x) => x.status === 'approved'),
    out: all.filter((x) => x.status === 'out'),
    history: all.filter((x) => ['returned', 'rejected', 'cancelled'].includes(x.status)),
  };
  const now = Date.now();
  return (
    <FinPage title="Exeats & gate passes" subtitle="Every pass carries a QR the gate can scan. Parents get a message when the student leaves and comes back."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<Button small icon="plus" label="New exeat" onPress={() => setAdding(true)} />}>
      <Segments value={tab} onChange={setTab} options={[
        { value: 'requested', label: `Requests (${lists.requested.length})` }, { value: 'approved', label: `Approved (${lists.approved.length})` },
        { value: 'out', label: `Out now (${lists.out.length})` }, { value: 'history', label: 'History' }]} />
      <View style={{ marginTop: space.md }}>
        <DataTable rows={lists[tab]} onRowPress={setOpen} empty={{ title: 'Nothing here' }} columns={[
          { key: 'name', label: 'Student', flex: 2, render: (x) => `${x.name} (${x.class})` },
          { key: 'kind', label: 'Type', render: (x) => EXEAT_KINDS.find((k) => k.value === x.kind)?.label || x.kind },
          { key: 'leave_at', label: 'Leaves', render: (x) => fmtWhen(x.leave_at) },
          { key: 'due_back', label: 'Due back', render: (x) => <Text style={{ color: x.status === 'out' && x.due_back && new Date(x.due_back).getTime() < now ? c.danger : c.text }}>{fmtWhen(x.due_back)}</Text> },
          { key: 'status', label: 'Status', render: (x) => <Badge tone={EXEAT_TONE[x.status]} label={x.late ? 'returned late' : x.status} /> },
        ]} />
      </View>
      {adding && <ExeatForm staff onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {open && <ExeatSheet x={open} can={can} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); reload(); }} />}
    </FinPage>
  );
}
function ExeatSheet({ x, can, onClose, onChanged }) {
  const [reject, setReject] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const act = async (k, fn) => {
    setBusy(k); setErr('');
    try { await fn(); await flushSms(); onChanged(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const pass = async () => {
    setBusy('pdf');
    try { await printHtml(gatePassHtml(x, await loadSchoolDoc()), `gate-pass-${x.pass_no}`); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <Sheet visible title={`${x.name} · ${x.pass_no}`} subtitle={`${x.class} · ${EXEAT_KINDS.find((k) => k.value === x.kind)?.label}`} onClose={onClose}
      footer={<>
        {['approved', 'out'].includes(x.status) && <Button label="Gate pass PDF" tone="secondary" icon="qrcode" onPress={pass} loading={busy === 'pdf'} style={{ marginRight: 8 }} />}
        {x.status === 'requested' && can && <Button label="Reject" tone="ghost" onPress={() => setReject(true)} style={{ marginRight: 8 }} />}
        {x.status === 'requested' && can && <Button label="Approve" tone="success" onPress={() => act('ok', () => rpc('decide_exeat', { p_id: x.id, p_approve: true }))} loading={busy === 'ok'} />}
        {x.status === 'approved' && <Button label="Sign out at gate" icon="logout" onPress={() => act('out', () => rpc('exeat_gate', { p_id: x.id, p_action: 'out' }))} loading={busy === 'out'} />}
        {x.status === 'out' && <Button label="Signed back in" tone="success" icon="login" onPress={() => act('in', () => rpc('exeat_gate', { p_id: x.id, p_action: 'in' }))} loading={busy === 'in'} />}
      </>}>
      <View style={{ marginBottom: 6 }}><Badge tone={EXEAT_TONE[x.status]} label={x.late ? 'returned late' : x.status} /></View>
      <KV label="Reason" value={x.reason} />
      <KV label="Leaves" value={fmtWhen(x.leave_at)} />
      <KV label="Due back" value={fmtWhen(x.due_back)} strong />
      <KV label="Picked up by" value={[x.picked_by, x.picked_relation && `(${x.picked_relation})`].filter(Boolean).join(' ') || '—'} />
      <KV label="Phone / ID" value={[x.picked_phone, x.picked_id_no && `ID ${x.picked_id_no}`].filter(Boolean).join(' · ') || '—'} />
      <KV label="Requested by" value={`${x.requested_by_name || '—'}${x.requested_by_parent ? ' (parent, in app)' : ''}`} />
      {x.decided_by_name && <KV label={x.status === 'rejected' ? 'Rejected by' : 'Approved by'} value={`${x.decided_by_name} · ${fmtWhen(x.decided_at)}`} />}
      {x.decision_note && <KV label="Note" value={x.decision_note} />}
      {x.out_at && <KV label="Signed out" value={`${fmtWhen(x.out_at)} · ${x.out_by_name || ''}`} />}
      {x.in_at && <KV label="Back in" value={`${fmtWhen(x.in_at)} · ${x.in_by_name || ''}${x.late ? ' · LATE' : ''}`} />}
      {['requested', 'approved'].includes(x.status) && <Button small tone="ghost" label="Cancel this exeat" onPress={() => act('cancel', () => rpc('cancel_exeat', { p_id: x.id }))} style={{ marginTop: space.sm }} />}
      {x.status === 'requested' && !can && <Muted>Waiting for the Boarding Master or Principal to approve.</Muted>}
      <ErrorBanner message={err} />
      <ReasonPrompt visible={reject} title="Reject exeat" message="The parent sees this reason." confirmLabel="Reject" danger onClose={() => setReject(false)}
        onSubmit={(r) => rpc('decide_exeat', { p_id: x.id, p_approve: false, p_note: r }).then(onChanged)} minLength={3} />
    </Sheet>
  );
}
/** New exeat. Staff pick the student; parents pass admNo. */
export function ExeatForm({ staff, admNo, onClose, onSaved }) {
  const tomorrow = new Date(Date.now() + 27 * 3600e3).toISOString().slice(0, 10);
  const [student, setStudent] = useState(null);
  const [f, setF] = useState({ kind: 'exeat', reason: '', leave_date: todayKE(), leave_time: '16:00', back_date: tomorrow, back_time: '17:00',
    picked_by: '', picked_phone: '', picked_relation: '', picked_id_no: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setErr('');
    const adm = staff ? student?.adm_no : admNo;
    const leave = keToIso(f.leave_date, f.leave_time);
    const back = f.back_date ? keToIso(f.back_date, f.back_time || '17:00') : null;
    if (!adm) { setErr('Choose the student.'); return; }
    if (f.reason.trim().length < 3) { setErr('Give the reason.'); return; }
    if (!leave) { setErr('Leave date/time: use YYYY-MM-DD and HH:MM.'); return; }
    if (f.back_date && !back) { setErr('Return date/time: use YYYY-MM-DD and HH:MM.'); return; }
    if (back && back <= leave) { setErr('Return must be after leaving.'); return; }
    setBusy(true);
    try {
      const r = await rpc('request_exeat', { p_adm_no: adm, p_kind: f.kind, p_reason: f.reason.trim(), p_leave_at: leave, p_due_back: back,
        p_picked_by: f.picked_by, p_picked_phone: f.picked_phone, p_picked_relation: f.picked_relation, p_picked_id_no: f.picked_id_no });
      Alert.alert(r.status === 'approved' ? 'Exeat approved' : 'Request sent', `${r.pass_no}${r.status === 'approved' ? ' is ready. Print the gate pass from the list.' : ' is waiting for approval.'}`);
      onSaved();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={staff ? 'New exeat' : 'Request an exeat'} subtitle={staff ? 'Boarding staff\'s exeats are approved at once.' : 'The school approves it and you get a notification.'} onClose={onClose} maxWidth={600}
      footer={<Button label={staff ? 'Save' : 'Send request'} onPress={save} loading={busy} />}>
      {staff && <StudentField value={student} onChange={setStudent} />}
      <LabeledChips label="Type" value={f.kind} onChange={set('kind')} options={staff ? EXEAT_KINDS : EXEAT_KINDS.filter((k) => !['suspension', 'closing'].includes(k.value))} />
      <Field label="Reason" value={f.reason} onChangeText={set('reason')} multiline placeholder="e.g. Dental appointment at Kenyatta Hospital" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Leaves (date)" value={f.leave_date} onChangeText={set('leave_date')} style={{ flex: 3 }} autoCapitalize="none" />
        <Field label="Time" value={f.leave_time} onChangeText={set('leave_time')} style={{ flex: 2 }} autoCapitalize="none" />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Back by (date)" value={f.back_date} onChangeText={set('back_date')} style={{ flex: 3 }} autoCapitalize="none" />
        <Field label="Time" value={f.back_time} onChangeText={set('back_time')} style={{ flex: 2 }} autoCapitalize="none" />
      </View>
      <Field label="Picked up by" value={f.picked_by} onChangeText={set('picked_by')} placeholder="Full name" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Relationship" value={f.picked_relation} onChangeText={set('picked_relation')} style={{ flex: 1 }} placeholder="e.g. Mother" />
        <Field label="Phone" value={f.picked_phone} onChangeText={set('picked_phone')} keyboardType="phone-pad" style={{ flex: 1 }} />
      </View>
      <Field label="ID number (checked at the gate)" value={f.picked_id_no} onChangeText={set('picked_id_no')} keyboardType="number-pad" />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Sick bay ───────────────────────────────────────────────────────────────────────────────
export function Sickbay() {
  const tools = useStaffTools();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState('today');
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('sickbay_visits').select('*').eq('school_id', sid).order('visited_at', { ascending: false }).limit(500);
    if (e) throw e;
    const who = await nameMap();
    return (rows || []).map((v) => ({ ...v, name: who(v.adm_no).name, class: who(v.adm_no).class }));
  }, []);
  const can = !!tools?.can_sickbay;
  const today = todayKE();
  const rows = (data || []).filter((v) => filter === 'all' || (filter === 'admitted' ? v.action === 'admitted' && !v.discharged_at
    : new Date(new Date(v.visited_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10) === today));
  const frequent = useMemo(() => {
    const since = Date.now() - 30 * 864e5;
    const m = {};
    (data || []).filter((v) => new Date(v.visited_at).getTime() > since).forEach((v) => { m[v.adm_no] = m[v.adm_no] || { ...v, n: 0 }; m[v.adm_no].n += 1; });
    return Object.values(m).filter((x) => x.n >= 3).sort((a, b) => b.n - a.n);
  }, [data]);
  return (
    <FinPage title="Sick bay" subtitle="Record visits and treatment. Parents are told; serious cases also get an SMS."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={can ? <Button small icon="plus" label="Record visit" onPress={() => setAdding(true)} /> : null}>
      {!can && <InfoBanner message="Only the nurse, matron or boarding staff can record visits." style={{ marginTop: space.md }} />}
      {frequent.length > 0 && <InfoBanner tone="warning" style={{ marginTop: space.md }} message={`Frequent visitors (3+ in 30 days): ${frequent.map((f) => `${f.name} (${f.n})`).join(', ')}`} />}
      <Segments value={filter} onChange={setFilter} options={[{ value: 'today', label: 'Today' }, { value: 'admitted', label: 'Admitted now' }, { value: 'all', label: 'All' }]} />
      <View style={{ marginTop: space.md }}>
        <DataTable rows={rows} onRowPress={setOpen} empty={{ title: 'No visits' }} columns={[
          { key: 'name', label: 'Student', flex: 2, render: (v) => `${v.name} (${v.class})` },
          { key: 'visited_at', label: 'When', render: (v) => fmtWhen(v.visited_at) },
          { key: 'complaint', label: 'Complaint', flex: 2, render: (v) => (v.confidential ? 'Confidential' : v.complaint) },
          { key: 'action', label: 'Outcome', render: (v) => <Badge tone={v.action === 'admitted' && !v.discharged_at ? 'warning' : ['sent_home', 'referred'].includes(v.action) ? 'danger' : 'neutral'}
            label={`${SICK_ACTIONS.find((a) => a.value === v.action)?.label || v.action}${v.action === 'admitted' && v.discharged_at ? ' (discharged)' : ''}`} /> },
        ]} />
      </View>
      {adding && <SickForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {open && (
        <Sheet visible title={open.name} subtitle={fmtWhen(open.visited_at)} onClose={() => setOpen(null)}
          footer={can && open.action === 'admitted' && !open.discharged_at ? <Button label="Discharge" tone="success" onPress={async () => {
            try { await rpc('discharge_sickbay', { p_id: open.id }); setOpen(null); reload(); } catch (e) { Alert.alert('Could not discharge', e.message); }
          }} /> : null}>
          <KV label="Complaint" value={open.complaint} />
          {open.temperature != null && <KV label="Temperature" value={`${open.temperature} °C`} />}
          <KV label="Diagnosis" value={open.diagnosis || '—'} />
          <KV label="Treatment" value={open.treatment || '—'} />
          <KV label="Outcome" value={SICK_ACTIONS.find((a) => a.value === open.action)?.label} />
          <KV label="Seen by" value={open.attended_by_name || '—'} />
          <KV label="Parent told" value={open.parent_notified ? 'Yes' : 'No'} />
          {open.discharged_at && <KV label="Discharged" value={fmtWhen(open.discharged_at)} />}
        </Sheet>
      )}
    </FinPage>
  );
}
function SickForm({ onClose, onSaved }) {
  const c = useColors();
  const [s, setS] = useState(null);
  const [f, setF] = useState({ complaint: '', temperature: '', diagnosis: '', treatment: '', action: 'returned_to_class', notify: true, confidential: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    if (!s) { setErr('Choose the student.'); return; }
    if (f.complaint.trim().length < 2) { setErr('Describe the complaint.'); return; }
    const t = f.temperature ? Number(f.temperature) : null;
    if (t != null && (t < 30 || t > 45)) { setErr('Temperature looks wrong (°C).'); return; }
    setBusy(true); setErr('');
    try {
      await rpc('record_sickbay', { p_adm_no: s.adm_no, p_complaint: f.complaint, p_temperature: t, p_diagnosis: f.diagnosis, p_treatment: f.treatment,
        p_action: f.action, p_notify_parent: f.notify, p_confidential: f.confidential });
      await flushSms();
      onSaved();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const Toggle = ({ k, label }) => (
    <Pressable onPress={() => set(k)(!f[k])} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space.md }} accessibilityRole="checkbox" accessibilityState={{ checked: f[k] }}>
      <Icon name={f[k] ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={c.primary} />
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
    </Pressable>
  );
  return (
    <Sheet visible title="Sick bay visit" onClose={onClose} footer={<Button label="Save" onPress={save} loading={busy} />}>
      <StudentField value={s} onChange={setS} />
      <Field label="Complaint" value={f.complaint} onChangeText={set('complaint')} placeholder="e.g. Headache and fever" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Temp (°C)" value={f.temperature} onChangeText={(v) => set('temperature')(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
        <Field label="Diagnosis" value={f.diagnosis} onChangeText={set('diagnosis')} style={{ flex: 2 }} />
      </View>
      <Field label="Treatment given" value={f.treatment} onChangeText={set('treatment')} multiline placeholder="e.g. Paracetamol 500mg" />
      <LabeledChips label="Outcome" value={f.action} onChange={set('action')} options={SICK_ACTIONS} />
      <Toggle k="notify" label="Tell the parent in the app (sent home, referred and admitted also go by SMS)" />
      <Toggle k="confidential" label="Confidential: hide the complaint from the parent message and dashboards" />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Pocket money ──────────────────────────────────────────────────────────────────────────────
export function PocketMoney() {
  const c = useColors();
  const [s, setS] = useState(null);
  const [kind, setKind] = useState('deposit');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Cash');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('pocket_money').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(2000);
    if (e) throw e;
    const who = await nameMap();
    return (rows || []).map((r) => ({ ...r, name: who(r.adm_no).name, class: who(r.adm_no).class }));
  }, []);
  const balances = useMemo(() => {
    const m = {};
    (data || []).forEach((r) => { if (!m[r.adm_no]) m[r.adm_no] = { id: r.adm_no, adm_no: r.adm_no, name: r.name, class: r.class, balance: Number(r.balance_after), last: r.created_at }; });
    return Object.values(m).sort((a, b) => b.balance - a.balance);
  }, [data]);
  const mine = s ? (data || []).filter((r) => r.adm_no === s.adm_no) : [];
  const bal = s ? (balances.find((b) => b.adm_no === s.adm_no)?.balance || 0) : 0;
  const total = balances.reduce((a, b) => a + b.balance, 0);
  const post = async () => {
    setErr('');
    const amt = Number(amount);
    if (!s) { setErr('Choose the student.'); return; }
    if (!(amt > 0)) { setErr('Enter the amount.'); return; }
    if (kind === 'withdrawal' && amt > bal) { setErr(`Only ${formatKes(bal)} available.`); return; }
    setBusy(true);
    try {
      await rpc('pocket_money_post', { p_adm_no: s.adm_no, p_kind: kind, p_amount: amt, p_method: kind === 'deposit' ? method : null, p_reference: ref, p_note: note });
      setAmount(''); setRef(''); setNote(''); reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <FinPage title="Pocket money" subtitle="Money parents leave with the school for their child. Parents see the balance in the app."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.md }}>
        <StatTile label="Held for students" value={formatKes(total)} icon="wallet-outline" tone="success" />
        <StatTile label="Students with money" value={String(balances.filter((b) => b.balance > 0).length)} icon="account-cash-outline" />
      </View>
      <Card style={{ marginTop: space.md }}>
        <StudentField value={s} onChange={setS} />
        {s && <KV label="Balance" value={formatKes(bal)} strong />}
        <LabeledChips label="" value={kind} onChange={setKind} options={[{ value: 'deposit', label: 'Deposit', icon: 'plus' }, { value: 'withdrawal', label: 'Give out', icon: 'minus' }]} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Amount (KES)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
          {kind === 'deposit' && <Field label="Reference" value={ref} onChangeText={setRef} style={{ flex: 1 }} placeholder="M-PESA code" autoCapitalize="characters" />}
        </View>
        {kind === 'deposit' && <LabeledChips label="Method" value={method} onChange={setMethod} options={METHODS} />}
        <Field label="Note" value={note} onChangeText={setNote} placeholder={kind === 'deposit' ? 'e.g. From mother' : 'e.g. Bus fare home'} />
        <ErrorBanner message={err} />
        <Button label={kind === 'deposit' ? 'Record deposit' : 'Give out'} onPress={post} loading={busy} />
      </Card>
      {s ? (
        <>
          <SectionTitle>{s.name}: history</SectionTitle>
          <DataTable rows={mine} empty={{ title: 'No pocket money yet' }} columns={[
            { key: 'created_at', label: 'When', render: (r) => fmtWhen(r.created_at) },
            { key: 'kind', label: 'Type', render: (r) => <Text style={{ color: r.kind === 'deposit' ? c.success : c.danger }}>{r.kind === 'deposit' ? 'In' : 'Out'}</Text> },
            { key: 'amount', label: 'Amount', money: true, align: 'right' },
            { key: 'balance_after', label: 'Balance', money: true, align: 'right' },
            { key: 'note', label: 'Note', flex: 2, render: (r) => [r.method, r.reference, r.note].filter(Boolean).join(' · ') || '—' },
            { key: 'by_name', label: 'By', render: (r) => r.by_name || '—' },
          ]} />
        </>
      ) : (
        <>
          <SectionTitle>Balances</SectionTitle>
          <DataTable rows={balances} onRowPress={(b) => setS({ adm_no: b.adm_no, name: b.name, class: b.class })} empty={{ title: 'No pocket money recorded' }} columns={[
            { key: 'name', label: 'Student', flex: 2 }, { key: 'class', label: 'Class' },
            { key: 'balance', label: 'Balance', money: true, align: 'right' }, { key: 'last', label: 'Last', render: (b) => fmtWhen(b.last) },
          ]} />
        </>
      )}
    </FinPage>
  );
}

// ── Parent: boarding card ──────────────────────────────────────────────────────────────────────
export function BoardingCard({ admNo }) {
  const c = useColors();
  const [d, setD] = useState(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState('');
  const load = () => rpc('my_boarding', { p_adm_no: admNo }).then(setD).catch(() => setD(null));
  useEffect(() => { if (admNo) load(); }, [admNo]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d || !d.is_boarder) return null;
  const open = (d.exeats || []).filter((x) => ['requested', 'approved', 'out'].includes(x.status));
  const pass = async (x) => {
    setBusy(x.id);
    try {
      await printHtml(gatePassHtml({ ...x, adm_no: admNo, name: d.student?.name || admNo, class: d.student?.class }, d.school || {}), `gate-pass-${x.pass_no}`);
    } catch (e) { Alert.alert('Could not create PDF', e.message); }
    setBusy('');
  };
  return (
    <Card style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={[type.heading, { color: c.text }]}>Boarding</Text>
        {!open.length && <Button small tone="secondary" icon="exit-run" label="Request exeat" onPress={() => setAsking(true)} />}
      </View>
      {d.boarder ? (
        <>
          <KV label="Dormitory" value={`${d.boarder.dorm || '—'}${d.boarder.bed_no ? ` · bed ${d.boarder.bed_no}` : ''}`} />
          {d.boarder.patron && <KV label="Patron / matron" value={`${d.boarder.patron}${d.boarder.patron_phone ? ` · ${d.boarder.patron_phone}` : ''}`} />}
        </>
      ) : <Muted>Dormitory not assigned yet.</Muted>}
      <KV label="Pocket money" value={formatKes(d.pocket?.balance)} strong />
      {open.map((x) => (
        <View key={x.id} style={[styles.parentExeat, { borderColor: c.border }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{x.pass_no} · {EXEAT_KINDS.find((k) => k.value === x.kind)?.label}</Text>
            <Badge tone={EXEAT_TONE[x.status]} label={x.status === 'requested' ? 'waiting approval' : x.status} />
          </View>
          <Muted>{fmtWhen(x.leave_at)} → {fmtWhen(x.due_back)}</Muted>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
            {x.verify_code && <Button small tone="secondary" icon="qrcode" label="Gate pass" onPress={() => pass(x)} loading={busy === x.id} />}
            {['requested', 'approved'].includes(x.status) && <Button small tone="ghost" label="Cancel" onPress={async () => {
              if (await ask('Cancel exeat?', x.pass_no, 'Cancel exeat')) { try { await rpc('cancel_exeat', { p_id: x.id }); load(); } catch (e) { Alert.alert('Error', e.message); } }
            }} />}
          </View>
        </View>
      ))}
      {(d.exeats || []).filter((x) => !open.includes(x)).slice(0, 3).map((x) => (
        <Muted key={x.id} style={{ marginTop: 4 }}>{x.pass_no}: {x.status}{x.decision_note ? ` (${x.decision_note})` : ''} · {fmtWhen(x.leave_at)}</Muted>
      ))}
      {(d.sickbay || []).length > 0 && (
        <>
          <SectionTitle>Sick bay</SectionTitle>
          {d.sickbay.map((v, i) => <Muted key={i}>{fmtWhen(v.at)} · {v.complaint} · {SICK_ACTIONS.find((a) => a.value === v.action)?.label}{v.discharged_at ? '' : v.action === 'admitted' ? ' (still admitted)' : ''}</Muted>)}
        </>
      )}
      {(d.pocket?.recent || []).length > 0 && (
        <>
          <SectionTitle>Pocket money</SectionTitle>
          {d.pocket.recent.slice(0, 5).map((p, i) => (
            <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
              <Muted>{fmtWhen(p.at)}{p.note ? ` · ${p.note}` : ''}</Muted>
              <Text style={[type.body, { color: p.kind === 'deposit' ? c.success : c.danger }]}>{p.kind === 'deposit' ? '+' : '−'}{formatKes(p.amount)}</Text>
            </View>
          ))}
        </>
      )}
      {asking && <ExeatForm admNo={admNo} onClose={() => setAsking(false)} onSaved={() => { setAsking(false); load(); }} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  bar: { height: 6, borderRadius: 4, marginVertical: 6, overflow: 'hidden' },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  rcRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  rcIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  parentExeat: { borderWidth: 1, borderRadius: radius.md, padding: space.sm, marginTop: space.sm },
});
