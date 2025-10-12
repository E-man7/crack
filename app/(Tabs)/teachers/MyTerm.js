import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, SafeAreaView, StatusBar, ScrollView, Modal, FlatList, Alert } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useTheme } from '../../ThemeContext';
import TermExamEvents from './TermExamEvents';
import TermEventsView from './TermEventsView';
import supabase from '../../supabase';

export default function MyTerm({ navigation }) {
  const [activeTab, setActiveTab] = useState('calendar');
  const [schoolTerms, setSchoolTerms] = useState([]);
  const [selectedTerm, setSelectedTerm] = useState(null);
  const [showTermModal, setShowTermModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const { isDarkMode } = useTheme();

  useEffect(() => {
    loadSchoolTerms();
  }, []);

  const loadSchoolTerms = async () => {
    try {
      setLoading(true);
      // Get current user's details
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        setSchoolTerms([]);
        setSelectedTerm(null);
        setLoading(false);
        return;
      }

      // Try to get teacher's school_id from teachers table using tsc_number or uuid_id
      let teacher;
      const tscNumber = user.user_metadata?.tsc_number;
      if (tscNumber) {
        const { data, error } = await supabase
          .from('teachers')
          .select('school_id')
          .eq('tsc_number', tscNumber)
          .maybeSingle();
        if (!error && data) {
          teacher = data;
        }
      }
      if (!teacher) {
        const { data, error } = await supabase
          .from('teachers')
          .select('school_id')
          .eq('uuid_id', user.id)
          .maybeSingle();
        if (!error && data) {
          teacher = data;
        }
      }

      const school_id = teacher?.school_id || user.user_metadata?.school_id;
      if (!school_id) {
        Alert.alert('Error', 'School ID is missing from your profile. Please contact admin.');
        setSchoolTerms([]);
        setSelectedTerm(null);
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from('school_calendar')
        .select('id, term_name, academic_year, opening_date, closing_date, term_color, status')
        .eq('status', 'active')
        .eq('school_id', school_id)
        .order('opening_date', { ascending: false });

      if (error) {
        console.error('Error loading school terms:', error);
        return;
      }

      setSchoolTerms(data || []);
      
      // Auto-select the first active term if available
      if (data && data.length > 0) {
        setSelectedTerm(data[0]);
      }
    } catch (error) {
      console.error('Error in loadSchoolTerms:', error);
    } finally {
      setLoading(false);
    }
  };

  const getStyles = () => {
    return StyleSheet.create({
      container: {
        flex: 1,
        backgroundColor: isDarkMode ? '#1e1e1e' : '#f5f5f5',
      },
      header: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 16,
        backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
        borderBottomWidth: 1,
        borderBottomColor: isDarkMode ? '#404040' : '#e0e0e0',
        elevation: 2,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
      },
      termSelector: {
        backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: isDarkMode ? '#404040' : '#e0e0e0',
      },
      termSelectorButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 8,
        paddingHorizontal: 12,
        backgroundColor: isDarkMode ? '#374151' : '#f3f4f6',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: isDarkMode ? '#4b5563' : '#d1d5db',
      },
      termSelectorText: {
        fontSize: 16,
        color: isDarkMode ? '#ffffff' : '#333333',
        flex: 1,
      },
      termSelectorLabel: {
        fontSize: 14,
        color: isDarkMode ? '#9ca3af' : '#6b7280',
        marginBottom: 6,
        fontWeight: '500',
      },
      modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
        justifyContent: 'center',
        alignItems: 'center',
      },
      modalContent: {
        backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
        borderRadius: 16,
        padding: 20,
        width: '90%',
        maxHeight: '70%',
      },
      modalHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 16,
        paddingBottom: 12,
        borderBottomWidth: 1,
        borderBottomColor: isDarkMode ? '#404040' : '#e0e0e0',
      },
      modalTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: isDarkMode ? '#ffffff' : '#333333',
      },
      termItem: {
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 8,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: isDarkMode ? '#404040' : '#e0e0e0',
      },
      selectedTermItem: {
        backgroundColor: isDarkMode ? '#1e40af' : '#dbeafe',
        borderColor: isDarkMode ? '#2563eb' : '#3b82f6',
      },
      termItemName: {
        fontSize: 16,
        fontWeight: 'bold',
        color: isDarkMode ? '#ffffff' : '#333333',
        marginBottom: 4,
      },
      termItemDetails: {
        fontSize: 14,
        color: isDarkMode ? '#9ca3af' : '#6b7280',
      },
      backButton: {
        marginRight: 16,
        padding: 4,
      },
      title: {
        fontSize: 20,
        fontWeight: 'bold',
        color: isDarkMode ? '#ffffff' : '#333333',
        flex: 1,
      },
      tabContainer: {
        flexDirection: 'row',
        backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
        borderBottomWidth: 1,
        borderBottomColor: isDarkMode ? '#404040' : '#e0e0e0',
      },
      tab: {
        flex: 1,
        paddingVertical: 16,
        paddingHorizontal: 12,
        alignItems: 'center',
        borderBottomWidth: 2,
        borderBottomColor: 'transparent',
      },
      activeTab: {
        borderBottomColor: isDarkMode ? '#0984e3' : '#037f8c',
      },
      tabText: {
        fontSize: 14,
        fontWeight: '500',
        color: isDarkMode ? '#cccccc' : '#666666',
        marginTop: 4,
      },
      activeTabText: {
        color: isDarkMode ? '#0984e3' : '#037f8c',
        fontWeight: 'bold',
      },
      content: {
        flex: 1,
      },
      calendarContainer: {
        flex: 1,
        padding: 16,
      },
      calendarCard: {
        backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
        borderRadius: 12,
        padding: 16,
        elevation: 3,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
      },
    });
  };

  const styles = getStyles();

  const getTabIcon = (tabName) => {
    switch (tabName) {
      case 'calendar':
        return 'calendar';
      case 'exams':
        return 'school';
      case 'events':
        return 'calendar-star';
      default:
        return 'calendar';
    }
  };

  const getTabColor = (tabName) => {
    if (activeTab === tabName) {
      return isDarkMode ? '#0984e3' : '#037f8c';
    }
    return isDarkMode ? '#cccccc' : '#666666';
  };

  const renderContent = () => {
    if (!selectedTerm) {
      return (
        <View style={styles.calendarContainer}>
          <View style={[styles.calendarCard, { alignItems: 'center', justifyContent: 'center', minHeight: 200 }]}>
            <Icon
              name="calendar-blank"
              size={48}
              color={isDarkMode ? '#666666' : '#cccccc'}
            />
            <Text style={{ color: isDarkMode ? '#ffffff' : '#333333', marginTop: 12, textAlign: 'center' }}>
              Please select a school term to view content
            </Text>
          </View>
        </View>
      );
    }

    switch (activeTab) {
      case 'calendar':
        return (
          <View style={styles.calendarContainer}>
            <View style={styles.calendarCard}>
              <SimpleCalendar isDarkMode={isDarkMode} selectedTerm={selectedTerm} />
            </View>
          </View>
        );
      case 'exams':
        return <TermExamEvents isDarkMode={isDarkMode} selectedTerm={selectedTerm} />;
      case 'events':
        return <TermEventsView isDarkMode={isDarkMode} selectedTerm={selectedTerm} />;
      default:
        return (
          <View style={styles.calendarContainer}>
            <Text style={{ color: isDarkMode ? '#ffffff' : '#333333' }}>
              Content not available
            </Text>
          </View>
        );
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#2d2d2d' : '#ffffff'}
      />
      
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon
            name="arrow-left"
            size={24}
            color={isDarkMode ? '#ffffff' : '#333333'}
          />
        </TouchableOpacity>
        <Text style={styles.title}>My Term</Text>
      </View>

      {/* Term Selector */}
      <View style={styles.termSelector}>
        <Text style={styles.termSelectorLabel}>School Term</Text>
        <TouchableOpacity
          style={styles.termSelectorButton}
          onPress={() => setShowTermModal(true)}
        >
          <Text style={styles.termSelectorText}>
            {selectedTerm ? `${selectedTerm.term_name} (${selectedTerm.academic_year})` : 'Select a term...'}
          </Text>
          <Icon
            name="chevron-down"
            size={20}
            color={isDarkMode ? '#9ca3af' : '#6b7280'}
          />
        </TouchableOpacity>
        {/* Display all available terms as chips below the selector */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
          {schoolTerms.map(term => (
            <TouchableOpacity
              key={term.id}
              style={[
                {
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 20,
                  marginRight: 10,
                  borderWidth: 1,
                  borderColor: isDarkMode ? '#374151' : '#d1d5db',
                  backgroundColor: selectedTerm?.id === term.id
                    ? (isDarkMode ? '#0984e3' : '#037f8c')
                    : (isDarkMode ? '#1f2937' : '#f1f5f9'),
                }
              ]}
              onPress={() => setSelectedTerm(term)}
            >
              <Text style={{
                fontSize: 14,
                color: selectedTerm?.id === term.id
                  ? '#fff'
                  : (isDarkMode ? '#e2e8f0' : '#374151'),
                fontWeight: selectedTerm?.id === term.id ? 'bold' : 'normal'
              }}>
                {term.term_name} ({term.academic_year})
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Tab Navigation */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'calendar' && styles.activeTab]}
          onPress={() => setActiveTab('calendar')}
        >
          <Icon
            name={getTabIcon('calendar')}
            size={20}
            color={getTabColor('calendar')}
          />
          <Text style={[styles.tabText, activeTab === 'calendar' && styles.activeTabText]}>
            Calendar
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tab, activeTab === 'exams' && styles.activeTab]}
          onPress={() => setActiveTab('exams')}
        >
          <Icon
            name={getTabIcon('exams')}
            size={20}
            color={getTabColor('exams')}
          />
          <Text style={[styles.tabText, activeTab === 'exams' && styles.activeTabText]}>
            Exam Events
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tab, activeTab === 'events' && styles.activeTab]}
          onPress={() => setActiveTab('events')}
        >
          <Icon
            name={getTabIcon('events')}
            size={20}
            color={getTabColor('events')}
          />
          <Text style={[styles.tabText, activeTab === 'events' && styles.activeTabText]}>
            Term Events
          </Text>
        </TouchableOpacity>
      </View>

      {/* Content */}
      <View style={styles.content}>
        {renderContent()}
      </View>

      {/* Term Selection Modal */}
      <Modal
        visible={showTermModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowTermModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select School Term</Text>
              <TouchableOpacity onPress={() => setShowTermModal(false)}>
                <Icon
                  name="close"
                  size={24}
                  color={isDarkMode ? '#ffffff' : '#333333'}
                />
              </TouchableOpacity>
            </View>
            
            <FlatList
              data={schoolTerms}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[
                    styles.termItem,
                    selectedTerm?.id === item.id && styles.selectedTermItem
                  ]}
                  onPress={() => {
                    setSelectedTerm(item);
                    setShowTermModal(false);
                  }}
                >
                  <Text style={styles.termItemName}>{item.term_name}</Text>
                  <Text style={styles.termItemDetails}>
                    {item.academic_year} • {new Date(item.opening_date).toLocaleDateString()} - {new Date(item.closing_date).toLocaleDateString()}
                  </Text>
                </TouchableOpacity>
              )}
              showsVerticalScrollIndicator={false}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// Simple Calendar Component
