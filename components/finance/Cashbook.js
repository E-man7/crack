// Daily cashbook and end-of-day close: count the cash, compare with what was
// recorded, explain any difference, lock the day.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, RangePicker, ReasonPrompt, Sheet, StatusBadge, initialRange, validRange } from './ui';
import { exportTable, fmtDate, fmtDateTime, formatKes, num, rpc, todayISO, useFinancePerms, useLoad } from './lib';
import { printHtml, reportHtml } from './docs';
import ReceiptSheet from './ReceiptSheet';

function DaySheet({ day, onClose, onChanged }) {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reopen, setReopen] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const { data: s, error, reload } = useLoad(() => (day ? rpc('cash_day_summary', { p_day: day }) : null), [day]);

  const variance = counted === '' || !s ? null : num(counted) - Number(s.expected_cash);
  const close = async () => {
    setBusy(true); setErr('');
    try {
      await rpc('close_cash_day', { p_day: day, p_counted: num(counted), p_notes: notes || null });
      await reload(); onChanged?.();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const printZ = () => printHtml(reportHtml({
    title: `Day summary ${fmtDate(day)}`,
    subtitle: s.closed ? `Closed by ${s.closed.closed_by_name} · ${fmtDateTime(s.closed.closed_at)}` : 'Not closed',
    kpis: [
      { label: 'Cash received', value: formatKes(s.cash_in) }, { label: 'Cash paid out', value: formatKes(s.cash_out) },
      { label: 'Cash banked', value: formatKes(s.cash_banked) }, { label: 'Expected in drawer', value: formatKes(s.expected_cash) },
      ...(s.closed ? [{ label: 'Counted', value: formatKes(s.closed.counted_cash) }, { label: 'Variance', value: formatKes(s.closed.variance) }] : []),
    ],
    columns: ['Receipt', 'Adm No', 'Name', 'Method', 'Reference', 'Cashier', 'Amount', 'Status'],
    rows: (s.payments || []).map((p) => [p.receipt_no, p.adm_no, p.name || '', p.method, p.reference || '', p.cashier || '', Number(p.amount), p.status]),
    sections: [{ title: 'By cashier', columns: ['Cashier', 'Receipts', 'Total'], rows: (s.fees_by_cashier || []).map((x) => [x.cashier, String(x.count), Number(x.total)]) }],
  }), `day-${day}`);

  return (
    <Sheet visible={!!day} title={`Day: ${fmtDate(day)}`} onClose={onClose} maxWidth={680}
      footer={s && <Button label="Print day summary" icon="printer-outline" small tone="secondary" onPress={printZ} />}>
      <ErrorBanner message={error} />
      {s && (
        <>
          <Text style={[type.label, { color: c.text }]}>Fees received</Text>
          {Object.entries(s.fees_by_method || {}).map(([m, v]) => <KV key={m} label={m} value={formatKes(v)} />)}
          {!Object.keys(s.fees_by_method || {}).length && <Muted>No fee payments.</Muted>}
          {Object.keys(s.other_by_method || {}).length > 0 && <Text style={[type.label, { color: c.text, marginTop: 8 }]}>Other income</Text>}
          {Object.entries(s.other_by_method || {}).map(([m, v]) => <KV key={m} label={m} value={formatKes(v)} />)}
          {Object.keys(s.expenses_by_method || {}).length > 0 && <Text style={[type.label, { color: c.text, marginTop: 8 }]}>Paid out</Text>}
          {Object.entries(s.expenses_by_method || {}).map(([m, v]) => <KV key={m} label={m} value={formatKes(v)} />)}

          <Card style={{ marginTop: space.md }}>
            <KV label="Cash received" value={formatKes(s.cash_in)} />
            <KV label="Cash paid out (expenses, petty top-ups)" value={`-${formatKes(s.cash_out)}`} />
            <KV label="Cash banked" value={`-${formatKes(s.cash_banked)}`} />
            <KV label="Expected cash in the drawer" value={formatKes(s.expected_cash)} strong />
          </Card>

          {s.closed ? (
            <InfoBanner tone={Math.abs(Number(s.closed.variance)) < 1 ? 'success' : 'warning'} icon="lock-check" style={{ marginTop: space.md }}
              message={`Closed by ${s.closed.closed_by_name} ${fmtDateTime(s.closed.closed_at)}. Counted ${formatKes(s.closed.counted_cash)}, ${Math.abs(Number(s.closed.variance)) < 1 ? 'balanced' : `${Number(s.closed.variance) < 0 ? 'short' : 'over'} by ${formatKes(Math.abs(s.closed.variance))}`}.${s.closed.notes ? ` Note: ${s.closed.notes}` : ''}`} />
          ) : (
            <View style={{ marginTop: space.md }}>
              <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Close the day</Text>
              <Field label="Cash counted in the drawer (KES)" value={counted} onChangeText={setCounted} keyboardType="numeric" />
              {variance != null && Number.isFinite(variance) && (
                <InfoBanner tone={Math.abs(variance) < 1 ? 'success' : 'warning'} style={{ marginBottom: space.sm }}
                  message={Math.abs(variance) < 1 ? 'Cash balances.' : `Cash is ${variance < 0 ? 'SHORT' : 'OVER'} by ${formatKes(Math.abs(variance))}. Explain below.`} />
              )}
              <Field label="Notes" value={notes} onChangeText={setNotes} multiline placeholder="Explain any difference" />
              <ErrorBanner message={err} />
              <Button label="Close day" icon="lock" onPress={close} loading={busy} disabled={counted === '' || day > todayISO()} />
              <Muted style={{ marginTop: 6 }}>Once closed, payments can't be added or voided for this day without the Director.</Muted>
            </View>
          )}
          {s.closed && perms.is_director && (
            <Button label="Reopen day" icon="lock-open-variant-outline" small tone="secondary" style={{ marginTop: space.sm, alignSelf: 'flex-start' }} onPress={() => setReopen(true)} />
          )}

          <SectionTitle>Receipts ({(s.payments || []).length})</SectionTitle>
          {(s.payments || []).map((p) => (
            <Card key={p.id} style={{ marginBottom: 6 }} onPress={() => setReceipt(p.id)}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{p.name || p.adm_no}</Text>
                  <Muted>{p.receipt_no} · {p.method}{p.reference ? ` ${p.reference}` : ''} · {p.cashier || ''}</Muted>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(p.amount)}</Text>
                  {p.status !== 'valid' && <StatusBadge status={p.status} />}
                </View>
              </View>
            </Card>
          ))}
        </>
      )}
      <ReasonPrompt visible={reopen} title="Reopen this day?" message="Payments can be added or voided again. This is recorded in the audit log."
        confirmLabel="Reopen" onClose={() => setReopen(false)}
        onSubmit={async (reason) => { await rpc('reopen_cash_day', { p_day: day, p_reason: reason }); await reload(); onChanged?.(); }} />
      <ReceiptSheet paymentId={receipt} onClose={() => setReceipt(null)} onChanged={reload} />
    </Sheet>
  );
}

