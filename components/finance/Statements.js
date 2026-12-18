// Student fee statements (one or a whole class), clearance certificates /
// exam cards / gate passes with QR verification.
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Money, StudentField, Toolbar } from './ui';
import {
  classesOf, fmtDate, fmtDateTime, formatKes, isISODate, loadRoster, loadSchoolDoc, loadTerms, num, rpc, useFinancePerms, useLoad,
} from './lib';
import { certificatesHtml, printHtml, shareVia, statementsHtml } from './docs';
import { TermPicker } from './Billing';
import { FamilyCard, FeeBreakdownCard } from './FeeBreakdown';

export default function Statements({ route }) {
  const [tab, setTab] = useState('one');
  return (
    <FinPage title="Statements & clearance" subtitle="Fee statements for parents, and clearance certificates checked by QR code.">
      <Chips value={tab} onChange={setTab} style={{ marginTop: space.md }} options={[
        { value: 'one', label: 'One student', icon: 'account-outline' },
        { value: 'class', label: 'Whole class', icon: 'account-group-outline' },
        { value: 'clear', label: 'Clearance', icon: 'certificate-outline' },
        { value: 'issued', label: 'Issued', icon: 'history' },
      ]} />
      {tab === 'one' && <OneStatement initialAdm={route?.params?.adm_no} />}
      {tab === 'class' && <ClassStatements />}
      {tab === 'clear' && <Clearance />}
      {tab === 'issued' && <Issued />}
    </FinPage>
  );
}

function OneStatement({ initialAdm }) {
  const c = useColors();
  const [student, setStudent] = useState(null);
  useEffect(() => {
    if (!initialAdm) return;
    loadRoster().then((r) => setStudent(r.find((s) => s.adm_no === initialAdm) || null)).catch(() => {});
  }, [initialAdm]);
  const { data, error, loading } = useLoad(async () => {
    if (!student) return null;
    const [st, { data: par }] = await Promise.all([
      rpc('student_statement', { p_adm_no: student.adm_no }),
      supabase.from('parents').select('emergency_contact_phone_number, email').eq('adm_no', student.adm_no)
        .order('emergency_contact_is_primary', { ascending: false }).limit(1).maybeSingle(),
    ]);
    return { ...st, phone: par?.emergency_contact_phone_number, email: par?.email };
  }, [student?.adm_no]);
  const bal = Number(data?.balance || 0);
  const text = data ? `Fee statement for ${data.student?.name} (${data.student?.adm_no}). ${bal < 0 ? `Credit ${formatKes(-bal)}` : `Balance ${formatKes(bal)}`}. `
    + (data.entries || []).slice(-5).map((e) => `${fmtDate(e.date)} ${e.description} ${e.debit ? `+${formatKes(e.debit)}` : `-${formatKes(e.credit)}`}`).join('; ') : '';
  return (
    <View style={{ marginTop: space.md }}>
      <StudentField value={student} onChange={setStudent} />
      <ErrorBanner message={error} />
      {student && loading && <Muted>Loading…</Muted>}
      {data && (
        <>
          <Card>
            <KV label="Billed (all terms)" value={formatKes((data.terms || []).reduce((a, t) => a + Number(t.billed || 0), 0))} />
            <KV label="Paid (all terms)" value={formatKes((data.terms || []).reduce((a, t) => a + Number(t.paid || 0), 0))} />
            <KV label={bal < 0 ? 'Credit' : 'Balance'} value={<Money value={Math.abs(bal)} tone={bal > 0 ? 'danger' : 'success'} />} strong />
            {(data.by_item || []).length > 0 && <Muted style={{ marginTop: 6 }}>Paid toward: {data.by_item.map((b) => `${b.label} ${formatKes(b.amount)}`).join(' · ')}</Muted>}
          </Card>
          <Toolbar>
            <Button label="Print / PDF" icon="file-pdf-box" small onPress={() => printHtml(statementsHtml([data]), `statement-${student.adm_no}`)} />
            <Button label="WhatsApp" icon="whatsapp" small tone="secondary" onPress={() => shareVia('whatsapp', { phone: data.phone, text })} />
            <Button label="SMS" icon="message-text-outline" small tone="secondary" onPress={() => shareVia('sms', { phone: data.phone, text })} />
            <Button label="Email" icon="email-outline" small tone="secondary" onPress={() => shareVia('email', { email: data.email, subject: 'Fee statement', text })} />
          </Toolbar>
          {(data.terms || []).length > 0 && (
            <>
              <SectionTitle>By term</SectionTitle>
              <DataTable keyField="key" rows={data.terms.map((t, i) => ({ ...t, key: i }))} columns={[
                { key: 'term', label: 'Term', render: (t) => [t.term, t.academic_year].filter(Boolean).join(' ') || 'Fees' },
                { key: 'billed', label: 'Billed', money: true, align: 'right' },
                { key: 'paid', label: 'Paid', money: true, align: 'right' },
                { key: 'balance', label: 'Balance', money: true, align: 'right' },
              ]} />
            </>
          )}
          <FeeBreakdownCard adm={student.adm_no} />
          <FamilyCard adm={student.adm_no} canLink />
          <SectionTitle>Transactions</SectionTitle>
          <DataTable keyField="key" rows={(data.entries || []).map((e, i) => ({ ...e, key: i }))} empty={{ title: 'No transactions yet' }} columns={[
            { key: 'date', label: 'Date', render: (e) => fmtDate(e.date) },
            { key: 'description', label: 'Details', flex: 3 },
            { key: 'debit', label: 'Billed', align: 'right', render: (e) => (Number(e.debit) ? formatKes(e.debit) : '') },
            { key: 'credit', label: 'Paid / credit', align: 'right', render: (e) => (Number(e.credit) ? formatKes(e.credit) : '') },
            { key: 'balance', label: 'Balance', align: 'right', render: (e) => <Text style={[type.bodyStrong, { color: Number(e.balance) > 0 ? c.danger : c.success }]}>{formatKes(e.balance)}</Text> },
          ]} />
        </>
      )}
    </View>
  );
}

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

