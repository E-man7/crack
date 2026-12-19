// Messages: send notices to parents or staff by app and/or SMS, target by
// class / day-or-boarder / fee balance / dorm / absent today / chosen
// students, preview reach and SMS cost, schedule for later, reuse templates.
// Also holds attendance-alert settings and today's absences.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Switch, Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StatusBadge, StudentField } from '../finance/ui';
import { formatKes, loadRoster, classesOf, useLoad } from '../finance/lib';
import { MultiChips, Segments } from './ui';
import { FieldChips } from '../finance/Defaulters';
import { SMS_UNIT_COST, flushSms, fmtWhen, keToIso, rpc, smsParts, todayKE, useStaffTools } from './lib';

const CATEGORIES = [
  { value: 'general', label: 'General' }, { value: 'urgent', label: 'Urgent' }, { value: 'event', label: 'Event' },
  { value: 'academic', label: 'Academic' }, { value: 'fees', label: 'Fees' }, { value: 'transport', label: 'Transport' },
  { value: 'boarding', label: 'Boarding' },
];
const CHANNELS = [{ value: 'app', label: 'App only (free)' }, { value: 'sms', label: 'SMS only' }, { value: 'both', label: 'App + SMS' }];

const confirm = (title, msg) => new Promise((resolve) => {
  if (Platform.OS === 'web') { resolve(window.confirm(`${title}\n\n${msg}`)); return; }
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel', onPress: () => resolve(false) }, { text: 'Send', onPress: () => resolve(true) }]);
});

export default function Messages({ tab: initialTab }) {
  const tools = useStaffTools();
  const [tab, setTab] = useState(initialTab || 'inbox');
  const [draft, setDraft] = useState(null);
  if (!tools) return <FinPage title="Messages" loading />;
  if (!tools.staff) return <FinPage title="Messages"><InfoBanner message="Only school staff can send messages." /></FinPage>;
  const leader = !!tools.can_message;
  const options = [
    { value: 'inbox', label: 'Inbox', icon: 'inbox-outline' },
    { value: 'compose', label: 'Compose', icon: 'send-outline' },
    { value: 'sent', label: 'Sent', icon: 'history' },
    ...(leader ? [{ value: 'templates', label: 'Templates', icon: 'text-box-multiple-outline' }] : []),
    { value: 'alerts', label: 'Attendance alerts', icon: 'bell-alert-outline' },
    ...(leader ? [{ value: 'channels', label: 'App, WhatsApp & USSD', icon: 'cellphone-message' }] : []),
  ];
  return (
    <FinPage title="Messages" subtitle={leader ? 'Reach parents and staff by app notification and SMS.' : `Message the parents of ${tools.class_teacher_of || 'your class'}.`}>
      <Segments value={tab} onChange={setTab} options={options} />
      {tab === 'inbox' && <Inbox tools={tools} />}
      {tab === 'compose' && <Compose tools={tools} draft={draft} onSent={() => setTab('sent')} />}
      {tab === 'sent' && <Sent leader={leader} />}
      {tab === 'templates' && <Templates onUse={(t) => { setDraft({ ...t, at: Date.now() }); setTab('compose'); }} />}
      {tab === 'alerts' && <Alerts leader={leader} />}
      {tab === 'channels' && <ParentChannels tools={tools} />}
    </FinPage>
  );
}

// ── Inbox: staff notices, repeated-absence flags, roll-call and exeat alerts ─────────────
function Inbox({ tools }) {
  const c = useColors();
  const mine = String(tools.class_teacher_of || '').trim().toUpperCase();
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const { data: rows, error: e } = await supabase.from('notifications').select('id, title, content, recipient_type, recipient_id, created_by, created_at')
      .eq('school_id', tools.school_id).in('recipient_type', ['class_teacher', 'all', 'teacher']).order('created_at', { ascending: false }).limit(150);
    if (e) throw e;
    return (rows || []).filter((n) => (n.recipient_type === 'teacher' ? !!tools.tsc && String(n.recipient_id) === String(tools.tsc)
      : n.recipient_type === 'all' || !n.recipient_id || String(n.recipient_id).trim().toUpperCase() === mine));
  }, [tools.school_id, mine, tools.tsc]);
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Button small tone="secondary" icon="refresh" label="Refresh" onPress={refresh} loading={refreshing} />
      </View>
      <ErrorBanner message={error} onRetry={reload} />
      {loading ? <Muted>Loading…</Muted> : !(data || []).length ? <Muted style={{ marginTop: space.md }}>Nothing for you yet.</Muted> : (data || []).map((n) => (
        <Card key={n.id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{n.title}</Text>
            {n.recipient_id ? <Badge tone="info" label={n.recipient_id} /> : null}
          </View>
          <Text style={[type.body, { color: c.text, marginTop: 4 }]}>{n.content}</Text>
          <Muted style={{ marginTop: 4 }}>{n.created_by || 'School'} · {fmtWhen(n.created_at)}</Muted>
        </Card>
      ))}
    </View>
  );
}

