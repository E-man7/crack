import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Modal, TextInput, ActivityIndicator, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialIcons';
import DateTimePicker from '../../../components/ui/DateTimePicker'; // web-safe
import { Picker } from '@react-native-picker/picker';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';

const Calendar = () => {
  const navigation = useNavigation();
  const { isDarkMode } = useTheme();
  
  // State management
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [tscNumber, setTscNumber] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingCalendar, setEditingCalendar] = useState(null);
  const [eventModalVisible, setEventModalVisible] = useState(false);
  const [examModalVisible, setExamModalVisible] = useState(false);
  const [calendars, setCalendars] = useState([]);
  const [selectedCalendar, setSelectedCalendar] = useState(null);
  const [events, setEvents] = useState([]);
  const [exams, setExams] = useState([]);
  
  // Date picker states
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerFor, setDatePickerFor] = useState('');

  // Calendar form data
  const [calendarForm, setCalendarForm] = useState({
    term_name: '',
    opening_date: new Date(),
    closing_date: new Date(),
    midterm_break_start: new Date(),
    midterm_break_end: new Date(),
    academic_year: new Date().getFullYear().toString(),
    term_color: '#3b82f6',
    midterm_color: '#f59e0b',
    status: 'active',
    description: ''
  });

  // Event form data
  const [eventForm, setEventForm] = useState({
    event_name: '',
    event_date: new Date(),
    event_color: '#10b981',
    event_description: ''
  });

  // Exam form data
  const [examForm, setExamForm] = useState({
    exam_type: 'CATs',
    exam_start_date: new Date(),
    exam_end_date: new Date(),
    exam_color: '#ef4444',
    exam_description: ''
  });

  useEffect(() => {
    checkAdminStatus();
  }, []);

  useEffect(() => {
    if (tscNumber && isAdmin) {
      fetchCalendars();
    }
  }, [tscNumber, isAdmin]);

  const checkAdminStatus = async () => {
    try {
      setLoading(true);
      
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      
      if (!user) {
        navigation.replace('SignIn');
        return;
      }

      const userTscNumber = user.user_metadata?.tsc_number;
      setTscNumber(userTscNumber);

      if (!userTscNumber) {
        Alert.alert('Error', 'TSC number not found in user session');
        navigation.goBack();
        return;
      }

      const { data: teacherData, error: teacherError } = await supabase
        .from('teachers')
        .select('tsc_number, name, is_admin')
        .eq('tsc_number', userTscNumber)
        .single();

      if (teacherError) throw teacherError;

      if (!teacherData) {
        Alert.alert('Error', 'Teacher profile not found');
        navigation.goBack();
        return;
      }

      setIsAdmin(teacherData.is_admin || false);

      if (!teacherData.is_admin) {
        Alert.alert('Access Denied', 'You need admin privileges to access this section');
        navigation.goBack();
        return;
      }

    } catch (error) {
      console.error('Error checking admin status:', error);
      Alert.alert('Error', 'Failed to verify admin status');
      navigation.goBack();
    } finally {
      setLoading(false);
    }
  };

  const fetchCalendars = async () => {
    try {
      console.log('Fetching calendars...');
      
      // First check database connection
      const { data: connectionTest, error: connectionError } = await supabase
        .from('school_calendar')
        .select('count', { count: 'exact', head: true });
      
      if (connectionError) {
        console.error('Database connection error:', connectionError);
        Alert.alert('Connection Error', connectionError.message);
        return;
      }
      
      console.log('Database connection OK, total calendars:', connectionTest.count);
      
      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      // Add check for school_id
      if (!school_id) {
        Alert.alert('Error', 'Your school ID is missing. Please log in again.');
        setCalendars([]);
        return;
      }

      // Only fetch calendars for the current user's school_id
      const { data, error } = await supabase
        .from('school_calendar')
        .select('*')
        .eq('school_id', school_id)
        .order('created_at', { ascending: false });

      console.log('Fetched calendars:', data);
      console.log('Fetch error:', error);

      if (error) {
        console.error('Error fetching calendars:', error);
        Alert.alert('Error', `Failed to fetch calendars: ${error.message}`);
        return;
      }
      
      setCalendars(data || []);
      console.log('Calendars state updated with:', data?.length || 0, 'items');
    } catch (error) {
      console.error('Error fetching calendars:', error);
      Alert.alert('Error', 'Failed to fetch calendars');
    }
  };

  const fetchEvents = async (calendarId) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      if (!school_id) {
        Alert.alert('Error', 'Your school ID is missing. Please log in again.');
        setEvents([]);
        return;
      }

      // Only fetch events for the current user's school_id and selected calendar
      const { data, error } = await supabase
        .from('term_events')
        .select('*')
        .eq('school_calendar_id', calendarId)
        .eq('school_id', school_id)
        .order('event_start_date', { ascending: true });

      if (error) throw error;
      setEvents(data || []);
    } catch (error) {
      console.error('Error fetching events:', error);
      Alert.alert('Error', 'Failed to fetch events');
    }
  };

  const fetchExams = async (calendarId) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      if (!school_id) {
        Alert.alert('Error', 'Your school ID is missing. Please log in again.');
        setExams([]);
        return;
      }

      // Only fetch exams for the current user's school_id and selected calendar
      const { data, error } = await supabase
        .from('exam_events')
        .select('*')
        .eq('calendar_id', calendarId)
        .eq('school_id', school_id)
        .order('exam_start_date', { ascending: true });

      if (error) throw error;
      setExams(data || []);
    } catch (error) {
      console.error('Error fetching exams:', error);
      Alert.alert('Error', 'Failed to fetch exams');
    }
  };

  const handleCalendarSubmit = async () => {
    try {
      // Enhanced validation
      if (!calendarForm.term_name.trim()) {
        Alert.alert('Error', 'Term name is required');
        return;
      }

      if (!calendarForm.academic_year.trim()) {
        Alert.alert('Error', 'Academic year is required');
        return;
      }

      // Validate TSC number exists
      if (!tscNumber) {
        Alert.alert('Error', 'Your TSC number is missing. Please log in again.');
        return;
      }

      // Validate dates are not invalid
      if (!calendarForm.opening_date || isNaN(calendarForm.opening_date.getTime())) {
        Alert.alert('Error', 'Please select a valid opening date');
        return;
      }

      if (!calendarForm.closing_date || isNaN(calendarForm.closing_date.getTime())) {
        Alert.alert('Error', 'Please select a valid closing date');
        return;
      }

      // Validate opening date is before closing date
      if (calendarForm.opening_date >= calendarForm.closing_date) {
        Alert.alert('Error', 'Opening date must be before closing date');
        return;
      }

      // Validate midterm dates if provided
      if (calendarForm.midterm_break_start && isNaN(calendarForm.midterm_break_start.getTime())) {
        Alert.alert('Error', 'Please select a valid midterm break start date');
        return;
      }

      if (calendarForm.midterm_break_end && isNaN(calendarForm.midterm_break_end.getTime())) {
        Alert.alert('Error', 'Please select a valid midterm break end date');
        return;
      }

      // Validate teacher exists in database
      console.log('Validating teacher with TSC number:', tscNumber);
      const { data: teacherCheck, error: teacherError } = await supabase
        .from('teachers')
        .select('tsc_number')
        .eq('tsc_number', tscNumber)
        .single();

      if (teacherError || !teacherCheck) {
        console.error('Teacher validation error:', teacherError);
        Alert.alert('Error', 'Your teacher profile was not found. Please contact admin.');
        return;
      }

      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      const calendarData = {
        ...calendarForm,
        opening_date: calendarForm.opening_date.toISOString().split('T')[0],
        closing_date: calendarForm.closing_date.toISOString().split('T')[0],
        midterm_break_start: calendarForm.midterm_break_start ? calendarForm.midterm_break_start.toISOString().split('T')[0] : null,
        midterm_break_end: calendarForm.midterm_break_end ? calendarForm.midterm_break_end.toISOString().split('T')[0] : null,
        school_id: school_id,
      };

      console.log('Submitting calendar data:', calendarData);

      let result;
      if (editingCalendar) {
        const { data, error } = await supabase
          .from('school_calendar')
          .update(calendarData)
          .eq('id', editingCalendar.id)
          .select(); // Return the updated data
        result = { data, error };
      } else {
        const { data, error } = await supabase
          .from('school_calendar')
          .insert([calendarData])
          .select(); // Return the inserted data
        result = { data, error };
      }

      console.log('Supabase result:', result);
      console.log('Supabase error details:', result.error);

      if (result.error) {
        console.error('Database error:', result.error);
        // Provide more specific error messages
        if (result.error.code === '23503') {
          Alert.alert('Error', 'Foreign key constraint failed. Please ensure your teacher profile is properly set up.');
        } else if (result.error.code === '23505') {
          Alert.alert('Error', 'A calendar with this information already exists.');
        } else {
          Alert.alert('Error', `Database error: ${result.error.message}`);
        }
        return;
      }

      Alert.alert('Success', `Calendar ${editingCalendar ? 'updated' : 'created'} successfully`);
      setModalVisible(false);
      resetCalendarForm();
      
      // Force refresh the calendars list with a delay to ensure data is committed
      setTimeout(async () => {
        console.log('Refreshing calendars after creation/update...');
        await fetchCalendars();
      }, 500);
      
    } catch (error) {
      console.error('Error saving calendar:', error);
      console.error('Error details:', error.message, error.details, error.hint);
      Alert.alert('Error', `Failed to save calendar: ${error.message}`);
    }
  };

  const handleEventSubmit = async () => {
    try {
      if (!eventForm.event_name.trim() || !selectedCalendar) {
        Alert.alert('Error', 'Event name and calendar selection are required');
        return;
      }

      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      const eventData = {
        ...eventForm,
        event_date: eventForm.event_date.toISOString().split('T')[0],
        school_calendar_id: selectedCalendar.id,
        school_id: school_id,
      };

      const { data, error } = await supabase
        .from('term_events')
        .insert([eventData]);

      if (error) throw error;

      Alert.alert('Success', 'Event created successfully');
      setEventModalVisible(false);
      resetEventForm();
      fetchEvents(selectedCalendar.id);
    } catch (error) {
      console.error('Error saving event:', error);
      Alert.alert('Error', 'Failed to save event');
    }
  };

  const handleExamSubmit = async () => {
    try {
      if (!selectedCalendar) {
        Alert.alert('Error', 'Please select a calendar first');
        return;
      }

      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      const examData = {
        ...examForm,
        exam_start_date: examForm.exam_start_date.toISOString().split('T')[0],
        exam_end_date: examForm.exam_end_date.toISOString().split('T')[0],
        school_calendar_id: selectedCalendar.id,
        school_id: school_id,
      };

      const { data, error } = await supabase
        .from('term_exams')
        .insert([examData]);

      if (error) throw error;

      Alert.alert('Success', 'Exam created successfully');
      setExamModalVisible(false);
      resetExamForm();
      fetchExams(selectedCalendar.id);
    } catch (error) {
      console.error('Error saving exam:', error);
      Alert.alert('Error', 'Failed to save exam');
    }
  };

  const resetCalendarForm = () => {
    setCalendarForm({
      term_name: '',
      opening_date: new Date(),
      closing_date: new Date(),
      midterm_break_start: new Date(),
      midterm_break_end: new Date(),
      academic_year: new Date().getFullYear().toString(),
      term_color: '#3b82f6',
      midterm_color: '#f59e0b',
      status: 'active',
      description: ''
    });
    setEditingCalendar(null);
  };

  const resetEventForm = () => {
    setEventForm({
      event_name: '',
      event_date: new Date(),
      event_color: '#10b981',
      event_description: ''
    });
  };

  const resetExamForm = () => {
    setExamForm({
      exam_type: 'CATs',
      exam_start_date: new Date(),
      exam_end_date: new Date(),
      exam_color: '#ef4444',
      exam_description: ''
    });
  };

  const testDatabaseConnection = async () => {
    try {
      console.log('Testing database connection...');
      
      // Test 1: Connection test
      const { data: countData, error: countError } = await supabase
        .from('school_calendar')
        .select('count(*)')
        .single();
      
      console.log('Count test result:', countData, countError);
      
      // Test 2: Check current user's TSC number
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      console.log('Current user:', user?.user_metadata?.tsc_number, userError);
      
      // Test 3: Check if TSC number exists in teachers table
      let teacherData = null;
      if (tscNumber) {
        const { data: teacherRows, error: teacherError } = await supabase
          .from('teachers')
          .select('*')
          .eq('tsc_number', tscNumber);
        teacherData = teacherRows;
        console.log('Teacher lookup result:', teacherRows, teacherError);
      }
      
      // Test 4: Try a simple insert test (then delete)
      const testCalendarData = {
        term_name: 'TEST_CALENDAR_DELETE_ME',
        opening_date: '2024-01-01',
        closing_date: '2024-12-31',
        academic_year: '2024',
        status: 'draft',
        created_by: tscNumber
      };
      
      const { data: insertData, error: insertError } = await supabase
        .from('school_calendar')
        .insert([testCalendarData])
        .select();
      
      console.log('Test insert result:', insertData, insertError);
      
      // Clean up test record
      if (insertData && insertData[0]) {
        const { error: deleteError } = await supabase
          .from('school_calendar')
          .delete()
          .eq('id', insertData[0].id);
        console.log('Test cleanup result:', deleteError);
      }
      
      if (countError || userError || insertError) {
        Alert.alert('Database Issues Found', 
          `Count Error: ${countError?.message || 'OK'}\n` +
          `User Error: ${userError?.message || 'OK'}\n` +
          `Insert Error: ${insertError?.message || 'OK'}`
        );
      } else {
        Alert.alert('Database OK', 
          `Connection: ✓\n` +
          `User TSC: ${tscNumber || 'Missing'}\n` +
          `Teacher Record: ${teacherData?.length ? '✓' : '✗'}\n` +
          `Insert Test: ✓`
        );
      }
    } catch (error) {
      console.error('Database test error:', error);
      Alert.alert('Database Error', error.message);
    }
  };

  const handleEditCalendar = (calendar) => {
    setEditingCalendar(calendar);
    setCalendarForm({
      term_name: calendar.term_name,
      opening_date: new Date(calendar.opening_date),
      closing_date: new Date(calendar.closing_date),
      midterm_break_start: new Date(calendar.midterm_break_start),
      midterm_break_end: new Date(calendar.midterm_break_end),
      academic_year: calendar.academic_year,
      term_color: calendar.term_color,
      midterm_color: calendar.midterm_color,
      status: calendar.status,
      description: calendar.description || ''
    });
    setModalVisible(true);
  };

  const handleDeleteCalendar = (calendar) => {
    Alert.alert(
      'Delete Calendar',
      `Are you sure you want to delete "${calendar.term_name}"? This will also delete all associated events and exams.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('school_calendar')
                .delete()
                .eq('id', calendar.id);

              if (error) throw error;

              Alert.alert('Success', 'Calendar deleted successfully');
              fetchCalendars();
              if (selectedCalendar?.id === calendar.id) {
                setSelectedCalendar(null);
                setEvents([]);
                setExams([]);
              }
            } catch (error) {
              console.error('Error deleting calendar:', error);
              Alert.alert('Error', 'Failed to delete calendar');
            }
          }
        }
      ]
    );
  };

  const handleSelectCalendar = (calendar) => {
    setSelectedCalendar(calendar);
    fetchEvents(calendar.id);
    fetchExams(calendar.id);
  };

  const onDateChange = (event, selectedDate) => {
    setShowDatePicker(false);
    if (selectedDate) {
      if (datePickerFor.startsWith('calendar_')) {
        const field = datePickerFor.replace('calendar_', '');
        setCalendarForm(prev => ({ ...prev, [field]: selectedDate }));
      } else if (datePickerFor.startsWith('event_')) {
        const field = datePickerFor.replace('event_', '');
        setEventForm(prev => ({ ...prev, [field]: selectedDate }));
      } else if (datePickerFor.startsWith('exam_')) {
        const field = datePickerFor.replace('exam_', '');
        setExamForm(prev => ({ ...prev, [field]: selectedDate }));
      }
    }
  };

  const openDatePicker = (fieldName) => {
    setDatePickerFor(fieldName);
    setShowDatePicker(true);
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString();
  };

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#181A20' : '#f5f5f5',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 12, // status bar space comes from <Screen maxWidth={900}>
      paddingBottom: 15,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      elevation: 2,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
    },
    backButton: {
      marginRight: 15,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      color: isDarkMode ? '#fff' : '#333',
    },
    content: {
      flex: 1,
    },
    section: {
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      margin: 15,
      borderRadius: 12,
      padding: 20,
      elevation: 2,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
    },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      marginBottom: 15,
      color: isDarkMode ? '#fff' : '#333',
    },
    addButton: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderRadius: 8,
      marginBottom: 15,
    },
    addButtonText: {
      color: '#fff',
      fontWeight: 'bold',
      marginLeft: 8,
    },
    calendarItem: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      padding: 15,
      borderRadius: 8,
      marginBottom: 10,
      borderLeftWidth: 4,
    },
    calendarHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    calendarTitle: {
      fontSize: 16,
      fontWeight: 'bold',
      color: isDarkMode ? '#fff' : '#333',
      flex: 1,
    },
    calendarActions: {
      flexDirection: 'row',
      gap: 10,
    },
    actionButton: {
      padding: 8,
      borderRadius: 6,
    },
    calendarInfo: {
      fontSize: 14,
      color: isDarkMode ? '#bbb' : '#666',
      marginBottom: 4,
    },
    statusBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      alignSelf: 'flex-start',
      marginTop: 8,
    },
    statusText: {
      fontSize: 12,
      fontWeight: 'bold',
      color: '#fff',
    },
    eventItem: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      padding: 12,
      borderRadius: 8,
      marginBottom: 8,
      borderLeftWidth: 4,
    },
    eventTitle: {
      fontSize: 14,
      fontWeight: 'bold',
      color: isDarkMode ? '#fff' : '#333',
      marginBottom: 4,
    },
    eventDate: {
      fontSize: 12,
      color: isDarkMode ? '#bbb' : '#666',
    },
    noDataText: {
      textAlign: 'center',
      color: isDarkMode ? '#bbb' : '#666',
      fontStyle: 'italic',
      padding: 20,
    },
    modalContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
    modalContent: {
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 12,
      padding: 20,
      width: '90%',
      maxHeight: '80%',
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      marginBottom: 20,
      color: isDarkMode ? '#fff' : '#333',
      textAlign: 'center',
    },
    formGroup: {
      marginBottom: 15,
    },
    label: {
      fontSize: 14,
      fontWeight: 'bold',
      marginBottom: 5,
      color: isDarkMode ? '#fff' : '#333',
    },
    input: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      borderRadius: 8,
      padding: 12,
      color: isDarkMode ? '#fff' : '#333',
      borderWidth: 1,
      borderColor: isDarkMode ? '#444' : '#ddd',
    },
    dateButton: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      borderRadius: 8,
      padding: 12,
      borderWidth: 1,
      borderColor: isDarkMode ? '#444' : '#ddd',
    },
    dateButtonText: {
      color: isDarkMode ? '#fff' : '#333',
    },
    picker: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      borderRadius: 8,
      borderWidth: 1,
      borderColor: isDarkMode ? '#444' : '#ddd',
    },
    modalButtons: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 20,
      gap: 10,
    },
    modalButton: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 8,
      alignItems: 'center',
    },
    cancelButton: {
      backgroundColor: isDarkMode ? '#666' : '#ccc',
    },
    submitButton: {
      backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    },
    modalButtonText: {
      color: '#fff',
      fontWeight: 'bold',
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#181A20' : '#f5f5f5',
    },
    loadingText: {
      marginTop: 10,
      color: isDarkMode ? '#fff' : '#333',
    },
  });

  if (loading) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f5f5f5'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? '#0984e3' : '#037f8c'} />
        <Text style={styles.loadingText}>Loading...</Text>
      </View>
      </Screen>
    );
  }

  if (!isAdmin) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f5f5f5'}>
      <View style={styles.loadingContainer}>
        <Text style={styles.loadingText}>Access Denied</Text>
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f5f5f5'} topColor={isDarkMode ? '#23262F' : '#fff'} keyboard style={styles.container}>
      
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon name="arrow-back" size={24} color={isDarkMode ? '#fff' : '#333'} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>School Calendar Management</Text>
        <TouchableOpacity
          onPress={testDatabaseConnection}
          style={{
            padding: 8,
            borderRadius: 6,
            backgroundColor: isDarkMode ? '#333' : '#f0f0f0',
            marginLeft: 10
          }}
        >
          <Icon name="bug-report" size={20} color={isDarkMode ? '#0984e3' : '#037f8c'} />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* Calendar Management Section */}
        <View style={styles.section}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
            <Text style={styles.sectionTitle}>Academic Calendar</Text>
            <TouchableOpacity
              onPress={() => {
                console.log('Manual refresh triggered');
                fetchCalendars();
              }}
              style={{
                padding: 8,
                borderRadius: 6,
                backgroundColor: isDarkMode ? '#333' : '#f0f0f0'
              }}
            >
              <Icon name="refresh" size={20} color={isDarkMode ? '#0984e3' : '#037f8c'} />
            </TouchableOpacity>
          </View>
          
          <TouchableOpacity
            style={styles.addButton}
            onPress={() => {
              resetCalendarForm();
              setModalVisible(true);
            }}
          >
            <Icon name="add" size={20} color="#fff" />
            <Text style={styles.addButtonText}>Add New Term</Text>
          </TouchableOpacity>

          {calendars.map(calendar => (
            <TouchableOpacity
              key={calendar.id}
              style={[
                styles.calendarItem,
                { borderLeftColor: calendar.term_color }
              ]}
              onPress={() => handleSelectCalendar(calendar)}
            >
              <View style={styles.calendarHeader}>
                <Text style={styles.calendarTitle}>{calendar.term_name}</Text>
                <View style={styles.calendarActions}>
                  <TouchableOpacity
                    style={styles.actionButton}
                    onPress={() => handleEditCalendar(calendar)}
                  >
                    <Icon name="edit" size={18} color={isDarkMode ? '#0984e3' : '#037f8c'} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.actionButton}
                    onPress={() => handleDeleteCalendar(calendar)}
                  >
                    <Icon name="delete" size={18} color="#e74c3c" />
                  </TouchableOpacity>
                </View>
              </View>
              
              <Text style={styles.calendarInfo}>
                Academic Year: {calendar.academic_year}
              </Text>
              <Text style={styles.calendarInfo}>
                Duration: {formatDate(calendar.opening_date)} - {formatDate(calendar.closing_date)}
              </Text>
              <Text style={styles.calendarInfo}>
                Mid-term Break: {formatDate(calendar.midterm_break_start)} - {formatDate(calendar.midterm_break_end)}
              </Text>
              
              <View style={[
                styles.statusBadge,
                {
                  backgroundColor: calendar.status === 'active' ? '#27ae60' :
                                 calendar.status === 'draft' ? '#f39c12' : '#95a5a6'
                }
              ]}>
                <Text style={styles.statusText}>{calendar.status.toUpperCase()}</Text>
              </View>
            </TouchableOpacity>
          ))}

          {calendars.length === 0 && (
            <Text style={styles.noDataText}>No calendars created yet</Text>
          )}
        </View>

        {/* Events Section */}
        {selectedCalendar && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Events for {selectedCalendar.term_name}
            </Text>
            
            <TouchableOpacity
              style={styles.addButton}
              onPress={() => {
                resetEventForm();
                setEventModalVisible(true);
              }}
            >
              <Icon name="add" size={20} color="#fff" />
              <Text style={styles.addButtonText}>Add Event</Text>
            </TouchableOpacity>

            {events.map(event => (
              <View
                key={event.id}
                style={[
                  styles.eventItem,
                  { borderLeftColor: event.event_color }
                ]}
              >
                <Text style={styles.eventTitle}>{event.event_name}</Text>
                <Text style={styles.eventDate}>
                  {formatDate(event.event_start_date)}
                  {event.event_end_date && event.event_end_date !== event.event_start_date
                    ? ` - ${formatDate(event.event_end_date)}`
                    : ''}
                </Text>
                {event.event_description && (
                  <Text style={styles.calendarInfo}>{event.event_description}</Text>
                )}
              </View>
            ))}

            {events.length === 0 && (
              <Text style={styles.noDataText}>No events added yet</Text>
            )}
          </View>
        )}

        {/* Exams Section */}
        {selectedCalendar && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Exams for {selectedCalendar.term_name}
            </Text>
            
            <TouchableOpacity
              style={styles.addButton}
              onPress={() => {
                resetExamForm();
                setExamModalVisible(true);
              }}
            >
              <Icon name="add" size={20} color="#fff" />
              <Text style={styles.addButtonText}>Add Exam</Text>
            </TouchableOpacity>

            {exams.map(exam => (
              <View
                key={exam.id}
                style={[
                  styles.eventItem,
                  { borderLeftColor: exam.exam_color }
                ]}
              >
                <Text style={styles.eventTitle}>{exam.exam_type}</Text>
                <Text style={styles.eventDate}>
                  {formatDate(exam.exam_start_date)} - {formatDate(exam.exam_end_date)}
                </Text>
                {exam.exam_description && (
                  <Text style={styles.calendarInfo}>{exam.exam_description}</Text>
                )}
              </View>
            ))}

            {exams.length === 0 && (
              <Text style={styles.noDataText}>No exams scheduled yet</Text>
            )}
          </View>
        )}
      </ScrollView>

      {/* Calendar Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={styles.modalTitle}>
                {editingCalendar ? 'Edit Calendar' : 'Add New Calendar'}
              </Text>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Term Name *</Text>
                <TextInput
                  style={styles.input}
                  value={calendarForm.term_name}
                  onChangeText={(text) => setCalendarForm(prev => ({ ...prev, term_name: text }))}
                  placeholder="e.g., Term 1, First Semester"
                  placeholderTextColor={isDarkMode ? '#888' : '#999'}
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Academic Year *</Text>
                <TextInput
                  style={styles.input}
                  value={calendarForm.academic_year}
                  onChangeText={(text) => setCalendarForm(prev => ({ ...prev, academic_year: text }))}
                  placeholder="e.g., 2024"
                  placeholderTextColor={isDarkMode ? '#888' : '#999'}
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Opening Date *</Text>
                <TouchableOpacity
                  style={styles.dateButton}
                  onPress={() => openDatePicker('calendar_opening_date')}
                >
                  <Text style={styles.dateButtonText}>
                    {formatDate(calendarForm.opening_date)}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Closing Date *</Text>
                <TouchableOpacity
                  style={styles.dateButton}
                  onPress={() => openDatePicker('calendar_closing_date')}
                >
                  <Text style={styles.dateButtonText}>
                    {formatDate(calendarForm.closing_date)}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Mid-term Break Start</Text>
                <TouchableOpacity
                  style={styles.dateButton}
                  onPress={() => openDatePicker('calendar_midterm_break_start')}
                >
                  <Text style={styles.dateButtonText}>
                    {formatDate(calendarForm.midterm_break_start)}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Mid-term Break End</Text>
                <TouchableOpacity
                  style={styles.dateButton}
                  onPress={() => openDatePicker('calendar_midterm_break_end')}
                >
                  <Text style={styles.dateButtonText}>
                    {formatDate(calendarForm.midterm_break_end)}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Description</Text>
                <TextInput
                  style={[styles.input, { minHeight: 80 }]}
                  value={calendarForm.description}
                  onChangeText={(text) => setCalendarForm(prev => ({ ...prev, description: text }))}
                  placeholder="Optional description"
                  placeholderTextColor={isDarkMode ? '#888' : '#999'}
                  multiline
                />
              </View>

              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.cancelButton]}
                  onPress={() => setModalVisible(false)}
                >
                  <Text style={styles.modalButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, styles.submitButton]}
                  onPress={handleCalendarSubmit}
                >
                  <Text style={styles.modalButtonText}>
                    {editingCalendar ? 'Update' : 'Create'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Event Modal */}
      <Modal
        visible={eventModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEventModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Add New Event</Text>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Event Name *</Text>
              <TextInput
                style={styles.input}
                value={eventForm.event_name}
                onChangeText={(text) => setEventForm(prev => ({ ...prev, event_name: text }))}
                placeholder="e.g., Sports Day, Prize Giving"
                placeholderTextColor={isDarkMode ? '#888' : '#999'}
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Event Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => openDatePicker('event_event_date')}
              >
                <Text style={styles.dateButtonText}>
                  {formatDate(eventForm.event_date)}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Description</Text>
              <TextInput
                style={[styles.input, { minHeight: 80 }]}
                value={eventForm.event_description}
                onChangeText={(text) => setEventForm(prev => ({ ...prev, event_description: text }))}
                placeholder="Optional description"
                placeholderTextColor={isDarkMode ? '#888' : '#999'}
                multiline
              />
            </View>

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => setEventModalVisible(false)}
              >
                <Text style={styles.modalButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, styles.submitButton]}
                onPress={handleEventSubmit}
              >
                <Text style={styles.modalButtonText}>Add Event</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Exam Modal */}
      <Modal
        visible={examModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setExamModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Add New Exam</Text>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Exam Type *</Text>
              <View style={styles.picker}>
                {['CATs', 'Mid-term', 'End-of-term', 'Other'].map(type => (
                  <TouchableOpacity
                    key={type}
                    style={[
                      styles.dateButton,
                      {
                        backgroundColor: examForm.exam_type === type
                          ? (isDarkMode ? '#0984e3' : '#037f8c')
                          : 'transparent'
                      }
                    ]}
                    onPress={() => setExamForm(prev => ({ ...prev, exam_type: type }))}
                  >
                    <Text style={[
                      styles.dateButtonText,
                      {
                        color: examForm.exam_type === type
                          ? '#fff'
                          : (isDarkMode ? '#fff' : '#333')
                      }
                    ]}>
                      {type}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Start Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => openDatePicker('exam_exam_start_date')}
              >
                <Text style={styles.dateButtonText}>
                  {formatDate(examForm.exam_start_date)}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>End Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => openDatePicker('exam_exam_end_date')}
              >
                <Text style={styles.dateButtonText}>
                  {formatDate(examForm.exam_end_date)}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Description</Text>
              <TextInput
                style={[styles.input, { minHeight: 80 }]}
                value={examForm.exam_description}
                onChangeText={(text) => setExamForm(prev => ({ ...prev, exam_description: text }))}
                placeholder="Optional description"
                placeholderTextColor={isDarkMode ? '#888' : '#999'}
                multiline
              />
            </View>

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => setExamModalVisible(false)}
              >
                <Text style={styles.modalButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, styles.submitButton]}
                onPress={handleExamSubmit}
              >
                <Text style={styles.modalButtonText}>Add Exam</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Date Picker */}
      {showDatePicker && (
        <DateTimePicker
          value={
            datePickerFor.startsWith('calendar_') 
              ? calendarForm[datePickerFor.replace('calendar_', '')]
              : datePickerFor.startsWith('event_')
              ? eventForm[datePickerFor.replace('event_', '')]
              : examForm[datePickerFor.replace('exam_', '')]
          }
          mode="date"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          onChange={onDateChange}
        />
      )}
    </Screen>
  );
};

export default Calendar;