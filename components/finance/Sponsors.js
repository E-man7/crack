// Sponsors and bursaries (CDF, county, NGOs, churches, companies):
// who they sponsor, what they pledged, and one cheque split across students.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet, StudentField, StudentPicker, Toolbar } from './ui';
import {
  exportTable, fmtDate, formatKes, isISODate, loadRoster, loadSchoolDoc, num, rpc, todayISO, useFinancePerms, useLoad,
} from './lib';
import { printHtml, reportHtml } from './docs';

const KINDS = ['CDF', 'County', 'NGO', 'Church', 'Company', 'Individual', 'Government', 'Other'];
const EMPTY = { name: '', kind: 'CDF', contact_person: '', phone: '', email: '', notes: '' };

export default function Sponsors() {
  const perms = useFinancePerms() || {};
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [open, setOpen] = useState(null);
  const [edit, setEdit] = useState(null);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(() => rpc('sponsors_overview', { p_year: year || null }), [year]);
  const rows = data || [];
  const tot = rows.reduce((a, r) => ({ p: a.p + Number(r.pledged), r: a.r + Number(r.received), s: a.s + Number(r.students) }), { p: 0, r: 0, s: 0 });
  if (open) return <SponsorDetail sponsor={open} year={year} perms={perms} onBack={() => { setOpen(null); reload(); }} onEdit={() => setEdit(open)} />;
  return (
    <FinPage title="Sponsors & bursaries" subtitle="Pledges, sponsored students and one payment split across many students."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<>
        {perms.can_manage && <Button label="Add sponsor" icon="plus" small onPress={() => setEdit({ ...EMPTY })} />}
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
          onPress={() => exportTable(`sponsors-${year}`, ['Sponsor', 'Type', 'Contact', 'Phone', 'Students', 'Pledged', 'Received', 'Outstanding', 'Last payment'],
            rows.map((r) => [r.name, r.kind, r.contact_person, r.phone, r.students, r.pledged, r.received, Number(r.pledged) - Number(r.received), r.last_payment]))} />
      </>}>
      <Field label="Year" value={year} onChangeText={setYear} keyboardType="numeric" style={{ marginTop: space.md, maxWidth: 160 }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label="Sponsored students" value={String(tot.s)} icon="account-heart-outline" />
        <StatTile label="Pledged" value={formatKes(tot.p)} icon="handshake-outline" tone="info" />
        <StatTile label="Received" value={formatKes(tot.r)} icon="cash-check" tone="success" />
        <StatTile label="Still to come" value={formatKes(Math.max(tot.p - tot.r, 0))} icon="cash-clock" tone="warning" />
      </View>
      <DataTable rows={rows} onRowPress={setOpen} empty={{ title: 'No sponsors yet', message: 'Add CDF, county bursaries, NGOs and other sponsors.' }} columns={[
        { key: 'name', label: 'Sponsor', flex: 2 },
        { key: 'kind', label: 'Type' },
        { key: 'students', label: 'Students', align: 'right' },
        { key: 'pledged', label: 'Pledged', money: true, align: 'right' },
        { key: 'received', label: 'Received', money: true, align: 'right' },
        { key: 'out', label: 'Outstanding', align: 'right', render: (r) => formatKes(Math.max(Number(r.pledged) - Number(r.received), 0)) },
        { key: 'last_payment', label: 'Last paid', render: (r) => (r.last_payment ? fmtDate(r.last_payment) : '—') },
      ]} />
      <SponsorForm value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </FinPage>
  );
}

