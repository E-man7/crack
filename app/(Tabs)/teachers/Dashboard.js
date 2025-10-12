import React, { useEffect, useState, useRef } from 'react';
import { 
  View, Text, StyleSheet, SafeAreaView, Image, FlatList, TouchableOpacity, 
  Modal, ActivityIndicator, Alert, Switch, StatusBar, ScrollView, Platform,
  Dimensions
} from 'react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { LineChart } from 'react-native-chart-kit';
import supabase from '../../supabase';
import profileUpload from '../../profileUpload'; // adjust path as needed
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialIcons';
import * as Notifications from 'expo-notifications';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../ThemeContext';
import { getCurrentUserSchoolId, filterBySchoolId } from '../../../utils/schoolFilter';

const screenWidth = Dimensions.get('window').width;
const chartWidth = Math.max(Math.min(screenWidth - 40, 600), 250); // min 250, max 600
const modalWidth = Math.min(screenWidth * 0.95, 400);
const profileImageSize = Math.min(90, screenWidth * 0.22);
const avatarImageSize = Math.min(70, screenWidth * 0.16);

// Add days and todayName logic (keep in sync with Timetable.js)
const days = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const todayIdx = new Date().getDay(); // 0=Sunday, 1=Monday, ...
const todayName = days[(todayIdx + 6) % 7]; // shift so Monday=0

