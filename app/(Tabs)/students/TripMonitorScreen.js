// Student / parent Trip Monitor.
//
// Everything here belongs to the signed-in student only. Student-specific data
// comes from SECURITY DEFINER functions (migration …0008) that resolve the
// caller's admission number on the server:
//   my_transport_overview() – pickup & drop-off locations, the route/stop/bus/
//                             driver for each leg, latest stop request per leg
//   my_trip_live()          – the student's own running bus; position is
//                             withheld once they have arrived at school or
//                             been dropped off (live sharing ends)
//   request_transport_location() – save a location; it becomes a stop request
//                             that transport staff approve in Route Management
// Today's trips, stops and the student's own alerts are read through RLS.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Pressable,
  Platform,
  Linking,
  RefreshControl,
} from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import supabase from '../../supabase';
import { useUser } from '../../context/UserContext';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';
import LocationPicker from '../Transport/LocationPicker';
import LiveBusMap from '../../../components/transport/LiveBusMap';
import { notify, toWhatsAppNumber } from '../../../utils/classroom';
import { DEFAULT_SCHOOL_TZ, localDateISO, formatTimeInTz, formatDisplayDate } from '../../../utils/transportTime';
import { pollInterval } from '../../../utils/dataSaver';
import { t, useT } from '../../../utils/i18n';

// Mapbox is native-only (same setup as the Transport dashboard).
let MapboxLib = null;
let MapboxMap = null;
let MapboxCamera = null;
let MapboxAnnotation = null;
if (Platform.OS !== 'web') {
  const MB = require('@rnmapbox/maps');
  MapboxLib = MB.default;
  MapboxMap = MB.MapView;
  MapboxCamera = MB.Camera;
  MapboxAnnotation = MB.PointAnnotation;
  MapboxLib.setAccessToken(process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '');
}

const LIVE_REFRESH_MS = 15000;           // while the student's bus is running
const IDLE_REFRESH_MS = 60000;           // otherwise, to notice a trip starting
const STALE_POSITION_MS = 2 * 60 * 1000; // GPS older than this is flagged
const MAX_LANDMARK = 120;

const LEGS = {
  pickup: { title: 'Pickup point', icon: 'home-export-outline', verb: 'picked up', trip: 'morning' },
  dropoff: { title: 'Drop-off point', icon: 'home-import-outline', verb: 'dropped off', trip: 'afternoon' },
};

const TRIP_TYPE_LABEL = {
  morning: 'Morning pickup',
  afternoon: 'Afternoon drop-off',
  special: 'Special trip',
};

const ALERT_LABEL = {
  approaching: 'Bus was about 1 km away',
  arrived_school: 'Arrived at school',
  dropped_off: 'Dropped off',
};

const IN_PROGRESS = ['boarding', 'active', 'at_stop'];

const validCoord = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

const formatDistance = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

const timeAgo = (iso) => {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
};

const mapsUrl = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

const openUrl = async (url, fallback) => {
  try {
    await Linking.openURL(url);
  } catch {
    notify("Can't open this on your device", fallback);
  }
};

// ---------------------------------------------------------------------------
// Location card (top-level so the map picker is not remounted on re-render)
// ---------------------------------------------------------------------------

