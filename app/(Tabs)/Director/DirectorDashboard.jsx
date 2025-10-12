// DirectorDashboard.jsx
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Dimensions,
  SafeAreaView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import supabase from '../../supabase';

const StatCard = ({ title, value, color = '#4F46E5', small = false }) => (
  <View
    style={[
      styles.statCard,
      { backgroundColor: color + '12', flexBasis: small ? '48%' : '48%' },
    ]}
  >
    <View style={styles.statIconBg}>
      <View style={[styles.statIcon, { backgroundColor: color }]} />
    </View>
    <Text style={styles.statTitle}>{title}</Text>
    <Text style={styles.statValue}>{value}</Text>
  </View>
);

const DirectorDashboard = () => {
  const [schoolData, setSchoolData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { width } = useWindowDimensions();

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const fetchDashboardData = async () => {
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
    }
  };

  if (loading)
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#4F46E5" />
        <Text style={styles.loadingText}>Loading dashboard...</Text>
      </SafeAreaView>
    );

  if (error)
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.error}>⚠️ {error}</Text>
        <Text style={styles.retryText} onPress={fetchDashboardData}>
          Tap to retry
        </Text>
      </SafeAreaView>
    );

  const {
    schoolName,
    totalStudents,
    totalTeachers,
    totalClasses,
    feesCollected,
    feesOutstanding,
    attendanceRate,
  } = schoolData;

  // Responsive card size logic for web
  const isWeb = Platform.OS === 'web';
  const cardWidth = width > 900 ? '22%' : width > 600 ? '45%' : '48%';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.schoolName}>{schoolName}</Text>
          <Text style={styles.subtitle}>Director Dashboard</Text>
        </View>

        {/* Stats Grid */}
        <View style={[styles.statsGrid, { justifyContent: isWeb ? 'flex-start' : 'space-between' }]}>
          <View style={[styles.statCard, { flexBasis: cardWidth }]}>
            <Text style={styles.statTitle}>Total Students</Text>
            <Text style={[styles.statValue, { color: '#10B981' }]}>{totalStudents}</Text>
          </View>
          <View style={[styles.statCard, { flexBasis: cardWidth }]}>
            <Text style={styles.statTitle}>Total Teachers</Text>
            <Text style={[styles.statValue, { color: '#3B82F6' }]}>{totalTeachers}</Text>
          </View>
          <View style={[styles.statCard, { flexBasis: cardWidth }]}>
            <Text style={styles.statTitle}>Classes</Text>
            <Text style={[styles.statValue, { color: '#8B5CF6' }]}>{totalClasses}</Text>
          </View>
          <View style={[styles.statCard, { flexBasis: cardWidth }]}>
            <Text style={styles.statTitle}>Attendance</Text>
            <Text style={[styles.statValue, { color: '#F59E0B' }]}>{attendanceRate}%</Text>
          </View>
        </View>

        {/* Financial Summary */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Fee Summary (KES)</Text>
          <View style={styles.feeRow}>
            <View style={styles.feeItem}>
              <Text style={styles.feeLabel}>Collected</Text>
              <Text style={[styles.feeValue, { color: '#16A34A' }]}>{feesCollected.toLocaleString()}</Text>
            </View>
            <View style={styles.feeItem}>
              <Text style={styles.feeLabel}>Outstanding</Text>
              <Text style={[styles.feeValue, { color: '#DC2626' }]}>{feesOutstanding.toLocaleString()}</Text>
            </View>
          </View>
        </View>

        {/* Events */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Upcoming Events</Text>
          {['Staff Meeting – Tomorrow, 10:00 AM', 'Parent-Teacher Day – Oct 15', 'Sports Day – Nov 3'].map(
            (e, i) => (
              <View key={i} style={styles.eventItem}>
                <Text style={styles.eventDot}>•</Text>
                <Text style={styles.eventText}>{e}</Text>
              </View>
            )
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  container: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: '#6B7280',
  },
  error: {
    fontSize: 16,
    color: '#EF4444',
    textAlign: 'center',
    marginBottom: 10,
  },
  retryText: {
    color: '#4F46E5',
    fontWeight: '600',
  },
  header: {
    padding: 24,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  schoolName: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#111827',
  },
  subtitle: {
    fontSize: 16,
    color: '#6B7280',
    marginTop: 4,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    paddingBottom: 8,
    justifyContent: 'space-between',
  },
  statCard: {
    backgroundColor: '#FFFFFF',
    marginVertical: 8,
    borderRadius: 16,
    paddingVertical: 24,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    alignItems: 'center',
  },
  statTitle: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 6,
  },
  statValue: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#111827',
  },
  section: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 20,
    borderRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 8,
    elevation: 2,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 16,
  },
  feeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  feeItem: {
    alignItems: 'center',
  },
  feeLabel: {
    fontSize: 14,
    color: '#6B7280',
    fontWeight: '500',
  },
  feeValue: {
    fontSize: 20,
    fontWeight: 'bold',
    marginTop: 4,
  },
  eventItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  eventDot: {
    fontSize: 20,
    color: '#4F46E5',
    marginRight: 8,
    lineHeight: 20,
  },
  eventText: {
    fontSize: 15,
    color: '#111827',
    flex: 1,
  },
});

export default DirectorDashboard;
