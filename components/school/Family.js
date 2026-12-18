// Parents with more than one child at the school (or at another campus): see every child's
// balance, switch which child the app shows, and add a brother or sister whose details
// at the school match this parent's phone number or email.
import React, { useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { clearQueryCache } from '../../app/queryClient';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { FinPage, Money } from '../finance/ui';
import { formatKes, useLoad } from '../finance/lib';
import { rpc } from './lib';

/**
 * Show another child: the server records the choice and updates the login's details, then the
 * session is refreshed so every screen reads the new child, saved data is cleared, and the app
 * reopens at its home screen.
 */
export async function switchChild(navigation, admNo) {
  await rpc('switch_child', { p_adm: admNo });
  await supabase.auth.refreshSession();
  await clearQueryCache();
  if (Platform.OS === 'web' && typeof window !== 'undefined') { window.location.reload(); return; }
  let root = navigation;
  while (root?.getParent?.()) root = root.getParent();
  const state = root?.getState?.();
  const home = state?.routes?.[state.index]?.name;
  if (home) root.dispatch(CommonActions.reset({ index: 0, routes: [{ name: home }] }));
}

export default function MyChildren({ navigation }) {
  const c = useColors();
  const d = useLoad(() => rpc('my_children'), []);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const x = d.data || {};
  const kids = x.children || [];
  const total = kids.reduce((a, k) => a + Math.max(Number(k.balance) || 0, 0), 0);
  const arrears = kids.reduce((a, k) => a + Math.max(Number(k.arrears) || 0, 0), 0);

  const run = async (key, fn) => {
    setBusy(key); setErr('');
    try { await fn(); } catch (e) { setErr(e.message); }
    setBusy('');
  };

  return (
    <FinPage title="My children" subtitle="Every child on your account. Choose which one the app shows."
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined} maxWidth={760}>
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {kids.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
          <StatTile label="Children" value={String(kids.length)} icon="account-child-outline" tone="primary" />
          <StatTile label="Fees owed (all)" value={formatKes(total)} icon="cash-clock" tone={total > 0 ? 'warning' : 'success'} />
          {arrears > 0 && <StatTile label="From earlier terms" value={formatKes(arrears)} icon="alert-outline" tone="danger" />}
        </View>
      )}

      <SectionTitle>Children</SectionTitle>
      {kids.map((k) => (
        <Card key={k.adm_no} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {k.profile_image
              ? <Image source={{ uri: k.profile_image }} style={{ width: 40, height: 40, borderRadius: 20 }} />
              : <Icon name="account-circle-outline" size={40} color={k.active ? c.primary : c.muted} />}
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{k.name}</Text>
              <Muted style={{ fontSize: 12 }}>{k.adm_no} · {k.class}{k.school_name ? ` · ${k.school_name}` : ''}</Muted>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                <Muted style={{ fontSize: 12 }}>{Number(k.balance) > 0 ? 'Owes' : 'Fees'}</Muted>
                {Number(k.balance) > 0 ? <Money value={k.balance} tone="danger" /> : <Text style={[type.label, { color: c.success }]}>paid up</Text>}
              </View>
            </View>
            {k.active ? <Badge label="Showing now" tone="info" />
              : <Button small icon="swap-horizontal" label="Show" loading={busy === k.adm_no}
                  onPress={() => run(k.adm_no, () => switchChild(navigation, k.adm_no))} />}
          </View>
          {!k.home && !k.active && (
            <Button small tone="ghost" icon="link-variant-off" label="Remove from my account" style={{ alignSelf: 'flex-start', marginTop: 4 }}
              loading={busy === `rm${k.adm_no}`}
              onPress={() => run(`rm${k.adm_no}`, async () => { await rpc('unlink_child', { p_adm: k.adm_no }); await d.refresh(); })} />
          )}
        </Card>
      ))}

      {(x.suggestions || []).length > 0 && (
        <>
          <SectionTitle>Add a brother or sister</SectionTitle>
          <Muted style={{ marginBottom: space.sm }}>These children have your phone number or email on their school record.</Muted>
          {(x.suggestions || []).map((s) => (
            <Card key={s.adm_no} style={{ marginBottom: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text>
                  <Muted style={{ fontSize: 12 }}>{s.adm_no} · {s.class}{s.school_name ? ` · ${s.school_name}` : ''}</Muted>
                </View>
                <Button small icon="plus" label="Add" loading={busy === `add${s.adm_no}`}
                  onPress={() => run(`add${s.adm_no}`, async () => { await rpc('link_child', { p_adm: s.adm_no }); await d.refresh(); })} />
              </View>
            </Card>
          ))}
        </>
      )}

      <InfoBanner style={{ marginTop: space.md }}
        message="Don't see a child? Ask the school office to link brothers and sisters to your account. Each child's notices, fees, results and reports show when you switch to them." />
    </FinPage>
  );
}
