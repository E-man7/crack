// DirectorDashboard.jsx
import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl, TouchableOpacity } from 'react-native';
import { useTheme } from '../../ThemeContext'; // Optional: if you use theme
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';

// --- UI Components (Inline for simplicity) ---

const StatCard = ({ title, value, icon, color = '#4F46E5', loading = false }) => (
  <View style={[styles.statCard, { borderColor: color + '40' }]}>
    {loading ? (
      <ActivityIndicator size="small" color={color} />
    ) : (
      <>
        <Text style={[styles.statValue, { color }]}>{value}</Text>
        <Text style={styles.statTitle}>{title}</Text>
      </>
    )}
  </View>
);

const QuickActionCard = ({ title, icon, color = '#4F46E5', onPress }) => (
  <TouchableOpacity style={[styles.actionCard, { borderColor: color + '40' }]} onPress={onPress}>
    <View style={[styles.actionIcon, { backgroundColor: color + '15' }]}>
      <Text style={{ color, fontSize: 20 }}>{icon}</Text>
    </View>
    <Text style={styles.actionTitle}>{title}</Text>
  </TouchableOpacity>
);

// Dot colour per activity type (used by ActivityItem and the dashboard list).
const TYPE_COLORS = {
  info: '#4F46E5',
  warning: '#F59E0B',
  success: '#10B981',
};

const ActivityItem = ({ title, time, type = 'info' }) => {
  return (
    <View style={styles.activityItem}>
      <View style={[styles.activityDot, { backgroundColor: TYPE_COLORS[type] || TYPE_COLORS.info }]} />
      <View style={styles.activityContent}>
        <Text style={styles.activityTitle}>{title}</Text>
        <Text style={styles.activityTime}>{time}</Text>
      </View>
    </View>
  );
};

