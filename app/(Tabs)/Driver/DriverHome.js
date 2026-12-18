// Driver's screen: today's trips for this driver, big Start / Depart / End
// buttons, and the live-location status. Starting a trip turns on location
// sharing while this app is open (utils/driverTracking.js); ending it turns it off.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Modal, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import { signOutOfApp } from '../../utils/signOut';
import Screen from '../../../components/layout/Screen';
import { useTheme } from '../../ThemeContext';
import { confirmAsync, notify } from '../../../utils/classroom';
import {
  getActiveTripId, getTrackingStatus, isTrackingRunning, onTrackingStatus,
  resumeDriverTracking, startDriverTracking, stopDriverTracking,
} from '../../../utils/driverTracking';
import { useT } from '../../../utils/i18n';
import AppSettings from '../../../components/settings/AppSettings';
import { BusTrip } from '../../../components/school/Bus';

const RUNNING = ['boarding', 'active', 'at_stop'];
const STATUS_COLOR = {
  scheduled: '#6b7280', boarding: '#f59e0b', active: '#10b981', at_stop: '#3b82f6',
  completed: '#6b7280', cancelled: '#ef4444',
};

const timeOf = (iso) => (iso
  ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  : '—');

const agoText = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  return `${Math.round(s / 60)} min ago`;
};

