import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import tw from 'twrnc';
import supabase from '../../supabase';
import { localDateISO } from '../../../utils/transportTime';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import { IN_PROGRESS_TRIP_STATUSES, summarizeFleet } from '../../../utils/fleetStats';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import { TAB_ROUTE_MANAGEMENT, TAB_BUSES, TAB_TRIPS } from './TransportRoutes';

// Mapbox — native only
let MapboxMap: any = null;
let MapboxCamera: any = null;
let MapboxAnnotation: any = null;
let MapboxLib: any = null;

if (Platform.OS !== 'web') {
  const MB = require('@rnmapbox/maps');
  MapboxLib       = MB.default;
  MapboxMap       = MB.MapView;
  MapboxCamera    = MB.Camera;
  MapboxAnnotation = MB.PointAnnotation;
  MapboxLib.setAccessToken(process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '');
}

// ── Types ─────────────────────────────────────────────────────────────────────

// Fleet figures use utils/fleetStats so they always match the Buses tab.
interface Stats {
  totalRoutes: number;
  fleet: number;          // all buses of the school
  available: number;      // status 'active' and not on a running trip
  onRoad: number;         // buses on a boarding / active / at-stop trip
  maintenance: number;
  todayTrips: number;     // today's trips that are not cancelled
  activeTrips: number;    // running trips
  completedToday: number;
}

const EMPTY_STATS: Stats = {
  totalRoutes: 0, fleet: 0, available: 0, onRoad: 0, maintenance: 0,
  todayTrips: 0, activeTrips: 0, completedToday: 0,
};

/** How often live positions are refreshed while trips are running. */
const POSITION_REFRESH_MS = 15000;

interface TripEvent {
  id: string;
  trip_id: string;
  type: string;
  payload: Record<string, any>;
  created_at: string;
}

