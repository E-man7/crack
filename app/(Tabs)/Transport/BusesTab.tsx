/**
 * BusesTab.tsx
 * Admin screen — manage the school's bus fleet and which routes each bus runs.
 *
 * Schema:
 *   buses:  id, school_id, plate_number, capacity, status, created_at
 *   routes: bus_id → the bus that normally runs the route (one bus per route,
 *           a bus may serve several routes). Changed via assign_route_bus().
 */

import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  TextInput,
  Alert,
  ActivityIndicator,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons';
import supabase from '../../supabase';
import tw from 'twrnc';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import { useFocusEffect } from '@react-navigation/native';
import { IN_PROGRESS_TRIP_STATUSES, summarizeFleet } from '../../../utils/fleetStats';
import { formatTimeInTz, localDateISO } from '../../../utils/transportTime';

// ── Types ─────────────────────────────────────────────────────────────────────

type BusStatus = 'active' | 'inactive' | 'maintenance';

interface Bus {
  id: string;
  plate_number: string;
  capacity: number;
  status: BusStatus;
  created_at: string;
}

interface RouteRow {
  id: string;
  name: string;
  direction: 'pickup' | 'dropoff';
  status: 'draft' | 'active' | 'archived';
  bus_id: string | null;
}

interface TripRow {
  id: string;
  bus_id: string | null;
  status: string;
  trip_type: string;
  trip_date: string;
  scheduled_start: string | null;
  scheduled_end: string | null;
  routes: { name: string } | null;
}

interface BusForm {
  plate_number: string;
  capacity: string;
  status: BusStatus;
}

const EMPTY_FORM: BusForm = {
  plate_number: '',
  capacity: '40',
  status: 'active',
};

// ── Status helpers ─────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<BusStatus, { label: string; bg: string; text: string; icon: string }> = {
  active:      { label: 'Active',      bg: '#dcfce7', text: '#166534', icon: 'check-circle' },
  inactive:    { label: 'Inactive',    bg: '#f3f4f6', text: '#4b5563', icon: 'minus-circle' },
  maintenance: { label: 'Maintenance', bg: '#fef3c7', text: '#92400e', icon: 'wrench' },
};

const DIRECTION_CONFIG = {
  pickup:  { label: 'Pickup',  icon: 'arrow-right-circle', color: '#2563eb' },
  dropoff: { label: 'Dropoff', icon: 'arrow-left-circle',  color: '#7c3aed' },
};

