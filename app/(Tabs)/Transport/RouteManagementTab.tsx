import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import tw from 'twrnc';
import supabase from '../../supabase';
// Platform-resolved: LocationPicker.native.tsx / LocationPicker.web.tsx
import LocationPicker, { Coord } from './LocationPicker';
import RoutePreviewMap from '../../../components/transport/RoutePreviewMap';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import { fetchRoadPath, formatDistance, formatDuration, LngLat } from '../../../utils/routePath';

import ModalScreen from '../../../components/layout/ModalScreen';
// ── Types ─────────────────────────────────────────────────────────────────────

type RouteDirection = 'pickup' | 'dropoff';
type RouteStatus = 'draft' | 'active' | 'archived';

interface School {
  id: string;
  school_name: string | null;
  latitude: number | null;
  longitude: number | null;
}

interface Stop {
  id: string;
  route_id: string;
  stop_name: string;
  order_number: number;
  geofence_radius: number;
  latitude: number;
  longitude: number;
  is_school: boolean;
  /** Missing until migration …0010 runs; then NULL only for the school stop. */
  stop_kind?: RouteDirection | null;
}

interface Route {
  id: string;
  name: string;
  direction: RouteDirection;
  school_id: string;
  status: RouteStatus;
  created_at: string;
  route_version: number;
  path_geojson: { type: 'LineString'; coordinates: LngLat[] } | null;
  distance_m: number | null;
  duration_s: number | null;
  bus_id: string | null;
  buses: { plate_number: string } | null;
}

interface BusOption {
  id: string;
  plate_number: string;
  capacity: number;
  status: 'active' | 'inactive' | 'maintenance';
}

type RouteForm = { mode: 'create' } | { mode: 'edit'; route: Route };
type StopForm = { mode: 'add' } | { mode: 'edit'; stop: Stop };

// ── Constants ─────────────────────────────────────────────────────────────────

const NAIROBI: Coord = { lat: -1.2921, lng: 36.8219 };
const ROUTE_COLUMNS =
  'id, name, direction, school_id, status, created_at, route_version, path_geojson, distance_m, duration_s, bus_id, buses(plate_number)';
// '*' so stop_kind is picked up once migration …0010 is applied, without
// breaking the query before it is.
const STOP_COLUMNS = '*';

const STOP_KIND_CONFIG: Record<RouteDirection, { label: string; color: string; bg: string }> = {
  pickup:  { label: 'Pickup',   color: '#2563eb', bg: '#dbeafe' },
  dropoff: { label: 'Drop-off', color: '#d97706', bg: '#fef3c7' },
};

/** A stop's kind; stops from before migration …0010 follow the route direction. */
const stopKindOf = (s: Stop, direction: RouteDirection): RouteDirection => s.stop_kind ?? direction;

const DIRECTION_CONFIG: Record<RouteDirection, { label: string; icon: string; color: string }> = {
  pickup:  { label: 'Morning Pickup',    icon: 'arrow-right-circle', color: '#2563eb' },
  dropoff: { label: 'Afternoon Dropoff', icon: 'arrow-left-circle',  color: '#7c3aed' },
};

const STATUS_CONFIG: Record<RouteStatus, { label: string; color: string; bg: string }> = {
  draft:    { label: 'Draft',    color: '#d97706', bg: '#fef3c7' },
  active:   { label: 'Active',   color: '#059669', bg: '#dcfce7' },
  archived: { label: 'Archived', color: '#6b7280', bg: '#f3f4f6' },
};

