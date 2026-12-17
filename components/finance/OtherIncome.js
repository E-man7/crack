// Money that isn't school fees: uniform sales, trips, hire of the hall,
// donations, farm produce, lost-book fines… Each gets a numbered receipt.
import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Chips, ErrorBanner, Field, InfoBanner, StatTile } from '../ui/kit';
import {
  DataTable, FinPage, KV, LabeledChips, RangePicker, ReasonPrompt, Sheet, StatusBadge, StudentField, Toolbar, initialRange, validRange,
} from './ui';
import { METHODS, exportTable, fmtDate, fmtDateTime, formatKes, isISODate, loadSchoolDoc, num, rpc, todayISO, useFinancePerms, useLoad } from './lib';
import { otherIncomeHtml, printHtml, shareVia } from './docs';

const CATEGORIES = ['Uniform', 'Trip', 'Lost book / damage fine', 'Hall / bus hire', 'Donation', 'Farm produce', 'Tender documents', 'Swimming / clubs', 'Other'];

export default function OtherIncome() {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [range, setRange] = useState(initialRange('month'));
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState(null);
  const ok = validRange(range);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    if (!ok) return [];
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('other_income').select('*').eq('school_id', sid)
      .gte('received_on', range.from).lte('received_on', range.to).order('created_at', { ascending: false }).limit(2000);
    if (e) throw e;
    return rows || [];
  }, [range.from, range.to, ok]);
  const cats = useMemo(() => [...new Set((data || []).map((r) => r.category))].sort(), [data]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((r) => (cat === 'all' || r.category === cat)
      && (!s || [r.receipt_no, r.payer, r.reference, r.adm_no].some((x) => String(x || '').toLowerCase().includes(s))));
  }, [data, cat, q]);
  const valid = rows.filter((r) => r.status === 'valid');
  return (
    <FinPage title="Other income" subtitle="Receipts for money that isn't school fees." refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<>
        {perms.can_record && <Button label="New receipt" icon="plus" small onPress={() => setCreating(true)} />}
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
          onPress={() => exportTable('other-income', ['Receipt', 'Date', 'Category', 'Received from', 'Adm No', 'Method', 'Reference', 'Amount', 'Status', 'Recorded by'],
            rows.map((r) => [r.receipt_no, r.received_on, r.category, r.payer, r.adm_no, r.method, r.reference, r.amount, r.status, r.recorded_by_name]))} />
      </>}>
      <RangePicker value={range} onChange={setRange} style={{ marginTop: space.md }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.sm, marginHorizontal: -4 }}>
        <StatTile label="Received" value={formatKes(valid.reduce((a, r) => a + Number(r.amount), 0))} icon="cash-plus" tone="success" />
        <StatTile label="Receipts" value={String(valid.length)} icon="receipt" />
      </View>
      {cats.length > 1 && <Chips value={cat} onChange={setCat} style={{ marginTop: space.sm }} options={[{ value: 'all', label: 'All' }, ...cats.map((x) => ({ value: x, label: x }))]} />}
      <Field placeholder="Search receipt, payer, reference" value={q} onChangeText={setQ} style={{ marginTop: space.sm }} />
      <DataTable rows={rows} onRowPress={setOpen} empty={{ title: 'No other income in this period' }}
        rowStyle={(r) => (r.status === 'void' ? { opacity: 0.55 } : null)} columns={[
          { key: 'receipt_no', label: 'Receipt' },
          { key: 'received_on', label: 'Date', render: (r) => fmtDate(r.received_on) },
          { key: 'category', label: 'For' },
          { key: 'payer', label: 'From', flex: 1.5, render: (r) => [r.payer, r.adm_no].filter(Boolean).join(' · ') || '—' },
          { key: 'method', label: 'Method', render: (r) => `${r.method}${r.reference ? ` ${r.reference}` : ''}` },
          { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(r.amount)}</Text> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]} />
      <IncomeForm visible={creating} onClose={() => setCreating(false)} canBackdate={perms.can_approve}
        onDone={(r) => { setCreating(false); reload(); setOpen(r); }} />
      <IncomeSheet row={open} onClose={() => setOpen(null)} perms={perms} onChanged={() => { setOpen(null); reload(); }} />
    </FinPage>
  );
}

