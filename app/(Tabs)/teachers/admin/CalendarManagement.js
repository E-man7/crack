import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Modal,
  Platform,
  Dimensions,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../../ThemeContext';
import supabase from '../../../supabase';

const screenWidth = Dimensions.get('window').width;
const modalContentWidth = Math.min(screenWidth - 40, 500);

const CalendarManagement = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [calendars, setCalendars] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingCalendar, setEditingCalendar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showDatePicker, setShowDatePicker] = useState({ field: null, show: false });

  const [formData, setFormData] = useState({
    term_name: '',
    academic_year: '',
    opening_date: new Date(),
    closing_date: new Date(),
    midterm_break_start: new Date(),
    midterm_break_end: new Date(),
    description: '',
    term_color: '#3b82f6',
    status: 'active',
  });

  useEffect(() => {
    loadCalendars();
  }, []);

  const loadCalendars = async () => {
    try {
      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;
      const { data, error } = await supabase
        .from('school_calendar')
        .select('*')
        .eq('school_id', school_id)
        .order('created_at', { ascending: false });

      if (error) {
        Alert.alert('Error', 'Failed to load calendars');
        console.error('Error loading calendars:', error);
        return;
      }

      setCalendars(data || []);
    } catch (error) {
      console.error('Error in loadCalendars:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCalendar = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }

      // Get teacher's TSC number using robust TSC/UUID fallback logic
      const tscNumber = user.user_metadata?.tsc_number;
      const school_id = user.user_metadata?.school_id;
      let teacherData;

      if (tscNumber) {
        // Try with TSC number first
        const { data, error } = await supabase
          .from('teachers')
          .select('tsc_number')
          .eq('tsc_number', tscNumber)
          .maybeSingle();

        if (!error && data) {
          teacherData = data;
        }
      }

      // Fallback to UUID if TSC lookup failed
      if (!teacherData) {
        const { data, error } = await supabase
          .from('teachers')
          .select('tsc_number')
          .eq('uuid_id', user.id)
          .maybeSingle();

        if (error || !data) {
          Alert.alert('Error', 'Failed to get teacher information');
          return;
        }
        teacherData = data;
      }

      const calendarData = {
        ...formData,
        opening_date: formData.opening_date.toISOString().split('T')[0],
        closing_date: formData.closing_date.toISOString().split('T')[0],
        midterm_break_start: formData.midterm_break_start.toISOString().split('T')[0],
        midterm_break_end: formData.midterm_break_end.toISOString().split('T')[0],
        created_by: teacherData.tsc_number,
        school_id: school_id,
      };

      let result;
      if (editingCalendar) {
        result = await supabase
          .from('school_calendar')
          .update(calendarData)
          .eq('id', editingCalendar.id);
      } else {
        result = await supabase
          .from('school_calendar')
          .insert([calendarData]);
      }

      if (result.error) {
        Alert.alert('Error', 'Failed to save calendar');
        console.error('Error saving calendar:', result.error);
        return;
      }

      Alert.alert('Success', `Calendar ${editingCalendar ? 'updated' : 'created'} successfully`);
      setShowModal(false);
      resetForm();
      loadCalendars();
    } catch (error) {
      console.error('Error in handleSaveCalendar:', error);
      Alert.alert('Error', 'An unexpected error occurred');
    }
  };

  const handleEditCalendar = (calendar) => {
    setEditingCalendar(calendar);
    setFormData({
      term_name: calendar.term_name,
      academic_year: calendar.academic_year,
      opening_date: new Date(calendar.opening_date),
      closing_date: new Date(calendar.closing_date),
      midterm_break_start: new Date(calendar.midterm_break_start),
      midterm_break_end: new Date(calendar.midterm_break_end),
      description: calendar.description || '',
      term_color: calendar.term_color || '#3b82f6',
      status: calendar.status || 'active',
    });
    setShowModal(true);
  };

  const handleDeleteCalendar = (calendar) => {
    Alert.alert(
      'Delete Calendar',
      `Are you sure you want to delete "${calendar.term_name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteCalendar(calendar.id) },
      ]
    );
  };

  const deleteCalendar = async (id) => {
    try {
      const { error } = await supabase
        .from('school_calendar')
        .delete()
        .eq('id', id);

      if (error) {
        Alert.alert('Error', 'Failed to delete calendar');
        console.error('Error deleting calendar:', error);
        return;
      }

      Alert.alert('Success', 'Calendar deleted successfully');
      loadCalendars();
    } catch (error) {
      console.error('Error in deleteCalendar:', error);
    }
  };

  const resetForm = () => {
    setFormData({
      term_name: '',
      academic_year: '',
      opening_date: new Date(),
      closing_date: new Date(),
      midterm_break_start: new Date(),
      midterm_break_end: new Date(),
      description: '',
      term_color: '#3b82f6',
      status: 'active',
    });
    setEditingCalendar(null);
  };

  const handleDateChange = (event, selectedDate, field) => {
    setShowDatePicker({ field: null, show: false });
    if (selectedDate) {
      setFormData({ ...formData, [field]: selectedDate });
    }
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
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
    addButton: {
      backgroundColor: '#3b82f6',
      paddingHorizontal: 15,
      paddingVertical: 8,
      borderRadius: 8,
      flexDirection: 'row',
      alignItems: 'center',
    },
    addButtonText: {
      color: '#ffffff',
      fontWeight: '600',
      marginLeft: 5,
    },
    content: {
      flex: 1,
      padding: 15,
    },
    calendarItem: {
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
    calendarHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },
    calendarTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      flex: 1,
    },
    statusBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      marginLeft: 10,
    },
    statusText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#ffffff',
    },
    calendarInfo: {
      marginBottom: 10,
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 5,
    },
    infoLabel: {
      fontSize: 14,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      fontWeight: '500',
    },
    infoValue: {
      fontSize: 14,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      fontWeight: '600',
    },
    calendarActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      borderTopWidth: 1,
      borderTopColor: isDarkMode ? '#333' : '#e2e8f0',
      paddingTop: 10,
    },
    actionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 6,
      marginLeft: 10,
    },
    actionButtonText: {
      color: '#ffffff',
      fontWeight: '600',
      marginLeft: 5,
      fontSize: 12,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'center',
      padding: 20,
    },
    modalContent: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: 20,
      maxHeight: '90%',
      width: modalContentWidth,
      alignSelf: 'center',
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 20,
    },
    modalTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    closeButton: {
      padding: 5,
    },
    formGroup: {
      marginBottom: 15,
    },
    label: {
      fontSize: 14,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 5,
    },
    input: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    dateButton: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    dateButtonText: {
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      marginTop: 20,
    },
    modalButton: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 8,
      marginLeft: 10,
    },
    modalButtonText: {
      fontWeight: '600',
      fontSize: 16,
    },
    emptyState: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 40,
    },
    emptyStateText: {
      fontSize: 16,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      textAlign: 'center',
      marginTop: 10,
    },
  });

  const getStatusColor = (status) => {
    switch (status) {
      case 'active': return '#10b981';
      case 'archived': return '#6b7280';
      case 'draft': return '#f59e0b';
      default: return '#6b7280';
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon name="arrow-left" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>School Calendar</Text>
        <TouchableOpacity
          style={styles.addButton}
          onPress={() => {
            resetForm();
            setShowModal(true);
          }}
        >
          <Icon name="plus" size={16} color="#ffffff" />
          <Text style={styles.addButtonText}>Add Term</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {calendars.length === 0 ? (
          <View style={styles.emptyState}>
            <Icon name="calendar-multiple" size={80} color={isDarkMode ? '#374151' : '#9ca3af'} />
            <Text style={styles.emptyStateText}>
              No calendar terms found.{'\n'}Create your first academic term to get started.
            </Text>
          </View>
        ) : (
          calendars.map((calendar, index) => (
            <View key={calendar.id} style={styles.calendarItem}>
              <View style={styles.calendarHeader}>
                <Text style={styles.calendarTitle}>{calendar.term_name}</Text>
                <View style={[styles.statusBadge, { backgroundColor: getStatusColor(calendar.status) }]}>
                  <Text style={styles.statusText}>{calendar.status.toUpperCase()}</Text>
                </View>
              </View>

              <View style={styles.calendarInfo}>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Academic Year:</Text>
                  <Text style={styles.infoValue}>{calendar.academic_year}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Term Period:</Text>
                  <Text style={styles.infoValue}>
                    {formatDate(calendar.opening_date)} - {formatDate(calendar.closing_date)}
                  </Text>
                </View>
                {calendar.midterm_break_start && calendar.midterm_break_end && (
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Midterm Break:</Text>
                    <Text style={styles.infoValue}>
                      {formatDate(calendar.midterm_break_start)} - {formatDate(calendar.midterm_break_end)}
                    </Text>
                  </View>
                )}
                {calendar.description && (
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Description:</Text>
                    <Text style={styles.infoValue}>{calendar.description}</Text>
                  </View>
                )}
              </View>

              <View style={styles.calendarActions}>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#3b82f6' }]}
                  onPress={() => handleEditCalendar(calendar)}
                >
                  <Icon name="pencil" size={14} color="#ffffff" />
                  <Text style={styles.actionButtonText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#ef4444' }]}
                  onPress={() => handleDeleteCalendar(calendar)}
                >
                  <Icon name="delete" size={14} color="#ffffff" />
                  <Text style={styles.actionButtonText}>Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Add/Edit Modal */}
      <Modal
        visible={showModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowModal(false)}
      >
        <View style={styles.modalOverlay}>
          <ScrollView style={styles.modalContent} showsVerticalScrollIndicator={false}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingCalendar ? 'Edit Calendar Term' : 'Add New Term'}
              </Text>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={() => setShowModal(false)}
              >
                <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Term Name *</Text>
              <TextInput
                style={styles.input}
                value={formData.term_name}
                onChangeText={(text) => setFormData({ ...formData, term_name: text })}
                placeholder="e.g., Term 1, First Semester"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Academic Year *</Text>
              <TextInput
                style={styles.input}
                value={formData.academic_year}
                onChangeText={(text) => setFormData({ ...formData, academic_year: text })}
                placeholder="e.g., 2024/2025"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Opening Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => setShowDatePicker({ field: 'opening_date', show: true })}
              >
                <Text style={styles.dateButtonText}>{formatDate(formData.opening_date)}</Text>
                <Icon name="calendar" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Closing Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => setShowDatePicker({ field: 'closing_date', show: true })}
              >
                <Text style={styles.dateButtonText}>{formatDate(formData.closing_date)}</Text>
                <Icon name="calendar" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Midterm Break Start</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => setShowDatePicker({ field: 'midterm_break_start', show: true })}
              >
                <Text style={styles.dateButtonText}>{formatDate(formData.midterm_break_start)}</Text>
                <Icon name="calendar" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Midterm Break End</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => setShowDatePicker({ field: 'midterm_break_end', show: true })}
              >
                <Text style={styles.dateButtonText}>{formatDate(formData.midterm_break_end)}</Text>
                <Icon name="calendar" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Description</Text>
              <TextInput
                style={[styles.input, { height: 80, textAlignVertical: 'top' }]}
                value={formData.description}
                onChangeText={(text) => setFormData({ ...formData, description: text })}
                placeholder="Optional description for this term"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                multiline
              />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: isDarkMode ? '#374151' : '#e5e7eb' }]}
                onPress={() => setShowModal(false)}
              >
                <Text style={[styles.modalButtonText, { color: isDarkMode ? '#ffffff' : '#1e293b' }]}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: '#3b82f6' }]}
                onPress={handleSaveCalendar}
              >
                <Text style={[styles.modalButtonText, { color: '#ffffff' }]}>
                  {editingCalendar ? 'Update' : 'Create'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Date Picker */}
      {showDatePicker.show && (
        <DateTimePicker
          value={formData[showDatePicker.field]}
          mode="date"
          display="default"
          onChange={(event, selectedDate) =>
            handleDateChange(event, selectedDate, showDatePicker.field)
          }
        />
      )}
    </View>
  );
};

export default CalendarManagement;
