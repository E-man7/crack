// Cash and cheques taken to the bank; cheques cleared or bounced.
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StatusBadge } from './ui';
import { fmtDate, formatKes, num, rpc, todayISO, useFinancePerms, useLoad } from './lib';
import ReceiptSheet from './ReceiptSheet';

function DepositSheet({ visible, overview, onClose, onDone }) {
  const c = useColors();
  const accounts = overview?.bank_accounts || [];
  const [account, setAccount] = useState(null);
  const [date, setDate] = useState(todayISO());
  const [cash, setCash] = useState('');
  const [slip, setSlip] = useState('');
  const [notes, setNotes] = useState('');
  const [picked, setPicked] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cheques = overview?.cheques_to_bank || [];
  const chequeTotal = cheques.filter((q) => picked[q.id]).reduce((s, q) => s + Number(q.amount), 0);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await rpc('create_bank_deposit', {
        p_bank_account: account || accounts[0] || '', p_deposited_on: date, p_cash_amount: cash ? num(cash) : 0,
        p_cheque_ids: Object.keys(picked).filter((k) => picked[k]), p_slip_ref: slip || null, p_notes: notes || null,
      });
      onDone(r); setCash(''); setSlip(''); setNotes(''); setPicked({});
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="Record a bank deposit" onClose={onClose}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
        <Button label={`Save deposit ${formatKes((num(cash) || 0) + chequeTotal)}`} icon="check" onPress={save} loading={busy} /></>}>
      {accounts.length ? (
        <LabeledChips label="Bank account" value={account || accounts[0]} onChange={setAccount} options={accounts} />
      ) : <InfoBanner tone="warning" message="No bank account saved. The Director adds them under Payments." style={{ marginBottom: space.md }} />}
      <Field label="Date deposited" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" />
      <Field label="Cash deposited (KES)" value={cash} onChangeText={setCash} keyboardType="numeric"
        hint={`Cash on hand by the records: ${formatKes(overview?.cash_on_hand)}`} />
      <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Cheques in this deposit</Text>
      {!cheques.length && <Muted style={{ marginBottom: space.md }}>No cheques waiting to be banked.</Muted>}
      {cheques.map((q) => (
        <Pressable key={q.id} onPress={() => setPicked((p) => ({ ...p, [q.id]: !p[q.id] }))} accessibilityRole="checkbox"
          accessibilityState={{ checked: !!picked[q.id] }} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
          <Icon name={picked[q.id] ? 'checkbox-marked' : 'checkbox-blank-outline'} size={24} color={picked[q.id] ? c.primary : c.muted} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={[type.body, { color: c.text }]}>Chq {q.cheque_no} · {q.cheque_bank || ''} · {q.name || q.adm_no}</Text>
            <Muted>{q.receipt_no} · {fmtDate(q.paid_on)}</Muted>
          </View>
          <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(q.amount)}</Text>
        </Pressable>
      ))}
      <Field label="Deposit slip / bank reference" value={slip} onChangeText={setSlip} autoCapitalize="characters" style={{ marginTop: space.sm }} />
      <Field label="Notes" value={notes} onChangeText={setNotes} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

export default function Banking() {
  const perms = useFinancePerms() || {};
  const [adding, setAdding] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const [overview, { data: deposits, error: e }] = await Promise.all([
      rpc('banking_overview'),
      supabase.from('bank_deposits').select('*').eq('school_id', sid).order('deposited_on', { ascending: false }).limit(200),
    ]);
    if (e) throw e;
    return { overview, deposits: deposits || [] };
  });
  const o = data?.overview || {};
  const act = async (id, status) => {
    setBusy(id + status); setErr('');
    try { await rpc('set_bank_deposit_status', { p_id: id, p_status: status }); await reload(); } catch (e) { setErr(e.message); }
    setBusy('');
  };

  return (
    <FinPage title="Banking & cheques" subtitle="Keep cash on hand low: bank it and record the slip here." refreshing={refreshing}
      onRefresh={refresh} error={error || err} loading={loading}
      actions={<Button label="Record deposit" icon="bank-plus" small onPress={() => setAdding(true)} />}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Cash on hand (records)" value={formatKes(o.cash_on_hand)} icon="cash" tone={Number(o.cash_on_hand) > 50000 ? 'warning' : 'primary'} />
        <StatTile label="Cheques to bank" value={`${(o.cheques_to_bank || []).length} · ${formatKes((o.cheques_to_bank || []).reduce((s, q) => s + Number(q.amount), 0))}`} icon="checkbook" tone="info" />
        <StatTile label="Cheques not cleared" value={String((o.cheques_pending || []).length)} icon="timer-sand" tone="warning" />
      </View>

      <SectionTitle>Cheques not yet cleared</SectionTitle>
      <Muted>Tap a cheque to mark it cleared or bounced. A bounced cheque voids the receipt and tells the family.</Muted>
      <DataTable rows={o.cheques_pending || []} onRowPress={(r) => setReceipt(r.id)} empty={{ title: 'No uncleared cheques' }}
        columns={[
          { key: 'cheque_no', label: 'Cheque', render: (r) => `${r.cheque_no || '—'} ${r.cheque_bank || ''}` },
          { key: 'name', label: 'Student', flex: 1.5, render: (r) => `${r.name || ''} · ${r.adm_no}` },
          { key: 'receipt_no', label: 'Receipt' },
          { key: 'paid_on', label: 'Received', render: (r) => fmtDate(r.paid_on) },
          { key: 'deposit_id', label: 'Banked', render: (r) => (r.deposit_id ? 'Yes' : 'Not yet') },
          { key: 'amount', label: 'Amount', money: true, align: 'right' },
        ]} />

      <SectionTitle>Deposits</SectionTitle>
      <DataTable rows={data?.deposits || []} empty={{ title: 'No deposits recorded yet' }}
        columns={[
          { key: 'deposit_no', label: 'Deposit' },
          { key: 'deposited_on', label: 'Date', render: (r) => fmtDate(r.deposited_on) },
          { key: 'bank_account', label: 'Account', flex: 1.6 },
          { key: 'slip_ref', label: 'Slip' },
          { key: 'cash_amount', label: 'Cash', money: true, align: 'right' },
          { key: 'cheque_amount', label: 'Cheques', money: true, align: 'right' },
          { key: 'total', label: 'Total', money: true, align: 'right' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'actions', label: '', flex: 1.4, render: (r) => (r.status === 'pending' && perms.can_manage ? (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Button label="Confirmed" small onPress={() => act(r.id, 'confirmed')} loading={busy === `${r.id}confirmed`} />
              <Button label="Cancel" small tone="secondary" onPress={() => act(r.id, 'void')} loading={busy === `${r.id}void`} />
            </View>) : <Text>{r.created_by_name || ''}</Text>) },
        ]} />
      <DepositSheet visible={adding} overview={o} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />
      <ReceiptSheet paymentId={receipt} onClose={() => setReceipt(null)} onChanged={reload} />
    </FinPage>
  );
}