interface ActiveTrip {
  id: string;
  route_id: string;
  bus_id: string;
  driver_id?: string | null;
  status: string;
  trip_type: string;
  lat?: number;
  lng?: number;
  stopsCompleted?: number;
  stopsTotal?: number;
  nextStopName?: string | null;
  etaMinutes?: number | null;
  // raw joined rows from Supabase
  routes?: { name: string } | null;
  buses?: { plate_number: string } | null;
  drivers?: { full_name: string; phone?: string | null } | null;
  // enriched/flattened fields set in fetchActiveTrips
  driverName?: string;
  driverPhone?: string | null;
  busPlate?: string;
  routeName?: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

// "Today" in the school's timezone (Africa/Nairobi), recomputed on each call
// so it rolls over at local midnight rather than UTC midnight.
const today = () => localDateISO();

const EVENT_CONFIG: Record<string, { icon: string; color: string; label: string }> = {
  'trip.started':          { icon: 'play-circle',      color: '#059669', label: 'Trip started' },
  'trip.departed':         { icon: 'bus-side',         color: '#0891b2', label: 'Bus departed' },
  'trip.stop_arrived':     { icon: 'map-marker-check', color: '#2563eb', label: 'Arrived at stop' },
  'trip.resumed':          { icon: 'fast-forward',     color: '#7c3aed', label: 'Trip resumed' },
  'trip.completed':        { icon: 'check-circle',     color: '#059669', label: 'Trip completed' },
  'trip.cancelled':        { icon: 'close-circle',     color: '#dc2626', label: 'Trip cancelled' },
  'trip.location_updated': { icon: 'crosshairs-gps',   color: '#6b7280', label: 'Location update' },
};

// All destinations live inside the `Routes` screen (TransportRoutes.js), which
// picks its sub-tab from `route.params.initialTab`. There are no standalone
// RouteManagement/Buses/Trips screens in the navigator.
const STAT_CARDS = [
  { key: 'totalRoutes', label: 'Routes', icon: 'map-marker-path', color: '#2563eb', bg: '#dbeafe', screen: 'Routes', params: { initialTab: TAB_ROUTE_MANAGEMENT } },
  { key: 'fleet',       label: 'Fleet',     icon: 'bus',             color: '#059669', bg: '#dcfce7', screen: 'Routes', params: { initialTab: TAB_BUSES } },
  { key: 'available',   label: 'Available', icon: 'bus-clock',       color: '#d97706', bg: '#fef3c7', screen: 'Routes', params: { initialTab: TAB_BUSES } },
  { key: 'onRoad',      label: 'On road',   icon: 'bus-side',        color: '#7c3aed', bg: '#ede9fe', screen: 'Routes', params: { initialTab: TAB_TRIPS } },
];

// ── Animated stat card ────────────────────────────────────────────────────────

function StatCard({ icon, label, value, color, bg, delay = 0, onPress }: {
  icon: string; label: string; value: number;
  color: string; bg: string; delay?: number; onPress?: () => void;
}) {
  const scale = useRef(new Animated.Value(0.8)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, delay, useNativeDriver: true, tension: 100, friction: 8 }),
      Animated.timing(opacity, { toValue: 1, delay, duration: 300, useNativeDriver: true }),
    ]).start();
  }, [value]);

  const handlePressIn = () => {
    Animated.spring(pressScale, { toValue: 0.95, useNativeDriver: true, speed: 50, bounciness: 4 }).start();
  };
  const handlePressOut = () => {
    Animated.spring(pressScale, { toValue: 1, useNativeDriver: true, speed: 50, bounciness: 4 }).start();
  };

  return (
    <Animated.View style={[tw`flex-1`, { transform: [{ scale }], opacity }]}>
      <Pressable
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={!onPress}
      >
        <Animated.View style={[
          tw`bg-white rounded-2xl p-3 items-center`,
          styles.shadow,
          { transform: [{ scale: pressScale }] },
        ]}>
          {onPress && (
            <View style={tw`absolute top-2 right-2`}>
              <MaterialIcons name="chevron-right" size={14} color="#e5e7eb" />
            </View>
          )}
          <View style={[tw`w-10 h-10 rounded-xl items-center justify-center mb-1.5`, { backgroundColor: bg }]}>
            <MaterialCommunityIcons name={icon as any} size={20} color={color} />
          </View>
          <Text style={[tw`text-2xl font-bold`, { color }]}>{value}</Text>
          <Text style={tw`text-xs text-gray-400 mt-0.5`}>{label}</Text>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

// ── Live indicator dot ────────────────────────────────────────────────────────

function PulseDot() {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.6, duration: 800, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1,   duration: 800, useNativeDriver: true }),
      ])
    ).start();
  }, []);

  return (
    <View style={tw`items-center justify-center w-4 h-4 mr-1.5`}>
      <Animated.View style={[
        tw`absolute w-3 h-3 rounded-full bg-green-400 opacity-40`,
        { transform: [{ scale: pulse }] },
      ]} />
      <View style={tw`w-2 h-2 rounded-full bg-green-500`} />
    </View>
  );
}

// ── Expandable trip detail panel ─────────────────────────────────────────────
// Shown below the trip-card row when a trip card is tapped. Surfaces driver,
// stop-progress and next-stop ETA for that trip.

