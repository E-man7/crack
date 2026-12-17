// Bursar's fee desk: every student's billed / paid / balance for a term,
// search and class filter, record a payment (M-PESA, bank, cash, cheque) with
// a receipt number, reprint receipts, and export the list.
//
// Built for a desk computer (web) first: a real table on wide screens, cards
// on phones.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import supabase from '../../app/supabase';
import Screen from '../layout/Screen';
import { useColors, space, radius } from '../../constants/theme';
import { type } from '../../constants/typography';
import { exportCsv, exportPdf, fetchAll, formatKes } from '../../utils/director';
import {
  Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, SkeletonList, StatTile, Title,
} from '../ui/kit';
import MpesaUnmatched from './MpesaUnmatched';
import ReceiptSheet, { printReceipt as printFinReceipt } from '../finance/ReceiptSheet';
import { rpc, todayISO } from '../finance/lib';

const METHODS = ['M-PESA', 'Bank', 'Cash', 'Cheque', 'Other'];
const ALL = '__all__';
const termKey = (f) => `${f.academic_year || '—'}|${f.term || '—'}`;
const termLabel = (key) => {
  const [y, t] = key.split('|');
  return `${t === '—' ? 'No term' : t} ${y === '—' ? '' : y}`.trim();
};

export default function FeeDesk({ canRecord = true }) {
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 900;

  const [school, setSchool] = useState(null);
  const [students, setStudents] = useState([]);
  const [fees, setFees] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [term, setTerm] = useState(null);
  const [cls, setCls] = useState(ALL);
  const [query, setQuery] = useState('');
  const [onlyOwing, setOnlyOwing] = useState(false);
  const [paying, setPaying] = useState(null); // student row being paid for
  const [receipt, setReceipt] = useState(null);
  const [openPayment, setOpenPayment] = useState(null); // fee_payments.id shown in the receipt sheet

  const load = useCallback(async () => {
    try {
      const { data: sid, error: sidErr } = await supabase.rpc('current_school_id');
      if (sidErr) throw sidErr;
      if (!sid) throw new Error('Your account is not linked to a school.');
      const [{ data: sch }, roster, feeRows, { data: pays, error: payErr }] = await Promise.all([
        supabase.from('schools').select('id, school_name').eq('id', sid).maybeSingle(),
        fetchAll(() => supabase.from('students').select('adm_no, name, class').eq('school_id', sid).order('adm_no')),
        fetchAll(() => supabase.from('fees').select('id, adm_no, total_fees, paid_fees, term, academic_year').order('id').order('adm_no')),
        supabase.from('fee_payments').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(25),
      ]);
      if (payErr) throw payErr;
      setSchool(sch || { id: sid, school_name: '' });
      setStudents(roster);
      const mine = new Set(roster.map((s) => s.adm_no));
      setFees(feeRows.filter((f) => mine.has(f.adm_no)));
      setPayments(pays || []);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load fees.');
    }
  }, []);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  const terms = useMemo(() => {
    const keys = [...new Set(fees.map(termKey))];
    return keys.sort().reverse();
  }, [fees]);

  useEffect(() => {
    if (term === null && terms.length) setTerm(terms[0]);
  }, [terms, term]);

  const classes = useMemo(() => [...new Set(students.map((s) => s.class).filter(Boolean))].sort(), [students]);

  const rows = useMemo(() => {
    const byAdm = new Map(students.map((s) => [s.adm_no, { ...s, billed: 0, paid: 0, balance: 0, hasFee: false }]));
    fees.forEach((f) => {
      if (term && term !== ALL && termKey(f) !== term) return;
      const r = byAdm.get(f.adm_no);
      if (!r) return;
      r.billed += Number(f.total_fees) || 0;
      r.paid += Number(f.paid_fees) || 0;
      r.hasFee = true;
    });
    const q = query.trim().toLowerCase();
    return [...byAdm.values()]
      .map((r) => ({ ...r, balance: r.billed - r.paid }))
      .filter((r) => cls === ALL || r.class === cls)
      .filter((r) => !q || r.name?.toLowerCase().includes(q) || r.adm_no.toLowerCase().includes(q))
      .filter((r) => !onlyOwing || r.balance > 0)
      .sort((a, b) => b.balance - a.balance || String(a.name).localeCompare(String(b.name)));
  }, [students, fees, term, cls, query, onlyOwing]);

  const totals = useMemo(() => rows.reduce((t, r) => ({
    billed: t.billed + r.billed, paid: t.paid + r.paid, balance: t.balance + Math.max(0, r.balance),
    owing: t.owing + (r.balance > 0 ? 1 : 0),
  }), { billed: 0, paid: 0, balance: 0, owing: 0 }), [rows]);

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const exportList = async (kind) => {
    const headers = ['Adm No', 'Name', 'Class', 'Billed (KES)', 'Paid (KES)', 'Balance (KES)'];
    const data = rows.map((r) => [r.adm_no, r.name, r.class, r.billed, r.paid, r.balance]);
    const label = term === ALL || !term ? 'All terms' : termLabel(term);
    try {
      if (kind === 'csv') await exportCsv(`fees-${label.replace(/\s+/g, '-')}`, headers, data);
      else {
        await exportPdf(`fees-${label.replace(/\s+/g, '-')}`, `${school?.school_name || 'School'} — Fees`, `${label} · ${new Date().toLocaleDateString()}`,
          headers, data.map((d) => [d[0], d[1], d[2], formatKes(d[3]), formatKes(d[4]), formatKes(d[5])]),
          [`Billed ${formatKes(totals.billed)} · Collected ${formatKes(totals.paid)} · Outstanding ${formatKes(totals.balance)}`]);
      }
    } catch (err) {
      setError(err.message || 'Export failed.');
    }
  };

  const printReceipt = async (p) => {
    try {
      if (!p?.id) throw new Error('Open the payment from Recent payments to print it.');
      await printFinReceipt(p.id);
    } catch (err) {
      setError(err.message || 'Could not create the receipt.');
    }
  };

  const studentByAdm = useMemo(() => new Map(students.map((s) => [s.adm_no, s])), [students]);

  if (loading) {
    return (
      <Screen bottom={false}>
        <View style={styles.content}><SkeletonList count={5} /></View>
      </Screen>
    );
  }

  return (
    <Screen bottom={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Title>Fee desk</Title>
        <Muted style={{ marginTop: 4 }}>{school?.school_name}</Muted>
        <ErrorBanner message={error} onRetry={onRefresh} style={{ marginTop: space.md }} />

        {!fees.length ? (
          <EmptyState
            icon="cash-remove"
            title="No fee records yet"
            message="Import this term's fees from the Import tab (Fees), then record payments here."
          />
        ) : (
          <>
            <View style={styles.stats}>
              <StatTile label="Billed" value={formatKes(totals.billed)} icon="file-document-outline" tone="info" />
              <StatTile label="Collected" value={formatKes(totals.paid)} icon="cash-check" tone="success" />
              <StatTile label="Outstanding" value={formatKes(totals.balance)} icon="cash-clock" tone="danger" />
              <StatTile label="Students owing" value={String(totals.owing)} icon="account-alert-outline" tone="warning" />
            </View>

            <SectionTitle>Term</SectionTitle>
            <Chips value={term} onChange={setTerm} options={[...terms.map((k) => ({ value: k, label: termLabel(k) })), { value: ALL, label: 'All terms' }]} />

            <View style={[styles.filters, wide && { flexDirection: 'row', alignItems: 'flex-start' }]}>
              <Field
                placeholder="Search name or admission number"
                value={query}
                onChangeText={setQuery}
                style={[{ flex: 1, marginBottom: space.sm }, wide && { marginRight: space.md }]}
                autoCorrect={false}
              />
              <Chips
                value={onlyOwing ? 'owing' : 'all'}
                onChange={(v) => setOnlyOwing(v === 'owing')}
                options={[{ value: 'all', label: 'Everyone' }, { value: 'owing', label: 'Owing only' }]}
              />
            </View>
            {classes.length > 1 && (
              <Chips value={cls} onChange={setCls} options={[{ value: ALL, label: 'All classes' }, ...classes]} style={{ marginTop: space.xs }} />
            )}

            <View style={styles.exportRow}>
              <Button label="Export CSV" icon="file-delimited-outline" tone="secondary" small onPress={() => exportList('csv')} style={{ marginRight: 8 }} />
              <Button label="Export PDF" icon="file-pdf-box" tone="secondary" small onPress={() => exportList('pdf')} />
            </View>

            {!rows.length ? (
              <EmptyState icon="account-search-outline" title="No students match" message="Change the search or filters." />
            ) : wide ? (
              <Card padded={false} style={{ marginTop: space.md, overflow: 'hidden' }}>
                <View style={[styles.tr, { backgroundColor: c.cardAlt, borderColor: c.border }]}>
                  {['Adm No', 'Name', 'Class', 'Billed', 'Paid', 'Balance', ''].map((h, i) => (
                    <Text key={i} style={[styles.th, type.label, { color: c.muted, flex: COL_FLEX[i] }]}>{h}</Text>
                  ))}
                </View>
                {rows.slice(0, 400).map((r) => (
                  <View key={r.adm_no} style={[styles.tr, { borderColor: c.border }]}>
                    <Text style={[styles.td, type.body, { color: c.text, flex: COL_FLEX[0] }]}>{r.adm_no}</Text>
                    <Text style={[styles.td, type.body, { color: c.text, flex: COL_FLEX[1] }]} numberOfLines={1}>{r.name}</Text>
                    <Text style={[styles.td, type.body, { color: c.text, flex: COL_FLEX[2] }]}>{r.class}</Text>
                    <Text style={[styles.td, type.body, { color: c.text, flex: COL_FLEX[3] }]}>{r.hasFee ? formatKes(r.billed) : '—'}</Text>
                    <Text style={[styles.td, type.body, { color: c.success, flex: COL_FLEX[4] }]}>{r.hasFee ? formatKes(r.paid) : '—'}</Text>
                    <Text style={[styles.td, type.bodyStrong, { color: r.balance > 0 ? c.danger : c.success, flex: COL_FLEX[5] }]}>
                      {r.hasFee ? formatKes(r.balance) : '—'}
                    </Text>
                    <View style={[styles.td, { flex: COL_FLEX[6] }]}>
                      {canRecord && r.hasFee && <Button label="Pay" small icon="cash-plus" onPress={() => setPaying(r)} />}
                    </View>
                  </View>
                ))}
              </Card>
            ) : (
              rows.slice(0, 200).map((r) => (
                <Card key={r.adm_no} style={{ marginTop: space.sm }} onPress={canRecord && r.hasFee ? () => setPaying(r) : undefined}
                  accessibilityLabel={`${r.name}, balance ${formatKes(r.balance)}${canRecord ? ', tap to record a payment' : ''}`}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={[type.bodyStrong, { color: c.text }]} numberOfLines={1}>{r.name}</Text>
                      <Muted>{r.adm_no} · {r.class}</Muted>
                    </View>
                    {r.hasFee
                      ? <Badge label={r.balance > 0 ? formatKes(r.balance) : 'Cleared'} tone={r.balance > 0 ? 'danger' : 'success'} />
                      : <Badge label="No fee row" />}
                  </View>
                </Card>
              ))
            )}
            {rows.length > (wide ? 400 : 200) && (
              <Muted style={{ marginTop: space.sm }}>Showing the first {wide ? 400 : 200}. Search or filter by class to see others.</Muted>
            )}
          </>
        )}

        {canRecord && (
          <MpesaUnmatched
            students={students}
            refreshKey={payments}
            onResolved={(res) => {
              setReceipt({ payment: { ...res, id: res.id || res.payment_id, method: 'M-PESA', paid_on: todayISO() }, student: studentByAdm.get(res.adm_no) });
              load();
            }}
          />
        )}

        <SectionTitle>Recent payments</SectionTitle>
        {!payments.length ? (
          <Muted>No payments recorded in the app yet.</Muted>
        ) : payments.map((p) => (
          <Card key={p.id} style={{ marginBottom: space.sm }}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[type.bodyStrong, { color: c.text, textDecorationLine: p.status === 'void' ? 'line-through' : 'none' }]}>
                  {formatKes(p.amount)} · {studentByAdm.get(p.adm_no)?.name || p.adm_no}
                </Text>
                <Muted>
                  {p.receipt_no} · {p.method}{p.reference ? ` ${p.reference}` : ''} · {p.paid_on}
                  {p.source === 'stk' ? ' · paid in app' : p.source === 'c2b' ? ' · paybill (auto)' : ''}
                  {p.cheque_status && p.cheque_status !== 'cleared' ? ` · cheque ${p.cheque_status}` : ''}
                </Muted>
              </View>
              {p.status === 'void' && <Badge label="Void" tone="danger" style={{ marginRight: 8 }} />}
              <Button label="Receipt" small tone="secondary" icon="receipt" onPress={() => setOpenPayment(p.id)} />
            </View>
          </Card>
        ))}
      </ScrollView>

      <PaymentModal
        student={paying}
        term={term && term !== ALL ? term : null}
        onClose={() => setPaying(null)}
        onDone={async (res) => {
          setPaying(null);
          if (res.pending) {
            setError('');
            setReceipt({ pending: res.pending, payment: res.payment, student: studentByAdm.get(res.payment.adm_no) });
          } else {
            const p = { ...res.payment, balance: res.balance };
            setReceipt({ payment: p, student: studentByAdm.get(p.adm_no) });
          }
          await load();
        }}
      />
      <ReceiptSheet paymentId={openPayment} onClose={() => setOpenPayment(null)} onChanged={load} />

      <Modal visible={!!receipt} transparent animationType="fade" onRequestClose={() => setReceipt(null)}>
        <View style={styles.backdrop}>
          <Card style={styles.sheet}>
            <Text style={[type.title, { color: c.text }]}>{receipt?.pending ? 'Sent for approval' : 'Payment recorded'}</Text>
            {receipt?.pending && (
              <InfoBanner tone="info" icon="clock-outline" style={{ marginTop: space.md }}
                message={`Back-dated payments need the Director or School Admin. Request ${receipt.pending} is waiting under Finance → Approvals; the receipt is issued when it is approved.`} />
            )}
            {receipt && !receipt.pending && (
              <>
                <Muted style={{ marginTop: 6 }}>
                  {formatKes(receipt.payment.amount)} for {receipt.student?.name || receipt.payment.adm_no}
                </Muted>
                <InfoBanner tone="success" icon="receipt" style={{ marginTop: space.md }}
                  message={`Receipt ${receipt.payment.receipt_no} · balance now ${formatKes(receipt.balance ?? receipt.payment.balance)}`} />
              </>
            )}
            <View style={[styles.exportRow, { justifyContent: 'flex-end' }]}>
              <Button label="Close" tone="secondary" onPress={() => setReceipt(null)} style={{ marginRight: 8 }} />
              {!receipt?.pending && receipt?.payment?.id && (
                <>
                  <Button label="Share / void" tone="secondary" icon="share-variant" onPress={() => { setOpenPayment(receipt.payment.id); setReceipt(null); }} style={{ marginRight: 8 }} />
                  <Button label="Print receipt" icon="printer-outline" onPress={() => printReceipt(receipt.payment)} />
                </>
              )}
            </View>
          </Card>
        </View>
      </Modal>
    </Screen>
  );
}

