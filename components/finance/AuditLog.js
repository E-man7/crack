// Tamper-evident trail: every change to money records — who, what, when, old → new.
import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Chips, Field, Muted } from '../ui/kit';
import { FinPage, RangePicker, Toolbar, initialRange, validRange } from './ui';
import { addDays, exportTable, fmtDateTime, formatKes, rpc, useLoad } from './lib';

const ENTITY_LABEL = {
  fee_payments: 'Receipts', fees: 'Fee balances', finance_requests: 'Approvals', fee_adjustments: 'Adjustments', invoices: 'Invoices',
  expenses: 'Expenses', other_income: 'Other income', finance_settings: 'Settings', fee_structure: 'Fee structure', fee_items: 'Fee items',
  school_bank_accounts: 'Bank accounts', school_mobile_payments: 'M-PESA details', bank_deposits: 'Deposits', cash_days: 'Cash days',
  student_discounts: 'Discounts', sponsors: 'Sponsors', payment_plans: 'Plans', budgets: 'Budget', suppliers: 'Suppliers',
};
const RISKY = /void|delete|reopen|books|bank|mobile|discount|waiver|refund|transfer|settings|structure/i;

const show = (v) => (v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function describe(r) {
  const d = r.details || {};
  if (r.action === 'update') {
    return Object.entries(d).filter(([, v]) => v && typeof v === 'object' && 'from' in v)
      .slice(0, 8).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${show(v.from)} → ${show(v.to)}`).join(' · ');
  }
  if (d.reason) return `Reason: ${d.reason}${d.from !== undefined ? ` · ${show(d.from)} → ${show(d.to)}` : ''}`;
  return Object.entries(d).filter(([k, v]) => v != null && typeof v !== 'object' && !/(^id|_id|_at)$/.test(k))
    .slice(0, 8).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ');
}

export default function AuditLog() {
  const c = useColors();
  const [range, setRange] = useState(initialRange('week'));
  const [entity, setEntity] = useState('all');
  const [risky, setRisky] = useState(false);
  const [q, setQ] = useState('');
  const ok = validRange(range);
  const { data, error, loading, refreshing, refresh } = useLoad(async () => {
    if (!ok) return [];
    const sid = await rpc('current_school_id');
    let query = supabase.from('finance_audit').select('*').eq('school_id', sid)
      .gte('at', `${range.from}T00:00:00+03:00`).lt('at', `${addDays(range.to, 1)}T00:00:00+03:00`).order('at', { ascending: false }).limit(2000);
    if (entity !== 'all') query = query.eq('entity', entity);
    const { data: rows, error: e } = await query;
    if (e) throw e;
    return rows || [];
  }, [range.from, range.to, ok, entity]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((r) => (!risky || RISKY.test(`${r.action} ${r.entity}`))
      && (!s || [r.actor_name, r.action, r.adm_no, r.entity_id, JSON.stringify(r.details)].some((x) => String(x || '').toLowerCase().includes(s))));
  }, [data, risky, q]);
  const entities = useMemo(() => [...new Set((data || []).map((r) => r.entity))], [data]);

  return (
    <FinPage title="Audit trail" subtitle="Every change to money records. Nobody — not even the Director — can edit or delete these entries."
      refreshing={refreshing} onRefresh={refresh} error={error} loading={loading}
      actions={<Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
        onPress={() => exportTable('finance-audit', ['When', 'Who', 'Action', 'Record', 'Record id', 'Adm No', 'Amount', 'Details'],
          rows.map((r) => [r.at, r.actor_name, r.action, r.entity, r.entity_id, r.adm_no, r.amount, JSON.stringify(r.details)]))} />}>
      <RangePicker value={range} onChange={setRange} style={{ marginTop: space.md }} />
      <Chips value={entity} onChange={setEntity} style={{ marginTop: space.sm }}
        options={[{ value: 'all', label: 'Everything' }, ...[...new Set([...entities, ...(entity !== 'all' ? [entity] : [])])].map((e) => ({ value: e, label: ENTITY_LABEL[e] || e }))]} />
      <Toolbar>
        <Chips value={risky} onChange={setRisky} options={[{ value: false, label: 'All changes' }, { value: true, label: 'Sensitive only', icon: 'shield-alert-outline' }]} />
      </Toolbar>
      <Field placeholder="Search person, action, adm no, receipt…" value={q} onChangeText={setQ} />
      <Muted>{rows.length} entries</Muted>
      {rows.slice(0, 500).map((r) => (
        <Card key={r.id} style={{ marginTop: space.sm, borderLeftWidth: 4, borderLeftColor: RISKY.test(`${r.action} ${r.entity}`) ? c.warning : c.border }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{r.action.replace(/[._]/g, ' ')} · {ENTITY_LABEL[r.entity] || r.entity}</Text>
            <Muted>{fmtDateTime(r.at)}</Muted>
          </View>
          <Muted>{r.actor_name || 'System'}{r.adm_no ? ` · ${r.adm_no}` : ''}{r.amount != null ? ` · ${formatKes(r.amount)}` : ''}</Muted>
          {!!describe(r) && <Text style={[type.caption, { color: c.text, marginTop: 4 }]} numberOfLines={4}>{describe(r)}</Text>}
        </Card>
      ))}
      {rows.length > 500 && <Muted style={{ marginTop: space.sm }}>Showing 500 of {rows.length}. Narrow the dates or export.</Muted>}
    </FinPage>
  );
}
