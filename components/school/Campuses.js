// Several campuses under one Director: see them all side by side, switch between them, add a new
// campus or link an existing school with a code from its Director.
import React, { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, Sheet } from '../finance/ui';
import { clearPermsCache, clearSchoolDocCache, formatKes, loadRoster, useLoad } from '../finance/lib';
import { clearQueryCache } from '../../app/queryClient';
import { clearStaffToolsCache, rpc, todayKE, useStaffTools } from './lib';

/** Switch campus, wipe every cache that holds the old school's data, and reopen the app at its home screen. */
export async function switchCampus(navigation, schoolId) {
  await rpc('switch_campus', { p_school: schoolId });
  await clearQueryCache();
  clearStaffToolsCache(); clearPermsCache(); clearSchoolDocCache();
  loadRoster(true).catch(() => {});
  if (Platform.OS === 'web' && typeof window !== 'undefined') { window.location.reload(); return; }
  let root = navigation;
  while (root?.getParent?.()) root = root.getParent();
  const state = root?.getState?.();
  const home = state?.routes?.[state.index]?.name;
  if (home) root.dispatch(CommonActions.reset({ index: 0, routes: [{ name: home }] }));
}

/** Small bar under page titles: which campus is open, tap to change. Hidden for single-school users. */
export function CampusBar({ navigation }) {
  const c = useColors();
  const tools = useStaffTools();
  if (!tools?.staff || !(tools.campuses > 0 || tools.can_add_campus)) return null;
  const away = tools.home_school_id && tools.school_id !== tools.home_school_id;
  return (
    <Pressable onPress={() => navigation.navigate('SchCampuses')} accessibilityRole="button"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm, padding: 10, borderRadius: radius.md,
        borderWidth: 1, borderColor: away ? c.warning : c.border, backgroundColor: away ? `${c.warning}14` : c.card }}>
      <Icon name="domain" size={20} color={away ? c.warning : c.primary} />
      <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]} numberOfLines={1}>{tools.school_name || 'This school'}</Text>
      <Text style={[type.label, { color: c.primary }]}>{tools.campuses > 0 ? 'Switch campus' : 'Campuses'}</Text>
      <Icon name="chevron-right" size={18} color={c.muted} />
    </Pressable>
  );
}

