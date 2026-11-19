import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import tw from 'twrnc';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import {
  DEFAULT_SCHOOL_TZ, addDaysISO, dateRange, formatDisplayDate, formatTimeInTz, localDateISO,
} from '../../../utils/transportTime';
import {
  BusOption, DriverOption, RouteOption, TRIP_TYPE_CONFIG, TripStatus, TripType, rpc,
} from '../../../components/transport/tripShared';
import ScheduleTripModal from '../../../components/transport/ScheduleTripModal';
import CancelTripModal from '../../../components/transport/CancelTripModal';
import RecurringSchedulesModal from '../../../components/transport/RecurringSchedulesModal';
// Alert.alert with buttons is a no-op on web; these fall back to window.confirm/alert.
import { confirmAsync, notify } from '../../../utils/classroom';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Trip {
  id: string;
  route_id: string;
  bus_id: string | null;
  driver_id: string | null;
  trip_type: TripType;
  trip_date: string;
  scheduled_start: string | null;
  scheduled_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  status: TripStatus;
  cancel_reason: string | null;
  schedule_id: string | null;
  routes?: { name: string; direction: string } | null;
  buses?: { plate_number: string } | null;
}

interface RouteRow extends RouteOption { status: string; }

// ── Constants ─────────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<TripStatus, { label: string; color: string; bg: string }> = {
  scheduled: { label: 'Scheduled', color: '#d97706', bg: '#fef3c7' },
  boarding:  { label: 'Boarding',  color: '#7c3aed', bg: '#ede9fe' },
  active:    { label: 'En Route',  color: '#059669', bg: '#dcfce7' },
  at_stop:   { label: 'At Stop',   color: '#2563eb', bg: '#dbeafe' },
  completed: { label: 'Completed', color: '#6b7280', bg: '#f3f4f6' },
  cancelled: { label: 'Cancelled', color: '#dc2626', bg: '#fee2e2' },
};

const IN_PROGRESS: TripStatus[] = ['boarding', 'active', 'at_stop'];
const FINAL: TripStatus[] = ['completed', 'cancelled'];
const PAST_DAYS = 3;
const FUTURE_DAYS = 14;

// ── Main component ─────────────────────────────────────────────────────────────

