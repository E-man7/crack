// Transport staff: review pickup / drop-off locations sent by students and
// parents (stop_requests, migration …0008).
//
// For each pending request staff pick a route, then either attach the student
// to an existing stop (good when a neighbour already uses one) or add the
// location as a new stop. The new stop's position defaults to the cheapest
// insertion point — the place in the route where it adds the least distance.
// approve_stop_request / reject_stop_request do the work on the server and
// notify the family.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import tw from 'twrnc';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';

type Kind = 'pickup' | 'dropoff';

interface StopRequest {
  id: string;
  adm_no: string;
  kind: Kind;
  point_name: string;
  latitude: number;
  longitude: number;
  status: 'pending' | 'approved' | 'rejected' | 'superseded';
  requested_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  route_id: string | null;
  stop_id: string | null;
  students: { name: string | null; class: string | null } | null;
}

interface RouteRow { id: string; name: string; direction: 'pickup' | 'dropoff'; status: string }
interface StopRow {
  id: string; route_id: string; stop_name: string; order_number: number;
  is_school: boolean; latitude: number | null; longitude: number | null;
}

const NEAR_STOP_M = 300; // closer than this → suggest reusing the existing stop

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const fmtDist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const pt = (s: StopRow) => ({ lat: s.latitude as number, lng: s.longitude as number });
const hasCoord = (s: StopRow) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude);

/**
 * Best index (0..n among non-school stops) for a new point, mirroring
 * add_stop's p_index: pickup routes end at the school, drop-off routes start there.
 */
function cheapestInsertion(route: RouteRow, stops: StopRow[], p: { lat: number; lng: number }) {
  const regular = stops.filter(s => !s.is_school && hasCoord(s)).sort((a, b) => a.order_number - b.order_number);
  const school = stops.find(s => s.is_school && hasCoord(s));
  let best = { index: regular.length, added: Infinity, after: null as string | null, before: null as string | null };
  for (let i = 0; i <= regular.length; i++) {
    let prev = regular[i - 1] ?? null;
    let next = regular[i] ?? null;
    if (route.direction === 'pickup' && !next && school) next = school;
    if (route.direction === 'dropoff' && !prev && school) prev = school;
    let added: number;
    if (prev && next) added = distanceM(pt(prev), p) + distanceM(p, pt(next)) - distanceM(pt(prev), pt(next));
    else if (prev) added = distanceM(pt(prev), p);
    else if (next) added = distanceM(p, pt(next));
    else added = 0;
    if (added < best.added) best = { index: i, added, after: prev?.stop_name ?? null, before: next?.stop_name ?? null };
  }
  return best;
}

