// What a student owes item by item (Tuition, Bus, Uniform …), split into this term,
// earlier terms (arrears) and terms billed ahead; plus brothers and sisters on the
// same family, for the school office.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, KV, Money } from './ui';
import { formatKes, rpc, useLoad } from './lib';

const termLabel = (r) => [r.term, r.academic_year].filter(Boolean).join(' ') || 'Fees';

/** Group the server's item rows by term, newest first, keeping only terms with something to show. */
export function groupItems(items = [], current) {
  const out = [];
  const byKey = new Map();
  items.forEach((r) => {
    const key = termLabel(r);
    if (!byKey.has(key)) {
      const g = {
        key, label: key, rows: [], due: 0, billed: 0,
        current: !!current?.term && r.term === current.term && r.academic_year === current.academic_year,
      };
      byKey.set(key, g); out.push(g);
    }
    const g = byKey.get(key);
    g.rows.push(r); g.due += Number(r.due || 0); g.billed += Number(r.billed || 0);
  });
  return out.reverse().filter((g) => g.current || g.due > 0.5);
}

/** Staff card: totals split by term type and the items still owed. */
export function FeeBreakdownCard({ adm }) {
  const d = useLoad(() => (adm ? rpc('student_fee_breakdown', { p_adm: adm }) : null), [adm]);
  const x = d.data;
  if (!adm) return null;
  if (d.error) return <ErrorBanner message={d.error} />;
  if (!x) return null;
  const groups = groupItems(x.items, x.term);
  return (
    <>
      <SectionTitle>What is owed, item by item</SectionTitle>
      <Card>
        <KV label={`This term${x.term?.term ? ` (${termLabel(x.term)})` : ''}`} value={<Money value={Math.max(x.current_due, 0)} tone={x.current_due > 0 ? 'danger' : 'success'} />} />
        <KV label="Earlier terms (arrears)" value={<Money value={Math.max(x.arrears, 0)} tone={x.arrears > 0 ? 'danger' : 'success'} />} />
        {x.upcoming > 0 && <KV label="Billed ahead" value={formatKes(x.upcoming)} />}
        <KV label={x.total_due < 0 ? 'Credit' : 'Total'} value={<Money value={Math.abs(x.total_due)} tone={x.total_due > 0 ? 'danger' : 'success'} />} strong />
      </Card>
      {groups.map((g) => (
        <View key={g.key} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <Text style={[type.bodyStrong]}>{g.label}</Text>
            {g.current ? <Badge label="this term" tone="info" /> : <Badge label="arrears" tone="danger" />}
          </View>
          <DataTable keyField="k" rows={g.rows.map((r, i) => ({ ...r, k: i }))} columns={[
            { key: 'item', label: 'Item', flex: 2 },
            { key: 'billed', label: 'Billed', money: true, align: 'right' },
            { key: 'paid', label: 'Paid', money: true, align: 'right' },
            { key: 'due', label: 'Owed', align: 'right', render: (r) => <Money value={r.due} tone={r.due > 0 ? 'danger' : 'success'} /> },
          ]} />
        </View>
      ))}
      {!groups.length && <Muted style={{ marginTop: 6 }}>Nothing billed for this term yet.</Muted>}
    </>
  );
}

/** Staff card: brothers and sisters, their balances, and linking so one parent login sees all of them. */
export function FamilyCard({ adm, canLink }) {
  const c = useColors();
  const d = useLoad(() => (adm ? rpc('student_family', { p_adm: adm }) : null), [adm]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [other, setOther] = useState('');
  const x = d.data;
  if (!adm || (!x && !d.error)) return null;
  const link = async (sib, on) => {
    setBusy(sib + on); setErr('');
    try { await rpc('link_siblings', { p_adm: adm, p_sibling: sib, p_link: on }); await d.refresh(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const linked = x?.linked || [];
  const family = linked.reduce((a, s) => a + Number(s.balance || 0), 0);
  return (
    <>
      <SectionTitle>Brothers & sisters</SectionTitle>
      <ErrorBanner message={d.error || err} />
      {x && (
        <Card>
          {linked.length === 0 && <Muted>No brothers or sisters linked.</Muted>}
          {linked.map((s) => (
            <View key={s.adm_no} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
              <View style={{ flex: 1 }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text>
                <Muted>{s.adm_no} · {s.class}{s.school_name ? ` · ${s.school_name}` : ''}</Muted>
              </View>
              <Money value={Math.max(s.balance, 0)} tone={s.balance > 0 ? 'danger' : 'success'} />
              {canLink && <Button small tone="ghost" icon="link-variant-off" label="Unlink" loading={busy === `${s.adm_no}false`} onPress={() => link(s.adm_no, false)} />}
            </View>
          ))}
          {linked.length > 0 && <Muted style={{ marginTop: 4 }}>Brothers and sisters owe {formatKes(Math.max(family, 0))} between them (not counting this student).</Muted>}
          {canLink && (x.suggested || []).length > 0 && (
            <>
              <Muted style={{ marginTop: space.sm }}>Same parent phone number — link them?</Muted>
              {(x.suggested || []).map((s) => (
                <View key={s.adm_no} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                  <Text style={[type.body, { color: c.text, flex: 1 }]}>{s.name} · {s.adm_no} · {s.class}</Text>
                  <Button small icon="link-variant" label="Link" loading={busy === `${s.adm_no}true`} onPress={() => link(s.adm_no, true)} />
                </View>
              ))}
            </>
          )}
          {canLink && (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: space.sm }}>
              <Field label="Link by admission number" value={other} onChangeText={setOther} placeholder="e.g. HC0045" autoCapitalize="characters" style={{ flex: 1 }} />
              <Button small icon="link-variant" label="Link" disabled={!other.trim()} loading={busy === `${other.trim()}true`}
                onPress={async () => { await link(other.trim(), true); setOther(''); }} style={{ marginBottom: 12 }} />
            </View>
          )}
          <InfoBanner style={{ marginTop: space.sm }} message={`Linked children show on the same parent login, and the parent can switch between them. ${x.parent_accounts ? `${x.parent_accounts} parent login(s) for this student.` : 'No parent has signed up for this student yet.'}`} />
        </Card>
      )}
    </>
  );
}
