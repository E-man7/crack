// Early warnings (students and classes slipping in attendance or marks, with an AI brief)
// and the Director's daily brief (money in, attendance, transport, boarding).
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage } from '../finance/ui';
import { formatKes, loadSchoolDoc, useLoad } from '../finance/lib';
import { printHtml, textDocHtml } from '../finance/docs';
import { Segments } from './ui';
import { invokeFn, rpc, todayKE, useStaffTools } from './lib';

const LEVEL_TONE = { high: 'danger', medium: 'warning', watch: 'info' };
const pct = (v) => (v == null ? '—' : `${Math.round(Number(v))}%`);
const delta = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}`);

export default function EarlyWarnings({ navigation }) {
  const c = useColors();
  const tools = useStaffTools();
  const [win, setWin] = useState(14);
  const [view, setView] = useState('students');
  const [level, setLevel] = useState('all');
  const w = useLoad(() => rpc('early_warnings', { p_window: win }), [win]);
  const [ai, setAi] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState('');
  const d = w.data || {};
  const students = (d.students || []).filter((s) => level === 'all' || s.level === level);
  const classes = d.classes || [];
  const n = (lv) => (d.students || []).filter((s) => s.level === lv).length;

  const summarise = async () => {
    setAiBusy(true); setAiErr('');
    try {
      const r = await invokeFn('ai-assist', { task: 'warnings_summary', input: { data: { ...d, students: (d.students || []).slice(0, 60) } } });
      setAi(r.text);
      rpc('save_brief_summary', { p_day: todayKE(), p_summary: r.text }).catch(() => {});
    } catch (e) { setAiErr(e.message); }
    setAiBusy(false);
  };
  const printAi = async () => printHtml(textDocHtml('Early-warning brief', new Date().toLocaleDateString('en-KE'), ai, await loadSchoolDoc()), 'early-warnings');

  return (
    <FinPage title="Early warnings" subtitle={d.school_wide ? 'Students and classes whose attendance or marks are slipping, before the report card shows it.'
      : `Your class${d.class ? `: ${d.class}` : ''}. Students whose attendance or marks are slipping.`}
      refreshing={w.refreshing} onRefresh={w.refresh} error={w.error} loading={w.data === undefined}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="High risk" value={String(n('high'))} icon="alert-octagon-outline" tone="danger" />
        <StatTile label="Medium" value={String(n('medium'))} icon="alert-outline" tone="warning" />
        <StatTile label="Watch" value={String(n('watch'))} icon="eye-outline" tone="info" />
        <StatTile label="Classes slipping" value={String(classes.filter((k) => k.flag).length)} icon="google-classroom" tone="warning" />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
        <Segments value={win} onChange={setWin} options={[{ value: 7, label: 'Last 7 days' }, { value: 14, label: '14 days' }, { value: 28, label: '28 days' }]} />
        <Segments value={view} onChange={setView} options={[{ value: 'students', label: 'Students', icon: 'account-alert-outline' }, { value: 'classes', label: 'Classes', icon: 'google-classroom' }]} />
      </View>
      <Muted style={{ marginTop: 6 }}>Attendance compares the last {d.window_days || win} days with the {(d.window_days || win) * 3} days before. Marks compare each student's two most recent exams.</Muted>

      <Card style={{ marginTop: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>AI brief</Text>
          {!!ai && <Button small tone="secondary" icon="printer" label="Print" onPress={printAi} />}
          {tools?.can_use_ai !== false && <Button small icon="creation" label={ai ? 'Redo' : 'Summarise for me'} onPress={summarise} loading={aiBusy} disabled={!(d.students || []).length && !classes.length} />}
        </View>
        <ErrorBanner message={aiErr} />
        {ai ? <Text selectable style={[type.body, { color: c.text, marginTop: 8 }]}>{ai}</Text>
          : <Muted style={{ marginTop: 4 }}>Get a short brief: who needs help first, which classes are slipping, and what to do this week.</Muted>}
      </Card>

      {view === 'students' ? (
        <>
          <View style={{ marginTop: space.md }}>
            <Segments value={level} onChange={setLevel} options={[{ value: 'all', label: 'All' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'watch', label: 'Watch' }]} />
          </View>
          <SectionTitle>Students</SectionTitle>
          <DataTable rows={students} keyField="adm_no" empty={{ title: 'No warnings', message: 'No student shows a drop in attendance or marks.' }} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (s) => (
              <View><Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text><Muted style={{ fontSize: 12 }}>{s.adm_no} · {s.class}</Muted>
                {(s.reasons || []).map((r) => <Muted key={r} style={{ fontSize: 12 }}>• {r}</Muted>)}</View>) },
            { key: 'level', label: 'Risk', render: (s) => <Badge label={s.level} tone={LEVEL_TONE[s.level]} /> },
            { key: 'att_recent', label: 'Attendance', render: (s) => `${pct(s.att_recent)} (was ${pct(s.att_prev)})` },
            { key: 'last_pct', label: 'Marks', render: (s) => `${pct(s.last_pct)} (was ${pct(s.prev_pct)})` },
            { key: 'balance', label: 'Fee balance', render: (s) => (s.balance > 0 ? formatKes(s.balance) : '—') },
          ]} />
        </>
      ) : (
        <>
          <SectionTitle>Classes: now against before and against the school</SectionTitle>
          <DataTable rows={classes} keyField="class" columns={[
            { key: 'class', label: 'Class', render: (k) => (<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{k.class}</Text>{k.flag && <Badge label="slipping" tone="warning" />}</View>) },
            { key: 'att_recent', label: 'Attendance', render: (k) => `${pct(k.att_recent)} (${delta(k.att_change)})` },
            { key: 'att_vs_school', label: 'vs school', render: (k) => delta(k.att_vs_school) },
            { key: 'last_pct', label: 'Latest mean', render: (k) => `${pct(k.last_pct)} (${delta(k.pct_change)})` },
            { key: 'vs_school', label: 'vs school', render: (k) => delta(k.vs_school) },
            { key: 'at_risk', label: 'At risk' },
          ]} />
        </>
      )}
    </FinPage>
  );
}

export function DirectorBrief() {
  const c = useColors();
  const [day, setDay] = useState(todayKE());
  const b = useLoad(() => rpc('director_brief', { p_day: day }), [day]);
  const [ai, setAi] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const d = b.data || {};
  const col = d.collections;
  const att = d.attendance || {};
  const shift = (n) => { const x = new Date(`${day}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); setDay(x.toISOString().slice(0, 10)); setAi(''); };
  const summarise = async () => {
    setBusy(true); setErr('');
    try {
      const { past, ...rest } = d;
      const r = await invokeFn('ai-assist', { task: 'brief_summary', input: { data: rest } });
      setAi(r.text);
      rpc('save_brief_summary', { p_day: day, p_summary: r.text }).catch(() => {});
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <FinPage title="Daily brief" subtitle="Sent to the School Director by SMS every evening at 18:30. Open it any time for the live picture."
      refreshing={b.refreshing} onRefresh={b.refresh} error={b.error} loading={b.data === undefined}
      actions={<>
        <Button small tone="secondary" icon="chevron-left" label="Day before" onPress={() => shift(-1)} />
        <Button small tone="secondary" icon="calendar-today" label="Today" onPress={() => { setDay(todayKE()); setAi(''); }} />
        {day < todayKE() && <Button small tone="secondary" icon="chevron-right" label="Next day" onPress={() => shift(1)} />}
      </>}>
      <Muted style={{ marginTop: space.sm }}>{new Date(`${day}T12:00:00`).toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</Muted>
      {col && (
        <>
          <SectionTitle>Money in</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
            <StatTile label={`Collected (${col.receipts} receipts)`} value={formatKes(col.total)} icon="cash-multiple" tone="success" />
            <StatTile label="Day before" value={formatKes(col.yesterday)} icon="history" tone="primary" />
            <StatTile label="Last 7 days" value={formatKes(col.week)} icon="calendar-week" tone="primary" />
            <StatTile label="This month" value={formatKes(col.month)} icon="calendar-month" tone="primary" />
          </View>
          <Muted>M-PESA {formatKes(col.mpesa)} · Cash {formatKes(col.cash)} · Bank {formatKes(col.bank)} · Other {formatKes(col.other)}</Muted>
          <Muted>Outstanding fees: {formatKes(d.outstanding)}{d.unmatched_mpesa ? ` · ${d.unmatched_mpesa} M-PESA payments waiting to be matched` : ''}</Muted>
        </>
      )}
      <SectionTitle>Attendance</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label={`Present of ${att.students || 0}`} value={String(att.present || 0)} icon="account-check-outline" tone="success" />
        <StatTile label="Absent" value={String(att.absent || 0)} icon="account-off-outline" tone="danger" />
        <StatTile label="Late" value={String(att.late || 0)} icon="clock-alert-outline" tone="warning" />
        <StatTile label="Classes not marked" value={String(att.classes_not_marked || 0)} icon="clipboard-alert-outline" tone={att.classes_not_marked ? 'warning' : 'success'} />
      </View>
      <SectionTitle>Transport and boarding</SectionTitle>
      <Muted>Trips {d.transport?.completed || 0}/{d.transport?.trips || 0} completed · {d.transport?.no_shows || 0} bus no-shows</Muted>
      <Muted>Boarders out on exeat {d.boarding?.out_now || 0} · exeat requests {d.boarding?.requests || 0} · sick-bay visits {d.boarding?.sickbay_today || 0}</Muted>

      {!!d.text && (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.label, { color: c.muted }]}>SMS the Director receives</Text>
          <Text selectable style={[type.body, { color: c.text, marginTop: 4 }]}>{d.text}</Text>
        </Card>
      )}
      <Card style={{ marginTop: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>AI summary</Text>
          <Button small icon="creation" label={ai ? 'Redo' : 'Summarise'} onPress={summarise} loading={busy} />
        </View>
        <ErrorBanner message={err} />
        {ai ? <Text selectable style={[type.body, { color: c.text, marginTop: 8 }]}>{ai}</Text> : <Muted>What needs your attention today, in a few lines.</Muted>}
      </Card>
      {(d.past || []).length > 0 && (
        <>
          <SectionTitle>Past days</SectionTitle>
          <DataTable rows={d.past} keyField="day" onRowPress={(p) => { setDay(p.day); setAi(p.ai_summary || ''); }} columns={[
            { key: 'day', label: 'Day' },
            { key: 'col', label: 'Collected', render: (p) => formatKes(p.data?.collections?.total) },
            { key: 'att', label: 'Present', render: (p) => `${p.data?.attendance?.present ?? '—'}/${p.data?.attendance?.students ?? '—'}` },
            { key: 'abs', label: 'Absent', render: (p) => String(p.data?.attendance?.absent ?? '—') },
          ]} />
        </>
      )}
      {!col && <InfoBanner message="Fee figures are shown to the Director and finance staff only." style={{ marginTop: space.md }} />}
    </FinPage>
  );
}