function SponsorForm({ value, onClose, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [seen, setSeen] = useState(undefined);
  const [err, setErr] = useState('');
  if (value && value !== seen) { setSeen(value); setF({ ...EMPTY, ...value }); setErr(''); }
  if (!value) return null;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.name.trim()) { setErr('Enter the name'); return; }
    const row = { name: f.name.trim(), kind: f.kind, contact_person: f.contact_person || null, phone: f.phone || null, email: f.email || null, notes: f.notes || null };
    const sid = await rpc('current_school_id');
    const { error } = value.id ? await supabase.from('sponsors').update(row).eq('id', value.id) : await supabase.from('sponsors').insert({ ...row, school_id: sid });
    if (error) setErr(error.message); else onSaved();
  };
  return (
    <Sheet visible title={value.id ? 'Edit sponsor' : 'New sponsor'} onClose={onClose}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} /><Button label="Save" onPress={save} /></>}>
      <Field label="Name" value={f.name} onChangeText={set('name')} placeholder="e.g. Kibra NG-CDF" />
      <LabeledChips label="Type" value={f.kind} onChange={set('kind')} options={KINDS} />
      <Field label="Contact person" value={f.contact_person || ''} onChangeText={set('contact_person')} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Phone" value={f.phone || ''} onChangeText={set('phone')} keyboardType="phone-pad" style={{ flex: 1 }} />
        <Field label="Email" value={f.email || ''} onChangeText={set('email')} autoCapitalize="none" style={{ flex: 1 }} />
      </View>
      <Field label="Notes" value={f.notes || ''} onChangeText={set('notes')} multiline />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function SponsorDetail({ sponsor, year, perms, onBack, onEdit }) {
  const c = useColors();
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState(false);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const [{ data: ships, error: e }, { data: pays }, roster] = await Promise.all([
      supabase.from('sponsorships').select('*').eq('sponsor_id', sponsor.id).order('academic_year', { ascending: false }),
      supabase.from('sponsor_payments').select('*').eq('sponsor_id', sponsor.id).order('received_on', { ascending: false }),
      loadRoster(),
    ]);
    if (e) throw e;
    const names = new Map(roster.map((s) => [s.adm_no, s]));
    // Received per student = fee payments linked to this sponsor's payments.
    const ids = (pays || []).map((p) => p.id);
    const { data: fps } = ids.length ? await supabase.from('fee_payments').select('adm_no, amount, sponsor_payment_id, receipt_no').in('sponsor_payment_id', ids).eq('status', 'valid') : { data: [] };
    const got = new Map();
    (fps || []).forEach((p) => got.set(p.adm_no, (got.get(p.adm_no) || 0) + Number(p.amount)));
    return {
      ships: (ships || []).map((s) => ({ ...s, name: names.get(s.adm_no)?.name || '', class: names.get(s.adm_no)?.class || '', received: got.get(s.adm_no) || 0 })),
      pays: pays || [], receipts: fps || [],
    };
  }, [sponsor.id]);
  const ships = (data?.ships || []).filter((s) => !year || s.academic_year === year);
  const remove = async (s) => { await supabase.from('sponsorships').delete().eq('id', s.id); reload(); };
  const print = async () => {
    const school = await loadSchoolDoc();
    await printHtml(reportHtml({
      title: `Sponsor statement — ${sponsor.name}`, subtitle: `${year || 'All years'}`, school,
      kpis: [{ label: 'Students', value: ships.length }, { label: 'Pledged', value: formatKes(ships.reduce((a, s) => a + Number(s.amount_pledged), 0)) },
        { label: 'Received', value: formatKes((data?.pays || []).filter((p) => p.status === 'valid').reduce((a, p) => a + Number(p.amount), 0)) }],
      columns: ['Adm No', 'Student', 'Class', 'Period', 'Pledged', 'Received'],
      rows: ships.map((s) => [s.adm_no, s.name, s.class, `${s.term || 'Year'} ${s.academic_year}`, +s.amount_pledged, +s.received]),
      sections: [{ title: 'Payments received', columns: ['Document', 'Date', 'Method', 'Reference', 'Amount'],
        rows: (data?.pays || []).map((p) => [p.doc_no, fmtDate(p.received_on), p.method, p.reference || '', +p.amount]) }],
    }), `sponsor-${sponsor.name}`);
  };
  return (
    <FinPage title={sponsor.name} subtitle={`${sponsor.kind}${sponsor.contact_person ? ` · ${sponsor.contact_person}` : ''}${sponsor.phone ? ` · ${sponsor.phone}` : ''}`}
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<>
        <Button label="Back" icon="arrow-left" small tone="secondary" onPress={onBack} />
        {perms.can_manage && <Button label="Record payment" icon="cash-plus" small onPress={() => setPaying(true)} />}
        {perms.can_manage && <Button label="Add student" icon="account-plus-outline" small tone="secondary" onPress={() => setAdding(true)} />}
        <Button label="Statement PDF" icon="file-pdf-box" small tone="secondary" onPress={print} />
        {perms.can_manage && <Button label="Edit" small tone="ghost" onPress={onEdit} />}
      </>}>
      <SectionTitle>Sponsored students {year ? `(${year})` : ''}</SectionTitle>
      <DataTable rows={ships} empty={{ title: 'No students linked yet' }} columns={[
        { key: 'name', label: 'Student', flex: 2, render: (s) => `${s.name} · ${s.adm_no}` },
        { key: 'class', label: 'Class' },
        { key: 'period', label: 'Period', render: (s) => `${s.term || 'Whole year'} ${s.academic_year}` },
        { key: 'amount_pledged', label: 'Pledged', money: true, align: 'right' },
        { key: 'received', label: 'Received', money: true, align: 'right' },
        { key: 'act', label: '', render: (s) => (perms.can_manage ? <Button label="Remove" small tone="ghost" onPress={() => remove(s)} /> : null) },
      ]} />
      <SectionTitle>Payments received</SectionTitle>
      <DataTable rows={data?.pays || []} empty={{ title: 'No payments yet' }} columns={[
        { key: 'doc_no', label: 'Document' },
        { key: 'received_on', label: 'Date', render: (p) => fmtDate(p.received_on) },
        { key: 'method', label: 'Method', render: (p) => `${p.method}${p.reference ? ` ${p.reference}` : ''}` },
        { key: 'amount', label: 'Amount', align: 'right', render: (p) => <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(p.amount)}</Text> },
        { key: 'split', label: 'Students', render: (p) => String((data?.receipts || []).filter((r) => r.sponsor_payment_id === p.id).length) },
      ]} />
      <ShipForm visible={adding} sponsor={sponsor} year={year} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />
      <PaySheet visible={paying} sponsor={sponsor} ships={ships} onClose={() => setPaying(false)} onDone={() => { setPaying(false); reload(); }} />
    </FinPage>
  );
}