function LocationCard({ leg, location, request, assignment, onSave, c, styles }) {
  const meta = LEGS[leg];
  const saved = location && validCoord(location.lat, location.lng)
    ? { lat: location.lat, lng: location.lng, label: location.point || undefined }
    : null;

  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState(null);
  const [landmark, setLandmark] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const start = () => {
    setPin(saved);
    setLandmark(location?.point || '');
    setError('');
    setEditing(true);
  };

  const save = async () => {
    const text = landmark.trim();
    if (!pin || !validCoord(pin.lat, pin.lng)) return setError('Search for the place or tap the map to drop a pin.');
    if (text.length < 3) return setError('Describe the spot so the driver can find it (e.g. "Blue gate opposite Naivas").');
    if (text.length > MAX_LANDMARK) return setError(`Keep the description under ${MAX_LANDMARK} characters.`);
    setSaving(true);
    try {
      await onSave(leg, text, pin);
      setEditing(false);
    } catch (e) {
      setError(e?.message || "Couldn't save this location.");
    } finally {
      setSaving(false);
    }
  };

  const status = request?.status;
  const statusLine = status === 'pending'
    ? { icon: 'clock-outline', color: c.warn, text: 'Waiting for the transport office to add it as a stop.' }
    : status === 'approved'
      ? { icon: 'check-circle', color: c.good, text: `Approved · stop "${request.stop_name || '—'}" on route "${request.route_name || '—'}".` }
      : status === 'rejected'
        ? { icon: 'close-circle', color: c.danger, text: `Not approved: ${request.review_note || 'no reason given'}. Change the location and save again.` }
        : null;

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon name={meta.icon} size={22} color={c.accent} />
        <Text style={styles.cardTitle}>{meta.title}</Text>
      </View>

      {editing ? (
        <>
          <Text style={styles.muted}>
            Search for the place or tap the map to put the pin exactly where you'll be {meta.verb}.
          </Text>
          <View style={styles.mapFrame}>
            <LocationPicker
              height={300}
              initialCoord={pin || saved || undefined}
              markerColor={c.accent}
              placeholder="Search your estate, road or landmark..."
              onLocationSelected={(coord) => { setPin(coord); setError(''); }}
            />
          </View>
          {pin ? <Text style={styles.small}>Pin: {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}</Text> : null}
          <Text style={styles.fieldLabel}>Describe the spot</Text>
          <TextInput
            value={landmark}
            onChangeText={(t) => { setLandmark(t); setError(''); }}
            placeholder='e.g. "Blue gate opposite Naivas, Kahawa"'
            placeholderTextColor={c.muted}
            maxLength={MAX_LANDMARK}
            style={styles.input}
            accessibilityLabel={`Describe the ${meta.title.toLowerCase()}`}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.buttonRow}>
            <Pressable
              onPress={() => setEditing(false)}
              disabled={saving}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.secondaryButtonText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={save}
              disabled={saving}
              accessibilityRole="button"
              style={({ pressed }) => [styles.primaryButton, { flex: 1 }, (pressed || saving) && { opacity: 0.7 }]}
            >
              {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Save {meta.title.toLowerCase()}</Text>}
            </Pressable>
          </View>
        </>
      ) : saved ? (
        <>
          <Text style={styles.value}>{location.point || 'Location pinned'}</Text>
          {assignment?.stop_name ? (
            <View style={styles.infoLine}>
              <Icon name="bus-stop" size={18} color={c.good} />
              <Text style={[styles.body, { flex: 1 }]}>
                Bus stop: <Text style={styles.bold}>{assignment.stop_name}</Text>
                {assignment.route_name ? ` · ${assignment.route_name}` : ''}
              </Text>
            </View>
          ) : null}
          {statusLine && !(status === 'approved' && assignment?.stop_name) ? (
            <View style={styles.infoLine}>
              <Icon name={statusLine.icon} size={18} color={statusLine.color} />
              <Text style={[styles.small, { flex: 1 }]}>{statusLine.text}</Text>
            </View>
          ) : null}
          <View style={styles.buttonRow}>
            <Pressable
              onPress={() => openUrl(mapsUrl(saved.lat, saved.lng), `${saved.lat}, ${saved.lng}`)}
              accessibilityRole="link"
              style={({ pressed }) => [styles.secondaryButton, { flex: 1 }, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.secondaryButtonText}>View on map</Text>
            </Pressable>
            <Pressable
              onPress={start}
              accessibilityRole="button"
              style={({ pressed }) => [styles.primaryButton, { flex: 1 }, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.primaryButtonText}>Change</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.muted}>
            Not set yet. Add where the bus should {leg === 'pickup' ? 'pick you up in the morning' : 'drop you off in the afternoon'}.
          </Text>
          <Pressable
            onPress={start}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, styles.fullButton, pressed && { opacity: 0.7 }]}
          >
            <Icon name="map-marker-plus" size={20} color="#FFFFFF" />
            <Text style={styles.primaryButtonText}>Set {meta.title.toLowerCase()}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

const TripMonitorScreen = ({ navigation }) => {
  useT(); // re-render when the language changes
  const { isDarkMode } = useTheme();
  const c = useMemo(() => palette(isDarkMode), [isDarkMode]);
  const styles = useMemo(() => getStyles(c), [c]);
  const isFocused = useIsFocused();

  // Last good load is saved on the phone (see app/queryClient.js) and shown
  // when offline; "Updated X ago" tells the user how old it is.
  const { session } = useUser();
  const queryClient = useQueryClient();
  const snapshotKey = useMemo(() => ['student-trip-snapshot', session?.user?.id], [session?.user?.id]);
  const sessionAdmNo = session?.user?.user_metadata?.adm_no || null;
  const [snapshot] = useState(() => queryClient.getQueryData(snapshotKey) ?? null);

  const [overview, setOverview] = useState(snapshot?.overview ?? null);
  const [live, setLive] = useState(snapshot?.live ?? null);
  const [trips, setTrips] = useState(snapshot?.trips ?? []);
  const [alerts, setAlerts] = useState(snapshot?.alerts ?? []);
  const [stops, setStops] = useState(snapshot?.stops ?? []);
  const [loading, setLoading] = useState(!snapshot);
  const [fatalError, setFatalError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(snapshot?.at ? new Date(snapshot.at) : null);
  const [, setTick] = useState(0);
  const requestRef = useRef(0);

  const tz = overview?.timezone || DEFAULT_SCHOOL_TZ;
  const today = localDateISO(tz);
  const legs = overview?.legs || [];
  const legOf = (leg) => legs.find(l => l.leg === leg) || null;
  const requestOf = (kind) => (overview?.requests || []).find(r => r.kind === kind) || null;

  // --- Loading ------------------------------------------------------------------

  const fetchLive = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_trip_live');
    if (error) throw error;
    return data || null;
  }, []);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    try {
      const adm = sessionAdmNo;

      const [overviewRes, liveData] = await Promise.all([
        supabase.rpc('my_transport_overview'),
        fetchLive(),
      ]);
      if (overviewRes.error) throw overviewRes.error;
      const ov = overviewRes.data;
      if (!ov) throw new Error('No student record is linked to this account.');

      const ids = [...new Set((ov.legs || []).map(l => l.route_id).filter(Boolean))];
      const todayISO = localDateISO(ov.timezone || DEFAULT_SCHOOL_TZ);
      let tripRows = [];
      let alertRows = [];
      let stopRows = [];
      if (ids.length) {
        const stopsRoute = liveData?.trip_id
          ? null // filled below from the live trip's route
          : (ov.legs.find(l => l.leg === 'pickup') || ov.legs[0]).route_id;
        const [tripsRes, stopsRes] = await Promise.all([
          supabase
            .from('trips')
            .select('id, route_id, trip_type, trip_date, status, scheduled_start, scheduled_end, actual_start, actual_end, cancel_reason')
            .in('route_id', ids)
            .gte('trip_date', todayISO)
            .order('trip_date', { ascending: true })
            .order('scheduled_start', { ascending: true })
            .limit(12),
          stopsRoute
            ? supabase.from('stops').select('id, stop_name, order_number, is_school').eq('route_id', stopsRoute).order('order_number')
            : Promise.resolve({ data: null }),
        ]);
        if (tripsRes.error) throw tripsRes.error;
        // Keep only trips this student rides: morning/special on the pickup
        // route, afternoon on the drop-off route.
        const pickupRoute = ov.legs.find(l => l.leg === 'pickup')?.route_id;
        const dropoffRoute = ov.legs.find(l => l.leg === 'dropoff')?.route_id;
        tripRows = (tripsRes.data || []).filter(t =>
          t.trip_type === 'afternoon' ? t.route_id === dropoffRoute : t.route_id === pickupRoute);

        if (liveData?.trip_id) {
          const liveRoute = tripRows.find(t => t.id === liveData.trip_id)?.route_id;
          if (liveRoute) {
            const { data } = await supabase.from('stops')
              .select('id, stop_name, order_number, is_school').eq('route_id', liveRoute).order('order_number');
            stopRows = data || [];
          }
        } else {
          stopRows = stopsRes.data || [];
        }

        const todayIds = tripRows.filter(t => t.trip_date === todayISO).map(t => t.id);
        if (todayIds.length && adm) {
          const { data, error } = await supabase
            .from('trip_student_alerts')
            .select('trip_id, kind, created_at')
            .eq('adm_no', adm)
            .in('trip_id', todayIds)
            .order('created_at', { ascending: true });
          if (!error) alertRows = data || [];
        }
      }

      if (requestId !== requestRef.current) return;
      setOverview(ov);
      setLive(liveData);
      setTrips(tripRows);
      setStops(stopRows);
      setAlerts(alertRows);
      setFatalError(null);
      const at = new Date();
      setLastUpdated(at);
      queryClient.setQueryData(snapshotKey, {
        overview: ov, live: liveData, trips: tripRows, stops: stopRows, alerts: alertRows, at: at.toISOString(),
      });
    } catch (error) {
      if (requestId !== requestRef.current) return;
      console.error('Error loading trip monitor:', error?.message || error);
      // Offline / failed refresh with saved data: keep showing it.
      if (queryClient.getQueryData(snapshotKey)) return;
      setFatalError(error?.code === 'PGRST202'
        ? 'Transport tracking is still being set up by the school.'
        : "We couldn't load your transport details.");
    }
  }, [fetchLive, sessionAdmNo, queryClient, snapshotKey]);

  useFocusEffect(useCallback(() => {
    load().finally(() => setLoading(false));
  }, [load]));

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  // Poll the student's own bus. Faster while it is running; a full reload when
  // a trip starts, ends or the student's leg completes.
  const liveKey = live ? `${live.trip_id}:${live.status}:${live.leg_complete}` : 'none';
  useEffect(() => {
    if (!isFocused || !overview) return undefined;
    const running = live && !live.leg_complete;
    const id = setInterval(async () => {
      try {
        const next = await fetchLive();
        const nextKey = next ? `${next.trip_id}:${next.status}:${next.leg_complete}` : 'none';
        if (nextKey !== liveKey) load();
        else {
          setLive(next);
          setLastUpdated(new Date());
        }
      } catch (error) {
        console.warn('Live refresh failed:', error?.message || error);
      }
    }, pollInterval(running ? LIVE_REFRESH_MS : IDLE_REFRESH_MS));
    return () => clearInterval(id);
  }, [isFocused, overview, liveKey, fetchLive, load]);

  useEffect(() => {
    if (!isFocused) return undefined;
    const id = setInterval(() => setTick(t => t + 1), 30000);
    return () => clearInterval(id);
  }, [isFocused]);

  // --- Actions ------------------------------------------------------------------

  const saveLocation = useCallback(async (leg, text, pin) => {
    const { error } = await supabase.rpc('request_transport_location', {
      p_kind: leg,
      p_name: text,
      p_lat: Number(pin.lat.toFixed(6)),
      p_lng: Number(pin.lng.toFixed(6)),
    });
    if (error) throw new Error(error.message);
    await load();
    notify(
      `${LEGS[leg].title} saved`,
      'The transport office will review it and add it to a bus route as a stop. You can change it at any time.',
    );
  }, [load]);

  // --- States ---------------------------------------------------------------------

  const wrap = (children) => (
    <Screen maxWidth={900} background={c.gradient[0]} topColor={c.gradient[0]} keyboard>
      <LinearGradient colors={c.gradient} style={styles.fill}>{children}</LinearGradient>
    </Screen>
  );

  const header = (
    <View style={styles.header}>
      {navigation?.canGoBack?.() ? (
        <Pressable
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={8}
          style={styles.backButton}
        >
          <Icon name="arrow-left" size={24} color="#FFFFFF" />
        </Pressable>
      ) : <View style={styles.backButton} />}
      <Text style={styles.headerTitle} accessibilityRole="header">{t('trip.title')}</Text>
      <View style={styles.backButton} />
    </View>
  );

  if (loading) {
    return wrap(<>{header}<View style={styles.center}><ActivityIndicator size="large" color="#FFFFFF" /></View></>);
  }

  if (fatalError || !overview) {
    return wrap(
      <>
        {header}
        <View style={styles.center}>
          <Icon name="bus-alert" size={48} color="#FFFFFF" />
          <Text style={styles.centerText}>{fatalError || "We couldn't load your transport details."}</Text>
          <Pressable
            onPress={() => { setLoading(true); load().finally(() => setLoading(false)); }}
            style={styles.primaryButton}
            accessibilityRole="button"
          >
            <Text style={styles.primaryButtonText}>{t('common.retry')}</Text>
          </Pressable>
        </View>
      </>,
    );
  }

  // --- Sections ---------------------------------------------------------------------

  const statusPill = (status) => {
    const meta = c.status[status] || c.status.scheduled;
    return (
      <View style={[styles.pill, { backgroundColor: meta.bg }]}>
        <Text style={[styles.pillText, { color: meta.fg }]}>{meta.label}</Text>
      </View>
    );
  };

  const myPoint = live
    ? (live.trip_type === 'afternoon' ? overview.dropoff : overview.pickup)
    : null;
  const myCoord = myPoint && validCoord(myPoint.lat, myPoint.lng) ? myPoint : null;

  // Driver to contact: the running trip's driver, else the bus driver of the next leg.
  const contact = live?.driver_name
    ? { name: live.driver_name, phone: live.driver_phone, bus: live.bus_plate, route: live.route_name }
    : (() => {
      const l = legOf('pickup')?.driver_name ? legOf('pickup') : legOf('dropoff');
      return l?.driver_name ? { name: l.driver_name, phone: l.driver_phone, bus: l.bus_plate, route: l.route_name } : null;
    })();

  const liveCard = live ? (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon name="bus-marker" size={22} color={c.accent} />
        <Text style={styles.cardTitle}>{t('trip.myBus')}</Text>
        {statusPill(live.status)}
      </View>
      <Text style={styles.body}>
        {TRIP_TYPE_LABEL[live.trip_type] || 'Trip'}
        {live.route_name ? ` · ${live.route_name}` : ''}
        {live.bus_plate ? ` · ${live.bus_plate}` : ''}
      </Text>

      {live.leg_complete ? (
        <View style={styles.doneBox}>
          <Icon name="check-decagram" size={28} color={c.good} />
          <View style={{ flex: 1 }}>
            <Text style={styles.doneTitle}>
              {live.leg_complete_kind === 'arrived_school' ? 'Arrived at school' : 'Dropped off'}
              {live.leg_complete_at ? ` at ${formatTimeInTz(live.leg_complete_at, tz)}` : ''}
            </Text>
            <Text style={styles.small}>{t('trip.ended')}</Text>
          </View>
        </View>
      ) : (
        <>
          {live.distance_to_me_m != null ? (
            <View style={styles.etaBox}>
              <Text style={styles.etaLabel}>Distance to your {live.trip_type === 'afternoon' ? 'drop-off' : 'pickup'} point</Text>
              <Text style={styles.etaValue}>{formatDistance(live.distance_to_me_m)}</Text>
              {live.distance_to_me_m <= 1000 ? <Text style={styles.etaSub}>The bus is close — get ready.</Text> : null}
            </View>
          ) : null}
          {live.next_stop_name ? (
            <Text style={styles.body}>
              Next stop: <Text style={styles.bold}>{live.next_stop_name}</Text>
              {live.eta_minutes != null ? ` · about ${live.eta_minutes} min` : ''}
            </Text>
          ) : null}
          {live.stops_total ? (
            <>
              <View style={styles.track}>
                <View style={[styles.trackFill, { width: `${Math.min(1, live.stops_completed / live.stops_total) * 100}%` }]} />
              </View>
              <Text style={styles.small}>{live.stops_completed} of {live.stops_total} stops reached</Text>
            </>
          ) : null}

          {Platform.OS !== 'web' && MapboxMap && (validCoord(live.lat, live.lng) || myCoord) ? (
            <View style={[styles.mapFrame, { height: 240 }]}>
              <MapboxMap
                style={{ flex: 1 }}
                styleURL={MapboxLib.StyleURL.Street}
                pitchEnabled={false}
                rotateEnabled={false}
                attributionEnabled={false}
                logoEnabled={false}
              >
                <MapboxCamera
                  centerCoordinate={validCoord(live.lat, live.lng) ? [live.lng, live.lat] : [myCoord.lng, myCoord.lat]}
                  zoomLevel={13}
                  animationDuration={600}
                />
                {myCoord ? (
                  <MapboxAnnotation id="my-point" coordinate={[myCoord.lng, myCoord.lat]}>
                    <View style={[styles.marker, { backgroundColor: c.good }]}>
                      <Icon name="home" size={14} color="#FFFFFF" />
                    </View>
                  </MapboxAnnotation>
                ) : null}
                {validCoord(live.lat, live.lng) ? (
                  <MapboxAnnotation id="my-bus" coordinate={[live.lng, live.lat]}>
                    <View style={[styles.marker, { backgroundColor: c.accent }]}>
                      <Icon name="bus" size={14} color="#FFFFFF" />
                    </View>
                  </MapboxAnnotation>
                ) : null}
              </MapboxMap>
            </View>
          ) : null}

          {/* Web: Mapbox GL map with the bus and your own stop. */}
          {Platform.OS === 'web' && (validCoord(live.lat, live.lng) || myCoord) ? (
            <View style={[styles.mapFrame, { height: 320 }]}>
              <LiveBusMap
                buses={validCoord(live.lat, live.lng) ? [{
                  id: 'my-bus',
                  lat: live.lat,
                  lng: live.lng,
                  title: live.route_name || 'Your bus',
                  subtitle: live.bus_plate || undefined,
                  stale: !!(live.position_at && Date.now() - new Date(live.position_at).getTime() > STALE_POSITION_MS),
                }] : []}
                points={myCoord ? [{
                  id: 'my-point',
                  lat: myCoord.lat,
                  lng: myCoord.lng,
                  icon: 'home',
                  color: c.good,
                  label: live.trip_type === 'afternoon' ? 'Your drop-off' : 'Your pickup',
                }] : []}
                busColor={c.accent}
                emptyText="Waiting for the bus to send its location"
              />
            </View>
          ) : null}

          {validCoord(live.lat, live.lng) ? (() => {
            const stale = live.position_at && Date.now() - new Date(live.position_at).getTime() > STALE_POSITION_MS;
            return (
              <View style={styles.infoLine}>
                <Icon name={stale ? 'signal-off' : 'crosshairs-gps'} size={18} color={stale ? c.warn : c.good} />
                <Text style={[styles.small, { flex: 1 }]}>
                  {stale ? 'GPS signal lost — last seen ' : 'Location updated '}{timeAgo(live.position_at)}
                </Text>
                {Platform.OS === 'web' ? (
                  <Pressable onPress={() => openUrl(mapsUrl(live.lat, live.lng), `${live.lat}, ${live.lng}`)} accessibilityRole="link">
                    <Text style={styles.link}>{t('trip.openMap')}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })() : (
            <Text style={styles.small}>Waiting for the bus to send its location…</Text>
          )}
        </>
      )}
    </View>
  ) : null;

  const driverCard = contact ? (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon name="steering" size={22} color={c.accent} />
        <Text style={styles.cardTitle}>{t('auth.role.driver')}</Text>
      </View>
      <Text style={styles.value}>{contact.name}</Text>
      <Text style={styles.small}>
        {[contact.bus && `Bus ${contact.bus}`, contact.route && `Route ${contact.route}`].filter(Boolean).join(' · ')}
      </Text>
      {contact.phone ? (
        <>
          <Text style={styles.body}>{contact.phone}</Text>
          <View style={styles.contactRow}>
            <Pressable
              onPress={() => openUrl(`tel:${contact.phone.replace(/[^\d+]/g, '')}`, contact.phone)}
              accessibilityRole="button"
              accessibilityLabel={`Call ${contact.name}`}
              style={({ pressed }) => [styles.contactButton, { backgroundColor: c.good }, pressed && { opacity: 0.7 }]}
            >
              <Icon name="phone" size={18} color="#FFFFFF" />
              <Text style={styles.contactText}>{t('trip.call')}</Text>
            </Pressable>
            <Pressable
              onPress={() => openUrl(`sms:${contact.phone.replace(/[^\d+]/g, '')}`, contact.phone)}
              accessibilityRole="button"
              accessibilityLabel={`Text ${contact.name}`}
              style={({ pressed }) => [styles.contactButton, { backgroundColor: c.accent }, pressed && { opacity: 0.7 }]}
            >
              <Icon name="message-text" size={18} color="#FFFFFF" />
              <Text style={styles.contactText}>SMS</Text>
            </Pressable>
            <Pressable
              onPress={() => openUrl(`https://wa.me/${toWhatsAppNumber(contact.phone)}`, contact.phone)}
              accessibilityRole="button"
              accessibilityLabel={`WhatsApp ${contact.name}`}
              style={({ pressed }) => [styles.contactButton, { backgroundColor: '#25D366' }, pressed && { opacity: 0.7 }]}
            >
              <Icon name="whatsapp" size={18} color="#FFFFFF" />
              <Text style={styles.contactText}>WhatsApp</Text>
            </Pressable>
          </View>
          <Text style={styles.small}>{t('trip.contactNote')}</Text>
        </>
      ) : (
        <Text style={styles.muted}>{t('trip.noDriverPhone')}</Text>
      )}
    </View>
  ) : null;

  const todayTrips = trips.filter(t => t.trip_date === today);
  const upcoming = trips.find(t => t.trip_date > today && t.status !== 'cancelled') || null;

  const todayCard = legs.length ? (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon name="calendar-today" size={22} color={c.accent} />
        <Text style={styles.cardTitle}>Today · {formatDisplayDate(today)}</Text>
      </View>
      {todayTrips.length === 0 ? (
        <Text style={styles.muted}>
          No bus trips for you today.
          {upcoming
            ? ` Next: ${TRIP_TYPE_LABEL[upcoming.trip_type] || 'Trip'} on ${formatDisplayDate(upcoming.trip_date)} at ${formatTimeInTz(upcoming.scheduled_start, tz)}.`
            : ''}
        </Text>
      ) : (
        todayTrips.map((t, i) => {
          const mine = alerts.filter(a => a.trip_id === t.id);
          return (
            <View key={t.id} style={[styles.tripRow, i === todayTrips.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.tripTitle}>{TRIP_TYPE_LABEL[t.trip_type] || 'Trip'}</Text>
                <Text style={styles.small}>
                  {t.status === 'completed' && t.actual_end
                    ? `Finished ${formatTimeInTz(t.actual_end, tz)}`
                    : IN_PROGRESS.includes(t.status) && t.actual_start
                      ? `Started ${formatTimeInTz(t.actual_start, tz)}`
                      : `Scheduled ${formatTimeInTz(t.scheduled_start, tz)}–${formatTimeInTz(t.scheduled_end, tz)}`}
                </Text>
                {t.status === 'cancelled' && t.cancel_reason ? (
                  <Text style={[styles.small, { color: c.danger }]}>Reason: {t.cancel_reason}</Text>
                ) : null}
                {mine.map(a => (
                  <View key={a.kind} style={styles.infoLine}>
                    <Icon
                      name={a.kind === 'approaching' ? 'bell-ring-outline' : 'check-circle'}
                      size={16}
                      color={a.kind === 'approaching' ? c.warn : c.good}
                    />
                    <Text style={styles.small}>{ALERT_LABEL[a.kind]} · {formatTimeInTz(a.created_at, tz)}</Text>
                  </View>
                ))}
              </View>
              {statusPill(t.status)}
            </View>
          );
        })
      )}
    </View>
  ) : null;

  const routesCard = (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon name="map-marker-path" size={22} color={c.accent} />
        <Text style={styles.cardTitle}>{t('trip.myRoutes')}</Text>
      </View>
      {legs.length === 0 ? (
        <Text style={styles.muted}>
          You aren't on a bus route yet. Set your pickup and drop-off points; the transport office adds them as stops and assigns your route.
        </Text>
      ) : (
        ['pickup', 'dropoff'].map(leg => {
          const l = legOf(leg);
          return (
            <View key={leg} style={styles.legRow}>
              <Text style={styles.legLabel}>{leg === 'pickup' ? 'Morning' : 'Afternoon'}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                {l ? (
                  <>
                    <Text style={styles.body}>{l.route_name}{l.route_status !== 'active' ? ' (not running)' : ''}</Text>
                    <Text style={styles.small}>
                      {[l.stop_name ? `Stop: ${l.stop_name}` : 'Stop not assigned yet', l.bus_plate && `Bus ${l.bus_plate}`]
                        .filter(Boolean).join(' · ')}
                    </Text>
                  </>
                ) : <Text style={styles.small}>{t('trip.notAssigned')}</Text>}
              </View>
            </View>
          );
        })
      )}
    </View>
  );

  const stopsCard = stops.length ? (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Icon name="map-marker-multiple" size={22} color={c.accent} />
        <Text style={styles.cardTitle}>{live ? 'Stops on this trip' : 'Stops on my morning route'}</Text>
      </View>
      {stops.map((s, i) => {
        const done = live ? s.order_number <= live.stops_completed : false;
        const isNext = live && !live.leg_complete && s.order_number === live.stops_completed + 1;
        const mineId = live?.trip_type === 'afternoon' ? legOf('dropoff')?.stop_id : legOf('pickup')?.stop_id;
        const isMine = s.id === mineId;
        return (
          <View key={s.id} style={styles.stopRow}>
            <View style={styles.stopRail}>
              <View style={[
                styles.stopDot,
                done && { backgroundColor: c.good, borderColor: c.good },
                isNext && { backgroundColor: c.accent, borderColor: c.accent },
              ]} />
              {i < stops.length - 1 ? <View style={[styles.stopLine, done && { backgroundColor: c.good }]} /> : null}
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingBottom: 12 }}>
              <Text style={[styles.body, (isNext || isMine) && styles.bold]} numberOfLines={2}>{s.stop_name}</Text>
              <Text style={styles.small}>
                {[s.is_school ? 'School' : null, isMine ? 'Your stop' : null, isNext ? 'Bus heading here' : done ? 'Passed' : null]
                  .filter(Boolean).join(' · ') || `Stop ${s.order_number}`}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  ) : null;

  return wrap(
    <>
      {header}
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FFFFFF" />}
      >
        {liveCard}
        {driverCard}
        <LocationCard
          leg="pickup"
          location={overview.pickup}
          request={requestOf('pickup')}
          assignment={legOf('pickup')}
          onSave={saveLocation}
          c={c}
          styles={styles}
        />
        <LocationCard
          leg="dropoff"
          location={overview.dropoff}
          request={requestOf('dropoff')}
          assignment={legOf('dropoff')}
          onSave={saveLocation}
          c={c}
          styles={styles}
        />
        {routesCard}
        {todayCard}
        {stopsCard}
        {lastUpdated ? (
          <Text style={styles.updated}>Updated {timeAgo(lastUpdated.toISOString())} · pull down to refresh</Text>
        ) : null}
      </ScrollView>
    </>,
  );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const palette = (dark) => ({
  gradient: dark ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8'],
  card: dark ? '#23262F' : '#FFFFFF',
  inset: dark ? '#1C1F26' : '#F3F6F7',
  border: dark ? '#3A3F4B' : '#DDE3E7',
  text: dark ? '#F5F6FA' : '#1F2933',
  muted: dark ? '#A0A4AE' : '#5F6B76',
  accent: dark ? '#0984e3' : '#037f8c',
  good: dark ? '#4ADE80' : '#2E7D32',
  warn: dark ? '#FBBF24' : '#B45309',
  danger: dark ? '#FF6B6B' : '#C62828',
  status: {
    scheduled: { label: 'Scheduled', bg: dark ? '#2C3340' : '#E8EEF3', fg: dark ? '#C9D1DC' : '#3E4C59' },
    boarding: { label: 'Boarding', bg: dark ? '#3A3315' : '#FEF3C7', fg: dark ? '#FBBF24' : '#92400E' },
    active: { label: 'On the way', bg: dark ? '#123049' : '#DBEAFE', fg: dark ? '#60A5FA' : '#1E40AF' },
    at_stop: { label: 'At a stop', bg: dark ? '#123049' : '#DBEAFE', fg: dark ? '#60A5FA' : '#1E40AF' },
    completed: { label: 'Completed', bg: dark ? '#14321F' : '#DCFCE7', fg: dark ? '#4ADE80' : '#166534' },
    cancelled: { label: 'Cancelled', bg: dark ? '#3B1A1A' : '#FEE2E2', fg: dark ? '#FF6B6B' : '#991B1B' },
  },
});

const getStyles = (c) => StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 },
  centerText: { color: '#FFFFFF', fontSize: 16, textAlign: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  backButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  content: { padding: 16, paddingTop: 4, paddingBottom: 40, gap: 14, width: '100%', maxWidth: 720, alignSelf: 'center' },
  updated: { textAlign: 'center', fontSize: 12, color: c.muted },

  card: {
    backgroundColor: c.card,
    borderRadius: 16,
    padding: 16,
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  cardTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: c.text },
  value: { fontSize: 16, fontWeight: '700', color: c.text },
  body: { fontSize: 15, color: c.text, lineHeight: 21 },
  bold: { fontWeight: '700' },
  muted: { fontSize: 14, color: c.muted, lineHeight: 20 },
  small: { fontSize: 13, color: c.muted, lineHeight: 18 },
  link: { fontSize: 14, fontWeight: '700', color: c.accent },
  error: { fontSize: 13, color: c.danger },
  infoLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },

  pill: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { fontSize: 12, fontWeight: '800' },

  mapFrame: { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: c.border },
  marker: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },

  fieldLabel: { fontSize: 13, fontWeight: '700', color: c.muted, marginTop: 4 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 16,
    color: c.text,
    backgroundColor: c.inset,
  },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  primaryButton: {
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: c.accent,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullButton: { alignSelf: 'stretch', marginTop: 4 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryButtonText: { color: c.accent, fontSize: 15, fontWeight: '700' },

  etaBox: { backgroundColor: c.inset, borderRadius: 12, padding: 12 },
  etaLabel: { fontSize: 12, fontWeight: '700', color: c.muted },
  etaValue: { fontSize: 22, fontWeight: '800', color: c.text, marginTop: 2 },
  etaSub: { fontSize: 14, color: c.warn, fontWeight: '700', marginTop: 2 },
  doneBox: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.inset, borderRadius: 12, padding: 12 },
  doneTitle: { fontSize: 16, fontWeight: '800', color: c.text },
  track: { height: 8, borderRadius: 4, backgroundColor: c.border, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 4, backgroundColor: c.good },

  contactRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  contactButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    flexGrow: 1,
    justifyContent: 'center',
  },
  contactText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },

  legRow: { flexDirection: 'row', gap: 12, paddingVertical: 6 },
  legLabel: { width: 84, fontSize: 13, fontWeight: '700', color: c.muted, paddingTop: 2 },

  tripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  tripTitle: { fontSize: 15, fontWeight: '700', color: c.text },

  stopRow: { flexDirection: 'row', gap: 12 },
  stopRail: { width: 16, alignItems: 'center' },
  stopDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: c.border,
    backgroundColor: c.card,
    marginTop: 3,
  },
  stopLine: { flex: 1, width: 2, backgroundColor: c.border, marginVertical: 2 },
});

export default TripMonitorScreen;