function IncomeForm({ visible, onClose, canBackdate, onDone }) {
  const [f, setF] = useState({ category: CATEGORIES[0], custom: '', payer: '', student: null, amount: '', method: 'Cash', reference: '', date: todayISO(), notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setErr('');
    const category = f.category === 'Other' ? f.custom.trim() : f.category;
    if (!category) { setErr('Say what the money is for'); return; }
    if (!(num(f.amount) > 0) || !isISODate(f.date)) { setErr('Enter the amount and date'); return; }
    setBusy(true);
    try {
      const r = await rpc('record_other_income', { p_category: category, p_payer: f.payer || f.student?.name || null, p_adm_no: f.student?.adm_no || null,
        p_amount: num(f.amount), p_method: f.method, p_reference: f.reference || null, p_received_on: f.date, p_notes: f.notes || null });
      const { data: row } = await supabase.from('other_income').select('*').eq('id', r.id).maybeSingle();
      setF({ category: CATEGORIES[0], custom: '', payer: '', student: null, amount: '', method: 'Cash', reference: '', date: todayISO(), notes: '' });
      onDone(row);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="New income receipt" onClose={onClose} maxWidth={600}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} /><Button label="Save & receipt" onPress={save} loading={busy} /></>}>
      <LabeledChips label="For" value={f.category} onChange={set('category')} options={CATEGORIES} />
      {f.category === 'Other' && <Field label="Describe" value={f.custom} onChangeText={set('custom')} />}
      <StudentField label="Student (optional)" value={f.student} onChange={set('student')} />
      <Field label="Received from" value={f.payer} onChangeText={set('payer')} placeholder={f.student ? `Parent of ${f.student.name}` : 'Name'} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Amount (KES)" value={f.amount} onChangeText={set('amount')} keyboardType="numeric" style={{ flex: 1 }} />
        <Field label="Date" value={f.date} onChangeText={set('date')} editable={canBackdate} hint={canBackdate ? undefined : 'Today only'} style={{ flex: 1 }} />
      </View>
      <LabeledChips label="Method" value={f.method} onChange={set('method')} options={METHODS} />
      <Field label="Reference" value={f.reference} onChangeText={set('reference')} autoCapitalize="characters" />
      <Field label="Notes" value={f.notes} onChangeText={set('notes')} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function IncomeSheet({ row, onClose, perms, onChanged }) {
  const [voiding, setVoiding] = useState(false);
  const [msg, setMsg] = useState(null);
  if (!row) return null;
  const print = async (copy) => printHtml(otherIncomeHtml(row, await loadSchoolDoc(), { copy }), row.receipt_no);
  const text = `Receipt ${row.receipt_no}: ${formatKes(row.amount)} received for ${row.category} on ${fmtDate(row.received_on)}. Verify code ${row.verify_code}.`;
  return (
    <Sheet visible title={`Receipt ${row.receipt_no}`} subtitle={formatKes(row.amount)} onClose={onClose}
      footer={<><Button label="Print" icon="printer-outline" onPress={() => print(false)} style={{ marginRight: 8 }} /><Button label="Copy" tone="secondary" onPress={() => print(true)} /></>}>
      <KV label="Status" value={<StatusBadge status={row.status} />} />
      <KV label="For" value={row.category} />
      <KV label="From" value={[row.payer, row.adm_no].filter(Boolean).join(' · ') || '—'} />
      <KV label="Method" value={`${row.method}${row.reference ? ` · ${row.reference}` : ''}`} />
      <KV label="Date" value={fmtDate(row.received_on)} />
      <KV label="Recorded by" value={`${row.recorded_by_name || ''} · ${fmtDateTime(row.created_at)}`} />
      {row.notes && <KV label="Notes" value={row.notes} />}
      {row.void_reason && <KV label="Void reason" value={row.void_reason} />}
      <Toolbar>
        <Button label="WhatsApp" icon="whatsapp" small tone="secondary" onPress={() => shareVia('whatsapp', { text })} />
        <Button label="SMS" icon="message-text-outline" small tone="secondary" onPress={() => shareVia('sms', { text })} />
        {row.status === 'valid' && perms.can_manage && <Button label={perms.is_director ? 'Void' : 'Ask to void'} small tone="ghost" onPress={() => setVoiding(true)} />}
      </Toolbar>
      {msg && <InfoBanner tone={msg.tone} message={msg.text} />}
      <ReasonPrompt visible={voiding} title={`Void receipt ${row.receipt_no}?`} danger confirmLabel={perms.is_director ? 'Void' : 'Send request'}
        message={perms.is_director ? undefined : 'Another approver (Director or School Admin) must confirm this.'}
        onClose={() => setVoiding(false)}
        onSubmit={async (reason) => {
          const r = await rpc('create_finance_request', { p_kind: 'void_other_income', p_adm_no: row.adm_no, p_amount: row.amount, p_reason: reason, p_payload: { id: row.id } });
          if (r?.status === 'approved') onChanged(); else setMsg({ tone: 'info', text: `Request ${r?.request_no || ''} sent for approval.` });
        }} />
    </Sheet>
  );
}
