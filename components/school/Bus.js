// Bus register: the conductor, driver or transport office marks each rider on and off the bus,
// records who collected a child at drop-off, and parents get a message each time.
// Also the parent's trip history and printable QR bus cards.
//
// Marking works from the list or by typing / scanning the admission number. The bus cards carry a QR
// code ("ADM:HC0001"); a hardware or phone QR scanner that types into the search box works today.
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { FinPage, Sheet } from '../finance/ui';
import { classesOf, loadRoster, loadSchoolDoc, useLoad } from '../finance/lib';
import { busCardsHtml, printHtml } from '../finance/docs';
import { Segments } from './ui';
import { flushSms, rpc, todayKE } from './lib';

const TYPE_LABEL = { morning: 'Morning pick-up', afternoon: 'Afternoon drop-off', special: 'Special trip' };
const hhmm = (v) => (v ? new Date(v).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : '');

/** Today's trips the caller can mark. */
export default function BusRegister({ navigation }) {
  const c = useColors();
  const [day, setDay] = useState(todayKE());
  const trips = useLoad(() => rpc('my_register_trips', { p_day: day }), [day]);
  return (
    <FinPage title="Bus register" subtitle="Mark children on and off the bus. Parents are told straight away."
      refreshing={trips.refreshing} onRefresh={trips.refresh} error={trips.error} loading={trips.data === undefined}
      actions={<Button small tone="secondary" icon="card-account-details-outline" label="Print bus cards" onPress={() => navigation.navigate('SchBusCards')} />}>
      <Field label="Day" value={day} onChangeText={setDay} style={{ width: 160, marginTop: space.md }} autoCapitalize="none" />
      {(trips.data || []).length === 0 && <InfoBanner message="No trips for you on this day. Trips appear here when you are the driver, the assigned conductor or in the transport office." />}
      {(trips.data || []).map((t) => (
        <Card key={t.id} onPress={() => navigation.navigate('SchBusTrip', { tripId: t.id })} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={t.trip_type === 'afternoon' ? 'home-import-outline' : 'school-outline'} size={26} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{t.route || 'Route'} · {TYPE_LABEL[t.trip_type] || t.trip_type}</Text>
              <Muted>{t.bus || 'No bus'} · {t.riders} riders · {t.on_board} on board · {t.dropped} dropped</Muted>
            </View>
            <Badge label={t.status} tone={t.status === 'completed' ? 'success' : t.status === 'scheduled' ? 'neutral' : 'info'} />
          </View>
        </Card>
      ))}
    </FinPage>
  );
}

