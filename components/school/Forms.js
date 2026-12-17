// Consent forms, permission slips and RSVPs.
//  Staff: FormsHome (list) → FormEditor (create / edit / send) → FormDetail (who replied, remind, paper slips, export).
//  Parents: ParentForms (in the app) and PublicForm (private link from SMS, no sign-in). Both use FormReply.
import React, { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, Switch, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StudentPicker } from '../finance/ui';
import { classesOf, exportTable, formatKes, loadRoster, loadSchoolDoc, useLoad } from '../finance/lib';
import { printHtml, reportHtml } from '../finance/docs';
import { MultiChips, Segments } from './ui';
import { flushSms, fmtWhen, keToIso, rpc, useStaffTools } from './lib';
import { SignaturePad, SignatureView } from './Signature';

export const FORM_KINDS = [
  { value: 'permission', label: 'Permission slip', icon: 'bus-school' },
  { value: 'consent', label: 'Consent form', icon: 'file-sign' },
  { value: 'rsvp', label: 'Event / PTA RSVP', icon: 'calendar-check-outline' },
  { value: 'survey', label: 'Sign-up / survey', icon: 'format-list-checks' },
];
const KIND_LABEL = Object.fromEntries(FORM_KINDS.map((k) => [k.value, k.label]));
const ANSWER_TONE = { yes: 'success', no: 'danger', maybe: 'warning' };
const STATUS_TONE = { draft: 'neutral', open: 'info', closed: 'success', cancelled: 'danger' };
const CHANNELS = [{ value: 'app', label: 'App only (free)' }, { value: 'sms', label: 'SMS only' }, { value: 'both', label: 'App + SMS' }];
const Q_TYPES = [{ value: 'yesno', label: 'Yes / No' }, { value: 'choice', label: 'Choice' }, { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }];

/** Base address for the private reply links sent by SMS (the web app). */
export function linkBase() {
  const env = process.env.EXPO_PUBLIC_VERIFY_URL;
  if (env) return env.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  return null;
}
const yesLabel = (kind) => (kind === 'rsvp' ? 'Yes, coming' : kind === 'survey' ? 'Yes' : 'I give permission');
const noLabel = (kind) => (kind === 'rsvp' ? 'Not coming' : kind === 'survey' ? 'No' : 'I do not give permission');
const answerText = (kind, a) => (a === 'yes' ? yesLabel(kind) : a === 'no' ? noLabel(kind) : a === 'maybe' ? 'Maybe' : 'No reply');
const splitIso = (iso) => {
  if (!iso) return ['', ''];
  const d = new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString();
  return [d.slice(0, 10), d.slice(11, 16)];
};

