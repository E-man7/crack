// Suppliers / payees: contacts, KRA PIN, bank details, what we owe and have paid.
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import supabase from '../../app/supabase';
import { space } from '../../constants/theme';
import { Button, ErrorBanner, Field, Muted, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, Sheet, StatusBadge, Toolbar } from './ui';
import { exportTable, fmtDate, formatKes, rpc, useFinancePerms, useLoad } from './lib';

const EMPTY = { name: '', phone: '', email: '', kra_pin: '', bank_details: '', notes: '' };

export default function Suppliers() {
  const perms = useFinancePerms() || {};
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState('');
  const { data, error, loading, refreshing, refresh, reload } = useLoad(() => rpc('supplier_overview'), []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((r) => !s || [r.name, r.phone, r.kra_pin].some((x) => String(x || '').toLowerCase().includes(s)));
  }, [data, q]);
  const owed = rows.reduce((a, r) => a + Number(r.owed || 0), 0);
  return (
    <FinPage title="Suppliers" subtitle="Who the school buys from, what is owed and what has been paid."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<>
        {perms.can_manage && <Button label="Add supplier" icon="plus" small onPress={() => setEdit({ ...EMPTY })} />}
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
          onPress={() => exportTable('suppliers', ['Name', 'Phone', 'Email', 'KRA PIN', 'Bank details', 'Owed', 'Paid', 'Waiting approval', 'Last paid'],
            rows.map((r) => [r.name, r.phone, r.email, r.kra_pin, r.bank_details, r.owed, r.paid, r.pending, r.last_paid]))} />
      </>}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 }}>
        <StatTile label="Suppliers" value={String(rows.length)} icon="truck-outline" />
        <StatTile label="Approved, not yet paid" value={formatKes(owed)} icon="cash-clock" tone="warning" />
      </View>
      <Field placeholder="Search name, phone, KRA PIN" value={q} onChangeText={setQ} style={{ marginTop: space.sm }} />
      <DataTable rows={rows} onRowPress={(r) => setEdit(r)} empty={{ title: 'No suppliers yet' }} columns={[
        { key: 'name', label: 'Supplier', flex: 2 },
        { key: 'phone', label: 'Phone', render: (r) => r.phone || '—' },
        { key: 'kra_pin', label: 'KRA PIN', render: (r) => r.kra_pin || '—', hideOnCard: true },
        { key: 'owed', label: 'Owed', money: true, align: 'right' },
        { key: 'paid', label: 'Paid', money: true, align: 'right' },
        { key: 'last_paid', label: 'Last paid', render: (r) => (r.last_paid ? fmtDate(r.last_paid) : '—') },
        { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.active ? 'active' : 'cancelled'} label={r.active ? 'Active' : 'Hidden'} /> },
      ]} />
      <SupplierSheet value={edit} canEdit={perms.can_manage} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </FinPage>
  );
}

function SupplierSheet({ value, canEdit, onClose, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastId, setLastId] = useState(undefined);
  if (value && value.id !== lastId) { setLastId(value.id); setF({ ...EMPTY, ...value }); setErr(''); }
  if (!value) return null;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (extra = {}) => {
    if (!f.name.trim()) { setErr('Enter the name'); return; }
    setBusy(true); setErr('');
    const row = { name: f.name.trim(), phone: f.phone || null, email: f.email || null, kra_pin: (f.kra_pin || '').toUpperCase() || null,
      bank_details: f.bank_details || null, notes: f.notes || null, ...extra };
    const sid = await rpc('current_school_id');
    const { error } = value.id ? await supabase.from('suppliers').update(row).eq('id', value.id)
      : await supabase.from('suppliers').insert({ ...row, school_id: sid });
    setBusy(false);
    if (error) setErr(error.message); else onSaved();
  };
  return (
    <Sheet visible title={value.id ? value.name : 'New supplier'} onClose={onClose}
      footer={canEdit ? <>
        {value.id && <Button label={value.active ? 'Hide' : 'Use again'} tone="ghost" onPress={() => save({ active: !value.active })} style={{ marginRight: 8 }} />}
        <Button label="Save" onPress={() => save()} loading={busy} /></> : null}>
      {value.id && (
        <Toolbar style={{ marginTop: 0, marginBottom: space.md }}>
          <KV label="Owed" value={formatKes(value.owed)} /><KV label="Paid" value={formatKes(value.paid)} /><KV label="Waiting approval" value={formatKes(value.pending)} />
        </Toolbar>
      )}
      <Field label="Name" value={f.name} onChangeText={set('name')} editable={canEdit} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Phone" value={f.phone || ''} onChangeText={set('phone')} keyboardType="phone-pad" style={{ flex: 1 }} editable={canEdit} />
        <Field label="KRA PIN" value={f.kra_pin || ''} onChangeText={set('kra_pin')} autoCapitalize="characters" style={{ flex: 1 }} editable={canEdit} />
      </View>
      <Field label="Email" value={f.email || ''} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" editable={canEdit} />
      <Field label="Bank / M-PESA details" value={f.bank_details || ''} onChangeText={set('bank_details')} multiline editable={canEdit} />
      <Field label="Notes" value={f.notes || ''} onChangeText={set('notes')} multiline editable={canEdit} />
      {!canEdit && <Muted>Only the Bursar, School Admin or Director can edit suppliers.</Muted>}
      <ErrorBanner message={err} />
    </Sheet>
  );
}