// ── Compose ─────────────────────────────────────────────────────────────────────────────
const STUDENT_FIELDS = [
  { key: '{name}', help: "student's name" }, { key: '{first}', help: 'first name' }, { key: '{adm}', help: 'admission no.' },
  { key: '{class}', help: 'class' }, { key: '{parent}', help: "parent's name" }, { key: '{dorm}', help: 'dormitory' },
  { key: '{route}', help: 'bus route' }, { key: '{school}', help: 'school name' },
];
const FEE_MSG_FIELDS = [
  { key: '{balance}', help: 'total fees owed' }, { key: '{term_balance}', help: 'owed this term' },
  { key: '{arrears}', help: 'owed from earlier terms' }, { key: '{items}', help: 'owed per item' }, { key: '{paybill}', help: 'paybill' },
];
const STAFF_FIELDS = [{ key: '{name}', help: "staff member's name" }, { key: '{school}', help: 'school name' }];

function Compose({ tools, draft, onSent }) {
  const c = useColors();
  const leader = !!tools.can_message;
  const ownClass = tools.class_teacher_of;
  const [target, setTarget] = useState('parents');
  const [classes, setClasses] = useState(leader ? [] : [ownClass].filter(Boolean));
  const [boarding, setBoarding] = useState('');
  const [minBal, setMinBal] = useState('');
  const [absentToday, setAbsentToday] = useState(false);
  const [dorm, setDorm] = useState('');
  const [picked, setPicked] = useState([]);
  const [channel, setChannel] = useState('app');
  const [category, setCategory] = useState('general');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [later, setLater] = useState(false);
  const [date, setDate] = useState(todayKE());
  const [time, setTime] = useState('16:00');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [allClasses, setAllClasses] = useState([]);
  const [dorms, setDorms] = useState([]);

  useEffect(() => { loadRoster().then((r) => setAllClasses(classesOf(r))).catch(() => {}); }, []);
  useEffect(() => {
    if (!tools.is_boarding_school) return;
    supabase.from('dormitories').select('id, name').eq('school_id', tools.school_id).eq('active', true).order('name')
      .then(({ data }) => setDorms(data || []));
  }, [tools.is_boarding_school, tools.school_id]);
  useEffect(() => { if (draft) { setTitle(draft.title || ''); setBody(draft.body || ''); } }, [draft]);

  const audience = useMemo(() => {
    if (target === 'staff') return { target: 'staff' };
    const a = { target: 'parents', classes };
    if (boarding) a.boarding = boarding;
    if (minBal && Number(minBal) > 0) a.min_balance = Number(minBal);
    if (absentToday) a.absent_on = todayKE();
    if (dorm) a.dorm_id = dorm;
    if (picked.length) a.adm_nos = picked.map((p) => p.adm_no);
    return a;
  }, [target, classes, boarding, minBal, absentToday, dorm, picked]);
  const label = useMemo(() => {
    if (target === 'staff') return 'All staff';
    const bits = [];
    bits.push(classes.length ? classes.join(', ') : 'All classes');
    if (boarding) bits.push(boarding === 'boarder' ? 'boarders' : 'day scholars');
    if (minBal) bits.push(`owing ≥ ${formatKes(minBal)}`);
    if (absentToday) bits.push('absent today');
    if (dorm) bits.push(dorms.find((d) => d.id === dorm)?.name || 'dorm');
    if (picked.length) bits.push(`${picked.length} chosen student${picked.length > 1 ? 's' : ''}`);
    return `Parents · ${bits.join(' · ')}`;
  }, [target, classes, boarding, minBal, absentToday, dorm, dorms, picked]);

  useEffect(() => { setPreview(null); }, [audience]);
  const parts = smsParts(body);
  const personal = /\{[a-z_]+\}/.test(body);
  const fields = target === 'staff' ? STAFF_FIELDS : (tools.can_fee_fields ? [...STUDENT_FIELDS, ...FEE_MSG_FIELDS] : STUDENT_FIELDS);

  // The exact text the first family (or staff member) will get, filled in by the server.
  const [sample, setSample] = useState(null);
  useEffect(() => {
    if (!personal || body.trim().length < 5) { setSample(null); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      rpc('preview_message', { p_body: body, p_audience: audience })
        .then((r) => live && setSample(r)).catch((e) => live && setSample({ error: e.message }));
    }, 600);
    return () => { live = false; clearTimeout(t); };
  }, [body, audience, personal]);
  const smsCount = preview ? (target === 'staff' || !personal ? preview.phones : preview.with_phone) : 0;
  const cost = channel === 'app' ? 0 : smsCount * parts * SMS_UNIT_COST;

  const check = async () => {
    setErr('');
    try { setPreview(await rpc('preview_audience', { p_audience: audience })); } catch (e) { setErr(e.message); }
  };
  const send = async () => {
    setErr(''); setDone('');
    if (!title.trim() || body.trim().length < 5) { setErr('Write a title and a message.'); return; }
    if (!leader && (!ownClass || classes.length !== 1 || classes[0] !== ownClass)) { setErr(`You can only message parents of ${ownClass || 'your class'}.`); return; }
    const when = later ? keToIso(date, time) : null;
    if (later && (!when || new Date(when) <= new Date())) { setErr('Choose a future date and time (YYYY-MM-DD and HH:MM).'); return; }
    let p = preview;
    if (!p) { try { p = await rpc('preview_audience', { p_audience: audience }); setPreview(p); } catch (e) { setErr(e.message); return; } }
    if (!p.count) { setErr('No one matches this audience.'); return; }
    const smsLine = channel === 'app' ? '' : `\nAbout ${target === 'staff' || !personal ? p.phones : p.with_phone} SMS × ${parts} part(s) ≈ ${formatKes((target === 'staff' || !personal ? p.phones : p.with_phone) * parts * SMS_UNIT_COST)}.`;
    if (!(await confirm(later ? 'Schedule message?' : 'Send message?', `${label}\n${p.count} recipient(s).${smsLine}`))) return;
    setBusy(true);
    try {
      const r = await rpc('send_message', {
        p_title: title.trim(), p_body: body.trim(), p_channel: channel, p_audience: audience,
        p_scheduled_for: when, p_category: category, p_audience_label: label,
      });
      if (r?.sms_queued) await flushSms();
      setDone(r?.status === 'scheduled' ? `Scheduled for ${fmtWhen(when)}.` : `Sent to ${r?.recipients ?? 0} recipient(s)${r?.sms_queued ? `, ${r.sms_queued} SMS queued` : ''}.`);
      setTitle(''); setBody(''); setPicked([]);
      setTimeout(onSent, 1200);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <View style={{ marginTop: space.md }}>
      <Card>
        <SectionTitle style={{ marginTop: 0 }}>Who</SectionTitle>
        {leader && <LabeledChips label="Send to" value={target} onChange={setTarget}
          options={[{ value: 'parents', label: 'Parents', icon: 'account-child-outline' }, { value: 'staff', label: 'Staff', icon: 'account-tie-outline' }]} />}
        {target === 'parents' && (
          <>
            <MultiChips label={leader ? 'Classes (none = whole school)' : 'Class'} options={leader ? allClasses : [ownClass].filter(Boolean)}
              value={classes} onChange={setClasses} disabled={!leader} />
            {leader && (
              <>
                <LabeledChips label="Day / boarding" value={boarding} onChange={setBoarding}
                  options={[{ value: '', label: 'Everyone' }, { value: 'day', label: 'Day scholars' }, { value: 'boarder', label: 'Boarders' }]} />
                {dorms.length > 0 && <LabeledChips label="Dormitory" value={dorm} onChange={setDorm}
                  options={[{ value: '', label: 'Any' }, ...dorms.map((d) => ({ value: d.id, label: d.name }))]} />}
                <Field label="Only parents owing at least (KES)" value={minBal} onChangeText={(v) => setMinBal(v.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad" placeholder="Leave blank for everyone" />
              </>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.md }}>
              <Switch value={absentToday} onValueChange={setAbsentToday} />
              <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>Only students marked absent today</Text>
            </View>
            <StudentField label="Add specific students (optional)" value={null}
              onChange={(s) => setPicked((l) => (l.some((x) => x.adm_no === s.adm_no) ? l : [...l, s]))} />
            {picked.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.md }}>
                {picked.map((p) => <Button key={p.adm_no} small tone="secondary" icon="close" label={`${p.name}`} onPress={() => setPicked((l) => l.filter((x) => x.adm_no !== p.adm_no))} />)}
              </View>
            )}
          </>
        )}
        <Muted>{label}</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
          <Button small tone="secondary" icon="account-search-outline" label="Count recipients" onPress={check} />
          {preview && <Badge tone="info" label={`${preview.count} recipients · ${preview.phones} phone numbers`} />}
          {preview && preview.count > preview.with_phone && target === 'parents' && <Badge tone="warning" label={`${preview.count - preview.with_phone} without a parent phone`} />}
        </View>
      </Card>

      <Card style={{ marginTop: space.md }}>
        <SectionTitle style={{ marginTop: 0 }}>Message</SectionTitle>
        <LabeledChips label="How" value={channel} onChange={setChannel} options={CHANNELS} />
        <LabeledChips label="Category" value={category} onChange={setCategory} options={CATEGORIES} />
        <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} placeholder="e.g. Half-term break" />
        <Field label="Message" value={body} onChangeText={setBody} multiline style={{ marginBottom: 4 }}
          placeholder="Dear parent, school closes for half term on Friday at 12:00…" inputStyle={{ minHeight: 120 }} />
        <Muted style={{ marginBottom: 4 }}>
          {body.length} characters{channel !== 'app' ? ` · ${parts} SMS part${parts === 1 ? '' : 's'} each` : ''}. Tap to add a personal field; each {target === 'staff' ? 'person' : 'family'} gets their own:
        </Muted>
        <FieldChips fields={fields} onPick={(k) => setBody((m) => `${m}${m.endsWith(' ') || !m ? '' : ' '}${k}`)} />
        {sample?.error ? <ErrorBanner message={sample.error} /> : sample?.text ? (
          <Card style={{ marginBottom: space.md }}>
            <Muted>{sample.name ? `Preview: what the family of ${sample.name} (${sample.adm_no}) will get` : 'Preview'}</Muted>
            <Text style={[type.body, { color: c.text }]}>{sample.text}</Text>
          </Card>
        ) : null}
        {channel !== 'app' && preview && <InfoBanner icon="cash" message={`Estimated SMS cost: ${formatKes(cost)} (${smsCount} × ${parts} part(s) at about KES ${SMS_UNIT_COST}).`} />}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: space.md }}>
          <Switch value={later} onValueChange={setLater} />
          <Text style={[type.body, { color: c.text, marginLeft: 8 }]}>Schedule for later</Text>
        </View>
        {later && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} style={{ flex: 1 }} autoCapitalize="none" />
            <Field label="Time (HH:MM, Nairobi)" value={time} onChangeText={setTime} style={{ flex: 1 }} autoCapitalize="none" />
          </View>
        )}
        <ErrorBanner message={err} />
        {!!done && <InfoBanner tone="success" icon="check-circle-outline" message={done} />}
        <Button label={later ? 'Schedule' : 'Send now'} icon={later ? 'clock-outline' : 'send'} onPress={send} loading={busy} style={{ marginTop: space.sm }} />
      </Card>
    </View>
  );
}

