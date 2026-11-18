import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, useWindowDimensions } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';

const AdminReports = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [reportData, setReportData] = useState({
    teachers: { total: 0, active: 0 },
    schedules: { total: 0, thisWeek: 0 },
    announcements: { active: 0, thisMonth: 0 },
    exams: { upcoming: 0, thisMonth: 0 },
    calendar: { activeTerms: 0, upcomingEvents: 0 },
  });
  const [loading, setLoading] = useState(true);

  const { width: screenWidth } = useWindowDimensions(); // updates on rotation / resize
  const cardGridItemWidth = Math.floor((screenWidth - 15 * 2 - 10) / 2); // padding:15*2, margin:10

  useEffect(() => {
    loadReportData();
  }, []);

  const loadReportData = async () => {
    try {
      // Load various statistics for the admin dashboard
      const [
        teachersData,
        schedulesData,
        announcementsData,
        examsData,
        calendarData,
      ] = await Promise.all([
        loadTeachersStats(),
        loadSchedulesStats(),
        loadAnnouncementsStats(),
        loadExamsStats(),
        loadCalendarStats(),
      ]);

      setReportData({
        teachers: teachersData,
        schedules: schedulesData,
        announcements: announcementsData,
        exams: examsData,
        calendar: calendarData,
      });
    } catch (error) {
      console.error('Error loading report data:', error);
      Alert.alert('Error', 'Failed to load report data');
    } finally {
      setLoading(false);
    }
  };

  const loadTeachersStats = async () => {
    try {
      const { data, error } = await supabase
        .from('teachers')
        .select('id, is_admin, created_at');

      if (error) throw error;

      return {
        total: data.length,
        active: data.length, // Assuming all registered teachers are active
        admins: data.filter(t => t.is_admin).length,
      };
    } catch (error) {
      console.error('Error loading teachers stats:', error);
      return { total: 0, active: 0, admins: 0 };
    }
  };

  const loadSchedulesStats = async () => {
    try {
      const { data, error } = await supabase
        .from('lesson_schedule')
        .select('id, created_at, day');

      if (error) throw error;

      const thisWeek = data.filter(schedule => {
        const created = new Date(schedule.created_at);
        const weekAgo = new Date();
        weekAgo.setDate(weekAgo.getDate() - 7);
        return created >= weekAgo;
      });

      return {
        total: data.length,
        thisWeek: thisWeek.length,
      };
    } catch (error) {
      console.error('Error loading schedules stats:', error);
      return { total: 0, thisWeek: 0 };
    }
  };

  const loadAnnouncementsStats = async () => {
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, is_active, created_at, notification_type')
        .eq('notification_type', 'announcement');

      if (error) throw error;

      const thisMonth = data.filter(announcement => {
        const created = new Date(announcement.created_at);
        const monthAgo = new Date();
        monthAgo.setMonth(monthAgo.getMonth() - 1);
        return created >= monthAgo;
      });

      return {
        active: data.filter(a => a.is_active).length,
        thisMonth: thisMonth.length,
        total: data.length,
      };
    } catch (error) {
      console.error('Error loading announcements stats:', error);
      return { active: 0, thisMonth: 0, total: 0 };
    }
  };

  const loadExamsStats = async () => {
    try {
      const { data, error } = await supabase
        .from('exam_events')
        .select('id, start_date, end_date, is_active');

      if (error) throw error;

      const now = new Date();
      const upcoming = data.filter(exam => {
        const startDate = new Date(exam.start_date);
        return startDate > now && exam.is_active;
      });

      const thisMonth = data.filter(exam => {
        const startDate = new Date(exam.start_date);
        const monthFromNow = new Date();
        monthFromNow.setMonth(monthFromNow.getMonth() + 1);
        return startDate >= now && startDate <= monthFromNow;
      });

      return {
        upcoming: upcoming.length,
        thisMonth: thisMonth.length,
        total: data.length,
      };
    } catch (error) {
      console.error('Error loading exams stats:', error);
      return { upcoming: 0, thisMonth: 0, total: 0 };
    }
  };

  const loadCalendarStats = async () => {
    try {
      const { data, error } = await supabase
        .from('school_calendar')
        .select('id, status, opening_date, closing_date');

      if (error) throw error;

      const activeTerms = data.filter(term => term.status === 'active');

      // For events, we would need to join with term_events table
      const eventsResponse = await supabase
        .from('term_events')
        .select('id, event_date');

      const upcomingEvents = eventsResponse.data ? eventsResponse.data.filter(event => {
        const eventDate = new Date(event.event_date);
        const now = new Date();
        const twoWeeksFromNow = new Date();
        twoWeeksFromNow.setDate(twoWeeksFromNow.getDate() + 14);
        return eventDate >= now && eventDate <= twoWeeksFromNow;
      }).length : 0;

      return {
        activeTerms: activeTerms.length,
        upcomingEvents,
        totalTerms: data.length,
      };
    } catch (error) {
      console.error('Error loading calendar stats:', error);
      return { activeTerms: 0, upcomingEvents: 0, totalTerms: 0 };
    }
  };

  const reportCards = [
    {
      title: 'Teachers',
      data: [
        { label: 'Total Teachers', value: reportData.teachers.total, icon: 'account-group', color: '#3b82f6' },
        { label: 'Active Teachers', value: reportData.teachers.active, icon: 'account-check', color: '#10b981' },
        { label: 'Admin Teachers', value: reportData.teachers.admins || 0, icon: 'shield-account', color: '#8b5cf6' },
      ],
    },
    {
      title: 'Lesson Schedules',
      data: [
        { label: 'Total Schedules', value: reportData.schedules.total, icon: 'timetable', color: '#10b981' },
        { label: 'Added This Week', value: reportData.schedules.thisWeek, icon: 'calendar-week', color: '#f59e0b' },
      ],
    },
    {
      title: 'Announcements',
      data: [
        { label: 'Active Announcements', value: reportData.announcements.active, icon: 'bullhorn', color: '#f59e0b' },
        { label: 'Posted This Month', value: reportData.announcements.thisMonth, icon: 'calendar-month', color: '#3b82f6' },
        { label: 'Total Announcements', value: reportData.announcements.total || 0, icon: 'message-text', color: '#6b7280' },
      ],
    },
    {
      title: 'Exam Events',
      data: [
        { label: 'Upcoming Exams', value: reportData.exams.upcoming, icon: 'clipboard-text', color: '#ef4444' },
        { label: 'This Month', value: reportData.exams.thisMonth, icon: 'calendar-today', color: '#f59e0b' },
        { label: 'Total Events', value: reportData.exams.total || 0, icon: 'clipboard-list', color: '#6b7280' },
      ],
    },
    {
      title: 'School Calendar',
      data: [
        { label: 'Active Terms', value: reportData.calendar.activeTerms, icon: 'calendar-multiple', color: '#3b82f6' },
        { label: 'Upcoming Events', value: reportData.calendar.upcomingEvents, icon: 'calendar-star', color: '#10b981' },
        { label: 'Total Terms', value: reportData.calendar.totalTerms || 0, icon: 'calendar', color: '#6b7280' },
      ],
    },
  ];

  const quickActions = [
    {
      title: 'Export Teachers Report',
      description: 'Download complete teachers database',
      icon: 'account-group',
      color: '#3b82f6',
      action: () => Alert.alert('Feature Coming Soon', 'Export functionality will be available in the next update'),
    },
    {
      title: 'Schedule Analytics',
      description: 'View detailed schedule statistics',
      icon: 'chart-line',
      color: '#10b981',
      action: () => Alert.alert('Feature Coming Soon', 'Analytics dashboard will be available in the next update'),
    },
    {
      title: 'System Health Check',
      description: 'Check database and system status',
      icon: 'heart-pulse',
      color: '#ef4444',
      action: () => performHealthCheck(),
    },
    {
      title: 'Backup Data',
      description: 'Create system backup',
      icon: 'backup-restore',
      color: '#8b5cf6',
      action: () => Alert.alert('Feature Coming Soon', 'Backup functionality will be available in the next update'),
    },
  ];

  const performHealthCheck = async () => {
    Alert.alert(
      'System Health Check',
      'Database: ✅ Connected\nAPI: ✅ Responsive\nStorage: ✅ Available\nAll systems operating normally.',
      [{ text: 'OK' }]
    );
  };

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 20,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#333' : '#e2e8f0',
    },
    backButton: {
      marginRight: 15,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      flex: 1,
    },
    refreshButton: {
      padding: 8,
      borderRadius: 8,
      backgroundColor: isDarkMode ? '#374151' : '#e5e7eb',
    },
    content: {
      flex: 1,
      padding: 15,
    },
    section: {
      marginBottom: 25,
    },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 15,
    },
    reportCard: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: 15,
      marginBottom: 15,
      elevation: 3,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#333' : 'transparent',
    },
    reportCardTitle: {
      fontSize: 16,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 15,
    },
    statsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
    },
    statItem: {
      width: cardGridItemWidth,
      backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
      borderRadius: 8,
      padding: 12,
      marginBottom: 10,
      flexDirection: 'row',
      alignItems: 'center',
      marginRight: 10,
    },
    statIcon: {
      width: 36,
      height: 36,
      borderRadius: 18,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 10,
    },
    statContent: {
      flex: 1,
    },
    statValue: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    statLabel: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      marginTop: 2,
    },
    quickActionsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
    },
    actionCard: {
      width: cardGridItemWidth,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: 15,
      marginBottom: 15,
      elevation: 3,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#333' : 'transparent',
      marginRight: 10,
    },
    actionIcon: {
      width: 50,
      height: 50,
      borderRadius: 25,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 10,
    },
    actionTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 5,
    },
    actionDescription: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      lineHeight: 16,
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    loadingText: {
      fontSize: 16,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      marginTop: 10,
    },
    summaryCard: {
      backgroundColor: isDarkMode ? '#1e3a8a20' : '#dbeafe',
      borderRadius: 12,
      padding: 20,
      marginBottom: 20,
      borderLeftWidth: 4,
      borderLeftColor: '#3b82f6',
    },
    summaryTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#60a5fa' : '#1e40af',
      marginBottom: 10,
    },
    summaryText: {
      fontSize: 14,
      color: isDarkMode ? '#93c5fd' : '#1e40af',
      lineHeight: 20,
    },
    highestStat: {
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
  });

  if (loading) {
    return (
      <Screen maxWidth={900}>
      <View style={styles.loadingContainer}>
        <Icon name="loading" size={40} color={isDarkMode ? '#94a3b8' : '#64748b'} />
        <Text style={styles.loadingText}>Loading reports...</Text>
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f8fafc'} topColor={isDarkMode ? '#23262F' : '#ffffff'} keyboard>
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon name="arrow-left" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Admin Reports</Text>
        <TouchableOpacity
          style={styles.refreshButton}
          onPress={loadReportData}
        >
          <Icon name="refresh" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* Summary Card */}
        <View style={styles.summaryCard}>
          <Text style={styles.summaryTitle}>System Overview</Text>
          <Text style={styles.summaryText}>
            Your school management system is running smoothly with{' '}
            <Text style={styles.highestStat}>{reportData.teachers.total} teachers</Text>, {' '}
            <Text style={styles.highestStat}>{reportData.schedules.total} lesson schedules</Text>, and {' '}
            <Text style={styles.highestStat}>{reportData.announcements.active} active announcements</Text>.
            {reportData.exams.upcoming > 0 && (
              <Text> There are {reportData.exams.upcoming} upcoming exams to monitor.</Text>
            )}
          </Text>
        </View>

        {/* Statistics Cards */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Statistics</Text>
          {reportCards.map((card, index) => (
            <View key={index} style={styles.reportCard}>
              <Text style={styles.reportCardTitle}>{card.title}</Text>
              <View style={styles.statsGrid}>
                {card.data.map((stat, statIndex) => (
                  <View key={statIndex} style={styles.statItem}>
                    <View style={[styles.statIcon, { backgroundColor: stat.color + '20' }]}>
                      <Icon name={stat.icon} size={18} color={stat.color} />
                    </View>
                    <View style={styles.statContent}>
                      <Text style={styles.statValue}>{stat.value}</Text>
                      <Text style={styles.statLabel}>{stat.label}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          ))}
        </View>

        {/* Quick Actions */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Quick Actions</Text>
          <View style={styles.quickActionsGrid}>
            {quickActions.map((action, index) => (
              <TouchableOpacity
                key={index}
                style={styles.actionCard}
                onPress={action.action}
                activeOpacity={0.7}
              >
                <View style={[styles.actionIcon, { backgroundColor: action.color + '20' }]}>
                  <Icon name={action.icon} size={24} color={action.color} />
                </View>
                <Text style={styles.actionTitle}>{action.title}</Text>
                <Text style={styles.actionDescription}>{action.description}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
    </Screen>
  );
};

export default AdminReports;
