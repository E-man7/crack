import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import tw from 'twrnc';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import {
  DEFAULT_SCHOOL_TZ, addDaysISO, formatDisplayDate, formatTimeInTz, localDateISO,
} from '../../../utils/transportTime';
import { formatDistance, formatDuration } from '../../../utils/routePath';
import Screen from '../../../components/layout/Screen';

// All figures come from trips (and the tables hanging off trips), scoped to
// the signed-in user's school. "Today" and the week/month windows use the
// school's timezone.

const TRIP_TYPE_LABEL = { morning: 'Morning pickup', afternoon: 'Afternoon dropoff', special: 'Special trip' };
const STATUS_COLOR = {
  scheduled: '#d97706', boarding: '#7c3aed', active: '#059669', at_stop: '#2563eb',
  completed: '#6b7280', cancelled: '#dc2626',
};

const minutesBetween = (a, b) => (a && b ? (new Date(b) - new Date(a)) / 1000 : null);

const TransportReports = () => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [tz, setTz] = useState(DEFAULT_SCHOOL_TZ);
  const [r, setR] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You are signed out.');
      const schoolId = await getCurrentUserSchoolId({ adm_no: null, tsc_number: user.user_metadata?.tsc_number });
      if (!schoolId) throw new Error('Your account is not linked to a school.');

      const { data: school } = await supabase.from('schools').select('timezone').eq('id', schoolId).single();
      const schoolTz = school?.timezone ?? DEFAULT_SCHOOL_TZ;
      setTz(schoolTz);

      const today = localDateISO(schoolTz);
      const weekStart = addDaysISO(today, -6);
      const monthStart = addDaysISO(today, -29);

      const [
        tripsRes, busesRes, studentRes, staffRes, gpsRes, studentsTodayRes,
      ] = await Promise.all([
        // Last 30 days of trips: every summary below is derived from this.
        supabase.from('trips')
          .select('id, trip_date, trip_type, status, bus_id, scheduled_start, actual_start, actual_end, cancel_reason, routes(name, distance_m), buses(plate_number)')
          .eq('school_id', schoolId)
          .gte('trip_date', monthStart)
          .lte('trip_date', today)
          .order('scheduled_start', { ascending: false }),
        supabase.from('buses').select('id, plate_number, status').eq('school_id', schoolId),
        supabase.from('student_trip_status')
          .select('id, student_adm_no, boarded, alighted, status, created_at, students(name), trips!inner(school_id, trip_date, routes(name))')
          .eq('trips.school_id', schoolId)
          .order('created_at', { ascending: false })
          .limit(10),
        supabase.from('trip_staff_assignments')
          .select('id, staff_id, assignment_date, status, teachers(name), trips!inner(school_id, routes(name), buses(plate_number))')
          .eq('trips.school_id', schoolId)
          .order('assignment_date', { ascending: false })
          .limit(10),
        supabase.from('gps_history')
          .select('id, lat, lng, speed, heading, timestamp, trips!inner(school_id, routes(name), buses(plate_number))')
          .eq('trips.school_id', schoolId)
          .order('timestamp', { ascending: false })
          .limit(10),
        supabase.from('student_trip_status')
          .select('id, trips!inner(school_id, trip_date)', { count: 'exact', head: true })
          .eq('trips.school_id', schoolId)
          .eq('trips.trip_date', today)
          .eq('status', 'completed'),
      ]);
      if (tripsRes.error) throw new Error(tripsRes.error.message);
      if (busesRes.error) throw new Error(busesRes.error.message);

      const trips = tripsRes.data ?? [];
      const completed = trips.filter(t => t.status === 'completed');
      const todayTrips = trips.filter(t => t.trip_date === today);

      // Buses used today = distinct buses on today's non-cancelled trips.
      const usedToday = new Set(todayTrips.filter(t => t.status !== 'cancelled' && t.bus_id).map(t => t.bus_id));
      const activeBuses = (busesRes.data ?? []).filter(b => b.status === 'active');

      // Per-bus usage over 30 days (completed trips only).
      const usage = {};
      for (const t of completed) {
        if (!t.bus_id) continue;
        const u = (usage[t.bus_id] ??= { plate: t.buses?.plate_number ?? '—', trips: 0, distance: 0, seconds: 0 });
        u.trips += 1;
        u.distance += t.routes?.distance_m ?? 0;
        u.seconds += minutesBetween(t.actual_start, t.actual_end) ?? 0;
      }

      setR({
        today,
        completedToday: completed.filter(t => t.trip_date === today).length,
        completedWeek: completed.filter(t => t.trip_date >= weekStart).length,
        completedMonth: completed.length,
        cancelledMonth: trips.filter(t => t.status === 'cancelled').length,
        busesUsed: usedToday.size,
        busesIdle: activeBuses.filter(b => !usedToday.has(b.id)).length,
        studentsToday: studentsTodayRes.count ?? 0,
        recentTrips: trips.slice(0, 10),
        busUsage: Object.values(usage).sort((a, b) => b.trips - a.trips),
        exceptions: trips.filter(t => t.status === 'cancelled').slice(0, 10),
        studentTravel: studentRes.error ? null : studentRes.data ?? [],
        staff: staffRes.error ? null : staffRes.data ?? [],
        gps: gpsRes.error ? null : gpsRes.data ?? [],
      });
    } catch (err) {
      setError(err.message ?? 'Could not load reports.');
    }
  }, []);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (loading) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50`}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  return (
    <Screen maxWidth={900} background="#F9FAFB" keyboard>
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView
        style={tw`flex-1`}
        contentContainerStyle={tw`pb-8`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={tw`px-5 pt-12 pb-4`}>
          <Text style={tw`text-3xl font-bold mb-2 text-gray-900`}>Transport Reports</Text>
          <Text style={tw`text-gray-500 text-base`}>Daily and historical transport data</Text>
        </View>

        {error || !r ? (
          <View style={tw`mx-5 bg-white rounded-lg p-6 items-center`}>
            <Icon name="alert-circle-outline" size={36} color="#9ca3af" />
            <Text style={tw`text-gray-600 mt-2 text-center`}>{error ?? 'No data.'}</Text>
          </View>
        ) : (
          <>
            <Section title="Today">
              <View style={tw`flex-row mb-2`}>
                <Stat icon="check-circle" color="#10b981" label="Trips completed" value={r.completedToday} />
                <Stat icon="account-group" color="#3b82f6" label="Students transported" value={r.studentsToday} last />
              </View>
              <View style={tw`flex-row`}>
                <Stat icon="bus" color="#f59e0b" label="Buses used" value={r.busesUsed} />
                <Stat icon="bus-alert" color="#ef4444" label="Active buses idle" value={r.busesIdle} last />
              </View>
            </Section>

            <Section title="Last 7 / 30 days">
              <View style={tw`bg-white rounded-lg p-4`}>
                <Text style={tw`text-gray-700`}>Completed trips (7 days): {r.completedWeek}</Text>
                <Text style={tw`text-gray-700`}>Completed trips (30 days): {r.completedMonth}</Text>
                <Text style={tw`text-gray-700`}>Cancelled trips (30 days): {r.cancelledMonth}</Text>
              </View>
            </Section>

            <Section title="Recent Trips" empty={r.recentTrips.length === 0 && 'No trips in the last 30 days.'}>
              {r.recentTrips.map(t => (
                <Card key={t.id}>
                  <View style={tw`flex-row justify-between`}>
                    <Text style={tw`font-semibold text-gray-900 flex-1`}>{t.routes?.name ?? 'Unknown route'}</Text>
                    <Text style={[tw`text-xs font-semibold`, { color: STATUS_COLOR[t.status] ?? '#6b7280' }]}>{t.status}</Text>
                  </View>
                  <Text style={tw`text-xs text-gray-500`}>
                    {formatDisplayDate(t.trip_date)} · {formatTimeInTz(t.scheduled_start, tz)} · {TRIP_TYPE_LABEL[t.trip_type] ?? t.trip_type}
                  </Text>
                  <Text style={tw`text-xs text-gray-500`}>Bus: {t.buses?.plate_number ?? '—'}</Text>
                </Card>
              ))}
            </Section>

            <Section title="Bus Usage (30 days)" empty={r.busUsage.length === 0 && 'No completed trips yet.'}>
              {r.busUsage.map(u => (
                <Card key={u.plate}>
                  <Text style={tw`font-semibold text-gray-900`}>{u.plate}</Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    {u.trips} trip(s) · {formatDistance(u.distance) ?? '—'} · {formatDuration(u.seconds) ?? '—'} driving
                  </Text>
                </Card>
              ))}
            </Section>

            <Section title="Exceptions (cancelled trips)" empty={r.exceptions.length === 0 && 'No cancelled trips.'}>
              {r.exceptions.map(t => (
                <Card key={t.id}>
                  <Text style={tw`font-semibold text-red-700`}>{t.routes?.name ?? 'Unknown route'} · {formatDisplayDate(t.trip_date)}</Text>
                  <Text style={tw`text-xs text-gray-500`}>{t.cancel_reason ?? 'No reason recorded'}</Text>
                </Card>
              ))}
            </Section>

            <Section
              title="Student Travel Records"
              empty={r.studentTravel === null ? 'Not available.' : r.studentTravel.length === 0 && 'No records yet.'}
            >
              {(r.studentTravel ?? []).map(s => (
                <Card key={s.id}>
                  <Text style={tw`font-semibold text-gray-900`}>{s.students?.name ?? s.student_adm_no}</Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    {s.trips?.routes?.name ?? '—'} · {s.trips?.trip_date ? formatDisplayDate(s.trips.trip_date) : ''}
                  </Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    Boarded: {s.boarded ? 'Yes' : 'No'} | Alighted: {s.alighted ? 'Yes' : 'No'} | {s.status}
                  </Text>
                </Card>
              ))}
            </Section>

            <Section
              title="Staff Assignments"
              empty={r.staff === null ? 'Not available.' : r.staff.length === 0 && 'No staff assignments.'}
            >
              {(r.staff ?? []).map(a => (
                <Card key={a.id}>
                  <Text style={tw`font-semibold text-gray-900`}>{a.teachers?.name ?? a.staff_id}</Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    {a.trips?.routes?.name ?? '—'} · Bus {a.trips?.buses?.plate_number ?? '—'} · {a.status}
                  </Text>
                  <Text style={tw`text-xs text-gray-400`}>{a.assignment_date}</Text>
                </Card>
              ))}
            </Section>

            <Section
              title="Recent GPS Points"
              empty={r.gps === null ? 'Not available.' : r.gps.length === 0 && 'No GPS data yet.'}
            >
              {(r.gps ?? []).map(g => (
                <Card key={g.id}>
                  <Text style={tw`text-xs text-gray-700`}>
                    {g.trips?.buses?.plate_number ?? '—'} · {g.trips?.routes?.name ?? '—'} · {formatTimeInTz(g.timestamp, tz)}
                  </Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    {g.lat.toFixed(5)}, {g.lng.toFixed(5)}
                    {g.speed != null ? ` · ${Math.round(g.speed * 3.6)} km/h` : ''}
                  </Text>
                </Card>
              ))}
            </Section>
          </>
        )}
      </ScrollView>
    </View>
    </Screen>
  );
};

const Section = ({ title, empty, children }) => (
  <View style={tw`px-5 mb-4`}>
    <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>{title}</Text>
    {empty ? <Text style={tw`text-gray-500`}>{empty}</Text> : children}
  </View>
);

const Card = ({ children }) => <View style={tw`bg-white rounded-lg p-3 mb-2`}>{children}</View>;

const Stat = ({ icon, color, label, value, last }) => (
  <View style={tw`flex-1 bg-white rounded-lg p-4 ${last ? '' : 'mr-2'}`}>
    <Icon name={icon} size={28} color={color} />
    <Text style={tw`text-xs text-gray-500 mt-2`}>{label}</Text>
    <Text style={tw`text-xl font-bold text-gray-900`}>{value}</Text>
  </View>
);

export default TransportReports;