// --- Main Component ---
const DirectorDashboard = () => {
  const { isDarkMode } = useTheme?.() || { isDarkMode: false };
  const [schoolData, setSchoolData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const typeColors = TYPE_COLORS;

  // Keep your original data fetch logic
  const fetchDashboardData = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const tscNumber = user.user_metadata?.tsc_number;
      if (!tscNumber) throw new Error('No TSC number found for this user.');

      const { data: teacher, error: teacherError } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('tsc_number', tscNumber)
        .maybeSingle();

      if (teacherError) throw teacherError;
      if (!teacher) throw new Error('Teacher record missing.');
      const schoolId = teacher.school_id;

      const { data: school, error: schoolError } = await supabase
        .from('schools')
        .select('school_name')
        .eq('id', schoolId)
        .maybeSingle();

      if (schoolError) throw schoolError;

      const [{ count: studentCount }, { count: teacherCount }] = await Promise.all([
        supabase.from('students').select('*', { count: 'exact', head: true }).eq('school_id', schoolId),
        supabase.from('teachers').select('*', { count: 'exact', head: true }).eq('school_id', schoolId),
      ]);

      const { data: classesData } = await supabase
        .from('students')
        .select('class')
        .eq('school_id', schoolId);

      const uniqueClasses = Array.isArray(classesData)
        ? [...new Set(classesData.map(s => s.class))].length
        : 0;

      const feesCollected = Math.floor(Math.random() * 50000) + 20000;
      const feesOutstanding = Math.floor(Math.random() * 30000) + 5000;
      const attendanceRate = (70 + Math.floor(Math.random() * 25)).toFixed(1);

      setSchoolData({
        schoolName: school?.school_name || 'Your School',
        totalStudents: studentCount,
        totalTeachers: teacherCount,
        totalClasses: uniqueClasses,
        feesCollected,
        feesOutstanding,
        attendanceRate,
      });
    } catch (err) {
      console.error('Dashboard fetch error:', err);
      setError(err.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchDashboardData();
  };

  const handleQuickAction = (screen) => {
    // In a real app, this would navigate
    console.log('Navigate to:', screen);
  };

  if (loading && !schoolData)
    return (
      <Screen maxWidth={900} style={styles.center}>
        <ActivityIndicator size="large" color="#4F46E5" />
        <Text style={styles.loadingText}>Loading dashboard...</Text>
      </Screen>
    );

  if (error)
    return (
      <Screen maxWidth={900} style={styles.center}>
        <Text style={styles.error}>⚠️ {error}</Text>
        <TouchableOpacity onPress={fetchDashboardData}>
          <Text style={styles.retryText}>Tap to retry</Text>
        </TouchableOpacity>
      </Screen>
    );

  const data = schoolData || {
    schoolName: 'Loading...',
    totalStudents: 0,
    totalTeachers: 0,
    totalClasses: 0,
    attendanceRate: '0',
    feesCollected: 0,
    feesOutstanding: 0,
  };

  const stats = [
    { title: 'Total Students', value: data.totalStudents.toLocaleString(), color: '#10B981' },
    { title: 'Total Teachers', value: data.totalTeachers.toLocaleString(), color: '#3B82F6' },
    { title: 'Classes', value: data.totalClasses, color: '#8B5CF6' },
    { title: 'Attendance', value: `${data.attendanceRate}%`, color: '#F59E0B' },
  ];

  const quickActions = [
    { title: 'View Students', icon: '🎓', screen: 'Students' },
    { title: 'View Teachers', icon: '👨‍🏫', screen: 'Teachers' },
    { title: 'Manage Fees', icon: '💰', screen: 'Fees' },
    { title: 'Academic Reports', icon: '📊', screen: 'Reports' },
  ];

  const activities = [
    { id: 1, title: 'Staff Meeting – Tomorrow, 10:00 AM', time: 'Tomorrow', type: 'info' },
    { id: 2, title: 'Parent-Teacher Day – Oct 15', time: 'Oct 15', type: 'info' },
    { id: 3, title: 'Sports Day – Nov 3', time: 'Nov 3', type: 'info' },
    { id: 4, title: `Fees Outstanding: KES ${data.feesOutstanding.toLocaleString()}`, time: 'Now', type: 'warning' },
  ];

  const bgColor = isDarkMode ? '#1E293B' : '#FFFFFF';
  const borderColor = isDarkMode ? '#334155' : '#E2E8F0';
  const textColor = isDarkMode ? '#E2E8F0' : '#1E293B';

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#0f172a' : '#f8fafc'} style={[styles.safeArea, { backgroundColor: isDarkMode ? '#0f172a' : '#f8fafc' }]}>
      <ScrollView
        style={styles.container}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />
        }
      >
        {/* Welcome Header */}
        <View style={styles.header}>
          <Text style={[styles.schoolName, { color: isDarkMode ? '#93C5FD' : '#1976d2' }]}>
            {data.schoolName}
          </Text>
          <Text style={[styles.subtitle, { color: isDarkMode ? '#94A3B8' : '#64748B' }]}>
            Director Dashboard
          </Text>
        </View>

        {/* Stats Cards */}
        <View style={styles.statsGrid}>
          {stats.map((stat, i) => (
            <View key={i} style={[styles.statCard, { 
              backgroundColor: bgColor, 
              borderColor: borderColor,
              shadowColor: isDarkMode ? '#000' : '#000'
            }]}>
              {loading ? (
                <ActivityIndicator size="small" color={stat.color} />
              ) : (
                <>
                  <Text style={[styles.statValue, { color: stat.color }]}>{stat.value}</Text>
                  <Text style={[styles.statTitle, { color: isDarkMode ? '#94A3B8' : '#64748B' }]}>{stat.title}</Text>
                </>
              )}
            </View>
          ))}
        </View>

        {/* Quick Actions */}
        <View style={[styles.section, { backgroundColor: bgColor, borderColor, marginTop: 16 }]}>
          <Text style={[styles.sectionTitle, { color: textColor }]}>
            Quick Actions
          </Text>
          <View style={styles.actionsGrid}>
            {quickActions.map((action, i) => (
              <TouchableOpacity 
                key={i}
                style={[styles.actionCard, { 
                  backgroundColor: bgColor,
                  borderColor: (i % 2 === 0 ? '#4F46E5' : '#10B981') + '40'
                }]} 
                onPress={() => handleQuickAction(action.screen)}
              >
                <View style={[styles.actionIcon, { 
                  backgroundColor: (i % 2 === 0 ? '#4F46E5' : '#10B981') + '15' 
                }]}>
                  <Text style={{ color: i % 2 === 0 ? '#4F46E5' : '#10B981', fontSize: 20 }}>{action.icon}</Text>
                </View>
                <Text style={[styles.actionTitle, { color: textColor }]}>{action.title}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Recent Activities / Events */}
        <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
          <Text style={[styles.sectionTitle, { color: textColor }]}>
            Upcoming & Alerts
          </Text>
          {activities.map((act) => (
            <View key={act.id} style={styles.activityItem}>
              <View style={[styles.activityDot, { backgroundColor: typeColors[act.type] }]} />
              <View style={styles.activityContent}>
                <Text style={[styles.activityTitle, { color: textColor }]}>{act.title}</Text>
                <Text style={[styles.activityTime, { color: isDarkMode ? '#94A3B8' : '#64748B' }]}>{act.time}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </Screen>
  );
};

// --- Styles ---
const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  loadingText: { marginTop: 12, fontSize: 16, color: '#6B7280' },
  error: { fontSize: 16, color: '#EF4444', textAlign: 'center', marginBottom: 10 },
  retryText: { color: '#4F46E5', fontWeight: '600' },
  header: {
    padding: 24,
    backgroundColor: 'transparent',
  },
  schoolName: { fontSize: 24, fontWeight: '800' },
  subtitle: { fontSize: 16, marginTop: 4 },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    gap: 12,
  },
  statCard: {
    flex: 1,
    minWidth: '45%',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    elevation: 2,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
  },
  statValue: { fontSize: 24, fontWeight: 'bold', marginBottom: 6 },
  statTitle: { fontSize: 14, textAlign: 'center' },
  section: {
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 8,
  },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 16 },
  actionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  actionCard: {
    flex: 1,
    minWidth: '45%',
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
    borderWidth: 1,
    elevation: 2,
  },
  actionIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  actionTitle: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  activityItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  activityDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 6,
    marginRight: 12,
  },
  activityContent: { flex: 1 },
  activityTitle: { fontSize: 15, fontWeight: '500' },
  activityTime: { fontSize: 13, marginTop: 2 },
});

export default DirectorDashboard;