const StopRequestsTab = () => {
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [requests, setRequests] = useState<StopRequest[]>([]);
  const [history, setHistory] = useState<StopRequest[]>([]);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [stops, setStops] = useState<StopRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Per-request choices
  const [routeChoice, setRouteChoice] = useState<Record<string, string>>({});
  const [stopChoice, setStopChoice] = useState<Record<string, string | 'new'>>({});
  const [stopName, setStopName] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<Record<string, string | undefined>>({});

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You are signed out. Sign in again to review stop requests.');
      const sid = await getCurrentUserSchoolId({ adm_no: null, tsc_number: user.user_metadata?.tsc_number });
      setSchoolId(sid);
      if (!sid) return;

      const select = 'id, adm_no, kind, point_name, latitude, longitude, status, requested_at, reviewed_at, '
        + 'review_note, route_id, stop_id, students(name, class)';
      const [pendingRes, historyRes, routesRes] = await Promise.all([
        supabase.from('stop_requests').select(select).eq('school_id', sid).eq('status', 'pending')
          .order('requested_at', { ascending: true }),
        supabase.from('stop_requests').select(select).eq('school_id', sid).in('status', ['approved', 'rejected'])
          .order('reviewed_at', { ascending: false }).limit(15),
        supabase.from('routes').select('id, name, direction, status').eq('school_id', sid).neq('status', 'archived')
          .order('name'),
      ]);
      if (pendingRes.error) throw pendingRes.error;
      if (historyRes.error) throw historyRes.error;
      if (routesRes.error) throw routesRes.error;

      const routeRows = (routesRes.data ?? []) as RouteRow[];
      let stopRows: StopRow[] = [];
      if (routeRows.length) {
        const { data, error } = await supabase
          .from('stops')
          .select('id, route_id, stop_name, order_number, is_school, latitude, longitude')
          .in('route_id', routeRows.map(r => r.id))
          .order('order_number');
        if (error) throw error;
        stopRows = (data ?? []) as StopRow[];
      }

      setRequests((pendingRes.data ?? []) as any);
      setHistory((historyRes.data ?? []) as any);
      setRoutes(routeRows);
      setStops(stopRows);
    } catch (err: any) {
      setLoadError(err?.code === '42P01' || err?.code === 'PGRST205'
        ? 'Stop requests are not set up yet (database migration …0008 has not been applied).'
        : err?.message ?? 'Could not load stop requests.');
    }
  }, []);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const stopsByRoute = useMemo(() => {
    const map: Record<string, StopRow[]> = {};
    stops.forEach(s => { (map[s.route_id] ??= []).push(s); });
    return map;
  }, [stops]);

  /** Route suggestion: matching direction first, then the one with the nearest stop. */
  const suggestRoute = (req: StopRequest) => {
    const p = { lat: req.latitude, lng: req.longitude };
    const scored = routes.map(r => {
      const near = (stopsByRoute[r.id] ?? []).filter(s => !s.is_school && hasCoord(s))
        .reduce((min, s) => Math.min(min, distanceM(p, pt(s))), Infinity);
      return { r, near, match: r.direction === req.kind ? 0 : 1 };
    });
    scored.sort((a, b) => a.match - b.match || a.near - b.near);
    return scored[0]?.r.id ?? null;
  };

  const approve = async (req: StopRequest, routeId: string, choice: string | 'new', insertIndex: number) => {
    setBusy(req.id);
    setActionError(e => ({ ...e, [req.id]: undefined }));
    const { error } = await supabase.rpc('approve_stop_request', {
      p_request_id: req.id,
      p_route_id: routeId,
      p_stop_id: choice === 'new' ? null : choice,
      p_position: choice === 'new' ? insertIndex : null,
      p_stop_name: choice === 'new' ? (stopName[req.id] ?? req.point_name) : null,
    });
    setBusy(null);
    if (error) {
      setActionError(e => ({ ...e, [req.id]: error.message }));
      return;
    }
    await load();
  };

  const reject = async (req: StopRequest) => {
    const reason = (rejecting[req.id] ?? '').trim();
    if (!reason) {
      setActionError(e => ({ ...e, [req.id]: 'Give a reason so the family knows what to change.' }));
      return;
    }
    setBusy(req.id);
    const { error } = await supabase.rpc('reject_stop_request', { p_request_id: req.id, p_reason: reason });
    setBusy(null);
    if (error) {
      setActionError(e => ({ ...e, [req.id]: error.message }));
      return;
    }
    setRejecting(r => ({ ...r, [req.id]: undefined }));
    await load();
  };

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
        <MaterialCommunityIcons name="map-marker-alert" size={44} color="#9ca3af" />
        <Text style={tw`text-gray-700 font-semibold mt-3 text-center`}>
          {loadError ?? 'Your account is not linked to a school.'}
        </Text>
        <TouchableOpacity style={tw`mt-4 bg-blue-600 px-5 py-2.5 rounded-xl`} onPress={onRefresh}>
          <Text style={tw`text-white font-semibold`}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const renderRequest = (req: StopRequest) => {
    const p = { lat: req.latitude, lng: req.longitude };
    const routeId = routeChoice[req.id] ?? suggestRoute(req);
    const route = routes.find(r => r.id === routeId) ?? null;
    const routeStops = route ? (stopsByRoute[route.id] ?? []) : [];
    const candidates = routeStops
      .filter(s => !s.is_school && hasCoord(s))
      .map(s => ({ s, d: distanceM(p, pt(s)) }))
      .sort((a, b) => a.d - b.d);
    const defaultChoice = candidates[0] && candidates[0].d <= NEAR_STOP_M ? candidates[0].s.id : 'new';
    const choice = stopChoice[req.id] ?? defaultChoice;
    const insertion = route ? cheapestInsertion(route, routeStops, p) : null;
    const isBusy = busy === req.id;
    const isRejecting = rejecting[req.id] !== undefined;

    return (
      <View key={req.id} style={[tw`bg-white rounded-2xl p-4 mb-4`, styles.shadow]}>
        {/* Who and where */}
        <View style={tw`flex-row items-start`}>
          <View style={tw`w-10 h-10 rounded-xl items-center justify-center mr-3 ${req.kind === 'pickup' ? 'bg-blue-50' : 'bg-amber-50'}`}>
            <MaterialCommunityIcons
              name={req.kind === 'pickup' ? 'home-export-outline' : 'home-import-outline'}
              size={22}
              color={req.kind === 'pickup' ? '#2563eb' : '#d97706'}
            />
          </View>
          <View style={tw`flex-1`}>
            <Text style={tw`font-bold text-gray-900`}>
              {req.students?.name ?? req.adm_no}
              <Text style={tw`font-normal text-gray-500`}>
                {req.students?.class ? ` · ${req.students.class}` : ''} · ADM {req.adm_no}
              </Text>
            </Text>
            <Text style={tw`text-xs font-bold mt-0.5 ${req.kind === 'pickup' ? 'text-blue-600' : 'text-amber-600'}`}>
              {req.kind === 'pickup' ? 'PICKUP POINT (MORNING)' : 'DROP-OFF POINT (AFTERNOON)'}
            </Text>
            <Text style={tw`text-gray-800 mt-1`}>{req.point_name}</Text>
            <Text style={tw`text-xs text-gray-500 mt-0.5`}>
              {req.latitude.toFixed(5)}, {req.longitude.toFixed(5)} · sent {new Date(req.requested_at).toLocaleString()}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${req.latitude},${req.longitude}`)}
            style={tw`bg-gray-100 px-3 py-1.5 rounded-lg ml-2`}
          >
            <Text style={tw`text-gray-700 text-xs font-semibold`}>Map</Text>
          </TouchableOpacity>
        </View>

        {/* Route */}
        <Text style={tw`text-xs font-bold text-gray-500 mt-4 mb-2`}>ROUTE</Text>
        {routes.length === 0 ? (
          <Text style={tw`text-gray-500 text-sm`}>Create a route in Route Management first.</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {routes.map(r => {
              const selected = r.id === routeId;
              return (
                <TouchableOpacity
                  key={r.id}
                  onPress={() => {
                    setRouteChoice(c => ({ ...c, [req.id]: r.id }));
                    setStopChoice(c => ({ ...c, [req.id]: undefined as any }));
                  }}
                  style={tw`px-3 py-2 rounded-xl mr-2 border ${selected ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-200'}`}
                >
                  <Text style={tw`text-sm font-semibold ${selected ? 'text-white' : 'text-gray-700'}`}>{r.name}</Text>
                  <Text style={tw`text-xs ${selected ? 'text-blue-100' : 'text-gray-400'}`}>
                    {r.direction}{r.status !== 'active' ? ` · ${r.status}` : ''}
                    {r.direction !== req.kind
                      ? ` · adds a ${req.kind === 'pickup' ? 'pickup' : 'drop-off'} stop`
                      : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {/* Stop */}
        {route ? (
          <>
            <Text style={tw`text-xs font-bold text-gray-500 mt-4 mb-2`}>STOP</Text>
            <TouchableOpacity
              onPress={() => setStopChoice(c => ({ ...c, [req.id]: 'new' }))}
              style={tw`flex-row items-start p-3 rounded-xl border mb-2 ${choice === 'new' ? 'border-blue-600 bg-blue-50' : 'border-gray-200'}`}
            >
              <MaterialCommunityIcons name={choice === 'new' ? 'radiobox-marked' : 'radiobox-blank'} size={20} color="#2563eb" />
              <View style={tw`flex-1 ml-2`}>
                <Text style={tw`font-semibold text-gray-900`}>Add as a new stop</Text>
                {insertion ? (
                  <Text style={tw`text-xs text-gray-500 mt-0.5`}>
                    Best position: {insertion.after ? `after ${insertion.after}` : 'first'}
                    {insertion.before ? `, before ${insertion.before}` : ''} (adds ~{fmtDist(insertion.added)})
                  </Text>
                ) : null}
                {choice === 'new' ? (
                  <TextInput
                    value={stopName[req.id] ?? req.point_name}
                    onChangeText={t => setStopName(n => ({ ...n, [req.id]: t }))}
                    placeholder="Stop name"
                    maxLength={120}
                    style={tw`mt-2 bg-white border border-gray-200 rounded-lg px-3 py-2 text-gray-900`}
                  />
                ) : null}
              </View>
            </TouchableOpacity>
            {candidates.slice(0, 4).map(({ s, d }) => (
              <TouchableOpacity
                key={s.id}
                onPress={() => setStopChoice(c => ({ ...c, [req.id]: s.id }))}
                style={tw`flex-row items-center p-3 rounded-xl border mb-2 ${choice === s.id ? 'border-blue-600 bg-blue-50' : 'border-gray-200'}`}
              >
                <MaterialCommunityIcons name={choice === s.id ? 'radiobox-marked' : 'radiobox-blank'} size={20} color="#2563eb" />
                <View style={tw`flex-1 ml-2`}>
                  <Text style={tw`font-semibold text-gray-900`}>Use stop: {s.stop_name}</Text>
                  <Text style={tw`text-xs ${d > NEAR_STOP_M ? 'text-amber-600' : 'text-gray-500'}`}>
                    {fmtDist(d)} from the requested point
                  </Text>
                </View>
              </TouchableOpacity>
            ))}
          </>
        ) : null}

        {actionError[req.id] ? (
          <Text style={tw`text-red-600 text-sm mt-1`}>{actionError[req.id]}</Text>
        ) : null}

        {/* Actions */}
        {isRejecting ? (
          <View style={tw`mt-3`}>
            <TextInput
              value={rejecting[req.id]}
              onChangeText={t => setRejecting(r => ({ ...r, [req.id]: t }))}
              placeholder="Reason, e.g. outside our service area"
              maxLength={200}
              style={tw`bg-white border border-gray-200 rounded-lg px-3 py-2 text-gray-900`}
            />
            <View style={tw`flex-row mt-2`}>
              <TouchableOpacity
                disabled={isBusy}
                onPress={() => setRejecting(r => ({ ...r, [req.id]: undefined }))}
                style={tw`flex-1 py-3 rounded-xl border border-gray-200 items-center mr-2`}
              >
                <Text style={tw`text-gray-700 font-semibold`}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={isBusy}
                onPress={() => reject(req)}
                style={tw`flex-1 py-3 rounded-xl bg-red-600 items-center`}
              >
                {isBusy ? <ActivityIndicator color="#fff" /> : <Text style={tw`text-white font-semibold`}>Reject</Text>}
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={tw`flex-row mt-3`}>
            <TouchableOpacity
              disabled={isBusy}
              onPress={() => setRejecting(r => ({ ...r, [req.id]: '' }))}
              style={tw`flex-1 py-3 rounded-xl border border-gray-200 items-center mr-2`}
            >
              <Text style={tw`text-gray-700 font-semibold`}>Reject…</Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={isBusy || !route}
              onPress={() => route && approve(req, route.id, choice, insertion?.index ?? 0)}
              style={tw`flex-1 py-3 rounded-xl items-center ${route ? 'bg-blue-600' : 'bg-gray-300'}`}
            >
              {isBusy ? <ActivityIndicator color="#fff" /> : <Text style={tw`text-white font-semibold`}>Approve</Text>}
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  return (
    <ScrollView
      style={tw`flex-1 bg-gray-50`}
      contentContainerStyle={tw`px-5 pt-4 pb-12`}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <Text style={tw`text-2xl font-bold text-gray-900`}>Stop requests</Text>
      <Text style={tw`text-gray-500 mt-1 mb-4`}>
        Pickup and drop-off points sent by students and parents. Approving adds the student to a route and notifies the family.
      </Text>

      {requests.length === 0 ? (
        <View style={[tw`bg-white rounded-2xl p-6 items-center mb-4`, styles.shadow]}>
          <MaterialCommunityIcons name="check-all" size={36} color="#16a34a" />
          <Text style={tw`text-gray-700 font-semibold mt-2`}>No pending requests</Text>
        </View>
      ) : requests.map(renderRequest)}

      {history.length > 0 ? (
        <>
          <Text style={tw`text-xs font-bold text-gray-500 mt-2 mb-2`}>RECENTLY HANDLED</Text>
          {history.map(h => (
            <View key={h.id} style={tw`flex-row items-center bg-white rounded-xl px-4 py-3 mb-2`}>
              <MaterialCommunityIcons
                name={h.status === 'approved' ? 'check-circle' : 'close-circle'}
                size={20}
                color={h.status === 'approved' ? '#16a34a' : '#dc2626'}
              />
              <View style={tw`flex-1 ml-3`}>
                <Text style={tw`text-gray-900 font-semibold`} numberOfLines={1}>
                  {h.students?.name ?? h.adm_no} · {h.kind === 'pickup' ? 'pickup' : 'drop-off'}
                </Text>
                <Text style={tw`text-xs text-gray-500`} numberOfLines={2}>
                  {h.status === 'approved'
                    ? `Approved · ${routes.find(r => r.id === h.route_id)?.name ?? 'route'} · ${stops.find(s => s.id === h.stop_id)?.stop_name ?? 'stop'}`
                    : `Rejected · ${h.review_note ?? ''}`}
                </Text>
              </View>
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
});

export default StopRequestsTab;
