// Collections: who owes what, debt aging, and fee reminders (in-app + SMS)
// with placeholders, filters and scheduling.
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Money, Sheet, StatusBadge, Toolbar } from './ui';
import {
  classesOf, exportTable, fmtDate, fmtDateTime, formatKes, invokeFn, isISODate, loadRoster, loadSchoolDoc, num, rpc,
  todayISO, useFinancePerms, useLoad,
} from './lib';
import { printHtml, reportHtml } from './docs';

const TEMPLATES = [
  { label: 'Polite reminder', title: 'Fee balance reminder', only: 'any',
    message: 'Dear {parent}, {name} ({adm}, {class}) has a fee balance of {balance}: {items}. Kindly pay via Paybill {paybill}, account {adm}. Thank you. {school}' },
  { label: 'Opening day', title: 'Fees before opening day', only: 'any',
    message: 'Dear {parent}, as we prepare for opening, {name} owes {term_balance} for this term and {arrears} from earlier terms. Please clear it via Paybill {paybill}, account {adm}. {school}' },
  { label: 'Arrears only', title: 'Unpaid fees from earlier terms', only: 'arrears',
    message: 'Dear {parent}, {name} ({class}) has unpaid fees of {arrears} from previous terms. Please clear them via Paybill {paybill}, account {adm}. {school}' },
  { label: 'Final notice', title: 'Final fee notice', only: 'any',
    message: 'Dear {parent}, this is a final reminder that {name} ({class}) owes {balance}. Please pay or contact the bursar to agree a payment plan. {school}' },
  { label: 'Thanks + balance', title: 'Thank you for paying', only: 'any',
    message: 'Dear {parent}, thank you for the payments for {name}. Paid so far {paid}; balance left {balance}. {school}' },
];
// Filled in on the server for each family's own child when the reminder goes out.
export const FEE_FIELDS = [
  { key: '{name}', help: "student's full name" }, { key: '{first}', help: 'first name' }, { key: '{adm}', help: 'admission no.' },
  { key: '{class}', help: 'class' }, { key: '{parent}', help: "parent's name" },
  { key: '{balance}', help: 'total owed' }, { key: '{term_balance}', help: 'owed for this term' },
  { key: '{arrears}', help: 'owed from earlier terms' }, { key: '{term_fees}', help: "this term's fees" },
  { key: '{items}', help: 'owed per item, e.g. Tuition KES 12,000, Bus KES 3,000' },
  { key: '{paid}', help: 'paid so far' }, { key: '{paybill}', help: 'school paybill' }, { key: '{school}', help: 'school name' },
];
const ONLY = [
  { value: 'any', label: 'Everyone who owes' },
  { value: 'arrears', label: 'Only those with arrears (earlier terms)' },
  { value: 'current', label: 'Only those owing for this term' },
];

/** Tappable list of personal fields; tapping adds the field to the end of the message. */
export function FieldChips({ fields, onPick }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.sm }}>
      {fields.map((f) => (
        <Text key={f.key} onPress={() => onPick(f.key)} accessibilityRole="button" accessibilityLabel={`Insert ${f.help}`}
          style={[type.label, { color: c.primary, borderWidth: 1, borderColor: c.border, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }]}>
          {f.key} <Text style={{ color: c.muted }}>{f.help}</Text>
        </Text>
      ))}
    </View>
  );
}

export default function Defaulters({ navigation }) {
  const perms = useFinancePerms() || {};
  const [tab, setTab] = useState('list');
  return (
    <FinPage title="Collections" subtitle="Balances, debt age and reminders to parents.">
      <Chips value={tab} onChange={setTab} style={{ marginTop: space.md }} options={[
        { value: 'list', label: 'Who owes', icon: 'account-alert-outline' },
        { value: 'aging', label: 'Debt age', icon: 'timer-sand' },
        { value: 'reminders', label: 'Reminders', icon: 'bell-ring-outline' },
        { value: 'sms', label: 'SMS log', icon: 'message-text-outline' },
      ]} />
      {tab === 'list' && <OwingList perms={perms} navigation={navigation} />}
      {tab === 'aging' && <Aging navigation={navigation} />}
      {tab === 'reminders' && <Reminders perms={perms} />}
      {tab === 'sms' && <SmsLog />}
    </FinPage>
  );
}

