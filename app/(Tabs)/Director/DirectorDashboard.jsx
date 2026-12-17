// Director overview: headline numbers, fees, upcoming events. All figures come
// from the database (nothing is estimated); missing data shows as "—".
import { PageSkeleton } from '../../../components/ui/kit';
import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';
import { CampusBar } from '../../../components/school/Campuses';
import { useDirector, fetchAll, fetchSchoolStudents, fetchCurrentTerm, formatKes } from '../../../utils/director';

const DAY = 24 * 60 * 60 * 1000;
const isoDay = (d) => d.toISOString().slice(0, 10);
const formatDate = (s) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

async function loadDashboard(schoolId) {
  const today = isoDay(new Date());

  const [studentsCount, teachersCount, students, term] = await Promise.all([
    supabase.from('students').select('adm_no', { count: 'exact', head: true }).eq('school_id', schoolId),
    supabase.from('teachers').select('id', { count: 'exact', head: true }).eq('school_id', schoolId),
    fetchSchoolStudents(schoolId),
    fetchCurrentTerm(schoolId),
  ]);
  if (studentsCount.error) throw studentsCount.error;
  if (teachersCount.error) throw teachersCount.error;

  // Attendance for the current term so far, else the last 30 days.
  const from = term ? term.opening_date : isoDay(new Date(Date.now() - 30 * DAY));
  const to = term && term.closing_date < today ? term.closing_date : today;
  const attendanceCount = (attendedOnly) => {
    let q = supabase
      .from('attendance')
      .select('id, students!inner(school_id)', { count: 'exact', head: true })
      .eq('students.school_id', schoolId)
      .gte('date', from)
      .lte('date', to);
    if (attendedOnly) q = q.eq('attendance', 1);
    return q;
  };

  const admNos = new Set(students.map((s) => s.adm_no));
  const [totalRes, attendedRes, fees, events, calendar] = await Promise.all([
    attendanceCount(false),
    attendanceCount(true),
    // Row security limits fees to this school's students; the adm_no check is a second guard.
    fetchAll(() => supabase.from('fees').select('id, adm_no, total_fees, paid_fees').order('id').order('adm_no')),
    supabase
      .from('term_events')
      .select('id, event_name, event_type, event_start_date, event_end_date')
      .eq('school_id', schoolId)
      .gte('event_start_date', today)
      .order('event_start_date')
      .limit(5),
    supabase
      .from('school_calendar')
      .select('id, term_name, opening_date, closing_date, midterm_break_start')
      .eq('school_id', schoolId)
      .gte('closing_date', today)
      .order('opening_date')
      .limit(3),
  ]);
  if (totalRes.error) throw totalRes.error;
  if (attendedRes.error) throw attendedRes.error;
  if (events.error) throw events.error;
  if (calendar.error) throw calendar.error;

  let expected = 0;
  let collected = 0;
  let feeRecords = 0;
  fees.forEach((f) => {
    if (!admNos.has(f.adm_no)) return;
    expected += Number(f.total_fees) || 0;
    collected += Number(f.paid_fees) || 0;
    feeRecords++;
  });

  // Term dates from the calendar count as upcoming events too.
  const calendarDates = [];
  (calendar.data || []).forEach((t) => {
    if (t.opening_date >= today) calendarDates.push({ id: `${t.id}-o`, title: `${t.term_name} opens`, date: t.opening_date });
    if (t.midterm_break_start && t.midterm_break_start >= today) calendarDates.push({ id: `${t.id}-m`, title: `${t.term_name} midterm break`, date: t.midterm_break_start });
    if (t.closing_date >= today) calendarDates.push({ id: `${t.id}-c`, title: `${t.term_name} closes`, date: t.closing_date });
  });
  const upcoming = [
    ...(events.data || []).map((e) => ({ id: e.id, title: e.event_name || e.event_type || 'Event', date: e.event_start_date })),
    ...calendarDates,
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);

  return {
    totalStudents: studentsCount.count ?? 0,
    totalTeachers: teachersCount.count ?? 0,
    totalClasses: new Set(students.map((s) => s.class).filter(Boolean)).size,
    attendanceRate: totalRes.count ? (attendedRes.count / totalRes.count) * 100 : null,
    attendanceLabel: term ? `${term.term_name} so far` : 'Last 30 days',
    fees: feeRecords ? { expected, collected, outstanding: expected - collected } : null,
    upcoming,
  };
}