/** One trip's register. */
export function BusTrip({ tripId }) {
  const c = useColors();
  const m = useLoad(() => rpc('trip_manifest', { p_trip: tripId }), [tripId]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('waiting');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [collect, setCollect] = useState(null);   // rider being handed over

  const trip = m.data?.trip;
  const riders = m.data?.riders || [];
  const stateOf = (r) => (r.no_show ? 'no_show' : r.alighted ? 'dropped' : r.boarded ? 'on' : 'waiting');
  const counts = useMemo(() => riders.reduce((a, r) => ({ ...a, [stateOf(r)]: (a[stateOf(r)] || 0) + 1 }), {}), [riders]);
  const shown = riders.filter((r) => (filter === 'all' || stateOf(r) === filter)
    && (!q.trim() || `${r.name} ${r.adm_no} ${r.class} ${r.stop || ''}`.toLowerCase().includes(q.trim().toLowerCase().replace(/^adm:/, ''))));

  const act = async (adm, action, extra = {}) => {
    setBusy(`${adm}:${action}`); setErr(''); setMsg('');
    try {
      const r = await rpc('mark_rider', { p_trip: tripId, p_adm: adm, p_action: action, ...extra });
      setMsg(`${r.name || r.adm_no}: ${action === 'board' ? 'on the bus' : action === 'alight' ? 'off the bus' : action === 'no_show' ? 'not at the pick-up point' : 'mark cleared'}`);
      setQ('');
      await m.refresh();
      flushSms();
      return true;
    } catch (e) { setErr(e.message); return false; } finally { setBusy(''); }
  };
  // Typed or scanned admission number: next sensible step for that child.
  const quick = async () => {
    const code = q.trim().replace(/^adm:/i, '');
    if (!code) return;
    const r = riders.find((x) => x.adm_no.toLowerCase() === code.toLowerCase());
    if (r && needsCollector(r)) { setCollect(r); return; }
    await act(code, r && r.boarded && !r.alighted ? 'alight' : 'board');
  };
  const needsCollector = (r) => trip?.trip_type === 'afternoon' && r.leg === 'dropoff' && r.boarded && !r.alighted;

  if (m.data === undefined) return <FinPage title="Bus register" loading />;
  return (
    <FinPage title={trip ? `${trip.route || 'Trip'} · ${TYPE_LABEL[trip.trip_type] || trip.trip_type}` : 'Bus register'}
      subtitle={trip ? `${trip.bus || 'No bus'} · ${trip.trip_date} · ${trip.status}` : ''} refreshing={m.refreshing} onRefresh={m.refresh} error={m.error}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Waiting" value={String(counts.waiting || 0)} icon="account-clock-outline" tone="warning" />
        <StatTile label="On the bus" value={String(counts.on || 0)} icon="bus" tone="info" />
        <StatTile label="Dropped" value={String(counts.dropped || 0)} icon="check-circle-outline" tone="success" />
        <StatTile label="No-show" value={String(counts.no_show || 0)} icon="account-cancel-outline" tone="danger" />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.sm }}>
        <Field label="Search, type or scan admission no." value={q} onChangeText={setQ} style={{ flex: 1 }} autoCapitalize="characters"
          onSubmitEditing={quick} returnKeyType="go" placeholder="e.g. HC0012" />
        <Button label="Mark" icon="check" onPress={quick} disabled={!q.trim()} style={{ marginBottom: space.md }} />
      </View>
      <Segments value={filter} onChange={setFilter} options={[
        { value: 'waiting', label: `Waiting ${counts.waiting || 0}` }, { value: 'on', label: `On bus ${counts.on || 0}` },
        { value: 'dropped', label: `Dropped ${counts.dropped || 0}` }, { value: 'all', label: 'All' },
      ]} />
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <View style={{ marginTop: space.sm }}>
        {shown.length === 0 && <Muted>No one here.</Muted>}
        {shown.map((r) => {
          const st = stateOf(r);
          return (
            <View key={`${r.adm_no}-${r.leg}`} style={[styles.row, { borderColor: c.border, backgroundColor: c.card }]}>
              <View style={{ flex: 1 }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
                <Muted>{r.adm_no} · {r.class}{r.stop ? ` · ${r.stop}` : ''}{r.leg === 'dropoff' ? ' · drop-off' : ''}</Muted>
                {(r.boarded_at || r.alighted_at) && (
                  <Muted style={{ fontSize: 12 }}>
                    {r.boarded_at ? `On ${hhmm(r.boarded_at)}` : ''}{r.alighted_at ? ` · Off ${hhmm(r.alighted_at)}` : ''}
                    {r.collected_by ? ` · Collected by ${r.collected_by}${r.collected_relation ? ` (${r.collected_relation})` : ''}` : ''}
                  </Muted>
                )}
              </View>
              {st === 'waiting' && (
                <>
                  <Button small tone="secondary" label="Absent" onPress={() => act(r.adm_no, 'no_show')} loading={busy === `${r.adm_no}:no_show`} />
                  <Button small label="On bus" icon="bus" onPress={() => act(r.adm_no, 'board')} loading={busy === `${r.adm_no}:board`} />
                </>
              )}
              {st === 'on' && (
                <Button small tone="success" label={needsCollector(r) ? 'Hand over' : 'Off bus'} icon="exit-run"
                  onPress={() => (needsCollector(r) ? setCollect(r) : act(r.adm_no, 'alight'))} loading={busy === `${r.adm_no}:alight`} />
              )}
              {(st === 'dropped' || st === 'no_show') && (
                <>
                  <Badge label={st === 'dropped' ? 'Done' : 'No-show'} tone={st === 'dropped' ? 'success' : 'danger'} />
                  <Button small tone="ghost" label="Undo" onPress={() => act(r.adm_no, 'undo')} loading={busy === `${r.adm_no}:undo`} />
                </>
              )}
            </View>
          );
        })}
      </View>
      <CollectSheet rider={collect} onClose={() => setCollect(null)}
        onSave={async (v) => { if (await act(collect.adm_no, 'alight', v)) setCollect(null); }} busy={!!busy} />
    </FinPage>
  );
}