const clampRadius = (v: string) => Math.max(10, Math.min(500, parseInt(v, 10) || 100));

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Default insert index among non-school stops (mirrors add_stop in SQL). */
function defaultStopIndex(direction: RouteDirection, nonSchoolCount: number) {
  return direction === 'dropoff' ? Math.max(nonSchoolCount - 1, 0) : nonSchoolCount;
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function RouteManagementTab() {
  const [school, setSchool] = useState<School | null>(null);
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stopsLoading, setStopsLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // key of the running action
  const [pathPending, setPathPending] = useState(false);

  // Bus assignment (same rules as the Buses tab: assign_route_bus RPC)
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [studentCounts, setStudentCounts] = useState<Record<string, number>>({});
  const [busPickerRoute, setBusPickerRoute] = useState<Route | null>(null);

  const [showSetSchool, setShowSetSchool] = useState(false);
  const [pendingSchoolCoord, setPendingSchoolCoord] = useState<Coord | null>(null);

  const [routeForm, setRouteForm] = useState<RouteForm | null>(null);
  const [routeName, setRouteName] = useState('');
  const [routeDirection, setRouteDirection] = useState<RouteDirection>('pickup');
  const [routeEndCoord, setRouteEndCoord] = useState<Coord | null>(null);

  const [stopForm, setStopForm] = useState<StopForm | null>(null);
  const [stopName, setStopName] = useState('');
  const [stopCoord, setStopCoord] = useState<Coord | null>(null);
  const [stopRadius, setStopRadius] = useState('100');
  const [stopIndex, setStopIndex] = useState(0);
  const [stopKind, setStopKind] = useState<RouteDirection>('pickup');

  // Discards responses for a route that is no longer selected.
  const stopsRequest = useRef(0);

  const selectedRoute = routes.find(r => r.id === selectedRouteId) ?? null;
  const nonSchoolStops = stops.filter(s => !s.is_school);
  const schoolCoord: Coord =
    school?.latitude != null && school?.longitude != null
      ? { lat: school.latitude, lng: school.longitude }
      : NAIROBI;
  const schoolLocated = school?.latitude != null && school?.longitude != null;

  // ── Loading ───────────────────────────────────────────────────────────────

  const fetchSchool = async (id: string) => {
    const { data, error } = await supabase
      .from('schools').select('id, school_name, latitude, longitude').eq('id', id).single();
    if (error) throw new Error(error.message);
    setSchool(data);
  };

  const fetchRoutes = async (id: string): Promise<Route[]> => {
    const { data, error } = await supabase
      .from('routes').select(ROUTE_COLUMNS).eq('school_id', id)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    // buses(...) is a many-to-one embed: PostgREST returns an object, not an array.
    const list = (data ?? []) as unknown as Route[];
    setRoutes(list);
    return list;
  };

  const fetchBuses = async (id: string) => {
    const [busesRes, studentsRes] = await Promise.all([
      supabase.from('buses').select('id, plate_number, capacity, status').eq('school_id', id).order('plate_number'),
      supabase.from('students').select('route_id').eq('school_id', id).not('route_id', 'is', null),
    ]);
    if (busesRes.error) throw new Error(busesRes.error.message);
    setBuses(busesRes.data ?? []);
    const counts: Record<string, number> = {};
    for (const st of studentsRes.data ?? []) counts[st.route_id] = (counts[st.route_id] ?? 0) + 1;
    setStudentCounts(counts);
  };

  const bootstrap = useCallback(async () => {
    setLoadError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You are signed out. Sign in again to manage routes.');
      const id = await getCurrentUserSchoolId({ adm_no: null, tsc_number: user.user_metadata?.tsc_number });
      setSchoolId(id);
      if (id) await Promise.all([fetchSchool(id), fetchRoutes(id), fetchBuses(id)]);
    } catch (err: any) {
      setLoadError(err.message ?? 'Could not load routes.');
    }
  }, []);

  useEffect(() => {
    bootstrap().finally(() => setLoading(false));
  }, [bootstrap]);

  const onRefresh = async () => {
    setRefreshing(true);
    await bootstrap();
    await refreshAfterChange(selectedRouteId);
    setRefreshing(false);
  };

  /** Loads stops + validation problems, then fills in a missing road path. */
  const loadRouteDetails = async (routeId: string, routeList: Route[] = routes) => {
    const req = ++stopsRequest.current;
    setStopsLoading(true);
    try {
      const [{ data, error }, routeProblems] = await Promise.all([
        supabase.from('stops').select(STOP_COLUMNS).eq('route_id', routeId).order('order_number'),
        rpc<string[]>('route_problems', { p_route_id: routeId }),
      ]);
      if (error) throw new Error(error.message);
      if (req !== stopsRequest.current) return;
      const routeStops: Stop[] = data ?? [];
      setStops(routeStops);
      setProblems(routeProblems ?? []);

      const route = routeList.find(r => r.id === routeId);
      if (route && !route.path_geojson && routeStops.length >= 2) {
        await computeAndSavePath(route, routeStops);
      }
    } catch (err: any) {
      if (req === stopsRequest.current) Alert.alert('Error', err.message ?? 'Could not load stops.');
    } finally {
      if (req === stopsRequest.current) setStopsLoading(false);
    }
  };

  const computeAndSavePath = async (route: Route, routeStops: Stop[]) => {
    setPathPending(true);
    try {
      const path = await fetchRoadPath(routeStops.map(s => [s.longitude, s.latitude]));
      if (!path) return; // straight-line fallback is drawn instead
      const saved = await rpc<boolean>('set_route_path', {
        p_route_id: route.id,
        p_route_version: route.route_version,
        p_geojson: path.geojson,
        p_distance_m: path.distanceM,
        p_duration_s: path.durationS,
      });
      if (saved) {
        setRoutes(prev => prev.map(r => r.id === route.id
          ? { ...r, path_geojson: path.geojson, distance_m: path.distanceM, duration_s: path.durationS }
          : r));
      }
    } catch {
      // Non-fatal: preview falls back to straight lines.
    } finally {
      setPathPending(false);
    }
  };

  /** After any change to a route: reload list, then its details. */
  const refreshAfterChange = async (routeId: string | null) => {
    if (!schoolId) return;
    const list = await fetchRoutes(schoolId);
    if (routeId && routeId === selectedRouteId) await loadRouteDetails(routeId, list);
  };

  const toggleRoute = (routeId: string) => {
    stopsRequest.current++;
    setStops([]);
    setProblems([]);
    if (selectedRouteId === routeId) {
      setSelectedRouteId(null);
    } else {
      setSelectedRouteId(routeId);
      loadRouteDetails(routeId);
    }
  };

  /** Runs a mutation with a busy flag and a single error path. */
  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  // ── School location ───────────────────────────────────────────────────────

  const handleSaveSchoolLocation = () => run('school', async () => {
    if (!pendingSchoolCoord || !schoolId) return;
    const { error } = await supabase.from('schools')
      .update({ latitude: pendingSchoolCoord.lat, longitude: pendingSchoolCoord.lng })
      .eq('id', schoolId);
    if (error) throw new Error(error.message);
    // A DB trigger moves the school stop on every route and clears their paths.
    await fetchSchool(schoolId);
    await refreshAfterChange(selectedRouteId);
    setShowSetSchool(false);
    setPendingSchoolCoord(null);
  });

  // ── Route create / edit ───────────────────────────────────────────────────

  const openCreateRoute = () => {
    setRouteName('');
    setRouteDirection('pickup');
    setRouteEndCoord(null);
    setRouteForm({ mode: 'create' });
  };

  const openEditRoute = (route: Route) => {
    setRouteName(route.name);
    setRouteDirection(route.direction);
    setRouteForm({ mode: 'edit', route });
  };

  const handleSaveRoute = () => run('route-form', async () => {
    if (!routeForm) return;
    if (!routeName.trim()) throw new Error('Route name is required.');

    if (routeForm.mode === 'create') {
      if (!routeEndCoord) throw new Error('Select the end point on the map.');
      const id = await rpc<string>('create_route', {
        p_name: routeName.trim(),
        p_direction: routeDirection,
        p_terminal_name: routeEndCoord.label ?? null,
        p_terminal_lat: routeEndCoord.lat,
        p_terminal_lng: routeEndCoord.lng,
      });
      setRouteForm(null);
      const list = schoolId ? await fetchRoutes(schoolId) : routes;
      setSelectedRouteId(id);
      await loadRouteDetails(id, list);
    } else {
      await rpc('update_route', {
        p_route_id: routeForm.route.id,
        p_name: routeName.trim(),
        p_direction: routeDirection,
      });
      setRouteForm(null);
      await refreshAfterChange(routeForm.route.id);
    }
  });

  const handleSetStatus = (route: Route, status: RouteStatus) => run(`status-${route.id}`, async () => {
    await rpc('set_route_status', { p_route_id: route.id, p_status: status });
    await refreshAfterChange(route.id);
  });

  const handleAssignBus = (route: Route, busId: string | null) => run(`bus-${route.id}`, async () => {
    await rpc('assign_route_bus', { p_route_id: route.id, p_bus_id: busId });
    setBusPickerRoute(null);
    await refreshAfterChange(route.id);
  });

  const handleDeleteRoute = (route: Route) => {
    Alert.alert('Delete Route?', `Delete "${route.name}" and all its stops? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: () => run(`delete-${route.id}`, async () => {
          await rpc('delete_route', { p_route_id: route.id });
          if (selectedRouteId === route.id) {
            setSelectedRouteId(null);
            setStops([]);
            setProblems([]);
          }
          await refreshAfterChange(null);
        }),
      },
    ]);
  };

  // ── Stops ─────────────────────────────────────────────────────────────────

  const openAddStop = () => {
    if (!selectedRoute) return;
    setStopName('');
    setStopCoord(null);
    setStopRadius('100');
    setStopIndex(defaultStopIndex(selectedRoute.direction, nonSchoolStops.length));
    setStopKind(selectedRoute.direction);
    setStopForm({ mode: 'add' });
  };

  const openEditStop = (stop: Stop) => {
    setStopName(stop.stop_name);
    setStopCoord({ lat: stop.latitude, lng: stop.longitude });
    setStopRadius(String(stop.geofence_radius));
    setStopKind(stopKindOf(stop, selectedRoute?.direction ?? 'pickup'));
    setStopForm({ mode: 'edit', stop });
  };

  const handleSaveStop = () => run('stop-form', async () => {
    if (!stopForm || !selectedRouteId) return;
    const editingSchool = stopForm.mode === 'edit' && stopForm.stop.is_school;
    if (!editingSchool && !stopName.trim()) throw new Error('Stop name is required.');
    if (!stopCoord) throw new Error('Place the stop on the map.');
    const radius = clampRadius(stopRadius);
    const direction = selectedRoute?.direction ?? 'pickup';

    // p_kind is only sent when it differs from the default, so plain stops
    // keep working before migration …0010 is applied.
    if (stopForm.mode === 'add') {
      await rpc('add_stop', {
        p_route_id: selectedRouteId,
        p_name: stopName.trim(),
        p_lat: stopCoord.lat,
        p_lng: stopCoord.lng,
        p_radius: radius,
        p_index: stopIndex,
        ...(stopKind !== direction ? { p_kind: stopKind } : {}),
      });
    } else {
      const kindChanged = !editingSchool && stopKind !== stopKindOf(stopForm.stop, direction);
      await rpc('update_stop', {
        p_stop_id: stopForm.stop.id,
        p_name: stopName.trim(),
        p_lat: stopCoord.lat,
        p_lng: stopCoord.lng,
        p_radius: radius,
        ...(kindChanged ? { p_kind: stopKind } : {}),
      });
    }
    setStopForm(null);
    await refreshAfterChange(selectedRouteId);
  });

  const handleMoveStop = (stop: Stop, delta: -1 | 1) => run(`move-${stop.id}`, async () => {
    if (!selectedRouteId) return;
    const ids = nonSchoolStops.map(s => s.id);
    const from = ids.indexOf(stop.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    await rpc('reorder_stops', { p_route_id: selectedRouteId, p_ids: ids });
    await refreshAfterChange(selectedRouteId);
  });

  const handleRemoveStop = (stop: Stop) => {
    Alert.alert('Remove Stop?', `Remove "${stop.stop_name}" from this route?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: () => run(`remove-${stop.id}`, async () => {
          await rpc('remove_stop', { p_stop_id: stop.id });
          await refreshAfterChange(selectedRouteId);
        }),
      },
    ]);
  };

  // ── Render ────────────────────────────────────────────────────────────────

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
          {loadError ?? 'Your account is not linked to a school, so routes cannot be managed.'}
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

  const editingSchoolStop = stopForm?.mode === 'edit' && stopForm.stop.is_school;
  const editingRoute = routeForm?.mode === 'edit' ? routeForm.route : null;

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView
        style={tw`flex-1`}
        contentContainerStyle={tw`pb-12`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={tw`px-5 pt-12 pb-3`}>
          <Text style={tw`text-3xl font-bold text-gray-900`}>Routes</Text>
          <Text style={tw`text-gray-500 text-base mt-1`}>Define paths and stops for trips</Text>
        </View>

        {/* School card */}
        <View style={tw`px-5 mb-5`}>
          {schoolLocated ? (
            <View style={[tw`bg-white rounded-2xl p-4`, styles.shadow]}>
              <View style={tw`flex-row items-center`}>
                <View style={tw`w-10 h-10 bg-blue-50 rounded-xl items-center justify-center mr-3`}>
                  <MaterialIcons name="school" size={20} color="#2563eb" />
                </View>
                <View style={tw`flex-1`}>
                  <Text style={tw`font-bold text-gray-900`}>{school?.school_name ?? 'School'}</Text>
                  <Text style={tw`text-xs text-gray-500 mt-0.5`}>
                    {schoolCoord.lat.toFixed(5)}, {schoolCoord.lng.toFixed(5)}
                  </Text>
                </View>
                <TouchableOpacity style={tw`bg-blue-50 px-3 py-1.5 rounded-lg`} onPress={() => setShowSetSchool(true)}>
                  <Text style={tw`text-blue-600 text-xs font-semibold`}>Change</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={[tw`bg-amber-50 border-2 border-amber-200 rounded-2xl p-4 flex-row items-center`, styles.shadow]}
              onPress={() => setShowSetSchool(true)}
            >
              <MaterialIcons name="warning" size={22} color="#d97706" />
              <View style={tw`flex-1 ml-3`}>
                <Text style={tw`font-bold text-amber-900`}>School location not set</Text>
                <Text style={tw`text-xs text-amber-700 mt-0.5`}>Tap to pin your school — required before creating routes</Text>
              </View>
              <MaterialIcons name="chevron-right" size={22} color="#d97706" />
            </TouchableOpacity>
          )}
        </View>

        {/* Create button */}
        <View style={tw`px-5 mb-5`}>
          <TouchableOpacity
            style={tw`${schoolLocated ? 'bg-blue-600' : 'bg-gray-300'} rounded-xl py-3.5 flex-row items-center justify-center`}
            onPress={openCreateRoute}
            disabled={!schoolLocated}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={tw`text-white font-bold ml-2 text-base`}>Create Route</Text>
          </TouchableOpacity>
          {!schoolLocated && (
            <Text style={tw`text-xs text-gray-400 text-center mt-1.5`}>Set school location first</Text>
          )}
        </View>

        {/* Routes list */}
        <View style={tw`px-5`}>
          <Text style={tw`text-lg font-bold text-gray-900 mb-3`}>Routes ({routes.length})</Text>

          {routes.length === 0 ? (
            <View style={[tw`bg-white rounded-2xl p-8 items-center`, styles.shadow]}>
              <MaterialCommunityIcons name="routes" size={48} color="#d1d5db" />
              <Text style={tw`text-gray-400 font-semibold mt-3`}>No routes yet</Text>
              <Text style={tw`text-gray-400 text-sm text-center mt-1`}>Create a route to define where the bus travels</Text>
            </View>
          ) : routes.map(route => (
            <RouteCard
              key={route.id}
              route={route}
              expanded={selectedRouteId === route.id}
              stops={selectedRouteId === route.id ? stops : []}
              problems={selectedRouteId === route.id ? problems : []}
              loadingStops={selectedRouteId === route.id && stopsLoading}
              pathPending={selectedRouteId === route.id && pathPending}
              busy={busy}
              onToggle={() => toggleRoute(route.id)}
              onEdit={() => openEditRoute(route)}
              onSetStatus={s => handleSetStatus(route, s)}
              onDelete={() => handleDeleteRoute(route)}
              onAssignBus={() => setBusPickerRoute(route)}
              onAddStop={openAddStop}
              onEditStop={openEditStop}
              onMoveStop={handleMoveStop}
              onRemoveStop={handleRemoveStop}
            />
          ))}
        </View>
      </ScrollView>

      {/* ── MODAL: Set school location ── */}
      <ModalScreen visible={showSetSchool} animationType="slide" onRequestClose={() => setShowSetSchool(false)} background="#FFFFFF">
        <View style={tw`flex-1 bg-white`}>
          <ModalHeader title="Set School Location" onClose={() => setShowSetSchool(false)} />
          <Text style={tw`px-5 pt-3 pb-2 text-sm text-gray-500`}>
            Search or tap the map to pin your school. The school stop on every route moves with it.
          </Text>
          <View style={tw`flex-1 mx-4 mb-4 mt-2`}>
            <LocationPicker
              height={9999}
              initialCoord={schoolLocated ? schoolCoord : undefined}
              markerColor="#2563eb"
              placeholder="Search school name or address..."
              onLocationSelected={(coord: Coord) => setPendingSchoolCoord(coord)}
            />
          </View>
          <View style={tw`px-5 pb-10`}>
            {pendingSchoolCoord && (
              <View style={tw`bg-blue-50 rounded-xl p-3 mb-3 flex-row items-center`}>
                <MaterialIcons name="location-on" size={16} color="#2563eb" />
                <Text style={tw`ml-2 text-blue-800 text-sm font-medium`}>
                  {pendingSchoolCoord.lat.toFixed(5)}, {pendingSchoolCoord.lng.toFixed(5)}
                </Text>
              </View>
            )}
            <View style={tw`flex-row`}>
              <PrimaryButton
                label="Save School Location"
                disabled={!pendingSchoolCoord}
                loading={busy === 'school'}
                onPress={handleSaveSchoolLocation}
              />
            </View>
          </View>
        </View>
      </ModalScreen>

      {/* ── MODAL: Create / edit route ── */}
      <ModalScreen visible={!!routeForm} animationType="slide" onRequestClose={() => setRouteForm(null)} background="#FFFFFF">
        <View style={tw`flex-1 bg-white`}>
          <ModalHeader title={editingRoute ? 'Edit Route' : 'Create Route'} onClose={() => setRouteForm(null)} />

          <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-4 pb-10`} keyboardShouldPersistTaps="handled">
            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Route Name *</Text>
            <TextInput
              style={tw`border border-gray-200 rounded-xl px-4 py-3 mb-5 text-gray-900 bg-gray-50`}
              placeholder="e.g. Karen Morning Pickup"
              placeholderTextColor="#9ca3af"
              value={routeName}
              onChangeText={setRouteName}
              autoCapitalize="words"
            />

            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Direction *</Text>
            <View style={tw`flex-row gap-3 mb-2`}>
              {(['pickup', 'dropoff'] as RouteDirection[]).map(d => {
                const cfg = DIRECTION_CONFIG[d];
                const selected = routeDirection === d;
                return (
                  <TouchableOpacity
                    key={d}
                    style={[tw`flex-1 rounded-xl py-3 px-3 items-center`, { backgroundColor: selected ? cfg.color : '#f3f4f6' }]}
                    onPress={() => setRouteDirection(d)}
                  >
                    <MaterialCommunityIcons name={cfg.icon as any} size={22} color={selected ? '#fff' : '#9ca3af'} />
                    <Text style={[tw`text-xs font-semibold mt-1`, { color: selected ? '#fff' : '#6b7280' }]}>{cfg.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={tw`text-xs text-gray-400 mb-5`}>
              {routeDirection === 'pickup'
                ? 'Bus collects students along the route and ends at the school.'
                : 'Bus starts at the school and drops students along the route.'}
            </Text>

            {editingRoute && editingRoute.direction !== routeDirection && (
              <View style={tw`bg-amber-50 border border-amber-200 rounded-xl p-3 mb-5`}>
                <Text style={tw`text-amber-800 text-xs`}>
                  Changing direction reverses the stop order (the bus drives the same road the other way) and swaps each stop between pickup and drop-off.
                </Text>
              </View>
            )}

            {!editingRoute && (
              <>
                <View style={tw`bg-green-50 border border-green-200 rounded-xl px-4 py-3 mb-5 flex-row items-center`}>
                  <MaterialIcons name="check-circle" size={16} color="#059669" />
                  <Text style={tw`ml-2 text-green-800 text-sm font-medium flex-1`}>
                    {school?.school_name ?? 'School'} is added automatically as the
                    {routeDirection === 'pickup' ? ' last' : ' first'} stop
                  </Text>
                </View>

                <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>
                  {routeDirection === 'pickup' ? 'First Pickup Point *' : 'Final Drop-off Point *'}
                </Text>
                <Text style={tw`text-xs text-gray-400 mb-2`}>
                  {routeDirection === 'pickup'
                    ? 'Where the bus starts collecting students'
                    : 'The last place the bus drops students'}
                </Text>
                <View style={tw`rounded-xl overflow-hidden mb-3`}>
                  <LocationPicker
                    height={260}
                    initialCoord={schoolCoord}
                    markerColor="#7c3aed"
                    placeholder="Search location..."
                    onLocationSelected={setRouteEndCoord}
                  />
                </View>
                {routeEndCoord && (
                  <View style={tw`bg-purple-50 rounded-xl px-3 py-2 mb-5 flex-row items-center`}>
                    <MaterialIcons name="location-on" size={14} color="#7c3aed" />
                    <Text style={tw`ml-1.5 text-purple-800 text-xs font-medium flex-1`} numberOfLines={1}>
                      {routeEndCoord.label ?? `${routeEndCoord.lat.toFixed(5)}, ${routeEndCoord.lng.toFixed(5)}`}
                    </Text>
                  </View>
                )}
              </>
            )}
          </ScrollView>

          <ModalFooter
            onCancel={() => setRouteForm(null)}
            confirmLabel={editingRoute ? 'Save Changes' : 'Create Route'}
            disabled={!routeName.trim() || (!editingRoute && !routeEndCoord)}
            loading={busy === 'route-form'}
            onConfirm={handleSaveRoute}
          />
        </View>
      </ModalScreen>

      {/* ── MODAL: Assign bus ── */}
      <Modal visible={!!busPickerRoute} transparent animationType="slide" onRequestClose={() => setBusPickerRoute(null)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={[tw`bg-white rounded-t-2xl px-6 pt-5 pb-10`, { maxHeight: '80%' }]}>
            <View style={tw`flex-row items-center justify-between mb-1`}>
              <Text style={tw`text-xl font-bold text-gray-900`}>Assign Bus</Text>
              <TouchableOpacity onPress={() => setBusPickerRoute(null)}>
                <MaterialIcons name="close" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {busPickerRoute && (() => {
              const route = busPickerRoute;
              const students = studentCounts[route.id] ?? 0;
              return (
                <>
                  <Text style={tw`text-sm text-gray-500 mb-4`}>
                    "{route.name}" · {students} student(s). New trips on this route will use this bus by default.
                  </Text>
                  <ScrollView>
                    {buses.length === 0 && (
                      <Text style={tw`text-gray-400 text-center py-6`}>No buses yet. Add one in the Buses tab.</Text>
                    )}
                    {buses.map(bus => {
                      const current = route.bus_id === bus.id;
                      const tooSmall = bus.capacity < students;
                      const unusable = bus.status !== 'active';
                      const disabled = current || tooSmall || unusable || !!busy;
                      const otherRoutes = routes.filter(r => r.bus_id === bus.id && r.id !== route.id);
                      return (
                        <TouchableOpacity
                          key={bus.id}
                          style={tw`flex-row items-center px-3 py-3 rounded-xl mb-2 ${current ? 'bg-green-50' : 'bg-gray-50'} ${disabled && !current ? 'opacity-50' : ''}`}
                          disabled={disabled}
                          onPress={() => handleAssignBus(route, bus.id)}
                        >
                          <MaterialCommunityIcons name="bus" size={20} color={current ? '#059669' : '#2563eb'} />
                          <View style={tw`flex-1 ml-3`}>
                            <Text style={tw`font-semibold text-gray-900`}>{bus.plate_number}</Text>
                            <Text style={tw`text-xs text-gray-500`}>
                              {bus.capacity} seats · {bus.status}
                              {otherRoutes.length ? ` · also runs ${otherRoutes.map(r => r.name).join(', ')}` : ''}
                            </Text>
                            {tooSmall && <Text style={tw`text-xs text-red-500`}>Too small for {students} students</Text>}
                            {unusable && <Text style={tw`text-xs text-amber-600`}>Only active buses can be assigned</Text>}
                          </View>
                          {busy === `bus-${route.id}`
                            ? <ActivityIndicator size="small" color="#2563eb" />
                            : current && <MaterialIcons name="check-circle" size={20} color="#059669" />}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                  {route.bus_id && (
                    <TouchableOpacity
                      style={tw`mt-3 flex-row items-center justify-center py-3 border border-red-200 rounded-xl bg-red-50`}
                      onPress={() => handleAssignBus(route, null)}
                      disabled={!!busy}
                    >
                      <MaterialIcons name="link-off" size={16} color="#ef4444" />
                      <Text style={tw`text-red-500 text-sm font-semibold ml-1.5`}>Unassign bus</Text>
                    </TouchableOpacity>
                  )}
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* ── MODAL: Add / edit stop ── */}
      <ModalScreen visible={!!stopForm} animationType="slide" onRequestClose={() => setStopForm(null)} background="#FFFFFF">
        <View style={tw`flex-1 bg-white`}>
          <ModalHeader title={stopForm?.mode === 'edit' ? 'Edit Stop' : 'Add Stop'} onClose={() => setStopForm(null)} />

          <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-4 pb-10`} keyboardShouldPersistTaps="handled">
            {editingSchoolStop ? (
              <View style={tw`bg-blue-50 rounded-xl p-3 mb-5`}>
                <Text style={tw`text-blue-800 text-xs`}>
                  The school stop follows the school's location. Only its geofence radius can be changed here.
                </Text>
              </View>
            ) : (
              <>
                <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Stop Name *</Text>
                <TextInput
                  style={tw`border border-gray-200 rounded-xl px-4 py-3 mb-5 text-gray-900 bg-gray-50`}
                  placeholder="e.g. Karen Crossroads"
                  placeholderTextColor="#9ca3af"
                  value={stopName}
                  onChangeText={setStopName}
                  autoCapitalize="words"
                />

                <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Stop Type</Text>
                <View style={tw`flex-row gap-2 mb-1.5`}>
                  {(['pickup', 'dropoff'] as RouteDirection[]).map(k => {
                    const cfg = STOP_KIND_CONFIG[k];
                    const sel = stopKind === k;
                    return (
                      <TouchableOpacity
                        key={k}
                        style={[tw`flex-1 py-2.5 rounded-xl items-center border`,
                          sel ? { backgroundColor: cfg.color, borderColor: cfg.color } : tw`bg-gray-50 border-gray-200`]}
                        onPress={() => setStopKind(k)}
                      >
                        <Text style={tw`text-sm font-semibold ${sel ? 'text-white' : 'text-gray-600'}`}>{cfg.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={tw`text-xs text-gray-400 mb-5`}>
                  {selectedRoute && stopKind !== selectedRoute.direction
                    ? (stopKind === 'pickup'
                        ? 'Students get on here during this drop-off run.'
                        : 'Students get off here during this pickup run.')
                    : (stopKind === 'pickup' ? 'Students get on here.' : 'Students get off here.')}
                </Text>

                {stopForm?.mode === 'add' && (
                  <>
                    <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Position</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={tw`mb-5`}>
                      {Array.from({ length: nonSchoolStops.length + 1 }, (_, i) => {
                        const label = i === 0
                          ? `Before ${nonSchoolStops[0]?.stop_name ?? 'first'}`
                          : `After ${nonSchoolStops[i - 1].stop_name}`;
                        const sel = stopIndex === i;
                        return (
                          <TouchableOpacity
                            key={i}
                            style={tw`mr-2 px-3 py-2 rounded-xl ${sel ? 'bg-green-600' : 'bg-gray-100'}`}
                            onPress={() => setStopIndex(i)}
                          >
                            <Text style={tw`text-xs font-semibold ${sel ? 'text-white' : 'text-gray-600'}`}>{label}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </>
                )}

                <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Location *</Text>
                <View style={tw`rounded-xl overflow-hidden mb-3`}>
                  <LocationPicker
                    height={300}
                    initialCoord={stopCoord ?? schoolCoord}
                    markerColor="#059669"
                    geofenceRadius={clampRadius(stopRadius)}
                    placeholder="Search stop location..."
                    onLocationSelected={setStopCoord}
                  />
                </View>
                {stopCoord && (
                  <View style={tw`bg-green-50 rounded-xl px-3 py-2 mb-4 flex-row items-center`}>
                    <MaterialIcons name="location-on" size={14} color="#059669" />
                    <Text style={tw`ml-1.5 text-green-800 text-xs font-medium`}>
                      {stopCoord.lat.toFixed(5)}, {stopCoord.lng.toFixed(5)}
                    </Text>
                  </View>
                )}
              </>
            )}

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Geofence Radius (metres, 10–500)</Text>
            <TextInput
              style={tw`border border-gray-200 rounded-xl px-4 py-3 mb-1 text-gray-900 bg-gray-50`}
              placeholder="100"
              placeholderTextColor="#9ca3af"
              value={stopRadius}
              onChangeText={v => setStopRadius(v.replace(/[^0-9]/g, ''))}
              keyboardType="numeric"
            />
            <Text style={tw`text-xs text-gray-400 mb-5`}>
              Bus counts as arrived within {clampRadius(stopRadius)} m of this stop. Geofences of neighbouring stops must not overlap.
            </Text>
          </ScrollView>

          <ModalFooter
            onCancel={() => setStopForm(null)}
            confirmLabel={stopForm?.mode === 'edit' ? 'Save Stop' : 'Add Stop'}
            confirmColor="bg-green-600"
            disabled={!editingSchoolStop && (!stopName.trim() || !stopCoord)}
            loading={busy === 'stop-form'}
            onConfirm={handleSaveStop}
          />
        </View>
      </ModalScreen>
    </View>
  );
}

// ── RouteCard ─────────────────────────────────────────────────────────────────

function RouteCard({
  route, expanded, stops, problems, loadingStops, pathPending, busy,
  onToggle, onEdit, onSetStatus, onDelete, onAssignBus, onAddStop, onEditStop, onMoveStop, onRemoveStop,
}: {
  route: Route;
  expanded: boolean;
  stops: Stop[];
  problems: string[];
  loadingStops: boolean;
  pathPending: boolean;
  busy: string | null;
  onToggle: () => void;
  onEdit: () => void;
  onSetStatus: (s: RouteStatus) => void;
  onDelete: () => void;
  onAssignBus: () => void;
  onAddStop: () => void;
  onEditStop: (s: Stop) => void;
  onMoveStop: (s: Stop, delta: -1 | 1) => void;
  onRemoveStop: (s: Stop) => void;
}) {
  const status = STATUS_CONFIG[route.status] ?? STATUS_CONFIG.draft;
  const dir = DIRECTION_CONFIG[route.direction] ?? DIRECTION_CONFIG.pickup;
  const archived = route.status === 'archived';
  const nonSchool = stops.filter(s => !s.is_school);
  const metrics = [formatDistance(route.distance_m), formatDuration(route.duration_s)].filter(Boolean).join(' · ');

  return (
    <View style={[tw`bg-white rounded-2xl mb-4 overflow-hidden`, styles.shadow]}>
      <TouchableOpacity style={tw`flex-row items-center px-4 py-3.5`} onPress={onToggle} activeOpacity={0.7}>
        <View style={[tw`w-9 h-9 rounded-xl items-center justify-center mr-3`, { backgroundColor: dir.color + '18' }]}>
          <MaterialCommunityIcons name={dir.icon as any} size={20} color={dir.color} />
        </View>
        <View style={tw`flex-1`}>
          <Text style={tw`font-bold text-gray-900 text-base`}>{route.name}</Text>
          <Text style={tw`text-xs text-gray-500 mt-0.5`}>
            {dir.label}{metrics ? ` · ${metrics}` : ''} · {route.buses?.plate_number ?? 'No bus assigned'}
          </Text>
        </View>
        <View style={[tw`px-2.5 py-1 rounded-full mr-2`, { backgroundColor: status.bg }]}>
          <Text style={[tw`text-xs font-semibold`, { color: status.color }]}>{status.label}</Text>
        </View>
        {busy === `delete-${route.id}` || busy === `status-${route.id}`
          ? <ActivityIndicator size="small" color="#6b7280" />
          : <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={22} color="#9ca3af" />}
      </TouchableOpacity>

      {expanded && (
        <View style={tw`border-t border-gray-100`}>
          {loadingStops && stops.length === 0 ? (
            <ActivityIndicator style={tw`my-6`} color="#2563eb" />
          ) : (
            <>
              {stops.length >= 2 && (
                <View style={tw`mx-4 mt-3 rounded-xl overflow-hidden`}>
                  <RoutePreviewMap
                    stops={stops}
                    path={route.path_geojson?.coordinates ?? null}
                    color={dir.color}
                  />
                  {!route.path_geojson && (
                    <Text style={tw`text-xs text-gray-400 mt-1`}>
                      {pathPending ? 'Calculating road path…' : 'Straight-line preview (road path unavailable)'}
                    </Text>
                  )}
                </View>
              )}

              {problems.length > 0 && (
                <View style={tw`mx-4 mt-3 bg-amber-50 border border-amber-200 rounded-xl p-3`}>
                  <Text style={tw`text-amber-900 text-xs font-bold mb-1`}>
                    {route.status === 'active' ? 'Route problems' : 'Fix before activating'}
                  </Text>
                  {problems.map(p => <Text key={p} style={tw`text-amber-800 text-xs`}>• {p}</Text>)}
                </View>
              )}

              <View style={tw`px-4 pt-3`}>
                <View style={tw`flex-row items-center justify-between mb-2`}>
                  <Text style={tw`text-sm font-bold text-gray-700`}>Stops ({stops.length})</Text>
                  {!archived && (
                    <TouchableOpacity style={tw`flex-row items-center bg-green-50 px-3 py-1.5 rounded-lg`} onPress={onAddStop}>
                      <MaterialCommunityIcons name="plus" size={14} color="#059669" />
                      <Text style={tw`text-green-700 text-xs font-semibold ml-1`}>Add Stop</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {archived && (
                  <Text style={tw`text-xs text-gray-400 mb-2`}>Archived routes are read-only. Restore to draft to edit.</Text>
                )}

                {stops.map(s => {
                  const idx = nonSchool.findIndex(n => n.id === s.id);
                  const color = s.is_school ? '#1d4ed8' : '#059669';
                  const bg = s.is_school ? '#dbeafe' : '#dcfce7';
                  const rowBusy = busy === `move-${s.id}` || busy === `remove-${s.id}`;
                  return (
                    <View key={s.id} style={tw`flex-row items-center py-2.5 border-b border-gray-50`}>
                      <View style={[tw`w-7 h-7 rounded-full items-center justify-center mr-3`, { backgroundColor: bg }]}>
                        <Text style={[tw`text-xs font-bold`, { color }]}>{s.order_number}</Text>
                      </View>
                      <View style={tw`flex-1`}>
                        <View style={tw`flex-row items-center`}>
                          <Text style={tw`text-sm font-semibold text-gray-900 flex-shrink`} numberOfLines={1}>{s.stop_name}</Text>
                          {!s.is_school && (() => {
                            const k = STOP_KIND_CONFIG[stopKindOf(s, route.direction)];
                            return (
                              <View style={[tw`ml-2 px-1.5 py-0.5 rounded`, { backgroundColor: k.bg }]}>
                                <Text style={[tw`text-[10px] font-bold`, { color: k.color }]}>{k.label.toUpperCase()}</Text>
                              </View>
                            );
                          })()}
                        </View>
                        <Text style={tw`text-xs text-gray-400`}>
                          {s.geofence_radius}m · {s.latitude.toFixed(4)}, {s.longitude.toFixed(4)}
                        </Text>
                      </View>
                      {!archived && (rowBusy ? (
                        <ActivityIndicator size="small" color="#6b7280" />
                      ) : (
                        <View style={tw`flex-row items-center`}>
                          {!s.is_school && (
                            <>
                              <IconButton name="arrow-upward" disabled={idx <= 0 || !!busy} onPress={() => onMoveStop(s, -1)} />
                              <IconButton name="arrow-downward" disabled={idx >= nonSchool.length - 1 || !!busy} onPress={() => onMoveStop(s, 1)} />
                            </>
                          )}
                          <IconButton name="edit" disabled={!!busy} onPress={() => onEditStop(s)} />
                          {!s.is_school && (
                            <IconButton name="delete-outline" color="#ef4444"
                              disabled={nonSchool.length <= 1 || !!busy} onPress={() => onRemoveStop(s)} />
                          )}
                        </View>
                      ))}
                    </View>
                  );
                })}
              </View>

              {/* Route actions */}
              <View style={tw`flex-row flex-wrap gap-2 mx-4 mt-3`}>
                {!archived && <ActionChip icon="edit" label="Edit" onPress={onEdit} disabled={!!busy} />}
                {!archived && (
                  <ActionChip
                    icon="directions-bus"
                    label={route.bus_id ? `Bus: ${route.buses?.plate_number ?? 'change'}` : 'Assign bus'}
                    color={route.bus_id ? '#374151' : '#2563eb'}
                    disabled={!!busy}
                    onPress={onAssignBus}
                  />
                )}
                {route.status === 'draft' && (
                  <ActionChip icon="check-circle" label="Activate" color="#059669"
                    disabled={!!busy || problems.length > 0} onPress={() => onSetStatus('active')} />
                )}
                {route.status === 'active' && (
                  <ActionChip icon="edit-note" label="Move to draft" disabled={!!busy} onPress={() => onSetStatus('draft')} />
                )}
                {route.status !== 'archived' && (
                  <ActionChip icon="archive" label="Archive" disabled={!!busy} onPress={() => onSetStatus('archived')} />
                )}
                {archived && (
                  <ActionChip icon="unarchive" label="Restore to draft" disabled={!!busy} onPress={() => onSetStatus('draft')} />
                )}
              </View>

              <TouchableOpacity
                style={tw`mx-4 mt-3 mb-4 flex-row items-center justify-center py-2.5 border border-red-200 rounded-xl bg-red-50`}
                onPress={onDelete}
                disabled={!!busy}
              >
                <MaterialIcons name="delete-outline" size={16} color="#ef4444" />
                <Text style={tw`text-red-500 text-sm font-semibold ml-1.5`}>Delete Route</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}
    </View>
  );
}

// ── Small UI pieces ───────────────────────────────────────────────────────────

function ModalHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <View style={tw`flex-row items-center px-5 pt-14 pb-4 border-b border-gray-100`}>
      <TouchableOpacity onPress={onClose} style={tw`mr-3`}>
        <MaterialIcons name="close" size={24} color="#374151" />
      </TouchableOpacity>
      <Text style={tw`text-xl font-bold text-gray-900`}>{title}</Text>
    </View>
  );
}

function PrimaryButton({ label, disabled, loading, onPress, color = 'bg-blue-600' }: {
  label: string; disabled?: boolean; loading?: boolean; onPress: () => void; color?: string;
}) {
  const off = disabled || loading;
  return (
    <TouchableOpacity style={tw`flex-1 ${off ? 'bg-gray-300' : color} rounded-xl py-3.5`} onPress={onPress} disabled={off}>
      {loading ? <ActivityIndicator color="#fff" /> : <Text style={tw`text-white text-center font-bold text-base`}>{label}</Text>}
    </TouchableOpacity>
  );
}

function ModalFooter({ onCancel, onConfirm, confirmLabel, confirmColor, disabled, loading }: {
  onCancel: () => void; onConfirm: () => void; confirmLabel: string;
  confirmColor?: string; disabled?: boolean; loading?: boolean;
}) {
  return (
    <View style={tw`px-5 pb-10 pt-3 border-t border-gray-100 flex-row gap-3`}>
      <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`} onPress={onCancel} disabled={loading}>
        <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
      </TouchableOpacity>
      <PrimaryButton label={confirmLabel} color={confirmColor} disabled={disabled} loading={loading} onPress={onConfirm} />
    </View>
  );
}

function IconButton({ name, onPress, disabled, color = '#6b7280' }: {
  name: string; onPress: () => void; disabled?: boolean; color?: string;
}) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} style={tw`p-1.5`}>
      <MaterialIcons name={name as any} size={18} color={disabled ? '#d1d5db' : color} />
    </TouchableOpacity>
  );
}

function ActionChip({ icon, label, onPress, disabled, color = '#374151' }: {
  icon: string; label: string; onPress: () => void; disabled?: boolean; color?: string;
}) {
  return (
    <TouchableOpacity
      style={tw`flex-row items-center px-3 py-2 rounded-lg bg-gray-100 ${disabled ? 'opacity-40' : ''}`}
      onPress={onPress}
      disabled={disabled}
    >
      <MaterialIcons name={icon as any} size={16} color={color} />
      <Text style={[tw`text-xs font-semibold ml-1.5`, { color }]}>{label}</Text>
    </TouchableOpacity>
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