function TripDetailPanel({ trip }: { trip: ActiveTrip }) {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [trip.id]);

  const stopsTotal = trip.stopsTotal ?? 0;
  const stopsCompleted = trip.stopsCompleted ?? 0;
  const progress = stopsTotal > 0 ? stopsCompleted / stopsTotal : 0;
  // From trips.driver_id -> drivers (set in fetchActiveTrips).
  const driverName = trip.driverName ?? 'Unassigned';

  return (
    <Animated.View style={[
      tw`bg-white rounded-2xl p-4 mt-3`,
      styles.shadow,
      {
        opacity: anim,
        transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }],
      },
    ]}>
      {/* Driver + route */}
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center flex-1 mr-2`}>
          <View style={tw`w-9 h-9 bg-purple-50 rounded-xl items-center justify-center mr-2.5`}>
            <MaterialCommunityIcons name="account" size={18} color="#7c3aed" />
          </View>
          <View style={tw`flex-1`}>
            <Text style={tw`text-sm font-bold text-gray-900`} numberOfLines={1}>{driverName}</Text>
            <Text style={tw`text-xs text-gray-400`}>Driver</Text>
          </View>
        </View>
        <Text style={tw`text-xs text-gray-300 max-w-[100px]`} numberOfLines={1}>
          {trip.routeName ?? ''}
        </Text>
      </View>

      {/* Stop progress */}
      <View style={tw`mb-3`}>
        <View style={tw`flex-row items-center justify-between mb-1.5`}>
          <Text style={tw`text-xs font-semibold text-gray-500`}>Stops progress</Text>
          <Text style={tw`text-xs font-bold text-gray-700`}>{stopsCompleted}/{stopsTotal}</Text>
        </View>
        <View style={tw`h-2 bg-gray-100 rounded-full overflow-hidden`}>
          <View style={[tw`h-2 bg-blue-500 rounded-full`, { width: `${Math.round(progress * 100)}%` }]} />
        </View>
      </View>

      {/* Next stop / ETA */}
      <View style={tw`flex-row items-center bg-gray-50 rounded-xl px-3 py-2.5`}>
        <MaterialCommunityIcons name="map-marker-radius" size={16} color="#2563eb" />
        <View style={tw`ml-2 flex-1`}>
          <Text style={tw`text-xs text-gray-400`}>Next stop</Text>
          <Text style={tw`text-sm font-semibold text-gray-900`} numberOfLines={1}>
            {trip.nextStopName ?? 'All stops completed'}
          </Text>
        </View>
        {trip.etaMinutes != null && (
          <View style={tw`items-end`}>
            <Text style={tw`text-xs text-gray-400`}>ETA</Text>
            <Text style={tw`text-sm font-bold text-blue-600`}>{trip.etaMinutes} min</Text>
          </View>
        )}
      </View>
    </Animated.View>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function TransportDashboard() {
  const navigation = useNavigation<any>();

  // Resolved once on mount — every query below is scoped to this school.
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [resolvingSchool, setResolvingSchool] = useState(true);

  const [stats, setStats]           = useState<Stats>(EMPTY_STATS);
  const isFocused = useIsFocused();
  const loadedOnce = useRef(false);
  const [activeTrips, setActiveTrips] = useState<ActiveTrip[]>([]);
  const [events, setEvents]         = useState<TripEvent[]>([]);
  const [loading, setLoading]       = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState<string | null>(null);
  const [eventTab, setEventTab]     = useState<'all' | 'active' | 'done'>('all');
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());

  const headerAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(headerAnim, { toValue: 1, duration: 600, useNativeDriver: true }).start();
  }, []);

  // ── Resolve school_id for the signed-in user ────────────────────────────

  useEffect(() => {
    (async () => {
      setResolvingSchool(true);
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setLoading(false); return; }
        const tsc = user.user_metadata?.tsc_number;
        const id = await getCurrentUserSchoolId({ adm_no: null, tsc_number: tsc });
        setSchoolId(id);
        if (!id) setLoading(false); // nothing to load; don't leave the spinner up
      } finally {
        setResolvingSchool(false);
      }
    })();
  }, []);

  // ── Data ──────────────────────────────────────────────────────────────────

  const fetchStats = useCallback(async () => {
    if (!schoolId) return;
    try {
      const [routesRes, busesRes, runningRes, todayRes, completedRes] = await Promise.all([
        supabase.from('routes').select('*', { count: 'exact', head: true })
          .eq('school_id', schoolId).neq('status', 'archived'),
        supabase.from('buses').select('id, status').eq('school_id', schoolId),
        supabase.from('trips').select('bus_id, status')
          .eq('school_id', schoolId).in('status', [...IN_PROGRESS_TRIP_STATUSES]),
        supabase.from('trips').select('*', { count: 'exact', head: true })
          .eq('school_id', schoolId).eq('trip_date', today()).neq('status', 'cancelled'),
        supabase.from('trips').select('*', { count: 'exact', head: true })
          .eq('school_id', schoolId).eq('trip_date', today()).eq('status', 'completed'),
      ]);
      for (const r of [routesRes, busesRes, runningRes, todayRes, completedRes]) {
        if (r.error) throw r.error;
      }
      const fleet = summarizeFleet(busesRes.data ?? [], runningRes.data ?? []);
      setStats({
        totalRoutes: routesRes.count ?? 0,
        fleet: fleet.fleet,
        available: fleet.available,
        onRoad: fleet.onRoad,
        maintenance: fleet.maintenance,
        todayTrips: todayRes.count ?? 0,
        activeTrips: (runningRes.data ?? []).length,
        completedToday: completedRes.count ?? 0,
      });
    } catch (err) { console.error('fetchStats:', err); }
  }, [schoolId]);

  const fetchActiveTrips = useCallback(async () => {
    if (!schoolId) return;
    try {
      const [tripsRes, posRes] = await Promise.all([
        supabase
          .from('trips')
          .select('id, route_id, bus_id, driver_id, status, trip_type, routes(name), buses(plate_number), drivers(full_name, phone)')
          .eq('school_id', schoolId)
          .in('status', [...IN_PROGRESS_TRIP_STATUSES]),
        // Live position, stop progress and ETA (migration …0004).
        supabase.rpc('active_trip_positions'),
      ]);
      if (tripsRes.error) throw tripsRes.error;
      if (posRes.error) console.error('active_trip_positions:', posRes.error.message);

      const posById: Record<string, any> = Object.fromEntries(
        (posRes.data ?? []).map((p: any) => [p.trip_id, p]));

      const enriched: ActiveTrip[] = ((tripsRes.data ?? []) as any[]).map(trip => {
        const pos = posById[trip.id];
        return {
          ...trip,
          lat: pos?.lat ?? undefined,
          lng: pos?.lng ?? undefined,
          stopsTotal: pos?.stops_total ?? 0,
          stopsCompleted: pos?.stops_completed ?? 0,
          nextStopName: pos?.next_stop_name ?? null,
          etaMinutes: pos?.eta_minutes ?? null,
          driverName: trip.drivers?.full_name ?? 'Unassigned',
          driverPhone: trip.drivers?.phone ?? null,
          busPlate: trip.buses?.plate_number,
          routeName: trip.routes?.name,
        };
      });

      setActiveTrips(enriched);
    } catch (err) {
      console.error('fetchActiveTrips:', err);
    }
  }, [schoolId]);

  const fetchRecentEvents = useCallback(async () => {
    if (!schoolId) return;
    try {
      // trip_events has no school_id column; scope through trips.
      const { data, error } = await supabase
        .from('trip_events')
        .select('*, trips!inner(school_id)')
        .eq('trips.school_id', schoolId)
        .order('created_at', { ascending: false })
        .limit(30);
      if (error) throw error;
      setEvents(data ?? []);
    } catch (err) { console.error('fetchRecentEvents:', err); }
  }, [schoolId]);

  const fetchAll = useCallback(async () => {
    if (!schoolId) return;
    await Promise.all([fetchStats(), fetchActiveTrips(), fetchRecentEvents()]);
    setLastUpdated(new Date());
  }, [schoolId, fetchStats, fetchActiveTrips, fetchRecentEvents]);

  // Reload every time the dashboard comes back into view, so changes made in
  // the Buses / Routes / Trips tabs show up immediately.
  useFocusEffect(useCallback(() => {
    if (!schoolId) return;
    if (!loadedOnce.current) setLoading(true);
    fetchAll().finally(() => { loadedOnce.current = true; setLoading(false); });
  }, [schoolId, fetchAll]));

  const onRefresh = () => {
    if (!schoolId) return;
    setRefreshing(true);
    fetchAll().finally(() => setRefreshing(false));
  };

  // ── Realtime ──────────────────────────────────────────────────────────────
  // trip_events / trips / buses are RLS-protected, so only this school's rows
  // are delivered. (buses must be in the supabase_realtime publication for its
  // changes to arrive; the focus refresh above covers it otherwise.)

  useEffect(() => {
    if (!schoolId) return;
    const channel = supabase.channel(`dashboard-${schoolId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trip_events' }, () => {
        fetchRecentEvents();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', filter: `school_id=eq.${schoolId}` }, () => {
        fetchActiveTrips(); fetchStats();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'buses', filter: `school_id=eq.${schoolId}` }, () => {
        fetchStats();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [schoolId, fetchRecentEvents, fetchStats, fetchActiveTrips]);

  // Live positions: poll while the dashboard is visible and buses are running.
  useEffect(() => {
    if (!schoolId || !isFocused || activeTrips.length === 0) return;
    const id = setInterval(fetchActiveTrips, POSITION_REFRESH_MS);
    return () => clearInterval(id);
  }, [schoolId, isFocused, activeTrips.length, fetchActiveTrips]);

  // ── Filtered events ───────────────────────────────────────────────────────

  const filteredEvents = events.filter(e => {
    if (eventTab === 'active')   return ['trip.started', 'trip.departed', 'trip.stop_arrived', 'trip.resumed'].includes(e.type);
    if (eventTab === 'done')     return ['trip.completed', 'trip.cancelled'].includes(e.type);
    return true;
  });

  const mapCenter = activeTrips.find(t => t.lat != null && t.lng != null) ?? null;
  const selectedTripData = activeTrips.find(t => t.id === selectedTrip) ?? null;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />

      {/* ── Header ── */}
      <Animated.View style={[
        tw`bg-white px-5 pt-14 pb-5`,
        styles.shadow,
        { opacity: headerAnim, transform: [{ translateY: headerAnim.interpolate({ inputRange: [0,1], outputRange: [-20, 0] }) }] },
      ]}>
        <View style={tw`flex-row items-center justify-between mb-4`}>
          <View>
            <Text style={tw`text-2xl font-bold text-gray-900`}>Transport</Text>
            <Text style={tw`text-xs text-gray-400 mt-0.5`}>
              {formatDate()} · Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          </View>
          <View style={tw`flex-row items-center gap-2`}>
            {stats.activeTrips > 0 && (
              <View style={tw`flex-row items-center bg-green-50 px-3 py-1.5 rounded-full border border-green-100`}>
                <PulseDot />
                <Text style={tw`text-green-700 text-xs font-bold`}>{stats.activeTrips} live</Text>
              </View>
            )}
            <TouchableOpacity
              style={tw`w-9 h-9 bg-gray-100 rounded-full items-center justify-center`}
              onPress={onRefresh}
            >
              <MaterialIcons name="refresh" size={18} color="#6b7280" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Stat cards — tappable, navigate to the relevant screen */}
        <View style={tw`flex-row gap-2`}>
          {STAT_CARDS.map((card, i) => (
            <StatCard
              key={card.key}
              icon={card.icon}
              label={card.label}
              value={stats[card.key as keyof Stats]}
              color={card.color}
              bg={card.bg}
              delay={i * 80}
              onPress={() => navigation.navigate(card.screen, card.params)}
            />
          ))}
        </View>
      </Animated.View>

      <ScrollView
        style={tw`flex-1`}
        contentContainerStyle={tw`pb-12`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#2563eb" />}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Today summary ── */}
        <View style={tw`px-5 mt-5`}>
          <View style={tw`flex-row gap-3`}>
            <Pressable
              style={({ pressed }) => [tw`flex-1 bg-white rounded-2xl p-4`, styles.shadow, pressed && tw`opacity-80`]}
              onPress={() => navigation.navigate('Routes', { initialTab: TAB_TRIPS })}
            >
              <View style={tw`flex-row items-center justify-between mb-2`}>
                <View style={tw`w-10 h-10 bg-green-50 rounded-xl items-center justify-center`}>
                  <MaterialCommunityIcons name="play-circle" size={22} color="#059669" />
                </View>
                <MaterialIcons name="chevron-right" size={18} color="#d1d5db" />
              </View>
              <Text style={tw`text-3xl font-bold text-green-600`}>{stats.activeTrips}</Text>
              <Text style={tw`text-xs text-gray-500 mt-0.5`}>Active trips</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [tw`flex-1 bg-white rounded-2xl p-4`, styles.shadow, pressed && tw`opacity-80`]}
              onPress={() => navigation.navigate('Routes', { initialTab: TAB_TRIPS })}
            >
              <View style={tw`flex-row items-center justify-between mb-2`}>
                <View style={tw`w-10 h-10 bg-blue-50 rounded-xl items-center justify-center`}>
                  <MaterialCommunityIcons name="check-circle" size={22} color="#2563eb" />
                </View>
                <MaterialIcons name="chevron-right" size={18} color="#d1d5db" />
              </View>
              <Text style={tw`text-3xl font-bold text-blue-600`}>{stats.completedToday}</Text>
              <Text style={tw`text-xs text-gray-500 mt-0.5`}>Completed today · of {stats.todayTrips}</Text>
            </Pressable>
          </View>
        </View>

        {/* ── Quick actions ── */}
        <View style={tw`px-5 mt-5`}>
          <Text style={tw`text-base font-bold text-gray-900 mb-3`}>Quick Actions</Text>
          <View style={tw`flex-row gap-2`}>
            {[
              { label: 'Routes',   icon: 'map-marker-path', color: '#2563eb', bg: '#dbeafe', screen: 'Routes',  params: { initialTab: TAB_ROUTE_MANAGEMENT } },
              { label: 'Fleet',    icon: 'bus',             color: '#059669', bg: '#dcfce7', screen: 'Routes',  params: { initialTab: TAB_BUSES } },
              { label: 'Trips',    icon: 'calendar-clock',  color: '#7c3aed', bg: '#ede9fe', screen: 'Routes',  params: { initialTab: TAB_TRIPS } },
              { label: 'Reports',  icon: 'chart-bar',       color: '#d97706', bg: '#fef3c7', screen: 'Reports', params: undefined },
            ].map(item => (
              <Pressable
                key={item.label}
                style={({ pressed }) => [
                  tw`flex-1 bg-white rounded-2xl py-3.5 px-2 items-center`,
                  styles.shadow,
                  pressed && { opacity: 0.75, transform: [{ scale: 0.96 }] },
                ]}
                onPress={() => navigation.navigate(item.screen, item.params)}
              >
                <View style={[tw`w-11 h-11 rounded-xl items-center justify-center mb-2`, { backgroundColor: item.bg }]}>
                  <MaterialCommunityIcons name={item.icon as any} size={22} color={item.color} />
                </View>
                <Text style={tw`text-xs font-semibold text-gray-700`}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* ── Schedule trip CTA ── */}
        <View style={tw`px-5 mt-4`}>
          <Pressable
            style={({ pressed }) => [
              tw`bg-blue-600 rounded-2xl px-5 py-4 flex-row items-center justify-between`,
              pressed && tw`opacity-90`,
            ]}
            onPress={() => navigation.navigate('Routes', { initialTab: TAB_TRIPS })}
          >
            <View>
              <Text style={tw`text-white font-bold text-base`}>Schedule a Trip</Text>
              <Text style={tw`text-blue-200 text-xs mt-0.5`}>Assign bus + route + time</Text>
            </View>
            <View style={tw`w-10 h-10 bg-white/20 rounded-xl items-center justify-center`}>
              <MaterialCommunityIcons name="plus" size={24} color="#fff" />
            </View>
          </Pressable>
        </View>

        {/* ── Live map ── */}
        <View style={tw`px-5 mt-5`}>
          <View style={tw`flex-row items-center justify-between mb-3`}>
            <Text style={tw`text-base font-bold text-gray-900`}>Live Map</Text>
            {activeTrips.length > 0 ? (
              <View style={tw`flex-row items-center`}>
                <PulseDot />
                <Text style={tw`text-xs text-green-600 font-semibold`}>
                  {stats.onRoad} on the road · {activeTrips.filter(t => t.lat != null).length} with GPS
                </Text>
              </View>
            ) : (
              <Text style={tw`text-xs text-gray-400`}>No buses on the road</Text>
            )}
          </View>

          <View style={[tw`rounded-2xl overflow-hidden bg-gray-100`, styles.shadow, { height: 240 }]}>
            {Platform.OS !== 'web' && MapboxMap ? (
              <MapboxMap
                style={{ flex: 1 }}
                styleURL={MapboxLib.StyleURL.Street}
                pitchEnabled={false}
                rotateEnabled={false}
                attributionEnabled={false}
                logoEnabled={false}
              >
                <MapboxCamera
                  centerCoordinate={[mapCenter?.lng ?? 36.8219, mapCenter?.lat ?? -1.2921]}
                  zoomLevel={activeTrips.length > 0 ? 11 : 10}
                />
                {activeTrips.filter(t => t.lat != null && t.lng != null).map(trip => (
                  <MapboxAnnotation
                    key={trip.id}
                    id={`bus-${trip.id}`}
                    coordinate={[trip.lng!, trip.lat!]}
                    onSelected={() => setSelectedTrip(selectedTrip === trip.id ? null : trip.id)}
                  >
                    <View>
                      <View style={[
                        styles.busMarker,
                        selectedTrip === trip.id && { backgroundColor: '#7c3aed', transform: [{ scale: 1.2 }] },
                      ]}>
                        <MaterialCommunityIcons name="bus" size={14} color="#fff" />
                      </View>
                      {selectedTrip === trip.id && (
                        <View style={styles.tripPopup}>
                          <Text style={styles.tripPopupText} numberOfLines={1}>
                            {trip.routeName ?? 'Route'}
                          </Text>
                          <Text style={styles.tripPopupSub}>
                            {trip.busPlate ?? '—'}
                          </Text>
                        </View>
                      )}
                    </View>
                  </MapboxAnnotation>
                ))}
              </MapboxMap>
            ) : (
              /* Web / no GPS fallback */
              <View style={tw`flex-1 items-center justify-center`}>
                <MaterialCommunityIcons name="map-search" size={40} color="#d1d5db" />
                <Text style={tw`text-gray-400 text-sm font-semibold mt-2`}>
                  {Platform.OS === 'web' ? 'Live map — native app only' : 'No buses on the road'}
                </Text>
                {activeTrips.length > 0 && Platform.OS === 'web' && (
                  <Text style={tw`text-gray-300 text-xs mt-1`}>{activeTrips.length} buses running</Text>
                )}
              </View>
            )}
          </View>

          {/* Active trip cards — tap to expand driver / progress / ETA below */}
          {activeTrips.length > 0 && (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={tw`mt-3`} contentContainerStyle={tw`gap-3 px-0.5`}>
                {activeTrips.map(trip => {
                  const isSelected = selectedTrip === trip.id;
                  return (
                    <Pressable
                      key={trip.id}
                      style={({ pressed }) => [
                        tw`bg-white rounded-xl px-4 py-3`,
                        styles.shadow,
                        { width: 200 },
                        isSelected && { borderWidth: 2, borderColor: '#2563eb' },
                        pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
                      ]}
                      onPress={() => setSelectedTrip(isSelected ? null : trip.id)}
                    >
                      <View style={tw`flex-row items-center mb-1.5`}>
                        <View style={tw`w-6 h-6 bg-green-50 rounded-lg items-center justify-center mr-2`}>
                          <MaterialCommunityIcons name="bus" size={14} color="#059669" />
                        </View>
                        <Text style={tw`font-bold text-gray-900 text-xs flex-1`} numberOfLines={1}>
                          {trip.busPlate ?? '—'}
                        </Text>
                        <View style={tw`w-1.5 h-1.5 bg-green-500 rounded-full`} />
                      </View>
                      <Text style={tw`text-xs text-gray-500`} numberOfLines={1}>
                        {trip.routeName ?? 'Unknown route'}
                      </Text>
                      <View style={tw`flex-row items-center justify-between mt-1.5`}>
                        <Text style={tw`text-xs text-gray-400 capitalize`}>{trip.trip_type} run</Text>
                        <MaterialCommunityIcons
                          name={isSelected ? 'chevron-up' : 'chevron-down'}
                          size={14}
                          color="#9ca3af"
                        />
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Expanded detail panel for the selected trip */}
              {selectedTripData && <TripDetailPanel key={selectedTripData.id} trip={selectedTripData} />}
            </>
          )}
        </View>

        {/* ── Activity feed ── */}
        <View style={tw`px-5 mt-5`}>
          <View style={tw`flex-row items-center justify-between mb-3`}>
            <Text style={tw`text-base font-bold text-gray-900`}>Activity Feed</Text>
            <Text style={tw`text-xs text-gray-400`}>{filteredEvents.length} events</Text>
          </View>

          {/* Tab pills */}
          <View style={tw`flex-row bg-gray-100 rounded-xl p-1 mb-3`}>
            {(['all', 'active', 'done'] as const).map(tab => (
              <TouchableOpacity
                key={tab}
                style={[tw`flex-1 py-1.5 rounded-lg items-center`, eventTab === tab && tw`bg-white`]}
                onPress={() => setEventTab(tab)}
              >
                <Text style={[tw`text-xs font-semibold`, eventTab === tab ? tw`text-gray-900` : tw`text-gray-400`]}>
                  {tab === 'all' ? 'All' : tab === 'active' ? 'In progress' : 'Completed'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {filteredEvents.length === 0 ? (
            <View style={[tw`bg-white rounded-2xl p-8 items-center`, styles.shadow]}>
              <MaterialCommunityIcons name="bell-off-outline" size={40} color="#d1d5db" />
              <Text style={tw`text-gray-400 font-semibold mt-3`}>No events yet</Text>
              <Text style={tw`text-gray-300 text-xs text-center mt-1`}>
                Events appear here when trips are running
              </Text>
            </View>
          ) : (
            <View style={[tw`bg-white rounded-2xl overflow-hidden`, styles.shadow]}>
              {filteredEvents.slice(0, 20).map((event, i) => {
                const cfg = EVENT_CONFIG[event.type] ?? { icon: 'bell', color: '#6b7280', label: event.type };
                const time = new Date(event.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const isLast = i === Math.min(filteredEvents.length, 20) - 1;

                return (
                  <View key={event.id} style={[tw`flex-row items-center px-4 py-3`, !isLast && tw`border-b border-gray-50`]}>
                    <View style={[tw`w-8 h-8 rounded-full items-center justify-center mr-3`, { backgroundColor: cfg.color + '15' }]}>
                      <MaterialCommunityIcons name={cfg.icon as any} size={15} color={cfg.color} />
                    </View>
                    <View style={tw`flex-1`}>
                      <Text style={tw`text-sm font-semibold text-gray-900`}>{cfg.label}</Text>
                      <Text style={tw`text-xs text-gray-400 mt-0.5`}>
                        Trip {event.trip_id.slice(0, 6)}…
                        {event.payload?.stopId ? ` · stop ${event.payload.stopId.slice(0, 6)}…` : ''}
                      </Text>
                    </View>
                    <Text style={tw`text-xs text-gray-300 ml-2`}>{time}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {(loading || resolvingSchool) && (
        <View style={tw`absolute inset-0 bg-black/5 items-center justify-center`}>
          <View style={[tw`bg-white rounded-2xl px-8 py-6 items-center`, styles.shadow]}>
            <ActivityIndicator size="large" color="#2563eb" />
            <Text style={tw`mt-3 text-gray-600 font-semibold`}>Loading...</Text>
          </View>
        </View>
      )}
    </View>
  );
}

function formatDate() {
  return new Date().toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long' });
}

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  busMarker: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#fff',
  },
  tripPopup: {
    position: 'absolute',
    bottom: 36,
    left: -60,
    width: 140,
    backgroundColor: '#fff',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 4,
  },
  tripPopupText: { fontSize: 11, fontWeight: '700', color: '#111827' },
  tripPopupSub:  { fontSize: 10, color: '#6b7280', marginTop: 1 },
});
