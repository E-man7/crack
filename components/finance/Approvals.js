// Two-person rule: voids, back-dated payments, discounts, credit/debit
// notes, waivers, refunds, transfers and expenses wait here.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, EmptyState, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { FinPage, ReasonPrompt, StatusBadge } from './ui';
import { fmtDate, fmtDateTime, formatKes, loadRoster, rpc, useFinancePerms, useLoad } from './lib';

const LABEL = {
  void_payment: 'Void receipt', backdate_payment: 'Back-dated payment', discount: 'Discount', credit_note: 'Credit note',
  debit_note: 'Debit note', waiver: 'Waiver', refund: 'Refund', transfer: 'Transfer', void_other_income: 'Void income receipt',
};

function detail(r, names) {
  const p = r.payload || {};
  const who = r.adm_no ? `${names.get(r.adm_no) || ''} (${r.adm_no})` : '';
  switch (r.kind) {
    case 'void_payment': return `Receipt ${p.receipt_no} · ${formatKes(r.amount)} · ${who}`;
    case 'backdate_payment': return `${formatKes(r.amount)} by ${p.method}${p.reference ? ` ${p.reference}` : ''} on ${fmtDate(p.paid_on)} · ${who}`;
    case 'discount': return `${p.kind === 'percent' ? `${p.value}%` : formatKes(p.value)} ${p.term ? `for ${p.term} ${p.academic_year}` : 'every term'} · ${who}`;
    case 'transfer': return `${formatKes(r.amount)} from ${who} to ${names.get(p.to_adm_no) || ''} (${p.to_adm_no})`;
    case 'refund': return `${formatKes(r.amount)} to ${who} by ${p.method || '—'} ${p.reference || ''}`;
    default: return `${formatKes(r.amount)} · ${who}${p.term ? ` · ${p.term} ${p.academic_year}` : ''}`;
  }
}

export default function Approvals() {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [view, setView] = useState('pending');
  const [reject, setReject] = useState(null);
  const [rejectExp, setRejectExp] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);

  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const names = new Map((await loadRoster()).map((s) => [s.adm_no, s.name]));
    let q = supabase.from('finance_requests').select('*').eq('school_id', sid).order('requested_at', { ascending: false }).limit(300);
    if (view === 'pending') q = q.eq('status', 'pending');
    const [{ data: reqs, error: e }, { data: exps }] = await Promise.all([
      q,
      supabase.from('expenses').select('*, expense_categories(name), suppliers(name)').eq('school_id', sid).eq('status', 'pending').order('created_at'),
    ]);
    if (e) throw e;
    return { reqs: reqs || [], exps: exps || [], names };
  }, [view]);

  const approve = async (r) => {
    setBusy(r.id); setMsg(null);
    try {
      const res = await rpc('decide_finance_request', { p_id: r.id, p_approve: true, p_note: null });
      setMsg({ tone: 'success', text: `${LABEL[r.kind]} ${r.request_no} approved${res?.result?.doc_no ? ` (${res.result.doc_no})` : ''}${res?.result?.receipt_no ? ` (receipt ${res.result.receipt_no})` : ''}.` });
      reload();
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy('');
  };
  const cancel = async (r) => {
    setBusy(r.id);
    try { await rpc('cancel_finance_request', { p_id: r.id }); reload(); } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy('');
  };
  const approveExp = async (e) => {
    setBusy(e.id);
    try { await rpc('decide_expense', { p_id: e.id, p_approve: true, p_note: null }); reload(); } catch (err) { setMsg({ tone: 'danger', text: err.message }); }
    setBusy('');
  };

  const reqs = data?.reqs || [];
  return (
    <FinPage title="Approvals" subtitle={perms.can_approve ? 'Check each request, then approve or reject with a reason.' : 'Your requests and their status. The Director or School Admin approves them.'}
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}>
      <Chips value={view} onChange={setView} style={{ marginTop: space.md }} options={[{ value: 'pending', label: 'Waiting' }, { value: 'all', label: 'History' }]} />
      {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginTop: space.md }} />}

      {view === 'pending' && (data?.exps || []).length > 0 && (
        <>
          <SectionTitle>Expenses ({data.exps.length})</SectionTitle>
          {data.exps.map((e) => (
            <Card key={e.id} style={{ marginBottom: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                <View style={{ flex: 1 }}>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{e.voucher_no} · {formatKes(e.amount)}</Text>
                  <Text style={[type.body, { color: c.text }]}>{e.description}</Text>
                  <Muted>{e.expense_categories?.name || 'Uncategorised'}{e.suppliers?.name ? ` · ${e.suppliers.name}` : ''} · {fmtDate(e.spent_on)} · by {e.requested_by_name}</Muted>
                </View>
              </View>
              {perms.can_approve && (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
                  <Button label="Approve" icon="check" small onPress={() => approveExp(e)} loading={busy === e.id} />
                  <Button label="Reject" icon="close" small tone="secondary" onPress={() => setRejectExp(e)} />
                </View>
              )}
            </Card>
          ))}
        </>
      )}

      <SectionTitle>{view === 'pending' ? `Requests (${reqs.length})` : 'All requests'}</SectionTitle>
      {!reqs.length && <EmptyState icon="check-all" title={view === 'pending' ? 'Nothing waiting' : 'No requests yet'} />}
      {reqs.map((r) => (
        <Card key={r.id} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{LABEL[r.kind] || r.kind} · {r.request_no}</Text>
            <StatusBadge status={r.status} />
          </View>
          <Text style={[type.body, { color: c.text, marginTop: 4 }]}>{detail(r, data.names)}</Text>
          <Muted>Reason: {r.reason}</Muted>
          <Muted>Asked by {r.requested_by_name} · {fmtDateTime(r.requested_at)}</Muted>
          {r.decided_at && <Muted>{r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Closed'} by {r.decided_by_name} · {fmtDateTime(r.decided_at)}{r.decision_note ? ` · ${r.decision_note}` : ''}</Muted>}
          {r.status === 'pending' && (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
              {perms.can_approve && <Button label="Approve" icon="check" small onPress={() => approve(r)} loading={busy === r.id} />}
              {perms.can_approve && <Button label="Reject" icon="close" small tone="secondary" onPress={() => setReject(r)} />}
              <Button label="Withdraw" small tone="ghost" onPress={() => cancel(r)} />
            </View>
          )}
        </Card>
      ))}
      <ReasonPrompt visible={!!reject} title={`Reject ${reject ? LABEL[reject.kind] : ''}?`} confirmLabel="Reject" danger minLength={3}
        onClose={() => setReject(null)}
        onSubmit={async (note) => { await rpc('decide_finance_request', { p_id: reject.id, p_approve: false, p_note: note }); reload(); }} />
      <ReasonPrompt visible={!!rejectExp} title="Reject expense?" confirmLabel="Reject" danger minLength={3}
        onClose={() => setRejectExp(null)}
        onSubmit={async (note) => { await rpc('decide_expense', { p_id: rejectExp.id, p_approve: false, p_note: note }); reload(); }} />
    </FinPage>
  );
}
