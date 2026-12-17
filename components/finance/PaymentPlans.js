// Payment plans: agree instalments with a family, track on-track / overdue,
// remind and print the agreement.
import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { FinPage, KV, Money, ReasonPrompt, Sheet, StatusBadge, StudentField, Toolbar } from './ui';
import {
  addDays, exportTable, fmtDate, formatKes, isISODate, loadSchoolDoc, loadTerms, num, rpc, todayISO, useFinancePerms, useLoad,
} from './lib';
import { printHtml, reportHtml, shareVia } from './docs';
import { TermPicker } from './Billing';

const STATE_LABEL = { on_track: 'On track', overdue: 'Overdue', completed: 'Completed', cancelled: 'Cancelled', active: 'Active' };

export default function PaymentPlans() {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [status, setStatus] = useState('active');
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(() => rpc('payment_plans_overview', { p_status: status === 'all' ? null : status }), [status]);
  const plans = data || [];
  const overdue = plans.filter((p) => p.state === 'overdue');
  const totals = useMemo(() => ({
    total: plans.reduce((a, p) => a + Number(p.total || 0), 0),
    paid: plans.reduce((a, p) => a + Number(p.paid || 0), 0),
    overdue: overdue.reduce((a, p) => a + Number(p.overdue || 0), 0),
  }), [plans, overdue]);

  const printAgreement = async (p) => {
    const school = await loadSchoolDoc();
    await printHtml(reportHtml({
      title: 'Fee payment plan agreement', school,
      subtitle: `${p.name} · ${p.adm_no} · ${p.class || ''}${p.term ? ` · ${p.term}` : ''}`,
      kpis: [{ label: 'Plan total', value: formatKes(p.total) }, { label: 'Paid since start', value: formatKes(p.paid) }, { label: 'Current balance', value: formatKes(p.balance) }],
      columns: ['#', 'Due date', 'Amount'],
      rows: (p.installments || []).map((i, n) => [String(n + 1), fmtDate(i.due_date), Number(i.amount)]),
      totals: ['', 'Total', Number(p.total)],
      sections: [{ title: 'Terms', columns: ['Agreed'], rows: [[p.notes || 'The parent/guardian agrees to pay the instalments above on or before each due date. Missed instalments may lead to the plan being cancelled.'], ['Parent / guardian signature: ____________________     Date: __________'], ['Bursar signature: ____________________     Date: __________']] }],
    }), `plan-${p.adm_no}`);
  };
  const remind = (p) => shareVia('sms', {
    text: `Dear parent, ${p.name} (${p.adm_no}) is on a fee payment plan. ${p.overdue > 0 ? `${formatKes(p.overdue)} is overdue. ` : ''}${p.next ? `Next instalment ${formatKes(p.next.amount)} by ${fmtDate(p.next.due_date)}.` : ''} Thank you.`,
  });

  return (
    <FinPage title="Payment plans" subtitle="Instalment agreements with parents. Payments count toward the plan automatically."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<>
        {perms.can_manage && <Button label="New plan" icon="plus" small onPress={() => setCreating(true)} />}
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!plans.length}
          onPress={() => exportTable('payment-plans', ['Adm No', 'Name', 'Class', 'Plan total', 'Paid', 'Due to date', 'Overdue', 'Next due', 'Next amount', 'Status'],
            plans.map((p) => [p.adm_no, p.name, p.class, p.total, p.paid, p.due_to_date, p.overdue, p.next?.due_date, p.next?.amount, STATE_LABEL[p.state]]))} />
      </>}>
      <Chips value={status} onChange={setStatus} style={{ marginTop: space.md }}
        options={[{ value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' }]} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Plans" value={String(plans.length)} icon="calendar-check-outline" />
        <StatTile label="Collected on plans" value={formatKes(totals.paid)} icon="cash-check" tone="success" />
        <StatTile label={`Overdue (${overdue.length})`} value={formatKes(totals.overdue)} icon="alert-circle-outline" tone="danger" />
      </View>
      {!plans.length && <EmptyState icon="calendar-blank-outline" title="No plans here" message="Agree a plan with a parent who can't pay at once." />}
      {plans.map((p) => {
        const pct = Math.min(100, (Number(p.paid || 0) / Math.max(1, Number(p.total))) * 100);
        return (
          <Card key={p.id} style={{ marginTop: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{p.name} · {p.adm_no} · {p.class}</Text>
              <StatusBadge status={p.state} label={STATE_LABEL[p.state]} />
            </View>
            <Muted>{p.term || 'All terms'} · started {fmtDate(p.start_date)} · by {p.created_by_name}</Muted>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: c.cardAlt, marginVertical: 8 }}>
              <View style={{ height: 8, borderRadius: 4, width: `${pct}%`, backgroundColor: p.state === 'overdue' ? c.danger : c.success }} />
            </View>
            <KV label="Plan total" value={formatKes(p.total)} />
            <KV label="Paid since start" value={formatKes(p.paid)} />
            <KV label="Due by today" value={formatKes(p.due_to_date)} />
            {Number(p.overdue) > 0 && <KV label="Overdue" value={<Money value={p.overdue} tone="danger" />} />}
            {p.next && <KV label="Next instalment" value={`${formatKes(p.next.amount)} on ${fmtDate(p.next.due_date)}`} />}
            <KV label="Fee balance now" value={formatKes(p.balance)} />
            <Muted style={{ marginTop: 4 }}>{(p.installments || []).map((i) => `${fmtDate(i.due_date)}: ${formatKes(i.amount)}`).join(' · ')}</Muted>
            <Toolbar>
              <Button label="Agreement PDF" icon="file-sign" small tone="secondary" onPress={() => printAgreement(p)} />
              {p.status === 'active' && <Button label="SMS reminder" icon="message-text-outline" small tone="secondary" onPress={() => remind(p)} />}
              {p.status === 'active' && perms.can_manage && <Button label="Cancel plan" small tone="ghost" onPress={() => setCancelling(p)} />}
            </Toolbar>
          </Card>
        );
      })}
      <PlanSheet visible={creating} onClose={() => setCreating(false)} onDone={() => { setCreating(false); reload(); }} />
      <ReasonPrompt visible={!!cancelling} title="Cancel this plan?" message="The family will be treated as a normal defaulter again." danger confirmLabel="Cancel plan"
        onClose={() => setCancelling(null)} onSubmit={async () => { await rpc('cancel_payment_plan', { p_id: cancelling.id }); reload(); }} minLength={0} />
    </FinPage>
  );
}

function PlanSheet({ visible, onClose, onDone }) {
  const [student, setStudent] = useState(null);
  const [term, setTerm] = useState({ year: '', term: '' });
  const [count, setCount] = useState('3');
  const [every, setEvery] = useState('30');
  const [first, setFirst] = useState(addDays(todayISO(), 7));
  const [total, setTotal] = useState('');
  const [rows, setRows] = useState([]);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { data: terms } = useLoad(async () => (await loadTerms()).terms, []);
  const { data: bal } = useLoad(async () => (student ? rpc('student_statement', { p_adm_no: student.adm_no }) : null), [student?.adm_no]);

  const generate = () => {
    const n = Math.max(1, Math.min(24, Math.round(num(count) || 1)));
    const amt = num(total) || Number(bal?.balance || 0);
    if (!(amt > 0)) { setErr('Enter the total to spread'); return; }
    if (!isISODate(first)) { setErr('First due date must be YYYY-MM-DD'); return; }
    const each = Math.floor(amt / n);
    const out = [];
    for (let i = 0; i < n; i += 1) out.push({ due_date: addDays(first, i * (Math.round(num(every)) || 30)), amount: String(i === n - 1 ? amt - each * (n - 1) : each) });
    setRows(out); setErr('');
  };
  const sum = rows.reduce((a, r) => a + num(r.amount), 0);
  const save = async () => {
    setErr('');
    if (!student) { setErr('Choose the student'); return; }
    if (!rows.length || rows.some((r) => !isISODate(r.due_date) || !(num(r.amount) > 0))) { setErr('Each instalment needs a date and amount'); return; }
    setBusy(true);
    try {
      await rpc('create_payment_plan', { p_adm_no: student.adm_no, p_year: term.year || null, p_term: term.term || null,
        p_installments: rows.map((r) => ({ due_date: r.due_date, amount: num(r.amount) })), p_notes: notes || null });
      setStudent(null); setRows([]); setTotal(''); setNotes('');
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="New payment plan" onClose={onClose} maxWidth={620}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} /><Button label="Save plan" onPress={save} loading={busy} /></>}>
      <StudentField value={student} onChange={setStudent} />
      {bal && <InfoBanner message={`Current balance ${formatKes(bal.balance)}`} style={{ marginBottom: space.md }} />}
      <Muted style={{ marginBottom: 6 }}>Term (optional)</Muted>
      <TermPicker value={term} onChange={setTerm} terms={terms} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Field label="Total to spread" value={total} onChangeText={setTotal} keyboardType="numeric" placeholder={bal ? String(bal.balance) : ''} style={{ flex: 1, minWidth: 120 }} />
        <Field label="Instalments" value={count} onChangeText={setCount} keyboardType="numeric" style={{ flex: 1, minWidth: 90 }} />
        <Field label="Every (days)" value={every} onChangeText={setEvery} keyboardType="numeric" style={{ flex: 1, minWidth: 90 }} />
        <Field label="First due" value={first} onChangeText={setFirst} placeholder="YYYY-MM-DD" style={{ flex: 1, minWidth: 120 }} />
      </View>
      <Button label="Work out instalments" icon="calculator-variant-outline" tone="secondary" small onPress={generate} style={{ alignSelf: 'flex-start' }} />
      {rows.length > 0 && <SectionTitle>Instalments · {formatKes(sum)}</SectionTitle>}
      {rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <Field label={`#${i + 1} due`} value={r.due_date} onChangeText={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, due_date: v } : x)))} style={{ flex: 1 }} />
          <Field label="Amount" value={r.amount} keyboardType="numeric" onChangeText={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: v } : x)))} style={{ flex: 1 }} />
          <Button icon="close" small tone="ghost" onPress={() => setRows(rows.filter((_, j) => j !== i))} style={{ marginBottom: space.md }} />
        </View>
      ))}
      {rows.length > 0 && <Button label="Add instalment" icon="plus" small tone="ghost" style={{ alignSelf: 'flex-start' }}
        onPress={() => setRows([...rows, { due_date: addDays(rows[rows.length - 1].due_date, Math.round(num(every)) || 30), amount: '' }])} />}
      <Field label="Notes / terms (printed on the agreement)" value={notes} onChangeText={setNotes} multiline />
      <ErrorBanner message={err} />
    </Sheet>
  );
}