const SimpleCalendar = ({ isDarkMode, selectedTerm }) => {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(null);
  const [termEvents, setTermEvents] = useState([]);
  const [examEvents, setExamEvents] = useState([]);
  const [cachedEvents, setCachedEvents] = useState({});

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Color palette for events
  const eventColors = {
    opening: { bg: '#10b981', border: '#059669' }, // Green
    closing: { bg: '#ef4444', border: '#dc2626' }, // Red
    midterm: { bg: isDarkMode ? '#8b5cf6' : '#a855f7', border: isDarkMode ? '#7c3aed' : '#9333ea' }, // Purple
    break: { bg: isDarkMode ? '#f59e0b' : '#fbbf24', border: isDarkMode ? '#d97706' : '#f59e0b' }, // Orange
    holiday: { bg: isDarkMode ? '#f59e0b' : '#fbbf24', border: isDarkMode ? '#d97706' : '#f59e0b' }, // Orange
    exam: { bg: isDarkMode ? '#dc2626' : '#f87171', border: isDarkMode ? '#991b1b' : '#dc2626' }, // Red
    event: { bg: isDarkMode ? '#06b6d4' : '#22d3ee', border: isDarkMode ? '#0891b2' : '#06b6d4' }, // Cyan
    today: { bg: isDarkMode ? '#0984e3' : '#037f8c', border: isDarkMode ? '#0369a1' : '#0891b2' }, // Blue
    selected: { bg: isDarkMode ? '#1d4ed8' : '#2563eb', border: isDarkMode ? '#1e40af' : '#1d4ed8' }, // Blue
  };

  useEffect(() => {
    if (selectedTerm) {
      loadCalendarEvents();
    }
  }, [selectedTerm]);

  // Robust school_id fetch
  const getSchoolId = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    let teacher;
    const tscNumber = user.user_metadata?.tsc_number;
    if (tscNumber) {
      const { data, error } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('tsc_number', tscNumber)
        .maybeSingle();
      if (!error && data) {
        teacher = data;
      }
    }
    if (!teacher) {
      const { data, error } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('uuid_id', user.id)
        .maybeSingle();
      if (!error && data) {
        teacher = data;
      }
    }
    return teacher?.school_id || user.user_metadata?.school_id || null;
  };

  const loadCalendarEvents = async () => {
    if (!selectedTerm) return;

    const cacheKey = `term_${selectedTerm.id}`;
    
    // Check if events are already cached
    if (cachedEvents[cacheKey]) {
      console.log('Using cached events for term:', selectedTerm.id);
      setTermEvents(cachedEvents[cacheKey].termEvents || []);
      setExamEvents(cachedEvents[cacheKey].examEvents || []);
      return;
    }

    try {
      console.log('Loading events for term:', selectedTerm.id);
      // Get current user's school_id
      const school_id = await getSchoolId();
      if (
        !school_id ||
        !selectedTerm.id ||
        typeof school_id !== 'string' ||
        typeof selectedTerm.id !== 'string' ||
        school_id.length !== 36 ||
        selectedTerm.id.length !== 36
      ) {
        console.error('Invalid school_id or selectedTerm.id for term events fetch');
        return;
      }
      // Load term events
      const { data: termEventsData, error: termError } = await supabase
        .from('term_events')
        .select('*')
        .eq('school_calendar_id', selectedTerm.id)
        .eq('school_id', school_id);

      // Load exam events
      const { data: examEventsData, error: examError } = await supabase
        .from('exam_events')
        .select('*')
        .eq('calendar_id', selectedTerm.id)
        .eq('school_id', school_id);

      if (termError) {
        console.error('Error loading term events:', termError);
      } else {
        console.log('Term events loaded:', termEventsData?.length || 0, 'events');
        console.log('Term events data:', termEventsData);
      }
      
      if (examError) {
        console.error('Error loading exam events:', examError);
      } else {
        console.log('Exam events loaded:', examEventsData?.length || 0, 'events');
        console.log('Exam events data:', examEventsData);
      }

      const termEventsResult = termEventsData || [];
      const examEventsResult = examEventsData || [];

      // Cache the results
      setCachedEvents(prev => ({
        ...prev,
        [cacheKey]: {
          termEvents: termEventsResult,
          examEvents: examEventsResult,
          timestamp: Date.now()
        }
      }));

      setTermEvents(termEventsResult);
      setExamEvents(examEventsResult);
    } catch (error) {
      console.error('Error loading calendar events:', error);
    }
  };

  const getDaysInMonth = (date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startDayOfWeek = firstDay.getDay();

    const days = [];

    // Add empty cells for days before the first day of the month
    for (let i = 0; i < startDayOfWeek; i++) {
      days.push(null);
    }

    // Add all days of the month
    for (let day = 1; day <= daysInMonth; day++) {
      days.push(day);
    }

    return days;
  };

  const getDateStyle = (day) => {
    if (!day || !selectedTerm) return {};

    const currentDateObj = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
    
    // Normalize date to YYYY-MM-DD format for comparison
    const normalizeDate = (date) => {
      if (typeof date === 'string') {
        return date.split('T')[0]; // Remove time part if present
      }
      if (date instanceof Date) {
        return date.toISOString().split('T')[0];
      }
      return date;
    };

    const currentDateStr = normalizeDate(currentDateObj);
    const openingDateStr = normalizeDate(selectedTerm.opening_date);
    const closingDateStr = normalizeDate(selectedTerm.closing_date);

    // Check if it's opening date
    if (openingDateStr && currentDateStr === openingDateStr) {
      return {
        backgroundColor: eventColors.opening.bg,
        borderWidth: 2,
        borderColor: eventColors.opening.border,
      };
    }

    // Check if it's closing date
    if (closingDateStr && currentDateStr === closingDateStr) {
      return {
        backgroundColor: eventColors.closing.bg,
        borderWidth: 2,
        borderColor: eventColors.closing.border,
      };
    }

    // Check term events (midterms, breaks, etc.)
    for (const event of termEvents) {
      if (!event.start_date || !event.end_date) {
        console.log('Event missing dates:', event);
        continue;
      }
      
      const eventStart = new Date(event.start_date);
      const eventEnd = new Date(event.end_date);
      
      // Set time to beginning/end of day for proper comparison
      eventStart.setHours(0, 0, 0, 0);
      eventEnd.setHours(23, 59, 59, 999);
      const checkDate = new Date(currentDateObj);
      checkDate.setHours(12, 0, 0, 0); // Set to middle of day
      
      if (checkDate >= eventStart && checkDate <= eventEnd) {
        console.log('Event match found:', {
          event: event.event_title,
          category: event.event_category,
          eventStart: eventStart.toDateString(),
          eventEnd: eventEnd.toDateString(),
          checkDate: checkDate.toDateString()
        });
        
        const category = event.event_category?.toLowerCase() || 'event';
        const colors = eventColors[category] || eventColors.event;
        
        return {
          backgroundColor: colors.bg,
          borderWidth: 1,
          borderColor: colors.border,
        };
      }
    }

    // Check exam events
    for (const exam of examEvents) {
      if (!exam.exam_date) {
        console.log('Exam missing date:', exam);
        continue;
      }
      
      const examStart = new Date(exam.exam_date);
      const examEnd = exam.end_date ? new Date(exam.end_date) : examStart;
      
      // Set time to beginning/end of day for proper comparison
      examStart.setHours(0, 0, 0, 0);
      examEnd.setHours(23, 59, 59, 999);
      const checkDate = new Date(currentDateObj);
      checkDate.setHours(12, 0, 0, 0); // Set to middle of day
      
      if (checkDate >= examStart && checkDate <= examEnd) {
        console.log('Exam match found:', {
          exam: exam.exam_title || exam.subject_name,
          examStart: examStart.toDateString(),
          examEnd: examEnd.toDateString(),
          checkDate: checkDate.toDateString()
        });
        
        return {
          backgroundColor: eventColors.exam.bg,
          borderWidth: 1,
          borderColor: eventColors.exam.border,
        };
      }
    }

    return {};
  };

  const navigateMonth = (direction) => {
    const newDate = new Date(currentDate);
    newDate.setMonth(currentDate.getMonth() + direction);
    setCurrentDate(newDate);
  };

  const isToday = (day) => {
    const today = new Date();
    return (
      day &&
      currentDate.getFullYear() === today.getFullYear() &&
      currentDate.getMonth() === today.getMonth() &&
      day === today.getDate()
    );
  };

  const isSelected = (day) => {
    return (
      selectedDate &&
      day &&
      currentDate.getFullYear() === selectedDate.getFullYear() &&
      currentDate.getMonth() === selectedDate.getMonth() &&
      day === selectedDate.getDate()
    );
  };

  const selectDate = (day) => {
    if (day) {
      const newSelectedDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
      setSelectedDate(newSelectedDate);
    }
  };

  const calendarStyles = StyleSheet.create({
    container: {
      backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
      borderRadius: 12,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 16,
      paddingHorizontal: 20,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#404040' : '#e0e0e0',
      backgroundColor: isDarkMode ? '#374151' : '#f8fafc',
    },
    monthYear: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#333333',
    },
    navButton: {
      padding: 8,
      borderRadius: 8,
      backgroundColor: isDarkMode ? '#4b5563' : '#e2e8f0',
    },
    dayNamesRow: {
      flexDirection: 'row',
      paddingVertical: 12,
      backgroundColor: isDarkMode ? '#374151' : '#f1f5f9',
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#4b5563' : '#e2e8f0',
    },
    dayName: {
      flex: 1,
      textAlign: 'center',
      fontSize: 14,
      fontWeight: '600',
      color: isDarkMode ? '#d1d5db' : '#64748b',
    },
    daysGrid: {
      padding: 8,
      backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
    },
    weekRow: {
      flexDirection: 'row',
      marginBottom: 4,
    },
    dayCell: {
      flex: 1,
      height: 44,
      justifyContent: 'center',
      alignItems: 'center',
      marginHorizontal: 2,
      borderRadius: 8,
      minWidth: 40,
    },
    dayText: {
      fontSize: 16,
      fontWeight: '500',
      color: isDarkMode ? '#ffffff' : '#333333',
    },
    todayCell: {
      backgroundColor: eventColors.today.bg,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.3,
      shadowRadius: 4,
      elevation: 4,
    },
    todayText: {
      color: '#ffffff',
      fontWeight: 'bold',
    },
    selectedCell: {
      backgroundColor: eventColors.selected.bg,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.3,
      shadowRadius: 4,
      elevation: 4,
    },
    selectedText: {
      color: '#ffffff',
      fontWeight: 'bold',
    },
    emptyCell: {
      backgroundColor: 'transparent',
    },
    eventText: {
      color: '#ffffff',
      fontWeight: 'bold',
      textShadowColor: 'rgba(0, 0, 0, 0.5)',
      textShadowOffset: { width: 1, height: 1 },
      textShadowRadius: 2,
    },
    legend: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      padding: 12,
      backgroundColor: isDarkMode ? '#374151' : '#f8fafc',
      borderTopWidth: 1,
      borderTopColor: isDarkMode ? '#4b5563' : '#e2e8f0',
    },
    legendItem: {
      flexDirection: 'row',
      alignItems: 'center',
      marginRight: 16,
      marginBottom: 4,
    },
    legendColor: {
      width: 12,
      height: 12,
      borderRadius: 6,
      marginRight: 6,
    },
    legendText: {
      fontSize: 12,
      color: isDarkMode ? '#d1d5db' : '#64748b',
    },
  });

  const days = getDaysInMonth(currentDate);
  const weeks = [];

  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  return (
    <View style={calendarStyles.container}>
      {/* Header */}
      <View style={calendarStyles.header}>
        <TouchableOpacity
          style={calendarStyles.navButton}
          onPress={() => navigateMonth(-1)}
        >
          <Icon
            name="chevron-left"
            size={24}
            color={isDarkMode ? '#ffffff' : '#64748b'}
          />
        </TouchableOpacity>
        
        <Text style={calendarStyles.monthYear}>
          {monthNames[currentDate.getMonth()]} {currentDate.getFullYear()}
        </Text>
        
        <TouchableOpacity
          style={calendarStyles.navButton}
          onPress={() => navigateMonth(1)}
        >
          <Icon
            name="chevron-right"
            size={24}
            color={isDarkMode ? '#ffffff' : '#64748b'}
          />
        </TouchableOpacity>
      </View>

      {/* Day Names */}
      <View style={calendarStyles.dayNamesRow}>
        {dayNames.map((dayName) => (
          <Text key={dayName} style={calendarStyles.dayName}>
            {dayName}
          </Text>
        ))}
      </View>

      {/* Days Grid */}
      <View style={calendarStyles.daysGrid}>
        {weeks.map((week, weekIndex) => (
          <View key={weekIndex} style={calendarStyles.weekRow}>
            {week.map((day, dayIndex) => {
              const dateStyle = getDateStyle(day);
              const hasEvent = Object.keys(dateStyle).length > 0;
              
              return (
                <TouchableOpacity
                  key={dayIndex}
                  style={[
                    calendarStyles.dayCell,
                    !day && calendarStyles.emptyCell,
                    isToday(day) && !hasEvent && calendarStyles.todayCell,
                    isSelected(day) && !hasEvent && calendarStyles.selectedCell,
                    dateStyle,
                  ]}
                  onPress={() => selectDate(day)}
                  disabled={!day}
                >
                  {day && (
                    <Text
                      style={[
                        calendarStyles.dayText,
                        isToday(day) && !hasEvent && calendarStyles.todayText,
                        isSelected(day) && !hasEvent && calendarStyles.selectedText,
                        hasEvent && calendarStyles.eventText,
                      ]}
                    >
                      {day}
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>

      {/* Legend */}
      <View style={calendarStyles.legend}>
        <View style={calendarStyles.legendItem}>
          <View style={[calendarStyles.legendColor, { backgroundColor: eventColors.opening.bg }]} />
          <Text style={calendarStyles.legendText}>Opening</Text>
        </View>
        <View style={calendarStyles.legendItem}>
          <View style={[calendarStyles.legendColor, { backgroundColor: eventColors.closing.bg }]} />
          <Text style={calendarStyles.legendText}>Closing</Text>
        </View>
        <View style={calendarStyles.legendItem}>
          <View style={[calendarStyles.legendColor, { backgroundColor: eventColors.midterm.bg }]} />
          <Text style={calendarStyles.legendText}>Midterms</Text>
        </View>
        <View style={calendarStyles.legendItem}>
          <View style={[calendarStyles.legendColor, { backgroundColor: eventColors.break.bg }]} />
          <Text style={calendarStyles.legendText}>Breaks</Text>
        </View>
        <View style={calendarStyles.legendItem}>
          <View style={[calendarStyles.legendColor, { backgroundColor: eventColors.exam.bg }]} />
          <Text style={calendarStyles.legendText}>Exams</Text>
        </View>
        <View style={calendarStyles.legendItem}>
          <View style={[calendarStyles.legendColor, { backgroundColor: eventColors.event.bg }]} />
          <Text style={calendarStyles.legendText}>Events</Text>
        </View>
      </View>
    </View>
  );
};