function ClassStatements() {
  const [roster, setRoster] = useState([]);
  const [cls, setCls] = useState(null);
  const [only, setOnly] = useState('all');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { loadRoster().then(setRoster).catch((e) => setErr(e.message)); }, []);
  const students = roster.filter((s) => s.class === cls);
  const run = async () => {
    setBusy(true); setErr('');
    try {
      let n = 0;
      const list = await inBatches(students, 6, async (s) => {
        const d = await rpc('student_statement', { p_adm_no: s.adm_no });
        n += 1; setProgress(`${n} of ${students.length}`);
        return d;
      });
      const pick = only === 'owing' ? list.filter((d) => Number(d.balance) > 0.5) : list;
      if (!pick.length) throw new Error('No statements to print with that choice.');
      await printHtml(statementsHtml(pick), `statements-${cls}`);
    } catch (e) { setErr(e.message); }
    setBusy(false); setProgress('');
  };
  return (
    <View style={{ marginTop: space.md }}>
      <LabeledChips label="Class" value={cls} onChange={setCls} options={classesOf(roster).map((x) => ({ value: x, label: x }))} />
      <LabeledChips label="Include" value={only} onChange={setOnly} options={[{ value: 'all', label: 'Everyone' }, { value: 'owing', label: 'Only those owing' }]} />
      <Button label={busy ? `Preparing ${progress}` : `Print ${students.length} statements`} icon="printer-outline" onPress={run} loading={busy} disabled={!cls || !students.length} />
      <Muted style={{ marginTop: 6 }}>One page per student — ready to send home or hand out on closing day.</Muted>
      <ErrorBanner message={err} />
    </View>
  );
}

const PURPOSES = ['Exam card', 'Gate pass', 'Clearance (leaving)', 'Report form release', 'Trip clearance'];

