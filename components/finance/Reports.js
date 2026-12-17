// Finance reports: collections, channels, cashiers, fee items, classes,
// discounts, adjustments, voids, other income, expenses, income vs
// expenditure, the general-ledger journal (QuickBooks / Sage / Excel export)
// and the Board of Management term summary.
import React, { useMemo, useState } from 'react';
import { Text } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, RangePicker, Toolbar, initialRange, validRange } from './ui';
import { exportTable, fmtDate, formatKes, isPlainNumberColumn, loadSchoolDoc, loadTerms, rpc, useLoad } from './lib';
import { printHtml, reportHtml } from './docs';
import { TermPicker } from './Billing';

const REPORTS = [
  { group: 'Money in', items: [
    { kind: 'collections_daily', label: 'Daily collections', icon: 'calendar-today' },
    { kind: 'by_method', label: 'By payment method', icon: 'credit-card-outline' },
    { kind: 'by_source', label: 'By channel', icon: 'swap-horizontal' },
    { kind: 'by_cashier', label: 'By cashier', icon: 'account-cash-outline' },
    { kind: 'by_item', label: 'By fee item', icon: 'format-list-bulleted' },
    { kind: 'by_class', label: 'By class', icon: 'google-classroom' },
    { kind: 'other_income', label: 'Other income', icon: 'cash-plus' },
  ] },
  { group: 'Control', items: [
    { kind: 'discounts', label: 'Discounts & waivers', icon: 'tag-outline' },
    { kind: 'adjustments', label: 'Refunds & transfers', icon: 'cash-refund' },
    { kind: 'voids', label: 'Voided receipts', icon: 'cancel' },
  ] },
  { group: 'Money out & books', items: [
    { kind: 'expenses_by_category', label: 'Expenses by category', icon: 'receipt' },
    { kind: 'income_vs_expense', label: 'Income & expenditure', icon: 'scale-balance' },
    { kind: 'general_ledger', label: 'Ledger journal (accounting)', icon: 'book-open-variant' },
    { kind: 'term_summary', label: 'Term summary (BoM)', icon: 'file-chart-outline' },
  ] },
];
const ALL = REPORTS.flatMap((g) => g.items);

