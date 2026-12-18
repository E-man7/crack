// Parent / student Fees screen extras: payment plan status, invoices,
// statement PDF, clearance certificates. Styled by the Fees screen (props).
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Toast from 'react-native-toast-message';
import supabase from '../../app/supabase';
import { fmtDate, formatKes, rpc, todayISO } from './lib';
import { certificatesHtml, invoicesHtml, printHtml, receiptHtml, statementsHtml } from './docs';
import { groupItems } from './FeeBreakdown';

/** Load everything the parent screen needs (tables are family-readable under RLS). */
export async function loadParentFinance(admNo) {
  const safe = (p) => p.then(({ data, error }) => (error ? [] : data || []), () => []);
  const [invoices, plans, certs, breakdown] = await Promise.all([
    safe(supabase.from('invoices').select('id, invoice_no, term, academic_year, issue_date, due_date, total, status')
      .eq('adm_no', admNo).eq('status', 'open').order('issue_date', { ascending: false }).limit(12)),
    safe(supabase.from('payment_plans').select('id, total, start_date, status, notes, term, academic_year, payment_plan_installments(due_date, amount)')
      .eq('adm_no', admNo).eq('status', 'active').limit(1)),
    safe(supabase.from('clearance_certificates').select('*').eq('adm_no', admNo).order('issued_at', { ascending: false }).limit(10)),
    // What is owed item by item (Tuition, Bus …), this term and earlier terms.
    rpc('student_fee_breakdown', { p_adm: admNo }).catch(() => null),
  ]);
  return { invoices, plan: plans[0] || null, certs, breakdown };
}

/** Receipt PDF for a payment (parents always get a COPY). */
export async function downloadReceipt(paymentId) {
  const d = await rpc('receipt_details', { p_payment_id: paymentId });
  await printHtml(receiptHtml(d, { copy: true }), `receipt-${d.payment.receipt_no}`);
}

function planState(plan, receipts) {
  const inst = [...(plan.payment_plan_installments || [])].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  const today = todayISO();
  const paid = receipts.filter((r) => r.paid_on && r.paid_on >= plan.start_date).reduce((a, r) => a + Number(r.amount || 0), 0);
  const due = inst.filter((i) => i.due_date <= today).reduce((a, i) => a + Number(i.amount), 0);
  const next = inst.find((i) => i.due_date > today && inst.filter((j) => j.due_date <= i.due_date).reduce((a, j) => a + Number(j.amount), 0) > paid);
  return { inst, paid, overdue: Math.max(0, due - paid), next };
}

export default function ParentDocuments({ admNo, finance, receipts = [], styles, c }) {
  const [busy, setBusy] = useState('');
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { Toast.show({ type: 'error', text1: "Couldn't open the document", text2: e.message }); }
    setBusy('');
  };
  if (!finance) return null;
  const { invoices = [], plan, certs = [], breakdown } = finance;
  const groups = breakdown ? groupItems(breakdown.items, breakdown.term) : [];

  const button = (key, icon, label, onPress) => (
    <Pressable key={key} onPress={() => run(key, onPress)} disabled={!!busy} accessibilityRole="button"
      style={({ pressed }) => [styles.secondaryButton, { marginTop: 8 }, pressed && { opacity: 0.7 }]}>
      {busy === key ? <ActivityIndicator size="small" color={c.accent} /> : <Icon name={icon} size={16} color={c.accent} />}
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );

  const ps = plan ? planState(plan, receipts) : null;

  return (
    <>
      {breakdown && groups.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>What you owe, item by item</Text>
          {breakdown.arrears > 0.5 && (
            <Text style={[styles.muted, { color: c.danger, fontWeight: '700' }]}>{`${formatKes(breakdown.arrears)} from earlier terms`}</Text>
          )}
          {breakdown.current_due > 0.5 && (
            <Text style={[styles.muted, { fontWeight: '700' }]}>{`${formatKes(breakdown.current_due)} for this term`}</Text>
          )}
          {groups.map((g) => (
            <View key={g.key} style={{ marginTop: 10 }}>
              <Text style={[styles.txnTitle, { marginBottom: 2 }]}>{`${g.label}${g.current ? ' · this term' : ' · earlier term'}`}</Text>
              {g.rows.map((r, i) => (
                <View key={`${g.key}-${i}`} style={styles.txn}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txnTitle}>{r.item}</Text>
                    <Text style={styles.txnMeta}>{`Fee ${formatKes(r.billed)} · paid ${formatKes(r.paid)}`}</Text>
                  </View>
                  <Text style={[styles.txnAmount, { color: r.due > 0.5 ? c.danger : c.good }]}>
                    {r.due > 0.5 ? formatKes(r.due) : 'Paid'}
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      )}

      {plan && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Payment plan</Text>
          <Text style={[styles.muted, { color: ps.overdue > 0 ? c.danger : c.good, fontWeight: '700' }]}>
            {ps.overdue > 0 ? `${formatKes(ps.overdue)} overdue on your plan` : 'On track'}
          </Text>
          <Text style={styles.muted}>
            {`${formatKes(plan.total)} in ${ps.inst.length} instalments · paid ${formatKes(ps.paid)} since ${fmtDate(plan.start_date)}`}
          </Text>
          {ps.next && <Text style={styles.muted}>{`Next: ${formatKes(ps.next.amount)} by ${fmtDate(ps.next.due_date)}`}</Text>}
          {ps.inst.map((i, n) => (
            <View key={`${i.due_date}-${n}`} style={styles.txn}>
              <View style={{ flex: 1 }}>
                <Text style={styles.txnTitle}>{`Instalment ${n + 1}`}</Text>
                <Text style={styles.txnMeta}>{`Due ${fmtDate(i.due_date)}`}</Text>
              </View>
              <Text style={[styles.txnAmount, { color: c.text }]}>{formatKes(i.amount)}</Text>
            </View>
          ))}
          {!!plan.notes && <Text style={[styles.muted, { marginTop: 8 }]}>{plan.notes}</Text>}
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Documents</Text>
        {button('statement', 'file-document-outline', 'Download fee statement (PDF)', async () => {
          const d = await rpc('student_statement', { p_adm_no: admNo });
          await printHtml(statementsHtml([d]), `statement-${admNo}`);
        })}
        {invoices.map((inv) => button(`inv-${inv.id}`, 'file-download-outline',
          `Invoice ${inv.invoice_no} · ${inv.term} ${inv.academic_year} · ${formatKes(inv.total)}${inv.due_date ? ` · due ${fmtDate(inv.due_date)}` : ''}`,
          async () => {
            const d = await rpc('invoice_details', { p_id: inv.id });
            await printHtml(invoicesHtml([d]), `invoice-${inv.invoice_no}`);
          }))}
        {certs.map((cert) => button(`cert-${cert.id}`, 'certificate-outline',
          `${cert.purpose} · ${cert.cert_no}${cert.valid_until ? ` · valid to ${fmtDate(cert.valid_until)}` : ''}`,
          async () => {
            const st = await rpc('student_statement', { p_adm_no: admNo });
            await printHtml(certificatesHtml([{ ...cert, name: st.student?.name, class: st.student?.class,
              term: [cert.term, cert.academic_year].filter(Boolean).join(' ') || null }], st.school), cert.cert_no);
          }))}
        {!invoices.length && <Text style={[styles.muted, { marginTop: 8 }]}>No invoices yet. They appear here when the school bills the term.</Text>}
        <Text style={[styles.muted, { marginTop: 8 }]}>Tap a payment under Payment history to download its receipt.</Text>
      </View>
    </>
  );
}