// ── Who owes ──────────────────────────────────────────────────────────────────────────
function OwingList({ perms, navigation }) {
  const [roster, setRoster] = useState([]);
  const [cls, setCls] = useState('all');
  const [minBal, setMinBal] = useState('');
  const [maxPct, setMaxPct] = useState('');
  const [plans, setPlans] = useState('include');
  const [q, setQ] = useState('');
  const [remind, setRemind] = useState(false);
  const filter = useMemo(() => ({
    classes: cls === 'all' ? [] : [cls],
    min_balance: num(minBal) || 0,
    max_percent: maxPct ? num(maxPct) : null,
    exclude_plans: plans === 'exclude',
  }), [cls, minBal, maxPct, plans]);

  const { data, error, loading, reload } = useLoad(async () => {
    const [rows, r] = await Promise.all([rpc('defaulters', { p_filter: filter }), loadRoster()]);
    setRoster(r);
    return rows || [];
  }, [JSON.stringify(filter)]);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((d) => !s || d.name?.toLowerCase().includes(s) || d.adm_no.toLowerCase().includes(s));
  }, [data, q]);
  const total = rows.reduce((a, r) => a + Number(r.balance || 0), 0);
  const noPhone = rows.filter((r) => !r.phone).length;

  const cols = [
    { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} · ${r.adm_no}` },
    { key: 'class', label: 'Class' },
    { key: 'billed', label: 'Billed', money: true, align: 'right' },
    { key: 'paid', label: 'Paid', money: true, align: 'right' },
    { key: 'balance', label: 'Balance', align: 'right', render: (r) => <Money value={r.balance} tone="danger" /> },
    { key: 'percent', label: 'Paid %', align: 'right', render: (r) => `${r.percent}%` },
    { key: 'last_payment', label: 'Last paid', render: (r) => (r.last_payment ? fmtDate(r.last_payment) : 'Never') },
    { key: 'flags', label: 'Notes', flex: 1.4, render: (r) => [r.has_plan && 'On a plan', r.sponsor && `Sponsor: ${r.sponsor}`, r.bounced && 'Bounced cheque', !r.phone && 'No phone'].filter(Boolean).join(' · ') || '—' },
  ];
  const exportRows = () => exportTable('fee-balances', ['Adm No', 'Name', 'Class', 'Billed', 'Paid', 'Balance', 'Paid %', 'Last paid', 'Parent phone', 'On plan', 'Sponsor'],
    rows.map((r) => [r.adm_no, r.name, r.class, r.billed, r.paid, r.balance, r.percent, r.last_payment, r.phone, r.has_plan ? 'Yes' : '', r.sponsor]));
  const printList = async () => {
    const school = await loadSchoolDoc();
    await printHtml(reportHtml({
      title: 'Fee balances', subtitle: `${cls === 'all' ? 'All classes' : cls} · ${fmtDate(todayISO())}`, school,
      kpis: [{ label: 'Students', value: rows.length }, { label: 'Owed', value: formatKes(total) }, { label: 'Without phone', value: noPhone }],
      columns: ['Adm No', 'Name', 'Class', 'Billed', 'Paid', 'Balance', 'Paid %'],
      rows: rows.map((r) => [r.adm_no, r.name, r.class || '', Number(r.billed), Number(r.paid), Number(r.balance), `${r.percent}%`]),
      totals: ['', 'Total', '', rows.reduce((a, r) => a + Number(r.billed), 0), rows.reduce((a, r) => a + Number(r.paid), 0), total, ''],
    }), 'fee-balances');
  };

  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Students owing" value={String(rows.length)} icon="account-group-outline" tone="warning" />
        <StatTile label="Total owed" value={formatKes(total)} icon="cash-remove" tone="danger" />
        <StatTile label="No parent phone" value={String(noPhone)} icon="phone-off-outline" tone="info" />
      </View>
      <LabeledChips label="Class" value={cls} onChange={setCls} options={[{ value: 'all', label: 'All' }, ...classesOf(roster).map((x) => ({ value: x, label: x }))]} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Field label="Balance above (KES)" value={minBal} onChangeText={setMinBal} keyboardType="numeric" style={{ flex: 1, minWidth: 150 }} />
        <Field label="Paid less than (%)" value={maxPct} onChangeText={setMaxPct} keyboardType="numeric" placeholder="e.g. 50" style={{ flex: 1, minWidth: 150 }} />
        <Field label="Search" value={q} onChangeText={setQ} placeholder="Name or adm no" style={{ flex: 1, minWidth: 150 }} />
      </View>
      <LabeledChips label="Payment plans" value={plans} onChange={setPlans} options={[{ value: 'include', label: 'Include' }, { value: 'exclude', label: 'Leave out students on a plan' }]} />
      <Toolbar>
        {perms.can_manage && <Button label={`Remind these ${rows.length}`} icon="bell-ring-outline" small onPress={() => setRemind(true)} disabled={!rows.length} />}
        <Button label="PDF" icon="file-pdf-box" small tone="secondary" onPress={printList} disabled={!rows.length} />
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" onPress={exportRows} disabled={!rows.length} />
      </Toolbar>
      <ErrorBanner message={error} onRetry={reload} />
      {loading ? <Muted style={{ marginTop: space.md }}>Loading…</Muted> : (
        <DataTable columns={cols} rows={rows} keyField="adm_no" empty={{ title: 'Nobody owes with these filters' }}
          onRowPress={(r) => navigation?.navigate?.('FinStatements', { adm_no: r.adm_no })} />
      )}
      <ReminderSheet visible={remind} onClose={() => setRemind(false)} filter={{ ...filter, adm_nos: q.trim() ? rows.map((r) => r.adm_no) : undefined }} />
    </>
  );
}

// ── Debt aging ──────────────────────────────────────────────────────────────────────────
function Aging({ navigation }) {
  const c = useColors();
  const { data, error, loading, reload } = useLoad(() => rpc('debt_aging'), []);
  const t = data?.totals || {};
  const buckets = [['current', 'Not yet due'], ['d30', '1–30 days'], ['d60', '31–60 days'], ['d90', '61–90 days'], ['d90p', 'Over 90 days']];
  const max = Math.max(1, ...buckets.map(([k]) => Number(t[k] || 0)));
  const print = async () => {
    const school = await loadSchoolDoc();
    await printHtml(reportHtml({
      title: 'Debt aging', subtitle: fmtDate(todayISO()), school,
      kpis: buckets.map(([k, l]) => ({ label: l, value: formatKes(t[k]) })),
      columns: ['Adm No', 'Name', 'Class', 'Not due', '1–30', '31–60', '61–90', '90+', 'Total'],
      rows: (data?.students || []).map((s) => [s.adm_no, s.name, s.class || '', +s.current, +s.d30, +s.d60, +s.d90, +s.d90p, +s.total]),
      totals: ['', 'Total', '', +t.current, +t.d30, +t.d60, +t.d90, +t.d90p, +t.total],
    }), 'debt-aging');
  };
  return (
    <>
      <ErrorBanner message={error} onRetry={reload} style={{ marginTop: space.md }} />
      {loading ? <Muted style={{ marginTop: space.md }}>Loading…</Muted> : (
        <>
          <Card style={{ marginTop: space.md }}>
            <SectionTitle style={{ marginTop: 0 }}>{formatKes(t.total)} owed by {t.students || 0} students</SectionTitle>
            <Muted>Age counts from the invoice due date (or the billing date plus the due days in settings).</Muted>
            {buckets.map(([k, l], i) => (
              <View key={k} style={{ marginTop: space.sm }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[type.body, { color: c.text }]}>{l}</Text>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(t[k])}</Text>
                </View>
                <View style={{ height: 10, borderRadius: 5, backgroundColor: c.cardAlt, marginTop: 4 }}>
                  <View style={{ height: 10, borderRadius: 5, width: `${(Number(t[k] || 0) / max) * 100}%`, backgroundColor: [c.success, c.info, c.warning, c.danger, c.danger][i] }} />
                </View>
              </View>
            ))}
          </Card>
          <Toolbar><Button label="PDF" icon="file-pdf-box" small tone="secondary" onPress={print} />
            <Button label="CSV" icon="file-delimited-outline" small tone="secondary"
              onPress={() => exportTable('debt-aging', ['Adm No', 'Name', 'Class', 'Not due', '1-30', '31-60', '61-90', '90+', 'Total', 'Oldest (days)'],
                (data?.students || []).map((s) => [s.adm_no, s.name, s.class, s.current, s.d30, s.d60, s.d90, s.d90p, s.total, s.oldest_days]))} /></Toolbar>
          <DataTable keyField="adm_no" rows={data?.students || []} onRowPress={(r) => navigation?.navigate?.('FinStatements', { adm_no: r.adm_no })}
            columns={[
              { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} · ${r.adm_no}` },
              { key: 'class', label: 'Class' },
              { key: 'current', label: 'Not due', money: true, align: 'right' },
              { key: 'd30', label: '1–30', money: true, align: 'right' },
              { key: 'd60', label: '31–60', money: true, align: 'right' },
              { key: 'd90', label: '61–90', money: true, align: 'right' },
              { key: 'd90p', label: '90+', money: true, align: 'right' },
              { key: 'total', label: 'Total', align: 'right', render: (r) => <Money value={r.total} tone="danger" /> },
            ]} />
        </>
      )}
    </>
  );
}