// ── Sent ─────────────────────────────────────────────────────────────────────────────────
function Sent({ leader }) {
  const [open, setOpen] = useState(null);
  const { data, error, loading, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('messages').select('*').eq('school_id', sid)
      .order('created_at', { ascending: false }).limit(200);
    if (e) throw e;
    return rows || [];
  }, []);
  const due = (data || []).filter((m) => m.status === 'scheduled' && new Date(m.scheduled_for) <= new Date()).length;
  useEffect(() => { if (due) rpc('process_due_messages').then(reload).catch(() => {}); }, [due]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = async (m) => {
    try { await rpc('cancel_message', { p_id: m.id }); setOpen(null); reload(); } catch (e) { Alert.alert('Could not cancel', e.message); }
  };
  return (
    <View style={{ marginTop: space.md }}>
      <ErrorBanner message={error} onRetry={reload} />
      {loading ? <Muted>Loading…</Muted> : (
        <DataTable rows={data || []} onRowPress={setOpen} empty={{ title: 'No messages yet', message: 'Messages you send appear here.' }} columns={[
          { key: 'title', label: 'Message', flex: 2 },
          { key: 'audience_label', label: 'To', flex: 2, render: (m) => m.audience_label || '—' },
          { key: 'channel', label: 'Via', render: (m) => ({ app: 'App', sms: 'SMS', both: 'App + SMS' }[m.channel]) },
          { key: 'recipients', label: 'Reached', align: 'right', render: (m) => (m.recipients == null ? '—' : `${m.recipients}${m.sms_queued ? ` (${m.sms_queued} SMS)` : ''}`) },
          { key: 'when', label: 'When', render: (m) => fmtWhen(m.sent_at || m.scheduled_for || m.created_at) },
          { key: 'status', label: 'Status', render: (m) => <StatusBadge status={m.status} /> },
        ]} />
      )}
      {open && (
        <Sheet visible title={open.title} subtitle={open.audience_label} onClose={() => setOpen(null)}
          footer={open.status === 'scheduled' && <Button label="Cancel message" tone="danger" onPress={() => cancel(open)} />}>
          <Muted>By {open.created_by_name || '—'} · {fmtWhen(open.created_at)}</Muted>
          <Text style={[type.body, { marginTop: space.md }]}>{open.body}</Text>
          {open.status === 'scheduled' && <InfoBanner message={`Will send ${fmtWhen(open.scheduled_for)}.`} style={{ marginTop: space.md }} />}
          {!leader && <Muted style={{ marginTop: space.md }}>You see messages sent by everyone at the school.</Muted>}
        </Sheet>
      )}
    </View>
  );
}