async function assignRouteBus(routeId: string, busId: string | null) {
  const { error } = await supabase.rpc('assign_route_bus', { p_route_id: routeId, p_bus_id: busId });
  if (error) throw new Error(error.message);
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function BusesTab() {
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [buses, setBuses] = useState<Bus[]>([]);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [studentCounts, setStudentCounts] = useState<Record<string, number>>({});
  // Today's (non-cancelled) trips plus any trip still running from earlier.
  const [trips, setTrips] = useState<TripRow[]>([]);
  const [tz, setTz] = useState('Africa/Nairobi');
  const loadedOnce = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [assigningKey, setAssigningKey] = useState<string | null>(null);

  // Add / edit modal
  const [modalVisible, setModalVisible] = useState(false);
  const [editingBus, setEditingBus] = useState<Bus | null>(null); // null = create mode
  const [form, setForm] = useState<BusForm>(EMPTY_FORM);

  // Assign-route modal
  const [assignBus, setAssignBus] = useState<Bus | null>(null);

  // ── Data ────────────────────────────────────────────────────────────────────

  const fetchAll = useCallback(async () => {
    setLoadError(null);
    try {
      let sid = schoolId;
      if (!sid) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error('You are signed out. Sign in again to manage buses.');
        sid = await getCurrentUserSchoolId({ adm_no: null, tsc_number: user.user_metadata?.tsc_number });
        setSchoolId(sid);
      }
      if (!sid) return;

      const { data: school } = await supabase.from('schools').select('timezone').eq('id', sid).single();
      const schoolTz = school?.timezone ?? 'Africa/Nairobi';
      setTz(schoolTz);
      const today = localDateISO(schoolTz);

      const [busesRes, routesRes, studentsRes, tripsRes] = await Promise.all([
        supabase.from('buses').select('id, plate_number, capacity, status, created_at')
          .eq('school_id', sid).order('created_at', { ascending: false }),
        supabase.from('routes').select('id, name, direction, status, bus_id')
          .eq('school_id', sid).neq('status', 'archived').order('name'),
        supabase.from('students').select('route_id').eq('school_id', sid).not('route_id', 'is', null),
        supabase.from('trips')
          .select('id, bus_id, status, trip_type, trip_date, scheduled_start, scheduled_end, routes(name)')
          .eq('school_id', sid)
          .neq('status', 'cancelled')
          .or(`trip_date.eq.${today},status.in.(${IN_PROGRESS_TRIP_STATUSES.join(',')})`)
          .order('scheduled_start'),
      ]);
      if (tripsRes.error) throw new Error(tripsRes.error.message);
      setTrips((tripsRes.data ?? []) as unknown as TripRow[]);
      if (busesRes.error) throw new Error(busesRes.error.message);
      if (routesRes.error) throw new Error(routesRes.error.message);

      setBuses(busesRes.data ?? []);
      setRoutes(routesRes.data ?? []);
      const counts: Record<string, number> = {};
      for (const s of studentsRes.data ?? []) counts[s.route_id] = (counts[s.route_id] ?? 0) + 1;
      setStudentCounts(counts);
    } catch (err: any) {
      setLoadError(err.message ?? 'Could not load buses.');
    }
  }, [schoolId]);

  // Reload whenever this screen regains focus (e.g. after scheduling trips or
  // returning from the dashboard), not just on first mount.
  useFocusEffect(useCallback(() => {
    fetchAll().finally(() => { loadedOnce.current = true; setLoading(false); });
  }, [fetchAll]));

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchAll();
    setRefreshing(false);
  };

  const routesOf = (busId: string) => routes.filter(r => r.bus_id === busId);
  const tripsOf = (busId: string) => trips.filter(t => t.bus_id === busId);
  const fleet = summarizeFleet(buses, trips);

  // ── Modal helpers ────────────────────────────────────────────────────────────

  const openCreate = () => {
    setEditingBus(null);
    setForm(EMPTY_FORM);
    setModalVisible(true);
  };

  const openEdit = (bus: Bus) => {
    setEditingBus(bus);
    setForm({ plate_number: bus.plate_number, capacity: String(bus.capacity), status: bus.status });
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setEditingBus(null);
    setForm(EMPTY_FORM);
  };

  // ── CRUD ─────────────────────────────────────────────────────────────────────

  /** Warn when a bus that runs routes stops being usable or shrinks below a route's load. */
  const confirmImpact = (bus: Bus, next: { status: BusStatus; capacity: number }) =>
    new Promise<boolean>(resolve => {
      // A bus on a running trip must stay active (also enforced by the database).
      if (next.status !== 'active' && fleet.onRoadIds.has(bus.id)) {
        Alert.alert(
          `${bus.plate_number} is on the road`,
          'It is running a trip right now. Finish or cancel the trip in the Trips tab before changing its status.',
        );
        return resolve(false);
      }
      const upcoming = tripsOf(bus.id).filter(t => t.status === 'scheduled');
      const assigned = routesOf(bus.id);
      const tooSmall = assigned.filter(r => (studentCounts[r.id] ?? 0) > next.capacity);
      const problems: string[] = [];
      if (next.status !== 'active' && assigned.length) {
        problems.push(`It runs ${assigned.map(r => `"${r.name}"`).join(', ')}. New trips on those routes will need another bus.`);
      }
      if (next.status !== 'active' && upcoming.length) {
        problems.push(`It has ${upcoming.length} more trip(s) scheduled today. Reassign or cancel them in the Trips tab.`);
      }
      if (tooSmall.length) {
        problems.push(`${next.capacity} seats is fewer than the students on ${tooSmall.map(r => `"${r.name}"`).join(', ')}.`);
      }
      if (!problems.length) return resolve(true);
      Alert.alert(`Change ${bus.plate_number}?`, problems.join('\n\n'), [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', style: 'destructive', onPress: () => resolve(true) },
      ]);
    });

  const handleSave = async () => {
    const plate = form.plate_number.trim().toUpperCase();
    if (!plate) {
      Alert.alert('Error', 'Plate number is required.');
      return;
    }
    const cap = parseInt(form.capacity, 10);
    if (isNaN(cap) || cap < 1 || cap > 200) {
      Alert.alert('Error', 'Capacity must be between 1 and 200.');
      return;
    }
    if (!schoolId) return;
    if (editingBus && !(await confirmImpact(editingBus, { status: form.status, capacity: cap }))) return;

    setSaving(true);
    try {
      const { error } = editingBus
        ? await supabase.from('buses')
            .update({ plate_number: plate, capacity: cap, status: form.status })
            .eq('id', editingBus.id)
        : await supabase.from('buses')
            .insert({ plate_number: plate, capacity: cap, status: form.status, school_id: schoolId });
      if (error) {
        // plate_number is UNIQUE across the whole table.
        if (error.code === '23505') throw new Error('A bus with this plate number already exists.');
        throw new Error(error.message);
      }
      closeModal();
      fetchAll();
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not save bus.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (bus: Bus) => {
    const assigned = routesOf(bus.id);
    Alert.alert(
      'Delete Bus?',
      `Remove ${bus.plate_number} from the fleet? This cannot be undone.` +
        (assigned.length ? `\n\nIt will be unassigned from ${assigned.length} route(s).` : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingId(bus.id);
            try {
              const { error } = await supabase.from('buses').delete().eq('id', bus.id);
              if (error) {
                if (error.code === '23503') {
                  throw new Error(`${bus.plate_number} has trips or schedules on record and cannot be deleted. Set it to Inactive instead.`);
                }
                throw new Error(error.message);
              }
              fetchAll();
            } catch (err: any) {
              Alert.alert('Error', err.message ?? 'Could not delete bus.');
            } finally {
              setDeletingId(null);
            }
          },
        },
      ],
    );
  };

  const handleStatusChange = async (bus: Bus, status: BusStatus) => {
    if (!(await confirmImpact(bus, { status, capacity: bus.capacity }))) return;
    try {
      const { error } = await supabase.from('buses').update({ status }).eq('id', bus.id);
      if (error) throw error;
      fetchAll();
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not update status.');
    }
  };

  // ── Route assignment ─────────────────────────────────────────────────────────

  const runAssign = async (key: string, routeId: string, busId: string | null) => {
    setAssigningKey(key);
    try {
      await assignRouteBus(routeId, busId);
      await fetchAll();
    } catch (err: any) {
      Alert.alert('Could not assign', err.message);
    } finally {
      setAssigningKey(null);
    }
  };

  const handleAssign = (bus: Bus, route: RouteRow) => {
    const current = route.bus_id ? buses.find(b => b.id === route.bus_id) : null;
    if (current && current.id !== bus.id) {
      Alert.alert(
        'Move route?',
        `"${route.name}" is currently run by ${current.plate_number}. Assign it to ${bus.plate_number} instead?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Move', onPress: () => runAssign(route.id, route.id, bus.id) },
        ],
      );
      return;
    }
    runAssign(route.id, route.id, bus.id);
  };

  const handleUnassign = (bus: Bus, route: RouteRow) => {
    Alert.alert('Unassign route?', `${bus.plate_number} will no longer be the default bus for "${route.name}".`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unassign', style: 'destructive', onPress: () => runAssign(route.id, route.id, null) },
    ]);
  };

  // ── Stats ────────────────────────────────────────────────────────────────────

  // Same definitions as the dashboard (utils/fleetStats).
  const unassignedRoutes = routes.filter(r => !r.bus_id && r.status === 'active').length;

  // ── Render ────────────────────────────────────────────────────────────────────

  if (!loading && (loadError || !schoolId)) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50 px-8`}>
        <MaterialIcons name={loadError ? 'error-outline' : 'school'} size={48} color="#9ca3af" />
        <Text style={tw`text-gray-700 font-semibold mt-3 text-center`}>
          {loadError ?? 'Your account is not linked to a school, so buses cannot be managed.'}
        </Text>
        <TouchableOpacity
          style={tw`mt-4 bg-blue-600 px-5 py-2.5 rounded-xl`}
          onPress={() => { setLoading(true); fetchAll().finally(() => setLoading(false)); }}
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
        contentContainerStyle={tw`pb-10`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Header */}
        <View style={tw`px-5 pt-12 pb-2`}>
          <Text style={tw`text-3xl font-bold text-gray-900`}>Fleet</Text>
          <Text style={tw`text-gray-500 text-base mt-1`}>Manage buses and the routes they run</Text>
        </View>

        {/* Stats row */}
        <View style={tw`flex-row px-5 mb-5 gap-3`}>
          <StatPill label="Fleet" value={fleet.fleet} color="#059669" />
          <StatPill label="Available" value={fleet.available} color="#d97706" />
          <StatPill label="On road" value={fleet.onRoad} color="#7c3aed" />
          <StatPill label="Maintenance" value={fleet.maintenance} color="#6b7280" />
        </View>

        {unassignedRoutes > 0 && (
          <View style={tw`mx-5 mb-4 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex-row items-center`}>
            <MaterialIcons name="warning" size={18} color="#d97706" />
            <Text style={tw`ml-2 text-amber-800 text-xs flex-1`}>
              {unassignedRoutes} active route(s) have no bus. Open a bus below and tap "Assign Route".
            </Text>
          </View>
        )}

        {/* Add button */}
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity
            style={tw`bg-blue-600 rounded-xl py-3 flex-row items-center justify-center`}
            onPress={openCreate}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={tw`text-white font-semibold ml-2 text-base`}>Add Bus</Text>
          </TouchableOpacity>
        </View>

        {/* Bus list */}
        <View style={tw`px-5`}>
          {loading ? (
            <ActivityIndicator size="large" color="#2563eb" style={tw`mt-12`} />
          ) : buses.length === 0 ? (
            <EmptyState onAdd={openCreate} />
          ) : (
            buses.map(bus => (
              <BusCard
                key={bus.id}
                bus={bus}
                routes={routesOf(bus.id)}
                trips={tripsOf(bus.id)}
                onRoad={fleet.onRoadIds.has(bus.id)}
                tz={tz}
                studentCounts={studentCounts}
                deleting={deletingId === bus.id}
                assigningKey={assigningKey}
                onEdit={() => openEdit(bus)}
                onDelete={() => handleDelete(bus)}
                onStatusChange={(s) => handleStatusChange(bus, s)}
                onAssignRoute={() => setAssignBus(bus)}
                onUnassignRoute={(r) => handleUnassign(bus, r)}
              />
            ))
          )}
        </View>
      </ScrollView>

      {/* Add / Edit Modal */}
      <Modal visible={modalVisible} transparent animationType="slide" onRequestClose={closeModal}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-2xl px-6 pt-5 pb-10`}>
            <View style={tw`self-center w-10 h-1.5 bg-gray-300 rounded-full mb-5`} />

            <View style={tw`flex-row items-center justify-between mb-5`}>
              <Text style={tw`text-xl font-bold text-gray-900`}>{editingBus ? 'Edit Bus' : 'Add Bus'}</Text>
              <TouchableOpacity onPress={closeModal}>
                <MaterialIcons name="close" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1`}>Plate Number *</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-xl px-4 py-3 mb-4 text-gray-900 bg-white`}
              placeholder="e.g. KCA 001A"
              placeholderTextColor="#9ca3af"
              value={form.plate_number}
              onChangeText={v => setForm(f => ({ ...f, plate_number: v }))}
              autoCapitalize="characters"
            />

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1`}>Capacity (seats) *</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-xl px-4 py-3 mb-4 text-gray-900 bg-white`}
              placeholder="e.g. 40"
              placeholderTextColor="#9ca3af"
              value={form.capacity}
              onChangeText={v => setForm(f => ({ ...f, capacity: v.replace(/[^0-9]/g, '') }))}
              keyboardType="numeric"
            />

            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Status</Text>
            <View style={tw`flex-row gap-2 mb-6`}>
              {(['active', 'inactive', 'maintenance'] as BusStatus[]).map(s => {
                const cfg = STATUS_CONFIG[s];
                const selected = form.status === s;
                return (
                  <TouchableOpacity
                    key={s}
                    style={[tw`flex-1 py-2.5 rounded-xl items-center`, { backgroundColor: selected ? cfg.bg : '#f3f4f6' }]}
                    onPress={() => setForm(f => ({ ...f, status: s }))}
                  >
                    <Text style={[tw`text-xs font-semibold`, { color: selected ? cfg.text : '#6b7280' }]}>{cfg.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={tw`flex-row gap-3`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3`} onPress={closeModal} disabled={saving}>
                <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-xl py-3`} onPress={handleSave} disabled={saving}>
                {saving
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={tw`text-center font-semibold text-white`}>{editingBus ? 'Save Changes' : 'Add Bus'}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Assign Route Modal */}
      <Modal visible={!!assignBus} transparent animationType="slide" onRequestClose={() => setAssignBus(null)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={[tw`bg-white rounded-t-2xl px-6 pt-5 pb-10`, { maxHeight: '80%' }]}>
            <View style={tw`self-center w-10 h-1.5 bg-gray-300 rounded-full mb-5`} />
            <View style={tw`flex-row items-center justify-between mb-1`}>
              <Text style={tw`text-xl font-bold text-gray-900`}>Assign Routes</Text>
              <TouchableOpacity onPress={() => setAssignBus(null)}>
                <MaterialIcons name="close" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {assignBus && (
              <Text style={tw`text-sm text-gray-500 mb-4`}>
                {assignBus.plate_number} · {assignBus.capacity} seats. New trips on these routes will use this bus by default.
              </Text>
            )}

            {assignBus && assignBus.status !== 'active' && (
              <View style={tw`bg-amber-50 border border-amber-200 rounded-xl p-3 mb-3`}>
                <Text style={tw`text-amber-800 text-xs`}>
                  Only active buses can be assigned. Set {assignBus.plate_number} to Active first.
                </Text>
              </View>
            )}

            <ScrollView>
              {routes.length === 0 ? (
                <Text style={tw`text-gray-400 text-center py-6`}>No routes yet. Create one in Route Management.</Text>
              ) : assignBus && routes.map(route => {
                const mine = route.bus_id === assignBus.id;
                const other = route.bus_id && !mine ? buses.find(b => b.id === route.bus_id) : null;
                const students = studentCounts[route.id] ?? 0;
                const tooSmall = students > assignBus.capacity;
                const disabled = mine || tooSmall || assignBus.status !== 'active' || !!assigningKey;
                const dir = DIRECTION_CONFIG[route.direction] ?? DIRECTION_CONFIG.pickup;
                return (
                  <TouchableOpacity
                    key={route.id}
                    style={tw`flex-row items-center px-3 py-3 rounded-xl mb-2 ${mine ? 'bg-green-50' : 'bg-gray-50'} ${disabled && !mine ? 'opacity-50' : ''}`}
                    disabled={disabled}
                    onPress={() => handleAssign(assignBus, route)}
                  >
                    <MaterialCommunityIcons name={dir.icon as any} size={20} color={dir.color} />
                    <View style={tw`flex-1 ml-3`}>
                      <Text style={tw`font-semibold text-gray-900`}>{route.name}</Text>
                      <Text style={tw`text-xs text-gray-500`}>
                        {dir.label} · {route.status} · {students} student(s)
                        {mine ? ' · assigned to this bus'
                          : other ? ` · currently ${other.plate_number}`
                          : ' · no bus'}
                      </Text>
                      {tooSmall && (
                        <Text style={tw`text-xs text-red-500`}>Too many students for {assignBus.capacity} seats</Text>
                      )}
                    </View>
                    {assigningKey === route.id
                      ? <ActivityIndicator size="small" color="#2563eb" />
                      : mine
                        ? <MaterialIcons name="check-circle" size={20} color="#059669" />
                        : <MaterialIcons name="add-circle-outline" size={20} color="#2563eb" />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={[tw`flex-1 bg-white rounded-xl px-2 py-3 items-center`, styles.shadow]}>
      <Text style={[tw`text-2xl font-bold`, { color }]}>{value}</Text>
      <Text style={tw`text-xs text-gray-500 mt-0.5 text-center`}>{label}</Text>
    </View>
  );
}

function BusCard({
  bus, routes, trips, onRoad, tz, studentCounts, deleting, assigningKey,
  onEdit, onDelete, onStatusChange, onAssignRoute, onUnassignRoute,
}: {
  bus: Bus;
  routes: RouteRow[];
  trips: TripRow[];
  onRoad: boolean;
  tz: string;
  studentCounts: Record<string, number>;
  deleting: boolean;
  assigningKey: string | null;
  onEdit: () => void;
  onDelete: () => void;
  onStatusChange: (s: BusStatus) => void;
  onAssignRoute: () => void;
  onUnassignRoute: (r: RouteRow) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const cfg = STATUS_CONFIG[bus.status] ?? STATUS_CONFIG.inactive;

  return (
    <View style={[tw`bg-white rounded-xl mb-3 overflow-hidden`, styles.shadow]}>
      <TouchableOpacity style={tw`flex-row items-center px-4 py-3`} onPress={() => setExpanded(e => !e)} activeOpacity={0.7}>
        <View style={tw`w-10 h-10 bg-blue-50 rounded-lg items-center justify-center mr-3`}>
          <MaterialCommunityIcons name="bus" size={22} color="#2563eb" />
        </View>
        <View style={tw`flex-1`}>
          <Text style={tw`font-bold text-gray-900 text-base`}>{bus.plate_number}</Text>
          <Text style={tw`text-xs text-gray-500 mt-0.5`} numberOfLines={1}>
            {bus.capacity} seats · {routes.length ? routes.map(r => r.name).join(', ') : 'No routes'}
          </Text>
        </View>
        {onRoad ? (
          <View style={tw`px-2.5 py-1 rounded-full mr-2 bg-purple-100 flex-row items-center`}>
            <View style={tw`w-1.5 h-1.5 rounded-full bg-purple-600 mr-1`} />
            <Text style={tw`text-xs font-semibold text-purple-700`}>On road</Text>
          </View>
        ) : (
          <View style={[tw`px-2.5 py-1 rounded-full mr-2`, { backgroundColor: cfg.bg }]}>
            <Text style={[tw`text-xs font-semibold`, { color: cfg.text }]}>{cfg.label}</Text>
          </View>
        )}
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={20} color="#9ca3af" />
      </TouchableOpacity>

      {expanded && (
        <View style={tw`border-t border-gray-100 px-4 py-3`}>
          {/* Assigned routes */}
          <View style={tw`flex-row items-center justify-between mb-2`}>
            <Text style={tw`text-xs font-semibold text-gray-500`}>ASSIGNED ROUTES</Text>
            <TouchableOpacity
              style={tw`flex-row items-center bg-blue-50 px-3 py-1.5 rounded-lg`}
              onPress={onAssignRoute}
            >
              <MaterialCommunityIcons name="plus" size={14} color="#2563eb" />
              <Text style={tw`text-blue-700 text-xs font-semibold ml-1`}>Assign Route</Text>
            </TouchableOpacity>
          </View>
          {routes.length === 0 ? (
            <Text style={tw`text-xs text-gray-400 mb-3`}>Not assigned to any route yet.</Text>
          ) : (
            <View style={tw`mb-3`}>
              {routes.map(r => {
                const dir = DIRECTION_CONFIG[r.direction] ?? DIRECTION_CONFIG.pickup;
                const students = studentCounts[r.id] ?? 0;
                return (
                  <View key={r.id} style={tw`flex-row items-center py-2 border-b border-gray-50`}>
                    <MaterialCommunityIcons name={dir.icon as any} size={18} color={dir.color} />
                    <View style={tw`flex-1 ml-2`}>
                      <Text style={tw`text-sm font-semibold text-gray-900`}>{r.name}</Text>
                      <Text style={tw`text-xs ${students > bus.capacity ? 'text-red-500' : 'text-gray-400'}`}>
                        {dir.label} · {r.status} · {students}/{bus.capacity} seats
                      </Text>
                    </View>
                    {assigningKey === r.id
                      ? <ActivityIndicator size="small" color="#ef4444" />
                      : (
                        <TouchableOpacity onPress={() => onUnassignRoute(r)} style={tw`p-1`} disabled={!!assigningKey}>
                          <MaterialIcons name="link-off" size={18} color="#ef4444" />
                        </TouchableOpacity>
                      )}
                  </View>
                );
              })}
            </View>
          )}

          {/* Today's trips */}
          <Text style={tw`text-xs font-semibold text-gray-500 mb-2`}>TODAY'S TRIPS</Text>
          {trips.length === 0 ? (
            <Text style={tw`text-xs text-gray-400 mb-3`}>No trips today.</Text>
          ) : (
            <View style={tw`mb-3`}>
              {trips.map(t => {
                const running = (IN_PROGRESS_TRIP_STATUSES as readonly string[]).includes(t.status);
                return (
                  <View key={t.id} style={tw`flex-row items-center py-1.5`}>
                    <MaterialCommunityIcons
                      name={running ? 'bus-side' : t.status === 'completed' ? 'check-circle' : 'clock-outline'}
                      size={16}
                      color={running ? '#7c3aed' : t.status === 'completed' ? '#6b7280' : '#d97706'}
                    />
                    <Text style={tw`ml-2 text-sm text-gray-900 flex-1`} numberOfLines={1}>
                      {t.routes?.name ?? 'Unknown route'}
                    </Text>
                    <Text style={tw`text-xs text-gray-500`}>
                      {formatTimeInTz(t.scheduled_start, tz)}–{formatTimeInTz(t.scheduled_end, tz)} · {t.status.replace('_', ' ')}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {/* Quick status change */}
          <Text style={tw`text-xs font-semibold text-gray-500 mb-2`}>CHANGE STATUS</Text>
          <View style={tw`flex-row gap-2 mb-3`}>
            {(['active', 'inactive', 'maintenance'] as BusStatus[]).map(s => {
              const c = STATUS_CONFIG[s];
              const selected = bus.status === s;
              return (
                <TouchableOpacity
                  key={s}
                  style={[tw`flex-1 py-2 rounded-lg items-center`, { backgroundColor: selected ? c.bg : '#f9fafb' }]}
                  onPress={() => !selected && onStatusChange(s)}
                >
                  <Text style={[tw`text-xs font-semibold`, { color: selected ? c.text : '#9ca3af' }]}>{c.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Edit / Delete */}
          <View style={tw`flex-row gap-2`}>
            <TouchableOpacity style={tw`flex-1 flex-row items-center justify-center bg-gray-100 rounded-lg py-2.5`} onPress={onEdit}>
              <MaterialIcons name="edit" size={16} color="#374151" />
              <Text style={tw`ml-1.5 text-sm font-semibold text-gray-700`}>Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 flex-row items-center justify-center bg-red-50 rounded-lg py-2.5`}
              onPress={onDelete}
              disabled={deleting}
            >
              {deleting
                ? <ActivityIndicator size="small" color="#ef4444" />
                : <>
                    <MaterialIcons name="delete-outline" size={16} color="#ef4444" />
                    <Text style={tw`ml-1.5 text-sm font-semibold text-red-500`}>Delete</Text>
                  </>}
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <View style={tw`items-center pt-16 pb-8`}>
      <MaterialCommunityIcons name="bus-clock" size={56} color="#d1d5db" />
      <Text style={tw`text-gray-400 font-semibold text-lg mt-4`}>No buses yet</Text>
      <Text style={tw`text-gray-400 text-sm text-center mt-1 px-8`}>Add your first bus to start scheduling trips</Text>
      <TouchableOpacity style={tw`mt-6 bg-blue-600 px-6 py-3 rounded-xl`} onPress={onAdd}>
        <Text style={tw`text-white font-semibold`}>Add First Bus</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
});