export default function Campuses({ navigation }) {
  const c = useColors();
  const tools = useStaffTools();
  const [day] = useState(todayKE());
  const list = useLoad(() => rpc('my_campuses'), []);
  const over = useLoad(() => rpc('group_overview', { p_day: day }).catch(() => []), [day]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [sheet, setSheet] = useState(null);   // 'new' | 'link' | 'code'
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [made, setMade] = useState(null);
  const campuses = list.data || [];
  const rows = over.data || [];
  const sum = (k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

  const open = async (id) => {
    setBusy(id); setErr('');
    try { await switchCampus(navigation, id); } catch (e) { setErr(e.message); setBusy(''); }
  };
  const run = async (key, fn) => {
    setBusy(key); setErr(''); setMsg('');
    try { await fn(); await list.refresh(); await over.refresh(); clearStaffToolsCache(); } catch (e) { setErr(e.message); }
    setBusy('');
  };

  return (
    <FinPage title="Campuses" subtitle="All your schools in one account. Open a campus to work in it; everything you see and do then applies to that campus."
      refreshing={list.refreshing} onRefresh={() => { list.refresh(); over.refresh(); }} error={list.error} loading={list.data === undefined}
      actions={tools?.can_add_campus ? (
        <>
          <Button small icon="plus" label="New campus" onPress={() => { setName(''); setSheet('new'); }} />
          <Button small tone="secondary" icon="link-variant" label="Link existing school" onPress={() => { setCode(''); setSheet('link'); }} />
        </>
      ) : null}>
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}

      {rows.length > 1 && (
        <>
          <SectionTitle>All campuses today</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
            <StatTile label="Students" value={String(sum('students'))} icon="account-school-outline" tone="primary" />
            <StatTile label={`Present (${sum('marked')} marked)`} value={String(sum('present'))} icon="account-check-outline" tone="success" />
            <StatTile label="Collected today" value={formatKes(sum('collected_today'))} icon="cash-multiple" tone="success" />
            <StatTile label="This month" value={formatKes(sum('collected_month'))} icon="calendar-month" tone="primary" />
            <StatTile label="Outstanding fees" value={formatKes(sum('outstanding'))} icon="cash-clock" tone="warning" />
          </View>
          <DataTable rows={rows} keyField="school_id" onRowPress={(r) => r.school_id !== tools?.school_id && open(r.school_id)} columns={[
            { key: 'name', label: 'Campus', flex: 2, render: (r) => (<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>{r.home && <Badge label="home" tone="neutral" />}
              {r.school_id === tools?.school_id && <Badge label="open" tone="info" />}</View>) },
            { key: 'students', label: 'Students' },
            { key: 'present', label: 'Present', render: (r) => (r.marked ? `${r.present} (${Math.round((r.present * 100) / Math.max(r.marked, 1))}%)` : 'not marked') },
            { key: 'absent', label: 'Absent' },
            { key: 'collected_today', label: 'Fees today', render: (r) => formatKes(r.collected_today) },
            { key: 'collected_month', label: 'Month', render: (r) => formatKes(r.collected_month) },
            { key: 'outstanding', label: 'Outstanding', render: (r) => formatKes(r.outstanding) },
            { key: 'repeated_absence', label: 'Repeat absence' },
          ]} />
        </>
      )}

      <SectionTitle>Open a campus</SectionTitle>
      {campuses.map((k) => (
        <Card key={k.school_id} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={k.home ? 'home-city-outline' : 'domain'} size={24} color={k.current ? c.primary : c.muted} />
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{k.name}</Text>
              <Muted style={{ fontSize: 12 }}>{k.students} students · {k.role}{k.home ? ' · your home school' : ''}</Muted>
            </View>
            {k.current ? <Badge label="Open now" tone="info" />
              : <Button small label="Open" icon="login" onPress={() => open(k.school_id)} loading={busy === k.school_id} />}
            {!k.home && !k.current && (
              <Button small tone="ghost" icon="link-variant-off" label="Remove" loading={busy === `rm${k.school_id}`}
                onPress={() => run(`rm${k.school_id}`, async () => { await rpc('leave_campus', { p_school: k.school_id }); setMsg(`${k.name} removed from your account.`); })} />
            )}
          </View>
        </Card>
      ))}
      {tools?.is_director && (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>Join this school to another Director’s group</Text>
          <Muted>Make a one-time code (valid 2 days) and give it to the Director who should also manage {tools.school_name || 'this school'}.</Muted>
          <Button small tone="secondary" icon="key-variant" label="Make a link code" style={{ marginTop: space.sm, alignSelf: 'flex-start' }} loading={busy === 'code'}
            onPress={() => run('code', async () => { setMade(await rpc('campus_link_code')); setSheet('code'); })} />
        </Card>
      )}
      {(tools?.group || tools?.can_add_campus) && (
        <Card style={{ marginTop: space.md }} onPress={() => navigation.navigate('SchGroup')} accessibilityLabel="School group">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name="office-building-marker-outline" size={24} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{tools?.group ? tools.group.name : 'Run your campuses as a group'}</Text>
              <Muted>{tools?.group ? 'Group reports, approvals, setup for all branches, transfers, head-office staff.' : 'Head office, group reports and approvals, one paybill, shared fee setup, student transfers.'}</Muted>
            </View>
            <Icon name="chevron-right" size={20} color={c.muted} />
          </View>
        </Card>
      )}
      <InfoBanner style={{ marginTop: space.md }} message="Each campus keeps its own students, staff, fees, M-PESA and bank details. Admission numbers must be different across campuses (use a prefix per campus, e.g. HC0001 and KS0001). Class-teaching screens stay on the school where you teach." />

      <Sheet visible={sheet === 'new'} title="New campus" subtitle="You become its School Director. Then open it and add its staff, classes and fees as usual." onClose={() => setSheet(null)}
        footer={<Button label="Create campus" icon="check" loading={busy === 'new'} disabled={name.trim().length < 3}
          onPress={() => run('new', async () => { const r = await rpc('create_campus', { p_name: name }); setSheet(null); setMsg(`${r.name} created. Tap Open to set it up.`); })} />}>
        <Field label="Campus / school name" value={name} onChangeText={setName} placeholder="e.g. Hillcrest Academy – Kisumu" autoFocus />
      </Sheet>
      <Sheet visible={sheet === 'link'} title="Link an existing school" subtitle="Ask that school’s Director to make a link code (Campuses → Make a link code)." onClose={() => setSheet(null)}
        footer={<Button label="Link school" icon="link-variant" loading={busy === 'link'} disabled={code.trim().length < 6}
          onPress={() => run('link', async () => { const r = await rpc('link_campus', { p_code: code }); setSheet(null); setMsg(`${r.name} is now one of your campuses.`); })} />}>
        <Field label="Link code" value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="ABCD-1234" autoCapitalize="characters" autoFocus />
      </Sheet>
      <Sheet visible={sheet === 'code' && !!made} title="Link code" subtitle={made ? `Gives another Director full Director access to ${made.school}.` : ''} onClose={() => setSheet(null)}
        footer={<Button tone="secondary" icon="content-copy" label="Copy" onPress={() => Clipboard.setStringAsync(made?.code || '')} />}>
        <Text selectable style={[type.display, { color: c.text, textAlign: 'center', letterSpacing: 4 }]}>{made?.code}</Text>
        <Muted style={{ textAlign: 'center' }}>Valid until {made ? new Date(made.expires_at).toLocaleString('en-KE') : ''}. Works once.</Muted>
        <InfoBanner tone="warning" message="Only share this with someone who should manage this school, including its payment details." style={{ marginTop: space.md }} />
      </Sheet>
    </FinPage>
  );
}