function Clearance() {
  const perms = useFinancePerms() || {};
  const [roster, setRoster] = useState([]);
  const [cls, setCls] = useState(null);
  const [single, setSingle] = useState(null);
  const [mode, setMode] = useState('class');
  const [purpose, setPurpose] = useState(PURPOSES[0]);
  const [threshold, setThreshold] = useState('');
  const [until, setUntil] = useState('');
  const [term, setTerm] = useState({ year: '', term: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);
  const { data: terms } = useLoad(async () => (await loadTerms()).terms, []);
  const { data: settings } = useLoad(async () => {
    const s = await loadSchoolDoc();
    const { data } = await supabase.from('finance_settings').select('clearance_threshold').eq('school_id', s.id).maybeSingle();
    return data;
  }, []);
  useEffect(() => { loadRoster().then(setRoster).catch(() => {}); }, []);
  const adms = mode === 'class' ? roster.filter((s) => s.class === cls).map((s) => s.adm_no) : single ? [single.adm_no] : [];

  const issue = async () => {
    setErr(''); setRes(null);
    if (until && !isISODate(until)) { setErr('Valid-until must be YYYY-MM-DD'); return; }
    setBusy(true);
    try {
      const r = await rpc('issue_clearance', { p_adm_nos: adms, p_purpose: purpose, p_threshold: threshold ? num(threshold) : null,
        p_valid_until: until || null, p_year: term.year || null, p_term: term.term || null });
      setRes(r);
      if (r.issued?.length) {
        const school = await loadSchoolDoc();
        const termLabel = [term.term, term.year].filter(Boolean).join(' ');
        await printHtml(certificatesHtml(r.issued.map((x) => ({ ...x, purpose, valid_until: until || null, term: termLabel || null })), school), `${purpose}-${cls || single?.adm_no}`);
      }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  if (!perms.can_record) return <InfoBanner message="Only finance staff can issue certificates." style={{ marginTop: space.md }} />;
  return (
    <View style={{ marginTop: space.md }}>
      <LabeledChips label="Certificate" value={purpose} onChange={setPurpose} options={PURPOSES.map((p) => ({ value: p, label: p }))} />
      <LabeledChips label="For" value={mode} onChange={setMode} options={[{ value: 'class', label: 'A class' }, { value: 'one', label: 'One student' }]} />
      {mode === 'class'
        ? <LabeledChips label="Class" value={cls} onChange={setCls} options={classesOf(roster).map((x) => ({ value: x, label: x }))} />
        : <StudentField value={single} onChange={setSingle} />}
      <Muted style={{ marginBottom: 6 }}>Term printed on the certificate (optional)</Muted>
      <TermPicker value={term} onChange={setTerm} terms={terms} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Field label="Minimum paid (%)" value={threshold} onChangeText={setThreshold} keyboardType="numeric"
          placeholder={String(settings?.clearance_threshold ?? 100)} hint="Blank uses the school setting" style={{ flex: 1, minWidth: 150 }} />
        <Field label="Valid until" value={until} onChangeText={setUntil} placeholder="YYYY-MM-DD (optional)" style={{ flex: 1, minWidth: 150 }} />
      </View>
      <Button label={`Check & issue for ${adms.length}`} icon="certificate-outline" onPress={issue} loading={busy} disabled={!adms.length} />
      <ErrorBanner message={err} />
      {res && (
        <>
          <InfoBanner tone={res.issued.length ? 'success' : 'warning'} style={{ marginTop: space.md }}
            message={`${res.issued.length} issued (QR-verifiable). ${res.not_eligible.length} below ${res.threshold}% paid.`} />
          {res.not_eligible.length > 0 && (
            <>
              <SectionTitle>Not cleared</SectionTitle>
              <DataTable keyField="adm_no" rows={res.not_eligible} columns={[
                { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} · ${r.adm_no}` },
                { key: 'class', label: 'Class' },
                { key: 'percent_paid', label: 'Paid %', align: 'right', render: (r) => `${r.percent_paid}%` },
                { key: 'balance', label: 'Balance', money: true, align: 'right' },
              ]} />
            </>
          )}
        </>
      )}
    </View>
  );
}

function Issued() {
  const [q, setQ] = useState('');
  const { data, error, loading } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const [{ data: rows, error: e }, roster] = await Promise.all([
      supabase.from('clearance_certificates').select('*').eq('school_id', sid).order('issued_at', { ascending: false }).limit(500),
      loadRoster(),
    ]);
    if (e) throw e;
    const names = new Map(roster.map((s) => [s.adm_no, s]));
    return (rows || []).map((r) => ({ ...r, name: names.get(r.adm_no)?.name || '', class: names.get(r.adm_no)?.class || '' }));
  }, []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((r) => !s || r.name.toLowerCase().includes(s) || r.adm_no.toLowerCase().includes(s) || r.cert_no.toLowerCase().includes(s));
  }, [data, q]);
  const reprint = async (r) => {
    const school = await loadSchoolDoc();
    await printHtml(certificatesHtml([{ ...r, term: [r.term, r.academic_year].filter(Boolean).join(' ') || null }], school), r.cert_no);
  };
  return (
    <View style={{ marginTop: space.md }}>
      <Field placeholder="Search name, adm no or certificate no" value={q} onChangeText={setQ} />
      <ErrorBanner message={error} />
      {!loading && <DataTable rows={rows} onRowPress={reprint} empty={{ title: 'No certificates yet' }} columns={[
        { key: 'cert_no', label: 'No.' },
        { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} · ${r.adm_no}` },
        { key: 'purpose', label: 'For' },
        { key: 'percent_paid', label: 'Paid %', align: 'right', render: (r) => `${r.percent_paid}%` },
        { key: 'valid_until', label: 'Valid until', render: (r) => (r.valid_until ? fmtDate(r.valid_until) : '—') },
        { key: 'issued_at', label: 'Issued', render: (r) => `${fmtDateTime(r.issued_at)} · ${r.issued_by_name || ''}` },
      ]} />}
      <Muted>Tap a row to reprint.</Muted>
    </View>
  );
}
