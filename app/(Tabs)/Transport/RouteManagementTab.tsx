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
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import Mapbox, {
  Camera,
  LineLayer,
  MapView,
  PointAnnotation,
  ShapeSource,
} from '@rnmapbox/maps';
import tw from 'twrnc';
import supabase from '../../supabase';
import LocationPicker, { Coord } from './LocationPicker.native'; 
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';

Mapbox.setAccessToken(process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN!);

// ── Types ─────────────────────────────────────────────────────────────────────

type RouteDirection = 'pickup' | 'dropoff';
// Matches the DB check constraint on routes.status: draft | active | archived.
// (Previously inserted 'pending', which isn't in that list and violated the
// constraint — 'draft' is the correct "just created" state here.)
type RouteStatus = 'draft' | 'active' | 'archived';

interface School {
  id: string;
  school_name: string;
  latitude: number;
  longitude: number;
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
}

interface Route {
  id: string;
  name: string;
  direction: RouteDirection;
  school_id: string;
  status: RouteStatus;
  created_at: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const NAIROBI: Coord = { lat: -1.2921, lng: 36.8219 };

const DIRECTION_CONFIG: Record<RouteDirection, { label: string; icon: string; color: string }> = {
  pickup:  { label: 'Morning Pickup',    icon: 'arrow-right-circle', color: '#2563eb' },
  dropoff: { label: 'Afternoon Dropoff', icon: 'arrow-left-circle',  color: '#7c3aed' },
};

// Only draft/active/archived are valid per the DB constraint. Kept as a
// Record<string,...> (not Record<RouteStatus,...>) since STATUS_CONFIG is
// looked up with a fallback for any unexpected legacy values already in
// the table.
const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
  draft:     { label: 'Draft',     color: '#d97706', bg: '#fef3c7' },
  active:    { label: 'Active',    color: '#059669', bg: '#dcfce7' },
  archived:  { label: 'Archived',  color: '#6b7280', bg: '#f3f4f6' },
};

// ── Main component ─────────────────────────────────────────────────────────────