function PaymentModal({ student, term, onClose, onDone }) {
  const c = useColors();
  const blank = { amount: '', method: 'M-PESA', reference: '', paidOn: todayISO(), payerName: '', payerPhone: '', notes: '', chequeNo: '', chequeBank: '' };
  const [f, setF] = useState(blank);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [needsApproval, setNeedsApproval] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (student) {
      setF({ ...blank, amount: student.balance > 0 ? String(Math.round(student.balance)) : '' });
      setError(''); setNeedsApproval(''); setMore(false);
    }
  }, [student]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = Number(String(f.amount).replace(/[,\s]/g, ''));
  const validate = () => {
    if (!value || value <= 0) return 'Enter the amount paid.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.paidOn)) return 'Date must look like 2026-12-17.';
    if (f.paidOn > todayISO()) return "The date can't be in the future.";
    if (f.method === 'M-PESA' && !/^[A-Z0-9]{8,12}$/.test(f.reference.trim())) return 'Enter the 10-character M-PESA code (e.g. SLK4H7XYZ2).';
    if (f.method === 'Cheque' && !f.chequeNo.trim()) return 'Enter the cheque number.';
    return '';
  };

  const save = async () => {
    const bad = validate();
    if (bad) { setError(bad); return; }
    setSaving(true); setError(''); setNeedsApproval('');
    const [y, t] = term ? term.split('|') : [null, null];
    try {
      const data = await rpc('record_fee_payment', {
        p_adm_no: student.adm_no, p_amount: value, p_method: f.method, p_reference: f.reference.trim() || null, p_paid_on: f.paidOn,
        p_term: t && t !== '—' ? t : null, p_academic_year: y && y !== '—' ? y : null,
        p_payer_name: f.payerName.trim() || null, p_payer_phone: f.payerPhone.trim() || null, p_notes: f.notes.trim() || null,
        p_cheque_no: f.method === 'Cheque' ? f.chequeNo.trim() : null, p_cheque_bank: f.method === 'Cheque' ? f.chequeBank.trim() || null : null,
      });
      onDone({
        balance: data?.balance,
        payment: { id: data?.id, adm_no: student.adm_no, amount: value, method: f.method, reference: f.reference.trim(), paid_on: f.paidOn, receipt_no: data?.receipt_no },
      });
    } catch (e) {
      if (e.approvalRequired) setNeedsApproval(e.message); else setError(e.message);
    }
    setSaving(false);
  };

  const requestApproval = async (reason) => {
    setSaving(true); setError('');
    try {
      const r = await rpc('create_finance_request', {
        p_kind: 'backdate_payment', p_adm_no: student.adm_no, p_amount: value, p_reason: reason,
        p_payload: { paid_on: f.paidOn, method: f.method, reference: f.reference.trim() || null, payer_name: f.payerName.trim() || null,
          payer_phone: f.payerPhone.trim() || null, notes: f.notes.trim() || null,
          cheque_no: f.method === 'Cheque' ? f.chequeNo.trim() : null, cheque_bank: f.method === 'Cheque' ? f.chequeBank.trim() || null : null },
      });
      if (r?.status === 'approved') onDone({ balance: r.result?.balance, payment: { id: r.result?.id, adm_no: student.adm_no, amount: value, method: f.method, receipt_no: r.result?.receipt_no } });
      else onDone({ pending: r?.request_no, payment: { adm_no: student.adm_no, amount: value } });
    } catch (e) { setError(e.message); }
    setSaving(false);
  };
  const [reason, setReason] = useState('');

  return (
    <Modal visible={!!student} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Card style={styles.sheet}>
          <ScrollView style={{ maxHeight: 620 }} keyboardShouldPersistTaps="handled">
            <Text style={[type.title, { color: c.text }]}>Record payment</Text>
            {student && <Muted style={{ marginTop: 4 }}>{student.name} · {student.adm_no} · balance {formatKes(student.balance)}</Muted>}
            <View style={{ marginTop: space.md }}>
              <Field label="Amount (KES)" value={f.amount} onChangeText={set('amount')} keyboardType="numeric" autoFocus />
              <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Method</Text>
              <Chips value={f.method} onChange={set('method')} options={METHODS} style={{ marginBottom: space.md }} />
              {f.method === 'Cheque' ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Field label="Cheque number" value={f.chequeNo} onChangeText={set('chequeNo')} keyboardType="number-pad" style={{ flex: 1 }} />
                  <Field label="Bank" value={f.chequeBank} onChangeText={set('chequeBank')} placeholder="e.g. Equity" style={{ flex: 1 }} />
                </View>
              ) : (
                <Field
                  label={f.method === 'M-PESA' ? 'M-PESA code' : f.method === 'Bank' ? 'Bank slip / reference' : 'Reference (optional)'}
                  value={f.reference}
                  onChangeText={(v) => set('reference')(f.method === 'M-PESA' ? v.toUpperCase().replace(/\s/g, '') : v)}
                  autoCapitalize="characters" autoCorrect={false}
                  placeholder={f.method === 'M-PESA' ? 'e.g. SLK4H7XYZ2' : ''}
                />
              )}
              <Field label="Date paid" value={f.paidOn} onChangeText={set('paidOn')} placeholder="YYYY-MM-DD"
                hint={f.paidOn < todayISO() ? 'Back-dated: needs the Director or School Admin unless you are one.' : undefined} />
              <Pressable onPress={() => setMore(!more)} accessibilityRole="button">
                <Text style={[type.label, { color: c.primary, marginBottom: space.sm }]}>{more ? '− Fewer details' : '+ Payer, phone, notes'}</Text>
              </Pressable>
              {more && (
                <>
                  <Field label="Paid by (name)" value={f.payerName} onChangeText={set('payerName')} />
                  <Field label="Payer phone" value={f.payerPhone} onChangeText={set('payerPhone')} keyboardType="phone-pad" hint="Used to send the receipt and to match future M-PESA payments" />
                  <Field label="Notes" value={f.notes} onChangeText={set('notes')} />
                </>
              )}
            </View>
            {!!needsApproval && (
              <Card style={{ marginTop: space.sm, borderColor: c.warning }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{needsApproval}</Text>
                <Field label="Why is it back-dated?" value={reason} onChangeText={setReason} placeholder="e.g. Paid on Friday, cashier was away" style={{ marginTop: space.sm }} />
                <Button label="Send for approval" icon="send" onPress={() => (reason.trim().length >= 4 ? requestApproval(reason.trim()) : setError('Give a clear reason.'))} loading={saving} />
              </Card>
            )}
            <ErrorBanner message={error} />
            <View style={[styles.exportRow, { justifyContent: 'flex-end' }]}>
              <Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
              {!needsApproval && <Button label="Save payment" icon="check" onPress={save} loading={saving} />}
            </View>
          </ScrollView>
        </Card>
      </View>
    </Modal>
  );
}

const COL_FLEX = [1, 2.2, 0.8, 1.2, 1.2, 1.2, 0.9];

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: 48, width: '100%', maxWidth: 1200, alignSelf: 'center' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 },
  filters: { marginTop: space.md },
  exportRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tr: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, minHeight: 48 },
  th: { paddingHorizontal: 12, paddingVertical: 10 },
  td: { paddingHorizontal: 12, paddingVertical: 8 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: space.lg },
  sheet: { width: '100%', maxWidth: 480, borderRadius: radius.lg },
});