export default function TripsTab() {
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [tz, setTz] = useState(DEFAULT_SCHOOL_TZ);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [studentCounts, setStudentCounts] = useState<Record<string, number>>({});
  const [trips, setTrips] = useState<Trip[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);

  // Recomputed every render, so it rolls over at the school's midnight.
  const today = localDateISO(tz);
  const [viewDate, setViewDate] = useState<string>(() => localDateISO(DEFAULT_SCHOOL_TZ));
  const viewDateRef = useRef(viewDate);
  viewDateRef.current = viewDate;

  const [showSchedule, setShowSchedule] = useState(false);
  const [showRecurring, setShowRecurring] = useState(false);
  const [cancelTrip, setCancelTrip] = useState<Trip | null>(null);

  // ── Data ────────────────────────────────────────────────────────────────────

  const fetchTrips = useCallback(async (sid: string, date: string) => {
    const { data, error } = await supabase
      .from('trips')
      .select('*, routes(name, direction), buses(plate_number)')
      .eq('school_id', sid)
      .eq('trip_date', date)
      .order('scheduled_start', { ascending: true });
    if (error) throw new Error(error.message);
    if (date === viewDateRef.current) setTrips(data ?? []);
  }, []);

  const fetchReferenceData = async (sid: string) => {
    const [schoolRes, routesRes, busesRes, driversRes, studentsRes] = await Promise.all([
      supabase.from('schools').select('timezone').eq('id', sid).single(),
      supabase.from('routes').select('id, name, direction, status, duration_s, bus_id').eq('school_id', sid).order('name'),
      supabase.from('buses').select('id, plate_number, capacity, status, driver_id').eq('school_id', sid).order('plate_number'),
      supabase.from('drivers').select('id, full_name, phone, status').eq('school_id', sid).order('full_name'),
      supabase.from('students').select('route_id').eq('school_id', sid).not('route_id', 'is', null),
    ]);
    for (const r of [routesRes, busesRes, driversRes]) if (r.error) throw new Error(r.error.message);

    const schoolTz = schoolRes.data?.timezone ?? DEFAULT_SCHOOL_TZ;
    setTz(schoolTz);
    setRoutes(routesRes.data ?? []);
    setBuses(busesRes.data ?? []);
    setDrivers(driversRes.data ?? []);
    const counts: Record<string, number> = {};
    for (const s of studentsRes.data ?? []) counts[s.route_id] = (counts[s.route_id] ?? 0) + 1;
    setStudentCounts(counts);
    return schoolTz;
  };

  const bootstrap = useCallback(async () => {
    setLoadError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You are signed out. Sign in again to manage trips.');
      const sid = await getCurrentUserSchoolId({ adm_no: null, tsc_number: user.user_metadata?.tsc_number });
      setSchoolId(sid);
      if (!sid) return;
      const schoolTz = await fetchReferenceData(sid);
      const date = viewDateRef.current || localDateISO(schoolTz);
      await fetchTrips(sid, date);
    } catch (err: any) {
      setLoadError(err.message ?? 'Could not load trips.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchTrips]);

  useEffect(() => { bootstrap().finally(() => setLoading(false)); }, [bootstrap]);

  // Live status updates for this school's trips.
  useEffect(() => {
    if (!schoolId) return;
    const channel = supabase
      .channel(`trips-tab-${schoolId}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'trips', filter: `school_id=eq.${schoolId}` },
        (payload: any) => {
          const date = payload.new?.trip_date ?? payload.old?.trip_date;
          if (!date || date === viewDateRef.current) fetchTrips(schoolId, viewDateRef.current).catch(() => {});
        })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [schoolId, fetchTrips]);

  const reloadTrips = async () => {
    if (!schoolId) return;
    try { await fetchTrips(schoolId, viewDateRef.current); }
    catch (err: any) { notify('Error', err.message); }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await bootstrap();
    setRefreshing(false);
  };

  const switchDate = (date: string) => {
    setViewDate(date);
    viewDateRef.current = date;
    setTrips([]);
    reloadTrips();
  };

  // ── Actions ─────────────────────────────────────────────────────────────────

  const act = async (trip: Trip, fn: string, okMessage?: string) => {
    if (actingId) return;
    setActingId(trip.id);
    try {
      await rpc(fn, { p_trip_id: trip.id });
      await reloadTrips();
      if (okMessage) notify('Done', okMessage);
    } catch (err: any) {
      notify('Error', err.message);
    } finally {
      setActingId(null);
    }
  };

  const confirmComplete = async (trip: Trip) => {
    const ok = await confirmAsync(
      'End this trip?',
      trip.status === 'boarding'
        ? 'The bus is still boarding. Ending now marks the trip completed and stops live tracking.'
        : 'Use this when the bus has finished the route, or the final stop was not detected automatically.',
      'End Trip',
    );
    if (ok) act(trip, 'complete_trip');
  };

  // ── Derived ─────────────────────────────────────────────────────────────────

  const count = (statuses: TripStatus[]) => trips.filter(t => statuses.includes(t.status)).length;
  const activeRoutes = routes.filter(r => r.status === 'active');
  const activeBuses = buses.filter(b => b.status === 'active');
  const activeDrivers = drivers.filter(d => d.status === 'active');
  const routeNames = Object.fromEntries(routes.map(r => [r.id, r.name]));
  const busPlates = Object.fromEntries(buses.map(b => [b.id, b.plate_number]));
  const driverNames = Object.fromEntries(drivers.map(d => [d.id, d.full_name]));
  const dateStrip = dateRange(addDaysISO(today, -PAST_DAYS), PAST_DAYS + FUTURE_DAYS);
  const canSchedule = viewDate >= today;

  // ── Render ──────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50`}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  if (loadError || !schoolId) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50 px-8`}>
        <MaterialIcons name={loadError ? 'error-outline' : 'school'} size={48} color="#9ca3af" />
        <Text style={tw`text-gray-700 font-semibold mt-3 text-center`}>
          {loadError ?? 'Your account is not linked to a school, so trips cannot be managed.'}
        </Text>
        <TouchableOpacity
          style={tw`mt-4 bg-blue-600 px-5 py-2.5 rounded-xl`}
          onPress={() => { setLoading(true); bootstrap().finally(() => setLoading(false)); }}
        >
          <Text style={tw`text-white font-semibold`}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView
        style={tw`flex-1`}
        contentContainerStyle={tw`pb-12`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={tw`px-5 pt-12 pb-3`}>
          <Text style={tw`text-3xl font-bold text-gray-900`}>Trips</Text>
          <Text style={tw`text-gray-500 text-base mt-1`}>Schedule and monitor bus runs</Text>
        </View>

        {/* Date strip: a few past days for history, two weeks ahead */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={tw`px-5 pb-1 gap-2`} style={tw`mb-4`}>
          {dateStrip.map(date => {
            const selected = date === viewDate;
            return (
              <TouchableOpacity
                key={date}
                style={[tw`px-4 py-2.5 rounded-xl`, selected ? tw`bg-blue-600` : tw`bg-white`, styles.shadow]}
                onPress={() => switchDate(date)}
              >
                <Text style={[tw`text-xs font-semibold`, selected ? tw`text-white` : date < today ? tw`text-gray-400` : tw`text-gray-600`]}>
                  {date === today ? 'Today' : formatDisplayDate(date)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={tw`flex-row px-5 gap-2 mb-5`}>
          <MiniPill label="Running"   value={count(IN_PROGRESS)}    color="#059669" />
          <MiniPill label="Scheduled" value={count(['scheduled'])}  color="#d97706" />
          <MiniPill label="Done"      value={count(['completed'])}  color="#6b7280" />
          <MiniPill label="Cancelled" value={count(['cancelled'])}  color="#dc2626" />
        </View>

        <View style={tw`px-5 mb-5 flex-row gap-3`}>
          <TouchableOpacity
            style={tw`flex-1 ${canSchedule ? 'bg-blue-600' : 'bg-gray-300'} rounded-xl py-3.5 flex-row items-center justify-center`}
            onPress={() => setShowSchedule(true)}
            disabled={!canSchedule}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={tw`text-white font-bold ml-2`}>Schedule Trip</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={tw`bg-white border border-blue-200 rounded-xl px-4 py-3.5 flex-row items-center justify-center`}
            onPress={() => setShowRecurring(true)}
          >
            <MaterialIcons name="repeat" size={20} color="#2563eb" />
            <Text style={tw`text-blue-700 font-bold ml-1.5`}>Recurring</Text>
          </TouchableOpacity>
        </View>

        <View style={tw`px-5`}>
          <Text style={tw`text-lg font-bold text-gray-900 mb-3`}>
            {viewDate === today ? "Today's Trips" : formatDisplayDate(viewDate)} ({trips.length})
          </Text>

          {trips.length === 0 ? (
            <View style={[tw`bg-white rounded-2xl p-8 items-center`, styles.shadow]}>
              <MaterialCommunityIcons name="calendar-blank" size={48} color="#d1d5db" />
              <Text style={tw`text-gray-400 font-semibold mt-3`}>No trips on this day</Text>
              {canSchedule && (
                <Text style={tw`text-gray-400 text-sm text-center mt-1`}>
                  Tap "Schedule Trip", or set up a recurring schedule
                </Text>
              )}
            </View>
          ) : trips.map(trip => (
            <TripCard
              key={trip.id}
              trip={trip}
              tz={tz}
              isToday={trip.trip_date === today}
              driverName={trip.driver_id ? driverNames[trip.driver_id] ?? 'Unknown driver' : null}
              acting={actingId === trip.id}
              onStart={() => act(trip, 'start_trip')}
              onDepart={() => act(trip, 'depart_trip')}
              onComplete={() => confirmComplete(trip)}
              onCancel={() => setCancelTrip(trip)}
            />
          ))}
        </View>
      </ScrollView>

      <ScheduleTripModal
        visible={showSchedule}
        onClose={() => setShowSchedule(false)}
        onScheduled={msg => {
          setShowSchedule(false);
          reloadTrips();
          notify('Trip Scheduled', msg);
        }}
        routes={activeRoutes}
        buses={activeBuses}
        drivers={activeDrivers}
        studentCounts={studentCounts}
        tz={tz}
        today={today}
        initialDate={viewDate}
        onRoutesChanged={async () => { if (schoolId) await fetchReferenceData(schoolId); }}
      />

      <RecurringSchedulesModal
        visible={showRecurring}
        onClose={() => setShowRecurring(false)}
        onTripsGenerated={reloadTrips}
        schoolId={schoolId}
        routes={activeRoutes}
        routeNames={routeNames}
        buses={activeBuses}
        busPlates={busPlates}
        drivers={activeDrivers}
        driverNames={driverNames}
        today={today}
      />

      <CancelTripModal
        tripId={cancelTrip?.id ?? null}
        description={cancelTrip
          ? `${TRIP_TYPE_CONFIG[cancelTrip.trip_type]?.label ?? 'Trip'} on ${cancelTrip.routes?.name ?? 'route'}, ` +
            `${formatDisplayDate(cancelTrip.trip_date)} at ${formatTimeInTz(cancelTrip.scheduled_start, tz)}`
          : ''}
        onClose={() => setCancelTrip(null)}
        onCancelled={() => { setCancelTrip(null); reloadTrips(); }}
      />
    </View>
  );
}

// ── TripCard ──────────────────────────────────────────────────────────────────

function TripCard({ trip, tz, isToday, driverName, acting, onStart, onDepart, onComplete, onCancel }: {
  trip: Trip;
  tz: string;
  isToday: boolean;
  driverName: string | null;
  acting: boolean;
  onStart: () => void;
  onDepart: () => void;
  onComplete: () => void;
  onCancel: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const typeCfg = TRIP_TYPE_CONFIG[trip.trip_type] ?? TRIP_TYPE_CONFIG.special;
  const statusCfg = STATUS_CONFIG[trip.status] ?? STATUS_CONFIG.scheduled;
  const timeWindow = `${formatTimeInTz(trip.scheduled_start, tz)}–${formatTimeInTz(trip.scheduled_end, tz)}`;

  const canStart = trip.status === 'scheduled' && isToday;
  const canDepart = trip.status === 'boarding';
  const canComplete = IN_PROGRESS.includes(trip.status);
  const canCancel = !FINAL.includes(trip.status);

  return (
    <View style={[tw`bg-white rounded-2xl mb-3 overflow-hidden`, styles.shadow]}>
      <TouchableOpacity style={tw`flex-row items-center px-4 py-3.5`} onPress={() => setExpanded(e => !e)} activeOpacity={0.7}>
        <View style={[tw`w-10 h-10 rounded-xl items-center justify-center mr-3`, { backgroundColor: typeCfg.color + '18' }]}>
          <MaterialCommunityIcons name={typeCfg.icon as any} size={20} color={typeCfg.color} />
        </View>
        <View style={tw`flex-1`}>
          <Text style={tw`font-bold text-gray-900`} numberOfLines={1}>{trip.routes?.name ?? 'Unknown Route'}</Text>
          <Text style={tw`text-xs text-gray-500 mt-0.5`}>
            {trip.buses?.plate_number ?? 'No bus'} · {timeWindow}{trip.schedule_id ? ' · recurring' : ''}
          </Text>
        </View>
        <View style={[tw`px-2.5 py-1 rounded-full mr-2`, { backgroundColor: statusCfg.bg }]}>
          <Text style={[tw`text-xs font-semibold`, { color: statusCfg.color }]}>{statusCfg.label}</Text>
        </View>
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={20} color="#9ca3af" />
      </TouchableOpacity>

      {expanded && (
        <View style={tw`border-t border-gray-100 px-4 py-3`}>
          <View style={tw`flex-row gap-3 mb-3`}>
            <DetailChip label="Type" value={typeCfg.label} />
            <DetailChip label="Driver" value={driverName ?? 'Not assigned'} />
          </View>
          <View style={tw`flex-row gap-3 mb-3`}>
            <DetailChip label="Scheduled" value={timeWindow} />
            <DetailChip label="Date" value={formatDisplayDate(trip.trip_date)} />
          </View>
          {(trip.actual_start || trip.actual_end) && (
            <View style={tw`flex-row gap-3 mb-3`}>
              <DetailChip label="Started" value={formatTimeInTz(trip.actual_start, tz)} />
              <DetailChip label="Ended" value={formatTimeInTz(trip.actual_end, tz)} />
            </View>
          )}
          {trip.status === 'cancelled' && trip.cancel_reason && (
            <View style={tw`bg-red-50 rounded-xl px-3 py-2.5 mb-3`}>
              <Text style={tw`text-xs text-red-400 mb-0.5`}>Cancellation reason</Text>
              <Text style={tw`text-sm text-red-800`}>{trip.cancel_reason}</Text>
            </View>
          )}

          {acting ? <ActivityIndicator color="#2563eb" style={tw`my-2`} /> : (
            <View style={tw`flex-row flex-wrap gap-2`}>
              {canStart && <ActionButton label="Start Boarding" icon="play-arrow" color="#059669" onPress={onStart} />}
              {canDepart && <ActionButton label="En Route" icon="directions-bus" color="#059669" onPress={onDepart} />}
              {canComplete && <ActionButton label="End Trip" icon="stop" color="#2563eb" onPress={onComplete} />}
              {canCancel && <ActionButton label="Cancel Trip" icon="cancel" color="#ef4444" onPress={onCancel} />}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

// ── Small helpers ─────────────────────────────────────────────────────────────

function ActionButton({ label, icon, color, onPress }: { label: string; icon: string; color: string; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[tw`flex-1 flex-row items-center justify-center py-2.5 rounded-xl border`, { borderColor: color + '55', backgroundColor: color + '10' }]}
      onPress={onPress}
    >
      <MaterialIcons name={icon as any} size={16} color={color} />
      <Text style={[tw`text-xs font-semibold ml-1`, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function MiniPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={[tw`flex-1 bg-white rounded-xl px-2 py-2.5 items-center`, styles.shadow]}>
      <Text style={[tw`text-xl font-bold`, { color }]}>{value}</Text>
      <Text style={tw`text-xs text-gray-400 mt-0.5`}>{label}</Text>
    </View>
  );
}

function DetailChip({ label, value }: { label: string; value: string }) {
  return (
    <View style={tw`flex-1 bg-gray-50 rounded-xl px-3 py-2.5`}>
      <Text style={tw`text-xs text-gray-400 mb-0.5`}>{label}</Text>
      <Text style={tw`text-sm font-semibold text-gray-800`} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.07,
    shadowRadius: 4,
    elevation: 2,
  },
});
