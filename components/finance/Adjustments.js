// Discounts, waivers, credit / debit notes, refunds and transfers between
// students. Each is a request the Director or School Admin approves (the
// Director's own requests apply at once).
import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, ReasonPrompt, StatusBadge, StudentField } from './ui';
import { METHODS, fmtDate, formatKes, loadRoster, loadTerms, num, rpc, useFinancePerms, useLoad } from './lib';
import { TermPicker } from './Billing';

const KINDS = [
  { value: 'discount', label: 'Discount', icon: 'tag-outline', help: 'Standing discount applied every time the student is billed (sibling, staff child, scholarship…).' },
  { value: 'waiver', label: 'Waiver', icon: 'hand-okay', help: 'Forgive part of a bill once.' },
  { value: 'credit_note', label: 'Credit note', icon: 'file-minus-outline', help: 'Reduce a bill (over-charged, item not taken).' },
  { value: 'debit_note', label: 'Debit note', icon: 'file-plus-outline', help: 'Add a charge to a bill (damage, trip, late item).' },
  { value: 'refund', label: 'Refund', icon: 'cash-refund', help: 'Money paid back to the parent (student leaving, overpayment).' },
  { value: 'transfer', label: 'Transfer', icon: 'swap-horizontal', help: 'Move money to another student (paid under the wrong sibling).' },
];

