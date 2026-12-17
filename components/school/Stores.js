// Stores and inventory: stock items, deliveries in, issues out, requisitions from departments,
// stock take, asset register, suppliers and reports. Any staff member can request items;
// the Storekeeper / Bursar / leaders run the store.
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, RangePicker, Sheet, initialRange, validRange } from '../finance/ui';
import { exportTable, formatKes, loadSchoolDoc, useLoad } from '../finance/lib';
import { printHtml, reportHtml } from '../finance/docs';
import { Segments } from './ui';
import { fmtWhen, rpc, useStaffTools } from './lib';

const CATS = ['food', 'stationery', 'cleaning', 'uniform', 'lab', 'sports', 'ict', 'maintenance', 'medical', 'furniture', 'fuel', 'other']
  .map((v) => ({ value: v, label: v === 'ict' ? 'ICT' : v[0].toUpperCase() + v.slice(1) }));
const ASSET_CATS = ['furniture', 'ict', 'lab', 'sports', 'kitchen', 'vehicle', 'building', 'music', 'other']
  .map((v) => ({ value: v, label: v === 'ict' ? 'ICT' : v[0].toUpperCase() + v.slice(1) }));
const UNITS = ['pcs', 'kg', 'bags', 'litres', 'packets', 'boxes', 'reams', 'dozens', 'pairs', 'rolls', 'tins', 'crates'];
const REQ_TONE = { requested: 'warning', approved: 'info', issued: 'success', rejected: 'danger', cancelled: 'neutral' };
const qtyFmt = (n) => String(Math.round(Number(n || 0) * 100) / 100);

async function loadItems() {
  const sid = await rpc('current_school_id');
  const { data, error } = await supabase.from('store_items').select('*').eq('school_id', sid).eq('active', true).order('name');
  if (error) throw error;
  return data || [];
}
async function loadSuppliers() {
  const sid = await rpc('current_school_id');
  const { data, error } = await supabase.from('store_suppliers').select('*').eq('school_id', sid).order('name');
  if (error) throw error;
  return data || [];
}

export default function Stores() {
  const tools = useStaffTools();
  const d = useLoad(() => rpc('stores_dashboard'), []);
  const items = useLoad(loadItems, []);
  const x = d.data || {};
  const can = !!x.can_manage;
  const [tab, setTab] = useState(null);
  const current = tab || (can ? 'items' : 'requests');
  const refresh = () => { d.refresh(); items.refresh(); };
  const TABS = can ? [
    { value: 'items', label: 'Stock', icon: 'package-variant' }, { value: 'receive', label: 'Receive', icon: 'truck-delivery-outline' },
    { value: 'issue', label: 'Issue', icon: 'export' }, { value: 'requests', label: `Requests${x.requests ? ` (${x.requests})` : ''}`, icon: 'clipboard-list-outline' },
    { value: 'count', label: 'Stock take', icon: 'clipboard-check-outline' }, { value: 'assets', label: 'Assets', icon: 'tag-outline' },
    { value: 'suppliers', label: 'Suppliers', icon: 'store-outline' }, { value: 'reports', label: 'Reports', icon: 'chart-box-outline' },
  ] : [{ value: 'requests', label: 'My requests', icon: 'clipboard-list-outline' }, { value: 'items', label: 'What’s in stock', icon: 'package-variant' }];
  return (
    <FinPage title="Stores & inventory" subtitle={can ? 'Stock in and out, requisitions, stock take and the asset register.' : 'Ask the store for supplies for your department or class.'}
      refreshing={d.refreshing} onRefresh={refresh} error={d.error || items.error} loading={d.data === undefined || !tools}>
      {can && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
          <StatTile label={`Stock value (${x.items || 0} items)`} value={formatKes(x.value)} icon="package-variant-closed" tone="primary" />
          <StatTile label="Low stock" value={String((x.low || []).length)} icon="alert-outline" tone={(x.low || []).length ? 'danger' : 'success'} />
          <StatTile label="Requests waiting" value={String(x.requests || 0)} icon="clipboard-list-outline" tone={x.requests ? 'warning' : 'success'} />
          <StatTile label="Issued this month" value={formatKes(x.issued_month)} icon="export" tone="info" />
          <StatTile label="Received this month" value={formatKes(x.received_month)} icon="truck-delivery-outline" tone="info" />
          <StatTile label={`Assets (${formatKes(x.assets_value)})`} value={String(x.assets || 0)} icon="tag-outline" tone={x.assets_attention ? 'warning' : 'primary'} />
        </View>
      )}
      {can && (x.low || []).length > 0 && (
        <InfoBanner tone="warning" style={{ marginTop: space.sm }}
          message={`Reorder soon: ${x.low.slice(0, 8).map((l) => `${l.name} (${qtyFmt(l.qty)} ${l.unit})`).join(', ')}${x.low.length > 8 ? '…' : ''}`} />
      )}
      <View style={{ marginTop: space.md }}><Segments value={current} onChange={setTab} options={TABS} /></View>
      {current === 'items' && <Items items={items} can={can} onChanged={refresh} />}
      {current === 'receive' && <Receive items={items.data || []} onDone={refresh} />}
      {current === 'issue' && <Issue items={items.data || []} onDone={refresh} />}
      {current === 'requests' && <Requests items={items.data || []} can={can} onChanged={refresh} />}
      {current === 'count' && <StockTake items={items.data || []} onDone={refresh} />}
      {current === 'assets' && <Assets onChanged={refresh} />}
      {current === 'suppliers' && <Suppliers />}
      {current === 'reports' && <Reports />}
    </FinPage>
  );
}