export default function Cashbook({ initialDay }) {
  const [range, setRange] = useState(initialRange('month'));
  const [day, setDay] = useState(initialDay || null);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(
    () => (validRange(range) ? rpc('cashbook', { p_from: range.from, p_to: range.to }) : []), [range.from, range.to]);
  const rows = data || [];
  const sum = (k) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);
  const HEAD = ['Date', 'Receipts', 'M-PESA', 'Cash', 'Bank', 'Cheque', 'Other', 'Fees total', 'Other income', 'Expenses', 'Closed', 'Variance'];
  const exportRows = rows.map((r) => [r.day, r.fees_count, r.mpesa, r.cash, r.bank, r.cheque, r.other, r.fees, r.other_income, r.expenses, r.closed ? `Yes (${r.closed_by})` : 'No', r.variance ?? '']);

  return (
    <FinPage title="Cashbook" subtitle="Money in and out each day. Tap a day to see receipts or close it." refreshing={refreshing}
      onRefresh={refresh} error={error}
      actions={(
        <>
          <Button label="Close today" icon="lock" small onPress={() => setDay(todayISO())} />
          <Button label="Export CSV" icon="file-delimited-outline" small tone="secondary" onPress={() => exportTable(`cashbook-${range.from}-${range.to}`, HEAD, exportRows)} />
          <Button label="PDF" icon="file-pdf-box" small tone="secondary" onPress={() => printHtml(reportHtml({ title: 'Cashbook', subtitle: `${fmtDate(range.from)} – ${fmtDate(range.to)}`, columns: HEAD, rows: exportRows }), 'cashbook')} />
        </>
      )}>
      <RangePicker value={range} onChange={setRange} style={{ marginTop: space.md }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Fees" value={formatKes(sum('fees'))} icon="cash-multiple" tone="primary" />
        <StatTile label="Other income" value={formatKes(sum('other_income'))} icon="cash-plus" tone="info" />
        <StatTile label="Expenses" value={formatKes(sum('expenses'))} icon="cart-outline" tone="warning" />
        <StatTile label="Days not closed" value={String(rows.filter((r) => !r.closed && Number(r.fees_count) > 0).length)} icon="lock-open-outline" tone="danger" />
      </View>
      {!loading && (
        <DataTable keyField="day" rows={rows.filter((r) => Number(r.fees) || Number(r.other_income) || Number(r.expenses) || r.closed)}
          onRowPress={(r) => setDay(r.day)}
          empty={{ title: 'No money recorded', message: 'Nothing was received or paid out in this period.' }}
          columns={[
            { key: 'day', label: 'Date', render: (r) => fmtDate(r.day) },
            { key: 'fees_count', label: 'Receipts', align: 'right', flex: 0.6 },
            { key: 'mpesa', label: 'M-PESA', money: true, align: 'right' },
            { key: 'cash', label: 'Cash', money: true, align: 'right' },
            { key: 'bank', label: 'Bank + chq', align: 'right', render: (r) => formatKes(Number(r.bank) + Number(r.cheque)) },
            { key: 'fees', label: 'Fees total', money: true, align: 'right' },
            { key: 'other_income', label: 'Other in', money: true, align: 'right', hideOnCard: true },
            { key: 'expenses', label: 'Paid out', money: true, align: 'right' },
            { key: 'closed', label: 'Closed', render: (r) => <StatusBadge status={r.closed ? (Math.abs(Number(r.variance)) < 1 ? 'confirmed' : 'mismatch') : (Number(r.fees_count) ? 'pending' : 'ignored')} label={r.closed ? (Math.abs(Number(r.variance)) < 1 ? 'Closed' : `Var ${formatKes(r.variance)}`) : 'Open'} /> },
          ]} />
      )}
      <DaySheet day={day} onClose={() => setDay(null)} onChanged={reload} />
    </FinPage>
  );
}
