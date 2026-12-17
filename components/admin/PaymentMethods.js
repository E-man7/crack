// How parents pay: the school's M-PESA paybill / till and bank accounts.
// Parents see these on their Fees screen with their child's admission
// number as the account / reference.
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import supabase from '../../app/supabase';
import Screen from '../layout/Screen';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { confirmAsync } from '../../utils/classroom';
import {
  Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, SkeletonList, Title,
} from '../ui/kit';
import MpesaSettings from './MpesaSettings';
import { useFinancePerms } from '../finance/lib';

export default function PaymentMethods() {
  const c = useColors();
  const [schoolId, setSchoolId] = useState(null);
  const [banks, setBanks] = useState(null);
  const [mobile, setMobile] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [kind, setKind] = useState('mobile');
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  // Only the School Director changes where money goes (paybill, bank, M-PESA keys).
  const perms = useFinancePerms();
  const canEdit = !!perms?.can_edit_payment_details;

  const load = useCallback(async () => {
    try {
      const { data: sid, error: e1 } = await supabase.rpc('current_school_id');
      if (e1) throw e1;
      setSchoolId(sid);
      const [b, m] = await Promise.all([
        supabase.from('school_bank_accounts').select('*').eq('school_id', sid),
        supabase.from('school_mobile_payments').select('*').eq('school_id', sid),
      ]);
      if (b.error) throw b.error;
      if (m.error) throw m.error;
      setBanks(b.data || []);
      setMobile(m.data || []);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load payment methods.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setError('');
    let table; let row;
    if (kind === 'mobile') {
      const number = String(form.paybill_number || '').replace(/\s/g, '');
      if (!/^\d{5,7}$/.test(number)) { setError('Enter the paybill or till number (5–7 digits).'); return; }
      table = 'school_mobile_payments';
      row = {
        school_id: schoolId, provider: form.provider || 'M-PESA', paybill_number: number,
        account_reference: form.account_reference?.trim() || null, is_primary: !mobile?.length,
      };
    } else {
      if (!form.bank_name?.trim() || !form.account_number?.trim() || !form.account_name?.trim()) {
        setError('Bank, account name and account number are required.'); return;
      }
      table = 'school_bank_accounts';
      row = {
        school_id: schoolId, bank_name: form.bank_name.trim(), account_name: form.account_name.trim(),
        account_number: form.account_number.trim(), branch: form.branch?.trim() || null, is_primary: !banks?.length,
      };
    }
    setSaving(true);
    const { error: err } = await supabase.from(table).insert(row);
    setSaving(false);
    if (err) { setError(err.message); return; }
    setForm({});
    load();
  };

  const remove = async (table, id, label) => {
    if (!(await confirmAsync('Remove?', `Parents will no longer see ${label}.`, 'Remove', true))) return;
    const { error: err } = await supabase.from(table).delete().eq('id', id);
    if (err) setError(err.message);
    load();
  };

  const loading = banks === null || mobile === null;

  return (
    <Screen bottom={false}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        <Title>How parents pay</Title>
        <Muted style={{ marginTop: 4 }}>Shown to parents on the Fees screen. The child's admission number is the account number / reference.</Muted>
        <ErrorBanner message={error} style={{ marginTop: space.md }} />

        {perms && !canEdit && (
          <InfoBanner icon="shield-lock-outline" style={{ marginTop: space.md }}
            message="Payment details are locked. Only the School Director can add or change the paybill, bank accounts and M-PESA keys." />
        )}

        <MpesaSettings />

        {canEdit && <Card style={{ marginTop: space.md }}>
          <Chips value={kind} onChange={(v) => { setKind(v); setForm({}); }}
            options={[{ value: 'mobile', label: 'M-PESA paybill / till', icon: 'cellphone' }, { value: 'bank', label: 'Bank account', icon: 'bank' }]} />
          <View style={{ marginTop: space.md }}>
            {kind === 'mobile' ? (
              <>
                <Field label="Paybill or till number" value={form.paybill_number || ''} onChangeText={set('paybill_number')} keyboardType="number-pad" />
                <Field label="Instructions for parents (optional)" value={form.account_reference || ''} onChangeText={set('account_reference')}
                  hint={'e.g. "Use admission number as account number"'} />
              </>
            ) : (
              <>
                <Field label="Bank" value={form.bank_name || ''} onChangeText={set('bank_name')} placeholder="e.g. KCB, Equity" />
                <Field label="Account name" value={form.account_name || ''} onChangeText={set('account_name')} />
                <Field label="Account number" value={form.account_number || ''} onChangeText={set('account_number')} />
                <Field label="Branch (optional)" value={form.branch || ''} onChangeText={set('branch')} />
              </>
            )}
            <Button label="Add" icon="plus" onPress={save} loading={saving} disabled={!schoolId} style={{ alignSelf: 'flex-start' }} />
          </View>
        </Card>}

        <SectionTitle>Saved</SectionTitle>
        {loading ? <SkeletonList count={2} /> : !banks.length && !mobile.length ? (
          <EmptyState icon="credit-card-off-outline" title="No payment methods yet" message="Add your paybill so parents know where to pay." />
        ) : (
          <>
            {mobile.map((m) => (
              <Card key={`m${m.id}`} style={{ marginBottom: space.sm }}>
                <View style={styles.row}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={[type.bodyStrong, { color: c.text }]}>{m.provider || 'M-PESA'} {m.paybill_number}</Text>
                    {!!m.account_reference && <Muted>{m.account_reference}</Muted>}
                  </View>
                  {m.is_primary && <Badge label="Main" tone="success" style={{ marginRight: 8 }} />}
                  {canEdit && <Button label="Remove" small tone="secondary" onPress={() => remove('school_mobile_payments', m.id, `paybill ${m.paybill_number}`)} />}
                </View>
              </Card>
            ))}
            {banks.map((b) => (
              <Card key={`b${b.id}`} style={{ marginBottom: space.sm }}>
                <View style={styles.row}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={[type.bodyStrong, { color: c.text }]}>{b.bank_name} · {b.account_number}</Text>
                    <Muted>{b.account_name}{b.branch ? ` · ${b.branch}` : ''}</Muted>
                  </View>
                  {b.is_primary && <Badge label="Main" tone="success" style={{ marginRight: 8 }} />}
                  {canEdit && <Button label="Remove" small tone="secondary" onPress={() => remove('school_bank_accounts', b.id, `${b.bank_name} ${b.account_number}`)} />}
                </View>
              </Card>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: 48, width: '100%', maxWidth: 900, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