export default function RouteManagementTab() {
  const [school, setSchool] = useState<School | null>(null);
  const [userSchoolId, setUserSchoolId] = useState<string | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [deletingRouteId, setDeletingRouteId] = useState<string | null>(null);
  const [removingStopId, setRemovingStopId] = useState<string | null>(null);

  const [showSetSchool, setShowSetSchool]     = useState(false);
  const [showCreateRoute, setShowCreateRoute] = useState(false);
  const [showAddStop, setShowAddStop]         = useState(false);

  const [routeName, setRouteName]           = useState('');
  const [routeDirection, setRouteDirection] = useState<RouteDirection>('pickup');
  const [routeEndCoord, setRouteEndCoord]   = useState<Coord | null>(null);
  const [creatingRoute, setCreatingRoute]   = useState(false);

  const [stopName, setStopName]     = useState('');
  const [stopCoord, setStopCoord]   = useState<Coord | null>(null);
  const [stopRadius, setStopRadius] = useState('100');
  const [addingStop, setAddingStop] = useState(false);

  const [pendingSchoolCoord, setPendingSchoolCoord] = useState<Coord | null>(null);
  const [savingSchool, setSavingSchool] = useState(false);

  const stopsRef = useRef<Stop[]>([]);

  useEffect(() => { bootstrap(); }, []);

  const bootstrap = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const tsc = user.user_metadata?.tsc_number;
      const schoolId = await getCurrentUserSchoolId({ adm_no: null, tsc_number: tsc });
      setUserSchoolId(schoolId);
      if (schoolId) await Promise.all([fetchSchool(schoolId), fetchRoutes(schoolId)]);
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    bootstrap().finally(() => setRefreshing(false));
  };

  const fetchSchool = async (schoolId: string) => {
    const { data, error } = await supabase
      .from('schools').select('id, school_name, latitude, longitude')
      .eq('id', schoolId).single();
    if (!error && data) setSchool(data);
  };

  const fetchRoutes = async (schoolId: string) => {
    const { data, error } = await supabase
      .from('routes').select('*').eq('school_id', schoolId)
      .order('created_at', { ascending: false });
    if (!error) setRoutes(data ?? []);
  };

  const fetchStops = useCallback(async (routeId: string) => {
    const { data, error } = await supabase
      .from('stops').select('*').eq('route_id', routeId).order('order_number');
    if (!error) { stopsRef.current = data ?? []; setStops(data ?? []); }
  }, []);

  const selectRoute = (routeId: string) => {
    if (selectedRouteId === routeId) { setSelectedRouteId(null); setStops([]); }
    else { setSelectedRouteId(routeId); fetchStops(routeId); }
  };

  const selectedRoute = routes.find(r => r.id === selectedRouteId) ?? null;

  // ── School location ───────────────────────────────────────────────────────

  const handleSaveSchoolLocation = async () => {
    if (!pendingSchoolCoord || !userSchoolId) return;
    setSavingSchool(true);
    try {
      const { error } = await supabase.from('schools')
        .update({ latitude: pendingSchoolCoord.lat, longitude: pendingSchoolCoord.lng })
        .eq('id', userSchoolId);
      if (error) throw error;
      await fetchSchool(userSchoolId);
      setShowSetSchool(false);
      setPendingSchoolCoord(null);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not save school location.');
    } finally {
      setSavingSchool(false);
    }
  };

  // ── Create route ──────────────────────────────────────────────────────────

  const handleCreateRoute = async () => {
    if (!routeName.trim()) { Alert.alert('Error', 'Route name is required.'); return; }
    if (!school)           { Alert.alert('Error', 'School location must be set first.'); return; }
    if (!routeEndCoord)    { Alert.alert('Error', 'Select an end point on the map.'); return; }

    setCreatingRoute(true);
    try {
      const { data: routeData, error: routeErr } = await supabase
        .from('routes')
        // status must be one of the DB constraint's allowed values
        // (draft | active | archived) — 'pending' is not valid here.
        .insert({ name: routeName.trim(), direction: routeDirection, school_id: userSchoolId, status: 'draft' })
        .select().single();
      if (routeErr) throw routeErr;

      const routeId = routeData.id;

      await supabase.from('stops').insert({
        route_id: routeId, stop_name: school.school_name || 'School',
        latitude: school.latitude, longitude: school.longitude,
        order_number: 1, is_school: true, geofence_radius: 100,
      });

      await supabase.from('stops').insert({
        route_id: routeId, stop_name: routeEndCoord.label ?? 'End Point',
        latitude: routeEndCoord.lat, longitude: routeEndCoord.lng,
        order_number: 2, is_school: false, geofence_radius: 100,
      });

      closeCreateRoute();
      if (userSchoolId) await fetchRoutes(userSchoolId);
      Alert.alert('Route Created', `"${routeName.trim()}" is ready. Add more stops to build the path.`);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not create route.');
    } finally {
      setCreatingRoute(false);
    }
  };

  const closeCreateRoute = () => {
    setShowCreateRoute(false);
    setRouteName('');
    setRouteDirection('pickup');
    setRouteEndCoord(null);
  };

  // ── Add stop ──────────────────────────────────────────────────────────────

  const handleAddStop = async () => {
    if (!stopName.trim()) { Alert.alert('Error', 'Stop name is required.'); return; }
    if (!stopCoord)        { Alert.alert('Error', 'Tap the map to place the stop.'); return; }
    if (!selectedRouteId)  return;

    const radius = Math.max(10, Math.min(500, parseInt(stopRadius, 10) || 100));
    setAddingStop(true);
    try {
      const currentStops = stopsRef.current;
      const maxOrder = currentStops.reduce((m, s) => Math.max(m, s.order_number), 0);
      const lastStop = currentStops.find(s => s.order_number === maxOrder);
      if (lastStop) {
        await supabase.from('stops').update({ order_number: maxOrder + 1 }).eq('id', lastStop.id);
      }
      const { error } = await supabase.from('stops').insert({
        route_id: selectedRouteId, stop_name: stopName.trim(),
        latitude: stopCoord.lat, longitude: stopCoord.lng,
        order_number: maxOrder, is_school: false, geofence_radius: radius,
      });
      if (error) throw error;
      closeAddStop();
      await fetchStops(selectedRouteId);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not add stop.');
    } finally {
      setAddingStop(false);
    }
  };

  const closeAddStop = () => {
    setShowAddStop(false);
    setStopName('');
    setStopCoord(null);
    setStopRadius('100');
  };

  // ── Remove stop ───────────────────────────────────────────────────────────

  const handleRemoveStop = (stop: Stop) => {
    if (stop.is_school) { Alert.alert('Cannot remove', 'The school stop cannot be removed.'); return; }
    Alert.alert('Remove Stop?', `Remove "${stop.stop_name}" from this route?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        setRemovingStopId(stop.id);
        try {
          const { error } = await supabase.from('stops').delete().eq('id', stop.id);
          if (error) throw error;
          if (selectedRouteId) await fetchStops(selectedRouteId);
        } catch (err: any) { Alert.alert('Error', err.message); }
        finally { setRemovingStopId(null); }
      }},
    ]);
  };

  // ── Delete route ──────────────────────────────────────────────────────────

  const handleDeleteRoute = (routeId: string, name: string) => {
    Alert.alert('Delete Route?', `Delete "${name}" and all its stops? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        setDeletingRouteId(routeId);
        try {
          await supabase.from('stops').delete().eq('route_id', routeId);
          const { error } = await supabase.from('routes').delete().eq('id', routeId);
          if (error) throw error;
          if (selectedRouteId === routeId) { setSelectedRouteId(null); setStops([]); }
          if (userSchoolId) await fetchRoutes(userSchoolId);
        } catch (err: any) { Alert.alert('Error', err.message); }
        finally { setDeletingRouteId(null); }
      }},
    ]);
  };

  const schoolCoord: Coord = school ? { lat: school.latitude, lng: school.longitude } : NAIROBI;

  const polylineShape = stops.length >= 2 ? {
    type: 'Feature' as const,
    geometry: { type: 'LineString' as const, coordinates: stops.map(s => [s.longitude, s.latitude]) },
    properties: {},
  } : null;

  // ── Render ────────────────────────────────────────────────────────────────

  if (loading) {
    return <View style={tw`flex-1 items-center justify-center bg-gray-50`}><ActivityIndicator size="large" color="#2563eb" /></View>;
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
          <Text style={tw`text-3xl font-bold text-gray-900`}>Routes</Text>
          <Text style={tw`text-gray-500 text-base mt-1`}>Define paths and stops for trips</Text>
        </View>

        {/* School card */}
        <View style={tw`px-5 mb-5`}>
          {school?.latitude ? (
            <View style={[tw`bg-white rounded-2xl p-4`, styles.shadow]}>
              <View style={tw`flex-row items-center`}>
                <View style={tw`w-10 h-10 bg-blue-50 rounded-xl items-center justify-center mr-3`}>
                  <MaterialIcons name="school" size={20} color="#2563eb" />
                </View>
                <View style={tw`flex-1`}>
                  <Text style={tw`font-bold text-gray-900`}>{school.school_name}</Text>
                  <Text style={tw`text-xs text-gray-500 mt-0.5`}>
                    {school.latitude.toFixed(5)}, {school.longitude.toFixed(5)}
                  </Text>
                </View>
                <TouchableOpacity
                  style={tw`bg-blue-50 px-3 py-1.5 rounded-lg`}
                  onPress={() => setShowSetSchool(true)}
                >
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
            style={tw`${!school?.latitude ? 'bg-gray-300' : 'bg-blue-600'} rounded-xl py-3.5 flex-row items-center justify-center`}
            onPress={() => setShowCreateRoute(true)}
            disabled={!school?.latitude}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={tw`text-white font-bold ml-2 text-base`}>Create Route</Text>
          </TouchableOpacity>
          {!school?.latitude && (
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
              stops={selectedRouteId === route.id ? stops : []}
              expanded={selectedRouteId === route.id}
              deleting={deletingRouteId === route.id}
              removingStopId={removingStopId}
              polylineShape={selectedRouteId === route.id ? polylineShape : null}
              schoolCoord={schoolCoord}
              onToggle={() => selectRoute(route.id)}
              onDelete={() => handleDeleteRoute(route.id, route.name)}
              onAddStop={() => setShowAddStop(true)}
              onRemoveStop={handleRemoveStop}
            />
          ))}
        </View>
      </ScrollView>

      {/* ── MODAL: Set school location ── */}
      <Modal visible={showSetSchool} animationType="slide" onRequestClose={() => setShowSetSchool(false)}>
        <View style={tw`flex-1 bg-white`}>
          <View style={tw`flex-row items-center px-5 pt-14 pb-4 border-b border-gray-100`}>
            <TouchableOpacity onPress={() => setShowSetSchool(false)} style={tw`mr-3`}>
              <MaterialIcons name="close" size={24} color="#374151" />
            </TouchableOpacity>
            <Text style={tw`text-xl font-bold text-gray-900`}>Set School Location</Text>
          </View>
          <Text style={tw`px-5 pt-3 pb-2 text-sm text-gray-500`}>
            Search or tap the map to pin your school. This becomes stop #1 on every route.
          </Text>
          <View style={tw`flex-1 mx-4 mb-4 mt-2`}>
            <LocationPicker
              height={9999}
              initialCoord={school ? { lat: school.latitude, lng: school.longitude } : undefined}
              markerColor="#2563eb"
              placeholder="Search school name or address..."
              onLocationSelected={(coord) => setPendingSchoolCoord(coord)}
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
            <TouchableOpacity
              style={tw`${!pendingSchoolCoord || savingSchool ? 'bg-gray-300' : 'bg-blue-600'} rounded-xl py-3.5`}
              onPress={handleSaveSchoolLocation}
              disabled={!pendingSchoolCoord || savingSchool}
            >
              {savingSchool
                ? <ActivityIndicator color="#fff" />
                : <Text style={tw`text-white text-center font-bold text-base`}>Save School Location</Text>
              }
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: Create route ── */}
      <Modal visible={showCreateRoute} animationType="slide" onRequestClose={closeCreateRoute}>
        <View style={tw`flex-1 bg-white`}>
          <View style={tw`flex-row items-center px-5 pt-14 pb-4 border-b border-gray-100`}>
            <TouchableOpacity onPress={closeCreateRoute} style={tw`mr-3`}>
              <MaterialIcons name="close" size={24} color="#374151" />
            </TouchableOpacity>
            <Text style={tw`text-xl font-bold text-gray-900`}>Create Route</Text>
          </View>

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
            <View style={tw`flex-row gap-3 mb-5`}>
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

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Start: School</Text>
            <View style={tw`bg-green-50 border border-green-200 rounded-xl px-4 py-3 mb-5 flex-row items-center`}>
              <MaterialIcons name="check-circle" size={16} color="#059669" />
              <Text style={tw`ml-2 text-green-800 text-sm font-medium`}>
                {school?.school_name ?? 'School'} — auto set as stop #1
              </Text>
            </View>

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>End Point *</Text>
            <Text style={tw`text-xs text-gray-400 mb-2`}>Search or tap map to set the final destination</Text>
            <View style={tw`rounded-xl overflow-hidden mb-3`}>
              <LocationPicker
                height={260}
                initialCoord={schoolCoord}
                markerColor="#7c3aed"
                placeholder="Search end location..."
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
          </ScrollView>

          <View style={tw`px-5 pb-10 pt-3 border-t border-gray-100 flex-row gap-3`}>
            <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`} onPress={closeCreateRoute} disabled={creatingRoute}>
              <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 ${!routeName || !routeEndCoord || creatingRoute ? 'bg-gray-300' : 'bg-blue-600'} rounded-xl py-3.5`}
              onPress={handleCreateRoute}
              disabled={!routeName || !routeEndCoord || creatingRoute}
            >
              {creatingRoute ? <ActivityIndicator color="#fff" /> : <Text style={tw`text-white text-center font-bold`}>Create Route</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── MODAL: Add stop ── */}
      <Modal visible={showAddStop} animationType="slide" onRequestClose={closeAddStop}>
        <View style={tw`flex-1 bg-white`}>
          <View style={tw`flex-row items-center px-5 pt-14 pb-4 border-b border-gray-100`}>
            <TouchableOpacity onPress={closeAddStop} style={tw`mr-3`}>
              <MaterialIcons name="close" size={24} color="#374151" />
            </TouchableOpacity>
            <Text style={tw`text-xl font-bold text-gray-900`}>Add Stop</Text>
          </View>

          <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-4 pb-10`} keyboardShouldPersistTaps="handled">
            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Stop Name *</Text>
            <TextInput
              style={tw`border border-gray-200 rounded-xl px-4 py-3 mb-5 text-gray-900 bg-gray-50`}
              placeholder="e.g. Karen Crossroads"
              placeholderTextColor="#9ca3af"
              value={stopName}
              onChangeText={setStopName}
              autoCapitalize="words"
            />

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Location *</Text>
            <View style={tw`rounded-xl overflow-hidden mb-3`}>
              <LocationPicker
                height={300}
                initialCoord={schoolCoord}
                markerColor="#059669"
                geofenceRadius={parseInt(stopRadius, 10) || 100}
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

            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Geofence Radius (metres)</Text>
            <TextInput
              style={tw`border border-gray-200 rounded-xl px-4 py-3 mb-1 text-gray-900 bg-gray-50`}
              placeholder="100"
              placeholderTextColor="#9ca3af"
              value={stopRadius}
              onChangeText={v => setStopRadius(v.replace(/[^0-9]/g, ''))}
              keyboardType="numeric"
            />
            <Text style={tw`text-xs text-gray-400 mb-5`}>
              Bus triggers arrival when within {stopRadius || '100'}m of this stop
            </Text>
          </ScrollView>

          <View style={tw`px-5 pb-10 pt-3 border-t border-gray-100 flex-row gap-3`}>
            <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`} onPress={closeAddStop} disabled={addingStop}>
              <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 ${!stopName || !stopCoord || addingStop ? 'bg-gray-300' : 'bg-green-600'} rounded-xl py-3.5`}
              onPress={handleAddStop}
              disabled={!stopName || !stopCoord || addingStop}
            >
              {addingStop ? <ActivityIndicator color="#fff" /> : <Text style={tw`text-white text-center font-bold`}>Add Stop</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── RouteCard ─────────────────────────────────────────────────────────────────

function RouteCard({
  route, stops, expanded, deleting, removingStopId,
  polylineShape, schoolCoord,
  onToggle, onDelete, onAddStop, onRemoveStop,
}: {
  route: Route; stops: Stop[]; expanded: boolean; deleting: boolean;
  removingStopId: string | null; polylineShape: any; schoolCoord: Coord;
  onToggle: () => void; onDelete: () => void; onAddStop: () => void;
  onRemoveStop: (s: Stop) => void;
}) {
  const cfg = STATUS_CONFIG[route.status] ?? STATUS_CONFIG['draft'];
  const dir = DIRECTION_CONFIG[route.direction] ?? DIRECTION_CONFIG['pickup'];

  return (
    <View style={[tw`bg-white rounded-2xl mb-4 overflow-hidden`, styles.shadow]}>
      <TouchableOpacity style={tw`flex-row items-center px-4 py-3.5`} onPress={onToggle} activeOpacity={0.7}>
        <View style={[tw`w-9 h-9 rounded-xl items-center justify-center mr-3`, { backgroundColor: dir.color + '18' }]}>
          <MaterialCommunityIcons name={dir.icon as any} size={20} color={dir.color} />
        </View>
        <View style={tw`flex-1`}>
          <Text style={tw`font-bold text-gray-900 text-base`}>{route.name}</Text>
          <Text style={tw`text-xs text-gray-500 mt-0.5`}>{dir.label}</Text>
        </View>
        <View style={[tw`px-2.5 py-1 rounded-full mr-2`, { backgroundColor: cfg.bg }]}>
          <Text style={[tw`text-xs font-semibold`, { color: cfg.color }]}>{cfg.label}</Text>
        </View>
        {deleting
          ? <ActivityIndicator size="small" color="#ef4444" />
          : <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={22} color="#9ca3af" />
        }
      </TouchableOpacity>

      {expanded && (
        <View style={tw`border-t border-gray-100`}>
          {stops.length >= 2 && (
            <View style={tw`mx-4 mt-3 rounded-xl overflow-hidden`}>
              <MapView
                style={{ height: 180 }}
                styleURL={Mapbox.StyleURL.Street}
                pitchEnabled={false} rotateEnabled={false}
                scrollEnabled={false} zoomEnabled={false}
                attributionEnabled={false} logoEnabled={false}
              >
                <Camera centerCoordinate={[schoolCoord.lng, schoolCoord.lat]} zoomLevel={11} />
                {polylineShape && (
                  <ShapeSource id={`route-line-${route.id}`} shape={polylineShape}>
                    <LineLayer
                      id={`line-${route.id}`}
                      style={{ lineColor: dir.color, lineWidth: 3, lineOpacity: 0.85, lineCap: 'round', lineJoin: 'round' }}
                    />
                  </ShapeSource>
                )}
                {stops.map((s, i) => (
                  <PointAnnotation key={s.id} id={`stop-${s.id}`} coordinate={[s.longitude, s.latitude]}>
                    <View style={[
                      styles.stopMarker,
                      { backgroundColor: s.is_school ? '#2563eb' : i === stops.length - 1 ? '#dc2626' : '#059669' },
                    ]}>
                      <Text style={styles.stopMarkerText}>{s.order_number}</Text>
                    </View>
                  </PointAnnotation>
                ))}
              </MapView>
            </View>
          )}

          <View style={tw`px-4 pt-3`}>
            <View style={tw`flex-row items-center justify-between mb-2`}>
              <Text style={tw`text-sm font-bold text-gray-700`}>Stops ({stops.length})</Text>
              <TouchableOpacity
                style={tw`flex-row items-center bg-green-50 px-3 py-1.5 rounded-lg`}
                onPress={onAddStop}
              >
                <MaterialCommunityIcons name="plus" size={14} color="#059669" />
                <Text style={tw`text-green-700 text-xs font-semibold ml-1`}>Add Stop</Text>
              </TouchableOpacity>
            </View>

            {stops.length === 0
              ? <Text style={tw`text-gray-400 text-sm text-center py-3`}>No stops yet</Text>
              : stops.map((s, i) => (
                <View key={s.id} style={tw`flex-row items-center py-2.5 border-b border-gray-50`}>
                  <View style={[
                    tw`w-7 h-7 rounded-full items-center justify-center mr-3`,
                    { backgroundColor: s.is_school ? '#dbeafe' : i === stops.length - 1 ? '#fee2e2' : '#dcfce7' },
                  ]}>
                    <Text style={[
                      tw`text-xs font-bold`,
                      { color: s.is_school ? '#1d4ed8' : i === stops.length - 1 ? '#dc2626' : '#059669' },
                    ]}>{s.order_number}</Text>
                  </View>
                  <View style={tw`flex-1`}>
                    <Text style={tw`text-sm font-semibold text-gray-900`}>{s.stop_name}</Text>
                    <Text style={tw`text-xs text-gray-400`}>
                      {s.geofence_radius}m · {s.latitude.toFixed(4)}, {s.longitude.toFixed(4)}
                    </Text>
                  </View>
                  {!s.is_school && (
                    removingStopId === s.id
                      ? <ActivityIndicator size="small" color="#ef4444" />
                      : <TouchableOpacity onPress={() => onRemoveStop(s)} style={tw`p-1`}>
                          <MaterialIcons name="delete-outline" size={18} color="#ef4444" />
                        </TouchableOpacity>
                  )}
                </View>
              ))
            }
          </View>

          <TouchableOpacity
            style={tw`mx-4 mt-3 mb-4 flex-row items-center justify-center py-2.5 border border-red-200 rounded-xl bg-red-50`}
            onPress={onDelete}
          >
            <MaterialIcons name="delete-outline" size={16} color="#ef4444" />
            <Text style={tw`text-red-500 text-sm font-semibold ml-1.5`}>Delete Route</Text>
          </TouchableOpacity>
        </View>
      )}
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
  stopMarker: {
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#fff',
  },
  stopMarkerText: { color: '#fff', fontSize: 10, fontWeight: '700' },
});
