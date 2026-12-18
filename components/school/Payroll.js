// Payroll with Kenyan statutory deductions (PAYE, NSSF, SHIF, Affordable Housing Levy, NITA).
//  PayrollHome: monthly payrolls, staff register (pay, bank / M-PESA, allowances, loans), P9 cards, rates.
//  PayrollRun: payslips for a month, adjust (draft), submit → Director approves → mark paid (expense + SMS), pay
//              list, remittances to KRA / NSSF / SHA / NITA.
//  MyPayslips: any staff member's own payslips and P9.
// Salaries are visible only to the Director and the Bursar (enforced in the database).
import React, { useEffect, useMemo, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet } from '../finance/ui';
import { exportTable, formatKes, loadSchoolDoc, todayISO, useLoad } from '../finance/lib';
import { p9Html, payslipsHtml, printHtml, reportHtml } from '../finance/docs';
import { Segments } from './ui';
import { flushSms, rpc } from './lib';

const RUN_TONE = { draft: 'neutral', submitted: 'warning', approved: 'info', paid: 'success' };
const RUN_LABEL = { draft: 'Draft', submitted: 'Waiting for the Director', approved: 'Approved, not paid', paid: 'Paid' };
const METHODS = [{ value: 'bank', label: 'Bank' }, { value: 'mpesa', label: 'M-PESA' }, { value: 'cash', label: 'Cash' }, { value: 'cheque', label: 'Cheque' }];
const KIND_LABEL = { PAYE: 'PAYE (KRA)', NSSF: 'NSSF (employee + employer)', SHIF: 'SHIF (SHA)', HOUSING: 'Housing levy (KRA, both shares)', NITA: 'NITA levy', OTHER: 'SACCO / loans / other' };
const thisMonth = () => todayISO().slice(0, 7);
const monthLabel = (p) => (p ? new Date(`${p}-15T12:00:00`).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }) : '');
const n = (v) => Number(v || 0);
const schoolFromSlip = (s) => ({ name: s.school, logo_url: s.logo_url, address: s.address, phone: s.school_phone, email: s.school_email });

// ── Home ──────────────────────────────────────────────────────────────────────────────────────
export default function PayrollHome({ navigation }) {
  const [tab, setTab] = useState('runs');
  return (
    <FinPage title="Payroll" subtitle="Monthly salaries with PAYE, NSSF, SHIF and housing levy. Only the Director and the Bursar can see this.">
      <View style={{ marginTop: space.md }}>
        <Segments value={tab} onChange={setTab} options={[
          { value: 'runs', label: 'Payrolls', icon: 'cash-multiple' }, { value: 'staff', label: 'Staff & pay', icon: 'account-group-outline' },
          { value: 'p9', label: 'P9 cards', icon: 'file-document-outline' }, { value: 'settings', label: 'Rates', icon: 'percent-outline' }]} />
      </View>
      {tab === 'runs' && <Runs navigation={navigation} />}
      {tab === 'staff' && <StaffTab />}
      {tab === 'p9' && <P9Tab />}
      {tab === 'settings' && <RatesTab />}
    </FinPage>
  );
}

function Runs({ navigation }) {
  const c = useColors();
  const d = useLoad(() => rpc('payroll_home'), []);
  const [period, setPeriod] = useState(thisMonth());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => navigation?.addListener?.('focus', () => d.refresh()), [navigation]); // eslint-disable-line react-hooks/exhaustive-deps
  const x = d.data || {};
  const prepare = async () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) { setErr('Enter the month as YYYY-MM, e.g. 2027-01.'); return; }
    setBusy(true); setErr('');
    try { navigation.navigate('SchPayrollRun', { runId: await rpc('prepare_payroll', { p_period: period }) }); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  if (d.error) return <ErrorBanner message={d.error} onRetry={d.refresh} style={{ marginTop: space.md }} />;
  return (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Staff on payroll" value={String(x.staff_active ?? '…')} icon="account-group-outline" tone="primary" />
        <StatTile label="Last net pay" value={formatKes(x.runs?.[0]?.totals?.net)} icon="cash" tone="success" />
        <StatTile label="Last employer cost" value={formatKes(x.runs?.[0]?.totals?.employer_cost)} icon="office-building-outline" tone="info" />
      </View>
      {x.staff_no_pay > 0 && <InfoBanner tone="warning" message={`${x.staff_no_pay} staff have no basic pay set and are left out of payrolls. Set their pay under Staff & pay.`} style={{ marginTop: space.sm }} />}
      <Card style={{ marginTop: space.md }}>
        <Text style={[type.bodyStrong, { color: c.text }]}>Prepare a payroll</Text>
        <Muted>Builds payslips for every active staff member from their pay, allowances and deductions. You can adjust them before sending to the Director.</Muted>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.sm, flexWrap: 'wrap' }}>
          <Field label="Month (YYYY-MM)" value={period} onChangeText={setPeriod} style={{ width: 160 }} />
          <Button icon="calculator-variant-outline" label={`Prepare ${monthLabel(period) || ''}`} loading={busy} onPress={prepare} />
        </View>
        <ErrorBanner message={err} />
        <Muted style={{ marginTop: 4, fontSize: 12 }}>Rates in use: effective {x.rates_effective || '—'}. Check them under Rates when the Finance Act changes.</Muted>
      </Card>
      <SectionTitle>Payrolls</SectionTitle>
      <DataTable rows={x.runs || []} keyField="id" loading={d.data === undefined} onRowPress={(r) => navigation.navigate('SchPayrollRun', { runId: r.id })}
        empty="No payrolls yet."
        columns={[
          { key: 'label', label: 'Month', flex: 2 },
          { key: 'staff', label: 'Staff', render: (r) => String(r.totals?.staff || 0) },
          { key: 'gross', label: 'Gross', render: (r) => formatKes(r.totals?.gross) },
          { key: 'net', label: 'Net', render: (r) => formatKes(r.totals?.net) },
          { key: 'status', label: 'Status', flex: 2, render: (r) => {
            const owed = (r.dues || []).filter((x2) => n(x2.due) - n(x2.paid) > 0.5).length;
            return (
              <View>
                <Badge label={RUN_LABEL[r.status]} tone={RUN_TONE[r.status]} />
                {r.status === 'paid' && owed > 0 && <Muted style={{ fontSize: 11 }}>{owed} remittance{owed === 1 ? '' : 's'} to pay</Muted>}
              </View>
            );
          } },
        ]} />
    </View>
  );
}