export default function DriverHome() {
  const { isDarkMode, toggleTheme } = useTheme();
  const t = useT();
  const c = isDarkMode
    ? { bg: '#181A20', card: '#23262F', text: '#F3F4F6', muted: '#9CA3AF', border: '#2F3340' }
    : { bg: '#F8F9FA', card: '#FFFFFF', text: '#111827', muted: '#6B7280', border: '#E5E7EB' };

  const [driver, setDriver] = useState(null);
  const [trips, setTrips] = useState([]);
  const [registerTrip, setRegisterTrip] = useState(null); // trip id whose rider register is open
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [sharing, setSharing] = useState(false);
  const [sharingTrip, setSharingTrip] = useState(null);
  const [lastPing, setLastPing] = useState(null);
  const [, setTick] = useState(0); // re-render "x s ago"
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const [{ data: me, error: meErr }, { data: list, error: tripsErr }] = await Promise.all([
        supabase.rpc('my_driver'),
        supabase.rpc('my_driver_trips', {}),
      ]);
      if (meErr) throw meErr;
      if (tripsErr) throw tripsErr;
      if (!mounted.current) return;
      setDriver(me);
      setTrips(Array.isArray(list) ? list : []);
      setLoadError('');
    } catch (err) {
      if (mounted.current) setLoadError(err.message || 'Could not load your trips.');
    }
  }, []);

  const refreshSharing = useCallback(async () => {
    const [running, tripId, status] = await Promise.all([
      isTrackingRunning(), getActiveTripId(), getTrackingStatus(),
    ]);
    if (!mounted.current) return;
    setSharing(running && !!tripId);
    setSharingTrip(tripId);
    setLastPing(status);
  }, []);

  useEffect(() => {
    mounted.current = true;
    (async () => {
      // Pick up sharing for a trip that was running when the app was closed.
      try { await resumeDriverTracking(); } catch { /* driver can tap Share location */ }
      await Promise.all([load(), refreshSharing()]);
      if (mounted.current) setLoading(false);
    })();
    const unsub = onTrackingStatus((s) => {
      setLastPing(s);
      refreshSharing();
    });
    const poll = setInterval(() => { load(); refreshSharing(); }, 30000);
    const tick = setInterval(() => setTick((n) => n + 1), 5000);
    return () => {
      mounted.current = false;
      unsub();
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load, refreshSharing]);

  // Stop sharing if the trip being shared is no longer running (ended by the
  // office, or by GPS reaching the last stop).
  useEffect(() => {
    if (!sharing || !sharingTrip || loading) return;
    const t = trips.find((x) => x.id === sharingTrip);
    if (t && !RUNNING.includes(t.status)) {
      stopDriverTracking().then(refreshSharing);
    }
  }, [trips, sharing, sharingTrip, loading, refreshSharing]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), refreshSharing()]);
    setRefreshing(false);
  };

  const run = async (trip, fn) => {
    if (busyId) return;
    setBusyId(trip.id);
    try {
      await fn();
    } catch (err) {
      notify('Could not do that', err.message || String(err));
    } finally {
      await Promise.all([load(), refreshSharing()]);
      if (mounted.current) setBusyId(null);
    }
  };

  const rpc = async (name, tripId) => {
    const { error } = await supabase.rpc(name, { p_trip_id: tripId });
    if (error) throw new Error(error.message);
  };

  const startTrip = (trip) => run(trip, async () => {
    const other = trips.find((t) => t.id !== trip.id && RUNNING.includes(t.status));
    if (other) throw new Error(`End your running trip (${other.route_name || 'route'}) first.`);
    await rpc('start_trip', trip.id);
    try {
      await startDriverTracking(trip.id);
    } catch (err) {
      notify('Trip started, location is off', `${err.message}\n\nTap "Share location" on the trip to try again.`);
    }
  });

  const shareLocation = (trip) => run(trip, () => startDriverTracking(trip.id));

  const depart = (trip) => run(trip, () => rpc('depart_trip', trip.id));

  const endTrip = async (trip) => {
    const ok = await confirmAsync(t('driver.endConfirm'), t('driver.endConfirmBody'), t('driver.end'), true);
    if (!ok) return;
    run(trip, async () => {
      await rpc('complete_trip', trip.id);
      await stopDriverTracking();
    });
  };

  const signOut = async () => {
    const ok = await confirmAsync(t('common.signOutConfirm'), t('driver.signOutBody'), t('common.signOut'), true);
    if (!ok) return;
    await stopDriverTracking();
    await signOutOfApp();
    if (Platform.OS === 'web') window.location.href = '/';
  };

  const running = trips.find((t) => RUNNING.includes(t.status));
  const upcoming = trips.filter((t) => t.status === 'scheduled');
  const done = trips.filter((t) => ['completed', 'cancelled'].includes(t.status));

  const renderTrip = (trip) => {
    const isRunning = RUNNING.includes(trip.status);
    const isSharingThis = sharing && sharingTrip === trip.id;
    const busy = busyId === trip.id;
    return (
      <View key={trip.id} style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.route, { color: c.text }]} numberOfLines={1}>{trip.route_name || 'Route'}</Text>
          <View style={[styles.badge, { backgroundColor: `${STATUS_COLOR[trip.status]}22` }]}>
            <Text style={[styles.badgeText, { color: STATUS_COLOR[trip.status] }]}>{t(`driver.status.${trip.status}`, null, trip.status)}</Text>
          </View>
        </View>
        <Text style={[styles.meta, { color: c.muted }]}>
          {t(`driver.type.${trip.trip_type}`, null, trip.trip_type)} · {timeOf(trip.scheduled_start)}
          {trip.bus_plate ? ` · ${trip.bus_plate}` : ''}
        </Text>
        <View style={styles.statsRow}>
          <Stat icon="map-marker-multiple" label={t('driver.stops')} value={trip.stop_count ?? 0} c={c} />
          <Stat icon="account-group" label={t('driver.learners')} value={trip.rider_count ?? 0} c={c} />
          {isRunning && trip.next_stop_name
            ? <Stat icon="map-marker-right" label={t('driver.nextStop')} value={trip.next_stop_name} c={c} wide />
            : null}
        </View>

        {isRunning && (
          <View style={[styles.shareRow, { backgroundColor: isSharingThis ? '#10b98118' : '#ef444418' }]}>
            <MaterialCommunityIcons
              name={isSharingThis ? 'access-point' : 'access-point-off'}
              size={20}
              color={isSharingThis ? '#10b981' : '#ef4444'}
            />
            <Text style={[styles.shareText, { color: c.text }]}>
              {isSharingThis
                ? lastPing?.ok
                  ? t('driver.sharing', { ago: agoText(Date.now() - lastPing.at) })
                  : `${t('driver.sharingFailed')}${lastPing?.error ? `: ${lastPing.error}` : ''}`
                : t('driver.notSharing')}
            </Text>
          </View>
        )}

        <View style={styles.actions}>
          {trip.status === 'scheduled' && (
            <BigButton label={t('driver.start')} icon="play" color="#037f8c" onPress={() => startTrip(trip)} busy={busy} />
          )}
          {isRunning && !isSharingThis && (
            <BigButton label={t('driver.share')} icon="crosshairs-gps" color="#10b981" onPress={() => shareLocation(trip)} busy={busy} />
          )}
          {trip.status === 'boarding' && (
            <BigButton label={t('driver.depart')} icon="bus-side" color="#3b82f6" onPress={() => depart(trip)} busy={busy} />
          )}
          {isRunning && (
            <BigButton label={t('driver.end')} icon="flag-checkered" color="#ef4444" onPress={() => endTrip(trip)} busy={busy} />
          )}
          {trip.status !== 'cancelled' && (
            <BigButton label="Bus register" icon="clipboard-check-outline" color="#7c3aed" onPress={() => setRegisterTrip(trip.id)} busy={false} />
          )}
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <Screen>
        <View style={styles.center}><ActivityIndicator size="large" color="#037f8c" /></View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.hello, { color: c.text }]}>{t('driver.hello', { name: driver?.full_name?.split(' ')[0] || t('auth.role.driver') })}</Text>
            <Text style={[styles.meta, { color: c.muted }]}>
              {driver?.school_name || ''}{driver?.bus?.plate_number ? ` · Bus ${driver.bus.plate_number}` : ''}
            </Text>
          </View>
          <TouchableOpacity onPress={toggleTheme} style={styles.iconBtn} accessibilityLabel="Switch theme">
            <MaterialCommunityIcons name={isDarkMode ? 'weather-sunny' : 'weather-night'} size={24} color={c.muted} />
          </TouchableOpacity>
          <TouchableOpacity onPress={signOut} style={styles.iconBtn} accessibilityLabel="Sign out">
            <MaterialCommunityIcons name="logout" size={24} color="#ef4444" />
          </TouchableOpacity>
        </View>

        {!!loadError && (
          <TouchableOpacity onPress={onRefresh} style={styles.errorBox}>
            <Text style={styles.errorText}>{loadError} Tap to retry.</Text>
          </TouchableOpacity>
        )}

        {!driver && !loadError && (
          <Text style={[styles.empty, { color: c.muted }]}>
            {t('driver.notLinked')}
          </Text>
        )}

        {running && (
          <>
            <Text style={[styles.section, { color: c.text }]}>{t('driver.runningNow')}</Text>
            {renderTrip(running)}
          </>
        )}

        <Text style={[styles.section, { color: c.text }]}>{t('driver.today')}</Text>
        {upcoming.length ? upcoming.map(renderTrip) : (
          <Text style={[styles.empty, { color: c.muted }]}>
            {running ? t('driver.noMoreTrips') : t('driver.noTrips')}
          </Text>
        )}

        {done.length > 0 && (
          <>
            <Text style={[styles.section, { color: c.text }]}>{t('driver.finished')}</Text>
            {done.map(renderTrip)}
          </>
        )}

        <Text style={[styles.tip, { color: c.muted }]}>
          {t('driver.tip')}
        </Text>
        <AppSettings style={{ marginTop: 16 }} />
      </ScrollView>
      <Modal visible={!!registerTrip} animationType="slide" onRequestClose={() => setRegisterTrip(null)}>
        <Screen>
          <TouchableOpacity onPress={() => setRegisterTrip(null)} accessibilityRole="button" style={styles.registerClose}>
            <MaterialCommunityIcons name="close" size={22} color={c.text} />
            <Text style={{ color: c.text, fontWeight: '600', marginLeft: 6 }}>Close register</Text>
          </TouchableOpacity>
          {!!registerTrip && <BusTrip tripId={registerTrip} />}
        </Screen>
      </Modal>
    </Screen>
  );
}

