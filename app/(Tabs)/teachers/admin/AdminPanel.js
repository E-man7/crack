import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Dimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../../ThemeContext';
import supabase from '../../../supabase';

const AdminPanel = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [userInfo, setUserInfo] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    checkAdminStatus();
  }, []);

  const checkAdminStatus = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        // Method 1: Try TSC number from user metadata first
        const tscNumber = user.user_metadata?.tsc_number;
        let teacherData = null;
        let error = null;

        if (tscNumber) {
          console.log('AdminPanel - Trying TSC number:', tscNumber);
          const result = await supabase
            .from('teachers')
            .select('*')
            .eq('tsc_number', tscNumber)
            .maybeSingle(); // Use maybeSingle() instead of single() to handle 0 rows

          teacherData = result.data;
          error = result.error;
        }

        // Method 2: Fallback to UUID if TSC number didn't work
        if (!teacherData && !error) {
          console.log('AdminPanel - TSC lookup failed, trying UUID:', user.id);
          const result = await supabase
            .from('teachers')
            .select('*')
            .eq('uuid_id', user.id)
            .maybeSingle(); // Use maybeSingle() to handle 0 rows

          teacherData = result.data;
          error = result.error;
        }

        if (error) {
          console.error('AdminPanel - Error checking admin status:', error);
          Alert.alert('Error', 'Failed to verify admin permissions');
          return;
        }

        if (teacherData) {
          setUserInfo(teacherData);
          setIsAdmin(teacherData?.is_admin || false);
          console.log('AdminPanel - Admin status:', teacherData.is_admin);
          console.log('AdminPanel - Teacher found:', teacherData.name, teacherData.tsc_number);
          
          // Double-check admin access
          if (!teacherData.is_admin) {
            Alert.alert('Access Denied', 'You do not have admin permissions to access this panel.');
            navigation.goBack();
          }
        } else {
          console.log('AdminPanel - No teacher record found for user');
          Alert.alert('Error', 'Teacher record not found');
          navigation.goBack();
        }
      }
    } catch (error) {
      console.error('AdminPanel - Error in checkAdminStatus:', error);
      Alert.alert('Error', 'An unexpected error occurred');
      navigation.goBack();
    } finally {
      setLoading(false);
    }
  };

  const adminMenuItems = [
    {
      title: 'School Calendar Management',
      description: 'Manage terms, holidays, and academic year',
      icon: 'calendar-multiple',
      screen: 'CalendarManagement',
      color: '#3b82f6',
    },
    {
      title: 'Term Events Management',
      description: 'Manage school trips, activities, holidays, and special events',
      icon: 'calendar-star',
      screen: 'TermEventsManagement',
      color: '#10b981',
    },
    {
      title: 'Lesson Schedule Management',
      description: 'Create and manage lesson schedules',
      icon: 'timetable',
      screen: 'ScheduleManagement',
      color: '#f59e0b',
    },
    {
      title: 'Teacher Announcements',
      description: 'Send announcements to all teachers',
      icon: 'bullhorn',
      screen: 'AnnouncementManagement',
      color: '#ef4444',
    },
    {
      title: 'Exam Events Management',
      description: 'Schedule and manage examinations',
      icon: 'clipboard-text',
      screen: 'ExamManagement',
      color: '#8b5cf6',
    },
    {
      title: 'File Upload Center',
      description: 'Upload schedules via PDF/CSV',
      icon: 'file-upload',
      screen: 'FileUploadCenter',
      color: '#06b6d4',
    },
    {
      title: 'Admin Reports',
      description: 'View administrative reports',
      icon: 'chart-line',
      screen: 'AdminReports',
      color: '#ec4899',
    },
  ];

  const windowWidth = Dimensions.get('window').width;

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
    },
    header: {
      padding: Math.max(14, windowWidth * 0.04),
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#333' : '#e2e8f0',
    },
    headerTitle: {
      fontSize: 24,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: Math.max(4, windowWidth * 0.01),
    },
    headerSubtitle: {
      fontSize: 14,
      color: isDarkMode ? '#94a3b8' : '#64748b',
    },
    content: {
      flex: 1,
      padding: Math.max(10, windowWidth * 0.03),
    },
    menuGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
    },
    menuItem: {
      width: windowWidth > 600 ? '32%' : '48%',
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: Math.max(10, windowWidth * 0.025),
      marginBottom: Math.max(10, windowWidth * 0.025),
      elevation: 3,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#333' : 'transparent',
    },
    menuIconContainer: {
      width: Math.max(40, windowWidth * 0.13),
      height: Math.max(40, windowWidth * 0.13),
      borderRadius: Math.max(20, windowWidth * 0.065),
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: Math.max(8, windowWidth * 0.02),
    },
    menuTitle: {
      fontSize: 16,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: Math.max(4, windowWidth * 0.01),
    },
    menuDescription: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      lineHeight: 16,
    },
    noAccessContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: Math.max(28, windowWidth * 0.08),
    },
    noAccessIcon: {
      marginBottom: Math.max(14, windowWidth * 0.04),
    },
    noAccessTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: Math.max(8, windowWidth * 0.02),
      textAlign: 'center',
    },
    noAccessText: {
      fontSize: 16,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      textAlign: 'center',
      lineHeight: 22,
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    loadingText: {
      fontSize: 16,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      marginTop: Math.max(8, windowWidth * 0.02),
    },
  });

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <Icon name="loading" size={40} color={isDarkMode ? '#94a3b8' : '#64748b'} />
        <Text style={styles.loadingText}>Checking permissions...</Text>
      </View>
    );
  }

  if (!isAdmin) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Admin Panel</Text>
          <Text style={styles.headerSubtitle}>Administrative Tools</Text>
        </View>
        <View style={styles.noAccessContainer}>
          <Icon 
            name="shield-alert" 
            size={80} 
            color={isDarkMode ? '#ef4444' : '#dc2626'} 
            style={styles.noAccessIcon}
          />
          <Text style={styles.noAccessTitle}>Access Denied</Text>
          <Text style={styles.noAccessText}>
            You don't have administrator privileges to access this section. 
            Please contact your school administrator if you believe this is an error.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Admin Panel</Text>
        <Text style={styles.headerSubtitle}>
          Welcome back, {userInfo?.name || 'Administrator'}
        </Text>
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.menuGrid}>
          {adminMenuItems.map((item, index) => (
            <TouchableOpacity
              key={index}
              style={styles.menuItem}
              onPress={() => navigation.navigate(item.screen)}
              activeOpacity={0.7}
            >
              <View style={[styles.menuIconContainer, { backgroundColor: item.color + '20' }]}>
                <Icon name={item.icon} size={24} color={item.color} />
              </View>
              <Text style={styles.menuTitle}>{item.title}</Text>
              <Text style={styles.menuDescription}>{item.description}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    </View>
  );
};

export default AdminPanel;
