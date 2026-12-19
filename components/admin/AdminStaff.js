// Office staff accounts (bursar, secretary, school admin, transport manager)
// and teachers' school roles. Each office admin gets an Admin ID (A0001…)
// that they use to sign up and sign in.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import supabase from '../../app/supabase';
import Screen from '../layout/Screen';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { confirmAsync, notify } from '../../utils/classroom';
import {
  Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, SkeletonList, Title,
} from '../ui/kit';

const ADMIN_ROLES = ['Bursar', 'Accounts Clerk', 'Secretary', 'Transport Manager', 'Boarding Master', 'Matron', 'Nurse', 'Librarian', 'Storekeeper', 'School Admin'];
const ROLE_HELP = {
  Bursar: 'Runs the finance office: billing, payments, receipts, expenses, reports. Voids and discounts need approval.',
  'Accounts Clerk': 'Records payments and other income, prints receipts and statements. Cannot bill, discount or spend.',
  Secretary: 'Imports and updates students and teachers.',
  'Transport Manager': 'Buses, drivers, routes and trips.',
  'Boarding Master': 'Dormitories and beds, roll call, approves exeats, pocket money.',
  Matron: 'Boarding welfare: dorms, roll call, exeats, sick bay and pocket money.',
  Nurse: 'Sick bay: records visits and treatment; parents are told.',
  Librarian: 'Library: catalogue, issues and returns, class textbook sets, overdue books and fines.',
  Storekeeper: 'Stores: receives deliveries, issues stock to departments, stock takes, asset register.',
  'School Admin': 'Everything, including adding office staff.',
};

export default function AdminStaff({ canManage }) {
  const c = useColors();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('Bursar');
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(null);
  const [me, setMe] = useState(null);

  const load = useCallback(async () => {
    const [{ data, error: err }, { data: mine }] = await Promise.all([
      supabase.from('admin_roles').select('id, name, role, admid, phone, teacher_tsc_number').order('role'),
      supabase.rpc('my_admin'),
    ]);
    if (err) { setError(err.message); return; }
    setRows(data || []);
    setMe(mine);
    setError('');
  }, []);

  useEffect(() => { load(); }, [load]);

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const office = useMemo(() => (rows || []).filter((r) => !r.teacher_tsc_number), [rows]);
  const teachers = useMemo(() => (rows || []).filter((r) => r.teacher_tsc_number), [rows]);

  const add = async () => {
    if (!name.trim()) { setError('Enter the person\'s name.'); return; }
    setSaving(true);
    const { data, error: err } = await supabase.rpc('add_school_admin', { p_name: name.trim(), p_role: role, p_phone: phone.trim() || null });
    setSaving(false);
    if (err) { setError(err.message); return; }
    // Their code; without it they would wait for approval.
    const { data: codes } = await supabase.rpc('signup_invite', { p_role: 'admin', p_keys: [data] });
    setCreated({ name: name.trim(), role, admid: data, code: codes?.[0]?.code });
    setName(''); setPhone('');
    load();
  };

  const remove = async (r) => {
    const ok = await confirmAsync('Remove this role?', `${r.name} will lose ${r.role} access.`, 'Remove', true);
    if (!ok) return;
    const { error: err } = await supabase.from('admin_roles').delete().eq('id', r.id);
    if (err) notify('Could not remove', err.message);
    load();
  };

  return (
    <Screen bottom={false}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        <Title>Staff & roles</Title>
        <ErrorBanner message={error} onRetry={onRefresh} style={{ marginTop: space.md }} />

        {canManage && (
          <Card style={{ marginTop: space.md }}>
            <Text style={[type.heading, { color: c.text }]}>Add office staff</Text>
            <Muted style={{ marginTop: 4 }}>
              They sign up in the app with the invite code shown after you add them.
            </Muted>
            <View style={{ marginTop: space.md }}>
              <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" />
              <Field label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
              <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Role</Text>
              <Chips value={role} onChange={setRole} options={ADMIN_ROLES} />
              <Muted style={{ marginTop: 6 }}>{ROLE_HELP[role]}</Muted>
              <Button label="Add" icon="account-plus" onPress={add} loading={saving} style={{ marginTop: space.md, alignSelf: 'flex-start' }} />
            </View>
            {created && (
              <InfoBanner tone="success" icon="key-outline" style={{ marginTop: space.md }}
                message={`${created.name} (${created.role}) — Admin ID ${created.admid}${created.code ? `, invite code ${created.code}. Give them the code to sign up; they sign in with the Admin ID.` : '. They sign up with this ID, then you approve them under School → Accounts & invites.'}`} />
            )}
          </Card>
        )}

        <SectionTitle>Office staff</SectionTitle>
        {!rows ? <SkeletonList count={2} /> : !office.length ? (
          <EmptyState icon="badge-account-horizontal-outline" title="No office staff yet" message="Add a bursar or secretary above." />
        ) : office.map((r) => (
          <Card key={r.id} style={{ marginBottom: space.sm }}>
            <View style={styles.row}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
                <Muted>Admin ID {r.admid || '—'}{r.phone ? ` · ${r.phone}` : ''}</Muted>
              </View>
              <Badge label={r.role} tone="primary" style={{ marginRight: 8 }} />
              {canManage && r.id !== me?.id && <Button label="Remove" small tone="secondary" onPress={() => remove(r)} />}
            </View>
          </Card>
        ))}

        <SectionTitle>Teachers with school roles</SectionTitle>
        <Muted style={{ marginBottom: space.sm }}>The School Director gives teachers roles (Dean, Exam Officer…) from the Director area.</Muted>
        {rows && !teachers.length ? <Muted>None yet.</Muted> : teachers.map((r) => (
          <Card key={r.id} style={{ marginBottom: space.sm }}>
            <View style={styles.row}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
                <Muted>TSC {r.teacher_tsc_number}</Muted>
              </View>
              <Badge label={r.role} tone="info" />
            </View>
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: 48, width: '100%', maxWidth: 1000, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