const DirectorDashboard = () => {
  const { isDarkMode } = useTheme();
  const navigation = useNavigation();
  const { schoolId, schoolName } = useDirector();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchDashboardData = useCallback(async () => {
    setError(null);
    try {
      setData(await loadDashboard(schoolId));
    } catch (err) {
      console.error('Dashboard fetch error:', err);
      setError(err.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [schoolId]);

  useEffect(() => { fetchDashboardData(); }, [fetchDashboardData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchDashboardData();
  };

  const retry = () => {
    setLoading(true);
    fetchDashboardData();
  };

  const bgColor = isDarkMode ? '#1E293B' : '#FFFFFF';
  const borderColor = isDarkMode ? '#334155' : '#E2E8F0';
  const textColor = isDarkMode ? '#E2E8F0' : '#1E293B';
  const mutedColor = isDarkMode ? '#94A3B8' : '#64748B';
  const pageBg = isDarkMode ? '#0f172a' : '#f8fafc';

  if (loading && !data) {
    return (
      <Screen maxWidth={900} background={pageBg}>
        <PageSkeleton />
      </Screen>
    );
  }

  if (error && !data) {
    return (
      <Screen maxWidth={900} background={pageBg} style={styles.center}>
        <Text style={styles.error}>⚠️ {error}</Text>
        <TouchableOpacity onPress={retry} style={styles.retryButton}>
          <Text style={styles.retryText}>Try again</Text>
        </TouchableOpacity>
      </Screen>
    );
  }

  const stats = [
    { title: 'Total Students', value: data.totalStudents.toLocaleString(), color: '#10B981' },
    { title: 'Total Teachers', value: data.totalTeachers.toLocaleString(), color: '#3B82F6' },
    { title: 'Classes', value: data.totalClasses.toLocaleString(), color: '#8B5CF6' },
    {
      title: `Attendance · ${data.attendanceLabel}`,
      value: data.attendanceRate == null ? '—' : `${data.attendanceRate.toFixed(1)}%`,
      color: '#F59E0B',
    },
  ];

  const quickActions = [
    { title: 'Academic Analytics', icon: 'insights', tab: 'Analytics', color: '#4F46E5' },
    { title: 'Staff & Roles', icon: 'groups', tab: 'Staff', color: '#10B981' },
    { title: 'Fees & Finance', icon: 'account-balance-wallet', tab: 'Finance', color: '#4F46E5' },
    { title: 'Live Transport', icon: 'directions-bus', tab: 'GPS', color: '#10B981' },
    // Screens on the teacher stack (shared with the office admin area).
    { title: 'Import data', icon: 'upload-file', tab: 'SchoolImport', color: '#F59E0B' },
    { title: "Bursar's office", icon: 'account-balance', tab: 'FinHome', color: '#037f8c' },
    { title: 'Approvals', icon: 'verified', tab: 'FinApprovals', color: '#DC2626' },
    { title: 'Fee desk', icon: 'point-of-sale', tab: 'FinFeeDesk', color: '#0EA5E9' },
    { title: 'How parents pay', icon: 'phone-android', tab: 'FinPaymentDetails', color: '#22C55E' },
    { title: 'Term dates', icon: 'event', tab: 'CalendarManagement', color: '#8B5CF6' },
    { title: 'Exams & results', icon: 'assignment', tab: 'SchExams', color: '#4F46E5' },
    { title: 'Message parents', icon: 'campaign', tab: 'SchMessages', color: '#0EA5E9' },
    { title: 'Attendance today', icon: 'notifications-active', tab: 'SchMessages', params: { tab: 'alerts' }, color: '#DC2626' },
    { title: 'Boarding', icon: 'hotel', tab: 'SchBoarding', color: '#F59E0B' },
  ];

  const paidPct = data.fees && data.fees.expected > 0 ? Math.min(100, (data.fees.collected / data.fees.expected) * 100) : 0;

  return (
    <Screen maxWidth={900} background={pageBg} style={[styles.safeArea, { backgroundColor: pageBg }]}>
      <ScrollView
        style={styles.container}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
      >
        <View style={styles.header}>
          <Text style={[styles.schoolName, { color: isDarkMode ? '#49AAAE' : '#037f8c' }]}>{schoolName}</Text>
          <Text style={[styles.subtitle, { color: mutedColor }]}>Director Dashboard</Text>
          <CampusBar navigation={navigation} />
          {error ? (
            <Text style={[styles.staleNote, { color: '#F59E0B' }]}>Couldn't refresh: {error}. Showing the last loaded figures.</Text>
          ) : null}
        </View>

        <View style={styles.statsGrid}>
          {stats.map((stat) => (
            <View key={stat.title} style={[styles.statCard, { backgroundColor: bgColor, borderColor }]}>
              <Text style={[styles.statValue, { color: stat.color }]}>{stat.value}</Text>
              <Text style={[styles.statTitle, { color: mutedColor }]}>{stat.title}</Text>
            </View>
          ))}
        </View>

        {/* Fees */}
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => navigation.navigate('Finance')}
          style={[styles.section, { backgroundColor: bgColor, borderColor, marginTop: 16 }]}
        >
          <Text style={[styles.sectionTitle, { color: textColor }]}>Fees</Text>
          {data.fees ? (
            <>
              <View style={styles.feeRow}>
                <View>
                  <Text style={[styles.feeLabel, { color: mutedColor }]}>Collected</Text>
                  <Text style={[styles.feeValue, { color: '#10B981' }]}>{formatKes(data.fees.collected)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.feeLabel, { color: mutedColor }]}>Outstanding</Text>
                  <Text style={[styles.feeValue, { color: data.fees.outstanding > 0 ? '#EF4444' : '#10B981' }]}>
                    {formatKes(data.fees.outstanding)}
                  </Text>
                </View>
              </View>
              <View style={[styles.progressBar, { backgroundColor: borderColor }]}>
                <View style={[styles.progressFill, { width: `${paidPct}%` }]} />
              </View>
              <Text style={[styles.feeHint, { color: mutedColor }]}>
                {paidPct.toFixed(0)}% of {formatKes(data.fees.expected)} billed · tap for details
              </Text>
            </>
          ) : (
            <Text style={{ color: mutedColor }}>No fee records yet.</Text>
          )}
        </TouchableOpacity>

        <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
          <Text style={[styles.sectionTitle, { color: textColor }]}>Quick Actions</Text>
          <View style={styles.actionsGrid}>
            {quickActions.map((action) => (
              <TouchableOpacity
                key={action.title}
                accessibilityRole="button"
                style={[styles.actionCard, { backgroundColor: bgColor, borderColor: `${action.color}40` }]}
                onPress={() => navigation.navigate(action.tab, action.params)}
              >
                <View style={[styles.actionIcon, { backgroundColor: `${action.color}15` }]}>
                  <MaterialIcons name={action.icon} size={24} color={action.color} />
                </View>
                <Text style={[styles.actionTitle, { color: textColor }]}>{action.title}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
          <Text style={[styles.sectionTitle, { color: textColor }]}>Upcoming</Text>
          {data.upcoming.length ? data.upcoming.map((ev) => (
            <View key={ev.id} style={styles.activityItem}>
              <View style={[styles.activityDot, { backgroundColor: '#4F46E5' }]} />
              <View style={styles.activityContent}>
                <Text style={[styles.activityTitle, { color: textColor }]}>{ev.title}</Text>
                <Text style={[styles.activityTime, { color: mutedColor }]}>{formatDate(ev.date)}</Text>
              </View>
            </View>
          )) : (
            <Text style={{ color: mutedColor }}>No upcoming events or term dates in the school calendar.</Text>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  loadingText: { marginTop: 12, fontSize: 16 },
  error: { fontSize: 16, color: '#EF4444', textAlign: 'center', marginBottom: 10 },
  retryButton: { backgroundColor: '#4F46E5', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },
  retryText: { color: '#fff', fontWeight: '600' },
  header: { padding: 24 },
  schoolName: { fontSize: 24, fontWeight: '800' },
  subtitle: { fontSize: 16, marginTop: 4 },
  staleNote: { marginTop: 8, fontSize: 13 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, gap: 12 },
  statCard: {
    flex: 1, minWidth: '45%', borderRadius: 16, padding: 20, alignItems: 'center', borderWidth: 1,
    elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8,
  },
  statValue: { fontSize: 24, fontWeight: 'bold', marginBottom: 6 },
  statTitle: { fontSize: 14, textAlign: 'center' },
  section: {
    marginHorizontal: 16, marginBottom: 16, padding: 20, borderRadius: 16, borderWidth: 1,
    elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.03, shadowRadius: 8,
  },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 16 },
  feeRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  feeLabel: { fontSize: 13, marginBottom: 4 },
  feeValue: { fontSize: 18, fontWeight: '700' },
  feeHint: { fontSize: 13, marginTop: 8 },
  progressBar: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#10B981' },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  actionCard: { flex: 1, minWidth: '45%', borderRadius: 16, padding: 16, alignItems: 'center', borderWidth: 1 },
  actionIcon: { width: 48, height: 48, borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginBottom: 10 },
  actionTitle: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  activityItem: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 14 },
  activityDot: { width: 10, height: 10, borderRadius: 5, marginTop: 6, marginRight: 12 },
  activityContent: { flex: 1 },
  activityTitle: { fontSize: 15, fontWeight: '500' },
  activityTime: { fontSize: 13, marginTop: 2 },
});

export default DirectorDashboard;
