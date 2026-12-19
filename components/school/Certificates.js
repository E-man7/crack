// Leaving certificates and transcripts. The server fills in the learner's identity and
// published results, freezes what was printed, and gives each one a code anyone can check.
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, ReasonPrompt, Sheet, StudentField } from '../finance/ui';
import { fmtDate, formatKes, isISODate, useLoad } from '../finance/lib';
import { leavingCertificateHtml, printHtml, transcriptHtml } from '../finance/docs';
import { MultiChips } from './ui';
import { rpc, todayKE } from './lib';

const KIND = { leaving: 'Leaving certificate', transcript: 'Transcript' };

async function printCert(id, ready) {
  const q = ready || await rpc('cert_get', { p_id: id });
  await printHtml(q.kind === 'leaving' ? leavingCertificateHtml(q) : transcriptHtml(q), q.serial);
}

export default function CertificatesHome() {
  const [q, setQ] = useState('');
  const l = useLoad(() => rpc('cert_list', { p_q: q }), [q]);
  const ok = useLoad(() => rpc('school_confirmed'), []);
  const [make, setMake] = useState(null);
  const [cancel, setCancel] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const print = async (r, ready) => { setBusy(r.id); setErr(''); try { await printCert(r.id, ready); } catch (e) { setErr(e.message); } setBusy(''); };
  return (
    <FinPage title="Leaving certificates & transcripts" subtitle="Each one has a QR code. Anyone can scan it to check it is genuine." error={l.error} refreshing={l.refreshing} onRefresh={l.refresh}
      actions={<>
        <Button small icon="certificate-outline" label="Leaving certificate" onPress={() => setMake('leaving')} style={{ marginRight: 8 }} />
        <Button small tone="secondary" icon="file-document-outline" label="Transcript" onPress={() => setMake('transcript')} />
      </>}>
      {ok.data === false && <InfoBanner tone="warning" style={{ marginTop: space.md }} message="School360 has not confirmed this school yet, so anyone who scans a certificate sees a warning. Contact School360 to be confirmed." />}
      <Field placeholder="Search name, admission number or certificate number" value={q} onChangeText={setQ} autoCorrect={false} style={{ marginTop: space.md }} />
      <ErrorBanner message={err} />
      <DataTable rows={l.data || []} empty={{ title: 'None issued yet', message: 'Choose a learner to issue the first one.' }} columns={[
        { key: 'name', label: 'Learner', flex: 2, render: (r) => `${r.name} (${r.adm_no})` },
        { key: 'kind', label: 'Document', flex: 2, render: (r) => `${KIND[r.kind]} ${r.serial}` },
        { key: 'issued_at', label: 'Issued', render: (r) => fmtDate(r.issued_at) },
        { key: 'issued_by_name', label: 'By' },
        { key: 'status', label: 'Status', render: (r) => <Badge label={r.status === 'valid' ? 'Valid' : 'Cancelled'} tone={r.status === 'valid' ? 'success' : 'danger'} /> },
        { key: 'x', label: '', flex: 2, render: (r) => (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            <Button small tone="secondary" icon="printer-outline" label="Print" loading={busy === r.id} onPress={() => print(r)} />
            {r.status === 'valid' && <Button small tone="ghost" label="Cancel" onPress={() => setCancel(r)} />}
          </View>) },
      ]} />
      {make && <IssueSheet kind={make} onClose={() => setMake(null)} onIssued={(c) => { setMake(null); l.reload(); print(c, c); }} />}
      <ReasonPrompt visible={!!cancel} title={`Cancel ${cancel?.serial || ''}?`} message="Anyone who scans it will see that it was cancelled. This cannot be undone. A learner who left with it goes back to their class." confirmLabel="Cancel certificate" danger minLength={3}
        onClose={() => setCancel(null)} onSubmit={async (reason) => { await rpc('cert_void', { p_id: cancel.id, p_reason: reason }); l.reload(); }} />
    </FinPage>
  );
}