// ── One month ─────────────────────────────────────────────────────────────────────────────────
export function PayrollRun({ runId }) {
  const c = useColors();
  const d = useLoad(() => rpc('payroll_run', { p_run: runId }), [runId]);
  const [slip, setSlip] = useState(null);
  const [sheet, setSheet] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const r = d.data;
  const t = r?.totals || {};
  const school = async () => ({ ...(await loadSchoolDoc()), kra_pin: r?.employer_pin || undefined });

  const act = async (action, note) => {
    setBusy(action); setErr(''); setMsg('');
    try {
      const s = await rpc('payroll_action', { p_run: runId, p_action: action, p_note: note || null });
      setMsg({ approved: 'Approved. The Bursar can now pay it.', submitted: 'Sent to the Director for approval.', draft: 'Back to draft.' }[s] || 'Done.');
      d.refresh();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const rebuild = async () => {
    setBusy('rebuild'); setErr('');
    try { await rpc('prepare_payroll', { p_period: r.period, p_rebuild: true }); setMsg('Rebuilt from the latest staff pay and items.'); d.refresh(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const slipsForPrint = () => (r.slips || []).map((s) => ({ ...s, label: r.label, paid_on: r.paid_on, employer_pin: r.employer_pin }));
  const payList = () => exportTable(`pay-list-${r.period}`, ['Name', 'Staff no.', 'Method', 'Bank', 'Branch', 'Account / phone', 'Net pay'],
    (r.slips || []).map((s) => [s.name, s.staff_no, s.pay_method, s.bank_name, s.bank_branch, s.account, n(s.net).toFixed(2)]));
  const summary = async () => printHtml(reportHtml({
    title: `Payroll ${r.label}`, subtitle: RUN_LABEL[r.status], school: await school(),
    columns: ['Name', 'Basic', 'Gross', 'NSSF', 'SHIF', 'Housing', 'PAYE', 'Other', 'Net'],
    rows: (r.slips || []).map((s) => [s.name, s.basic, s.gross, s.nssf, s.shif, s.housing, s.paye, s.other_total, s.net]),
    totals: ['Total', t.basic, t.gross, t.nssf, t.shif, t.housing, t.paye, t.other, t.net],
  }), `payroll-${r.period}`);

  return (
    <FinPage title={r ? `Payroll ${r.label}` : 'Payroll'} subtitle={r ? `${RUN_LABEL[r.status]}${r.approved_by_name ? ` · approved by ${r.approved_by_name}` : ''}${r.paid_on ? ` · paid ${r.paid_on}` : ''}` : ''}
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined}>
      {r && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
            <StatTile label={`Gross (${t.staff || 0} staff)`} value={formatKes(t.gross)} icon="cash-multiple" tone="primary" />
            <StatTile label="Net pay" value={formatKes(t.net)} icon="cash" tone="success" />
            <StatTile label="PAYE" value={formatKes(t.paye)} icon="bank-outline" tone="warning" />
            <StatTile label="Employer cost" value={formatKes(t.employer_cost)} icon="office-building-outline" tone="info" />
          </View>
          {t.negative > 0 && <InfoBanner tone="danger" message={`${t.negative} payslip${t.negative === 1 ? ' has' : 's have'} a negative net pay. Reduce the deductions before submitting.`} style={{ marginTop: space.sm }} />}
          <Card style={{ marginTop: space.md }}>
            <ErrorBanner message={err} />
            {!!msg && <InfoBanner tone="success" message={msg} />}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {r.status === 'draft' && <Button small icon="send" label={r.can_approve ? 'Approve' : 'Send to the Director'} loading={busy === 'submit'} onPress={() => act('submit')} disabled={t.negative > 0} />}
              {r.status === 'draft' && <Button small tone="secondary" icon="refresh" label="Rebuild from staff pay" loading={busy === 'rebuild'} onPress={rebuild} />}
              {r.status === 'submitted' && r.can_approve && r.group_status !== 'waiting' && <Button small icon="check-decagram" label="Approve" loading={busy === 'approve'} onPress={() => act('approve')} />}
              {['submitted', 'approved'].includes(r.status) && r.can_approve && <Button small tone="secondary" icon="undo" label="Send back to draft" loading={busy === 'return'} onPress={() => act('return')} />}
              {r.status === 'approved' && <Button small tone="success" icon="cash-check" label="Mark paid" onPress={() => setSheet('pay')} />}
              <Button small tone="secondary" icon="printer" label="Payslips" onPress={async () => printHtml(payslipsHtml(slipsForPrint(), await school(), r.label), `payslips-${r.period}`)} />
              <Button small tone="secondary" icon="table" label="Summary" onPress={summary} />
              <Button small tone="secondary" icon="bank-transfer" label="Bank / M-PESA list" onPress={payList} />
            </View>
            {r.status === 'submitted' && r.group_status === 'waiting' && <Muted style={{ marginTop: space.sm }}>Approved here{r.branch_approved_by_name ? ` by ${r.branch_approved_by_name}` : ''}. Waiting for head office (Group Director) to approve.</Muted>}
            {r.status === 'submitted' && r.group_status !== 'waiting' && !r.can_approve && <Muted style={{ marginTop: space.sm }}>Waiting for the Director to approve.</Muted>}
            {r.status === 'draft' && r.group_status === 'rejected' && !!r.group_note && <InfoBanner tone="warning" message={`Head office sent this back: ${r.group_note}`} style={{ marginTop: space.sm }} />}
          </Card>

          <SectionTitle>Payslips</SectionTitle>
          <DataTable rows={r.slips || []} keyField="id" onRowPress={setSlip} columns={[
            { key: 'name', label: 'Name', flex: 2, render: (s) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text><Muted style={{ fontSize: 12 }}>{s.job_title || ''}</Muted></View>) },
            { key: 'gross', label: 'Gross', render: (s) => formatKes(s.gross) },
            { key: 'stat', label: 'NSSF + SHIF + levy', render: (s) => formatKes(n(s.nssf) + n(s.shif) + n(s.housing)) },
            { key: 'paye', label: 'PAYE', render: (s) => formatKes(s.paye) },
            { key: 'other_total', label: 'Other', render: (s) => formatKes(s.other_total) },
            { key: 'net', label: 'Net', render: (s) => <Text style={[type.bodyStrong, { color: n(s.net) < 0 ? c.danger : c.text }]}>{formatKes(s.net)}</Text> },
          ]} />

          <SectionTitle>What to pay to KRA, NSSF, SHA and others</SectionTitle>
          <Muted>PAYE, housing levy, NSSF and SHIF are due by the 9th of the following month.</Muted>
          <DataTable rows={(r.dues || []).filter((x) => n(x.due) > 0)} keyField="kind" columns={[
            { key: 'kind', label: 'To', flex: 2, render: (x) => KIND_LABEL[x.kind] },
            { key: 'due', label: 'Due', render: (x) => formatKes(x.due) },
            { key: 'paid', label: 'Paid', render: (x) => formatKes(x.paid) },
            { key: 'act', label: '', render: (x) => (n(x.due) - n(x.paid) > 0.5 && r.status === 'paid'
              ? <Button small tone="ghost" label="Record payment" onPress={() => setSheet(`remit:${x.kind}:${n(x.due) - n(x.paid)}`)} />
              : n(x.due) - n(x.paid) <= 0.5 ? <Badge label="Paid" tone="success" /> : null) },
          ]} />
          {(r.remittances || []).length > 0 && (
            <DataTable rows={r.remittances} keyField="id" columns={[
              { key: 'kind', label: 'Paid to', flex: 2, render: (m) => m.label || KIND_LABEL[m.kind] },
              { key: 'amount', label: 'Amount', render: (m) => formatKes(m.amount) },
              { key: 'paid_on', label: 'Date' }, { key: 'reference', label: 'Reference' },
            ]} />
          )}

          <SlipSheet slip={slip} run={r} onClose={() => setSlip(null)} onSaved={() => { setSlip(null); d.refresh(); }} school={school} />
          <PaySheet visible={sheet === 'pay'} run={r} onClose={() => setSheet('')} onDone={(res) => { setSheet(''); setMsg(`Marked paid and posted to expenses.${res.sms ? ` ${res.sms} staff will get an SMS.` : ''}`); d.refresh(); flushSms(); }} />
          <RemitSheet spec={sheet.startsWith('remit:') ? sheet.split(':') : null} run={r} onClose={() => setSheet('')} onDone={() => { setSheet(''); setMsg('Payment recorded and posted to expenses.'); d.refresh(); }} />
        </>
      )}
    </FinPage>
  );
}

function Lines({ label, rows, onChange, taxable, editable }) {
  const c = useColors();
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <View style={{ marginTop: space.sm }}>
      <Text style={[type.bodyStrong, { color: c.text }]}>{label}</Text>
      {rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-end' }}>
          <Field label="Name" value={r.name} onChangeText={(v) => set(i, 'name', v)} editable={editable} style={{ flex: 2 }} />
          <Field label="Amount" value={String(r.amount ?? '')} onChangeText={(v) => set(i, 'amount', v.replace(/[^\d.]/g, ''))} editable={editable} keyboardType="decimal-pad" style={{ flex: 1 }} />
          {taxable && <View style={{ alignItems: 'center', paddingBottom: 10 }}><Muted style={{ fontSize: 11 }}>Taxable</Muted><Switch value={r.taxable !== false} onValueChange={(v) => set(i, 'taxable', v)} disabled={!editable} /></View>}
          {editable && <Button small tone="ghost" icon="close" label="" onPress={() => onChange(rows.filter((_, j) => j !== i))} />}
        </View>
      ))}
      {editable && <Button small tone="ghost" icon="plus" label="Add line" style={{ alignSelf: 'flex-start' }} onPress={() => onChange([...rows, { name: '', amount: '', taxable: true }])} />}
    </View>
  );
}

