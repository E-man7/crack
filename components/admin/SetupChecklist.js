// School setup checklist: what a new school still has to do before parents,
// teachers and drivers can use the app, with a button for each step.
import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useFocusEffect } from '@react-navigation/native';
import supabase from '../../app/supabase';
import Screen from '../layout/Screen';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Muted, SectionTitle, SkeletonList, StatTile, Title } from '../ui/kit';

// go: where the step's button takes the user, as { tab } (a tab of the
// current navigator) — the screen passes a handler.
const STEPS = [
  { key: 'terms', title: 'Add the term dates', icon: 'calendar-range', done: (s) => s.terms > 0,
    detail: 'Term 1–3 opening, half-term and closing dates. Fees, reports and the attendance register follow them.', action: 'calendar' },
  { key: 'teachers', title: 'Import teachers', icon: 'human-male-board', done: (s) => s.teachers > 0,
    detail: 'TSC number, name and subjects. Then send them invite codes: School → Accounts & invites.', action: 'import:teachers' },
  { key: 'students', title: 'Import students', icon: 'account-school', done: (s) => s.students > 0,
    detail: 'Admission number, name, class and a parent phone. Then send parents invite codes: School → Accounts & invites.', action: 'import:students' },
  { key: 'fees', title: "Import this term's fees", icon: 'cash-multiple', done: (s) => s.fees > 0,
    detail: 'What each learner owes this term and what they have paid so far.', action: 'import:fees' },
  { key: 'payment_methods', title: 'Add how parents pay', icon: 'cellphone-nfc', done: (s) => s.payment_methods > 0,
    detail: 'Your M-PESA paybill / till and bank account, shown to parents on the Fees screen.', action: 'payments', optional: true },
  { key: 'admins', title: 'Add office staff', icon: 'badge-account-horizontal-outline', done: (s) => s.admins > 1,
    detail: 'Bursar, secretary or transport manager accounts, each with their own Admin ID.', action: 'staff', optional: true },
  { key: 'transport', title: 'Set up transport', icon: 'bus-school', done: (s) => s.buses > 0 && s.drivers > 0,
    detail: 'Buses, drivers (with phone numbers) and routes. Invite drivers with a code from School → Accounts & invites.', action: 'transport', optional: true },
];

export default function SetupChecklist({ schoolName, onAction }) {
  const c = useColors();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('school_setup_status');
    if (err) setError(err.message);
    else { setStatus(data || {}); setError(''); }
  }, []);

  // Reload whenever the tab is opened (e.g. after an import).
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const required = STEPS.filter((s) => !s.optional);
  const doneCount = status ? required.filter((s) => s.done(status)).length : 0;

  return (
    <Screen bottom={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Title>{schoolName || 'Your school'}</Title>
        <Muted style={{ marginTop: 4 }}>
          {status ? `${doneCount} of ${required.length} setup steps done` : 'Loading…'}
        </Muted>
        <ErrorBanner message={error} onRetry={onRefresh} style={{ marginTop: space.md }} />

        {!status ? <SkeletonList count={3} style={{ marginTop: space.lg }} /> : (
          <>
            <View style={styles.stats}>
              <StatTile label="Students" value={String(status.students ?? 0)} icon="account-school" />
              <StatTile label="Teachers" value={String(status.teachers ?? 0)} icon="human-male-board" tone="info" />
              <StatTile label="Classes" value={String(status.classes ?? 0)} icon="google-classroom" tone="success" />
              <StatTile label="Buses" value={String(status.buses ?? 0)} icon="bus-school" tone="warning" />
            </View>

            <SectionTitle>Setup</SectionTitle>
            {STEPS.map((step) => {
              const done = step.done(status);
              return (
                <Card key={step.key} style={{ marginBottom: space.sm }}>
                  <View style={styles.row}>
                    <View style={[styles.icon, { backgroundColor: done ? c.successSoft : c.primarySoft }]}>
                      <MaterialCommunityIcons name={done ? 'check' : step.icon} size={22} color={done ? c.success : c.primary} />
                    </View>
                    <View style={{ flex: 1, marginHorizontal: space.md }}>
                      <View style={styles.titleRow}>
                        <Text style={[type.bodyStrong, { color: c.text, marginRight: 6 }]}>{step.title}</Text>
                        {step.optional && <Badge label="Optional" />}
                      </View>
                      <Muted style={{ marginTop: 2 }}>{step.detail}</Muted>
                    </View>
                    {onAction && (
                      <Button
                        label={done ? 'Open' : 'Start'}
                        small
                        tone={done ? 'secondary' : 'primary'}
                        onPress={() => onAction(step.action)}
                      />
                    )}
                  </View>
                </Card>
              );
            })}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: 48, width: '100%', maxWidth: 1000, alignSelf: 'center' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  icon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