function ShipForm({ visible, sponsor, year, onClose, onDone }) {
  const [student, setStudent] = useState(null);
  const [f, setF] = useState({ year, term: '', amount: '', notes: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    if (!student || !f.year || !(num(f.amount) >= 0)) { setErr('Choose the student, year and amount pledged'); return; }
    const sid = await rpc('current_school_id');
    const { error } = await supabase.from('sponsorships').insert({ school_id: sid, sponsor_id: sponsor.id, adm_no: student.adm_no, academic_year: f.year,
      term: f.term || null, amount_pledged: num(f.amount), notes: f.notes || null });
    if (error) setErr(error.message); else { setStudent(null); setF({ year, term: '', amount: '', notes: '' }); onDone(); }
  };
  return (
    <Sheet visible={visible} title={`Add a student to ${sponsor.name}`} onClose={onClose}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} /><Button label="Save" onPress={save} /></>}>
      <StudentField value={student} onChange={setStudent} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Year" value={f.year} onChangeText={(v) => setF({ ...f, year: v })} style={{ flex: 1 }} />
        <Field label="Term (blank = whole year)" value={f.term} onChangeText={(v) => setF({ ...f, term: v })} style={{ flex: 1 }} />
      </View>
      <Field label="Amount pledged (KES)" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="numeric" />
      <Field label="Notes" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function PaySheet({ visible, sponsor, ships, onClose, onDone }) {
  const c = useColors();
  const [f, setF] = useState({ amount: '', method: 'Cheque', reference: '', date: todayISO(), notes: '' });
  const [split, setSplit] = useState([]);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const allocated = split.reduce((a, s) => a + num(s.amount), 0);
  const left = num(f.amount) - allocated;
  const fillFromPledges = () => {
    const outstanding = ships.map((s) => ({ adm_no: s.adm_no, name: s.name, amount: String(Math.max(Number(s.amount_pledged) - Number(s.received), 0)) }))
      .filter((s) => num(s.amount) > 0);
    setSplit(outstanding);
  };
  const evenly = () => {
    if (!split.length || !(num(f.amount) > 0)) return;
    const each = Math.floor(num(f.amount) / split.length);
    setSplit(split.map((s, i) => ({ ...s, amount: String(i === split.length - 1 ? num(f.amount) - each * (split.length - 1) : each) })));
  };
  const save = async () => {
    setErr('');
    if (!(num(f.amount) > 0) || !isISODate(f.date)) { setErr('Enter the amount and date'); return; }
    if (Math.abs(left) > 0.004) { setErr(`Split the full amount (${formatKes(left)} not allocated)`); return; }
    setBusy(true);
    try {
      const r = await rpc('record_sponsor_payment', { p_sponsor_id: sponsor.id, p_amount: num(f.amount), p_method: f.method, p_reference: f.reference || null,
        p_received_on: f.date, p_allocations: split.map((s) => ({ adm_no: s.adm_no, amount: num(s.amount) })), p_notes: f.notes || null });
      setDone(r);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const close = () => { if (done) { setDone(null); setSplit([]); setF({ amount: '', method: 'Cheque', reference: '', date: todayISO(), notes: '' }); onDone(); } else onClose(); };
  return (
    <Sheet visible={visible} title={`Payment from ${sponsor.name}`} onClose={close} maxWidth={640}
      footer={done ? <Button label="Done" onPress={close} /> : <><Button label="Cancel" tone="secondary" onPress={close} style={{ marginRight: 8 }} /><Button label="Save & issue receipts" onPress={save} loading={busy} /></>}>
      {done ? (
        <>
          <InfoBanner tone="success" message={`${done.doc_no}: ${done.receipts.length} receipts issued.`} />
          {done.receipts.map((r) => <KV key={r.id} label={`${r.adm_no}`} value={`${r.receipt_no} · ${formatKes(r.amount)}`} />)}
        </>
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Amount received" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="numeric" style={{ flex: 1 }} />
            <Field label="Date" value={f.date} onChangeText={(v) => setF({ ...f, date: v })} style={{ flex: 1 }} />
          </View>
          <LabeledChips label="Method" value={f.method} onChange={(v) => setF({ ...f, method: v })} options={['Cheque', 'Bank', 'M-PESA', 'Cash']} />
          <Field label={f.method === 'Cheque' ? 'Cheque number' : 'Reference'} value={f.reference} onChangeText={(v) => setF({ ...f, reference: v })} autoCapitalize="characters" />
          <SectionTitle>Split across students</SectionTitle>
          <Toolbar style={{ marginTop: 0 }}>
            <Button label="Fill from pledges" small tone="secondary" onPress={fillFromPledges} disabled={!ships.length} />
            <Button label="Split evenly" small tone="secondary" onPress={evenly} disabled={!split.length} />
            <Button label="Add student" icon="plus" small tone="ghost" onPress={() => setPicker(true)} />
          </Toolbar>
          {split.map((s, i) => (
            <View key={s.adm_no} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[type.body, { color: c.text, flex: 1 }]} numberOfLines={1}>{s.name} · {s.adm_no}</Text>
              <Field value={s.amount} onChangeText={(v) => setSplit(split.map((x, j) => (j === i ? { ...x, amount: v } : x)))} keyboardType="numeric" style={{ width: 130, marginBottom: 6 }} />
              <Button icon="close" small tone="ghost" onPress={() => setSplit(split.filter((_, j) => j !== i))} />
            </View>
          ))}
          {!split.length && <EmptyState icon="account-multiple-plus-outline" title="Add the students this payment covers" />}
          <Card style={{ marginTop: space.sm }}>
            <KV label="Allocated" value={formatKes(allocated)} />
            <KV label="Not yet allocated" value={<Text style={{ color: Math.abs(left) > 0.004 ? c.danger : c.success, fontWeight: '700' }}>{formatKes(left)}</Text>} />
          </Card>
          <Field label="Notes" value={f.notes} onChangeText={(v) => setF({ ...f, notes: v })} style={{ marginTop: space.sm }} />
          <Muted>Each student gets their own fee receipt, and parents are notified.</Muted>
          <ErrorBanner message={err} />
        </>
      )}
      <StudentPicker visible={picker} onClose={() => setPicker(false)} onPick={(s) => !split.some((x) => x.adm_no === s.adm_no) && setSplit([...split, { adm_no: s.adm_no, name: s.name, amount: '' }])} />
    </Sheet>
  );
}
