/**
 * Geo-Fencing — view and tune the arrival geofence of every stop on a route.
 *
 * The GPS engine marks a bus as "arrived" when it enters a stop's circle, so
 * circles on the same route must not overlap (the bus would trigger the wrong
 * stop). This screen shows every circle, highlights overlaps live while you
 * edit, and saves through update_stop() (which re-checks on the server and
 * refuses changes that would break an active route).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import tw from 'twrnc';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import GeofenceMap from '../../../components/transport/GeofenceMap';
import { FENCE_COLORS } from '../../../components/transport/GeofenceMap.types';
import { Fence, distanceM, findOverlaps, maxRadiusFor } from '../../../utils/geo';
import { boundsOf } from '../../../utils/routePath';

// ── Types ─────────────────────────────────────────────────────────────────────

interface RouteRow {
  id: string;
  name: string;
  direction: 'pickup' | 'dropoff';
  status: 'draft' | 'active' | 'archived';
}

interface Stop {
  id: string;
  stop_name: string;
  order_number: number;
  geofence_radius: number;
  latitude: number;
  longitude: number;
  is_school: boolean;
}

/** Unsaved edit of the selected stop. */
interface Draft { stopId: string; radius: number; latitude: number; longitude: number; }

const MIN_R = 10;
const MAX_R = 500;
const RADIUS_PRESETS = [50, 75, 100, 150, 200, 300];
const clampR = (r: number) => Math.max(MIN_R, Math.min(MAX_R, Math.round(r)));

