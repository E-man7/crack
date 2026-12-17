// Term invoices: list, print one or a whole class (one PDF), send to parents.
import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import supabase from '../../app/supabase';
import { space } from '../../constants/theme';
import { Button, Chips, ErrorBanner, Field, InfoBanner, Muted, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StatusBadge } from './ui';
import { classesOf, exportTable, fmtDate, formatKes, invokeFn, loadRoster, loadTerms, rpc, useLoad } from './lib';
import { invoicesHtml, printHtml } from './docs';
import { TermPicker } from './Billing';

const ALL = 'all';

export default function Invoices({ year, term: initialTerm }) {
  const [term, setTerm] = useState({ year, term: initialTerm });
  const [cls, setCls] = useState(ALL);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [send, setSend] = useState(false);
  const [channel, setChannel] = useState('app');

  const { data: meta } = useLoad(() => loadTerms());
  useEffect(() => {
    if (!term.year && meta?.terms?.[0]) setTerm({ year: meta.terms[0].academic_year, term: meta.terms[0].term_name });
  }, [meta]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, error, loading, refreshing, refresh } = useLoad(async () => {
    if (!term.year || !term.term) return [];
    const sid = await rpc('current_school_id');
    const names = new Map((await loadRoster()).map((s) => [s.adm_no, s.name]));
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data: page, error: e } = await supabase.from('invoices')
        .select('id, invoice_no, adm_no, class, total, subtotal, discount_total, arrears_bf, due_date, issue_date, status, sent_at')
        .eq('school_id', sid).eq('academic_year', term.year).eq('term', term.term).order('class').order('adm_no').range(from, from + 999);
      if (e) throw e;
      out.push(...(page || []));
      if (!page || page.length < 1000) break;
    }
    return out.map((r) => ({ ...r, name: names.get(r.adm_no) || '' }));
  }, [term.year, term.term]);

  const classes = useMemo(() => classesOf(data || []), [data]);
  const rows = useMemo(() => (data || []).filter((r) => (cls === ALL || r.class === cls)
    && (!q.trim() || `${r.adm_no} ${r.name} ${r.invoice_no}`.toLowerCase().includes(q.trim().toLowerCase()))), [data, cls, q]);
  const total = rows.filter((r) => r.status === 'open').reduce((s, r) => s + Number(r.total), 0);

  const printSome = async (list) => {
    setBusy('print'); setMsg(null);
    try {
      const docs = [];
      for (const r of list.slice(0, 600)) docs.push(await rpc('invoice_details', { p_id: r.id }));
      await printHtml(invoicesHtml(docs), `invoices-${term.term}-${term.year}${cls !== ALL ? `-${cls}` : ''}`);
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy('');
  };
  const doSend = async () => {
    setBusy('send'); setMsg(null);
    try {
      const r = await rpc('send_invoices', { p_year: term.year, p_term: term.term, p_channel: channel, p_classes: cls === ALL ? null : [cls] });
      let smsNote = '';
      if (r.sms_queued) {
        const s = await invokeFn('sms-send', {}).catch(() => null);
        smsNote = s?.configured === false ? ` ${r.sms_queued} SMS queued (SMS provider not set up yet).` : ` ${r.sms_queued} SMS sent/queued.`;
      }
      setMsg({ tone: 'success', text: `Sent ${r.sent} invoice notice(s).${smsNote}` });
      setSend(false); refresh();
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy('');
  };

  return (
    <FinPage title="Invoices" subtitle="Bill the term under Fee structure & billing, then print or send here." refreshing={refreshing} onRefresh={refresh} error={error}
      actions={(
        <>
          <Button label={`Print ${cls === ALL ? 'all' : cls} (${rows.length})`} icon="printer-outline" small onPress={() => printSome(rows)} loading={busy === 'print'} disabled={!rows.length} />
          <Button label="Send to parents" icon="send" small tone="secondary" onPress={() => setSend(true)} disabled={!rows.length} />
          <Button label="Export CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
            onPress={() => exportTable(`invoices-${term.term}-${term.year}`, ['Invoice', 'Adm No', 'Name', 'Class', 'Charges', 'Discounts', 'Total', 'Arrears b/f', 'Due', 'Status', 'Sent'],
              rows.map((r) => [r.invoice_no, r.adm_no, r.name, r.class, Number(r.subtotal), Number(r.discount_total), Number(r.total), Number(r.arrears_bf), r.due_date, r.status, r.sent_at ? 'Yes' : 'No']))} />
        </>
      )}>
      <View style={{ marginTop: space.md }}>
        <TermPicker value={term} onChange={setTerm} terms={meta?.terms || []} />
        {classes.length > 1 && <Chips value={cls} onChange={setCls} options={[{ value: ALL, label: 'All classes' }, ...classes]} />}
        <Field placeholder="Search name, adm no, invoice no" value={q} onChangeText={setQ} style={{ marginTop: space.sm }} autoCorrect={false} />
      </View>
      {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginBottom: space.sm }} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label="Invoices" value={String(rows.length)} icon="file-document-multiple-outline" tone="info" />
        <StatTile label="Term total" value={formatKes(total)} icon="cash-multiple" tone="primary" />
        <StatTile label="Not yet sent" value={String(rows.filter((r) => !r.sent_at).length)} icon="send-clock-outline" tone="warning" />
      </View>
      {!loading && (
        <DataTable rows={rows} onRowPress={(r) => printSome([r])}
          empty={{ title: 'No invoices for this term', message: 'Bill the term from Fee structure & billing first.' }}
          columns={[
            { key: 'invoice_no', label: 'Invoice' },
            { key: 'name', label: 'Student', flex: 1.6, render: (r) => `${r.name} · ${r.adm_no}` },
            { key: 'class', label: 'Class', flex: 0.6 },
            { key: 'discount_total', label: 'Discounts', money: true, align: 'right', hideOnCard: true },
            { key: 'total', label: 'Term total', money: true, align: 'right' },
            { key: 'arrears_bf', label: 'Arrears b/f', money: true, align: 'right' },
            { key: 'due_date', label: 'Due', render: (r) => fmtDate(r.due_date) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status === 'open' ? (r.sent_at ? 'sent' : 'open') : r.status} label={r.status === 'open' ? (r.sent_at ? 'Sent' : 'Not sent') : r.status} /> },
          ]} />
      )}
      <Muted style={{ marginTop: space.sm }}>Tap an invoice to print it.</Muted>
      <Sheet visible={send} title="Send invoices to parents" onClose={() => setSend(false)}
        footer={<Button label={`Send ${cls === ALL ? 'all classes' : cls}`} icon="send" onPress={doSend} loading={busy === 'send'} />}>
        <Muted style={{ marginBottom: space.md }}>Parents get the term amount, arrears, total due and how to pay (with the Pay with M-PESA button in the app).</Muted>
        <LabeledChips label="Send by" value={channel} onChange={setChannel}
          options={[{ value: 'app', label: 'App notice' }, { value: 'sms', label: 'SMS' }, { value: 'both', label: 'Both' }]} />
        <ErrorBanner message={msg?.tone === 'danger' ? msg.text : ''} />
      </Sheet>
    </FinPage>
  );
}