function CollectSheet({ rider, onClose, onSave, busy }) {
  const c = useColors();
  const [name, setName] = useState('');
  const [rel, setRel] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  React.useEffect(() => { setName(''); setRel(''); setPhone(''); setNote(''); setErr(''); }, [rider?.adm_no]);
  if (!rider) return null;
  const guardians = (rider.guardians || []).filter((g) => g.name);
  const save = () => {
    if (name.trim().length < 2) { setErr('Enter the name of the person collecting.'); return; }
    onSave({ p_collected_by: name.trim(), p_relation: rel.trim() || null, p_phone: phone.trim() || null, p_note: note.trim() || null });
  };
  return (
    <Sheet visible title={`Hand over ${rider.name}`} subtitle="Who collected the child at the drop-off point?" onClose={onClose}
      footer={<Button label="Save hand-over" icon="check" onPress={save} loading={busy} />}>
      {guardians.length > 0 && (
        <>
          <SectionTitle>Known guardians</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space.md }}>
            {guardians.map((g) => (
              <Pressable key={`${g.name}-${g.phone}`} onPress={() => { setName(g.name); setRel(g.relation || ''); setPhone(g.phone || ''); }}
                style={[styles.chip, { borderColor: name === g.name ? c.primary : c.border, backgroundColor: c.card }]}>
                <Icon name="account-check-outline" size={16} color={c.primary} />
                <Text style={[type.label, { color: c.text, marginLeft: 4 }]}>{g.name}{g.relation ? ` (${g.relation})` : ''}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      {guardians.length > 0 && name && !guardians.some((g) => g.name === name) && (
        <InfoBanner tone="warning" message="This person is not on the family's contact list. Check their ID and call the parent if unsure." style={{ marginBottom: space.md }} />
      )}
      <Field label="Collected by (name)" value={name} onChangeText={setName} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Relationship" value={rel} onChangeText={setRel} placeholder="Mother, uncle, house help…" style={{ flex: 1 }} />
        <Field label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" style={{ flex: 1 }} />
      </View>
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. walked home with sibling" />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

/** Printable QR bus cards for a class (or the whole school). */
export function BusCards() {
  const roster = useLoad(() => loadRoster(), []);
  const [cls, setCls] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const classes = classesOf(roster.data || []);
  const list = (roster.data || []).filter((s) => !cls || s.class === cls);
  const print = async () => {
    setBusy(true); setErr('');
    try { await printHtml(busCardsHtml(list, await loadSchoolDoc()), `bus-cards-${cls || 'all'}`); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <FinPage title="Bus cards" subtitle="Each card has a QR code with the admission number. Laminate and clip to the school bag."
      loading={roster.data === undefined} error={roster.error}>
      <Segments value={cls} onChange={setCls} options={[{ value: '', label: 'All' }, ...classes.slice(0, 12).map((k) => ({ value: k, label: k }))]} />
      {classes.length > 12 && <Field label="Class" value={cls} onChangeText={setCls} style={{ marginTop: space.sm }} />}
      <Muted style={{ marginTop: space.sm }}>{list.length} cards</Muted>
      <ErrorBanner message={err} />
      <Button label="Print / save PDF" icon="printer" onPress={print} loading={busy} disabled={!list.length} style={{ marginTop: space.md }} />
    </FinPage>
  );
}

/** Parent / student: the child's bus trips (on, off, who collected). */
export function TripHistory({ admNo }) {
  const c = useColors();
  const h = useLoad(() => rpc('child_trip_history', { p_adm: admNo || null, p_days: 60 }), [admNo]);
  const rows = h.data || [];
  return (
    <FinPage title="Bus trip history" subtitle="Every trip in the last 60 days: when your child got on and off, and who collected them."
      refreshing={h.refreshing} onRefresh={h.refresh} error={h.error} loading={h.data === undefined}>
      {rows.length === 0 && <InfoBanner message="No bus trips recorded yet." style={{ marginTop: space.md }} />}
      {rows.map((t) => {
        const a = t.alerts || {};
        return (
          <Card key={t.trip_id} style={{ marginTop: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name={t.trip_type === 'afternoon' ? 'home-import-outline' : 'school-outline'} size={22} color={c.primary} />
              <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>
                {new Date(`${t.trip_date}T12:00:00`).toLocaleDateString('en-KE', { weekday: 'short', day: 'numeric', month: 'short' })} · {TYPE_LABEL[t.trip_type] || t.trip_type}
              </Text>
              {t.no_show ? <Badge label="Not on bus" tone="danger" /> : t.alighted_at ? <Badge label="Completed" tone="success" /> : null}
            </View>
            <Muted>{t.route || ''}{t.bus ? ` · ${t.bus}` : ''}</Muted>
            <View style={{ marginTop: 6 }}>
              {a.approaching && <Line icon="bell-ring-outline" text={`Bus nearby alert ${hhmm(a.approaching)}`} c={c} />}
              {t.boarded_at && <Line icon="bus" text={`Got on ${hhmm(t.boarded_at)}`} c={c} />}
              {a.arrived_school && <Line icon="school-outline" text={`Bus at school ${hhmm(a.arrived_school)}`} c={c} />}
              {t.alighted_at && <Line icon="exit-run" text={`Got off ${hhmm(t.alighted_at)}`} c={c} />}
              {a.dropped_off && !t.alighted_at && <Line icon="map-marker-check-outline" text={`Bus at drop-off ${hhmm(a.dropped_off)}`} c={c} />}
              {t.collected_by && <Line icon="account-check-outline" text={`Collected by ${t.collected_by}${t.collected_relation ? ` (${t.collected_relation})` : ''}`} c={c} />}
            </View>
          </Card>
        );
      })}
    </FinPage>
  );
}
const Line = ({ icon, text, c }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
    <Icon name={icon} size={16} color={c.muted} /><Text style={[type.body, { color: c.text }]}>{text}</Text>
  </View>
);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: radius.md, padding: space.sm, marginBottom: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 6 },
});