const STATUS_DOT: Record<RouteRow['status'], string> = {
  draft: '#d97706', active: '#059669', archived: '#9ca3af',
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function GeoFencingTab() {
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [stops, setStops] = useState<Stop[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [moving, setMoving] = useState(false);
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');

  const [loading, setLoading] = useState(true);
  const [stopsLoading, setStopsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const stopsRequest = useRef(0);

  // ── Data ────────────────────────────────────────────────────────────────────

  const loadRoutes = useCallback(async () => {
    setLoadError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You are signed out. Sign in again to manage geofences.');
      const sid = await getCurrentUserSchoolId({ adm_no: null, tsc_number: user.user_metadata?.tsc_number });
      setSchoolId(sid);
      if (!sid) return;
      const { data, error } = await supabase
        .from('routes').select('id, name, direction, status')
        .eq('school_id', sid).neq('status', 'archived').order('name');
      if (error) throw new Error(error.message);
      const list: RouteRow[] = data ?? [];
      setRoutes(list);
      setRouteId(prev =>
        prev && list.some(r => r.id === prev) ? prev
          : (list.find(r => r.status === 'active') ?? list[0])?.id ?? null);
    } catch (err: any) {
      setLoadError(err.message ?? 'Could not load routes.');
    }
  }, []);

  const loadStops = useCallback(async (rid: string) => {
    const req = ++stopsRequest.current;
    setStopsLoading(true);
    try {
      const { data, error } = await supabase
        .from('stops')
        .select('id, stop_name, order_number, geofence_radius, latitude, longitude, is_school')
        .eq('route_id', rid)
        .order('order_number');
      if (error) throw new Error(error.message);
      if (req !== stopsRequest.current) return;
      setStops((data ?? []).filter(s => s.latitude != null && s.longitude != null));
    } catch (err: any) {
      if (req === stopsRequest.current) Alert.alert('Error', err.message);
    } finally {
      if (req === stopsRequest.current) setStopsLoading(false);
    }
  }, []);

  useEffect(() => { loadRoutes().finally(() => setLoading(false)); }, [loadRoutes]);

  useEffect(() => {
    setSelectedId(null);
    setDraft(null);
    setMoving(false);
    setStops([]);
    if (routeId) loadStops(routeId);
  }, [routeId, loadStops]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadRoutes();
    if (routeId) await loadStops(routeId);
    setRefreshing(false);
  };

  // ── Derived ─────────────────────────────────────────────────────────────────

  const route = routes.find(r => r.id === routeId) ?? null;

  /** Saved stops with the unsaved draft applied (what the map shows). */
  const fences: Fence[] = useMemo(() => stops.map(s => {
    const d = draft?.stopId === s.id ? draft : null;
    return {
      id: s.id,
      name: s.stop_name,
      latitude: d?.latitude ?? s.latitude,
      longitude: d?.longitude ?? s.longitude,
      radius: d?.radius ?? s.geofence_radius,
    };
  }), [stops, draft]);

  const overlaps = useMemo(() => findOverlaps(fences), [fences]);
  const conflictIds = useMemo(
    () => new Set(overlaps.flatMap(o => [o.a.id, o.b.id])), [overlaps]);

  // Fit to the saved stops (not the draft) so editing doesn't move the camera.
  const bounds = useMemo(() => boundsOf(stops.map(s => [s.longitude, s.latitude])), [stops]);

  const selectedStop = stops.find(s => s.id === selectedId) ?? null;
  const selectedFence = fences.find(f => f.id === selectedId) ?? null;
  const dirty = !!draft && !!selectedStop && (
    draft.radius !== selectedStop.geofence_radius ||
    draft.latitude !== selectedStop.latitude ||
    draft.longitude !== selectedStop.longitude);
  const maxRadius = selectedFence ? maxRadiusFor(selectedFence, fences) : Infinity;

  // ── Editing ─────────────────────────────────────────────────────────────────

  /** Runs `fn`, asking first if there are unsaved changes. */
  const guardUnsaved = (fn: () => void) => {
    if (!dirty) return fn();
    Alert.alert('Discard changes?', `Your changes to "${selectedStop?.stop_name}" are not saved.`, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: fn },
    ]);
  };

  const selectStop = (id: string) => guardUnsaved(() => {
    const s = stops.find(x => x.id === id);
    if (!s) return;
    setSelectedId(id);
    setMoving(false);
    setDraft({ stopId: id, radius: s.geofence_radius, latitude: s.latitude, longitude: s.longitude });
    setLatText(s.latitude.toFixed(6));
    setLngText(s.longitude.toFixed(6));
  });

  const setRadius = (r: number) => draft && setDraft({ ...draft, radius: clampR(r) });

  const setPosition = (lat: number, lng: number) => {
    if (!draft) return;
    setDraft({ ...draft, latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) });
    setLatText(lat.toFixed(6));
    setLngText(lng.toFixed(6));
  };

  const applyTypedPosition = () => {
    const lat = parseFloat(latText);
    const lng = parseFloat(lngText);
    if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      Alert.alert('Invalid coordinates', 'Latitude must be −90…90 and longitude −180…180.');
      return;
    }
    setPosition(lat, lng);
  };

  const reset = () => {
    if (!selectedStop) return;
    setMoving(false);
    setDraft({ stopId: selectedStop.id, radius: selectedStop.geofence_radius, latitude: selectedStop.latitude, longitude: selectedStop.longitude });
    setLatText(selectedStop.latitude.toFixed(6));
    setLngText(selectedStop.longitude.toFixed(6));
  };

  const save = async () => {
    if (!draft || !selectedStop || !routeId) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('update_stop', {
        p_stop_id: selectedStop.id,
        p_name: selectedStop.stop_name,
        p_lat: draft.latitude,
        p_lng: draft.longitude,
        p_radius: draft.radius,
      });
      if (error) throw new Error(error.message);
      setMoving(false);
      await loadStops(routeId);
      // Keep the stop selected with its saved values.
      setDraft({ ...draft });
    } catch (err: any) {
      Alert.alert('Could not save', err.message);
    } finally {
      setSaving(false);
    }
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  if (loading) {
    return <View style={tw`flex-1 items-center justify-center bg-gray-50`}><ActivityIndicator size="large" color="#2563eb" /></View>;
  }

  if (loadError || !schoolId) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50 px-8`}>
        <MaterialIcons name={loadError ? 'error-outline' : 'school'} size={48} color="#9ca3af" />
        <Text style={tw`text-gray-700 font-semibold mt-3 text-center`}>
          {loadError ?? 'Your account is not linked to a school, so geofences cannot be managed.'}
        </Text>
        <TouchableOpacity
          style={tw`mt-4 bg-blue-600 px-5 py-2.5 rounded-xl`}
          onPress={() => { setLoading(true); loadRoutes().finally(() => setLoading(false)); }}
        >
          <Text style={tw`text-white font-semibold`}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <ScrollView
      style={tw`flex-1 bg-gray-50`}
      contentContainerStyle={tw`pb-12`}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      keyboardShouldPersistTaps="handled"
    >
      <View style={tw`px-5 pt-12 pb-3`}>
        <Text style={tw`text-3xl font-bold text-gray-900`}>Geofences</Text>
        <Text style={tw`text-gray-500 text-sm mt-1`}>
          A bus "arrives" when it enters a stop's circle. Circles on a route must not overlap.
        </Text>
      </View>

      {routes.length === 0 ? (
        <View style={[tw`mx-5 bg-white rounded-2xl p-8 items-center`, styles.shadow]}>
          <MaterialCommunityIcons name="map-marker-radius-outline" size={48} color="#d1d5db" />
          <Text style={tw`text-gray-500 font-semibold mt-3`}>No routes yet</Text>
          <Text style={tw`text-gray-400 text-sm text-center mt-1`}>Create a route in Route Management to set up its geofences.</Text>
        </View>
      ) : (
        <>
          {/* Route picker */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={tw`px-5 gap-2`} style={tw`mb-4`}>
            {routes.map(r => {
              const sel = r.id === routeId;
              return (
                <TouchableOpacity
                  key={r.id}
                  style={[tw`flex-row items-center px-4 py-2.5 rounded-xl ${sel ? 'bg-blue-600' : 'bg-white'}`, styles.shadow]}
                  onPress={() => guardUnsaved(() => setRouteId(r.id))}
                >
                  <View style={[tw`w-2 h-2 rounded-full mr-2`, { backgroundColor: STATUS_DOT[r.status] }]} />
                  <Text style={tw`text-sm font-semibold ${sel ? 'text-white' : 'text-gray-700'}`}>{r.name}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Map */}
          <View style={[tw`mx-5 rounded-2xl overflow-hidden bg-white`, styles.shadow]}>
            {stopsLoading && stops.length === 0 ? (
              <View style={tw`h-80 items-center justify-center`}><ActivityIndicator color="#2563eb" /></View>
            ) : (
              <GeofenceMap
                stops={fences.map(f => {
                  const s = stops.find(x => x.id === f.id)!;
                  return { ...f, order_number: s.order_number, is_school: s.is_school };
                })}
                selectedId={selectedId}
                conflictIds={conflictIds}
                bounds={bounds}
                onSelectStop={id => { if (!moving) selectStop(id); }}
                onMapPress={moving ? (lat, lng) => setPosition(lat, lng) : undefined}
              />
            )}
            <View style={tw`flex-row flex-wrap px-4 py-2.5 gap-x-4 gap-y-1 border-t border-gray-100`}>
              <Legend color={FENCE_COLORS.school} label="School" />
              <Legend color={FENCE_COLORS.normal} label="Stop" />
              <Legend color={FENCE_COLORS.selected} label="Selected" />
              <Legend color={FENCE_COLORS.conflict} label="Overlapping" />
            </View>
          </View>

          {/* Overlaps */}
          <View style={tw`mx-5 mt-4`}>
            {overlaps.length === 0 ? (
              stops.length > 0 && (
                <View style={tw`flex-row items-center bg-green-50 border border-green-200 rounded-xl px-4 py-3`}>
                  <MaterialIcons name="check-circle" size={18} color="#059669" />
                  <Text style={tw`ml-2 text-green-800 text-sm flex-1`}>No overlapping geofences on this route.</Text>
                </View>
              )
            ) : (
              <View style={tw`bg-red-50 border border-red-200 rounded-xl p-4`}>
                <View style={tw`flex-row items-center mb-2`}>
                  <MaterialIcons name="warning" size={18} color="#dc2626" />
                  <Text style={tw`ml-2 text-red-800 font-bold flex-1`}>
                    {overlaps.length} overlap{overlaps.length > 1 ? 's' : ''}
                    {route?.status === 'active' ? ' — saving is blocked until fixed' : ' — fix before activating'}
                  </Text>
                </View>
                {overlaps.map(o => {
                  const tooClose = o.distance < 2 * MIN_R + 1;
                  return (
                    <TouchableOpacity key={`${o.a.id}-${o.b.id}`} style={tw`py-1.5`} onPress={() => selectStop(o.a.id)}>
                      <Text style={tw`text-red-800 text-xs`}>
                        <Text style={tw`font-semibold`}>{o.a.name}</Text> and <Text style={tw`font-semibold`}>{o.b.name}</Text>
                        {` are ${Math.round(o.distance)} m apart but their circles total ${o.a.radius + o.b.radius} m.`}
                      </Text>
                      <Text style={tw`text-red-600 text-xs`}>
                        {tooClose
                          ? 'Too close for any geofence — move one stop or merge them.'
                          : `Shrink them by ${Math.ceil(o.overlapBy) + 1} m in total. Tap to edit.`}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>

          {/* Editor for the selected stop */}
          {selectedStop && draft && (
            <View style={[tw`mx-5 mt-4 bg-white rounded-2xl p-4`, styles.shadow]}>
              <View style={tw`flex-row items-center mb-3`}>
                <View style={[tw`w-8 h-8 rounded-full items-center justify-center mr-3`, { backgroundColor: FENCE_COLORS.selected }]}>
                  <Text style={tw`text-white text-xs font-bold`}>{selectedStop.is_school ? 'S' : selectedStop.order_number}</Text>
                </View>
                <View style={tw`flex-1`}>
                  <Text style={tw`font-bold text-gray-900`}>{selectedStop.stop_name}</Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    {selectedStop.is_school ? 'School stop — moves with the school location' : `Stop ${selectedStop.order_number}`}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => guardUnsaved(() => { setSelectedId(null); setDraft(null); setMoving(false); })}>
                  <MaterialIcons name="close" size={22} color="#9ca3af" />
                </TouchableOpacity>
              </View>

              {/* Radius */}
              <Text style={tw`text-xs font-semibold text-gray-500 mb-2`}>GEOFENCE RADIUS</Text>
              <View style={tw`flex-row items-center`}>
                <TouchableOpacity style={tw`w-11 h-11 rounded-xl bg-gray-100 items-center justify-center`} onPress={() => setRadius(draft.radius - 10)}>
                  <Text style={tw`font-bold text-gray-700`}>−10</Text>
                </TouchableOpacity>
                <View style={tw`flex-1 items-center`}>
                  <Text style={tw`text-3xl font-bold ${conflictIds.has(selectedStop.id) ? 'text-red-600' : 'text-gray-900'}`}>{draft.radius} m</Text>
                </View>
                <TouchableOpacity style={tw`w-11 h-11 rounded-xl bg-gray-100 items-center justify-center`} onPress={() => setRadius(draft.radius + 10)}>
                  <Text style={tw`font-bold text-gray-700`}>+10</Text>
                </TouchableOpacity>
              </View>
              <View style={tw`flex-row flex-wrap gap-2 mt-3`}>
                {RADIUS_PRESETS.map(r => {
                  const sel = draft.radius === r;
                  const over = r > maxRadius;
                  return (
                    <TouchableOpacity
                      key={r}
                      style={tw`px-3 py-1.5 rounded-lg ${sel ? 'bg-purple-600' : over ? 'bg-red-50' : 'bg-gray-100'}`}
                      onPress={() => setRadius(r)}
                    >
                      <Text style={tw`text-xs font-semibold ${sel ? 'text-white' : over ? 'text-red-500' : 'text-gray-600'}`}>{r} m</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {Number.isFinite(maxRadius) && (
                maxRadius >= MIN_R ? (
                  <View style={tw`flex-row items-center justify-between mt-3 bg-gray-50 rounded-lg px-3 py-2`}>
                    <Text style={tw`text-xs text-gray-600 flex-1`}>
                      Largest radius without overlapping a neighbour: {Math.min(maxRadius, MAX_R)} m
                    </Text>
                    {draft.radius > maxRadius && (
                      <TouchableOpacity onPress={() => setRadius(Math.min(maxRadius, MAX_R))}>
                        <Text style={tw`text-xs font-bold text-purple-700`}>Use it</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  <Text style={tw`text-xs text-red-600 mt-3`}>
                    A neighbouring stop is too close for even a {MIN_R} m geofence. Move this stop or shrink the neighbour.
                  </Text>
                )
              )}

              {/* Position */}
              {!selectedStop.is_school && (
                <>
                  <Text style={tw`text-xs font-semibold text-gray-500 mt-5 mb-2`}>POSITION</Text>
                  {Platform.OS !== 'web' && (
                    <TouchableOpacity
                      style={tw`flex-row items-center justify-center py-2.5 rounded-xl mb-2 ${moving ? 'bg-purple-600' : 'bg-purple-50'}`}
                      onPress={() => setMoving(m => !m)}
                    >
                      <MaterialIcons name={moving ? 'check' : 'open-with'} size={16} color={moving ? '#fff' : '#7c3aed'} />
                      <Text style={tw`ml-1.5 text-sm font-semibold ${moving ? 'text-white' : 'text-purple-700'}`}>
                        {moving ? 'Done moving' : 'Move on map'}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <View style={tw`flex-row gap-2`}>
                    <TextInput
                      style={tw`flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 bg-gray-50`}
                      value={latText}
                      onChangeText={setLatText}
                      onBlur={applyTypedPosition}
                      keyboardType="numbers-and-punctuation"
                      placeholder="Latitude"
                    />
                    <TextInput
                      style={tw`flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 bg-gray-50`}
                      value={lngText}
                      onChangeText={setLngText}
                      onBlur={applyTypedPosition}
                      keyboardType="numbers-and-punctuation"
                      placeholder="Longitude"
                    />
                  </View>
                  {(draft.latitude !== selectedStop.latitude || draft.longitude !== selectedStop.longitude) && (
                    <Text style={tw`text-xs text-purple-700 mt-1`}>
                      Moved {Math.round(distanceM(selectedStop.latitude, selectedStop.longitude, draft.latitude, draft.longitude))} m
                    </Text>
                  )}
                </>
              )}

              {/* Actions */}
              <View style={tw`flex-row gap-3 mt-5`}>
                <TouchableOpacity
                  style={tw`flex-1 rounded-xl py-3 ${dirty ? 'bg-gray-100' : 'bg-gray-50'}`}
                  onPress={reset}
                  disabled={!dirty || saving}
                >
                  <Text style={tw`text-center font-semibold ${dirty ? 'text-gray-700' : 'text-gray-300'}`}>Reset</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={tw`flex-1 rounded-xl py-3 ${dirty && !saving ? 'bg-blue-600' : 'bg-gray-300'}`}
                  onPress={save}
                  disabled={!dirty || saving}
                >
                  {saving ? <ActivityIndicator color="#fff" /> : <Text style={tw`text-center font-bold text-white`}>Save</Text>}
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Stop list */}
          <View style={tw`mx-5 mt-4`}>
            <Text style={tw`text-base font-bold text-gray-900 mb-2`}>Stops ({stops.length})</Text>
            {stops.length === 0 && !stopsLoading && (
              <Text style={tw`text-gray-400 text-sm`}>This route has no stops yet. Add them in Route Management.</Text>
            )}
            {stops.map(s => {
              const f = fences.find(x => x.id === s.id)!;
              const conflict = conflictIds.has(s.id);
              const sel = s.id === selectedId;
              return (
                <TouchableOpacity
                  key={s.id}
                  style={[tw`flex-row items-center bg-white rounded-xl px-4 py-3 mb-2 ${sel ? 'border-2 border-purple-500' : ''}`, styles.shadow]}
                  onPress={() => selectStop(s.id)}
                >
                  <View style={[tw`w-7 h-7 rounded-full items-center justify-center mr-3`,
                    { backgroundColor: conflict ? FENCE_COLORS.conflict : s.is_school ? FENCE_COLORS.school : FENCE_COLORS.normal }]}>
                    <Text style={tw`text-white text-xs font-bold`}>{s.is_school ? 'S' : s.order_number}</Text>
                  </View>
                  <View style={tw`flex-1`}>
                    <Text style={tw`text-sm font-semibold text-gray-900`}>{s.stop_name}</Text>
                    <Text style={tw`text-xs ${conflict ? 'text-red-500' : 'text-gray-400'}`}>
                      {f.radius} m radius{conflict ? ' · overlaps a neighbour' : ''}
                    </Text>
                  </View>
                  <MaterialIcons name="chevron-right" size={20} color="#d1d5db" />
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      )}
    </ScrollView>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={tw`flex-row items-center`}>
      <View style={[tw`w-3 h-3 rounded-full mr-1.5`, { backgroundColor: color + '33', borderWidth: 1.5, borderColor: color }]} />
      <Text style={tw`text-xs text-gray-500`}>{label}</Text>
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
