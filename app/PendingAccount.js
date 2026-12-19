// Shown to someone who signed up without an invite code: they can see nothing of the
// school until the office lets them in, or they enter a code here.
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Screen from '../components/layout/Screen';
import { useColors, space } from '../constants/theme';
import { type } from '../constants/typography';
import { Button, Card, ErrorBanner, Field, InfoBanner, Muted } from '../components/ui/kit';
import { FinPage } from '../components/finance/ui';
import { rpc } from '../components/finance/lib';
import { useUser } from './context/UserContext';
import { signOutOfApp } from './utils/signOut';

const HOME = { teacher: 'TeacherTabs', parent: 'Home', student: 'Home', driver: 'DriverHome', admin: 'AdminHome' };
const CHECK_MS = 30000;

export default function PendingAccount({ navigation }) {
  const c = useColors();
  const { session, user, refreshProfile } = useUser();
  const [s, setS] = useState(undefined);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const check = useCallback(async () => {
    try {
      const r = await rpc('my_signup');
      setS(r); setErr('');
      if (r?.status === 'approved') await refreshProfile();
    } catch (e) { setErr(e.message); }
  }, [refreshProfile]);

  useEffect(() => {
    if (!session) return undefined;
    check();
    const t = setInterval(check, CHECK_MS);
    return () => clearInterval(t);
  }, [session?.user?.id, check]); // eslint-disable-line react-hooks/exhaustive-deps

  // Let in, or signed out: go where the account belongs.
  useEffect(() => {
    if (!session) navigation.replace('SignIn');
    else if (user?.id === session.user.id && HOME[user.role]) navigation.replace(HOME[user.role]);
  }, [session, user, navigation]);

  const act = async (key, fn) => { setBusy(key); setErr(''); try { await fn(); } catch (e) { setErr(e.message); } setBusy(''); };
  const enter = () => act('code', async () => {
    if (await rpc('signup_use_code', { p_code: code })) await refreshProfile();
    else setErr('That code is wrong, already used or expired. Check it, or ask the school for a new one.');
  });
  const rejected = s?.status === 'rejected';
  return (
    <Screen maxWidth={620}>
      <FinPage title="Almost there" maxWidth={620} loading={s === undefined && !err}>
        <Card style={{ marginTop: space.md, alignItems: 'center' }}>
          <Icon name={rejected ? 'account-cancel-outline' : 'account-clock-outline'} size={48} color={rejected ? c.danger : c.primary} />
          <Text style={[type.heading, { color: c.text, textAlign: 'center', marginTop: space.sm }]}>
            {s === null ? 'This account is not linked to a school' : rejected ? `${s.school} did not approve this account` : s ? `Waiting for ${s.school}` : 'Checking…'}
          </Text>
          <Muted style={{ textAlign: 'center', marginTop: 6 }}>
            {s === null ? 'Sign out and sign up again, or ask the school office for help.'
              : rejected ? 'If this is a mistake, call the school office.'
              : 'The school office checks who each person is before opening an account. This page opens the app by itself once they approve you.'}
          </Muted>
          {!!s?.note && <InfoBanner tone="warning" message={s.note} style={{ marginTop: space.sm }} />}
          {!!s?.contact_info && <Muted style={{ marginTop: 6 }}>School contact: {s.contact_info}</Muted>}
        </Card>
        {!!s && (
          <Card style={{ marginTop: space.sm }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>Have an invite code?</Text>
            <Muted style={{ marginBottom: space.sm }}>The code the school gave you lets you in straight away.</Muted>
            <Field label="Invite code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="e.g. K7PM3XQA" />
            <Button label="Use the code" icon="key-outline" loading={busy === 'code'} disabled={code.replace(/[^A-Za-z0-9]/g, '').length < 8} onPress={enter} />
          </Card>
        )}
        <ErrorBanner message={err} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.md }}>
          <Button tone="secondary" icon="refresh" label="Check again" loading={busy === 'check'} onPress={() => act('check', check)} />
          <Button tone="ghost" icon="logout" label="Sign out" loading={busy === 'out'} onPress={() => act('out', signOutOfApp)} />
        </View>
      </FinPage>
    </Screen>
  );
}