// ── Items ───────────────────────────────────────────────────────────────────────────────────────
function Items({ items, can, onChanged }) {
  const c = useColors();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(null);
  const rows = (items.data || []).filter((i) => (!cat || i.category === cat) && (!q.trim() || `${i.name} ${i.code || ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <Field label="Search" value={q} onChangeText={setQ} style={{ flex: 1 }} />
        {can && <Button icon="plus" label="New item" onPress={() => setEdit({ category: 'food', unit: 'kg', reorder_level: '' })} style={{ marginBottom: space.md }} />}
      </View>
      <LabeledChips label="Category" value={cat} onChange={setCat} options={[{ value: '', label: 'All' }, ...CATS]} />
      <DataTable rows={rows} keyField="id" onRowPress={can ? setOpen : undefined}
        empty={{ title: 'No items yet', message: can ? 'Add the things you keep in the store: maize, beans, chalk, exercise books, detergent…' : 'The store has not listed items yet.' }} columns={[
          { key: 'name', label: 'Item', flex: 2, render: (i) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{i.name}</Text>
            <Muted style={{ fontSize: 12 }}>{CATS.find((k) => k.value === i.category)?.label}{i.code ? ` · ${i.code}` : ''}{i.location ? ` · ${i.location}` : ''}</Muted></View>) },
          { key: 'qty', label: 'In stock', render: (i) => <Badge label={`${qtyFmt(i.qty)} ${i.unit}`} tone={i.reorder_level > 0 && i.qty <= i.reorder_level ? 'danger' : 'success'} /> },
          ...(can ? [
            { key: 'avg_cost', label: 'Avg cost', render: (i) => formatKes(i.avg_cost) },
            { key: 'value', label: 'Value', render: (i) => formatKes(i.qty * i.avg_cost) },
          ] : []),
        ]} />
      <ItemEditor value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />
      <ItemSheet item={open} onClose={() => setOpen(null)} onEdit={(i) => { setOpen(null); setEdit({ ...i, reorder_level: String(i.reorder_level || '') }); }} onChanged={onChanged} />
    </View>
  );
}

function ItemEditor({ value, onClose, onSaved }) {
  const [i, setI] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  React.useEffect(() => { setI(value); setErr(''); }, [value]);
  if (!i) return null;
  const set = (k) => (v) => setI({ ...i, [k]: v });
  const save = async () => { setBusy(true); setErr(''); try { await rpc('save_store_item', { p: i }); onSaved(); } catch (e) { setErr(e.message); } setBusy(false); };
  return (
    <Sheet visible title={i.id ? 'Edit item' : 'New stock item'} onClose={onClose} footer={<Button label="Save" icon="check" onPress={save} loading={busy} disabled={!String(i.name || '').trim()} />}>
      <Field label="Name" value={i.name || ''} onChangeText={set('name')} placeholder="e.g. Maize (dry)" />
      <LabeledChips label="Category" value={i.category} onChange={set('category')} options={CATS} />
      <LabeledChips label="Unit" value={i.unit} onChange={set('unit')} options={UNITS.map((u) => ({ value: u, label: u }))} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Reorder when at or below" value={String(i.reorder_level ?? '')} onChangeText={(v) => set('reorder_level')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
        <Field label="Code (optional)" value={i.code || ''} onChangeText={set('code')} style={{ flex: 1 }} />
        <Field label="Where kept" value={i.location || ''} onChangeText={set('location')} style={{ flex: 1 }} placeholder="Main store" />
      </View>
      {!i.id && <Muted>Stock comes in through Receive, so it is costed correctly.</Muted>}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function ItemSheet({ item, onClose, onEdit, onChanged }) {
  const c = useColors();
  const moves = useLoad(async () => {
    if (!item) return [];
    const { data, error } = await supabase.from('store_moves').select('*').eq('item_id', item.id).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data || [];
  }, [item?.id]);
  const [kind, setKind] = useState('write_off');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!item) return null;
  const adjust = async () => {
    setBusy(true); setErr('');
    try { await rpc('adjust_stock', { p_item: item.id, p_kind: kind, p_qty: Number(qty), p_reason: reason }); setQty(''); setReason(''); moves.refresh(); onChanged(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={item.name} subtitle={`${qtyFmt(item.qty)} ${item.unit} in stock · avg ${formatKes(item.avg_cost)} per ${item.unit}`} onClose={onClose} maxWidth={720}
      footer={<Button small tone="secondary" icon="pencil-outline" label="Edit item" onPress={() => onEdit(item)} />}>
      <SectionTitle>Return to store or write off</SectionTitle>
      <LabeledChips label="Type" value={kind} onChange={setKind} options={[{ value: 'write_off', label: 'Write off (spoilt, expired, broken)' }, { value: 'return', label: 'Returned to store' }]} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label={`Quantity (${item.unit})`} value={qty} onChangeText={(v) => setQty(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ width: 140 }} />
        <Field label="Reason" value={reason} onChangeText={setReason} style={{ flex: 1 }} />
      </View>
      <ErrorBanner message={err} />
      <Button small label="Record" onPress={adjust} loading={busy} disabled={!Number(qty) || reason.trim().length < 3} style={{ alignSelf: 'flex-start' }} />
      <SectionTitle>History</SectionTitle>
      {(moves.data || []).map((m) => (
        <View key={m.id} style={{ flexDirection: 'row', gap: 8, paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Text style={[type.bodyStrong, { color: m.qty >= 0 ? c.success : c.danger, width: 80 }]}>{m.qty >= 0 ? '+' : ''}{qtyFmt(m.qty)}</Text>
          <View style={{ flex: 1 }}>
            <Text style={[type.body, { color: c.text }]}>{m.kind.replace('_', ' ')}{m.department ? ` → ${m.department}` : ''}{m.reference ? ` · ${m.reference}` : ''}</Text>
            <Muted style={{ fontSize: 12 }}>{fmtWhen(m.created_at)} · {m.by_name || ''}{m.reason ? ` · ${m.reason}` : ''} · balance {qtyFmt(m.qty_after)}</Muted>
          </View>
        </View>
      ))}
    </Sheet>
  );
}

// ── Line items (receive / issue / request) ────────────────────────────────────────────────────────
function ItemLines({ items, lines, onChange, withCost }) {
  const c = useColors();
  const [pick, setPick] = useState(false);
  const [q, setQ] = useState('');
  const byId = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const found = items.filter((i) => !lines.some((l) => l.item_id === i.id) && (!q.trim() || i.name.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 40);
  const set = (k, patch) => onChange(lines.map((l, j) => (j === k ? { ...l, ...patch } : l)));
  return (
    <View>
      {lines.map((l, k) => {
        const i = byId[l.item_id] || {};
        return (
          <View key={l.item_id} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 2, paddingBottom: space.md }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{i.name}</Text>
              <Muted style={{ fontSize: 12 }}>{qtyFmt(i.qty)} {i.unit} in stock</Muted>
            </View>
            <Field label={`Qty (${i.unit})`} value={String(l.qty ?? '')} onChangeText={(v) => set(k, { qty: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" style={{ width: 110 }} />
            {withCost && <Field label="Unit cost" value={String(l.unit_cost ?? '')} onChangeText={(v) => set(k, { unit_cost: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" style={{ width: 110 }} />}
            <Pressable onPress={() => onChange(lines.filter((_, j) => j !== k))} style={{ padding: 10, marginBottom: space.md }} accessibilityLabel="Remove">
              <Icon name="close" size={20} color={c.muted} />
            </Pressable>
          </View>
        );
      })}
      <Button small tone="secondary" icon="plus" label="Add item" onPress={() => { setQ(''); setPick(true); }} style={{ alignSelf: 'flex-start' }} />
      <Sheet visible={pick} title="Choose an item" onClose={() => setPick(false)}>
        <Field placeholder="Search" value={q} onChangeText={setQ} autoFocus />
        {found.map((i) => (
          <Pressable key={i.id} onPress={() => { onChange([...lines, { item_id: i.id, qty: '', unit_cost: withCost ? (i.avg_cost ? String(Math.round(i.avg_cost * 100) / 100) : '') : undefined }]); setPick(false); }}
            style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{i.name}</Text>
            <Muted>{qtyFmt(i.qty)} {i.unit} in stock</Muted>
          </Pressable>
        ))}
        {!found.length && <Muted>No items. Add them under Stock first.</Muted>}
      </Sheet>
    </View>
  );
}

function Receive({ items, onDone }) {
  const sup = useLoad(loadSuppliers, []);
  const [supplier, setSupplier] = useState('');
  const [ref, setRef] = useState('');
  const [person, setPerson] = useState('');
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const total = lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0);
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await rpc('receive_stock', { p_lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit_cost: l.unit_cost === '' ? null : Number(l.unit_cost) })),
        p_supplier: supplier || null, p_ref: ref || null, p_person: person || null });
      setMsg(`Received ${r.lines} item${r.lines === 1 ? '' : 's'} worth ${formatKes(r.total)}.`); setLines([]); setRef(''); onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      <LabeledChips label="Supplier" value={supplier} onChange={setSupplier} options={[{ value: '', label: 'None / cash purchase' }, ...(sup.data || []).filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))]} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Delivery note / invoice / LPO no." value={ref} onChangeText={setRef} style={{ flex: 1 }} />
        <Field label="Delivered by" value={person} onChangeText={setPerson} style={{ flex: 1 }} />
      </View>
      <SectionTitle>Items delivered</SectionTitle>
      <ItemLines items={items} lines={lines} onChange={setLines} withCost />
      {lines.length > 0 && <Muted style={{ marginTop: space.sm }}>Total {formatKes(total)}</Muted>}
      <ErrorBanner message={err} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      <Button label="Receive into store" icon="truck-delivery-outline" onPress={save} loading={busy} disabled={!lines.length || lines.some((l) => !Number(l.qty))} style={{ marginTop: space.md }} />
    </Card>
  );
}

function Issue({ items, onDone }) {
  const [dept, setDept] = useState('');
  const [person, setPerson] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await rpc('issue_stock', { p_lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })), p_department: dept, p_person: person || null, p_reason: reason || null });
      setMsg(`Issued ${r.lines} item${r.lines === 1 ? '' : 's'} to ${dept}.${r.low.length ? ` Now low: ${r.low.join(', ')}.` : ''}`); setLines([]); onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      <LabeledChips label="Issue to" value={dept} onChange={setDept} options={['Kitchen', 'Boarding', 'Science dept', 'Office', 'Games', 'Cleaning', 'Maintenance'].map((v) => ({ value: v, label: v }))} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="…or type department / class" value={dept} onChangeText={setDept} style={{ flex: 1 }} />
        <Field label="Collected by" value={person} onChangeText={setPerson} style={{ flex: 1 }} />
      </View>
      <Field label="Purpose (optional)" value={reason} onChangeText={setReason} placeholder="e.g. Lunch, Monday 12 Jan" />
      <SectionTitle>Items</SectionTitle>
      <ItemLines items={items} lines={lines} onChange={setLines} />
      <ErrorBanner message={err} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      <Button label="Issue from store" icon="export" onPress={save} loading={busy} disabled={!dept.trim() || !lines.length || lines.some((l) => !Number(l.qty))} style={{ marginTop: space.md }} />
    </Card>
  );
}

// ── Requisitions ─────────────────────────────────────────────────────────────────────────────────
function Requests({ items, can, onChanged }) {
  const c = useColors();
  const list = useLoad(async () => {
    const sid = await rpc('current_school_id');
    let q = supabase.from('store_requests').select('*').eq('school_id', sid).order('created_at', { ascending: false }).limit(200);
    if (!can) { const { data: u } = await supabase.auth.getUser(); q = q.eq('requested_by', u?.user?.id); }
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }, [can]);
  const [creating, setCreating] = useState(false);
  const [dept, setDept] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const act = async (key, fn, done) => { setBusy(key); setErr(''); setMsg(''); try { await fn(); setMsg(done); list.refresh(); onChanged(); } catch (e) { setErr(e.message); } setBusy(''); };
  const create = () => act('new', async () => {
    await rpc('request_stock', { p_department: dept, p_items: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })), p_note: note || null });
    setCreating(false); setLines([]); setNote('');
  }, 'Request sent to the store.');
  return (
    <View style={{ marginTop: space.md }}>
      <Button icon="plus" label="New request" onPress={() => setCreating(true)} style={{ alignSelf: 'flex-start' }} />
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      {(list.data || []).length === 0 && <Muted style={{ marginTop: space.md }}>No requests yet.</Muted>}
      {(list.data || []).map((r) => (
        <Card key={r.id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{r.department} · {r.requested_by_name || 'Staff'}</Text>
            <Badge label={r.status} tone={REQ_TONE[r.status]} />
          </View>
          <Muted style={{ fontSize: 12 }}>{fmtWhen(r.created_at)}{r.note ? ` · ${r.note}` : ''}{r.decided_by_name ? ` · ${r.status} by ${r.decided_by_name}` : ''}{r.decision_note ? `: ${r.decision_note}` : ''}</Muted>
          {(r.items || []).map((l) => {
            const i = byId[l.item_id] || {};
            return <Text key={l.item_id} style={[type.body, { color: c.text }]}>• {i.name || 'Item'}: {qtyFmt(l.qty)} {i.unit || ''}{can && i.qty != null && Number(i.qty) < Number(l.qty) ? `  (only ${qtyFmt(i.qty)} in stock)` : ''}</Text>;
          })}
          {['requested', 'approved'].includes(r.status) && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
              {can && <Button small icon="export" label="Issue now" loading={busy === `i${r.id}`} onPress={() => act(`i${r.id}`, () => rpc('decide_stock_request', { p_id: r.id, p_action: 'issue' }), 'Issued.')} />}
              {can && r.status === 'requested' && <Button small tone="secondary" label="Approve" loading={busy === `a${r.id}`} onPress={() => act(`a${r.id}`, () => rpc('decide_stock_request', { p_id: r.id, p_action: 'approve' }), 'Approved.')} />}
              {can && <Button small tone="ghost" label="Reject" loading={busy === `r${r.id}`} onPress={() => act(`r${r.id}`, () => rpc('decide_stock_request', { p_id: r.id, p_action: 'reject' }), 'Rejected.')} />}
              {!can && <Button small tone="ghost" label="Cancel" loading={busy === `c${r.id}`} onPress={() => act(`c${r.id}`, () => rpc('decide_stock_request', { p_id: r.id, p_action: 'cancel' }), 'Cancelled.')} />}
            </View>
          )}
        </Card>
      ))}
      <Sheet visible={creating} title="Request from the store" onClose={() => setCreating(false)}
        footer={<Button label="Send request" icon="send" onPress={create} loading={busy === 'new'} disabled={!dept.trim() || !lines.length || lines.some((l) => !Number(l.qty))} />}>
        <Field label="For (department or class)" value={dept} onChangeText={setDept} placeholder="e.g. Science dept, Form 2 East, Kitchen" />
        <ItemLines items={items} lines={lines} onChange={setLines} />
        <Field label="Note (optional)" value={note} onChangeText={setNote} style={{ marginTop: space.md }} />
      </Sheet>
    </View>
  );
}

// ── Stock take ───────────────────────────────────────────────────────────────────────────────────
function StockTake({ items, onDone }) {
  const c = useColors();
  const [counts, setCounts] = useState({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);
  const entered = Object.values(counts).filter((v) => v !== '').length;
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await rpc('stock_take', { p_counts: Object.entries(counts).filter(([, v]) => v !== '').map(([item_id, v]) => ({ item_id, counted: Number(v) })), p_note: note || null });
      setRes(r); setCounts({}); onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const sheet = async () => printHtml(reportHtml({ title: 'Stock take sheet', subtitle: new Date().toLocaleDateString('en-KE'), school: await loadSchoolDoc(),
    columns: ['Item', 'Unit', 'Location', 'System count', 'Counted', 'Difference'], rows: items.map((i) => [i.name, i.unit, i.location || '', qtyFmt(i.qty), '', '']) }), 'stock-take-sheet');
  return (
    <View style={{ marginTop: space.md }}>
      <InfoBanner message="Count what is on the shelves and enter it. Leave an item blank to skip it. Differences are posted as adjustments." />
      <Button small tone="secondary" icon="printer" label="Print count sheet" onPress={sheet} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
      {items.map((i) => {
        const v = counts[i.id] ?? '';
        const diff = v === '' ? null : Number(v) - Number(i.qty);
        return (
          <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: c.border }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{i.name}</Text>
              <Muted style={{ fontSize: 12 }}>System: {qtyFmt(i.qty)} {i.unit}{diff ? ` · difference ${diff > 0 ? '+' : ''}${qtyFmt(diff)} (${formatKes(diff * i.avg_cost)})` : ''}</Muted>
            </View>
            <Field value={v} onChangeText={(t) => setCounts({ ...counts, [i.id]: t.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" placeholder="Counted" style={{ width: 110, marginBottom: 0 }} />
          </View>
        );
      })}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="e.g. End of Term 1 count" style={{ marginTop: space.md }} />
      <ErrorBanner message={err} />
      <Button label={`Post stock take (${entered} counted)`} icon="clipboard-check-outline" onPress={save} loading={busy} disabled={!entered} />
      {res && (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{res.differences.length ? `${res.differences.length} differences, net ${formatKes(res.value)}` : 'No differences. Stock matches.'}</Text>
          {res.differences.map((r) => <Muted key={r.item}>{r.item}: system {qtyFmt(r.system)}, counted {qtyFmt(r.counted)} ({r.difference > 0 ? '+' : ''}{qtyFmt(r.difference)} {r.unit}, {formatKes(r.value)})</Muted>)}
        </Card>
      )}
    </View>
  );
}

// ── Assets ───────────────────────────────────────────────────────────────────────────────────────
function Assets({ onChanged }) {
  const c = useColors();
  const list = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const { data, error } = await supabase.from('school_assets').select('*').eq('school_id', sid).order('tag');
    if (error) throw error;
    return data || [];
  }, []);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const rows = (list.data || []).filter((a) => !q.trim() || `${a.tag} ${a.name} ${a.location || ''} ${a.assigned_to || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const save = async () => {
    setBusy(true); setErr('');
    try { await rpc('save_asset', { p: edit }); setEdit(null); list.refresh(); onChanged(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const set = (k) => (v) => setEdit({ ...edit, [k]: v });
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <Field label="Search tag, name, room or person" value={q} onChangeText={setQ} style={{ flex: 1 }} />
        <Button icon="plus" label="Add asset" onPress={() => setEdit({ category: 'furniture', condition: 'good', status: 'in_use' })} style={{ marginBottom: space.md }} />
      </View>
      <DataTable rows={rows} keyField="id" onRowPress={(a) => setEdit({ ...a, cost: a.cost ? String(a.cost) : '' })}
        empty={{ title: 'No assets yet', message: 'Record desks, computers, projectors, lab equipment, vehicles… with a tag number.' }} columns={[
          { key: 'tag', label: 'Tag' },
          { key: 'name', label: 'Asset', flex: 2, render: (a) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{a.name}</Text>
            <Muted style={{ fontSize: 12 }}>{[a.location, a.assigned_to, a.serial_no].filter(Boolean).join(' · ')}</Muted></View>) },
          { key: 'condition', label: 'Condition', render: (a) => <Badge label={a.condition} tone={a.condition === 'broken' || a.condition === 'poor' ? 'danger' : 'success'} /> },
          { key: 'status', label: 'Status', render: (a) => a.status.replace('_', ' ') },
          { key: 'cost', label: 'Cost', render: (a) => formatKes(a.cost) },
        ]} />
      <Sheet visible={!!edit} title={edit?.id ? `Asset ${edit.tag}` : 'Add asset'} onClose={() => setEdit(null)}
        footer={<Button label="Save" icon="check" onPress={save} loading={busy} disabled={!String(edit?.name || '').trim()} />}>
        {!!edit && (
          <>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Name" value={edit.name || ''} onChangeText={set('name')} style={{ flex: 2 }} placeholder="e.g. Dell laptop" />
              <Field label="Tag (blank = automatic)" value={edit.tag || ''} onChangeText={set('tag')} style={{ flex: 1 }} autoCapitalize="characters" />
            </View>
            <LabeledChips label="Category" value={edit.category} onChange={set('category')} options={ASSET_CATS} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Location / room" value={edit.location || ''} onChangeText={set('location')} style={{ flex: 1 }} />
              <Field label="Assigned to" value={edit.assigned_to || ''} onChangeText={set('assigned_to')} style={{ flex: 1 }} />
            </View>
            <LabeledChips label="Condition" value={edit.condition} onChange={set('condition')} options={['new', 'good', 'fair', 'poor', 'broken'].map((v) => ({ value: v, label: v }))} />
            <LabeledChips label="Status" value={edit.status} onChange={set('status')} options={[{ value: 'in_use', label: 'In use' }, { value: 'in_store', label: 'In store' }, { value: 'repair', label: 'Being repaired' }, { value: 'lost', label: 'Lost' }, { value: 'disposed', label: 'Disposed' }]} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Serial no." value={edit.serial_no || ''} onChangeText={set('serial_no')} style={{ flex: 1 }} />
              <Field label="Bought (YYYY-MM-DD)" value={edit.purchase_date || ''} onChangeText={set('purchase_date')} style={{ flex: 1 }} autoCapitalize="none" />
              <Field label="Cost (KES)" value={String(edit.cost ?? '')} onChangeText={(v) => set('cost')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
            </View>
            <Field label="Notes" value={edit.notes || ''} onChangeText={set('notes')} multiline />
            <ErrorBanner message={err} />
          </>
        )}
      </Sheet>
    </View>
  );
}

function Suppliers() {
  const c = useColors();
  const list = useLoad(loadSuppliers, []);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => { setBusy(true); setErr(''); try { await rpc('save_supplier', { p: edit }); setEdit(null); list.refresh(); } catch (e) { setErr(e.message); } setBusy(false); };
  const set = (k) => (v) => setEdit({ ...edit, [k]: v });
  return (
    <View style={{ marginTop: space.md }}>
      <Button icon="plus" label="Add supplier" onPress={() => setEdit({ active: true })} style={{ alignSelf: 'flex-start' }} />
      <DataTable rows={list.data || []} keyField="id" onRowPress={setEdit} empty={{ title: 'No suppliers yet', message: 'Add the people and shops you buy from.' }} columns={[
        { key: 'name', label: 'Supplier', flex: 2, render: (s) => (<View><Text style={[type.bodyStrong, { color: s.active ? c.text : c.muted }]}>{s.name}</Text>
          <Muted style={{ fontSize: 12 }}>{s.supplies || ''}</Muted></View>) },
        { key: 'phone', label: 'Phone', render: (s) => s.phone || '—' },
        { key: 'kra_pin', label: 'KRA PIN', render: (s) => s.kra_pin || '—' },
      ]} />
      <Sheet visible={!!edit} title={edit?.id ? 'Edit supplier' : 'Add supplier'} onClose={() => setEdit(null)}
        footer={<Button label="Save" onPress={save} loading={busy} disabled={!String(edit?.name || '').trim()} />}>
        {!!edit && (
          <>
            <Field label="Name" value={edit.name || ''} onChangeText={set('name')} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Field label="Phone" value={edit.phone || ''} onChangeText={set('phone')} keyboardType="phone-pad" style={{ flex: 1 }} />
              <Field label="KRA PIN" value={edit.kra_pin || ''} onChangeText={set('kra_pin')} autoCapitalize="characters" style={{ flex: 1 }} />
            </View>
            <Field label="Email" value={edit.email || ''} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" />
            <Field label="What they supply" value={edit.supplies || ''} onChangeText={set('supplies')} placeholder="e.g. Cereals, cooking gas" />
            <LabeledChips label="Status" value={edit.active === false ? 'no' : 'yes'} onChange={(v) => set('active')(v === 'yes')} options={[{ value: 'yes', label: 'Active' }, { value: 'no', label: 'Not used now' }]} />
            <ErrorBanner message={err} />
          </>
        )}
      </Sheet>
    </View>
  );
}

const REPORTS = [
  { value: 'valuation', label: 'Stock valuation' }, { value: 'consumption', label: 'Consumption by department' },
  { value: 'category', label: 'Spending by category' }, { value: 'deliveries', label: 'Deliveries' },
  { value: 'movements', label: 'All movements' }, { value: 'assets', label: 'Asset register' },
];
function Reports() {
  const [kind, setKind] = useState('valuation');
  const [range, setRange] = useState(initialRange('month'));
  const r = useLoad(() => (validRange(range) ? rpc('stores_report', { p_kind: kind, p_from: range.from, p_to: range.to }) : Promise.resolve(null)), [kind, range.from, range.to]);
  const d = r.data;
  const money = (label) => /cost|value|total|received|issued|written/i.test(label);
  const cols = d?.columns || [];
  const rows = (d?.rows || []).map((row, k) => ({ _k: k, row }));
  const print = async () => printHtml(reportHtml({ title: d.title, subtitle: ['valuation', 'assets'].includes(kind) ? 'As at today' : `${range.from} to ${range.to}`, school: await loadSchoolDoc(),
    columns: cols, rows: d.rows.map((row) => row.map((v, i) => (money(cols[i]) && typeof v === 'number' ? v : String(v ?? '')))) }), `stores-${kind}`);
  return (
    <View style={{ marginTop: space.md }}>
      <LabeledChips label="Report" value={kind} onChange={setKind} options={REPORTS} />
      {!['valuation', 'assets'].includes(kind) && <RangePicker value={range} onChange={setRange} />}
      <ErrorBanner message={r.error} />
      {d && (
        <>
          <View style={{ flexDirection: 'row', gap: 8, marginVertical: space.sm }}>
            <Button small tone="secondary" icon="printer" label="Print / PDF" onPress={print} />
            <Button small tone="secondary" icon="file-delimited-outline" label="Export CSV" onPress={() => exportTable(`stores-${kind}`, cols, d.rows)} />
          </View>
          <DataTable rows={rows} keyField="_k" empty={{ title: 'Nothing in this period' }}
            columns={cols.map((label, i) => ({ key: String(i), label, flex: i === 0 || i === 1 ? 2 : 1,
              render: (x) => (money(label) && typeof x.row[i] === 'number' ? formatKes(x.row[i]) : String(x.row[i] ?? '')) }))} />
        </>
      )}
    </View>
  );
}