// ── Reminder composer ─────────────────────────────────────────────────────────────────────
function ReminderSheet({ visible, onClose, filter, onSent }) {
  const [title, setTitle] = useState(TEMPLATES[0].title);
  const [message, setMessage] = useState(TEMPLATES[0].message);
  const [only, setOnly] = useState('any');
  const [channel, setChannel] = useState('app');
  const [when, setWhen] = useState('now');
  const [date, setDate] = useState(todayISO());
  const [time, setTime] = useState('08:00');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const [preview, setPreview] = useState(null);
  const fullFilter = useMemo(() => ({ ...(filter || {}), only }), [filter, only]);

  // Exactly what the first family would get, worked out by the server (debounced).
  useEffect(() => {
    if (!visible || done) return undefined;
    let live = true;
    const t = setTimeout(() => {
      rpc('reminder_preview', { p_message: message, p_filter: fullFilter })
        .then((p) => live && setPreview(p)).catch((e) => live && setPreview({ error: e.message }));
    }, 500);
    return () => { live = false; clearTimeout(t); };
  }, [visible, done, message, JSON.stringify(fullFilter)]); // eslint-disable-line react-hooks/exhaustive-deps

  const sample = preview?.sample?.text || '';
  const smsParts = Math.ceil((sample.length || 1) / 160);

  const send = async () => {
    setErr('');
    if (when === 'later' && (!isISODate(date) || !/^\d{2}:\d{2}$/.test(time))) { setErr('Enter the date as YYYY-MM-DD and time as HH:MM'); return; }
    setBusy(true);
    try {
      const at = when === 'later' ? new Date(`${date}T${time}:00+03:00`).toISOString() : null;
      const res = await rpc('send_fee_reminder', { p_title: title, p_message: message, p_channel: channel, p_filter: fullFilter, p_scheduled_for: at });
      if (res?.sms_queued) { try { await invokeFn('sms-send', {}); } catch { /* the daily job retries */ } }
      setDone(res);
      onSent?.();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const close = () => { setDone(null); setPreview(null); onClose(); };
  return (
    <Sheet visible={visible} title="Send a fee reminder"
      subtitle={preview && !preview.error ? `${preview.count} families owe now${preview.no_phone ? ` · ${preview.no_phone} without a phone` : ''}` : undefined}
      onClose={close} maxWidth={680}
      footer={done ? <Button label="Done" onPress={close} /> : <><Button label="Cancel" tone="secondary" onPress={close} style={{ marginRight: 8 }} />
        <Button label={when === 'later' ? 'Schedule' : 'Send now'} icon="send" onPress={send} loading={busy} disabled={preview?.count === 0} /></>}>
      {done ? (
        <>
          <InfoBanner tone="success" message={done.status === 'scheduled' ? 'Reminder scheduled. It goes out at the chosen time to whoever still owes then, each with their own figures.'
            : `Sent to ${done.recipients} families${done.sms_queued ? `, ${done.sms_queued} SMS queued` : ''}. Each got their own child's details.`} />
          {!!done.example && <Card style={{ marginTop: space.sm }}><Muted>Example of what one family received</Muted><Text>{done.example}</Text></Card>}
        </>
      ) : (
        <>
          <InfoBanner message="Write the message once. When it goes out, the server fills in each family's own child: name, class and what they owe. Families who don't owe are skipped." />
          <LabeledChips label="Template" value={null} onChange={(i) => { setTitle(TEMPLATES[i].title); setMessage(TEMPLATES[i].message); setOnly(TEMPLATES[i].only); }}
            options={TEMPLATES.map((t, i) => ({ value: i, label: t.label }))} />
          <LabeledChips label="Who gets it" value={only} onChange={setOnly} options={ONLY} />
          <Field label="Title" value={title} onChangeText={setTitle} />
          <Field label="Message" value={message} onChangeText={setMessage} multiline inputStyle={{ minHeight: 110, textAlignVertical: 'top' }} />
          <Muted style={{ marginBottom: 4 }}>Tap to add a personal field:</Muted>
          <FieldChips fields={FEE_FIELDS} onPick={(k) => setMessage((m) => `${m}${m.endsWith(' ') || !m ? '' : ' '}${k}`)} />
          {preview?.error ? <ErrorBanner message={preview.error} /> : (
            <Card style={{ marginBottom: space.md }}>
              {preview?.sample ? (
                <>
                  <Muted>Preview: what the family of {preview.sample.name} ({preview.sample.adm_no}) will get</Muted>
                  <Text>{sample}</Text>
                  {channel !== 'app' && <Muted>{sample.length} characters · about {smsParts} SMS each</Muted>}
                </>
              ) : <Muted>{preview ? 'Nobody matches: no family owes with these settings.' : 'Working out the preview…'}</Muted>}
            </Card>
          )}
          <LabeledChips label="Send by" value={channel} onChange={setChannel} options={[
            { value: 'app', label: 'App notice (free)' }, { value: 'sms', label: 'SMS' }, { value: 'both', label: 'Both' }]} />
          <LabeledChips label="When" value={when} onChange={setWhen} options={[{ value: 'now', label: 'Now' }, { value: 'later', label: 'Schedule' }]} />
          {when === 'later' && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Date" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
              <Field label="Time (EAT)" value={time} onChangeText={setTime} placeholder="08:00" style={{ flex: 1 }} />
            </View>
          )}
          {channel !== 'app' && <Muted>SMS needs SMS turned on in Finance settings and the SMS provider set up. Families without a phone get the app notice only.</Muted>}
          <ErrorBanner message={err} />
        </>
      )}
    </Sheet>
  );
}

function Reminders({ perms }) {
  const [open, setOpen] = useState(false);
  const { data, error, loading, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('fee_reminders').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(100);
    if (e) throw e;
    return rows || [];
  }, []);
  const cancel = async (r) => { try { await rpc('cancel_fee_reminder', { p_id: r.id }); reload(); } catch { /* shown on reload */ } };
  return (
    <>
      {perms.can_manage && <Toolbar><Button label="New reminder to everyone owing" icon="plus" small onPress={() => setOpen(true)} /></Toolbar>}
      <ErrorBanner message={error} onRetry={reload} />
      {loading ? <Muted style={{ marginTop: space.md }}>Loading…</Muted> : !data.length ? <EmptyState icon="bell-outline" title="No reminders sent yet" /> : data.map((r) => (
        <Card key={r.id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[type.bodyStrong, { flex: 1 }]}>{r.title}</Text><StatusBadge status={r.status} />
          </View>
          {r.example ? (
            <>
              <Muted>Example of what one family received:</Muted>
              <Text numberOfLines={4}>{r.example}</Text>
            </>
          ) : <Muted numberOfLines={3}>Template: {r.message}</Muted>}
          <Muted>{r.channel === 'both' ? 'App + SMS' : r.channel === 'sms' ? 'SMS' : 'App'} · by {r.created_by_name} · {fmtDateTime(r.created_at)}</Muted>
          {r.status === 'scheduled' && <Muted>Goes out {fmtDateTime(r.scheduled_for)}</Muted>}
          {r.status === 'sent' && <Muted>{r.recipients} families, each with their own child's details · {r.sms_queued || 0} SMS · {fmtDateTime(r.sent_at)}</Muted>}
          {r.filter?.only === 'arrears' && <Muted>Only families with arrears</Muted>}
          {r.filter?.only === 'current' && <Muted>Only families owing for this term</Muted>}
          {r.status === 'scheduled' && perms.can_manage && <Button label="Cancel" small tone="ghost" onPress={() => cancel(r)} style={{ alignSelf: 'flex-start' }} />}
        </Card>
      ))}
      <ReminderSheet visible={open} onClose={() => setOpen(false)} filter={{}} onSent={reload} />
    </>
  );
}

function SmsLog() {
  const [status, setStatus] = useState('all');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const { data, error, loading, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    let q = supabase.from('sms_outbox').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(300);
    if (status !== 'all') q = q.eq('status', status);
    const { data: rows, error: e } = await q;
    if (e) throw e;
    return rows || [];
  }, [status]);
  const flush = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await invokeFn('sms-send', {});
      setMsg(r?.configured === false ? 'The SMS provider is not set up yet (Africa\'s Talking keys).' : `Sent ${r?.sent || 0}, failed ${r?.failed || 0}.`);
      reload();
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  return (
    <>
      <Chips value={status} onChange={setStatus} style={{ marginTop: space.md }} options={['all', 'queued', 'sent', 'failed'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} />
      <Toolbar><Button label="Send queued now" icon="send-clock-outline" small onPress={flush} loading={busy} /></Toolbar>
      {!!msg && <InfoBanner message={msg} style={{ marginTop: space.sm }} />}
      <ErrorBanner message={error} onRetry={reload} />
      {!loading && (
        <DataTable rows={data || []} empty={{ title: 'No SMS yet' }} columns={[
          { key: 'phone', label: 'Phone' },
          { key: 'message', label: 'Message', flex: 3 },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'created_at', label: 'Queued', render: (r) => fmtDateTime(r.created_at) },
          { key: 'error', label: 'Error', render: (r) => r.error || '—', hideOnCard: true },
        ]} />
      )}
    </>
  );
}

export { ReminderSheet };
