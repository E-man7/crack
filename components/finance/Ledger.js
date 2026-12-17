// Every fee payment ever recorded: filter by date, method, channel, status,
// class, cashier; search by name, admission no., receipt no. or M-PESA code.
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import supabase from '../../app/supabase';
import { space } from '../../constants/theme';
import { Button, Chips, Field, StatTile } from '../ui/kit';
import { DataTable, FinPage, RangePicker, StatusBadge, initialRange, validRange } from './ui';
import { METHODS, SOURCE_LABEL, classesOf, exportTable, fmtDate, formatKes, loadRoster, rpc, useLoad } from './lib';
import { printHtml, reportHtml } from './docs';
import ReceiptSheet from './ReceiptSheet';

const ALL = 'all';

export default function Ledger({ navigation, initialQuery = '' }) {
  const [range, setRange] = useState(initialRange('month'));
  const [method, setMethod] = useState(ALL);
  const [source, setSource] = useState(ALL);
  const [status, setStatus] = useState('valid');
  const [cls, setCls] = useState(ALL);
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(null);

  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    if (!validRange(range)) return { rows: [], roster: [] };
    const sid = await rpc('current_school_id');
    const roster = await loadRoster();
    const rows = [];
    for (let from = 0; from < 10000; from += 1000) {
      let q = supabase.from('fee_payments')
        .select('id, receipt_no, adm_no, amount, method, reference, paid_on, source, status, cashier_name, payer_name, payer_phone, cheque_no, cheque_status, void_reason, created_at')
        .eq('school_id', sid).gte('paid_on', range.from).lte('paid_on', range.to)
        .order('paid_on', { ascending: false }).order('created_at', { ascending: false }).range(from, from + 999);
      if (method !== ALL) q = q.eq('method', method);
      if (source !== ALL) q = q.eq('source', source);
      if (status !== ALL) q = q.eq('status', status);
      const { data: page, error: err } = await q;
      if (err) throw err;
      rows.push(...(page || []));
      if (!page || page.length < 1000) break;
    }
    return { rows, roster };
  }, [range.from, range.to, method, source, status]);

  const byAdm = useMemo(() => new Map((data?.roster || []).map((s) => [s.adm_no, s])), [data]);
  const classes = useMemo(() => classesOf(data?.roster || []), [data]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.rows || []).map((r) => ({ ...r, name: byAdm.get(r.adm_no)?.name || '', class: byAdm.get(r.adm_no)?.class || '' }))
      .filter((r) => cls === ALL || r.class === cls)
      .filter((r) => !q || [r.adm_no, r.name, r.receipt_no, r.reference, r.payer_name, r.payer_phone, r.cashier_name]
        .some((v) => String(v || '').toLowerCase().includes(q)));
  }, [data, byAdm, cls, query]);

  const totals = useMemo(() => {
    const valid = rows.filter((r) => r.status === 'valid');
    const sum = (m) => valid.filter((r) => !m || r.method === m).reduce((s, r) => s + Number(r.amount), 0);
    return { total: sum(), count: valid.length, mpesa: sum('M-PESA'), cash: sum('Cash'), bank: sum('Bank') + sum('Cheque') };
  }, [rows]);

  const columns = [
    { key: 'receipt_no', label: 'Receipt', flex: 1.1 },
    { key: 'paid_on', label: 'Date', render: (r) => fmtDate(r.paid_on) },
    { key: 'name', label: 'Student', flex: 1.6, render: (r) => `${r.name || '—'} · ${r.adm_no}` },
    { key: 'class', label: 'Class', flex: 0.6 },
    { key: 'method', label: 'Method', render: (r) => `${r.method}${r.reference ? ` ${r.reference}` : ''}`, flex: 1.3 },
    { key: 'source', label: 'Channel', render: (r) => SOURCE_LABEL[r.source] || r.source, hideOnCard: true },
    { key: 'cashier_name', label: 'By', hideOnCard: true },
    { key: 'amount', label: 'Amount', money: true, align: 'right' },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.cheque_status === 'bounced' ? 'bounced' : r.status} />, flex: 0.8 },
  ];
  const exportRows = () => rows.map((r) => [r.receipt_no, r.paid_on, r.adm_no, r.name, r.class, r.method, r.reference || '',
    SOURCE_LABEL[r.source] || r.source, r.payer_name || '', r.cashier_name || '', Number(r.amount), r.status, r.void_reason || '']);
  const HEAD = ['Receipt', 'Date', 'Adm No', 'Name', 'Class', 'Method', 'Reference', 'Channel', 'Payer', 'Cashier', 'Amount', 'Status', 'Void reason'];

  return (
    <FinPage
      title="Transactions"
      subtitle="Every fee payment, with who recorded it and where it came from."
      refreshing={refreshing}
      onRefresh={refresh}
      error={error}
      actions={(
        <>
          {navigation && <Button label="Record payment" icon="cash-plus" small onPress={() => navigation.navigate('FinFeeDesk')} />}
          <Button label="Export CSV" icon="file-delimited-outline" small tone="secondary" onPress={() => exportTable(`transactions-${range.from}-${range.to}`, HEAD, exportRows())} />
          <Button label="PDF" icon="file-pdf-box" small tone="secondary"
            onPress={() => printHtml(reportHtml({ title: 'Fee transactions', subtitle: `${fmtDate(range.from)} – ${fmtDate(range.to)} · ${totals.count} receipts · ${formatKes(totals.total)}`,
              columns: HEAD.slice(0, 12), rows: exportRows().map((r) => r.slice(0, 12)) }), 'transactions')} />
        </>
      )}
    >
      <View style={{ marginTop: space.md }}>
        <RangePicker value={range} onChange={setRange} />
        <Field placeholder="Search name, adm no, receipt, M-PESA code, phone, cashier" value={query} onChangeText={setQuery}
          autoCorrect={false} style={{ marginTop: space.sm }} />
        <Chips value={method} onChange={setMethod} options={[{ value: ALL, label: 'All methods' }, ...METHODS]} />
        <Chips value={source} onChange={setSource} style={{ marginTop: 6 }}
          options={[{ value: ALL, label: 'All channels' }, { value: 'desk', label: 'Fee desk' }, { value: 'stk', label: 'Paid in app' }, { value: 'c2b', label: 'Paybill (auto)' }]} />
        <Chips value={status} onChange={setStatus} style={{ marginTop: 6 }}
          options={[{ value: 'valid', label: 'Valid' }, { value: 'void', label: 'Voided' }, { value: ALL, label: 'All' }]} />
        {classes.length > 1 && <Chips value={cls} onChange={setCls} style={{ marginTop: 6 }} options={[{ value: ALL, label: 'All classes' }, ...classes]} />}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Total" value={formatKes(totals.total)} icon="cash-multiple" tone="primary" />
        <StatTile label="Receipts" value={String(totals.count)} icon="receipt" tone="info" />
        <StatTile label="M-PESA" value={formatKes(totals.mpesa)} icon="cellphone" tone="success" />
        <StatTile label="Cash" value={formatKes(totals.cash)} icon="cash" tone="warning" />
        <StatTile label="Bank & cheque" value={formatKes(totals.bank)} icon="bank" tone="info" />
      </View>

      {loading ? null : (
        <DataTable columns={columns} rows={rows} onRowPress={(r) => setOpen(r.id)}
          empty={{ title: 'No payments', message: 'Nothing matches these filters.' }} />
      )}
      <ReceiptSheet paymentId={open} onClose={() => setOpen(null)} onChanged={reload} />
    </FinPage>
  );
}
