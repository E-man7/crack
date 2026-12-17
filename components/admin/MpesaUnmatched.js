// Fee desk: M-PESA payments that couldn't be matched to a student (wrong or
// missing account number). The bursar assigns each to a student, or marks it
// as not a fee payment.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space, radius } from '../../constants/theme';
import { type } from '../../constants/typography';
import { formatKes } from '../../utils/director';
import { confirmAsync } from '../../utils/classroom';
import { Badge, Button, Card, ErrorBanner, Field, Muted, SectionTitle } from '../ui/kit';

export default function MpesaUnmatched({ students, onResolved, refreshKey }) {
  const c = useColors();
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [assigning, setAssigning] = useState(null);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('mpesa_transactions')
      .select('id, trans_id, source, amount, bill_ref, msisdn, payer_name, trans_time, note, created_at')
      .eq('status', 'unmatched')
      .order('created_at', { ascending: false })
      .limit(100);
    if (err) {
      if (err.code !== '42P01') setError(err.message); // table missing = not migrated yet
      setRows([]);
      return;
    }
    setRows(data || []);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const ignore = async (row) => {
    if (!(await confirmAsync('Not a fee payment?', `${formatKes(row.amount)} (${row.trans_id}) will be removed from this list without crediting any student.`, 'Mark', true))) return;
    const { error: err } = await supabase.rpc('resolve_mpesa_transaction', { p_id: row.id, p_adm_no: null });
    if (err) setError(err.message); else load();
  };

  if (!rows.length && !error) return null;

  return (
    <>
      <SectionTitle right={<Badge label={String(rows.length)} tone="warning" />}>Unmatched M-PESA payments</SectionTitle>
      <Muted style={{ marginBottom: space.sm }}>
        Paid to your paybill with an account number that isn't a student's admission number. Assign each one to the right student.
      </Muted>
      <ErrorBanner message={error} />
      {rows.map((r) => (
        <Card key={r.id} style={{ marginBottom: space.sm }}>
          <View style={styles.row}>
            <View style={{ flex: 1, marginRight: 8, minWidth: 180 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(r.amount)} · {r.trans_id}</Text>
              <Muted>
                {[r.payer_name, r.msisdn, r.bill_ref ? `Account "${r.bill_ref}"` : 'No account number',
                  new Date(r.trans_time || r.created_at).toLocaleString()].filter(Boolean).join(' · ')}
              </Muted>
              {!!r.note && <Muted>{r.note}</Muted>}
            </View>
            <Button label="Assign" small icon="account-arrow-right" onPress={() => setAssigning(r)} style={{ marginRight: 8 }} />
            <Button label="Not fees" small tone="secondary" onPress={() => ignore(r)} />
          </View>
        </Card>
      ))}
      <AssignModal
        row={assigning}
        students={students}
        onClose={() => setAssigning(null)}
        onDone={async (res) => { setAssigning(null); await load(); onResolved?.(res); }}
      />
    </>
  );
}

function AssignModal({ row, students, onClose, onDone }) {
  const c = useColors();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [suggested, setSuggested] = useState([]);

  useEffect(() => {
    if (!row) return;
    setQuery(''); setPicked(null); setError(''); setSuggested([]);
    // Ranked guesses from the account text, phone, payer name and amount.
    supabase.rpc('suggest_students', { p_ref: row.bill_ref, p_phone: row.msisdn, p_name: row.payer_name, p_amount: row.amount })
      .then(({ data }) => setSuggested(data || []));
  }, [row]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return students.filter((s) => s.adm_no.toLowerCase().includes(q) || (s.name || '').toLowerCase().includes(q)).slice(0, 8);
  }, [query, students]);

  const save = async () => {
    if (!picked) { setError('Pick a student.'); return; }
    setSaving(true);
    const { data, error: err } = await supabase.rpc('resolve_mpesa_transaction', { p_id: row.id, p_adm_no: picked.adm_no });
    setSaving(false);
    if (err) { setError(err.message); return; }
    onDone({ ...data, adm_no: picked.adm_no, amount: row.amount, reference: row.trans_id });
  };

  return (
    <Modal visible={!!row} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Card style={styles.sheet}>
          <Text style={[type.title, { color: c.text }]}>Assign payment</Text>
          {row && <Muted style={{ marginTop: 4 }}>{formatKes(row.amount)} · {row.trans_id}{row.payer_name ? ` · ${row.payer_name}` : ''}</Muted>}
          {suggested.length > 0 && !query && (
            <>
              <Text style={[type.label, { color: c.text, marginTop: space.md, marginBottom: 6 }]}>Likely students</Text>
              {suggested.map((s) => (
                <Pressable key={s.adm_no} onPress={() => setPicked(s)} accessibilityRole="radio" accessibilityState={{ selected: picked?.adm_no === s.adm_no }}
                  style={[styles.option, { borderColor: picked?.adm_no === s.adm_no ? c.primary : c.border }]}>
                  <Text style={[type.body, { color: c.text }]}>{s.name} · {s.adm_no} · {s.class}</Text>
                  <Muted>{s.score}% · {(s.reasons || []).join(' · ')} · balance {formatKes(s.balance)}</Muted>
                </Pressable>
              ))}
            </>
          )}
          <Field placeholder="Or search name or admission number" value={query} onChangeText={(v) => { setQuery(v); setPicked(null); }}
            autoCorrect={false} style={{ marginTop: space.md }} />
          {matches.map((s) => (
            <Pressable key={s.adm_no} onPress={() => setPicked(s)} accessibilityRole="radio" accessibilityState={{ selected: picked?.adm_no === s.adm_no }}
              style={[styles.option, { borderColor: picked?.adm_no === s.adm_no ? c.primary : c.border }]}>
              <Text style={[type.body, { color: c.text }]}>{s.name}</Text>
              <Muted>{s.adm_no} · {s.class}</Muted>
            </Pressable>
          ))}
          <ErrorBanner message={error} />
          <View style={styles.actions}>
            <Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
            <Button label="Assign and issue receipt" icon="check" onPress={save} loading={saving} disabled={!picked} />
          </View>
        </Card>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: space.lg },
  sheet: { width: '100%', maxWidth: 480, borderRadius: radius.lg },
  option: { borderWidth: 1, borderRadius: radius.md, padding: 10, marginBottom: 6 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: space.md },
});
