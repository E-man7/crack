// One payment: details, where the money went, print (original / COPY),
// share, void request, cheque cleared / bounced.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, ErrorBanner, InfoBanner, Muted, Skeleton } from '../ui/kit';
import { KV, ReasonPrompt, Sheet, StatusBadge } from './ui';
import { SOURCE_LABEL, fmtDate, fmtDateTime, formatKes, rpc, useFinancePerms } from './lib';
import { printHtml, receiptHtml, receiptText, shareVia } from './docs';

export async function printReceipt(paymentId) {
  const d = await rpc('receipt_details', { p_payment_id: paymentId });
  const before = await rpc('mark_receipt_printed', { p_payment_id: paymentId }).catch(() => 1);
  await printHtml(receiptHtml(d, { copy: before > 0 }), `receipt-${d.payment.receipt_no}`);
  return d;
}

export default function ReceiptSheet({ paymentId, onClose, onChanged }) {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState('');
  const [prompt, setPrompt] = useState(null); // 'void' | 'bounce'

  const load = async () => {
    try { setD(await rpc('receipt_details', { p_payment_id: paymentId })); setError(''); } catch (e) { setError(e.message); }
  };
  useEffect(() => { setD(null); setNotice(null); if (paymentId) load(); }, [paymentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key, fn) => {
    setBusy(key); setError('');
    try { await fn(); } catch (e) { setError(e.message); }
    setBusy('');
  };
  const p = d?.payment;
  const phone = p?.payer_phone;

  return (
    <Sheet visible={!!paymentId} title={p ? `Receipt ${p.receipt_no}` : 'Receipt'} subtitle={d?.student ? `${d.student.name} · ${p.adm_no} · ${d.student.class}` : ''}
      onClose={onClose}
      footer={p && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
          <Button label="Print / PDF" icon="printer-outline" small onPress={() => run('print', () => printReceipt(p.id))} loading={busy === 'print'} />
          <Button label="WhatsApp" icon="whatsapp" small tone="secondary" onPress={() => shareVia('whatsapp', { phone, text: receiptText(d) })} />
          <Button label="SMS" icon="message-text-outline" small tone="secondary" onPress={() => shareVia('sms', { phone, text: receiptText(d) })} />
          <Button label="Email" icon="email-outline" small tone="secondary" onPress={() => shareVia('email', { subject: `Receipt ${p.receipt_no}`, text: receiptText(d) })} />
        </View>
      )}>
      <ErrorBanner message={error} />
      {!d && !error && <Skeleton height={160} />}
      {p && (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm }}>
            <Text style={[type.title, { color: c.text }]}>{formatKes(p.amount)}</Text>
            <StatusBadge status={p.status} />
          </View>
          {p.status === 'void' && <InfoBanner tone="danger" icon="cancel" message={`Voided: ${p.void_reason || ''}`} style={{ marginBottom: space.sm }} />}
          {notice && <InfoBanner tone={notice.tone} message={notice.message} style={{ marginBottom: space.sm }} />}
          <KV label="Date paid" value={fmtDate(p.paid_on)} />
          <KV label="Method" value={`${p.method}${p.reference ? ` · ${p.reference}` : ''}`} />
          {p.method === 'Cheque' && <KV label="Cheque" value={`${p.cheque_no || '—'} ${p.cheque_bank || ''} · ${p.cheque_status || '—'}`} />}
          <KV label="Channel" value={SOURCE_LABEL[p.source] || p.source} />
          <KV label="Paid by" value={d.sponsor || p.payer_name || '—'} />
          {!!p.payer_phone && <KV label="Phone" value={p.payer_phone} />}
          <KV label="Served by" value={`${p.cashier_name || '—'} · ${fmtDateTime(p.created_at)}`} />
          <KV label="Balance before" value={formatKes(d.balance_before)} />
          <KV label={Number(d.balance_after) < 0 ? 'Credit after' : 'Balance after'} value={formatKes(Math.abs(Number(d.balance_after) || 0))} strong />
          <KV label="Balance now" value={formatKes(d.balance_now)} />
          <KV label="Printed" value={p.print_count ? `${p.print_count} time(s) · reprints say COPY` : 'Not yet'} />
          <KV label="Verify code" value={p.verify_code} />
          {!!p.notes && <Muted style={{ marginTop: 4 }}>{p.notes}</Muted>}

          <Text style={[type.label, { color: c.text, marginTop: space.md }]}>Applied to</Text>
          {(d.allocations || []).map((a, i) => (
            <KV key={i} label={`${a.label}${a.term ? ` · ${a.term} ${a.academic_year || ''}` : ''}`} value={formatKes(a.amount)} />
          ))}
          {!d.allocations?.length && <Muted>Not allocated yet.</Muted>}

          {p.status === 'valid' && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.lg }}>
              {perms.can_record && (
                <Button label={perms.is_director ? 'Void receipt' : 'Request void'} icon="cancel" small tone="secondary" onPress={() => setPrompt('void')} />
              )}
              {perms.can_manage && p.method === 'Cheque' && p.cheque_status === 'pending' && (
                <>
                  <Button label="Cheque cleared" icon="check" small tone="secondary" loading={busy === 'clear'}
                    onPress={() => run('clear', async () => { await rpc('set_cheque_status', { p_payment_id: p.id, p_status: 'cleared' }); await load(); onChanged?.(); })} />
                  <Button label="Cheque bounced" icon="alert-octagon-outline" small tone="danger" onPress={() => setPrompt('bounce')} />
                </>
              )}
            </View>
          )}
        </>
      )}
      <ReasonPrompt
        visible={prompt === 'void'}
        title={perms.is_director ? 'Void this receipt?' : 'Request to void this receipt'}
        message={perms.is_director
          ? 'The receipt stays on record marked VOID and the balance goes back up. M-PESA payments go back to the unmatched list.'
          : 'The Director or School Admin must approve. Until then the receipt stays valid.'}
        confirmLabel={perms.is_director ? 'Void' : 'Send request'}
        danger
        onClose={() => setPrompt(null)}
        onSubmit={async (reason) => {
          const r = await rpc('create_finance_request', { p_kind: 'void_payment', p_adm_no: null, p_amount: null, p_reason: reason, p_payload: { payment_id: p.id } });
          setNotice(r.status === 'approved' ? { tone: 'success', message: 'Receipt voided.' } : { tone: 'info', message: `Request ${r.request_no} sent for approval.` });
          await load(); onChanged?.();
        }}
      />
      <ReasonPrompt
        visible={prompt === 'bounce'}
        title="Cheque returned unpaid"
        message="The payment is voided, the balance goes back up and the family is notified."
        confirmLabel="Mark bounced"
        danger
        minLength={3}
        placeholder="e.g. Insufficient funds"
        onClose={() => setPrompt(null)}
        onSubmit={async (reason) => { await rpc('set_cheque_status', { p_payment_id: p.id, p_status: 'bounced', p_reason: reason }); await load(); onChanged?.(); }}
      />
    </Sheet>
  );
}