export default function Adjustments() {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [kind, setKind] = useState('discount');
  const [student, setStudent] = useState(null);
  const [toStudent, setToStudent] = useState(null);
  const [amount, setAmount] = useState('');
  const [dKind, setDKind] = useState('percent');
  const [itemId, setItemId] = useState(null);
  const [scope, setScope] = useState('always');
  const [term, setTerm] = useState({});
  const [method, setMethod] = useState('M-PESA');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [balance, setBalance] = useState(null);
  const [ending, setEnding] = useState(null);

  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const { schoolId, terms } = await loadTerms();
    const names = new Map((await loadRoster()).map((s) => [s.adm_no, s]));
    const [items, discounts, adjustments] = await Promise.all([
      supabase.from('fee_items').select('id, name').eq('school_id', schoolId).eq('active', true).order('priority'),
      supabase.from('student_discounts').select('*').eq('school_id', schoolId).eq('active', true).order('created_at', { ascending: false }).limit(500),
      supabase.from('fee_adjustments').select('*').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(300),
    ]);
    const nm = (a) => names.get(a)?.name || '';
    return {
      terms, items: items.data || [],
      discounts: (discounts.data || []).map((d) => ({ ...d, name: nm(d.adm_no) })),
      adjustments: (adjustments.data || []).filter((a) => a.kind !== 'transfer_in').map((a) => ({ ...a, name: nm(a.adm_no) })),
    };
  });
  useEffect(() => { if (!term.year && data?.terms?.[0]) setTerm({ year: data.terms[0].academic_year, term: data.terms[0].term_name }); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setBalance(null);
    if (student) rpc('student_statement', { p_adm_no: student.adm_no }).then((s) => setBalance(s.balance)).catch(() => {});
  }, [student]);

  const k = KINDS.find((x) => x.value === kind);
  const submit = async () => {
    setMsg(null);
    if (!student) { setMsg({ tone: 'danger', text: 'Choose the student.' }); return; }
    const value = num(amount);
    if (!(value > 0)) { setMsg({ tone: 'danger', text: 'Enter the amount.' }); return; }
    if (reason.trim().length < 4) { setMsg({ tone: 'danger', text: 'Give a clear reason (it goes on the record).' }); return; }
    const payload = {};
    if (kind === 'discount') Object.assign(payload, { kind: dKind, value, fee_item_id: itemId, academic_year: scope === 'term' ? term.year : null, term: scope === 'term' ? term.term : null });
    if (['waiver', 'credit_note', 'debit_note'].includes(kind)) Object.assign(payload, { academic_year: term.year || null, term: term.term || null });
    if (kind === 'refund') Object.assign(payload, { method, reference });
    if (kind === 'transfer') {
      if (!toStudent) { setMsg({ tone: 'danger', text: 'Choose who receives the money.' }); return; }
      payload.to_adm_no = toStudent.adm_no;
    }
    setBusy(true);
    try {
      const r = await rpc('create_finance_request', {
        p_kind: kind, p_adm_no: student.adm_no, p_amount: kind === 'discount' ? null : value, p_reason: reason.trim(), p_payload: payload,
      });
      setMsg(r.status === 'approved'
        ? { tone: 'success', text: `Done${r.result?.doc_no ? `: ${r.result.doc_no}` : ''}.${r.result?.balance != null ? ` New balance ${formatKes(r.result.balance)}.` : ''}` }
        : { tone: 'info', text: `Request ${r.request_no} sent. The Director or School Admin will approve it under Approvals.` });
      setAmount(''); setReason(''); setReference(''); reload();
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy(false);
  };

  return (
    <FinPage title="Discounts & adjustments" subtitle="Every change to a bill is a numbered document with a reason, approved by a second person."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}>
      <Card style={{ marginTop: space.md }}>
        <Chips value={kind} onChange={(v) => { setKind(v); setMsg(null); }} options={KINDS.map(({ value, label, icon }) => ({ value, label, icon }))} />
        <Muted style={{ marginTop: space.sm, marginBottom: space.md }}>{k.help}</Muted>
        <StudentField label={kind === 'transfer' ? 'From student' : 'Student'} value={student} onChange={setStudent} />
        {balance != null && <Muted style={{ marginTop: -8, marginBottom: space.md }}>{Number(balance) < 0 ? `In credit ${formatKes(-balance)}` : `Balance ${formatKes(balance)}`}</Muted>}
        {kind === 'transfer' && <StudentField label="To student" value={toStudent} onChange={setToStudent} exclude={student?.adm_no} />}

        {kind === 'discount' && (
          <>
            <LabeledChips label="Discount type" value={dKind} onChange={setDKind} options={[{ value: 'percent', label: 'Percentage' }, { value: 'amount', label: 'Fixed amount' }]} />
            <LabeledChips label="Applies to" value={itemId} onChange={setItemId}
              options={[{ value: null, label: 'Whole bill' }, ...(data?.items || []).map((i) => ({ value: i.id, label: i.name }))]} />
            <LabeledChips label="How long" value={scope} onChange={setScope} options={[{ value: 'always', label: 'Every term until stopped' }, { value: 'term', label: 'One term only' }]} />
          </>
        )}
        {(kind === 'discount' ? scope === 'term' : ['waiver', 'credit_note', 'debit_note'].includes(kind)) && (
          <>
            <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Term</Text>
            <TermPicker value={term} onChange={setTerm} terms={data?.terms || []} />
          </>
        )}
        <Field label={kind === 'discount' ? (dKind === 'percent' ? 'Percentage (%)' : 'Amount per term (KES)') : 'Amount (KES)'}
          value={amount} onChangeText={setAmount} keyboardType="numeric" />
        {kind === 'refund' && (
          <>
            <LabeledChips label="Paid back by" value={method} onChange={setMethod} options={METHODS.filter((m) => m !== 'Other')} />
            <Field label="Reference (M-PESA code / cheque no.)" value={reference} onChangeText={setReference} autoCapitalize="characters" />
          </>
        )}
        <Field label="Reason" value={reason} onChangeText={setReason} multiline placeholder="e.g. Third child in the school (sibling discount)" />
        {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginBottom: space.sm }} />}
        <Button label={perms.is_director ? `Apply ${k.label.toLowerCase()}` : 'Send for approval'} icon="send-check-outline" onPress={submit} loading={busy} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <SectionTitle>Active discounts ({data?.discounts?.length || 0})</SectionTitle>
      <DataTable rows={data?.discounts || []} empty={{ title: 'No discounts' }} columns={[
        { key: 'name', label: 'Student', flex: 1.6, render: (r) => `${r.name} · ${r.adm_no}` },
        { key: 'value', label: 'Discount', render: (r) => (r.kind === 'percent' ? `${r.value}%` : formatKes(r.value)) },
        { key: 'fee_item_id', label: 'On', render: (r) => (data?.items || []).find((i) => i.id === r.fee_item_id)?.name || 'Whole bill' },
        { key: 'term', label: 'For', render: (r) => (r.term ? `${r.term} ${r.academic_year}` : 'Every term') },
        { key: 'reason', label: 'Reason', flex: 1.6 },
        ...(perms.can_approve ? [{ key: 'end', label: '', render: (r) => <Button label="Stop" small tone="secondary" onPress={() => setEnding(r)} /> }] : []),
      ]} />

      <SectionTitle>Recent adjustments</SectionTitle>
      <DataTable rows={data?.adjustments || []} empty={{ title: 'No adjustments yet' }} columns={[
        { key: 'doc_no', label: 'Document' },
        { key: 'kind', label: 'Type', render: (r) => (r.kind === 'transfer_out' ? `Transfer → ${r.related_adm_no}` : r.kind.replace('_', ' ')) },
        { key: 'name', label: 'Student', flex: 1.5, render: (r) => `${r.name} · ${r.adm_no}` },
        { key: 'term', label: 'Term', render: (r) => [r.term, r.academic_year].filter(Boolean).join(' ') || '—' },
        { key: 'amount', label: 'Amount', money: true, align: 'right' },
        { key: 'reason', label: 'Reason', flex: 1.6 },
        { key: 'effective_on', label: 'Date', render: (r) => fmtDate(r.effective_on) },
        { key: 'status', label: '', render: (r) => <StatusBadge status={r.status} /> },
      ]} />
      <ReasonPrompt visible={!!ending} title="Stop this discount?" message="Future bills won't include it. Bills already issued keep it unless you re-bill."
        confirmLabel="Stop discount" onClose={() => setEnding(null)}
        onSubmit={async (why) => { await rpc('end_student_discount', { p_id: ending.id, p_reason: why }); reload(); }} />
    </FinPage>
  );
}