// ── Staff: list ───────────────────────────────────────────────────────────────────────────────
export default function FormsHome({ navigation }) {
  const c = useColors();
  const tools = useStaffTools();
  const list = useLoad(() => rpc('form_list'), []);
  const [filter, setFilter] = useState('open');
  useEffect(() => navigation?.addListener?.('focus', () => list.refresh()), [navigation]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rows = (list.data || []).filter((f) => filter === 'all' || f.status === filter);
  return (
    <FinPage title="Forms & RSVPs" subtitle="Permission slips, consent forms, sign-ups and event / PTA invitations that parents sign in the app."
      refreshing={list.refreshing} onRefresh={list.refresh} error={list.error} loading={list.data === undefined}
      actions={tools?.can_send_forms ? <Button icon="plus" label="New form" onPress={() => navigation.navigate('SchFormEdit')} /> : null}>
      {tools && !tools.can_send_forms && <InfoBanner message="The office and class teachers can send forms. You can see forms sent to your classes." style={{ marginTop: space.md }} />}
      <View style={{ marginTop: space.md }}>
        <Segments value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Open' }, { value: 'draft', label: 'Drafts' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }]} />
      </View>
      {rows.length === 0 && <Muted style={{ marginTop: space.md }}>Nothing here yet.</Muted>}
      {rows.map((f) => {
        const replied = f.yes + f.no + f.maybe;
        const pctDone = f.recipients ? Math.round((replied * 100) / f.recipients) : 0;
        return (
          <Card key={f.id} style={{ marginTop: space.sm }} onPress={() => navigation.navigate(f.status === 'draft' ? 'SchFormEdit' : 'SchForm', { formId: f.id })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name={FORM_KINDS.find((k) => k.value === f.kind)?.icon || 'file-document-outline'} size={24} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[type.bodyStrong, { color: c.text }]} numberOfLines={1}>{f.title}</Text>
                <Muted style={{ fontSize: 12 }}>{KIND_LABEL[f.kind]}{f.deadline ? ` · reply by ${fmtWhen(f.deadline)}` : ''}{f.created_by_name ? ` · ${f.created_by_name}` : ''}</Muted>
              </View>
              <Badge label={f.status} tone={STATUS_TONE[f.status]} />
            </View>
            {f.status !== 'draft' && (
              <>
                <View style={{ height: 6, borderRadius: 3, backgroundColor: c.border, marginTop: 8, overflow: 'hidden', flexDirection: 'row' }}>
                  <View style={{ width: `${f.recipients ? (f.yes * 100) / f.recipients : 0}%`, backgroundColor: c.success }} />
                  <View style={{ width: `${f.recipients ? (f.maybe * 100) / f.recipients : 0}%`, backgroundColor: c.warning }} />
                  <View style={{ width: `${f.recipients ? (f.no * 100) / f.recipients : 0}%`, backgroundColor: c.danger }} />
                </View>
                <Muted style={{ fontSize: 12, marginTop: 4 }}>
                  {replied}/{f.recipients} replied ({pctDone}%) · {f.yes} yes · {f.no} no{f.maybe ? ` · ${f.maybe} maybe` : ''}{f.attending ? ` · ${f.attending} attending` : ''}
                </Muted>
              </>
            )}
          </Card>
        );
      })}
    </FinPage>
  );
}

// ── Staff: create / edit / send ───────────────────────────────────────────────────────────────
const BLANK = { kind: 'permission', title: '', body: '', start_date: '', start_time: '', end_date: '', end_time: '', place: '', cost: '',
  charge_fees: false, deadline_date: '', deadline_time: '17:00', audience: { type: 'classes', classes: [], adm_nos: [] }, questions: [],
  need_signature: true, allow_maybe: false, ask_attending: false, channel: 'app', add_to_calendar: false };

export function FormEditor({ navigation, formId }) {
  const c = useColors();
  const tools = useStaffTools();
  const [f, setF] = useState(formId ? null : BLANK);
  const [id, setId] = useState(formId || null);
  const [status, setStatus] = useState('draft');
  const [roster, setRoster] = useState([]);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { loadRoster().then(setRoster).catch(() => {}); }, []);
  useEffect(() => {
    if (!formId) return;
    rpc('form_status', { p_id: formId }).then(({ form: x }) => {
      const [sd, st] = splitIso(x.event_start); const [ed, et] = splitIso(x.event_end); const [dd, dt] = splitIso(x.deadline);
      setStatus(x.status);
      setF({ ...BLANK, ...x, start_date: sd, start_time: st, end_date: ed, end_time: et, deadline_date: dd, deadline_time: dt || '17:00',
        cost: x.cost ? String(x.cost) : '', audience: { type: 'all', classes: [], adm_nos: [], ...(x.audience || {}) }, questions: x.questions || [] });
    }).catch((e) => setErr(e.message));
  }, [formId]);
  // A class teacher sends to their class only.
  useEffect(() => {
    if (f && tools && !tools.can_message && tools.class_teacher_of && f.audience.type === 'classes' && !f.audience.classes.length) {
      setF((x) => ({ ...x, audience: { ...x.audience, classes: [tools.class_teacher_of] } }));
    }
  }, [tools, f]);
  const classes = classesOf(roster);
  const recipients = useMemo(() => {
    if (!f) return 0;
    const a = f.audience;
    if (a.type === 'all') return roster.length;
    if (a.type === 'classes') return roster.filter((s) => a.classes.includes(s.class)).length;
    return (a.adm_nos || []).length;
  }, [f, roster]);
  if (!f) return <FinPage title="Form" loading error={err} />;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const setAud = (patch) => setF((x) => ({ ...x, audience: { ...x.audience, ...patch } }));
  const locked = status !== 'draft';
  const office = !!tools?.can_message;

  const payload = () => {
    const start = f.start_date ? keToIso(f.start_date, f.start_time || '08:00') : null;
    if (f.start_date && !start) throw new Error('Check the event date (YYYY-MM-DD) and time (HH:MM)');
    const end = f.end_date ? keToIso(f.end_date, f.end_time || '17:00') : null;
    const deadline = f.deadline_date ? keToIso(f.deadline_date, f.deadline_time || '17:00') : null;
    if (f.deadline_date && !deadline) throw new Error('Check the reply-by date (YYYY-MM-DD) and time (HH:MM)');
    if (f.questions.some((q) => !q.label.trim())) throw new Error('Every question needs a label (or remove it)');
    return { id, kind: f.kind, title: f.title.trim(), body: f.body, event_start: start, event_end: end, place: f.place, cost: Number(f.cost) || 0,
      charge_fees: f.charge_fees, deadline, audience: f.audience, questions: f.questions, need_signature: f.need_signature,
      allow_maybe: f.allow_maybe, ask_attending: f.ask_attending, channel: f.channel, add_to_calendar: f.add_to_calendar };
  };
  const save = async (send) => {
    setBusy(send ? 'send' : 'save'); setErr('');
    try {
      const newId = await rpc('save_form', { p: payload() });
      setId(newId);
      if (send) {
        if (f.audience.type !== 'all' && !recipients) throw new Error('Choose who gets this form');
        const r = await rpc('publish_form', { p_id: newId, p_link_base: linkBase() });
        if (r.sms) flushSms();
        navigation.replace('SchForm', { formId: newId, sent: r.recipients });
        return;
      }
      if (locked) navigation.goBack();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const addQ = () => set('questions')([...f.questions, { id: `q${Date.now().toString(36)}`, label: '', type: 'yesno', options: [], required: false }]);
  const setQ = (i, patch) => set('questions')(f.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  return (
    <FinPage title={id ? (locked ? 'Edit form details' : 'Edit draft') : 'New form'} subtitle={locked ? 'Already sent: who it went to can’t change.' : 'Parents reply and sign in the app, or by the private link in their SMS.'}>
      <Card style={{ marginTop: space.md }}>
        <LabeledChips label="Type" value={f.kind} onChange={(v) => setF((x) => ({ ...x, kind: v, ask_attending: v === 'rsvp' ? true : x.ask_attending, need_signature: v === 'rsvp' ? false : x.need_signature }))} options={FORM_KINDS} />
        <Field label="Title" value={f.title} onChangeText={set('title')} placeholder={f.kind === 'rsvp' ? 'e.g. Term 1 PTA meeting' : 'e.g. Form 2 trip to Hell’s Gate'} maxLength={200} />
        <Field label="Details for parents" value={f.body} onChangeText={set('body')} multiline placeholder="What, why, what to bring, pick-up times…" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Event date" value={f.start_date} onChangeText={set('start_date')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} autoCapitalize="none" />
          <Field label="Time" value={f.start_time} onChangeText={set('start_time')} placeholder="08:00" style={{ width: 90 }} />
          <Field label="Ends (date)" value={f.end_date} onChangeText={set('end_date')} placeholder="optional" style={{ flex: 1 }} autoCapitalize="none" />
          <Field label="Time" value={f.end_time} onChangeText={set('end_time')} placeholder="17:00" style={{ width: 90 }} />
        </View>
        <Field label="Venue" value={f.place} onChangeText={set('place')} placeholder="e.g. School hall" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Cost per student (KES, optional)" value={f.cost} onChangeText={(v) => set('cost')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
          <Field label="Reply by (date)" value={f.deadline_date} onChangeText={set('deadline_date')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} autoCapitalize="none" />
          <Field label="Time" value={f.deadline_time} onChangeText={set('deadline_time')} style={{ width: 90 }} />
        </View>
        {Number(f.cost) > 0 && (
          <ToggleRow c={c} label="Add the cost to the fee account of each child whose parent says yes (taken off again if they change to no)"
            value={f.charge_fees} onChange={set('charge_fees')} disabled={!tools?.can_charge_fees}
            hint={!tools?.can_charge_fees ? 'Only the Director, School Admin or Bursar can turn this on.' : null} />
        )}
      </Card>

      <SectionTitle>Who gets it</SectionTitle>
      <Card>
        {locked ? <Muted>{f.audience.type === 'all' ? 'Whole school' : f.audience.type === 'classes' ? f.audience.classes.join(', ') : `${f.audience.adm_nos.length} chosen students`}</Muted> : (
          <>
            <LabeledChips label="Send to" value={f.audience.type} onChange={(v) => setAud({ type: v })}
              options={[...(office ? [{ value: 'all', label: 'Whole school' }] : []), { value: 'classes', label: 'Classes' }, { value: 'students', label: 'Chosen students' }]} />
            {f.audience.type === 'classes' && (
              <MultiChips label="Classes" value={f.audience.classes} onChange={(v) => setAud({ classes: v })}
                options={(office ? classes : classes.filter((k) => k === tools?.class_teacher_of)).map((k) => ({ value: k, label: k }))} />
            )}
            {f.audience.type === 'students' && (
              <>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.sm }}>
                  {f.audience.adm_nos.map((a) => {
                    const s = roster.find((x) => x.adm_no === a);
                    return (
                      <Pressable key={a} onPress={() => setAud({ adm_nos: f.audience.adm_nos.filter((x) => x !== a) })}
                        style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: c.border, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
                        <Text style={[type.caption, { color: c.text }]}>{s ? `${s.name} (${s.class})` : a}</Text>
                        <Icon name="close" size={14} color={c.muted} style={{ marginLeft: 4 }} />
                      </Pressable>
                    );
                  })}
                </View>
                <Button small tone="secondary" icon="account-plus-outline" label="Add student" onPress={() => setPicker(true)} />
                <StudentPicker visible={picker} onClose={() => setPicker(false)}
                  onPick={(s) => !f.audience.adm_nos.includes(s.adm_no) && setAud({ adm_nos: [...f.audience.adm_nos, s.adm_no] })} />
              </>
            )}
            <Muted style={{ marginTop: 6 }}>{recipients} families</Muted>
          </>
        )}
      </Card>

      <SectionTitle right={<Button small tone="ghost" icon="plus" label="Add question" onPress={addQ} />}>Extra questions (optional)</SectionTitle>
      {f.questions.length === 0 && <Muted>E.g. “Any allergies?”, “T-shirt size”, “Will your child need lunch?”</Muted>}
      {f.questions.map((q, i) => (
        <Card key={q.id} style={{ marginBottom: space.sm }}>
          <Field label={`Question ${i + 1}`} value={q.label} onChangeText={(v) => setQ(i, { label: v })} />
          <LabeledChips label="Answer type" value={q.type} onChange={(v) => setQ(i, { type: v })} options={Q_TYPES} />
          {q.type === 'choice' && (
            <Field label="Choices (comma separated)" value={(q.options || []).join(', ')}
              onChangeText={(v) => setQ(i, { options: v.split(',').map((x) => x.trimStart()) })} placeholder="Small, Medium, Large" />
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Switch value={!!q.required} onValueChange={(v) => setQ(i, { required: v })} />
            <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>Must be answered (when the answer is yes)</Text>
            <Button small tone="ghost" icon="delete-outline" label="Remove" onPress={() => set('questions')(f.questions.filter((_, j) => j !== i))} />
          </View>
        </Card>
      ))}

      <SectionTitle>Options</SectionTitle>
      <Card>
        <ToggleRow c={c} label="Parent must sign (typed name, plus a finger signature in the app)" value={f.need_signature} onChange={set('need_signature')} />
        <ToggleRow c={c} label="Allow “Maybe”" value={f.allow_maybe} onChange={set('allow_maybe')} />
        <ToggleRow c={c} label="Ask how many people are coming (RSVP)" value={f.ask_attending} onChange={set('ask_attending')} />
        <ToggleRow c={c} label="Put it on the school calendar" value={f.add_to_calendar} onChange={set('add_to_calendar')} disabled={!f.start_date} />
        {!locked && <LabeledChips label="Send by" value={f.channel} onChange={set('channel')} options={CHANNELS} />}
        {!locked && f.channel !== 'app' && (
          <InfoBanner message={linkBase() ? 'Each SMS carries a private link so parents without the app can reply and sign.'
            : 'SMS will ask parents to reply in the app. Set EXPO_PUBLIC_VERIFY_URL to your web address to include a reply link.'} style={{ marginTop: space.sm }} />
        )}
      </Card>
      <ErrorBanner message={err} style={{ marginTop: space.md }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.md }}>
        {!locked && <Button icon="send" label={`Send to ${recipients} families`} onPress={() => save(true)} loading={busy === 'send'} disabled={!f.title.trim() || !recipients} />}
        <Button tone="secondary" icon="content-save-outline" label={locked ? 'Save changes' : 'Save draft'} onPress={() => save(false)} loading={busy === 'save'} disabled={!f.title.trim()} />
      </View>
    </FinPage>
  );
}
function ToggleRow({ c, label, value, onChange, disabled, hint }) {
  return (
    <View style={{ marginBottom: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Switch value={!!value} onValueChange={onChange} disabled={disabled} />
        <Text style={[type.body, { color: disabled ? c.muted : c.text, marginLeft: 8, flex: 1 }]}>{label}</Text>
      </View>
      {!!hint && <Muted style={{ fontSize: 12, marginLeft: 56 }}>{hint}</Muted>}
    </View>
  );
}

// ── Staff: replies ────────────────────────────────────────────────────────────────────────────
export function FormDetail({ navigation, formId, sent }) {
  const c = useColors();
  const s = useLoad(() => rpc('form_status', { p_id: formId }), [formId]);
  const [filter, setFilter] = useState('pending');
  const [cls, setCls] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(sent ? `Sent to ${sent} families.` : '');
  const [err, setErr] = useState('');
  const [paper, setPaper] = useState(null);
  const [sig, setSig] = useState(null);
  const d = s.data;
  if (!d) return <FinPage title="Form" loading={d === undefined} error={s.error} onRetry={s.reload} />;
  const f = d.form;
  const rows = d.rows.filter((r) => (filter === 'all' || (filter === 'pending' ? !r.answer : r.answer === filter)) && (!cls || r.class === cls));
  const tot = d.rows.reduce((a, r) => ({ ...a, [r.answer || 'pending']: (a[r.answer || 'pending'] || 0) + 1, attending: a.attending + (r.answer === 'yes' ? r.attending || 0 : 0) }), { attending: 0 });
  const act = async (name, fn) => {
    setBusy(name); setErr(''); setMsg('');
    try { const r = await fn(); if (r) setMsg(r); await s.refresh(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const qCols = (f.questions || []).map((q) => q.label);
  const exportRows = () => d.rows.map((r) => [r.name, r.adm_no, r.class, answerText(f.kind, r.answer), r.attending ?? '', r.signer_name || '',
    r.responded_at ? fmtWhen(r.responded_at) : '', r.via || '', ...(f.questions || []).map((q) => r.answers?.[q.id] ?? '')]);
  const cols = ['Student', 'Adm', 'Class', 'Reply', 'Attending', 'Signed by', 'When', 'Via', ...qCols];
  const print = async (onlyYes) => {
    const list = d.rows.filter((r) => !onlyYes || r.answer === 'yes');
    await printHtml(reportHtml({ title: f.title, subtitle: onlyYes ? `${KIND_LABEL[f.kind]} · permission given (${list.length})` : `${KIND_LABEL[f.kind]} · all replies`,
      school: await loadSchoolDoc(), columns: ['#', 'Student', 'Adm', 'Class', 'Reply', 'Signed by', ...(f.ask_attending ? ['Attending'] : [])],
      rows: list.map((r, i) => [String(i + 1), r.name, r.adm_no, r.class || '', answerText(f.kind, r.answer), r.signer_name || '', ...(f.ask_attending ? [String(r.attending ?? '')] : [])]) }),
    `form-${onlyYes ? 'register' : 'replies'}`);
  };
  return (
    <FinPage title={f.title} subtitle={`${KIND_LABEL[f.kind]} · ${f.status}${f.deadline ? ` · reply by ${fmtWhen(f.deadline)}` : ''}${f.event_start ? ` · event ${fmtWhen(f.event_start)}` : ''}`}
      refreshing={s.refreshing} onRefresh={s.refresh}
      actions={d.can_edit ? (
        <>
          {f.status === 'open' && <Button small icon="bell-ring-outline" label={`Remind ${tot.pending || 0}`} disabled={!tot.pending} loading={busy === 'remind'}
            onPress={() => act('remind', async () => { const r = await rpc('remind_form', { p_id: f.id, p_link_base: linkBase() }); if (r.sms) flushSms(); return `Reminded ${r.reminded} families.`; })} />}
          <Button small tone="secondary" icon="pencil-outline" label="Edit details" onPress={() => navigation.navigate('SchFormEdit', { formId: f.id })} disabled={f.status === 'cancelled'} />
          {f.status === 'open' && <Button small tone="secondary" icon="lock-outline" label="Close replies" loading={busy === 'close'} onPress={() => act('close', async () => { await rpc('close_form', { p_id: f.id }); return 'Closed.'; })} />}
          {f.status === 'closed' && <Button small tone="secondary" icon="lock-open-outline" label="Reopen" loading={busy === 'reopen'} onPress={() => act('reopen', async () => { await rpc('reopen_form', { p_id: f.id }); return 'Reopened.'; })} />}
          {f.status === 'open' && <Button small tone="danger" icon="cancel" label="Cancel event" loading={busy === 'cancel'} onPress={() => act('cancel', async () => { await rpc('close_form', { p_id: f.id, p_cancel: true }); flushSms(); return 'Cancelled and families told.'; })} />}
        </>
      ) : null}>
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label={f.kind === 'rsvp' ? 'Coming' : 'Yes'} value={String(tot.yes || 0)} icon="check-circle-outline" tone="success" />
        <StatTile label={f.kind === 'rsvp' ? 'Not coming' : 'No'} value={String(tot.no || 0)} icon="close-circle-outline" tone="danger" />
        {f.allow_maybe && <StatTile label="Maybe" value={String(tot.maybe || 0)} icon="help-circle-outline" tone="warning" />}
        <StatTile label="No reply yet" value={String(tot.pending || 0)} icon="clock-outline" tone="info" />
        {f.ask_attending && <StatTile label="People attending" value={String(tot.attending)} icon="account-group-outline" tone="primary" />}
        {f.cost > 0 && <StatTile label={`At ${formatKes(f.cost)} each`} value={formatKes((tot.yes || 0) * f.cost)} icon="cash" tone="primary" />}
      </View>
      {d.by_class.length > 1 && (
        <>
          <SectionTitle>By class</SectionTitle>
          <DataTable rows={d.by_class} keyField="class" onRowPress={(k) => setCls(cls === k.class ? '' : k.class)} columns={[
            { key: 'class', label: 'Class', render: (k) => <Text style={[type.bodyStrong, { color: k.class === cls ? c.primary : c.text }]}>{k.class}</Text> },
            { key: 'sent', label: 'Sent' }, { key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }, { key: 'pending', label: 'No reply' },
            ...(f.ask_attending ? [{ key: 'attending', label: 'Attending' }] : []),
          ]} />
        </>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: space.md }}>
        <Segments value={filter} onChange={setFilter} options={[{ value: 'pending', label: 'No reply' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' },
          ...(f.allow_maybe ? [{ value: 'maybe', label: 'Maybe' }] : []), { value: 'all', label: 'All' }]} />
        {!!cls && <Badge label={`${cls} ✕`} tone="info" />}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
        <Button small tone="secondary" icon="printer" label={f.kind === 'rsvp' ? 'Print attendance list' : 'Print permission register'} onPress={() => print(true)} />
        <Button small tone="secondary" icon="file-delimited-outline" label="Export all (CSV)" onPress={() => exportTable(`form-${f.title}`, cols, exportRows())} />
      </View>
      <View style={{ marginTop: space.sm }}>
        <DataTable rows={rows} keyField="adm_no" onRowPress={(r) => (r.has_signature ? setSig(r) : setPaper(r))}
          empty={{ title: 'No one here', message: filter === 'pending' ? 'Everyone has replied.' : 'Change the filter.' }} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
              <Muted style={{ fontSize: 12 }}>{r.adm_no} · {r.class}{r.reminders ? ` · reminded ×${r.reminders}` : ''}</Muted>
              {Object.entries(r.answers || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => (
                <Muted key={k} style={{ fontSize: 12 }}>{(f.questions || []).find((q) => q.id === k)?.label || k}: {String(v)}</Muted>))}
              {!!r.note && <Muted style={{ fontSize: 12 }}>Note: {r.note}</Muted>}
              {!!r.charge_error && <Muted style={{ fontSize: 12, color: c.danger }}>Fee not added: {r.charge_error}</Muted>}</View>) },
            { key: 'answer', label: 'Reply', render: (r) => (r.answer ? <Badge label={answerText(f.kind, r.answer)} tone={ANSWER_TONE[r.answer]} /> : <Muted>—</Muted>) },
            { key: 'signer_name', label: 'Signed by', render: (r) => (r.signer_name ? `${r.signer_name}${r.signer_relation ? ` (${r.signer_relation})` : ''}${r.has_signature ? ' ✍' : ''}` : '—') },
            ...(f.ask_attending ? [{ key: 'attending', label: 'Coming', render: (r) => (r.answer === 'yes' ? String(r.attending ?? '—') : '—') }] : []),
            { key: 'responded_at', label: 'When', render: (r) => (r.responded_at ? `${fmtWhen(r.responded_at)}${r.via === 'paper' ? ' (paper)' : r.via === 'link' ? ' (SMS link)' : ''}` : 'Tap to enter paper slip') },
          ]} />
      </View>
      <PaperSheet form={f} row={paper} onClose={() => setPaper(null)} onSaved={(m) => { setPaper(null); setMsg(m); s.refresh(); }} />
      <SignatureSheet form={f} row={sig} onClose={() => setSig(null)} onPaper={() => { setPaper(sig); setSig(null); }} />
    </FinPage>
  );
}

function PaperSheet({ form, row, onClose, onSaved }) {
  const [answer, setAnswer] = useState('yes');
  const [signer, setSigner] = useState('');
  const [attending, setAttending] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setAnswer(row?.answer || 'yes'); setSigner(row?.signer_name || ''); setAttending(row?.attending ? String(row.attending) : ''); setErr(''); }, [row]);
  if (!row) return null;
  const save = async () => {
    setBusy(true); setErr('');
    try {
      await rpc('record_paper_response', { p_form: form.id, p_adm: row.adm_no, p_answer: answer, p_signer: signer.trim() || null,
        p_attending: form.ask_attending ? Number(attending) || null : null });
      onSaved(`Recorded ${row.name}: ${answerText(form.kind, answer)}.`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={`Paper slip: ${row.name}`} subtitle="Enter a signed slip the family sent back to school." onClose={onClose}
      footer={<Button label="Save" icon="check" onPress={save} loading={busy} />}>
      <LabeledChips label="Reply" value={answer} onChange={setAnswer}
        options={[{ value: 'yes', label: yesLabel(form.kind) }, { value: 'no', label: noLabel(form.kind) }, ...(form.allow_maybe ? [{ value: 'maybe', label: 'Maybe' }] : [])]} />
      <Field label="Signed by (name on the slip)" value={signer} onChangeText={setSigner} />
      {form.ask_attending && <Field label="Number attending" value={attending} onChangeText={setAttending} keyboardType="number-pad" />}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function SignatureSheet({ form, row, onClose, onPaper }) {
  const [svg, setSvg] = useState(null);
  useEffect(() => { setSvg(null); if (row) rpc('form_signature', { p_id: form.id, p_adm: row.adm_no }).then(setSvg).catch(() => setSvg('')); }, [row, form.id]);
  if (!row) return null;
  return (
    <Sheet visible title={`${row.name}: ${answerText(form.kind, row.answer)}`} subtitle={`Signed by ${row.signer_name || '—'}${row.signer_relation ? ` (${row.signer_relation})` : ''} · ${fmtWhen(row.responded_at)}`}
      onClose={onClose} footer={<Button tone="secondary" label="Change with a paper slip" onPress={onPaper} />}>
      {svg === null ? <Muted>Loading…</Muted> : svg ? <SignatureView value={svg} height={140} /> : <Muted>No drawn signature.</Muted>}
    </Sheet>
  );
}

// ── Parents ───────────────────────────────────────────────────────────────────────────────────
/** The reply card: details, answer, questions, signature. `onSubmit(args)` returns a promise. */
export function FormReply({ form, onSubmit, studentLabel }) {
  const c = useColors();
  const prev = form.response || null;
  const [answer, setAnswer] = useState(prev?.answer || '');
  const [answers, setAnswers] = useState(prev?.answers || {});
  const [attending, setAttending] = useState(prev?.attending ? String(prev.attending) : '1');
  const [signer, setSigner] = useState(prev?.signer_name || '');
  const [relation, setRelation] = useState(prev?.signer_relation || '');
  const [sig, setSig] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [editing, setEditing] = useState(!prev);
  const k = form.kind;
  const submit = async () => {
    if (!answer) { setErr('Choose an answer'); return; }
    if (form.need_signature && signer.trim().length < 3) { setErr('Type your full name to sign'); return; }
    setBusy(true); setErr('');
    try {
      const r = await onSubmit({ p_answer: answer, p_answers: answers, p_attending: form.ask_attending && answer === 'yes' ? Number(attending) || 1 : null,
        p_signer: signer.trim() || null, p_relation: relation.trim() || null, p_signature: sig || null });
      setDone(`Thank you. Your reply (${answerText(k, answer)}) has been sent to the school.${r?.charged ? ` ${formatKes(form.cost)} has been added to the fee account.` : ''}`);
      setEditing(false);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name={FORM_KINDS.find((x) => x.value === k)?.icon || 'file-document-outline'} size={22} color={c.primary} />
        <Text style={[type.heading, { color: c.text, flex: 1 }]}>{form.title}</Text>
        {form.status === 'cancelled' ? <Badge label="Cancelled" tone="danger" /> : prev || done ? <Badge label={answerText(k, done ? answer : prev.answer)} tone={ANSWER_TONE[done ? answer : prev.answer]} /> : <Badge label="Reply needed" tone="warning" />}
      </View>
      <Muted>{KIND_LABEL[k]}{studentLabel ? ` · for ${studentLabel}` : ''}{form.sent_by ? ` · from ${form.sent_by}` : ''}</Muted>
      {!!form.body && <Text style={[type.body, { color: c.text, marginTop: 8 }]}>{form.body}</Text>}
      <View style={{ marginTop: 6 }}>
        {!!form.event_start && <Muted>📅 {fmtWhen(form.event_start)}{form.event_end ? ` – ${fmtWhen(form.event_end)}` : ''}</Muted>}
        {!!form.place && <Muted>📍 {form.place}</Muted>}
        {form.cost > 0 && <Muted>💰 {formatKes(form.cost)}{form.charge_fees ? ' (added to the fee account if you say yes)' : ''}</Muted>}
        {!!form.deadline && <Muted>⏰ Reply by {fmtWhen(form.deadline)}</Muted>}
      </View>
      {!!done && <InfoBanner tone="success" message={done} style={{ marginTop: space.sm }} />}
      {!form.can_reply && !done && <InfoBanner message={form.status === 'cancelled' ? 'This has been cancelled.' : 'Replies are closed. Contact the school to change your reply.'} style={{ marginTop: space.sm }} />}
      {form.can_reply && !editing && (
        <Button small tone="secondary" icon="pencil-outline" label="Change my reply" onPress={() => { setEditing(true); setDone(''); }} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
      )}
      {form.can_reply && editing && (
        <View style={{ marginTop: space.md }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[['yes', yesLabel(k), 'success'], ['no', noLabel(k), 'danger'], ...(form.allow_maybe ? [['maybe', 'Maybe', 'warning']] : [])].map(([v, label, tone]) => (
              <Pressable key={v} onPress={() => setAnswer(v)} accessibilityRole="radio" accessibilityState={{ selected: answer === v }}
                style={{ flexGrow: 1, flexBasis: 140, paddingVertical: 12, paddingHorizontal: 10, borderRadius: radius.md, borderWidth: 2,
                  borderColor: answer === v ? c[tone] : c.border, backgroundColor: answer === v ? `${c[tone]}1a` : c.card, alignItems: 'center' }}>
                <Text style={[type.bodyStrong, { color: answer === v ? c[tone] : c.text }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {answer === 'yes' && form.ask_attending && (
            <Field label="How many people are coming (including you)?" value={attending} onChangeText={(v) => setAttending(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ marginTop: space.md, width: 220 }} />
          )}
          {answer === 'yes' && (form.questions || []).map((q) => (
            <View key={q.id} style={{ marginTop: space.sm }}>
              {q.type === 'yesno' || q.type === 'choice' ? (
                <LabeledChips label={`${q.label}${q.required ? ' *' : ''}`} value={answers[q.id] || ''} onChange={(v) => setAnswers({ ...answers, [q.id]: v })}
                  options={(q.type === 'yesno' ? ['Yes', 'No'] : (q.options || []).map((o) => o.trim()).filter(Boolean)).map((o) => ({ value: o, label: o }))} />
              ) : (
                <Field label={`${q.label}${q.required ? ' *' : ''}`} value={answers[q.id] || ''} onChangeText={(v) => setAnswers({ ...answers, [q.id]: v })}
                  keyboardType={q.type === 'number' ? 'number-pad' : 'default'} multiline={q.type === 'text'} />
              )}
            </View>
          ))}
          {form.need_signature && (
            <View style={{ marginTop: space.md }}>
              <SectionTitle>Sign</SectionTitle>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="Your full name" value={signer} onChangeText={setSigner} style={{ flex: 2 }} />
                <Field label="Relationship" value={relation} onChangeText={setRelation} placeholder="Mother, father, guardian" style={{ flex: 1 }} />
              </View>
              <SignaturePad value={sig} onChange={setSig} />
              <Muted style={{ fontSize: 12 }}>By signing you confirm you are the parent or guardian{studentLabel ? ` of ${studentLabel}` : ''}.</Muted>
            </View>
          )}
          <ErrorBanner message={err} style={{ marginTop: space.sm }} />
          <Button label={prev ? 'Update my reply' : 'Send reply'} icon="send" onPress={submit} loading={busy} disabled={!answer} style={{ marginTop: space.md }} />
        </View>
      )}
    </Card>
  );
}

/** Parent / student app: Forms & RSVPs. */
export function ParentForms() {
  const list = useLoad(() => rpc('my_forms'), []);
  const rows = list.data || [];
  const open = rows.filter((f) => f.can_reply && !f.response);
  return (
    <FinPage title="Forms & RSVPs" subtitle={open.length ? `${open.length} waiting for your reply` : 'Permission slips, consent forms and invitations from the school.'}
      refreshing={list.refreshing} onRefresh={list.refresh} error={list.error} loading={list.data === undefined} maxWidth={760}>
      {rows.length === 0 && <InfoBanner message="Nothing from the school yet." style={{ marginTop: space.md }} />}
      {rows.map((f) => <FormReply key={f.id} form={f} onSubmit={(args) => rpc('respond_form', { p_form: f.id, ...args })} />)}
    </FinPage>
  );
}

/** Private link from SMS: /form/<token>, no sign-in. */
export function PublicForm({ token }) {
  const f = useLoad(() => rpc('form_by_token', { p_token: token }), [token]);
  if (!token) return <FinPage title="Form"><InfoBanner tone="warning" message="This link is incomplete." /></FinPage>;
  return (
    <FinPage title={f.data?.school || 'School form'} subtitle="Reply to the school. No sign-in needed." loading={f.data === undefined} error={f.error} maxWidth={720}>
      {f.data && <FormReply form={f.data} studentLabel={`${f.data.student}${f.data.class ? ` (${f.data.class})` : ''}`}
        onSubmit={(args) => rpc('respond_by_token', { p_token: token, ...args })} />}
    </FinPage>
  );
}