// ── Templates ───────────────────────────────────────────────────────────────────────────
const STARTERS = [
  { name: 'School closing', title: 'School closing', body: 'Dear parent, {school} closes for the holiday on [date] at [time]. Please arrange to pick up {first}. Thank you.' },
  { name: 'Opening day', title: 'School opening', body: 'Dear parent, {school} opens on [date]. {first} should report by [time] with all requirements. Fees balance must be cleared.' },
  { name: 'Parents meeting', title: 'Parents meeting', body: 'Dear parent of {name} ({class}), you are invited to a parents meeting on [date] at [time] in the school hall.' },
  { name: 'Exam results out', title: 'Results released', body: 'Dear parent, {first}\'s results for [exam] are now available in the School360 app.' },
  { name: 'Visiting day', title: 'Visiting day', body: 'Dear parent, visiting day is on [date] from [time]. Kindly carry your ID.' },
];
function Templates({ onUse }) {
  const [edit, setEdit] = useState(null);
  const { data, error, loading, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('message_templates').select('*').eq('school_id', sid).order('name');
    if (e) throw e;
    return rows || [];
  }, []);
  const save = async (t) => {
    const sid = await rpc('current_school_id');
    const row = { name: t.name.trim(), title: t.title.trim(), body: t.body.trim() };
    const { error: e } = t.id ? await supabase.from('message_templates').update(row).eq('id', t.id)
      : await supabase.from('message_templates').insert({ ...row, school_id: sid });
    if (e) throw e;
    setEdit(null); reload();
  };
  const remove = async (t) => { await supabase.from('message_templates').delete().eq('id', t.id); setEdit(null); reload(); };
  const list = data || [];
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: space.md }}>
        <Button small icon="plus" label="New template" onPress={() => setEdit({ name: '', title: '', body: '' })} />
        {!loading && !list.length && <Button small tone="secondary" icon="auto-fix" label="Add starter templates"
          onPress={async () => { for (const s of STARTERS) { try { await save(s); } catch { /* ignore */ } } }} />}
      </View>
      <ErrorBanner message={error} onRetry={reload} />
      <DataTable rows={list} onRowPress={setEdit} empty={{ title: 'No templates yet' }} columns={[
        { key: 'name', label: 'Template', flex: 1 },
        { key: 'body', label: 'Text', flex: 3, render: (t) => t.body },
        { key: 'use', label: '', render: (t) => <Button small tone="secondary" label="Use" onPress={() => onUse(t)} /> },
      ]} />
      {edit && <TemplateSheet value={edit} onClose={() => setEdit(null)} onSave={save} onDelete={remove} />}
    </View>
  );
}
function TemplateSheet({ value, onClose, onSave, onDelete }) {
  const [t, setT] = useState(value);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!t.name.trim() || !t.title.trim() || t.body.trim().length < 5) { setErr('Fill in the name, title and text.'); return; }
    setBusy(true);
    try { await onSave(t); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={value.id ? 'Edit template' : 'New template'} onClose={onClose}
      footer={<>{value.id && <Button label="Delete" tone="ghost" onPress={() => onDelete(value)} style={{ marginRight: 8 }} />}<Button label="Save" onPress={submit} loading={busy} /></>}>
      <Field label="Template name" value={t.name} onChangeText={(v) => setT({ ...t, name: v })} />
      <Field label="Title" value={t.title} onChangeText={(v) => setT({ ...t, title: v })} />
      <Field label="Text" value={t.body} onChangeText={(v) => setT({ ...t, body: v })} multiline inputStyle={{ minHeight: 110 }} />
      <Muted>{smsParts(t.body)} SMS part(s). Personal fields such as {'{name}'}, {'{first}'}, {'{class}'}, {'{parent}'} are filled in for each family.</Muted>
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Attendance alerts ─────────────────────────────────────────────────────────────────────
const DEFAULTS = { attendance_alerts: true, alert_statuses: ['absent'], alert_channel: 'app', alert_correction: true,
  chronic_threshold: 3, chronic_days: 14, results_channel: 'app', boarding_alert_parent: false, homework_sms: false, sms_signature: '',
  arrival_notice: false, arrival_channel: 'app', transport_notice: true, transport_channel: 'app', director_digest: true, digest_channel: 'both' };
function Alerts({ leader }) {
  const c = useColors();
  const [day, setDay] = useState(todayKE());
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const sum = useLoad(() => rpc('attendance_alert_summary', { p_day: day }), [day]);
  useEffect(() => {
    rpc('current_school_id').then((sid) => supabase.from('comm_settings').select('*').eq('school_id', sid).maybeSingle())
      .then(({ data }) => setS({ ...DEFAULTS, ...(data || {}), sms_signature: data?.sms_signature || '' })).catch(() => setS(DEFAULTS));
  }, []);
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const sid = await rpc('current_school_id');
      const { parent_channel, ...rest } = s;   // changed in WhatsApp & USSD (Director / Principal / School Admin only)
      const row = { ...rest, school_id: sid, sms_signature: s.sms_signature.trim() || null, updated_at: new Date().toISOString(),
        chronic_threshold: Math.max(0, Math.min(30, Number(s.chronic_threshold) || 0)), chronic_days: Math.max(3, Math.min(90, Number(s.chronic_days) || 14)) };
      const { error } = await supabase.from('comm_settings').upsert(row);
      if (error) throw error;
      setMsg('Saved.');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const d = sum.data || {};
  const notMarked = (d.all_classes || []).filter((k) => !(d.marked_classes || []).includes(k));
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <Field label="Day" value={day} onChangeText={setDay} style={{ width: 160 }} autoCapitalize="none" />
        <Button small tone="secondary" icon="refresh" label="Refresh" onPress={sum.refresh} style={{ marginBottom: space.md }} />
      </View>
      <ErrorBanner message={sum.error} onRetry={sum.reload} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label="Absent" value={String((d.absent || []).filter((a) => a.kind === 'absent').length)} icon="account-off-outline" tone="danger" />
        <StatTile label="Late" value={String((d.absent || []).filter((a) => a.kind === 'late').length)} icon="clock-alert-outline" tone="warning" />
        <StatTile label="Classes not marked" value={String(notMarked.length)} icon="clipboard-alert-outline" tone={notMarked.length ? 'warning' : 'success'} />
        <StatTile label="Repeated absence (14 days)" value={String((d.chronic || []).length)} icon="account-alert-outline" tone="danger" />
      </View>
      {notMarked.length > 0 && <InfoBanner tone="warning" message={`Not yet marked: ${notMarked.join(', ')}`} style={{ marginTop: space.sm }} />}
      <SectionTitle>Parents alerted</SectionTitle>
      <DataTable rows={d.absent || []} keyField="adm_no" empty={{ title: 'No absences recorded', message: 'Alerts go out automatically when a teacher saves attendance.' }} columns={[
        { key: 'name', label: 'Student', flex: 2 },
        { key: 'class', label: 'Class' },
        { key: 'kind', label: 'Status', render: (a) => <StatusBadge status={a.kind === 'absent' ? 'failed' : 'pending'} label={a.kind} /> },
        { key: 'session', label: 'Session', render: (a) => a.session || '—' },
        { key: 'sms', label: 'SMS', render: (a) => (a.sms ? 'Queued' : 'App only') },
      ]} />
      {(d.chronic || []).length > 0 && (
        <>
          <SectionTitle>Repeated absence: class teachers notified</SectionTitle>
          <DataTable rows={d.chronic} keyField="adm_no" columns={[
            { key: 'name', label: 'Student', flex: 2 }, { key: 'class', label: 'Class' }, { key: 'day', label: 'Flagged' },
          ]} />
        </>
      )}

      <SectionTitle>Alert settings</SectionTitle>
      {!s ? <Muted>Loading…</Muted> : (
        <Card>
          {!leader && <InfoBanner message="Only the Director, Principal, School Admin or Secretary can change these." style={{ marginBottom: space.md }} />}
          <Row label="Tell parents automatically" value={s.attendance_alerts} onChange={(v) => setS({ ...s, attendance_alerts: v })} disabled={!leader} c={c} />
          <MultiChips label="Alert when a student is" value={s.alert_statuses} onChange={(v) => setS({ ...s, alert_statuses: v })} disabled={!leader}
            options={[{ value: 'absent', label: 'Absent' }, { value: 'late', label: 'Late' }]} />
          <LabeledChips label="Send alerts by" value={s.alert_channel} onChange={(v) => leader && setS({ ...s, alert_channel: v })} options={CHANNELS} />
          <Row label="Send a correction if an absence is changed to present" value={s.alert_correction} onChange={(v) => setS({ ...s, alert_correction: v })} disabled={!leader} c={c} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Flag to class teacher after … absences" value={String(s.chronic_threshold)} keyboardType="number-pad" style={{ flex: 1 }}
              onChangeText={(v) => setS({ ...s, chronic_threshold: v.replace(/\D/g, '') })} editable={leader} />
            <Field label="… within this many days" value={String(s.chronic_days)} keyboardType="number-pad" style={{ flex: 1 }}
              onChangeText={(v) => setS({ ...s, chronic_days: v.replace(/\D/g, '') })} editable={leader} />
          </View>
          <Row label="Daily arrival notice: tell parents the time their child arrived (e.g. “arrived at school at 07:42”)" value={s.arrival_notice}
            onChange={(v) => setS({ ...s, arrival_notice: v })} disabled={!leader} c={c} />
          {s.arrival_notice && <LabeledChips label="Send arrival notices by" value={s.arrival_channel} onChange={(v) => leader && setS({ ...s, arrival_channel: v })} options={CHANNELS} />}
          {s.arrival_notice && s.arrival_channel !== 'app' && <InfoBanner tone="warning" message="An SMS for every child every day adds up. Most schools use app notices for arrivals and SMS for absences." style={{ marginBottom: space.md }} />}
          <Row label="Bus notices: tell parents when their child gets on and off the school bus" value={s.transport_notice}
            onChange={(v) => setS({ ...s, transport_notice: v })} disabled={!leader} c={c} />
          {s.transport_notice && <LabeledChips label="Send bus notices by" value={s.transport_channel} onChange={(v) => leader && setS({ ...s, transport_channel: v })} options={CHANNELS} />}
          <Row label="Evening brief to the School Director (fees collected, attendance, transport) at 18:30" value={s.director_digest}
            onChange={(v) => setS({ ...s, director_digest: v })} disabled={!leader} c={c} />
          {s.director_digest && <LabeledChips label="Send the brief by" value={s.digest_channel} onChange={(v) => leader && setS({ ...s, digest_channel: v })} options={CHANNELS} />}
          <Row label="SMS parents when a boarder misses roll call" value={s.boarding_alert_parent} onChange={(v) => setS({ ...s, boarding_alert_parent: v })} disabled={!leader} c={c} />
          <Row label="SMS parents when homework is set (the app always tells them)" value={s.homework_sms} onChange={(v) => setS({ ...s, homework_sms: v })} disabled={!leader} c={c} />
          <Field label="Sign-off added to alerts (optional)" value={s.sms_signature} onChangeText={(v) => setS({ ...s, sms_signature: v })} editable={leader}
            placeholder="e.g. - Hillcrest Sec. 0712 345 678" maxLength={60} />
          <ErrorBanner message={err} />
          {!!msg && <InfoBanner tone="success" message={msg} />}
          {leader && <Button label="Save settings" onPress={save} loading={busy} style={{ marginTop: space.sm }} />}
        </Card>
      )}
    </View>
  );
}
// ── WhatsApp & USSD for parents ───────────────────────────────────────────────────────────
const PARENT_CHANNELS = [
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp_sms', label: 'WhatsApp, SMS if it fails' },
  { value: 'whatsapp', label: 'WhatsApp only' },
];
// Are app notifications reaching phones? Every notice is also sent as a push notification.
function PushStatus() {
  const c = useColors();
  const s = useLoad(() => rpc('push_status'), []);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const d = s.data || {};
  const test = async () => {
    setBusy(true); setMsg('');
    try { setMsg((await rpc('push_test')) ? 'Sent. It should appear on your phone within a minute.' : 'None of your phones is registered. Open the installed app on a phone, sign in and allow notifications.'); } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  if (s.error) return null; // the update is not installed yet
  return (
    <Card style={{ marginBottom: space.sm }}>
      <Text style={[type.bodyStrong, { color: c.text }]}>App notifications</Text>
      <Muted style={{ marginTop: 4 }}>Free. Every notice also rings on the phones of families and staff who have the app.</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label="Family phones reached" value={String(d.parent_phones ?? '—')} icon="cellphone" />
        <StatTile label="Reached phones (7 days)" value={String(d.sent_7d ?? '—')} icon="bell-ring-outline" tone="success" />
        <StatTile label="Failed (7 days)" value={String(d.failed_7d ?? '—')} icon="bell-off-outline" tone={d.failed_7d ? 'danger' : 'primary'} />
      </View>
      {!!d.last_error && d.failed_7d > 0 && <Muted style={{ fontSize: 12 }}>Last problem: {d.last_error}</Muted>}
      {d.waiting > 0 && <InfoBanner tone="warning" message={`${d.waiting} notice${d.waiting === 1 ? ' is' : 's are'} waiting to be sent for more than 2 minutes. The sending service may not be running.`} />}
      <Button small tone="secondary" icon="bell-check-outline" label="Send a test to my phone" loading={busy} onPress={test} style={{ alignSelf: 'flex-start', marginTop: 6 }} />
      {!!msg && <Muted style={{ marginTop: 6 }}>{msg}</Muted>}
    </Card>
  );
}

function ParentChannels({ tools }) {
  const c = useColors();
  const a = useLoad(() => rpc('parent_channel_activity'), []);
  const [err, setErr] = useState('');
  const d = a.data || {};
  const change = async (v) => {
    setErr('');
    try { await rpc('set_parent_channel', { p_channel: v }); a.reload(); } catch (e) { setErr(e.message); }
  };
  const mayChange = tools.is_director || tools.can_charge_fees || tools.can_message;
  return (
    <View style={{ marginTop: space.md }}>
      <ErrorBanner message={a.error || err} onRetry={a.reload} />
      <PushStatus />
      <Card>
        <Text style={[type.bodyStrong, { color: c.text }]}>How parents get school messages</Text>
        <Muted style={{ marginTop: 4 }}>Fee reminders, receipts, absence alerts, results and notices that would go by SMS. WhatsApp messages are cheaper than SMS and parents can reply to the bot.</Muted>
        <LabeledChips label="Send by" value={d.channel || 'sms'} onChange={(v) => mayChange && change(v)} options={PARENT_CHANNELS} />
        {d.channel === 'whatsapp' && <InfoBanner tone="warning" message="Parents without WhatsApp (or who replied STOP) still get an SMS." />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
          <StatTile label="WhatsApp sent (7 days)" value={String(d.whatsapp_sent_7d ?? '—')} icon="whatsapp" tone="success" />
          <StatTile label="SMS sent (7 days)" value={String(d.sms_sent_7d ?? '—')} icon="message-text-outline" />
          <StatTile label="Parent questions (7 days)" value={String(d.chats_7d ?? '—')} icon="robot-outline" tone="info" />
        </View>
      </Card>
      <Card style={{ marginTop: space.sm }}>
        <Text style={[type.bodyStrong, { color: c.text }]}>What parents can do without the app</Text>
        <Muted style={{ marginTop: 4 }}>On WhatsApp, a parent sends one word to the School360 number, from the phone number on their child's record:</Muted>
        {[['BALANCE', 'fees owed for each child'], ['PAY 5000', 'an M-PESA prompt to pay fees'], ['RESULTS', 'latest exam mean and report card'],
          ['ATTENDANCE', 'last 7 days'], ['HOMEWORK', 'work due'], ['MEETING', 'booked parent–teacher meeting'], ['STOP / START', 'switch messages back to SMS or to WhatsApp']]
          .map(([k, v]) => <Text key={k} style={[type.body, { color: c.text, marginTop: 2 }]}><Text style={type.bodyStrong}>{k}</Text> · {v}</Text>)}
        <Muted style={{ marginTop: space.sm }}>Parents on any phone can dial the School360 USSD code for balance, paying fees, results, attendance and homework. Swahili words work too (SALIO, LIPA, MATOKEO).</Muted>
      </Card>
      <SectionTitle>Recent questions and replies</SectionTitle>
      <DataTable rows={(d.recent || []).map((r, i) => ({ ...r, id: i }))} empty={{ title: 'Nothing yet', message: 'Questions parents send by WhatsApp or USSD appear here.' }} columns={[
        { key: 'at', label: 'When', render: (r) => fmtWhen(r.at) },
        { key: 'phone', label: 'Phone' },
        { key: 'channel', label: 'Via', render: (r) => `${r.channel}${r.direction === 'out' ? ' · reply' : ''}` },
        { key: 'body', label: 'Message', flex: 3, render: (r) => String(r.body || '').slice(0, 200) },
      ]} />
    </View>
  );
}

function Row({ label, value, onChange, disabled, c }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.md }}>
      <Switch value={!!value} onValueChange={onChange} disabled={disabled} />
      <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>{label}</Text>
    </View>
  );
}