const styles = StyleSheet.create({
  container: {
    flex: 1,
    fontFamily: 'CaliforniaFB',
    backgroundColor: '#49AAAE',
  },
  safeArea: {
    flex: 1,
    fontFamily: 'CaliforniaFB',
    backgroundColor: 'transparent',
  },
  headerContainer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    padding: 16,
  },
  darkModeToggle: {
    position: 'absolute',
    right: 20,
    top: 10,
    padding: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)', // match Home dark
  },
  dashboardHeader: {
    fontSize: 26,
    color: '#212529', // match Home dark
    fontFamily: 'CaliforniaFB',
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  profileSection: {
    backgroundColor: '#037f8c', // blue for dark mode, original for light
    padding: 26,
    marginBottom: 16,
    shadowColor: '#037f8c', // blue for dark mode, original for light
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 12,
    borderRadius: 30,
    marginHorizontal: 20,
    overflow: 'hidden',
    marginTop: 12,
    fontFamily: 'CaliforniaFB',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  scheduleSection: {
    backgroundColor: '#FFFFFF',
    padding: 20,
    borderRadius: 20,
    marginBottom: 16,
    shadowColor: '#037f8c',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 14,
    elevation: 10,
    borderLeftWidth: 0,
    borderLeftColor: 'transparent',
    minHeight: Math.max(180, screenWidth * 0.35),
  },
  scheduleList: {
    // Add vertical spacing for the lesson cards
    marginTop: 8,
  },
  lessonItem: {
    backgroundColor: 'rgba(255,255,255,0.95)',
    padding: 16,
    borderRadius: 12,
    marginBottom: 12,
    minHeight: 80,
    borderLeftWidth: 4,
    borderLeftColor: '#037f8c',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  lessonDay: {
    fontSize: 16,
    color: '#037f8c',
    marginBottom: 4,
    fontFamily: 'CaliforniaFB',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  lessonSubject: {
    fontSize: 14,
    color: '#333',
    marginBottom: 4,
    fontFamily: 'CaliforniaFB',
    fontWeight: '600',
  },
  lessonTime: {
    fontSize: 14,
    color: '#666',
    fontFamily: 'CaliforniaFB',
    fontStyle: 'italic',
  },
  analysisSection: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 20,
    marginBottom: 16,
    shadowColor: '#037f8c',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 14,
    elevation: 5,
    borderTopWidth: 0,
    borderTopColor: 'transparent',
  },
  header: {
    fontSize: 20,
    marginBottom: 12,
    color: '#037f8c',
    fontFamily: 'CaliforniaFB',
    letterSpacing: 0.3,
    position: 'relative',
    paddingBottom: 8,
    borderBottomWidth: 2,
    borderBottomColor: 'rgba(3, 127, 140, 0.3)', // blue for dark, original for light
  },
  profileContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  imageContainer: {
    marginRight: 16,
    position: 'relative',
    marginBottom: 15,
    marginTop: -15,
  },
  profileImage: {
    width: profileImageSize,
    height: profileImageSize,
    borderRadius: profileImageSize / 2,
    backgroundColor: '#DDD',
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  uploadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: profileImageSize / 2,
  },
  infoContainer: {
    flex: 1,
    marginBottom: 15,
    marginTop: -15,
  },
  label: {
    fontSize: 16,
    marginBottom: 6,
    color: '#FFF', // match Home dark
    fontFamily: 'CaliforniaFB',
  },
  value: {
    color: '#FFF',
    fontFamily: 'CaliforniaFB',
    fontSize: 20,
    fontWeight: '800',
  },
  row: { flexDirection: 'row' },
  cell: { minWidth: 90, padding: 8, borderWidth: 1, borderColor: '#ccc', alignItems: 'center', justifyContent: 'center' },
  headerCell: { backgroundColor: '#e2e8f0', fontWeight: 'bold', textAlign: 'center' },
  bold: { fontWeight: 'bold', textAlign: 'center' },
  lessonBox: { backgroundColor: '#e0f2fe', borderRadius: 6, padding: 4, alignItems: 'center' },
  lessonType: { fontSize: 12, color: '#334155' },
  lessonTime: { fontSize: 12, color: '#64748b' },
  empty: { color: '#cbd5e1', textAlign: 'center' },
  lessonStream: { fontSize: 12, color: '#2563eb' },
  lessonGrade: { fontSize: 12, color: '#16a34a' },
  todayHeader: { backgroundColor: '#fde68a' }, // yellow-200
  todayCell: { backgroundColor: '#fef9c3' },   // yellow-100
  notificationCardTitle: {
    fontSize: 18,
    marginBottom: 8,
    color: '#037f8c', // match Home dark
    fontFamily: 'CaliforniaFB',
    letterSpacing: 0.3,
  },
  notificationCardText: {
    fontSize: 14,
    color: '#555',
    fontFamily: 'CaliforniaFB',
    lineHeight: 20,
  },
  errorText: {
    color: '#FF6B6B',
    fontSize: 14,
    fontFamily: 'CaliforniaFB',
    textAlign: 'center',
    paddingVertical: 8,
  },
  modalContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  modalContent: {
    width: modalWidth,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.3,
    shadowRadius: 15,
    elevation: 10,
    alignSelf: 'center',
    maxWidth: 500,
  },
  modalTitle: {
    fontSize: 20,
    marginBottom: 20,
    textAlign: 'center',
    color: '#037f8c', // match Home dark
    fontFamily: 'CaliforniaFB',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F5F5', // match Home dark
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0', // match Home dark
  },
  modalOptionText: {
    marginLeft: 15,
    fontSize: 16,
    fontFamily: 'CaliforniaFB',
    color: '#2C3E50', // match Home dark
  },
  avatarSectionTitle: {
    marginTop: 15,
    marginBottom: 10,
    fontSize: 16,
    color: '#037f8c', // match Home dark
    fontFamily: 'CaliforniaFB',
    textAlign: 'center',
  },
  avatarList: {
    paddingVertical: 10,
  },
  avatarImage: {
    width: avatarImageSize,
    height: avatarImageSize,
    borderRadius: avatarImageSize / 2,
    marginRight: 15,
    borderWidth: 3,
    borderColor: '#037f8c', // match Home dark
  },
  modalCloseButton: {
    marginTop: 20,
    padding: 12,
    backgroundColor: '#037f8c', // match Home dark
    borderRadius: 8,
    alignItems: 'center',
    shadowColor: '#000', // match Home dark
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  modalCloseButtonText: {
    color: 'white',
    fontSize: 16,
    fontFamily: 'CaliforniaFB',
    letterSpacing: 0.5,
  },
  reminderToggleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reminderToggleText: {
    marginRight: 8,
    color: '#037f8c',
    fontSize: 14,
    fontFamily: 'CaliforniaFB',
  },
  lessonHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  announcementCardContainer: {
    backgroundColor: '#FFFFFF', 
    padding: 18,
    marginBottom: 16,
    marginHorizontal: 4,
    shadowColor: '#037f8c',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.18,
    shadowRadius: 7,
    elevation: 5,
    borderRadius: 18, // <-- add this for rounded corners
  },
  welcomeContainer: {
    paddingHorizontal: 30,
    paddingTop: 20,
    paddingBottom: 10,
    marginBottom: -10,
  },
  welcomeText: {
    fontSize: 17,
    color: '#FFF',
    fontFamily: 'CaliforniaFB',
    textAlign: 'left',
    lineHeight: 26,
    textShadowColor: 'rgba(0,0,0,0.1)', // match Home dark
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  teacherName: {
    fontWeight: 'bold',
    textTransform: 'capitalize',
  },
  highlightLesson: {
    borderColor: '#facc15', // yellow-400
    borderWidth: 2,
    backgroundColor: '#fef9c3', // yellow-100
    shadowColor: '#facc15',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 3,
  },
});

const dynamicStyles = {
  container: {},
  safeArea: {},
  welcomeText: {},
  profileSection: {},
  uploadingOverlay: {},
  profileImage: {},
  infoContainer: {},
  label: {},
  value: {},
  scheduleSection: {},
  analysisSection: {},
  announcementCardContainer: {},
  notificationCardTitle: {},
  notificationCardText: {},
  modalContent: {},
  modalTitle: {},
  modalOptionText: {},
  avatarSectionTitle: {},
  avatarImage: {},
  modalCloseButton: {},
  modalCloseButtonText: {},
  // Add any other keys you use in your JSX
};

// Helper: Convert period number to start/end times
const getPeriodTime = (period) => {
  const schedule = {
    1: { start: '08:00', end: '08:40' },
    2: { start: '08:45', end: '09:25' },
    3: { start: '09:30', end: '10:10' },
    4: { start: '10:30', end: '11:10' },
    5: { start: '11:15', end: '11:55' },
    6: { start: '12:00', end: '12:40' },
    7: { start: '14:00', end: '14:40' },
    8: { start: '14:45', end: '15:25' },
  };
  return schedule[period] || { start: '08:00', end: '09:00' };
};

const ProfileScreen = () => {
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const [teacher, setTeacher] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tscNumber, setTscNumber] = useState(null);
  const [lessonSchedule, setLessonSchedule] = useState([]);
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [userType, setUserType] = useState('teacher');
  const [avatars, setAvatars] = useState([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [showImagePickerModal, setShowImagePickerModal] = useState(false);
  const [subjects, setSubjects] = useState([]);
  const [selectedSubject, setSelectedSubject] = useState('');
  const [randomSubject, setRandomSubject] = useState('');
  const [subjectPerformance, setSubjectPerformance] = useState([]);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [lessonRemindersEnabled, setLessonRemindersEnabled] = useState(true);
  const [loadingPreferences, setLoadingPreferences] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const notificationListener = useRef();
  const responseListener = useRef();
  const { isDarkMode } = useTheme(); 
  const notificationsScheduledRef = useRef(false);
  const [showAllLessons, setShowAllLessons] = useState(false); // <-- Add this line
  const [schoolId, setSchoolId] = useState(null);
  const [userSchoolId, setUserSchoolId] = useState(null); // Track user's school_id

  useEffect(() => {
    if (Platform.OS === 'web') return;
    
    const requestPermissions = async () => {
      try {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(
            'Notification Permission',
            'Please enable notifications to receive lesson reminders',
            [{ text: 'OK' }]
          );
        }
      } catch (error) {
        console.warn('Failed to request notification permissions:', error);
      }
    };
    
    requestPermissions();
    
    return () => {
      if (notificationListener.current) {
        notificationListener.current.remove();
      }
      if (responseListener.current) {
        responseListener.current.remove();
      }
    };
  }, []);

  
  useEffect(() => {
    notificationListener.current = Notifications.addNotificationReceivedListener(notification => {
      console.log('Notification received:', notification);
    });

    responseListener.current = Notifications.addNotificationResponseReceivedListener(response => {
      console.log('Notification response:', response);
    });

    return () => {
      if (notificationListener.current) {
        notificationListener.current.remove();
      }
      if (responseListener.current) {
        responseListener.current.remove();
      }
    };
  }, []);


  useEffect(() => {
    if (!lessonRemindersEnabled || !lessonSchedule.length || !isFocused || Platform.OS === 'web') return;

    // Cancel all notifications and reschedule on every schedule change
    let isMounted = true;
    const scheduledNotificationIds = [];

    const scheduleReminders = async () => {
      try {
        await Notifications.cancelAllScheduledNotificationsAsync();

        // Use a Set to avoid duplicate notifications for the same lesson time
        const scheduledTimes = new Set();
        let notificationCount = 0;

        for (const lesson of lessonSchedule) {
          // Only schedule for lessons belonging to this teacher (if tsc_number is present)
          if (lesson.tsc_number && lesson.tsc_number !== tscNumber) continue;

          const [hours, minutes] = lesson.start_time.split(':').map(Number);
          const lessonDay = getExpoWeekday(lesson.day);

          // Calculate notification time 5 minutes before lesson
          let notifHour = hours;
          let notifMinute = minutes - 5;
          if (notifMinute < 0) {
            notifHour = notifHour - 1;
            notifMinute = 60 + notifMinute;
            if (notifHour < 0) notifHour = 23;
          }

          // Prevent duplicates
          const key = `${lessonDay}-${notifHour}-${notifMinute}-${lesson.subject}`;
          if (scheduledTimes.has(key)) continue;
          scheduledTimes.add(key);

          // Only schedule if within Expo's notification limit
          if (notificationCount >= 64) {
            if (notificationCount === 64) {
              console.warn('Expo notification limit reached (64). Some lessons will not have reminders.');
            }
            continue;
          }

          // Only schedule for future times today, otherwise let repeats handle future weeks
          const now = new Date();
          const todayExpoWeekday = now.getDay() === 0 ? 1 : now.getDay() + 1; // Expo: 1=Sunday, 2=Monday, ..., 7=Saturday
          let shouldSchedule = true;
          if (lessonDay === todayExpoWeekday) {
            if (
              notifHour < now.getHours() ||
              (notifHour === now.getHours() && notifMinute <= now.getMinutes())
            ) {
              // Time has already passed today, skip scheduling for today
              shouldSchedule = false;
            }
          }

          if (shouldSchedule) {
            const id = await Notifications.scheduleNotificationAsync({
              content: {
                title: 'Upcoming Lesson',
                body: `Your ${lesson.subject} class starts in 5 minutes`,
                sound: true,
                priority: Notifications.AndroidNotificationPriority.HIGH,
              },
              trigger: {
                weekday: lessonDay,
                hour: notifHour,
                minute: notifMinute,
                repeats: true,
              },
            });
            scheduledNotificationIds.push(id);
            notificationCount++;
          }
        }
        notificationsScheduledRef.current = true;
      } catch (error) {
        console.warn('Notification scheduling failed:', error);
      }
    };

    scheduleReminders();

    return () => {
      if (isMounted && Platform.OS !== 'web') {
        try {
          Notifications.cancelAllScheduledNotificationsAsync();
        } catch (error) {
          console.warn('Failed to cancel notifications:', error);
        }
      }
      notificationsScheduledRef.current = false;
      isMounted = false;
    };
  }, [lessonSchedule, lessonRemindersEnabled, isFocused, tscNumber]);

  // Helper: Map day name to Expo weekday (1=Sunday, 2=Monday, ..., 7=Saturday)
  const getExpoWeekday = (dayName) => {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    // Expo: 1=Sunday, 2=Monday, ..., 7=Saturday
    const idx = days.findIndex(day => day.toLowerCase() === dayName.toLowerCase());
    return idx === 0 ? 1 : idx + 1;
  };

  // Fetch user preferences (including reminder settings)
  useEffect(() => {
    if (!tscNumber) return;

    const fetchUserPreferences = async () => {
      try {
        setLoadingPreferences(true);
        
        // Get the current authenticated user for RLS compliance
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        
        if (!user) {
          console.log('No authenticated user found for preferences');
          setLessonRemindersEnabled(true); // Default value
          return;
        }

        const { data, error } = await supabase
          .from('user_preferences')
          .select('lesson_reminders')
          .eq('user_id', tscNumber)
          .single();

        if (error && error.code !== 'PGRST116' && error.code !== 'OFFLINE_NO_CACHE') {
          // Log but don't throw for RLS errors, just use default
          if (error.code === '42501') {
            console.log('RLS policy restricting access to user preferences, using default');
            setLessonRemindersEnabled(true);
            return;
          }
          throw error; // Ignore "no rows" error and offline cache miss
        }
        
        // Set to stored preference or default to true
        setLessonRemindersEnabled(data?.lesson_reminders ?? true);
      } catch (error) {
        console.error('Error fetching user preferences:', error);
        if (error.code !== 'OFFLINE_NO_CACHE') {
          Alert.alert('Error', 'Failed to load user preferences');
        }
      } finally {
        setLoadingPreferences(false);
      }
    };

    fetchUserPreferences();
  }, [tscNumber]);

  // Save user preferences when they change
  useEffect(() => {
    if (!tscNumber || loadingPreferences) return;

    const saveUserPreferences = async () => {
      try {
        // Get the current authenticated user
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        
        if (!user) {
          throw new Error('No authenticated user found');
        }

        const { error } = await supabase
          .from('user_preferences')
          .upsert({
            user_id: tscNumber,
            lesson_reminders: lessonRemindersEnabled,
            updated_at: new Date().toISOString(),
          }, {
            onConflict: 'user_id'
          });

        if (error) throw error;
      } catch (error) {
        console.error('Error saving user preferences:', error);
        // Only revert and show alert if it's not an offline error
        if (error.code !== 'OFFLINE_NO_CACHE') {
          setLessonRemindersEnabled(prev => !prev);
          Alert.alert('Error', 'Failed to save reminder preference. Please try again.');
        }
      }
    };

    saveUserPreferences();
  }, [lessonRemindersEnabled, tscNumber]);

  // Fetch user session
  useEffect(() => {
    const fetchUserSession = async () => {
      try {
        if (!supabase) {
          throw new Error('Supabase client is not initialized');
        }

        const { data: { user }, error } = await supabase.auth.getUser();
        if (error) throw error;

        if (user) {
          setTscNumber(user.user_metadata?.tsc_number);
          setAvatarUrl(user.user_metadata?.avatar_url);
          setUserType(user.user_metadata?.user_type || 'teacher');
        }
      } catch (error) {
        console.error('Error fetching user session:', error);
        Alert.alert('Error', 'Failed to load user session. Please try again later.');
      }
    };

    fetchUserSession();
  }, []);

  // Fetch and set user's school_id using adm_no or tsc_number
  useEffect(() => {
    const fetchSchoolId = async () => {
      // Use tscNumber and/or adm_no if available
      let adm_no = null;
      let tsc_number = null;
      // Try to get from user session if possible
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        tsc_number = user.user_metadata?.tsc_number || null;
        adm_no = user.user_metadata?.adm_no || null;
      }
      // Use new API: pass both if available
      const id = await getCurrentUserSchoolId({ adm_no, tsc_number });
      setUserSchoolId(id);
      setSchoolId(id); // For backward compatibility in this file
    };
    fetchSchoolId();
  }, []);

  // Fetch teacher data, only display if school_id matches user's school_id
  useEffect(() => {
    if (!tscNumber || !userSchoolId) return;

    const fetchTeacherData = async () => {
      try {
        setLoading(true);
        const { data, error } = await supabase
          .from('teachers')
          .select('name, tsc_number, class_teacher, school_id')
          .eq('tsc_number', tscNumber)
          .single();

        if (error && error.code !== 'OFFLINE_NO_CACHE') {
          throw error;
        }
        
        if (data) {
          // Only set teacher if school_id matches user's schoolId
          if (data.school_id === userSchoolId) {
            setTeacher(data);
            // Check admin_roles for admin status
            const { data: adminRoleData, error: adminRoleError } = await supabase
              .from('admin_roles')
              .select('id')
              .eq('teacher_tsc_number', tscNumber)
              .maybeSingle();
            setIsAdmin(!!adminRoleData);
          } else {
            setTeacher(null);
            setIsAdmin(false);
          }
        } else if (error?.code === 'OFFLINE_NO_CACHE') {
          Alert.alert(
            'Offline Mode', 
            'Your profile data is not available offline. Please connect to the internet to sync your data.',
            [{ text: 'OK' }]
          );
        }
      } catch (error) {
        console.error('Error fetching teacher data:', error);
        Alert.alert('Error', 'Failed to load teacher profile');
      } finally {
        setLoading(false);
      }
    };

    if (userType === 'teacher') {
      fetchTeacherData();
    }
  }, [tscNumber, userType, userSchoolId]);

  // Replace the existing lesson schedule fetch useEffect with this:
  useEffect(() => {
    const fetchLessonSchedule = async () => {
      try {
        setScheduleLoading(true);
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) {
          setScheduleError('User not authenticated');
          setLessonSchedule([]);
          return;
        }
        const tscNumber = user.user_metadata?.tsc_number;
        if (!tscNumber) {
          setScheduleError('TSC number not found');
          setLessonSchedule([]);
          return;
        }

        // Fetch teacher ID
        const { data: teacher, error: teacherError } = await supabase
          .from('teachers')
          .select('id, school_id')
          .eq('tsc_number', tscNumber)
          .single();
        if (teacherError || !teacher) {
          setScheduleError('Teacher record not found');
          setLessonSchedule([]);
          return;
        }

        // Fetch from TIMETABLE (not lesson_schedule)
        const { data: timetable, error: timetableError } = await supabase
          .from('timetable')
          .select(`
            day,
            period,
            subject,
            class_name,
            school_id
          `)
          .eq('teacher_id', teacher.id)
          .order('day', { ascending: true })
          .order('period', { ascending: true });

        if (timetableError) throw timetableError;

        // Filter by user's school
        let filtered = timetable;
        if (userSchoolId) {
          filtered = timetable.filter(item => item.school_id === userSchoolId);
        }

        // Map to expected lessonSchedule structure
        const mapped = filtered.map(lesson => {
          const time = getPeriodTime(lesson.period);
          return {
            day: lesson.day,
            start_time: time.start,
            end_time: time.end,
            subject: lesson.subject || '—',
            class: lesson.class_name || '—',
            tsc_number: tscNumber,
            school_id: lesson.school_id,
          };
        });

        setLessonSchedule(mapped);
        setScheduleError(null);
      } catch (error) {
        console.error('Error fetching timetable:', error);
        setScheduleError(error.message || 'Failed to load schedule');
        setLessonSchedule([]);
      } finally {
        setScheduleLoading(false);
      }
    };

    if (userType === 'teacher' && userSchoolId) {
      fetchLessonSchedule();
    }
  }, [userType, userSchoolId]);

  // Fetch subjects (no change needed unless you want to restrict subjects by school)
  useEffect(() => {
    const fetchSubjects = async () => {
      try {
        const { data, error } = await supabase
          .from('subjects')
          .select('subject_name')
          .order('subject_name', { ascending: true });

        if (error && error.code !== 'OFFLINE_NO_CACHE') {
          throw error;
        }
        
        if (data) {
          const subjectList = data.map(subject => subject.subject_name);
          setSubjects(subjectList);
          
          if (subjectList.length > 0) {
            const randomIndex = Math.floor(Math.random() * subjectList.length);
            setRandomSubject(subjectList[randomIndex]);
            setSelectedSubject(subjectList[randomIndex]);
          }
        } else if (error?.code === 'OFFLINE_NO_CACHE') {
          console.log('📱 Subjects not available offline');
          setSubjects([]);
        }
      } catch (error) {
        console.error('Error fetching subjects:', error);
        Alert.alert('Error', 'Failed to load subjects');
      }
    };

    if (userType === 'teacher') {
      fetchSubjects();
    }
  }, [userType]);
  useEffect(() => {
    if (!selectedSubject || !teacher?.class_teacher || !schoolId) return;

    const fetchSubjectPerformance = async () => {
      try {
        setAnalysisLoading(true);
        
        // Only fetch students in the same school
        const { data: students, error: studentsError } = await supabase
          .from('students')
          .select('adm_no, school_id')
          .eq('class', teacher.class_teacher)
          .eq('school_id', schoolId);

        if (studentsError && studentsError.code !== 'OFFLINE_NO_CACHE') {
          throw studentsError;
        }
        
        if (!students || !students.length) {
          setSubjectPerformance([]);
          return;
        }

        const studentAdmNos = students.map(student => student.adm_no);

        const { data: reports, error: reportsError } = await supabase
          .from('reports')
          .select('score, period')
          .in('adm_no', studentAdmNos)
          .eq('report_type', selectedSubject);

        if (reportsError && reportsError.code !== 'OFFLINE_NO_CACHE') {
          throw reportsError;
        }
        
        if (!reports || !reports.length) {
          setSubjectPerformance([]);
          return;
        }

        const periodData = {};
        reports.forEach(report => {
          if (!periodData[report.period]) {
            periodData[report.period] = { total: 0, count: 0 };
          }
          periodData[report.period].total += report.score;
          periodData[report.period].count += 1;
        });

        const performanceData = Object.keys(periodData).map(period => ({
          period,
          averageScore: Math.round(periodData[period].total / periodData[period].count)
        }));

        setSubjectPerformance(performanceData || []);
      } catch (error) {
        console.error('Error fetching subject performance:', error);
        setSubjectPerformance([]); // Ensure we set an empty array on error
        
        if (error.code === 'OFFLINE_NO_CACHE') {
          // Don't show error alert for offline cache miss
          console.log('📱 Subject performance data not available offline');
        } else {
          Alert.alert('Error', 'Failed to load subject performance data');
        }
      } finally {
        setAnalysisLoading(false);
      }
    };    
    fetchSubjectPerformance();
  }, [selectedSubject, teacher?.class_teacher, schoolId]);

  // Fetch avatars
  const fetchAvatars = async () => {
    try {
      setLoadingAvatars(true);
      const folder = userType === 'teacher' ? 'teachers' : 'students';
      
      const { data, error } = await supabase
        .storage
        .from('avatars')
        .list(folder, {
          limit: 100,
          offset: 0,
          sortBy: { column: 'name', order: 'asc' },
        });

      if (error) throw error;

      const avatarUrls = data.map(item => {
        const { data: { publicUrl } } = supabase
          .storage
          .from('avatars')
          .getPublicUrl(`${folder}/${item.name}`);
        
        return {
          name: item.name,
          uri: publicUrl
        };
      });

      setAvatars(avatarUrls);
    } catch (error) {
      console.error('Error fetching avatars:', error);
      Alert.alert('Error', 'Failed to load avatar options');
    } finally {
      setLoadingAvatars(false);
    }
  };

  // Image handling functions
  const pickFromGallery = async () => {
    try {
      setUploading(true);
      const result = await profileUpload.pickProfileFile(tscNumber, userType);
      if (result.success) {
        await updateAvatar(result.publicUrl);
        setShowImagePickerModal(false);
      } else {
        throw new Error(result.error || 'Failed to upload image');
      }
    } catch (error) {
      console.error('Error in image upload:', error);
      Alert.alert('Error', error.message || 'Failed to upload image');
    } finally {
      setUploading(false);
    }
  };

  const takePhoto = async () => {
    try {
      setUploading(true);
      const result = await profileUpload.takeProfilePhoto(tscNumber, userType);
      if (result.success) {
        await updateAvatar(result.publicUrl);
        setShowImagePickerModal(false);
      } else {
        throw new Error(result.error || 'Failed to upload image');
      }
    } catch (error) {
      console.error('Error in image upload:', error);
      Alert.alert('Error', error.message || 'Failed to upload image');
    } finally {
      setUploading(false);
    }
  };

  const selectAvatar = async (avatarUrl) => {
    try {
      setUploading(true);
      await updateAvatar(avatarUrl);
      setShowImagePickerModal(false);
    } catch (error) {
      console.error('Error selecting avatar:', error);
      Alert.alert('Error', 'Failed to update avatar');
    } finally {
      setUploading(false);
    }
  };

  const updateAvatar = async (url) => {
    const newAvatarUrl = `${url}?t=${Date.now()}`;
    setAvatarUrl(newAvatarUrl);
    
    // Use the standardized profileUpload function for database updates
    const result = await profileUpload.updateUserProfileImage(tscNumber, newAvatarUrl, userType);
    
    if (result.success) {
      Alert.alert('Success', 'Profile picture updated successfully!');
    } else {
      throw new Error(result.error || 'Failed to update profile image');
    }
  };


  // Render functions
  const renderNotificationCard = () => (
    <TouchableOpacity
      style={styles.notificationCard}
      onPress={() => navigation.navigate('Notifications')}
    >
      <Text style={styles.notificationCardTitle}>
        {userType === 'teacher' ? 'Make an Announcement' : 'View Announcements'}
      </Text>
      <Text style={styles.notificationCardText}>
        {userType === 'teacher' 
          ? 'Click here to send notifications to students or classes.'
          : 'Click here to view school announcements.'}
      </Text>
    </TouchableOpacity>
  );

  const renderProfileInfo = () => {
    if (userType === 'teacher') {
      return (
        <>
          <Text style={[styles.label, isDarkMode && { color: '#FFF' }]}>
            Name: <Text style={[styles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.name || 'N/A'}</Text>
          </Text>
          <Text style={[styles.label, isDarkMode && { color: '#FFF' }]}>
            TSC No: <Text style={[styles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.tsc_number || 'N/A'}</Text>
          </Text>
          <Text style={[styles.label, isDarkMode && { color: '#FFF' }]}>
            Class Teacher: <Text style={[styles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.class_teacher || 'N/A'}</Text>
          </Text>
        </>
      );
    } else {
      return (
        <>
          <Text style={[styles.label, isDarkMode && { color: '#FFF' }]}>
            Parent Name: <Text style={[styles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.name || 'N/A'}</Text>
          </Text>
          <Text style={[styles.label, isDarkMode && { color: '#FFF' }]}>
            Student: <Text style={[styles.value, isDarkMode && { color: '#FFF' }]}>[Student Name]</Text>
          </Text>
          <Text style={[styles.label, isDarkMode && { color: '#FFF' }]}>
            Class: <Text style={[styles.value, isDarkMode && { color: '#FFF' }]}>[Student Class]</Text>
          </Text>
        </>
      );
    }
  };

  // Add this helper to render a single lesson item in the new card style
  const renderLessonItem = ({ item }) => (
    <View style={[styles.lessonItem, isDarkMode && { backgroundColor: '#181A20', borderLeftColor: '#0984e3' }]}> 
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={[styles.lessonDay, isDarkMode && { color: '#FFF' }]}>{item.day}</Text>
        <Text style={[styles.lessonSubject, isDarkMode && { color: '#FFF' }]}>{item.subject}</Text>
      </View>
      <Text style={[styles.lessonTime, isDarkMode && { color: '#FFF' }]}>{item.start_time} - {item.end_time}</Text>
      {item.class ? (
        <Text style={[styles.lessonStream, isDarkMode && { color: '#FFF' }]}>Class: {item.class}</Text>
      ) : null}
    </View>
  );

  // Replace renderScheduleSection with the new layout for today's lessons only
  const renderScheduleSection = () => {
    // Filter today's lessons (excluding breaks/lunch)
    const todaysLessons = lessonSchedule
      .filter(
        l => l.day === todayName &&
        l.subject &&
        !/break|lunch/i.test(l.subject)
      );

    const visibleLessons = showAllLessons ? todaysLessons : todaysLessons.slice(0, 4);

    return (
      <View style={[styles.scheduleSection, dynamicStyles.scheduleSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
        <View style={styles.sectionHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text
              style={[styles.header, dynamicStyles.header, { borderBottomWidth: 0, marginBottom: 0 }, isDarkMode && { color: '#FFF' }]}
              // Use navigation.navigate for web-friendly back navigation
              onPress={() => navigation.navigate('Home')}
            >
              Lesson Schedule
            </Text>
            <Icon name="calendar-today" size={22} color={isDarkMode ? "#0984e3" : "#037f8c"} style={{ marginLeft: 8 }} />
          </View>
          <View style={styles.reminderToggleContainer}>
            <Text style={[styles.reminderToggleText, { color: isDarkMode ? "#0984e3" : "#037f8c" }]}>Reminders</Text>
            {loadingPreferences ? (
              <ActivityIndicator size="small" color={isDarkMode ? "#0984e3" : "#037f8c"} />
            ) : (
              <Switch
                value={lessonRemindersEnabled}
                onValueChange={() => setLessonRemindersEnabled(prev => !prev)}
                trackColor={{ false: "#767577", true: isDarkMode ? "#0984e3" : "#81b0ff" }}
                thumbColor={lessonRemindersEnabled ? (isDarkMode ? "#0984e3" : "#037f8c") : "#f4f3f4"}
                ios_backgroundColor={isDarkMode ? "#23262F" : "#3e3e3e"}
              />
            )}
          </View>
        </View>
        <View style={{
          height: 2,
          backgroundColor: isDarkMode ? '#0984e3' : 'rgba(3, 127, 140, 0.3)',
          width: 150,
          marginBottom: isDarkMode ? 21 : 12,
          borderRadius: 1
        }} />
        {scheduleLoading ? (
          <ActivityIndicator size="small" color="#037f8c" />
        ) : scheduleError ? (
          <Text style={[styles.errorText, { color: '#FF6B6B' }, isDarkMode && { color: '#FF6B6B' }]}>Error loading schedule: {scheduleError}</Text>
        ) : todaysLessons.length > 0 ? (
          <>
            <View style={styles.scheduleList}>
              {visibleLessons.map(item => (
                <View key={`${item.day}-${item.start_time}-${item.subject}`}>
                  {renderLessonItem({ item })}
                </View>
              ))}
            </View>
            {todaysLessons.length > 4 && (
              <TouchableOpacity
                style={{
                  alignSelf: 'center',
                  marginTop: 4,
                  paddingVertical: 6,
                  paddingHorizontal: 16,
                  borderRadius: 20,
                  backgroundColor: isDarkMode ? '#181A20' : '#e0f2fe',
                  borderWidth: 1,
                  borderColor: isDarkMode ? '#0984e3' : '#037f8c',
                  flexDirection: 'row',
                  alignItems: 'center'
                }}
                onPress={() => setShowAllLessons(v => !v)}
              >
                <Text style={{
                  color: isDarkMode ? '#0984e3' : '#037f8c',
                  fontFamily: 'CaliforniaFB',
                  fontWeight: 'bold',
                  fontSize: 15,
                  marginRight: 4
                }}>
                  {showAllLessons ? 'Show Less' : `Show All (${todaysLessons.length})`}
                </Text>
                <Icon
                  name={showAllLessons ? 'expand-less' : 'expand-more'}
                  size={20}
                  color={isDarkMode ? '#0984e3' : '#037f8c'}
                />
              </TouchableOpacity>
            )}
          </>
        ) : (
          <Text style={[styles.value, dynamicStyles.value, isDarkMode && { color: '#FFF' }]}>No lesson schedule found for today</Text>
        )}
      </View>
    );
  };

  const renderSubjectAnalysis = () => {
    if (!teacher?.class_teacher) return null;

    // Ensure we have valid data for the chart
    const safePerformanceData = Array.isArray(subjectPerformance) ? subjectPerformance : [];
    // Only include items with valid period and averageScore
    const validData = safePerformanceData.filter(item =>
      item && typeof item.period === 'string' && typeof item.averageScore === 'number'
    );

    // Sort periods chronologically (assuming period is a string like "Term 1", "Term 2", or a date)
    const sortedData = [...validData].sort((a, b) => {
      // Try to parse as date, fallback to string comparison
      const dateA = Date.parse(a.period);
      const dateB = Date.parse(b.period);
      if (!isNaN(dateA) && !isNaN(dateB)) return dateA - dateB;
      // If "Term X", sort by X
      const termA = a.period.match(/(\d+)/);
      const termB = b.period.match(/(\d+)/);
      if (termA && termB) return Number(termA[1]) - Number(termB[1]);
      return a.period.localeCompare(b.period);
    });

    const hasValidData = sortedData.length > 0;

    const chartData = hasValidData
      ? {
          labels: sortedData.map(item => item.period),
          datasets: [{
            data: sortedData.map(item => item.averageScore),
            color: (opacity = 1) => `rgba(128, 128, 128, ${opacity})`,
            strokeWidth: 2
          }]
        }
      : null;

    return (
      <View style={[styles.analysisSection, dynamicStyles.analysisSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
        <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' }}>
          <Text
            style={[styles.header, dynamicStyles.header, { borderBottomWidth: 0, marginBottom: 0 }, isDarkMode && { color: '#FFF' }]}
            // Use navigation.navigate for web-friendly back navigation
            onPress={() => navigation.navigate('Home')}
          >
            Subject Performance Analysis
          </Text>
          <Icon name="show-chart" size={22} color={isDarkMode ? "#0984e3" : "#037f8c"} style={{ marginLeft: 8 }} />
        </View>
        {/* Underline below header */}
        <View style={{
          height: 2,
          backgroundColor: isDarkMode ? '#0984e3' : 'rgba(3, 127, 140, 0.3)',
          width: 250,
          marginBottom: 12,
          borderRadius: 1
        }} />
        <View style={styles.subjectPickerContainer}>
          <Text style={[styles.pickerLabel, isDarkMode && { color: '#FFF' }]}>Select Subject:</Text>
          <Picker
            selectedValue={selectedSubject}
            style={[
              styles.subjectPicker,
              {
                color: isDarkMode ? '#FFF' : '#037f8c',
                backgroundColor: isDarkMode ? '#181A20' : '#FFFFFF'
              }
            ]}
            dropdownIconColor={isDarkMode ? '#0984e3' : '#037f8c'}
            onValueChange={(itemValue) => setSelectedSubject(itemValue)}
            mode="dropdown"
          >
            <Picker.Item label="Select a subject" value="" />
            {subjects.map(subject => (
              <Picker.Item key={subject} label={subject} value={subject} />
            ))}
          </Picker>
        </View>
  
        {analysisLoading ? (
          <ActivityIndicator size="small" color="#037f8c" />
        ) : hasValidData && chartData ? (
          <ScrollView
            horizontal
            contentContainerStyle={{ minWidth: chartWidth, paddingBottom: 8 }}
            showsHorizontalScrollIndicator={false}
          >
            <View style={styles.chartContainer}>
              <LineChart
                data={chartData}
                width={chartWidth}
                height={220}
                yAxisLabel=""
                yAxisSuffix="%"
                chartConfig={{
                  backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
                  backgroundGradientFrom: isDarkMode ? '#23262F' : '#FFFFFF',
                  backgroundGradientTo: isDarkMode ? '#23262F' : '#FFFFFF',
                  decimalPlaces: 0,
                  color: (opacity = 1) => isDarkMode 
                    ? `rgba(255,255,255,${opacity})` 
                    : `rgba(3, 127, 140, ${opacity})`,
                  labelColor: (opacity = 1) => isDarkMode 
                    ? `rgba(255,255,255,${opacity})` 
                    : `rgba(3, 127, 140, ${opacity})`,
                  style: {
                    borderRadius: 12
                  },
                  propsForDots: {
                    r: '6',
                    strokeWidth: '2',
                    stroke: isDarkMode ? '#FFF' : '#037f8c'
                  },
                  propsForBackgroundLines: {
                    strokeWidth: 1,
                    stroke: isDarkMode ? 'rgba(255,255,255,0.1)' : 'rgba(3, 127, 140, 0.2)'
                  }
                }}
                bezier
                style={{
                  marginVertical: 8,
                  borderRadius: 12,
                  backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF'
                }}
              />
              <Text style={[styles.chartNote, isDarkMode && { color: '#FFF' }]}> 
                {/* Always show "Average scores for ..." with "Average" bold */}
                <>
                  <Text style={{ fontWeight: 'bold' }}>Average</Text> scores for <Text style={{ fontWeight: 'bold' }}>{selectedSubject}</Text> in {teacher.class_teacher}
                </>
              </Text>
            </View>
          </ScrollView>
        ) : selectedSubject ? (
          <Text style={[styles.value, dynamicStyles.value, isDarkMode && { color: '#FFF' }]}> 
            {selectedSubject === randomSubject ? (
              `No performance data available for today's featured subject: ${selectedSubject}`
            ) : (
              `No performance data available for ${selectedSubject}`
            )}
          </Text>
        ) : (
          <Text style={[styles.value, dynamicStyles.value, isDarkMode && { color: '#FFF' }]}>Please select a subject to view performance</Text>
        )}
      </View>
    );
  };

  // Fetch user session
  useEffect(() => {
    const fetchUserSession = async () => {
      try {
        if (!supabase) {
          throw new Error('Supabase client is not initialized');
        }

        const { data: { user }, error } = await supabase.auth.getUser();
        if (error) throw error;

        if (user) {
          setTscNumber(user.user_metadata?.tsc_number);
          setAvatarUrl(user.user_metadata?.avatar_url);
          setUserType(user.user_metadata?.user_type || 'teacher');
        }
      } catch (error) {
        console.error('Error fetching user session:', error);
        Alert.alert('Error', 'Failed to load user session. Please try again later.');
      }
    };

    fetchUserSession();
  }, []);

  return (
    <LinearGradient 
      colors={isDarkMode ? ['#23262F', '#181A20'] : ['#49AAAE', '#AEF5F8']} 
      style={[styles.container, dynamicStyles.container]}
    >
      <StatusBar 
        backgroundColor={isDarkMode ? "#23262F" : "#037f8c"}
        barStyle={isDarkMode ? "light-content" : "dark-content"}
      />
      <SafeAreaView style={[styles.safeArea, dynamicStyles.safeArea]}>
        {/* Welcome Message */}
        <View style={styles.welcomeContainer}>
          <Text style={[styles.welcomeText, dynamicStyles.welcomeText]}>
            Welcome Back Teacher <Text style={styles.teacherName}>{teacher?.name?.split(' ')[0] || ''}</Text>, Ready to inspire?
          </Text>
        </View>

        <View style={[styles.profileSection, dynamicStyles.profileSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}>  
          {loading ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <View style={styles.profileContent}>
              <TouchableOpacity onPress={() => {
                fetchAvatars();
                setShowImagePickerModal(true);
              }}>
                <View style={styles.imageContainer}>
                  {uploading ? (
                    <View style={[styles.profileImage, styles.uploadingOverlay, dynamicStyles.uploadingOverlay]}>
                      <ActivityIndicator size="large" color="#FFF" />
                    </View>
                  ) : (
                    <Image
                      source={{ 
                        uri: avatarUrl || 'https://via.placeholder.com/150',
                        cache: 'reload'
                      }}
                      style={[styles.profileImage, dynamicStyles.profileImage]}
                      onError={() => setAvatarUrl(null)}
                    />
                  )}
                </View>
              </TouchableOpacity>
              <View style={[styles.infoContainer, dynamicStyles.infoContainer]}>
                <Text style={[styles.label, dynamicStyles.label, isDarkMode && { color: '#FFF' }]}>Name: <Text style={[styles.value, dynamicStyles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.name || 'N/A'}</Text></Text>
                <Text style={[styles.label, dynamicStyles.label, isDarkMode && { color: '#FFF' }]}>TSC No: <Text style={[styles.value, dynamicStyles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.tsc_number || 'N/A'}</Text></Text>
                <Text style={[styles.label, dynamicStyles.label, isDarkMode && { color: '#FFF' }]}>Class Teacher: <Text style={[styles.value, dynamicStyles.value, isDarkMode && { color: '#FFF' }]}>{teacher?.class_teacher || 'N/A'}</Text></Text>
              </View>
            </View>
          )}
        </View>

        {/* Scrollable content: FlatList for native, ScrollView for web */}
        {Platform.OS === 'web' ? (
          <ScrollView contentContainerStyle={styles.scrollContent} style={{flex: 1, minHeight: 0}}>
            {userType === 'teacher' && (
              <>
                <View style={[styles.scheduleSection, dynamicStyles.scheduleSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
                  {renderScheduleSection()}
                </View>
                <View style={[styles.analysisSection, dynamicStyles.analysisSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
                  {renderSubjectAnalysis()}
                </View>
              </>
            )}
            {/* Make the announcement card clickable for web */}
            <TouchableOpacity
              style={[styles.announcementCardContainer, dynamicStyles.announcementCardContainer, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}
              onPress={() => navigation.navigate('Notifications')}
              activeOpacity={0.8}
            >
              <Text style={[styles.notificationCardTitle, dynamicStyles.notificationCardTitle, isDarkMode && { color: '#FFF' }]}> 
                {userType === 'teacher' ? 'Make an Announcement' : 'View Announcements'}
              </Text>
              <Text style={[styles.notificationCardText, dynamicStyles.notificationCardText, isDarkMode && { color: '#FFF' }]}> 
                {userType === 'teacher' 
                  ? 'Click here to send notifications to students or classes.'
                  : 'Click here to view school announcements.'}
              </Text>
            </TouchableOpacity>
          </ScrollView>
        ) : (
          <FlatList
            data={[{}]}
            renderItem={() => (
              <>
                {userType === 'teacher' && (
                  <>
                    <View style={[styles.scheduleSection, dynamicStyles.scheduleSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
                      {renderScheduleSection()}
                    </View>
                    <View style={[styles.analysisSection, dynamicStyles.analysisSection, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
                      {renderSubjectAnalysis()}
                    </View>
                  </>
                )}
                {/* For native, keep as View wrapping TouchableOpacity */}
                <View style={[styles.announcementCardContainer, dynamicStyles.announcementCardContainer, isDarkMode && { backgroundColor: '#23262F' }, { shadowColor: '#0984e3' }]}> 
                  <TouchableOpacity
                    onPress={() => navigation.navigate('Notifications')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.notificationCardTitle, dynamicStyles.notificationCardTitle, isDarkMode && { color: '#FFF' }]}> 
                      {userType === 'teacher' ? 'Make an Announcement' : 'View Announcements'}
                    </Text>
                    <Text style={[styles.notificationCardText, dynamicStyles.notificationCardText, isDarkMode && { color: '#FFF' }]}> 
                      {userType === 'teacher' 
                        ? 'Click here to send notifications to students or classes.'
                        : 'Click here to view school announcements.'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
            keyExtractor={() => 'main-content'}
            contentContainerStyle={styles.scrollContent}
          />
        )}

        {/* Image Picker Modal */}
        <Modal
          visible={showImagePickerModal}
          transparent={true}
          animationType="slide"
          onRequestClose={() => setShowImagePickerModal(false)}
        >
          <View style={styles.modalContainer}>
            <View style={[styles.modalContent, dynamicStyles.modalContent]}>
              <Text style={[styles.modalTitle, dynamicStyles.modalTitle]}>Choose Profile Image</Text>
              
              
              {/*{/* HIDE: Gallery and Camera options */}
              <TouchableOpacity style={styles.modalOption} onPress={pickFromGallery}>
                <Icon name="photo-library" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                <Text style={[styles.modalOptionText, dynamicStyles.modalOptionText]}>Choose from Gallery</Text>
              </TouchableOpacity>
              
              <TouchableOpacity style={styles.modalOption} onPress={takePhoto}>
                <Icon name="camera-alt" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                <Text style={[styles.modalOptionText, dynamicStyles.modalOptionText]}>Take a Photo</Text>
              </TouchableOpacity>
              
              
              <Text style={[styles.avatarSectionTitle, dynamicStyles.avatarSectionTitle]}>select an avatar:</Text>
              
              {loadingAvatars ? (
                <ActivityIndicator size="small" color="#037f8c" />
              ) : (
                <FlatList
                  data={avatars}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyExtractor={(item) => item.name}
                  renderItem={({ item }) => (
                    <TouchableOpacity onPress={() => selectAvatar(item.uri)}>
                      <Image source={{ uri: item.uri }} style={[styles.avatarImage, dynamicStyles.avatarImage]} />
                    </TouchableOpacity>
                  )}
                  contentContainerStyle={styles.avatarList}
                />
              )}
              
              <TouchableOpacity 
                style={[styles.modalCloseButton, dynamicStyles.modalCloseButton]} 
                onPress={() => setShowImagePickerModal(false)}
              >
                <Text style={[styles.modalCloseButtonText, dynamicStyles.modalCloseButtonText]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </LinearGradient>
  );
};

export default ProfileScreen;