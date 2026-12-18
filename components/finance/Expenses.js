// Expenses (payment vouchers with approval, receipts attached, paid by
// cash / petty cash / bank / M-PESA / cheque) and the petty-cash float.
import React, { useMemo, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File as FSFile } from 'expo-file-system';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Chips, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, RangePicker, ReasonPrompt, Sheet, StatusBadge, Toolbar, initialRange, validRange } from './ui';
import { exportTable, fmtDate, fmtDateTime, formatKes, isISODate, loadSchoolDoc, num, rpc, todayISO, useFinancePerms, useLoad } from './lib';
import { printHtml, reportHtml, voucherHtml } from './docs';

const PAY_METHODS = ['Cash', 'Petty cash', 'Bank', 'M-PESA', 'Cheque'];

async function uploadAttachment(asset, schoolId) {
  const ext = (asset.name || '').split('.').pop()?.toLowerCase() || 'bin';
  if (asset.size && asset.size > 10 * 1024 * 1024) throw new Error('The file is larger than 10 MB.');
  const path = `${schoolId}/expenses/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  let body;
  if (Platform.OS === 'web') body = asset.file || (await (await fetch(asset.uri)).blob());
  else {
    const bytes = await new FSFile(asset.uri).bytes();
    body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  const { error } = await supabase.storage.from('finance-docs').upload(path, body, { contentType: asset.mimeType || 'application/octet-stream' });
  if (error) throw error;
  return path;
}
export async function openAttachment(path) {
  const { data, error } = await supabase.storage.from('finance-docs').createSignedUrl(path, 300);
  if (error) throw error;
  await Linking.openURL(data.signedUrl);
}

export default function Expenses() {
  const [tab, setTab] = useState('list');
  return (
    <FinPage title="Expenses & petty cash" subtitle="Every shilling out has a voucher, an approval and a receipt.">
      <Chips value={tab} onChange={setTab} style={{ marginTop: space.md }} options={[
        { value: 'list', label: 'Expenses', icon: 'receipt' }, { value: 'petty', label: 'Petty cash', icon: 'wallet-outline' },
        { value: 'categories', label: 'Categories', icon: 'shape-outline' }]} />
      {tab === 'list' && <ExpenseList />}
      {tab === 'petty' && <PettyCash />}
      {tab === 'categories' && <Categories />}
    </FinPage>
  );
}

function ExpenseList() {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [range, setRange] = useState(initialRange('month'));
  const [status, setStatus] = useState('all');
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState(null);
  const ok = validRange(range);
  const { data, error, loading, reload } = useLoad(async () => {
    if (!ok) return null;
    const sid = await rpc('current_school_id');
    const [{ data: rows, error: e }, { data: cats }, { data: sups }] = await Promise.all([
      supabase.from('expenses').select('*, expense_categories(name), suppliers(name)').eq('school_id', sid)
        .gte('spent_on', range.from).lte('spent_on', range.to).order('spent_on', { ascending: false }).limit(2000),
      supabase.from('expense_categories').select('*').eq('school_id', sid).order('name'),
      supabase.from('suppliers').select('id, name, active').eq('school_id', sid).order('name'),
    ]);
    if (e) throw e;
    return { rows: rows || [], cats: cats || [], sups: sups || [], sid };
  }, [range.from, range.to, ok]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.rows || []).filter((r) => (status === 'all' || r.status === status) && (cat === 'all' || r.category_id === cat)
      && (!s || [r.voucher_no, r.description, r.suppliers?.name, r.reference].some((x) => String(x || '').toLowerCase().includes(s))));
  }, [data, status, cat, q]);
  const sum = (st) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + Number(r.amount), 0);

  const print = async () => {
    const school = await loadSchoolDoc();
    await printHtml(reportHtml({
      title: 'Expenses', subtitle: `${fmtDate(range.from)} – ${fmtDate(range.to)}`, school,
      kpis: [{ label: 'Paid', value: formatKes(sum(['paid'])) }, { label: 'Approved, not paid', value: formatKes(sum(['approved'])) }, { label: 'Waiting approval', value: formatKes(sum(['pending'])) }],
      columns: ['Voucher', 'Date', 'Category', 'Payee', 'Description', 'Status', 'Amount'],
      rows: rows.map((r) => [r.voucher_no, fmtDate(r.spent_on), r.expense_categories?.name || '', r.suppliers?.name || '', r.description, r.status, Number(r.amount)]),
    }), 'expenses');
  };
  return (
    <>
      <RangePicker value={range} onChange={setRange} style={{ marginTop: space.md }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.sm, marginHorizontal: -4 }}>
        <StatTile label="Paid" value={formatKes(sum(['paid']))} icon="cash-minus" tone="danger" />
        <StatTile label="Approved, not paid" value={formatKes(sum(['approved']))} icon="clock-outline" tone="warning" />
        <StatTile label="Waiting approval" value={formatKes(sum(['pending']))} icon="account-clock-outline" tone="info" />
      </View>
      <Chips value={status} onChange={setStatus} style={{ marginTop: space.sm }} options={['all', 'pending', 'approved', 'paid', 'rejected', 'void'].map((v) => ({ value: v, label: v === 'all' ? 'All' : v[0].toUpperCase() + v.slice(1) }))} />
      <Chips value={cat} onChange={setCat} style={{ marginTop: 4 }} options={[{ value: 'all', label: 'All categories' }, ...(data?.cats || []).map((x) => ({ value: x.id, label: x.name }))]} />
      <Field placeholder="Search voucher, description, supplier, reference" value={q} onChangeText={setQ} style={{ marginTop: space.sm }} />
      <Toolbar>
        {perms.can_manage && <Button label="New expense" icon="plus" small onPress={() => setCreating(true)} />}
        <Button label="PDF" icon="file-pdf-box" small tone="secondary" onPress={print} disabled={!rows.length} />
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
          onPress={() => exportTable('expenses', ['Voucher', 'Date', 'Category', 'GL code', 'Payee', 'Description', 'Method', 'Reference', 'Status', 'Amount', 'Requested by', 'Approved by'],
            rows.map((r) => [r.voucher_no, r.spent_on, r.expense_categories?.name, (data.cats.find((x) => x.id === r.category_id) || {}).gl_code, r.suppliers?.name, r.description, r.method, r.reference, r.status, r.amount, r.requested_by_name, r.approved_by_name]))} />
      </Toolbar>
      <ErrorBanner message={error} onRetry={reload} />
      {!loading && (
        <DataTable rows={rows} onRowPress={setOpen} empty={{ title: 'No expenses in this period' }} columns={[
          { key: 'voucher_no', label: 'Voucher' },
          { key: 'spent_on', label: 'Date', render: (r) => fmtDate(r.spent_on) },
          { key: 'description', label: 'Description', flex: 2.4, render: (r) => `${r.description}${r.attachment_path ? ' 📎' : ''}` },
          { key: 'cat', label: 'Category', render: (r) => r.expense_categories?.name || '—' },
          { key: 'sup', label: 'Payee', render: (r) => r.suppliers?.name || '—' },
          { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(r.amount)}</Text> },
          { key: 'status', label: 'Status', render: (r) => (r.group_status === 'waiting' && r.status === 'pending'
            ? <StatusBadge status="pending" label="Head office" /> : <StatusBadge status={r.status} />) },
        ]} />
      )}
      <ExpenseForm visible={creating} onClose={() => setCreating(false)} cats={data?.cats || []} sups={data?.sups || []} schoolId={data?.sid}
        isDirector={perms.is_director} onDone={() => { setCreating(false); reload(); }} />
      <ExpenseSheet expense={open} onClose={() => setOpen(null)} perms={perms} onChanged={() => { setOpen(null); reload(); }} />
    </>
  );
}

function ExpenseForm({ visible, onClose, cats, sups, schoolId, isDirector, onDone }) {
  const [f, setF] = useState({ category: null, supplier: null, description: '', amount: '', date: todayISO(), method: 'Cash', reference: '', payNow: false });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const pick = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
    if (!r.canceled && r.assets?.[0]) setFile(r.assets[0]);
  };
  const save = async () => {
    setErr('');
    if (!f.description.trim() || !(num(f.amount) > 0) || !isISODate(f.date)) { setErr('Describe it, and enter the amount and date'); return; }
    setBusy(true);
    try {
      const path = file ? await uploadAttachment(file, schoolId) : null;
      await rpc('create_expense', { p_category_id: f.category, p_supplier_id: f.supplier, p_description: f.description, p_amount: num(f.amount),
        p_spent_on: f.date, p_method: f.method, p_reference: f.reference || null, p_attachment_path: path, p_pay_now: !!(isDirector && f.payNow) });
      setF({ category: null, supplier: null, description: '', amount: '', date: todayISO(), method: 'Cash', reference: '', payNow: false }); setFile(null);
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="New expense" subtitle={isDirector ? 'Your expenses are approved at once.' : 'It goes to the Director or School Admin to approve.'}
      onClose={onClose} maxWidth={620}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} /><Button label="Save" onPress={save} loading={busy} /></>}>
      <LabeledChips label="Category" value={f.category} onChange={set('category')} options={cats.filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} />
      <LabeledChips label="Supplier / payee (optional)" value={f.supplier} onChange={(v) => set('supplier')(v === f.supplier ? null : v)}
        options={sups.filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} />
      <Field label="Description" value={f.description} onChangeText={set('description')} placeholder="e.g. 20 bags of maize for the kitchen" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Amount (KES)" value={f.amount} onChangeText={set('amount')} keyboardType="numeric" style={{ flex: 1 }} />
        <Field label="Date" value={f.date} onChangeText={set('date')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
      </View>
      <LabeledChips label="Paid / to be paid by" value={f.method} onChange={set('method')} options={PAY_METHODS} />
      <Field label="Reference (invoice no., cheque no., M-PESA code)" value={f.reference} onChangeText={set('reference')} autoCapitalize="characters" />
      <Button label={file ? `Receipt: ${file.name}` : 'Attach receipt / invoice (photo or PDF)'} icon="paperclip" tone="secondary" small onPress={pick} style={{ alignSelf: 'flex-start' }} />
      {isDirector && <LabeledChips label="Already paid?" value={f.payNow} onChange={set('payNow')} options={[{ value: false, label: 'Not yet' }, { value: true, label: 'Yes, mark paid' }]} />}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function ExpenseSheet({ expense: e, onClose, perms, onChanged }) {
  const [pay, setPay] = useState({ method: 'Cash', reference: '', date: todayISO() });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  if (!e) return null;
  const act = async (name, fn) => { setBusy(name); setErr(''); try { await fn(); onChanged(); } catch (x) { setErr(x.message); } setBusy(''); };
  const voucher = async () => {
    const school = await loadSchoolDoc();
    await printHtml(voucherHtml({ ...e, supplier_name: e.suppliers?.name, category_name: e.expense_categories?.name }, school), e.voucher_no);
  };
  return (
    <Sheet visible title={`${e.voucher_no} · ${formatKes(e.amount)}`} subtitle={e.description} onClose={onClose}
      footer={<Button label="Voucher PDF" icon="file-pdf-box" tone="secondary" onPress={voucher} />}>
      <KV label="Status" value={e.group_status === 'waiting' && e.status === 'pending' ? <StatusBadge status="pending" label="Waiting for head office" /> : <StatusBadge status={e.status} />} />
      {e.branch_approved_by_name && <KV label="Approved at the branch by" value={e.branch_approved_by_name} />}
      {e.group_decided_by_name && <KV label="Head office" value={`${e.group_status === 'rejected' ? 'Rejected' : 'Approved'} by ${e.group_decided_by_name} · ${fmtDateTime(e.group_decided_at)}`} />}
      <KV label="Category" value={e.expense_categories?.name || '—'} />
      <KV label="Payee" value={e.suppliers?.name || '—'} />
      <KV label="Date" value={fmtDate(e.spent_on)} />
      <KV label="Term" value={[e.term, e.academic_year].filter(Boolean).join(' ') || '—'} />
      <KV label="Method / reference" value={[e.method, e.reference].filter(Boolean).join(' · ') || '—'} />
      <KV label="Raised by" value={`${e.requested_by_name || ''} · ${fmtDateTime(e.created_at)}`} />
      {e.approved_by_name && <KV label={e.status === 'rejected' ? 'Rejected by' : 'Approved by'} value={`${e.approved_by_name} · ${fmtDateTime(e.approved_at)}`} />}
      {e.decision_note && <KV label="Note" value={e.decision_note} />}
      {e.paid_on && <KV label="Paid on" value={fmtDate(e.paid_on)} />}
      {e.attachment_path && <Button label="Open attached receipt" icon="paperclip" small tone="ghost" onPress={() => openAttachment(e.attachment_path).catch((x) => setErr(x.message))} style={{ alignSelf: 'flex-start' }} />}
      {e.status === 'pending' && e.group_status === 'waiting' && (
        <InfoBanner tone="warning" message="Above the group’s limit: head office (Group Director or Group Bursar) must approve it before it can be paid. They can still be asked to reject it here." style={{ marginTop: space.sm }} />
      )}
      {e.status === 'pending' && perms.can_approve && (
        <Toolbar>
          {e.group_status !== 'waiting' && <Button label="Approve" icon="check" small loading={busy === 'a'} onPress={() => act('a', () => rpc('decide_expense', { p_id: e.id, p_approve: true, p_note: null }))} />}
          <Button label="Reject" icon="close" small tone="secondary" onPress={() => setRejecting(true)} />
        </Toolbar>
      )}
      {e.status === 'approved' && perms.can_manage && (
        <>
          <SectionTitle>Pay it</SectionTitle>
          <LabeledChips label="Method" value={pay.method} onChange={(method) => setPay({ ...pay, method })} options={PAY_METHODS} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Reference" value={pay.reference} onChangeText={(reference) => setPay({ ...pay, reference })} style={{ flex: 1 }} autoCapitalize="characters" />
            <Field label="Paid on" value={pay.date} onChangeText={(date) => setPay({ ...pay, date })} style={{ flex: 1 }} />
          </View>
          <Button label="Mark paid" icon="cash-check" loading={busy === 'p'}
            onPress={() => act('p', () => rpc('pay_expense', { p_id: e.id, p_method: pay.method, p_reference: pay.reference || null, p_paid_on: pay.date }))} />
        </>
      )}
      {['approved', 'paid'].includes(e.status) && perms.can_approve && (
        <Button label="Void" small tone="ghost" onPress={() => setVoiding(true)} style={{ alignSelf: 'flex-start', marginTop: space.sm }} />
      )}
      <ErrorBanner message={err} />
      <ReasonPrompt visible={voiding} title="Void this expense?" danger confirmLabel="Void" onClose={() => setVoiding(false)}
        onSubmit={async (reason) => { await rpc('void_expense', { p_id: e.id, p_reason: reason }); onChanged(); }} />
      <ReasonPrompt visible={rejecting} title="Reject this expense?" danger confirmLabel="Reject" minLength={3} onClose={() => setRejecting(false)}
        onSubmit={async (note) => { await rpc('decide_expense', { p_id: e.id, p_approve: false, p_note: note }); onChanged(); }} />
    </Sheet>
  );
}

function PettyCash() {
  const perms = useFinancePerms() || {};
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ amount: '', method: 'Cash', reference: '', date: todayISO(), notes: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, error, loading, reload } = useLoad(() => rpc('petty_cash_summary'), []);
  const low = data && Number(data.float) > 0 && Number(data.balance) < Number(data.float) * 0.2;
  const save = async () => {
    setErr('');
    if (!(num(f.amount) > 0) || !isISODate(f.date)) { setErr('Enter the amount and date'); return; }
    setBusy(true);
    try {
      await rpc('add_petty_topup', { p_amount: num(f.amount), p_source_method: f.method, p_reference: f.reference || null, p_date: f.date, p_notes: f.notes || null });
      setOpen(false); setF({ amount: '', method: 'Cash', reference: '', date: todayISO(), notes: '' }); reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <>
      <ErrorBanner message={error} onRetry={reload} style={{ marginTop: space.md }} />
      {!loading && data && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
            <StatTile label="Cash in the box" value={formatKes(data.balance)} icon="wallet-outline" tone={low ? 'danger' : 'success'} />
            <StatTile label="Float (target)" value={formatKes(data.float)} icon="target" />
            <StatTile label="Spent this month" value={formatKes(data.spent_this_month)} icon="cash-minus" tone="warning" />
          </View>
          {low && <InfoBanner tone="warning" message="Petty cash is below 20% of the float. Top it up." />}
          {Number(data.float) > Number(data.balance) && <Muted>Top-up needed to restore the float: {formatKes(Number(data.float) - Number(data.balance))}</Muted>}
          {perms.can_manage && <Toolbar><Button label="Top up" icon="plus" small onPress={() => setOpen(true)} /></Toolbar>}
          <SectionTitle>Recent top-ups</SectionTitle>
          <DataTable rows={data.topups || []} empty={{ title: 'No top-ups yet' }} columns={[
            { key: 'topped_on', label: 'Date', render: (r) => fmtDate(r.topped_on) },
            { key: 'amount', label: 'Amount', money: true, align: 'right' },
            { key: 'source_method', label: 'From' },
            { key: 'reference', label: 'Reference', render: (r) => r.reference || '—' },
            { key: 'notes', label: 'Notes', flex: 2, render: (r) => r.notes || '—' },
          ]} />
          <Muted style={{ marginTop: space.sm }}>Petty cash spending is recorded as expenses paid by "Petty cash" (see the Expenses tab).</Muted>
        </>
      )}
      <Sheet visible={open} title="Top up petty cash" onClose={() => setOpen(false)}
        footer={<><Button label="Cancel" tone="secondary" onPress={() => setOpen(false)} style={{ marginRight: 8 }} /><Button label="Save" onPress={save} loading={busy} /></>}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Amount" value={f.amount} onChangeText={(amount) => setF({ ...f, amount })} keyboardType="numeric" style={{ flex: 1 }} />
          <Field label="Date" value={f.date} onChangeText={(date) => setF({ ...f, date })} style={{ flex: 1 }} />
        </View>
        <LabeledChips label="Taken from" value={f.method} onChange={(method) => setF({ ...f, method })} options={['Cash', 'Bank', 'M-PESA']} />
        <Field label="Reference" value={f.reference} onChangeText={(reference) => setF({ ...f, reference })} />
        <Field label="Notes" value={f.notes} onChangeText={(notes) => setF({ ...f, notes })} />
        <ErrorBanner message={err} />
      </Sheet>
    </>
  );
}

function Categories() {
  const perms = useFinancePerms() || {};
  const [name, setName] = useState('');
  const [gl, setGl] = useState('');
  const [err, setErr] = useState('');
  const { data, error, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data: rows, error: e } = await supabase.from('expense_categories').select('*').eq('school_id', sid).order('name');
    if (e) throw e;
    return { rows: rows || [], sid };
  }, []);
  const add = async () => {
    setErr('');
    if (!name.trim()) return;
    const { error: e } = await supabase.from('expense_categories').insert({ school_id: data.sid, name: name.trim(), gl_code: gl.trim() || null });
    if (e) setErr(e.message); else { setName(''); setGl(''); reload(); }
  };
  const toggle = async (r) => { await supabase.from('expense_categories').update({ active: !r.active }).eq('id', r.id); reload(); };
  return (
    <>
      <ErrorBanner message={error || err} style={{ marginTop: space.md }} />
      {perms.can_manage && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.md, flexWrap: 'wrap' }}>
          <Field label="New category" value={name} onChangeText={setName} style={{ flex: 2, minWidth: 160 }} />
          <Field label="GL code (optional)" value={gl} onChangeText={setGl} style={{ flex: 1, minWidth: 100 }} />
          <Button label="Add" icon="plus" onPress={add} style={{ marginBottom: space.md }} />
        </View>
      )}
      <DataTable rows={data?.rows || []} columns={[
        { key: 'name', label: 'Category', flex: 2 },
        { key: 'gl_code', label: 'GL code', render: (r) => r.gl_code || '—' },
        { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.active ? 'active' : 'cancelled'} label={r.active ? 'In use' : 'Hidden'} /> },
        { key: 'act', label: '', render: (r) => (perms.can_manage ? <Button label={r.active ? 'Hide' : 'Use again'} small tone="ghost" onPress={() => toggle(r)} /> : null) },
      ]} />
    </>
  );
}
