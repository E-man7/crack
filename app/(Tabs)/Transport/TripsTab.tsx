/**
 * TripsTab.tsx
 * Admin screen — schedule and monitor trips.
 *
 * Trip = a bus running a route on a specific date at a specific time.
 * Bus is assigned per trip, NOT per route.
 * Driver assignment is placeholder — wired later when driver section is built.
 *
 * Status machine (read-only here, engine drives transitions):
 *   scheduled → boarding → active → completed
 *                                 → cancelled
 *
 * DB tables:
 *   trips   (id, route_id, bus_id, driver_id, trip_type, trip_date,
 *            scheduled_start, actual_start, actual_end, status, school_id)
 *   routes  (id, name, direction, school_id)
 *   buses   (id, plate_number, capacity, status)
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import tw from 'twrnc';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';

// ── Types ─────────────────────────────────────────────────────────────────────

type TripType   = 'morning' | 'afternoon' | 'special';
type TripStatus = 'scheduled' | 'boarding' | 'active' | 'at_stop' | 'completed' | 'cancelled';

interface Route  { id: string; name: string; direction: string; }
interface Bus    { id: string; plate_number: string; capacity: number; status: string; }

interface Trip {
  id: string;
  route_id: string;
  bus_id: string;
  trip_type: TripType;
  trip_date: string;
  scheduled_start: string | null;
  actual_start: string | null;
  actual_end: string | null;
  status: TripStatus;
  school_id: string;
  routes?: { name: string; direction: string };
  buses?: { plate_number: string };
}

// ── Constants ─────────────────────────────────────────────────────────────────

const TODAY = new Date().toISOString().split('T')[0];

const TRIP_TYPE_CONFIG: Record<TripType, { label: string; icon: string; color: string; time: string }> = {
  morning:   { label: 'Morning Pickup',    icon: 'weather-sunrise', color: '#f59e0b', time: '06:30' },
  afternoon: { label: 'Afternoon Dropoff', icon: 'weather-sunset',  color: '#7c3aed', time: '15:30' },
  special:   { label: 'Special Trip',      icon: 'star-circle',     color: '#2563eb', time: '08:00' },
};

const STATUS_CONFIG: Record<TripStatus, { label: string; color: string; bg: string; icon: string }> = {
  scheduled: { label: 'Scheduled', color: '#d97706', bg: '#fef3c7', icon: 'clock-outline' },
  boarding:  { label: 'Boarding',  color: '#7c3aed', bg: '#ede9fe', icon: 'account-arrow-right' },
  active:    { label: 'Active',    color: '#059669', bg: '#dcfce7', icon: 'play-circle' },
  at_stop:   { label: 'At Stop',   color: '#2563eb', bg: '#dbeafe', icon: 'map-marker' },
  completed: { label: 'Completed', color: '#6b7280', bg: '#f3f4f6', icon: 'check-circle' },
  cancelled: { label: 'Cancelled', color: '#dc2626', bg: '#fee2e2', icon: 'close-circle' },
};

// Time slots for the picker
const TIME_SLOTS = [
  '05:00','05:30','06:00','06:30','07:00','07:30',
  '08:00','08:30','09:00','09:30','10:00','10:30',
  '11:00','11:30','12:00','12:30','13:00','13:30',
  '14:00','14:30','15:00','15:30','16:00','16:30',
  '17:00','17:30','18:00','18:30','19:00',
];

// Date helpers
function formatDisplayDate(iso: string) {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('en-KE', { weekday: 'short', day: 'numeric', month: 'short' });
}

function nextDays(n: number): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return d.toISOString().split('T')[0];
  });
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function TripsTab() {
  const [userSchoolId, setUserSchoolId] = useState<string | null>(null);
  const [routes, setRoutes]   = useState<Route[]>([]);
  const [buses, setBuses]     = useState<Bus[]>([]);
  const [trips, setTrips]     = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // View state
  const [viewDate, setViewDate] = useState<string>(TODAY);
  const [dateOptions] = useState(() => nextDays(7));

  // Schedule modal
  const [showSchedule, setShowSchedule] = useState(false);
  const [selRoute, setSelRoute]     = useState<string | null>(null);
  const [selBus, setSelBus]         = useState<string | null>(null);
  const [selType, setSelType]       = useState<TripType>('morning');
  const [selDate, setSelDate]       = useState<string>(TODAY);
  const [selTime, setSelTime]       = useState<string>('06:30');
  const [scheduling, setScheduling] = useState(false);

  // Time picker sheet
  const [showTimePicker, setShowTimePicker] = useState(false);

  // ── Bootstrap ───────────────────────────────────────────────────────────────

  useEffect(() => { bootstrap(); }, []);

  const bootstrap = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const tsc = user.user_metadata?.tsc_number;
      const schoolId = await getCurrentUserSchoolId({ adm_no: null, tsc_number: tsc });
      setUserSchoolId(schoolId);
      if (schoolId) {
        await Promise.all([
          fetchRoutes(schoolId),
          fetchBuses(),
          fetchTrips(schoolId, viewDate),
        ]);
      }
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    if (userSchoolId) fetchTrips(userSchoolId, viewDate).finally(() => setRefreshing(false));
    else setRefreshing(false);
  };

  // ── Data ────────────────────────────────────────────────────────────────────

  const fetchRoutes = async (schoolId: string) => {
    const { data } = await supabase
      .from('routes').select('id, name, direction')
      .eq('school_id', schoolId)
      .order('name');
    setRoutes(data ?? []);
  };

  const fetchBuses = async () => {
    const { data } = await supabase
      .from('buses').select('id, plate_number, capacity, status')
      .order('plate_number');
    setBuses(data ?? []);
  };

  const fetchTrips = useCallback(async (schoolId: string, date: string) => {
    const { data, error } = await supabase
      .from('trips')
      .select('*, routes(name, direction), buses(plate_number)')
      .eq('school_id', schoolId)
      .eq('trip_date', date)
      .order('scheduled_start', { ascending: true });
    if (!error) setTrips(data ?? []);
  }, []);

  // Switch date tab
  const switchDate = (date: string) => {
    setViewDate(date);
    if (userSchoolId) fetchTrips(userSchoolId, date);
  };

  // ── Schedule trip ───────────────────────────────────────────────────────────

  const handleSchedule = async () => {
    if (!selRoute) { Alert.alert('Error', 'Select a route.'); return; }
    if (!selBus)   { Alert.alert('Error', 'Select a bus.'); return; }

    // Check bus not already on an active trip that day
    const { data: conflict } = await supabase
      .from('trips')
      .select('id')
      .eq('bus_id', selBus)
      .eq('trip_date', selDate)
      .in('status', ['scheduled', 'boarding', 'active'])
      .limit(1);

    if (conflict?.length) {
      Alert.alert(
        'Bus Conflict',
        'This bus already has an active or scheduled trip on that date. Choose a different bus or date.',
      );
      return;
    }

    setScheduling(true);
    try {
      const { error } = await supabase.from('trips').insert({
        route_id: selRoute,
        bus_id: selBus,
        school_id: userSchoolId,
        trip_type: selType,
        trip_date: selDate,
        scheduled_start: selTime,
        status: 'scheduled',
      });
      if (error) throw error;

      closeSchedule();
      if (userSchoolId) await fetchTrips(userSchoolId, viewDate);
      Alert.alert('Trip Scheduled', `${TRIP_TYPE_CONFIG[selType].label} scheduled for ${formatDisplayDate(selDate)} at ${selTime}.`);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not schedule trip.');
    } finally {
      setScheduling(false);
    }
  };

  const closeSchedule = () => {
    setShowSchedule(false);
    setSelRoute(null);
    setSelBus(null);
    setSelType('morning');
    setSelDate(TODAY);
    setSelTime('06:30');
  };

  // Auto-set time when trip type changes
  const handleTypeChange = (type: TripType) => {
    setSelType(type);
    setSelTime(TRIP_TYPE_CONFIG[type].time);
  };

  // ── Cancel trip ─────────────────────────────────────────────────────────────

  const handleCancel = (trip: Trip) => {
    if (!['scheduled', 'boarding'].includes(trip.status)) {
      Alert.alert('Cannot Cancel', 'Only scheduled or boarding trips can be cancelled.');
      return;
    }
    Alert.alert(
      'Cancel Trip?',
      `Cancel the ${TRIP_TYPE_CONFIG[trip.trip_type]?.label ?? trip.trip_type} on ${formatDisplayDate(trip.trip_date)}?`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Cancel Trip', style: 'destructive',
          onPress: async () => {
            setCancellingId(trip.id);
            try {
              const { error } = await supabase
                .from('trips').update({ status: 'cancelled' }).eq('id', trip.id);
              if (error) throw error;
              if (userSchoolId) await fetchTrips(userSchoolId, viewDate);
            } catch (err: any) {
              Alert.alert('Error', err.message);
            } finally {
              setCancellingId(null);
            }
          },
        },
      ],
    );
  };

  // ── Derived ─────────────────────────────────────────────────────────────────

  const activeCount    = trips.filter(t => t.status === 'active' || t.status === 'at_stop').length;
  const scheduledCount = trips.filter(t => t.status === 'scheduled').length;
  const completedCount = trips.filter(t => t.status === 'completed').length;

  const availableBuses = buses.filter(b => b.status === 'active');

  // ── Render ───────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50`}>
        <ActivityIndicator size="large" color="#2563eb" />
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
        {/* Header */}
        <View style={tw`px-5 pt-12 pb-3`}>
          <Text style={tw`text-3xl font-bold text-gray-900`}>Trips</Text>
          <Text style={tw`text-gray-500 text-base mt-1`}>Schedule and monitor bus runs</Text>
        </View>

        {/* Date tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={tw`px-5 pb-1 gap-2`}
          style={tw`mb-4`}
        >
          {dateOptions.map(date => {
            const isToday  = date === TODAY;
            const selected = date === viewDate;
            return (
              <TouchableOpacity
                key={date}
                style={[
                  tw`px-4 py-2.5 rounded-xl`,
                  selected ? tw`bg-blue-600` : tw`bg-white`,
                  styles.shadow,
                ]}
                onPress={() => switchDate(date)}
              >
                <Text style={[tw`text-xs font-semibold`, selected ? tw`text-white` : tw`text-gray-500`]}>
                  {isToday ? 'Today' : formatDisplayDate(date)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Day summary pills */}
        <View style={tw`flex-row px-5 gap-3 mb-5`}>
          <MiniPill label="Active"    value={activeCount}    color="#059669" />
          <MiniPill label="Scheduled" value={scheduledCount} color="#d97706" />
          <MiniPill label="Done"      value={completedCount} color="#6b7280" />
        </View>

        {/* Schedule button */}
        <View style={tw`px-5 mb-5`}>
          <TouchableOpacity
            style={tw`bg-blue-600 rounded-xl py-3.5 flex-row items-center justify-center`}
            onPress={() => { setSelDate(viewDate); setShowSchedule(true); }}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={tw`text-white font-bold ml-2 text-base`}>Schedule Trip</Text>
          </TouchableOpacity>
        </View>

        {/* Trips list */}
        <View style={tw`px-5`}>
          <Text style={tw`text-lg font-bold text-gray-900 mb-3`}>
            {viewDate === TODAY ? "Today's Trips" : formatDisplayDate(viewDate)} ({trips.length})
          </Text>

          {trips.length === 0 ? (
            <View style={[tw`bg-white rounded-2xl p-8 items-center`, styles.shadow]}>
              <MaterialCommunityIcons name="calendar-blank" size={48} color="#d1d5db" />
              <Text style={tw`text-gray-400 font-semibold mt-3`}>No trips scheduled</Text>
              <Text style={tw`text-gray-400 text-sm text-center mt-1`}>
                Tap "Schedule Trip" to add a run for this day
              </Text>
            </View>
          ) : (
            trips.map(trip => (
              <TripCard
                key={trip.id}
                trip={trip}
                cancelling={cancellingId === trip.id}
                onCancel={() => handleCancel(trip)}
              />
            ))
          )}
        </View>
      </ScrollView>

      {/* ════════════════════════════════════════════════════════════════════
          MODAL: Schedule trip
      ════════════════════════════════════════════════════════════════════ */}
      <Modal visible={showSchedule} animationType="slide" onRequestClose={closeSchedule}>
        <View style={tw`flex-1 bg-white`}>
          {/* Header */}
          <View style={tw`flex-row items-center px-5 pt-14 pb-4 border-b border-gray-100`}>
            <TouchableOpacity onPress={closeSchedule} style={tw`mr-3`}>
              <MaterialIcons name="close" size={24} color="#374151" />
            </TouchableOpacity>
            <Text style={tw`text-xl font-bold text-gray-900`}>Schedule Trip</Text>
          </View>

          <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-5 pb-10`}>

            {/* Trip type */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Trip Type *</Text>
            <View style={tw`flex-row gap-2 mb-5`}>
              {(['morning', 'afternoon', 'special'] as TripType[]).map(t => {
                const cfg = TRIP_TYPE_CONFIG[t];
                const sel = selType === t;
                return (
                  <TouchableOpacity
                    key={t}
                    style={[tw`flex-1 rounded-xl py-3 items-center`, { backgroundColor: sel ? cfg.color : '#f3f4f6' }]}
                    onPress={() => handleTypeChange(t)}
                  >
                    <MaterialCommunityIcons name={cfg.icon as any} size={20} color={sel ? '#fff' : '#9ca3af'} />
                    <Text style={[tw`text-xs font-semibold mt-1`, { color: sel ? '#fff' : '#6b7280' }]} numberOfLines={1}>
                      {t.charAt(0).toUpperCase() + t.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Date picker */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Date *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={tw`mb-5`}>
              {dateOptions.map(date => {
                const sel = selDate === date;
                return (
                  <TouchableOpacity
                    key={date}
                    style={[
                      tw`mr-2 px-4 py-2.5 rounded-xl`,
                      sel ? tw`bg-blue-600` : tw`bg-gray-100`,
                    ]}
                    onPress={() => setSelDate(date)}
                  >
                    <Text style={[tw`text-xs font-semibold`, sel ? tw`text-white` : tw`text-gray-600`]}>
                      {date === TODAY ? 'Today' : formatDisplayDate(date)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Time picker */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Departure Time *</Text>
            <TouchableOpacity
              style={tw`bg-gray-50 border border-gray-200 rounded-xl px-4 py-3.5 mb-5 flex-row items-center justify-between`}
              onPress={() => setShowTimePicker(true)}
            >
              <Text style={tw`text-gray-900 font-semibold text-base`}>{selTime}</Text>
              <MaterialIcons name="access-time" size={20} color="#6b7280" />
            </TouchableOpacity>

            {/* Route picker */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Route *</Text>
            {routes.length === 0 ? (
              <View style={tw`bg-amber-50 rounded-xl p-4 mb-5 border border-amber-200`}>
                <Text style={tw`text-amber-800 text-sm`}>No routes found. Create a route first.</Text>
              </View>
            ) : (
              <View style={tw`mb-5`}>
                {routes.map(route => {
                  const sel = selRoute === route.id;
                  return (
                    <TouchableOpacity
                      key={route.id}
                      style={[
                        tw`flex-row items-center px-4 py-3.5 rounded-xl mb-2`,
                        { backgroundColor: sel ? '#dbeafe' : '#f9fafb' },
                        sel && { borderWidth: 1.5, borderColor: '#2563eb' },
                      ]}
                      onPress={() => setSelRoute(route.id)}
                    >
                      <MaterialCommunityIcons
                        name={route.direction === 'pickup' ? 'arrow-right-circle' : 'arrow-left-circle'}
                        size={20}
                        color={sel ? '#2563eb' : '#9ca3af'}
                      />
                      <Text style={[tw`ml-3 font-semibold flex-1`, { color: sel ? '#1d4ed8' : '#374151' }]}>
                        {route.name}
                      </Text>
                      {sel && <MaterialIcons name="check-circle" size={18} color="#2563eb" />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Bus picker */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Bus *</Text>
            {availableBuses.length === 0 ? (
              <View style={tw`bg-amber-50 rounded-xl p-4 mb-5 border border-amber-200`}>
                <Text style={tw`text-amber-800 text-sm`}>No active buses. Add a bus in the Fleet tab first.</Text>
              </View>
            ) : (
              <View style={tw`mb-5`}>
                {availableBuses.map(bus => {
                  const sel = selBus === bus.id;
                  return (
                    <TouchableOpacity
                      key={bus.id}
                      style={[
                        tw`flex-row items-center px-4 py-3.5 rounded-xl mb-2`,
                        { backgroundColor: sel ? '#dcfce7' : '#f9fafb' },
                        sel && { borderWidth: 1.5, borderColor: '#059669' },
                      ]}
                      onPress={() => setSelBus(bus.id)}
                    >
                      <View style={[
                        tw`w-9 h-9 rounded-lg items-center justify-center mr-3`,
                        { backgroundColor: sel ? '#059669' : '#e5e7eb' },
                      ]}>
                        <MaterialCommunityIcons name="bus" size={18} color={sel ? '#fff' : '#6b7280'} />
                      </View>
                      <View style={tw`flex-1`}>
                        <Text style={[tw`font-bold`, { color: sel ? '#166534' : '#374151' }]}>
                          {bus.plate_number}
                        </Text>
                        <Text style={tw`text-xs text-gray-400`}>{bus.capacity} seats</Text>
                      </View>
                      {sel && <MaterialIcons name="check-circle" size={18} color="#059669" />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Driver note */}
            <View style={tw`bg-blue-50 rounded-xl p-3 mb-4 flex-row items-start`}>
              <MaterialIcons name="info" size={16} color="#2563eb" style={tw`mt-0.5`} />
              <Text style={tw`ml-2 text-blue-700 text-xs flex-1`}>
                Driver assignment will be available once the driver section is set up.
              </Text>
            </View>
          </ScrollView>

          {/* Footer */}
          <View style={tw`px-5 pb-10 pt-3 border-t border-gray-100 flex-row gap-3`}>
            <TouchableOpacity
              style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`}
              onPress={closeSchedule}
              disabled={scheduling}
            >
              <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 ${!selRoute || !selBus || scheduling ? 'bg-gray-300' : 'bg-blue-600'} rounded-xl py-3.5`}
              onPress={handleSchedule}
              disabled={!selRoute || !selBus || scheduling}
            >
              {scheduling
                ? <ActivityIndicator color="#fff" />
                : <Text style={tw`text-white text-center font-bold`}>Schedule Trip</Text>
              }
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ════════════════════════════════════════════════════════════════════
          BOTTOM SHEET: Time picker
      ════════════════════════════════════════════════════════════════════ */}
      <Modal
        visible={showTimePicker}
        transparent
        animationType="slide"
        onRequestClose={() => setShowTimePicker(false)}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-2xl`}>
            <View style={tw`flex-row items-center justify-between px-5 pt-4 pb-3 border-b border-gray-100`}>
              <Text style={tw`text-base font-bold text-gray-900`}>Select Time</Text>
              <TouchableOpacity onPress={() => setShowTimePicker(false)}>
                <MaterialIcons name="close" size={22} color="#6b7280" />
              </TouchableOpacity>
            </View>
            <ScrollView style={tw`max-h-72`} contentContainerStyle={tw`py-2`}>
              {TIME_SLOTS.map(t => (
                <TouchableOpacity
                  key={t}
                  style={[
                    tw`px-6 py-3.5 flex-row items-center justify-between`,
                    selTime === t && tw`bg-blue-50`,
                  ]}
                  onPress={() => { setSelTime(t); setShowTimePicker(false); }}
                >
                  <Text style={[tw`text-base font-semibold`, { color: selTime === t ? '#2563eb' : '#374151' }]}>
                    {t}
                  </Text>
                  {selTime === t && <MaterialIcons name="check" size={18} color="#2563eb" />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── TripCard ──────────────────────────────────────────────────────────────────

function TripCard({ trip, cancelling, onCancel }: {
  trip: Trip;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const typeCfg   = TRIP_TYPE_CONFIG[trip.trip_type]   ?? TRIP_TYPE_CONFIG.special;
  const statusCfg = STATUS_CONFIG[trip.status]         ?? STATUS_CONFIG.scheduled;
  const canCancel = ['scheduled', 'boarding'].includes(trip.status);

  return (
    <View style={[tw`bg-white rounded-2xl mb-3 overflow-hidden`, styles.shadow]}>
      {/* Main row */}
      <TouchableOpacity
        style={tw`flex-row items-center px-4 py-3.5`}
        onPress={() => setExpanded(e => !e)}
        activeOpacity={0.7}
      >
        {/* Type icon */}
        <View style={[tw`w-10 h-10 rounded-xl items-center justify-center mr-3`, { backgroundColor: typeCfg.color + '18' }]}>
          <MaterialCommunityIcons name={typeCfg.icon as any} size={20} color={typeCfg.color} />
        </View>

        {/* Info */}
        <View style={tw`flex-1`}>
          <Text style={tw`font-bold text-gray-900`} numberOfLines={1}>
            {(trip as any).routes?.name ?? 'Unknown Route'}
          </Text>
          <Text style={tw`text-xs text-gray-500 mt-0.5`}>
            {(trip as any).buses?.plate_number ?? '—'}
            {trip.scheduled_start ? ` · ${trip.scheduled_start.slice(0, 5)}` : ''}
          </Text>
        </View>

        {/* Status badge */}
        <View style={[tw`px-2.5 py-1 rounded-full mr-2`, { backgroundColor: statusCfg.bg }]}>
          <Text style={[tw`text-xs font-semibold`, { color: statusCfg.color }]}>{statusCfg.label}</Text>
        </View>

        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={20} color="#9ca3af" />
      </TouchableOpacity>

      {/* Expanded */}
      {expanded && (
        <View style={tw`border-t border-gray-100 px-4 py-3`}>
          <View style={tw`flex-row gap-3 mb-3`}>
            <DetailChip icon="routes"      label="Route"  value={(trip as any).routes?.name ?? '—'} />
            <DetailChip icon="bus"         label="Bus"    value={(trip as any).buses?.plate_number ?? '—'} />
          </View>
          <View style={tw`flex-row gap-3 mb-3`}>
            <DetailChip icon="clock-outline"   label="Scheduled" value={trip.scheduled_start?.slice(0, 5) ?? '—'} />
            <DetailChip icon="calendar-today"  label="Date"      value={formatDisplayDate(trip.trip_date)} />
          </View>
          {trip.actual_start && (
            <View style={tw`flex-row gap-3 mb-3`}>
              <DetailChip icon="play-circle"  label="Started" value={trip.actual_start.slice(11, 16)} />
              {trip.actual_end && <DetailChip icon="stop-circle" label="Ended" value={trip.actual_end.slice(11, 16)} />}
            </View>
          )}

          {/* Cancel button */}
          {canCancel && (
            <TouchableOpacity
              style={tw`flex-row items-center justify-center py-2.5 border border-red-200 rounded-xl bg-red-50 mt-1`}
              onPress={onCancel}
              disabled={cancelling}
            >
              {cancelling
                ? <ActivityIndicator size="small" color="#ef4444" />
                : <>
                    <MaterialIcons name="cancel" size={16} color="#ef4444" />
                    <Text style={tw`text-red-500 text-sm font-semibold ml-1.5`}>Cancel Trip</Text>
                  </>
              }
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

// ── Small helpers ─────────────────────────────────────────────────────────────

function MiniPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={[tw`flex-1 bg-white rounded-xl px-3 py-2.5 items-center`, styles.shadow]}>
      <Text style={[tw`text-xl font-bold`, { color }]}>{value}</Text>
      <Text style={tw`text-xs text-gray-400 mt-0.5`}>{label}</Text>
    </View>
  );
}

function DetailChip({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <View style={tw`flex-1 bg-gray-50 rounded-xl px-3 py-2.5`}>
      <Text style={tw`text-xs text-gray-400 mb-0.5`}>{label}</Text>
      <Text style={tw`text-sm font-semibold text-gray-800`} numberOfLines={1}>{value}</Text>
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.07,
    shadowRadius: 4,
    elevation: 2,
  },
});
