// Statement reconciliation: import an M-PESA paybill statement or a bank
// statement (CSV), match every money-in line to receipts, then post or
// dismiss what's left. Also lists receipts the statement doesn't show.
import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, EmptyState, ErrorBanner, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StatusBadge, StudentPicker, Toolbar } from './ui';
import { exportTable, fmtDate, fmtDateTime, formatKes, num, rpc, useFinancePerms, useLoad } from './lib';
import { parseCsvRows, pickCsvFile } from '../admin/importSpecs';

const FIELDS = [
  { key: 'date', label: 'Date', guess: /completion time|trans(action)? date|value date|posting date|^date|initiation time/i },
  { key: 'reference', label: 'Reference / receipt', guess: /receipt no|reference|ref\b|cheque|transaction id|trans id/i },
  { key: 'amount', label: 'Money in', guess: /paid in|credit|deposit|amount in|money in|^amount$/i },
  { key: 'details', label: 'Details', guess: /details|description|narration|particulars/i },
  { key: 'payer', label: 'Payer', guess: /other party|payer|customer|name/i },
  { key: 'account', label: 'Account no.', guess: /a\/c no|account no|bill ?ref|acc(ount)? ?ref/i },
  { key: 'status', label: 'Status (optional)', guess: /transaction status|^status$/i },
];
const STATUS_LABEL = { matched: 'Matched', missing: 'Not in system', mismatch: 'Amount differs', posted: 'Posted', ignored: 'Ignored', not_income: 'Not fee income' };

const hms = (t) => {
  if (!t) return '12:00:00';
  const [h, m, sec = '00'] = t.split(':');
  return `${h.padStart(2, '0')}:${m}:${sec}`;
};
function toISO(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T${hms(m[4])}+03:00`;
  // Kenyan statements write day first: 01/12/2026 or 01-12-2026 10:22:33.
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${hms(m[4])}+03:00`;
  }
  const mon = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{2,4})/);
  if (mon) {
    const i = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(mon[2].toLowerCase()) / 3 + 1;
    if (i > 0) return `${mon[3].length === 2 ? `20${mon[3]}` : mon[3]}-${String(i).padStart(2, '0')}-${mon[1].padStart(2, '0')}T12:00:00+03:00`;
  }
  return null;
}
const money = (v) => num(String(v || '').replace(/[^\d.-]/g, ''));

/** Find the header row (statements often start with a few lines of account info). */
function findHeader(rows) {
  let best = 0; let score = -1;
  rows.slice(0, 25).forEach((r, i) => {
    const sc = FIELDS.reduce((a, f) => a + (r.some((h) => f.guess.test(String(h).trim())) ? 1 : 0), 0);
    if (sc > score) { score = sc; best = i; }
  });
  return best;
}

export default function Reconcile() {
  const perms = useFinancePerms() || {};
  const [open, setOpen] = useState(null);
  const [importing, setImporting] = useState(false);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('statement_imports').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(50);
    if (e) throw e;
    return rows || [];
  }, []);
  if (open) return <ImportDetails id={open} onBack={() => { setOpen(null); reload(); }} canManage={perms.can_manage} />;
  return (
    <FinPage title="Reconcile statements" subtitle="Import an M-PESA or bank statement (CSV) to prove every shilling is receipted."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={perms.can_manage ? <Button label="Import statement" icon="file-upload-outline" small onPress={() => setImporting(true)} /> : null}>
      {!perms.can_manage && <InfoBanner message="The Bursar, School Admin or Director imports statements. You can view the results." style={{ marginTop: space.md }} />}
      <SectionTitle>Past imports</SectionTitle>
      {!(data || []).length && <EmptyState icon="file-compare" title="No statements imported yet"
        message="M-PESA: org portal → Statements → export CSV. Bank: download the statement as CSV (or open it in Excel and Save As CSV)." />}
      <DataTable rows={data || []} onRowPress={(r) => setOpen(r.id)} empty={null} columns={[
        { key: 'kind', label: 'Type', render: (r) => (r.kind === 'mpesa' ? 'M-PESA' : 'Bank') },
        { key: 'file_name', label: 'File', flex: 2 },
        { key: 'period', label: 'Period', render: (r) => `${fmtDate(r.period_from)} – ${fmtDate(r.period_to)}` },
        { key: 'line_count', label: 'Lines', align: 'right' },
        { key: 'matched', label: 'Matched', align: 'right' },
        { key: 'missing_in_system', label: 'Not in system', align: 'right' },
        { key: 'amount_mismatch', label: 'Differ', align: 'right' },
        { key: 'missing_in_statement', label: 'Not on statement', align: 'right' },
        { key: 'created_at', label: 'Imported', render: (r) => fmtDateTime(r.created_at), hideOnCard: true },
      ]} />
      <ImportSheet visible={importing} onClose={() => setImporting(false)} onDone={(id) => { setImporting(false); reload(); setOpen(id); }} />
    </FinPage>
  );
}