function SlipSheet({ slip, run, onClose, onSaved, school }) {
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const edit = run?.status === 'draft';
  useEffect(() => {
    if (slip) { setErr(''); setF({ basic: String(slip.basic), allowances: slip.allowances || [], other_deductions: slip.other_deductions || [], note: slip.note || '' }); }
  }, [slip]);
  if (!slip || !f) return null;
  const save = async () => {
    setBusy('save'); setErr('');
    try { await rpc('adjust_payslip', { p_id: slip.id, p: f }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const remove = async () => {
    setBusy('rm'); setErr('');
    try { await rpc('remove_payslip', { p_id: slip.id }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <Sheet visible onClose={onClose} title={slip.name} subtitle={`${run.label} · ${slip.job_title || ''}`} maxWidth={640}
      footer={(
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {edit && <Button label="Save and recalculate" icon="calculator" loading={busy === 'save'} onPress={save} />}
          {edit && <Button tone="danger" label="Leave out this month" loading={busy === 'rm'} onPress={remove} />}
          <Button tone="secondary" icon="printer" label="Payslip" onPress={async () => printHtml(payslipsHtml([{ ...slip, label: run.label, paid_on: run.paid_on, employer_pin: run.employer_pin }], await school(), run.label), `payslip-${slip.name}`)} />
        </View>
      )}>
      <Field label="Basic pay" value={f.basic} onChangeText={(v) => setF({ ...f, basic: v.replace(/[^\d.]/g, '') })} editable={edit} keyboardType="decimal-pad" />
      <Lines label="Allowances" rows={f.allowances} onChange={(v) => setF({ ...f, allowances: v })} taxable editable={edit} />
      <Lines label="Other deductions (loans, SACCO, welfare, advances)" rows={f.other_deductions} onChange={(v) => setF({ ...f, other_deductions: v })} editable={edit} />
      <Field label="Note on the payslip" value={f.note} onChangeText={(v) => setF({ ...f, note: v })} editable={edit} />
      <View style={{ marginTop: space.sm }}>
        <KV label="Gross" value={formatKes(slip.gross)} />
        <KV label="NSSF" value={formatKes(slip.nssf)} />
        <KV label="SHIF" value={formatKes(slip.shif)} />
        <KV label="Housing levy" value={formatKes(slip.housing)} />
        <KV label="Taxable pay" value={formatKes(slip.taxable_pay)} />
        <KV label="PAYE (after relief)" value={formatKes(slip.paye)} />
        <KV label="Net pay" value={formatKes(slip.net)} strong />
      </View>
      {edit && <Muted style={{ marginTop: 4 }}>Changes here apply to this month only. Change the staff member’s pay under Staff & pay for future months.</Muted>}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function PaySheet({ visible, run, onClose, onDone }) {
  const [f, setF] = useState({ day: todayISO(), method: 'bank', ref: '', notify: true });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try { onDone(await rpc('mark_payroll_paid', { p_run: run.id, p_paid_on: f.day, p_method: f.method, p_reference: f.ref || null, p_notify: f.notify })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={`Mark ${run?.label} paid`} subtitle={`Net pay ${formatKes(run?.totals?.net)}`}
      footer={<Button label="Mark paid" icon="cash-check" loading={busy} onPress={go} />}>
      <Field label="Date paid (YYYY-MM-DD)" value={f.day} onChangeText={(v) => setF({ ...f, day: v })} />
      <LabeledChips label="Paid by" value={f.method} onChange={(v) => setF({ ...f, method: v })} options={METHODS} />
      <Field label="Bank / M-PESA reference" value={f.ref} onChangeText={(v) => setF({ ...f, ref: v })} />
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
        <Switch value={f.notify} onValueChange={(v) => setF({ ...f, notify: v })} />
        <Muted style={{ marginLeft: 8, flex: 1 }}>SMS each staff member their net pay</Muted>
      </View>
      <Muted style={{ marginTop: space.sm }}>Net pay is posted to expenses as “Salaries & wages”. Loan and advance balances go down.</Muted>
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function RemitSheet({ spec, run, onClose, onDone }) {
  const [f, setF] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (spec) { setErr(''); setF({ amount: String(Math.round(Number(spec[2]) * 100) / 100), day: todayISO(), ref: '', label: '' }); } }, [spec?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spec) return null;
  const go = async () => {
    setBusy(true); setErr('');
    try { await rpc('record_remittance', { p_run: run.id, p_kind: spec[1], p_amount: Number(f.amount), p_paid_on: f.day, p_reference: f.ref || null, p_label: f.label || null }); onDone(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible onClose={onClose} title={`Pay ${KIND_LABEL[spec[1]]}`} subtitle={run.label} footer={<Button label="Record payment" icon="check" loading={busy} onPress={go} />}>
      {spec[1] === 'OTHER' && <Field label="Paid to" value={f.label} onChangeText={(v) => setF({ ...f, label: v })} placeholder="Teachers SACCO" />}
      <Field label="Amount" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" />
      <Field label="Date paid (YYYY-MM-DD)" value={f.day} onChangeText={(v) => setF({ ...f, day: v })} />
      <Field label="Payment reference (e.g. KRA PRN / bank ref)" value={f.ref} onChangeText={(v) => setF({ ...f, ref: v })} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Staff & pay ───────────────────────────────────────────────────────────────────────────────
function StaffTab() {
  const c = useColors();
  const d = useLoad(() => rpc('payroll_staff_list'), []);
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const rows = useMemo(() => (d.data || []).filter((s) => !q.trim() || `${s.name} ${s.job_title} ${s.staff_no}`.toLowerCase().includes(q.trim().toLowerCase())), [d.data, q]);
  const importStaff = async () => {
    setBusy(true); setMsg('');
    try { const k = await rpc('import_payroll_staff'); setMsg(k ? `${k} staff added. Set each one’s basic pay.` : 'Everyone is already on the payroll list.'); d.refresh(); } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const monthly = (s) => n(s.basic) + (s.items || []).filter((i) => i.kind === 'allowance' && !i.period).reduce((a, i) => a + n(i.amount), 0);
  return (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.md, alignItems: 'flex-end' }}>
        <Field label="Search" value={q} onChangeText={setQ} style={{ flex: 1, minWidth: 200 }} />
        <Button small icon="account-plus-outline" label="Add person" onPress={() => setOpen({})} />
        <Button small tone="secondary" icon="account-multiple-plus-outline" label="Add teachers, office staff & drivers" loading={busy} onPress={importStaff} />
      </View>
      {!!msg && <InfoBanner message={msg} style={{ marginTop: space.sm }} />}
      <InfoBanner tone="info" style={{ marginTop: space.sm }} message="TSC-paid teachers are paid by TSC: leave them inactive here unless the school pays them (BOM teachers)." />
      <DataTable rows={rows} keyField="id" loading={d.data === undefined} onRowPress={setOpen} empty="No staff on the payroll list yet." columns={[
        { key: 'name', label: 'Name', flex: 2, render: (s) => (<View><Text style={[type.bodyStrong, { color: s.active ? c.text : c.muted }]}>{s.name}</Text><Muted style={{ fontSize: 12 }}>{s.job_title || s.kind}{s.staff_no ? ` · ${s.staff_no}` : ''}</Muted></View>) },
        { key: 'basic', label: 'Basic', render: (s) => (n(s.basic) ? formatKes(s.basic) : <Badge label="Not set" tone="warning" />) },
        { key: 'monthly', label: 'Monthly gross', render: (s) => formatKes(monthly(s)) },
        { key: 'pay_method', label: 'Paid by', render: (s) => METHODS.find((m) => m.value === s.pay_method)?.label },
        { key: 'active', label: '', render: (s) => (s.active ? null : <Badge label="Inactive" />) },
      ]} />
      {open && <StaffSheet staff={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); d.refresh(); }} />}
      <ErrorBanner message={d.error} />
    </View>
  );
}

function StaffSheet({ staff, onClose, onSaved }) {
  const c = useColors();
  const [f, setF] = useState(() => ({
    active: true, pay_method: 'bank', employment: 'permanent', ...staff,
    basic: staff.basic == null ? '' : String(staff.basic),
    phone: staff.phone && /^254\d{9}$/.test(staff.phone) ? `0${staff.phone.slice(3)}` : staff.phone || '',
    mpesa_phone: staff.mpesa_phone && /^254\d{9}$/.test(staff.mpesa_phone) ? `0${staff.mpesa_phone.slice(3)}` : staff.mpesa_phone || '',
  }));
  const [item, setItem] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true); setErr('');
    try { await rpc('save_payroll_staff', { p: { ...f, items: undefined } }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const row = { flexDirection: 'row', gap: 8, flexWrap: 'wrap' };
  const flag = (k, label) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}>
      <Switch value={!!f[k]} onValueChange={set(k)} /><Text style={[type.body, { color: c.text, marginLeft: 6 }]}>{label}</Text>
    </View>
  );
  return (
    <Sheet visible onClose={onClose} title={staff.id ? staff.name : 'Add a person to payroll'} maxWidth={720}
      footer={<Button label="Save" icon="content-save-outline" loading={busy} onPress={save} />}>
      <View style={row}>
        <Field label="Full name *" value={f.name || ''} onChangeText={set('name')} style={{ flex: 2, minWidth: 220 }} />
        <Field label="Staff no." value={f.staff_no || ''} onChangeText={set('staff_no')} style={{ flex: 1, minWidth: 120 }} />
      </View>
      <View style={row}>
        <Field label="Job title" value={f.job_title || ''} onChangeText={set('job_title')} style={{ flex: 1, minWidth: 180 }} />
        <Field label="Basic pay (KES / month) *" value={f.basic} onChangeText={(v) => set('basic')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1, minWidth: 160 }} />
      </View>
      <LabeledChips label="Employment" value={f.employment} onChange={set('employment')} options={[{ value: 'permanent', label: 'Permanent' }, { value: 'contract', label: 'Contract' }, { value: 'casual', label: 'Casual' }, { value: 'intern', label: 'Intern' }]} />
      <View style={row}>
        <Field label="Phone (for payslip SMS)" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" style={{ flex: 1, minWidth: 160 }} />
        <Field label="ID no." value={f.id_no || ''} onChangeText={set('id_no')} style={{ flex: 1, minWidth: 140 }} />
        <Field label="KRA PIN" value={f.kra_pin || ''} onChangeText={(v) => set('kra_pin')(v.toUpperCase())} autoCapitalize="characters" style={{ flex: 1, minWidth: 140 }} />
      </View>
      <View style={row}>
        <Field label="NSSF no." value={f.nssf_no || ''} onChangeText={set('nssf_no')} style={{ flex: 1, minWidth: 140 }} />
        <Field label="SHA / SHIF no." value={f.shif_no || ''} onChangeText={set('shif_no')} style={{ flex: 1, minWidth: 140 }} />
      </View>
      <LabeledChips label="Paid by" value={f.pay_method} onChange={set('pay_method')} options={METHODS} />
      {f.pay_method === 'bank' && (
        <View style={row}>
          <Field label="Bank" value={f.bank_name || ''} onChangeText={set('bank_name')} style={{ flex: 1, minWidth: 140 }} />
          <Field label="Branch" value={f.bank_branch || ''} onChangeText={set('bank_branch')} style={{ flex: 1, minWidth: 140 }} />
          <Field label="Account no." value={f.bank_account || ''} onChangeText={set('bank_account')} style={{ flex: 1, minWidth: 160 }} />
        </View>
      )}
      {f.pay_method === 'mpesa' && <Field label="M-PESA number" value={f.mpesa_phone} onChangeText={set('mpesa_phone')} keyboardType="phone-pad" />}
      <View style={row}>
        <Field label="Start date (YYYY-MM-DD)" value={f.start_date || ''} onChangeText={set('start_date')} style={{ flex: 1, minWidth: 160 }} />
        <Field label="End date" value={f.end_date || ''} onChangeText={set('end_date')} style={{ flex: 1, minWidth: 160 }} />
      </View>
      <Muted style={{ marginTop: space.sm }}>Not deducted for this person:</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {flag('paye_exempt', 'PAYE (exemption certificate)')}{flag('nssf_exempt', 'NSSF')}{flag('shif_exempt', 'SHIF')}{flag('housing_exempt', 'Housing levy')}
      </View>
      {flag('active', 'Active (included in payrolls)')}

      {staff.id && (
        <>
          <SectionTitle right={(
            <View style={{ flexDirection: 'row' }}>
              <Button small tone="ghost" icon="plus" label="Allowance" onPress={() => setItem({ kind: 'allowance', staff_id: staff.id, taxable: true })} />
              <Button small tone="ghost" icon="minus" label="Deduction / loan" onPress={() => setItem({ kind: 'deduction', staff_id: staff.id })} />
            </View>
          )}>Allowances and deductions</SectionTitle>
          {(staff.items || []).length === 0 && <Muted>None. House, transport and responsibility allowances; loans, SACCO, welfare and advances go here.</Muted>}
          {(staff.items || []).map((i) => (
            <Card key={i.id} onPress={() => setItem(i)} style={{ marginBottom: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{i.kind === 'allowance' ? '+' : '−'} {i.name}</Text>
                <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(i.amount)}</Text>
              </View>
              <Muted style={{ fontSize: 12 }}>
                {i.period ? `Only ${monthLabel(i.period)}` : 'Every month'}{i.kind === 'allowance' && !i.taxable ? ' · not taxable' : ''}{i.balance != null ? ` · ${formatKes(i.balance)} still owed` : ''}
              </Muted>
            </Card>
          ))}
        </>
      )}
      <ErrorBanner message={err} />
      {item && <ItemSheet item={item} onClose={() => setItem(null)} onSaved={() => { setItem(null); onSaved(); }} />}
    </Sheet>
  );
}

function ItemSheet({ item, onClose, onSaved }) {
  const [f, setF] = useState({ ...item, amount: item.amount == null ? '' : String(item.amount), balance: item.balance == null ? '' : String(item.balance), period: item.period || '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (active = true) => {
    if (f.period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(f.period)) { setErr('Enter the month as YYYY-MM, or leave it empty for every month.'); return; }
    setBusy(active ? 'save' : 'stop'); setErr('');
    try { await rpc('save_payroll_item', { p: { ...f, active } }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const allowance = f.kind === 'allowance';
  return (
    <Sheet visible onClose={onClose} title={item.id ? item.name : allowance ? 'Add an allowance' : 'Add a deduction'}
      footer={(
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button label="Save" icon="check" loading={busy === 'save'} onPress={() => save(true)} />
          {item.id && <Button tone="danger" label="Stop it" loading={busy === 'stop'} onPress={() => save(false)} />}
        </View>
      )}>
      <LabeledChips label="Name" value={f.name} onChange={set('name')} options={(allowance ? ['House allowance', 'Transport allowance', 'Responsibility allowance', 'Overtime', 'Bonus']
        : ['Salary advance', 'School loan', 'SACCO', 'Staff welfare', 'Union dues', 'HELB']).map((x) => ({ value: x, label: x }))} />
      <Field label="Or type a name" value={f.name || ''} onChangeText={set('name')} />
      <Field label="Amount per month (KES)" value={f.amount} onChangeText={(v) => set('amount')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" />
      {allowance && (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 6 }}>
          <Switch value={f.taxable !== false} onValueChange={set('taxable')} />
          <Muted style={{ marginLeft: 8, flex: 1 }}>Taxable (most allowances are; reimbursements are not)</Muted>
        </View>
      )}
      {!allowance && <Field label="Total still owed (loans / advances; empty = no end)" value={f.balance} onChangeText={(v) => set('balance')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad"
        hint="The monthly amount stops when this reaches zero." />}
      <Field label="Only for one month (YYYY-MM; empty = every month)" value={f.period} onChangeText={set('period')} />
      <Field label="Note" value={f.note || ''} onChangeText={set('note')} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── P9 cards ──────────────────────────────────────────────────────────────────────────────────
function P9Tab({ staffId }) {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true); setErr('');
    try { setData(await rpc('payroll_p9', { p_year: Number(year), p_staff: staffId || null })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const print = async (cards) => printHtml(p9Html({ ...data, cards }, staffId ? { name: data.employer?.name } : await loadSchoolDoc()), `p9-${year}`);
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <Field label="Year" value={year} onChangeText={setYear} keyboardType="number-pad" style={{ width: 110 }} />
        <Button icon="file-search-outline" label="Show P9" loading={busy} onPress={load} />
        {data?.cards?.length > 1 && <Button tone="secondary" icon="printer" label="Print all" onPress={() => print(data.cards)} />}
      </View>
      <ErrorBanner message={err} />
      {data && (
        <DataTable rows={data.cards} keyField="staff_id" empty={`No paid payrolls in ${year}.`} columns={[
          { key: 'name', label: 'Name', flex: 2 }, { key: 'kra_pin', label: 'KRA PIN' },
          { key: 'total_gross', label: 'Gross', render: (r) => formatKes(r.total_gross) },
          { key: 'total_paye', label: 'PAYE', render: (r) => formatKes(r.total_paye) },
          { key: 'p', label: '', render: (r) => <Button small tone="ghost" icon="printer" label="P9" onPress={() => print([r])} /> },
        ]} />
      )}
    </View>
  );
}

// ── Rates and employer details ────────────────────────────────────────────────────────────────
function RatesTab() {
  const c = useColors();
  const d = useLoad(() => rpc('payroll_settings_get'), []);
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!d.data) return;
    const r = d.data.rates || {};
    const str = (v) => (v == null ? '' : String(v));
    setF({ bands: (r.paye_bands || []).map((b) => ({ upto: str(b.upto), rate: str(b.rate) })), personal_relief: str(r.personal_relief),
      nssf_rate: str(r.nssf_rate), nssf_lel: str(r.nssf_lel), nssf_uel: str(r.nssf_uel), shif_rate: str(r.shif_rate), shif_min: str(r.shif_min),
      housing_rate: str(r.housing_rate), housing_employer_rate: str(r.housing_employer_rate), nita: str(r.nita), effective: str(r.effective),
      shif_housing_deductible: r.shif_housing_deductible !== false, employer_pin: d.data.employer_pin || '', employer_nssf_no: d.data.employer_nssf_no || '',
      employer_shif_no: d.data.employer_shif_no || '', pay_day: str(d.data.pay_day), sms_payslips: d.data.sms_payslips });
  }, [d.data]);
  if (!f) return <ErrorBanner message={d.error} style={{ marginTop: space.md }} />;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const num = (v) => (v === '' ? null : Number(v));
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      await rpc('save_payroll_settings', { p: {
        rates: { paye_bands: f.bands.filter((b) => b.rate !== '').map((b, i, a) => ({ upto: i === a.length - 1 ? null : num(b.upto), rate: num(b.rate) })),
          personal_relief: num(f.personal_relief), nssf_rate: num(f.nssf_rate), nssf_lel: num(f.nssf_lel), nssf_uel: num(f.nssf_uel),
          shif_rate: num(f.shif_rate), shif_min: num(f.shif_min), housing_rate: num(f.housing_rate), housing_employer_rate: num(f.housing_employer_rate),
          nita: num(f.nita), effective: f.effective, shif_housing_deductible: f.shif_housing_deductible },
        employer_pin: f.employer_pin, employer_nssf_no: f.employer_nssf_no, employer_shif_no: f.employer_shif_no, pay_day: f.pay_day, sms_payslips: f.sms_payslips } });
      setMsg('Saved. New payrolls (and rebuilt drafts) use these rates; paid payrolls keep the rates they were made with.');
      d.refresh();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const row = { flexDirection: 'row', gap: 8, flexWrap: 'wrap' };
  const fld = (k, label, w = 150) => <Field label={label} value={f[k]} onChangeText={(v) => set(k)(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ width: w }} />;
  return (
    <Card style={{ marginTop: space.md }}>
      <InfoBanner tone="info" message="Set to the 2026 rates (NSSF Year 4 from February 2026). Check with KRA, NSSF and SHA after each Finance Act and update here." />
      <SectionTitle>PAYE monthly bands</SectionTitle>
      {f.bands.map((b, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <Field label={i === f.bands.length - 1 ? 'Above that' : 'Up to (KES)'} value={i === f.bands.length - 1 ? '' : b.upto} editable={i !== f.bands.length - 1}
            onChangeText={(v) => set('bands')(f.bands.map((x, j) => (j === i ? { ...x, upto: v.replace(/[^\d.]/g, '') } : x)))} keyboardType="decimal-pad" style={{ width: 160 }} />
          <Field label="Rate %" value={b.rate} onChangeText={(v) => set('bands')(f.bands.map((x, j) => (j === i ? { ...x, rate: v.replace(/[^\d.]/g, '') } : x)))} keyboardType="decimal-pad" style={{ width: 100 }} />
          {f.bands.length > 1 && <Button small tone="ghost" icon="close" label="" onPress={() => set('bands')(f.bands.filter((_, j) => j !== i))} />}
        </View>
      ))}
      <Button small tone="ghost" icon="plus" label="Add band" style={{ alignSelf: 'flex-start' }} onPress={() => set('bands')([...f.bands.slice(0, -1), { upto: '', rate: '' }, ...f.bands.slice(-1)])} />
      <View style={row}>{fld('personal_relief', 'Personal relief / month')}</View>
      <SectionTitle>NSSF, SHIF, housing levy, NITA</SectionTitle>
      <View style={row}>{fld('nssf_rate', 'NSSF % (each side)', 140)}{fld('nssf_lel', 'Lower limit (Tier I)')}{fld('nssf_uel', 'Upper limit (Tier II)')}</View>
      <View style={row}>{fld('shif_rate', 'SHIF %', 110)}{fld('shif_min', 'SHIF minimum', 130)}{fld('housing_rate', 'Housing levy % (staff)')}{fld('housing_employer_rate', 'Housing levy % (school)')}{fld('nita', 'NITA per employee', 140)}</View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 6 }}>
        <Switch value={f.shif_housing_deductible} onValueChange={set('shif_housing_deductible')} />
        <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>SHIF and housing levy reduce taxable pay (law since December 2024)</Text>
      </View>
      <Field label="Rates effective from (YYYY-MM)" value={f.effective} onChangeText={set('effective')} style={{ width: 200 }} />
      <SectionTitle>Employer</SectionTitle>
      <View style={row}>
        <Field label="Employer KRA PIN" value={f.employer_pin} onChangeText={(v) => set('employer_pin')(v.toUpperCase())} style={{ flex: 1, minWidth: 160 }} />
        <Field label="Employer NSSF no." value={f.employer_nssf_no} onChangeText={set('employer_nssf_no')} style={{ flex: 1, minWidth: 160 }} />
        <Field label="Employer SHA no." value={f.employer_shif_no} onChangeText={set('employer_shif_no')} style={{ flex: 1, minWidth: 160 }} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
        <Switch value={!!f.sms_payslips} onValueChange={set('sms_payslips')} />
        <Muted style={{ marginLeft: 8 }}>SMS staff when salaries are paid</Muted>
      </View>
      <ErrorBanner message={err} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      <Button label="Save" icon="content-save-outline" loading={busy} onPress={save} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
    </Card>
  );
}

// ── Staff: my payslips ────────────────────────────────────────────────────────────────────────
export function MyPayslips() {
  const d = useLoad(() => rpc('my_payslips'), []);
  const rows = d.data || [];
  const staffId = rows[0]?.staff_id;
  return (
    <FinPage title="My payslips" subtitle="Payslips from the school payroll, and your P9 for filing tax returns." refreshing={d.refreshing} onRefresh={d.refresh}
      error={d.error} loading={d.data === undefined} maxWidth={760}>
      {rows.length === 0 && <InfoBanner message="No payslips yet. They appear here once the school pays salaries through School360." style={{ marginTop: space.md }} />}
      <View style={{ marginTop: space.md }}>
        <DataTable rows={rows} keyField="id" columns={[
          { key: 'label', label: 'Month', flex: 2 },
          { key: 'gross', label: 'Gross', render: (s) => formatKes(s.gross) },
          { key: 'net', label: 'Net', render: (s) => formatKes(s.net) },
          { key: 'p', label: '', render: (s) => <Button small tone="ghost" icon="printer" label="Payslip" onPress={() => printHtml(payslipsHtml([s], schoolFromSlip(s), s.label), `payslip-${s.period}`)} /> },
        ]} />
      </View>
      {staffId && <><SectionTitle>P9 tax card</SectionTitle><P9Tab staffId={staffId} /></>}
    </FinPage>
  );
}
