import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';

const CalendarViewer = () => {
  const navigation = useNavigation();
  const { isDarkMode } = useTheme();
  
  // State management
  const [loading, setLoading] = useState(true);
  const [calendars, setCalendars] = useState([]);
  const [selectedCalendar, setSelectedCalendar] = useState(null);
  const [events, setEvents] = useState([]);
  const [exams, setExams] = useState([]);
  const [connectionError, setConnectionError] = useState(null);

  useEffect(() => {
    testConnection();
    fetchCalendars();
  }, []);

  // Add navigation listener to refresh when returning from Calendar admin
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      console.log('CalendarViewer focused - refreshing data...');
      testConnection();
      fetchCalendars();
    });

    return unsubscribe;
  }, [navigation]);

  const testConnection = async () => {
    try {
      const { data, error } = await supabase
        .from('school_calendar')
        .select('count', { count: 'exact', head: true });
      
      if (error) {
        console.error('Connection test failed:', error);
        setConnectionError(error.message);
      } else {
        console.log('Database connection successful');
        setConnectionError(null);
      }
    } catch (error) {
      console.error('Connection test error:', error);
      setConnectionError(error.message);
    }
  };

  const fetchCalendars = async () => {
    try {
      setLoading(true);
      setConnectionError(null);

      // 1. Get current user
      const { data: { user } } = await supabase.auth.getUser();
      let school_id = null;

      // 2. Determine user type and fetch school_id
      if (user?.user_metadata?.tsc_number) {
        // Teacher
        const { data: teacher, error } = await supabase
          .from('teachers')
          .select('school_id')
          .eq('tsc_number', user.user_metadata.tsc_number)
          .maybeSingle();
        if (error || !teacher) throw new Error('Could not fetch teacher school_id');
        school_id = teacher.school_id;
      } else if (user?.user_metadata?.adm_no) {
        // Student
        const { data: student, error } = await supabase
          .from('students')
          .select('school_id')
          .eq('adm_no', user.user_metadata.adm_no)
          .maybeSingle();
        if (error || !student) throw new Error('Could not fetch student school_id');
        school_id = student.school_id;
      }

      if (!school_id) {
        setConnectionError('Your school ID is missing. Please log in again.');
        setCalendars([]);
        return;
      }

      // 3. Fetch calendars for this school_id
      const { data: allData, error: allError } = await supabase
        .from('school_calendar')
        .select('*')
        .eq('school_id', school_id)
        .order('created_at', { ascending: false });

      if (allError) {
        setConnectionError(allError.message);
        throw allError;
      }

      // 4. Filter for status
      const filteredData = (allData || []).filter(calendar => {
        const status = calendar.status?.toLowerCase();
        return status === 'active' || status === 'draft' || !status;
      });

      setCalendars(filteredData);

      if (filteredData.length > 0) {
        handleSelectCalendar(filteredData[0]);
      }
    } catch (error) {
      setConnectionError(error.message || 'Failed to fetch calendars');
    } finally {
      setLoading(false);
    }
  };

  const fetchEvents = async (calendarId) => {
    try {
      // Use event_start_date for ordering and display
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      if (!school_id) {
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
    }
  };

  const fetchExams = async (calendarId) => {
    try {
      // Use exam_events table and correct columns
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;

      if (!school_id) {
        setExams([]);
        return;
      }
      
      // Only fetch exams for the current user's school_id and selected calendar
      const { data, error } = await supabase
        .from('exam_events')
        .select('*')
        .eq('calendar_id', calendarId)
        .eq('school_id', school_id)
        .order('start_date', { ascending: true });

      if (error) throw error;
      setExams(data || []);
    } catch (error) {
      console.error('Error fetching exams:', error);
    }
  };

  const handleSelectCalendar = (calendar) => {
    setSelectedCalendar(calendar);
    fetchEvents(calendar.id);
    fetchExams(calendar.id);
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  };

  const isUpcoming = (date) => {
    return new Date(date) > new Date();
  };

  const isToday = (date) => {
    const today = new Date();
    const checkDate = new Date(date);
    return checkDate.toDateString() === today.toDateString();
  };

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#181A20' : '#f5f5f5',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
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
      flex: 1,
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
    calendarSelector: {
      marginBottom: 20,
    },
    calendarOption: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderRadius: 8,
      marginBottom: 8,
      borderWidth: 2,
      borderColor: 'transparent',
    },
    calendarOptionSelected: {
      borderColor: isDarkMode ? '#0984e3' : '#037f8c',
      backgroundColor: isDarkMode ? '#1a2332' : '#e6f7f7',
    },
    calendarOptionText: {
      fontSize: 16,
      fontWeight: '600',
      color: isDarkMode ? '#fff' : '#333',
      marginLeft: 10,
    },
    calendarInfo: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      padding: 15,
      borderRadius: 8,
      marginBottom: 20,
      borderLeftWidth: 4,
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    infoLabel: {
      fontSize: 14,
      fontWeight: 'bold',
      color: isDarkMode ? '#fff' : '#333',
    },
    infoValue: {
      fontSize: 14,
      color: isDarkMode ? '#bbb' : '#666',
      flex: 1,
      textAlign: 'right',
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
      flexDirection: 'row',
      alignItems: 'center',
    },
    eventItemToday: {
      backgroundColor: isDarkMode ? '#1e4d2b' : '#e8f5e8',
      borderLeftColor: '#27ae60',
    },
    eventItemUpcoming: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
    },
    eventItemPast: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      opacity: 0.7,
    },
    eventContent: {
      flex: 1,
      marginLeft: 12,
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
    eventDescription: {
      fontSize: 12,
      color: isDarkMode ? '#aaa' : '#777',
      marginTop: 4,
    },
    examItem: {
      backgroundColor: isDarkMode ? '#2a2d37' : '#f8f9fa',
      padding: 12,
      borderRadius: 8,
      marginBottom: 8,
      borderLeftWidth: 4,
      borderLeftColor: '#1e7e34', // Dark green for exams
    },
    examHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 4,
    },
    examTitle: {
      fontSize: 14,
      fontWeight: 'bold',
      color: isDarkMode ? '#fff' : '#333',
    },
    examType: {
      fontSize: 12,
      color: '#1e7e34', // Dark green for exam type
      fontWeight: 'bold',
    },
    examDate: {
      fontSize: 12,
      color: isDarkMode ? '#bbb' : '#666',
    },
    noDataText: {
      textAlign: 'center',
      color: isDarkMode ? '#bbb' : '#666',
      fontStyle: 'italic',
      padding: 20,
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
    todayIndicator: {
      backgroundColor: '#27ae60',
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    upcomingIndicator: {
      backgroundColor: '#3498db',
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    pastIndicator: {
      backgroundColor: '#95a5a6',
      width: 8,
      height: 8,
      borderRadius: 4,
    },
  });

  if (loading) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f5f5f5'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? '#0984e3' : '#037f8c'} />
        <Text style={styles.loadingText}>Loading calendar...</Text>
        {connectionError && (
          <View style={{ marginTop: 20, paddingHorizontal: 20 }}>
            <Text style={[styles.loadingText, { color: '#e74c3c', textAlign: 'center' }]}>
              Connection Error: {connectionError}
            </Text>
          </View>
        )}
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
        <Text style={styles.headerTitle}>School Calendar</Text>
        <TouchableOpacity
          onPress={() => {
            console.log('Manual refresh triggered from header');
            testConnection();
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

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* Calendar Selector */}
        {calendars.length > 1 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Select Academic Term</Text>
            <View style={styles.calendarSelector}>
              {calendars.map(calendar => (
                <TouchableOpacity
                  key={calendar.id}
                  style={[
                    styles.calendarOption,
                    selectedCalendar?.id === calendar.id && styles.calendarOptionSelected
                  ]}
                  onPress={() => handleSelectCalendar(calendar)}
                >
                  <Icon 
                    name="event" 
                    size={20} 
                    color={
                      selectedCalendar?.id === calendar.id 
                        ? (isDarkMode ? '#0984e3' : '#037f8c')
                        : (isDarkMode ? '#fff' : '#333')
                    } 
                  />
                  <Text style={styles.calendarOptionText}>{calendar.term_name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Calendar Information */}
        {selectedCalendar && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{selectedCalendar.term_name} Information</Text>
            
            <View style={[
              styles.calendarInfo,
              { borderLeftColor: selectedCalendar.term_color }
            ]}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Academic Year:</Text>
                <Text style={styles.infoValue}>{selectedCalendar.academic_year}</Text>
              </View>
              
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Term Opens:</Text>
                <Text style={styles.infoValue}>{formatDate(selectedCalendar.opening_date)}</Text>
              </View>
              
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Term Closes:</Text>
                <Text style={styles.infoValue}>{formatDate(selectedCalendar.closing_date)}</Text>
              </View>
              
              {selectedCalendar.midterm_break_start && (
                <View style={[
                  styles.infoRow,
                  {
                    backgroundColor: isDarkMode ? '#2d1b4e' : '#f3e8ff',
                    padding: 8,
                    borderRadius: 6,
                    borderLeftWidth: 4,
                    borderLeftColor: '#8e44ad',
                    marginBottom: 8,
                  }
                ]}>
                  <Text style={[styles.infoLabel, { color: '#8e44ad', fontWeight: 'bold' }]}>Mid-term Break:</Text>
                  <Text style={styles.infoValue}>
                    {formatDate(selectedCalendar.midterm_break_start)} - {formatDate(selectedCalendar.midterm_break_end)}
                  </Text>
                </View>
              )}
              
              {selectedCalendar.description && (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Description:</Text>
                  <Text style={styles.infoValue}>{selectedCalendar.description}</Text>
                </View>
              )}
              
              <View style={[
                styles.statusBadge,
                {
                  backgroundColor: selectedCalendar.status === 'active' ? '#27ae60' :
                                 selectedCalendar.status === 'draft' ? '#f39c12' : '#95a5a6'
                }
              ]}>
                <Text style={styles.statusText}>{selectedCalendar.status.toUpperCase()}</Text>
              </View>
            </View>
          </View>
        )}

        {/* Events Section */}
        {selectedCalendar && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Upcoming Events</Text>
            
            {events.map(event => {
              const eventIsToday = isToday(event.event_start_date);
              const eventIsUpcoming = isUpcoming(event.event_start_date);
              
              return (
                <View
                  key={event.id}
                  style={[
                    styles.eventItem,
                    eventIsToday ? styles.eventItemToday :
                    eventIsUpcoming ? styles.eventItemUpcoming :
                    styles.eventItemPast,
                    { borderLeftColor: event.event_color }
                  ]}
                >
                  <View style={
                    eventIsToday ? styles.todayIndicator :
                    eventIsUpcoming ? styles.upcomingIndicator :
                    styles.pastIndicator
                  } />
                  
                  <View style={styles.eventContent}>
                    <Text style={styles.eventTitle}>{event.event_name}</Text>
                    <Text style={styles.eventDate}>
                      {formatDate(event.event_start_date)}
                      {event.event_end_date && event.event_end_date !== event.event_start_date
                        ? ` - ${formatDate(event.event_end_date)}`
                        : ''}
                      {eventIsToday && ' (Today)'}
                    </Text>
                    {event.event_description && (
                      <Text style={styles.eventDescription}>{event.event_description}</Text>
                    )}
                  </View>
                </View>
              );
            })}

            {events.length === 0 && (
              <Text style={styles.noDataText}>No events scheduled</Text>
            )}
          </View>
        )}

        {/* Exams Section */}
        {selectedCalendar && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Examination Schedule</Text>
            
            {exams.map(exam => (
              <View key={exam.id} style={styles.examItem}>
                <View style={styles.examHeader}>
                  <Text style={styles.examTitle}>{exam.exam_name}</Text>
                  <Text style={styles.examType}>{exam.exam_type}</Text>
                </View>
                <Text style={styles.examDate}>
                  {formatDate(exam.start_date)} - {formatDate(exam.end_date)}
                </Text>
                {exam.notes && (
                  <Text style={styles.eventDescription}>{exam.notes}</Text>
                )}
              </View>
            ))}

            {exams.length === 0 && (
              <Text style={styles.noDataText}>No exams scheduled</Text>
            )}
          </View>
        )}

        {calendars.length === 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>No Calendars Found</Text>
            {connectionError ? (
              <>
                <Text style={[styles.noDataText, { color: '#e74c3c' }]}>
                  Database Connection Error: {connectionError}
                </Text>
                <Text style={[styles.noDataText, { fontSize: 12, marginTop: 10 }]}>
                  Please check your internet connection and try refreshing.
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.noDataText}>
                  No active or draft calendars are available at the moment.
                </Text>
                <Text style={[styles.noDataText, { fontSize: 12, marginTop: 10 }]}>
                  If calendars were recently created, try refreshing using the button below.
                </Text>
              </>
            )}
            <TouchableOpacity
              style={{
                backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
                paddingHorizontal: 20,
                paddingVertical: 12,
                borderRadius: 8,
                marginTop: 15,
                alignItems: 'center',
              }}
              onPress={() => {
                console.log('Refresh from no calendars section');
                testConnection();
                fetchCalendars();
              }}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>Refresh Calendar Data</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
};

export default CalendarViewer;