function IssueSheet({ kind, onClose, onIssued }) {
  const c = useColors();
  const [student, setStudent] = useState(null);
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!student) return undefined;
    let on = true;
    setD(null); setF(null); setErr('');
    rpc('cert_draft', { p_adm: student.adm_no }).then((x) => {
      if (!on) return;
      setD(x);
      setF({ admitted_on: x.admitted_on || '', admitted_class: x.admitted_class || '', left_on: todayKE(), left_class: x.class || '', reason: '', conduct: 'Good', ability: '', activities: x.activities || '', remarks: '', signed_by: '',
        add_alumni: true, take_off: true, include_cbe: true, exams: (x.transcript?.exams || []).map((e) => e.id) });
    }).catch((e) => on && setErr(e.message));
    return () => { on = false; };
  }, [student]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const has = d?.issued?.find((x) => x.kind === 'leaving' && x.status === 'valid');
  const exams = d?.transcript?.exams || [];
  const cbe = d?.transcript?.cbe || [];
  const blocked = kind === 'leaving' ? !!has : !exams.length && !cbe.length;
  const missing = d ? [!d.date_of_birth && 'date of birth', !d.gender && 'gender', kind === 'leaving' && !d.upi && 'UPI number'].filter(Boolean) : [];
  const issue = async () => {
    if (kind === 'leaving' && (!isISODate(f.left_on) || (f.admitted_on && !isISODate(f.admitted_on)))) { setErr('Enter dates as YYYY-MM-DD.'); return; }
    setBusy(true); setErr('');
    try { onIssued(await rpc('cert_issue', { p_adm: student.adm_no, p_kind: kind, p: f })); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Sheet visible title={kind === 'leaving' ? 'New leaving certificate' : 'New transcript'} subtitle="Once issued it can’t be edited, only cancelled." onClose={onClose} maxWidth={680}
      footer={<><Button tone="secondary" label="Close" onPress={onClose} style={{ marginRight: 8 }} /><Button icon="certificate-outline" label="Issue and print" loading={busy} disabled={!f || blocked} onPress={issue} /></>}>
      <StudentField label="Learner" value={student} onChange={setStudent} />
      {student && !d && !err && <Muted>Loading…</Muted>}
      {d && f && (<>
        <KV label="Name" value={d.name} strong />
        <KV label="Date of birth" value={d.date_of_birth ? fmtDate(d.date_of_birth) : '—'} />
        <KV label="UPI / assessment number" value={[d.upi, d.assessment_no].filter(Boolean).join(' / ') || '—'} />
        <Muted style={{ fontSize: 12 }}>These come from the learner’s record. Correct them there first if they are wrong.</Muted>
        {missing.length > 0 && <InfoBanner tone="warning" message={`Not on file: ${missing.join(', ')}. It will be left off the certificate.`} style={{ marginTop: 6 }} />}
        {Number(d.balance) > 0 && <InfoBanner tone="warning" message={`Fees owed: ${formatKes(d.balance)}. This does not stop you from issuing it.`} style={{ marginTop: 6 }} />}
        {kind === 'leaving' && has && <InfoBanner tone="danger" message={`${has.serial} was already issued on ${fmtDate(has.issued_at)}. Print that one, or cancel it first.`} style={{ marginTop: 6 }} />}
        {kind === 'leaving' && !has && (<>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md }}>
            <Field label="Admitted on" value={f.admitted_on} onChangeText={set('admitted_on')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
            <Field label="Into class" value={f.admitted_class} onChangeText={set('admitted_class')} style={{ flex: 1 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Left on" value={f.left_on} onChangeText={set('left_on')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
            <Field label="From class" value={f.left_class} onChangeText={set('left_class')} style={{ flex: 1 }} />
          </View>
          <Field label="Reason for leaving" value={f.reason} onChangeText={set('reason')} placeholder="e.g. Completed Grade 9, transferred" />
          <LabeledChips label="Conduct" options={['Excellent', 'Very good', 'Good', 'Satisfactory'].map((v) => ({ value: v, label: v }))} value={f.conduct} onChange={set('conduct')} />
          <Field label="Academic ability (optional)" value={f.ability} onChangeText={set('ability')} placeholder="e.g. Hard-working, above average in sciences" />
          <Field label="Clubs, sports and posts held" value={f.activities} onChangeText={set('activities')} multiline />
          {!!d.class && !d.left_on && (
            <Pressable onPress={() => set('take_off')(!f.take_off)} accessibilityRole="checkbox" accessibilityState={{ checked: f.take_off }} style={{ marginBottom: space.md }}>
              <Badge icon={f.take_off ? 'check' : undefined} tone={f.take_off ? 'success' : 'neutral'} label="Take the learner off the class list" />
              <Muted style={{ fontSize: 12 }}>From the day they left: no class notices, chat, registers or new bills. Their records and any fees owed stay. Bus, boarding bed and library books are not changed: check those yourself.</Muted>
            </Pressable>
          )}
          <Pressable onPress={() => set('add_alumni')(!f.add_alumni)} accessibilityRole="checkbox" accessibilityState={{ checked: f.add_alumni }} style={{ marginBottom: space.md }}>
            <Badge icon={f.add_alumni ? 'check' : undefined} tone={f.add_alumni ? 'success' : 'neutral'} label="Add to the alumni register" />
            <Muted style={{ fontSize: 12 }}>They are not contacted until they agree on the alumni page.</Muted>
          </Pressable>
        </>)}
        {kind === 'transcript' && (<>
          {blocked && <InfoBanner tone="warning" message="This learner has no published results." style={{ marginTop: 6 }} />}
          {exams.length > 0 && <MultiChips label="Exams to include" style={{ marginTop: space.md }} options={exams.map((e) => ({ value: e.id, label: [e.name, e.term, e.academic_year].filter(Boolean).join(' · ') }))} value={f.exams} onChange={set('exams')} />}
          {cbe.length > 0 && <LabeledChips label={`CBE report cards (${cbe.length})`} options={[{ value: true, label: 'Include' }, { value: false, label: 'Leave out' }]} value={f.include_cbe} onChange={set('include_cbe')} />}
          <Text style={[type.caption, { color: c.muted }]}>Marks come straight from the published exams and can’t be typed in.</Text>
        </>)}
        {!blocked && (<>
          <Field label="Remarks (optional)" value={f.remarks} onChangeText={set('remarks')} multiline style={{ marginTop: space.sm }} />
          <Field label="Name under the signature" value={f.signed_by} onChangeText={set('signed_by')} placeholder="e.g. Principal’s full name" />
        </>)}
      </>)}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Family: copies of what the school issued ───────────────────────────────────────────────
export function MyCertificates() {
  const c = useColors();
  const l = useLoad(() => rpc('my_certificates', {}), []);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const open = async (id) => { setBusy(id); setErr(''); try { await printCert(id); } catch (e) { setErr(e.message); } setBusy(''); };
  return (
    <FinPage title="Certificates" subtitle="Leaving certificates and transcripts the school has issued." loading={l.loading} error={l.error} refreshing={l.refreshing} onRefresh={l.refresh}>
      <ErrorBanner message={err} />
      {(l.data || []).map((q) => (
        <Card key={q.id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{KIND[q.kind]}</Text>
              <Muted>{q.serial} · {fmtDate(q.issued_at)}</Muted>
            </View>
            <Button small icon="download" label="Open" loading={busy === q.id} onPress={() => open(q.id)} />
          </View>
        </Card>
      ))}
      {l.data && !l.data.length && <EmptyState icon="certificate-outline" title="Nothing yet" message="Ask the school office for a transcript or a leaving certificate. It then appears here." />}
    </FinPage>
  );
}