function Stat({ icon, label, value, c, wide }) {
  return (
    <View style={[styles.stat, wide && { flex: 2 }]}>
      <MaterialCommunityIcons name={icon} size={18} color={c.muted} />
      <View style={{ marginLeft: 6, flexShrink: 1 }}>
        <Text style={[styles.statValue, { color: c.text }]} numberOfLines={1}>{value}</Text>
        <Text style={[styles.statLabel, { color: c.muted }]}>{label}</Text>
      </View>
    </View>
  );
}

function BigButton({ label, icon, color, onPress, busy }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={busy}
      style={[styles.bigBtn, { backgroundColor: color, opacity: busy ? 0.6 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {busy
        ? <ActivityIndicator color="#fff" />
        : <MaterialCommunityIcons name={icon} size={22} color="#fff" />}
      <Text style={styles.bigBtnText}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  registerClose: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 40 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hello: { fontSize: 22, fontWeight: '700' },
  iconBtn: { padding: 8, marginLeft: 4 },
  section: { fontSize: 17, fontWeight: '700', marginTop: 20, marginBottom: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  route: { fontSize: 17, fontWeight: '700', flex: 1, marginRight: 8 },
  meta: { fontSize: 14, marginTop: 4 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  statsRow: { flexDirection: 'row', marginTop: 12 },
  stat: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  statValue: { fontSize: 15, fontWeight: '700' },
  statLabel: { fontSize: 12 },
  shareRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, padding: 10, marginTop: 12 },
  shareText: { marginLeft: 8, fontSize: 13, flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12, marginHorizontal: -4 },
  bigBtn: {
    flexGrow: 1, flexBasis: '45%', minHeight: 52, margin: 4, borderRadius: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12,
  },
  bigBtnText: { color: '#fff', fontSize: 16, fontWeight: '700', marginLeft: 8 },
  empty: { fontSize: 14, paddingVertical: 8 },
  errorBox: { backgroundColor: '#fee2e2', borderRadius: 10, padding: 12, marginTop: 12 },
  errorText: { color: '#b91c1c' },
  tip: { fontSize: 12, marginTop: 24, lineHeight: 18 },
});