const cellText = (v, label) => {
  if (v == null) return '';
  if (typeof v === 'number') return isPlainNumberColumn(label) ? String(v) : formatKes(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return fmtDate(v);
  return String(v);
};

export default function Reports() {
  const [kind, setKind] = useState('collections_daily');
  const [range, setRange] = useState(initialRange('month'));
  const [term, setTerm] = useState({ year: '', term: '' });
  const ok = validRange(range);
  const meta = ALL.find((r) => r.kind === kind);
  const { data: terms } = useLoad(async () => (await loadTerms()).terms, []);

  const { data, error, loading, refreshing, refresh } = useLoad(async () => {
    if (!ok) return null;
    return rpc('finance_report', { p_kind: kind, p_from: range.from, p_to: range.to,
      p_params: kind === 'term_summary' || kind === 'by_class' ? { academic_year: term.year || null, term: term.term || null } : {} });
  }, [kind, range.from, range.to, ok, term.year, term.term]);

  return (
    <FinPage title="Reports" subtitle="Every report prints to PDF and exports to Excel (CSV)." refreshing={refreshing} onRefresh={refresh} error={error}>
      {REPORTS.map((g) => (
        <LabeledChips key={g.group} label={g.group} value={kind} onChange={setKind} options={g.items.map((r) => ({ value: r.kind, label: r.label, icon: r.icon }))} />
      ))}
      <RangePicker value={range} onChange={setRange} />
      {(kind === 'term_summary' || kind === 'by_class') && (
        <>
          <Muted style={{ marginTop: space.sm, marginBottom: 6 }}>Term for billed / paid figures (blank = current term)</Muted>
          <TermPicker value={term} onChange={setTerm} terms={terms} />
        </>
      )}
      {!ok && <InfoBanner tone="warning" message="Choose a valid date range." style={{ marginTop: space.sm }} />}
      {loading && ok ? <Muted style={{ marginTop: space.md }}>Loading…</Muted>
        : data && (kind === 'term_summary' ? <TermSummary d={data} range={range} /> : <TableReport d={data} meta={meta} range={range} />)}
    </FinPage>
  );
}

function TableReport({ d, meta, range }) {
  const cols = d.columns || [];
  const rows = d.rows || [];
  const totals = useMemo(() => {
    if (!rows.length) return null;
    const t = cols.map((col, i) => (i === 0 ? 'Total' : rows.every((r) => typeof r[i] === 'number' || r[i] == null) && !/%/.test(col)
      ? rows.reduce((a, r) => a + Number(r[i] || 0), 0) : ''));
    return t.some((x) => typeof x === 'number') ? t : null;
  }, [cols, rows]);
  const tableRows = rows.map((r, i) => ({ __k: i, ...Object.fromEntries(r.map((v, j) => [`c${j}`, v])) }));
  const tableCols = cols.map((label, j) => ({
    key: `c${j}`, label, flex: /description|reason|name|account|detail/i.test(label) ? 2 : 1,
    align: rows.some((r) => typeof r[j] === 'number') ? 'right' : 'left',
    render: (row) => cellText(row[`c${j}`], label),
  }));
  const subtitle = `${fmtDate(range.from)} – ${fmtDate(range.to)}`;
  const pdf = async () => {
    const school = await loadSchoolDoc();
    const fmt = (r) => r.map((v, j) => (typeof v === 'number' && isPlainNumberColumn(cols[j]) ? String(v) : (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDate(v) : v ?? '')));
    await printHtml(reportHtml({ title: d.title, subtitle, school, columns: cols, rows: rows.map(fmt), totals: totals ? fmt(totals) : null }), meta.kind);
  };
  const csv = () => exportTable(`${meta.kind}-${range.from}-${range.to}`, cols, totals ? [...rows, totals] : rows);
  // Journal imports: QuickBooks Online (Journal Entry import) and Sage (Journals CSV).
  const quickbooks = () => {
    const out = rows.map((r) => [r[1], r[0], r[2], r[4] || '', r[5] || '', r[3]]);
    return exportTable(`quickbooks-journal-${range.from}`, ['JournalNo', 'JournalDate', 'AccountName', 'Debits', 'Credits', 'Description'], out);
  };
  const sage = () => {
    const out = rows.map((r) => [r[0], r[1], r[2], r[3], Number(r[4] || 0) - Number(r[5] || 0)]);
    return exportTable(`sage-journal-${range.from}`, ['Date', 'Reference', 'Account', 'Details', 'Net (Dr +, Cr -)'], out);
  };
  const dr = meta.kind === 'general_ledger' ? rows.reduce((a, r) => a + Number(r[4] || 0), 0) : 0;
  const cr = meta.kind === 'general_ledger' ? rows.reduce((a, r) => a + Number(r[5] || 0), 0) : 0;
  return (
    <>
      <SectionTitle>{d.title} · {subtitle}</SectionTitle>
      <Toolbar style={{ marginTop: 0 }}>
        <Button label="PDF" icon="file-pdf-box" small onPress={pdf} disabled={!rows.length} />
        <Button label="Excel (CSV)" icon="file-delimited-outline" small tone="secondary" onPress={csv} disabled={!rows.length} />
        {meta.kind === 'general_ledger' && <Button label="QuickBooks" icon="export" small tone="secondary" onPress={quickbooks} disabled={!rows.length} />}
        {meta.kind === 'general_ledger' && <Button label="Sage" icon="export" small tone="secondary" onPress={sage} disabled={!rows.length} />}
      </Toolbar>
      {meta.kind === 'general_ledger' && rows.length > 0 && (
        <InfoBanner tone={Math.abs(dr - cr) < 1 ? 'success' : 'warning'} style={{ marginTop: space.sm }}
          message={`Debits ${formatKes(dr)} · Credits ${formatKes(cr)} — ${Math.abs(dr - cr) < 1 ? 'balanced' : 'not balanced (check refunds or deposits in the period)'}`} />
      )}
      <DataTable keyField="__k" rows={tableRows} columns={tableCols} empty={{ title: 'Nothing in this period' }} limit={1000} />
      {totals && (
        <Card style={{ marginTop: space.sm }}>
          {cols.map((col, j) => (typeof totals[j] === 'number' ? <KV key={col} label={`Total ${col.toLowerCase()}`} value={cellText(totals[j], col)} strong /> : null))}
        </Card>
      )}
    </>
  );
}

function TermSummary({ d, range }) {
  const c = useColors();
  const rate = Number(d.billed) > 0 ? Math.round((Number(d.paid) * 1000) / Number(d.billed)) / 10 : 0;
  const surplus = Number(d.collected) + Number(d.other_income) - Number(d.expenses);
  const kpis = [
    { label: 'Students', value: String(d.students) },
    { label: `Billed ${d.term || ''} ${d.academic_year || ''}`, value: formatKes(d.billed) },
    { label: 'Paid toward the term', value: `${formatKes(d.paid)} (${rate}%)` },
    { label: 'Collected in period', value: formatKes(d.collected) },
    { label: 'Other income', value: formatKes(d.other_income) },
    { label: 'Sponsors / bursaries', value: formatKes(d.sponsor_income) },
    { label: 'Expenses paid', value: formatKes(d.expenses) },
    { label: 'Surplus / deficit', value: formatKes(surplus) },
    { label: 'Discounts & waivers', value: formatKes(d.discounts) },
    { label: 'Outstanding (all terms)', value: formatKes(d.outstanding_all) },
    { label: 'Students owing', value: String(d.defaulters) },
  ];
  const a = d.aging || {};
  const pdf = async () => {
    const school = await loadSchoolDoc();
    const n = (rows, plainIdx = []) => (rows || []).map((r) => r.map((v, j) => (plainIdx.includes(j) ? String(v ?? '') : v)));
    await printHtml(reportHtml({
      title: 'Term finance summary', subtitle: `${d.term || ''} ${d.academic_year || ''} · ${fmtDate(range.from)} – ${fmtDate(range.to)}`, school, kpis,
      sections: [
        { title: 'Collections by method', columns: ['Method', 'Receipts', 'Total', 'Share %'], rows: n(d.by_method, [1, 3]) },
        { title: 'Collections by fee item', columns: ['Fee item', 'Amount', 'Share %'], rows: n(d.by_item, [2]) },
        { title: 'Fees by class', columns: ['Class', 'Students', 'Billed', 'Paid', 'Balance', 'Collected in period', 'Rate %'], rows: n(d.by_class, [1, 6]) },
        { title: 'Expenses by category', columns: ['Category', 'Vouchers', 'Paid', 'Approved, not paid'], rows: n(d.expenses_by_category, [1]) },
        { title: 'Debt age', columns: ['Not yet due', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days', 'Total'],
          rows: [[+a.current || 0, +a.d30 || 0, +a.d60 || 0, +a.d90 || 0, +a.d90p || 0, +a.total || 0]] },
      ],
    }), `term-summary-${d.term || ''}-${d.academic_year || ''}`);
  };
  return (
    <>
      <SectionTitle>Term summary · {d.term} {d.academic_year}</SectionTitle>
      <Toolbar style={{ marginTop: 0 }}><Button label="Board report PDF" icon="file-pdf-box" small onPress={pdf} /></Toolbar>
      <Card style={{ marginTop: space.sm }}>
        {kpis.map((k) => <KV key={k.label} label={k.label} value={k.value} strong={/Surplus|Outstanding/.test(k.label)} />)}
      </Card>
      <Text style={[type.caption, { color: surplus < 0 ? c.danger : c.success, marginTop: 6 }]}>
        {surplus < 0 ? 'Spending exceeded money in during this period.' : 'Money in exceeded spending during this period.'}
      </Text>
      <SectionTitle>By class</SectionTitle>
      <DataTable keyField="0" rows={(d.by_class || []).map((r) => ({ 0: r[0], 1: r[1], 2: r[2], 3: r[3], 4: r[4], 6: r[6] }))} columns={[
        { key: '0', label: 'Class' }, { key: '1', label: 'Students', align: 'right' },
        { key: '2', label: 'Billed', money: true, align: 'right' }, { key: '3', label: 'Paid', money: true, align: 'right' },
        { key: '4', label: 'Balance', money: true, align: 'right' }, { key: '6', label: 'Rate', align: 'right', render: (r) => `${r[6] ?? 0}%` },
      ]} />
    </>
  );
}