function ImportSheet({ visible, onClose, onDone }) {
  const c = useColors();
  const [kind, setKind] = useState('mpesa');
  const [file, setFile] = useState(null);
  const [map, setMap] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const pick = async () => {
    setErr('');
    try {
      const f = await pickCsvFile();
      if (!f) return;
      const rows = parseCsvRows(f.text);
      const h = findHeader(rows);
      const headers = rows[h].map((x) => String(x).trim());
      const guess = {};
      FIELDS.forEach((fd) => {
        const i = headers.findIndex((x, j) => fd.guess.test(x) && !Object.values(guess).includes(j));
        if (i >= 0) guess[fd.key] = i;
      });
      setFile({ name: f.name, headers, body: rows.slice(h + 1) });
      setMap(guess);
    } catch (e) { setErr(e.message); }
  };

  const lines = useMemo(() => {
    if (!file || map.amount == null) return [];
    return file.body.map((r) => ({
      date: map.date != null ? toISO(r[map.date]) : null,
      reference: map.reference != null ? String(r[map.reference] || '').trim() : '',
      amount: money(r[map.amount]),
      details: map.details != null ? String(r[map.details] || '').trim() : '',
      payer: map.payer != null ? String(r[map.payer] || '').trim() : '',
      account: map.account != null ? String(r[map.account] || '').trim() : '',
      status: map.status != null ? String(r[map.status] || '').trim() : '',
    })).filter((l) => l.amount > 0 && (!l.status || /complete|success/i.test(l.status)));
  }, [file, map]);
  const undated = lines.filter((l) => !l.date).length;

  const run = async () => {
    setErr('');
    if (!lines.length) { setErr('No money-in lines found. Check the "Money in" column.'); return; }
    if (undated) { setErr(`${undated} lines have a date we can't read. Check the "Date" column.`); return; }
    setBusy(true);
    try {
      const res = await rpc('reconcile_statement', { p_kind: kind, p_file_name: file.name, p_lines: lines.map(({ status, ...l }) => l) });
      setFile(null); setMap({});
      onDone(res.id);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Sheet visible={visible} title="Import a statement" onClose={onClose} maxWidth={680}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
        <Button label={`Reconcile ${lines.length} lines`} onPress={run} loading={busy} disabled={!lines.length} /></>}>
      <LabeledChips label="Statement" value={kind} onChange={setKind} options={[{ value: 'mpesa', label: 'M-PESA paybill' }, { value: 'bank', label: 'Bank' }]} />
      <Muted style={{ marginBottom: space.sm }}>{kind === 'mpesa'
        ? 'M-PESA org portal → Org. Statement → choose dates → Export (CSV). Lines are matched by receipt number.'
        : 'Download the account statement as CSV. Lines are matched by reference, cheque number, or same amount within 3 days.'}</Muted>
      <Button label={file ? `Change file (${file.name})` : 'Choose CSV file'} icon="file-delimited-outline" tone="secondary" onPress={pick} />
      {file && (
        <>
          <SectionTitle>Columns</SectionTitle>
          {FIELDS.map((f) => (
            <LabeledChips key={f.key} label={f.label} value={map[f.key] ?? -1}
              onChange={(i) => setMap({ ...map, [f.key]: i === -1 ? undefined : i })}
              options={[{ value: -1, label: '—' }, ...file.headers.map((h, i) => ({ value: i, label: h || `Column ${i + 1}` }))]} />
          ))}
          <Card style={{ marginTop: space.sm }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{lines.length} money-in lines · {formatKes(lines.reduce((a, l) => a + l.amount, 0))}</Text>
            {undated > 0 && <Text style={{ color: c.danger }}>{undated} lines without a readable date</Text>}
            {lines.slice(0, 4).map((l, i) => <Muted key={i}>{l.date?.slice(0, 10) || '??'} · {l.reference || '—'} · {formatKes(l.amount)} · {l.payer || l.details}</Muted>)}
          </Card>
        </>
      )}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function ImportDetails({ id, onBack, canManage }) {
  const [filter, setFilter] = useState('attention');
  const [assigning, setAssigning] = useState(null);
  const [suggest, setSuggest] = useState(null);
  const [picker, setPicker] = useState(false);
  const [msg, setMsg] = useState(null);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(() => rpc('statement_import_details', { p_id: id }), [id]);
  const si = data?.import || {};
  const lines = (data?.lines || []).filter((l) => (filter === 'all' ? true : filter === 'attention' ? ['missing', 'mismatch'].includes(l.status) : l.status === filter));

  const openAssign = async (l) => {
    setAssigning(l); setSuggest(null);
    try { setSuggest(await rpc('suggest_students', { p_ref: l.account || l.details, p_phone: null, p_name: l.payer, p_amount: l.amount })); } catch { setSuggest([]); }
  };
  const assign = async (adm) => {
    try {
      const r = await rpc('resolve_statement_line', { p_line_id: assigning.id, p_action: 'assign', p_adm_no: adm });
      setMsg({ tone: 'success', text: `Posted as receipt ${r?.receipt_no || ''} for ${adm}.` });
      setAssigning(null); reload();
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
  };
  const dismiss = async (l, action) => {
    try { await rpc('resolve_statement_line', { p_line_id: l.id, p_action: action }); reload(); } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
  };
  const exportAll = () => exportTable(`reconciliation-${fmtDate(si.period_from)}`, ['Line', 'Date', 'Reference', 'Payer', 'Account', 'Amount', 'Status', 'System amount', 'Receipt', 'Adm No'],
    (data?.lines || []).map((l) => [l.line_no, l.trans_date, l.reference, l.payer, l.account, l.amount, STATUS_LABEL[l.status], l.system_amount, l.receipt_no, l.adm_no]));

  return (
    <FinPage title={`${si.kind === 'mpesa' ? 'M-PESA' : 'Bank'} statement`} subtitle={`${si.file_name || ''} · ${fmtDate(si.period_from)} – ${fmtDate(si.period_to)}`}
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<><Button label="Back" icon="arrow-left" small tone="secondary" onPress={onBack} /><Button label="CSV" icon="file-delimited-outline" small tone="secondary" onPress={exportAll} /></>}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Matched" value={String(si.matched ?? 0)} icon="check-all" tone="success" />
        <StatTile label="Not in system" value={String((data?.lines || []).filter((l) => l.status === 'missing').length)} icon="help-circle-outline" tone="warning" />
        <StatTile label="Amount differs" value={String(si.amount_mismatch ?? 0)} icon="alert-outline" tone="danger" />
        <StatTile label="Receipts not on statement" value={String((data?.missing_in_statement || []).length)} icon="file-question-outline" tone="info" />
      </View>
      {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginTop: space.sm }} />}
      <Chips value={filter} onChange={setFilter} style={{ marginTop: space.md }} options={[
        { value: 'attention', label: 'Needs attention' }, { value: 'matched', label: 'Matched' }, { value: 'posted', label: 'Posted' },
        { value: 'ignored', label: 'Ignored' }, { value: 'not_income', label: 'Not income' }, { value: 'all', label: 'All' }]} />
      <DataTable rows={lines} empty={{ title: filter === 'attention' ? 'Everything is reconciled' : 'No lines' }} columns={[
        { key: 'trans_date', label: 'Date', render: (l) => fmtDateTime(l.trans_date) },
        { key: 'reference', label: 'Reference', render: (l) => l.reference || '—' },
        { key: 'payer', label: 'Payer / details', flex: 2, render: (l) => [l.payer, l.account && `A/C ${l.account}`, l.details].filter(Boolean).join(' · ') || '—' },
        { key: 'amount', label: 'Amount', money: true, align: 'right' },
        { key: 'status', label: 'Status', render: (l) => <StatusBadge status={l.status} label={STATUS_LABEL[l.status]} /> },
        { key: 'sys', label: 'In system', render: (l) => (l.receipt_no ? `${l.receipt_no} · ${l.adm_no}${l.status === 'mismatch' ? ` (${formatKes(l.system_amount)})` : ''}` : l.system_amount ? formatKes(l.system_amount) : '—') },
        { key: 'act', label: '', flex: 1.6, render: (l) => (canManage && l.status === 'missing' ? (
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            <Button label="Post to student" small onPress={() => openAssign(l)} />
            <Button label="Not fees" small tone="ghost" onPress={() => dismiss(l, 'not_income')} />
            <Button label="Ignore" small tone="ghost" onPress={() => dismiss(l, 'ignored')} />
          </View>) : null) },
      ]} />
      {(data?.missing_in_statement || []).length > 0 && (
        <>
          <SectionTitle>Receipts in the system but not on this statement</SectionTitle>
          <Muted>Possible fake codes, typing mistakes or money that went to a different account. Check each, and void if it never came in.</Muted>
          <DataTable rows={data.missing_in_statement} columns={[
            { key: 'receipt_no', label: 'Receipt' },
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name || ''} · ${r.adm_no}` },
            { key: 'reference', label: 'Reference' },
            { key: 'amount', label: 'Amount', money: true, align: 'right' },
            { key: 'paid_on', label: 'Date', render: (r) => fmtDate(r.paid_on) },
            { key: 'cashier', label: 'Cashier' },
          ]} />
        </>
      )}
      <Sheet visible={!!assigning} title="Post this payment" subtitle={assigning ? `${formatKes(assigning.amount)} · ${assigning.reference || ''} · ${assigning.payer || ''}` : ''}
        onClose={() => setAssigning(null)}>
        <SectionTitle style={{ marginTop: 0 }}>Likely students</SectionTitle>
        {suggest === null && <Muted>Looking…</Muted>}
        {suggest?.length === 0 && <Muted>No good guesses. Pick the student yourself.</Muted>}
        {(suggest || []).map((s) => (
          <Card key={s.adm_no} style={{ marginBottom: 6 }} onPress={() => assign(s.adm_no)}>
            <Text style={type.bodyStrong}>{s.name} · {s.adm_no} · {s.class}</Text>
            <Muted>{s.score}% · {(s.reasons || []).join(' · ')} · balance {formatKes(s.balance)}</Muted>
          </Card>
        ))}
        <Toolbar><Button label="Pick another student" icon="account-search-outline" tone="secondary" small onPress={() => setPicker(true)} /></Toolbar>
      </Sheet>
      <StudentPicker visible={picker} onClose={() => setPicker(false)} onPick={(s) => assign(s.adm_no)} />
    </FinPage>
  );
}
