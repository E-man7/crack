import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Modal, TextInput, ActivityIndicator, FlatList, useWindowDimensions } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import DateTimePicker from '../../../components/ui/DateTimePicker'; // web-safe
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';

const TermEventsManagement = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [events, setEvents] = useState([]);
  const [schoolCalendars, setSchoolCalendars] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerField, setDatePickerField] = useState(null);
  
  // Form state
  const [eventName, setEventName] = useState('');
  const [eventDescription, setEventDescription] = useState('');
  const [eventDate, setEventDate] = useState(new Date());
  const [eventEndDate, setEventEndDate] = useState(new Date());
  const [eventColor, setEventColor] = useState('#10b981');
  const [selectedCalendarId, setSelectedCalendarId] = useState('');
  const [eventType, setEventType] = useState('Event');
  const [saving, setSaving] = useState(false);

  // Predefined event colors
  const eventColors = [
    { color: '#10b981', name: 'Green' },
    { color: '#3b82f6', name: 'Blue' },
    { color: '#ef4444', name: 'Red' },
    { color: '#f59e0b', name: 'Orange' },
    { color: '#8b5cf6', name: 'Purple' },
    { color: '#06b6d4', name: 'Cyan' },
    { color: '#ec4899', name: 'Pink' },
    { color: '#84cc16', name: 'Lime' },
  ];

  const { width: screenWidth } = useWindowDimensions(); // updates on rotation / resize
  const modalContentWidth = Math.min(screenWidth - 40, 500);
  const modalContentMaxHeight = Math.min(screenWidth > 600 ? 600 : screenWidth * 0.9, 600);

  // Event type config for badges/icons
  const eventTypeConfig = {
    Event: { color: '#10b981', icon: 'event' },
    CATs: { color: '#f59e0b', icon: 'assignment' },
    'Mid-term': { color: '#3b82f6', icon: 'schedule' },
    'End-of-term': { color: '#8b5cf6', icon: 'gavel' },
    Other: { color: '#6b7280', icon: 'more-horiz' },
  };

  // Relative date display
  const getRelativeDate = (dateStr) => {
    const eventDate = new Date(dateStr);
    const today = new Date();
    today.setHours(0,0,0,0);
    eventDate.setHours(0,0,0,0);
    const diffTime = eventDate - today;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Tomorrow';
    if (diffDays > 1 && diffDays <= 7) return `In ${diffDays} days`;
    if (diffDays < 0 && diffDays >= -7) return `${Math.abs(diffDays)} days ago`;
    return formatDate(dateStr);
  };

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      await Promise.all([loadEvents(), loadSchoolCalendars()]);
    } catch (error) {
      console.error('Error loading data:', error);
      Alert.alert('Error', 'Failed to load data');
    } finally {
      setLoading(false);
    }
  };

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

  const loadEvents = async () => {
    try {
      // Get current user's school_id robustly
      const school_id = await getSchoolId();
      if (!school_id) throw new Error('School ID not found');
      // Use event_start_date for ordering
      const { data, error } = await supabase
        .from('term_events')
        .select('*')
        .eq('school_id', school_id)
        .order('event_start_date', { ascending: true });

      if (error) throw error;
      setEvents(data || []);
    } catch (error) {
      console.error('Error loading events:', error);
      throw error;
    }
  };

  const loadSchoolCalendars = async () => {
    try {
      // Get current user's school_id robustly
      const school_id = await getSchoolId();
      if (!school_id) throw new Error('School ID not found');
      const { data, error } = await supabase
        .from('school_calendar')
        .select('id, term_name, opening_date, closing_date')
        .eq('school_id', school_id)
        .order('opening_date', { ascending: false });

      if (error) throw error;
      setSchoolCalendars(data || []);
    } catch (error) {
      console.error('Error loading school calendars:', error);
      throw error;
    }
  };

  const openModal = (event = null) => {
    if (event) {
      setEditingEvent(event);
      setEventName(event.event_name);
      setEventDescription(event.event_description || '');
      setEventDate(new Date(event.event_start_date));
      setEventColor(event.event_color || '#10b981');
      setSelectedCalendarId(event.school_calendar_id);
      setEventType(event.event_type || 'Event');
      setEventEndDate(event.event_end_date ? new Date(event.event_end_date) : new Date(event.event_start_date));
    } else {
      resetForm();
      // Auto-select current term
      const now = new Date();
      const currentTerm = schoolCalendars.find(cal =>
        new Date(cal.opening_date) <= now && new Date(cal.closing_date) >= now
      );
      if (currentTerm) setSelectedCalendarId(currentTerm.id);
    }
    setShowModal(true);
  };

  const resetForm = () => {
    setEditingEvent(null);
    setEventName('');
    setEventDescription('');
    setEventDate(new Date());
    setEventEndDate(new Date());
    setEventColor('#10b981');
    setSelectedCalendarId('');
    setEventType('Event');
  };

  const closeModal = () => {
    setShowModal(false);
    resetForm();
  };

  const saveEvent = async () => {
    if (!eventName.trim()) {
      Alert.alert('Error', 'Please enter an event name');
      return;
    }
    if (!selectedCalendarId) {
      Alert.alert('Error', 'Please select a school calendar term');
      return;
    }
    if (!eventType) {
      Alert.alert('Error', 'Please select an event type');
      return;
    }
    try {
      setSaving(true);
      // Get current user's school_id robustly
      const school_id = await getSchoolId();
      if (!school_id) throw new Error('School ID not found');
      const eventData = {
        event_name: eventName.trim(),
        event_description: eventDescription.trim() || null,
        event_start_date: eventDate.toISOString().split('T')[0],
        event_end_date: eventEndDate ? eventEndDate.toISOString().split('T')[0] : eventDate.toISOString().split('T')[0],
        event_color: eventColor,
        school_calendar_id: selectedCalendarId,
        event_type: eventType,
        school_id: school_id,
      };

      let result;
      if (editingEvent) {
        result = await supabase
          .from('term_events')
          .update(eventData)
          .eq('id', editingEvent.id);
      } else {
        result = await supabase
          .from('term_events')
          .insert([eventData]);
      }

      if (result.error) throw result.error;

      Alert.alert(
        'Success',
        `Event ${editingEvent ? 'updated' : 'created'} successfully!`
      );

      closeModal();
      await loadEvents();
    } catch (error) {
      console.error('Error saving event:', error);
      Alert.alert('Error', 'Failed to save event. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const deleteEvent = async (event) => {
    Alert.alert(
      'Delete Event',
      `Are you sure you want to delete "${event.event_name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('term_events')
                .delete()
                .eq('id', event.id);

              if (error) throw error;

              Alert.alert('Success', 'Event deleted successfully!');
              await loadEvents();
            } catch (error) {
              console.error('Error deleting event:', error);
              Alert.alert('Error', 'Failed to delete event');
            }
          },
        },
      ]
    );
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const renderEventItem = ({ item }) => {
    const calendar = schoolCalendars.find(cal => cal.id === item.school_calendar_id);
    const termColor = calendar?.term_color || '#3b82f6';
    return (
      <View style={[styles.eventItem, { borderLeftColor: item.event_color }]}>
        <View style={styles.eventHeader}>
          <View style={styles.eventInfo}>
            <Text style={[styles.eventName, { color: isDarkMode ? '#FFF' : '#1f2937' }]}>
              {item.event_name}
            </Text>
            <Text style={[styles.eventDate, { color: isDarkMode ? '#9ca3af' : '#6b7280' }]}>
              {getRelativeDate(item.event_start_date)}
              {item.event_end_date && item.event_end_date !== item.event_start_date
                ? ` - ${getRelativeDate(item.event_end_date)}`
                : ''}
            </Text>
            {item.event_description && (
              <Text style={[styles.eventDescription, { color: isDarkMode ? '#d1d5db' : '#4b5563' }]}>
                {item.event_description}
              </Text>
            )}
            {/* Calendar Term Chip */}
            <View style={{
              backgroundColor: termColor + '20',
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 12,
              alignSelf: 'flex-start',
              marginTop: 4,
              marginBottom: 2,
            }}>
              <Text style={{ color: termColor, fontWeight: '600' }}>
                {calendar?.term_name || 'Unknown Term'}
              </Text>
            </View>
            {/* Event Type Badge */}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
              <Icon name={eventTypeConfig[item.event_type]?.icon || 'event'}
                size={14}
                color={eventTypeConfig[item.event_type]?.color || '#6b7280'} />
              <Text style={[styles.termInfo, {
                color: eventTypeConfig[item.event_type]?.color || '#6b7280',
                marginLeft: 4,
                fontWeight: '600'
              }]}>
                {item.event_type}
              </Text>
            </View>
          </View>
          <View style={styles.eventActions}>
            <TouchableOpacity
              style={[styles.actionButton, styles.editButton]}
              onPress={() => openModal(item)}
            >
              <Icon name="edit" size={20} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionButton, styles.deleteButton]}
              onPress={() => deleteEvent(item)}
            >
              <Icon name="delete" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>
      </View>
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
      padding: 5,
    },
    headerContent: {
      flex: 1,
    },
    headerTitle: {
      fontSize: 24,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    headerSubtitle: {
      fontSize: 14,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      marginTop: 2,
    },
    addButton: {
      backgroundColor: isDarkMode ? '#0984e3' : '#3b82f6',
      borderRadius: 8,
      paddingHorizontal: 15,
      paddingVertical: 8,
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
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    loadingText: {
      color: isDarkMode ? '#94a3b8' : '#64748b',
      marginTop: 10,
    },
    eventsList: {
      flex: 1,
    },
    eventItem: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: 15,
      marginBottom: 12,
      borderLeftWidth: 4,
      elevation: 2,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
    },
    eventHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    eventInfo: {
      flex: 1,
      marginRight: 10,
    },
    eventName: {
      fontSize: 18,
      fontWeight: '600',
      marginBottom: 4,
    },
    eventDate: {
      fontSize: 14,
      marginBottom: 6,
    },
    eventDescription: {
      fontSize: 14,
      marginBottom: 6,
      lineHeight: 20,
    },
    termInfo: {
      fontSize: 12,
      fontWeight: '500',
    },
    eventActions: {
      flexDirection: 'row',
      gap: 8,
    },
    actionButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      justifyContent: 'center',
      alignItems: 'center',
    },
    editButton: {
      backgroundColor: '#10b981',
    },
    deleteButton: {
      backgroundColor: '#ef4444',
    },
    emptyContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 50,
    },
    emptyText: {
      fontSize: 16,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      textAlign: 'center',
      marginTop: 10,
    },
    // Modal styles
    modalContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
    modalContent: {
      // Make modal full screen
      width: '100%',
      height: '100%',
      maxWidth: undefined,
      maxHeight: undefined,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 0,
      padding: 20,
      justifyContent: 'center',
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
      marginBottom: 20,
    },
    label: {
      fontSize: 16,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 8,
    },
    input: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#374151' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      backgroundColor: isDarkMode ? '#1f2937' : '#ffffff',
    },
    textArea: {
      minHeight: 80,
      textAlignVertical: 'top',
    },
    dateButton: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#374151' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      backgroundColor: isDarkMode ? '#1f2937' : '#ffffff',
    },
    dateButtonText: {
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    colorGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    colorOption: {
      width: 40,
      height: 40,
      borderRadius: 20,
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 2,
      borderColor: 'transparent',
    },
    selectedColor: {
      borderColor: isDarkMode ? '#ffffff' : '#1e293b',
    },
    pickerButton: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#374151' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      backgroundColor: isDarkMode ? '#1f2937' : '#ffffff',
    },
    pickerButtonText: {
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 20,
    },
    modalButton: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 8,
    },
    cancelButton: {
      backgroundColor: isDarkMode ? '#374151' : '#e5e7eb',
    },
    saveButton: {
      backgroundColor: isDarkMode ? '#0984e3' : '#3b82f6',
    },
    modalButtonText: {
      fontSize: 16,
      fontWeight: '600',
    },
    cancelButtonText: {
      color: isDarkMode ? '#d1d5db' : '#374151',
    },
    saveButtonText: {
      color: '#ffffff',
    },
  });

  if (loading) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => navigation.goBack()}
          >
            <Icon name="arrow-back" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
          </TouchableOpacity>
          <View style={styles.headerContent}>
            <Text style={styles.headerTitle}>Term Events</Text>
            <Text style={styles.headerSubtitle}>Loading...</Text>
          </View>
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={isDarkMode ? '#0984e3' : '#3b82f6'} />
          <Text style={styles.loadingText}>Loading events...</Text>
        </View>
      </View>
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
          <Icon name="arrow-back" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        <View style={styles.headerContent}>
          <Text style={styles.headerTitle}>Term Events</Text>
          <Text style={styles.headerSubtitle}>
            Manage school trips, activities, holidays, and events
          </Text>
        </View>
        <TouchableOpacity style={styles.addButton} onPress={() => openModal()}>
          <Icon name="add" size={20} color="#ffffff" />
          <Text style={styles.addButtonText}>Add Event</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.content}>
        {events.length === 0 ? (
          <View style={styles.emptyContainer}>
            <Icon name="event" size={80} color={isDarkMode ? '#374151' : '#d1d5db'} />
            <Text style={styles.emptyText}>
              No events found.{'\n'}Tap "Add Event" to create your first event.
            </Text>
          </View>
        ) : (
          <FlatList
            data={events}
            renderItem={renderEventItem}
            keyExtractor={(item) => item.id}
            style={styles.eventsList}
            showsVerticalScrollIndicator={false}
            refreshing={loading}
            onRefresh={loadData}
          />
        )}
      </View>

      {/* Add/Edit Event Modal */}
      <Modal
        visible={showModal}
        transparent={true}
        animationType="slide"
        onRequestClose={closeModal}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingEvent ? 'Edit Event' : 'Add New Event'}
              </Text>
              <TouchableOpacity style={styles.closeButton} onPress={closeModal}>
                <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.formGroup}>
                <Text style={styles.label}>Event Name *</Text>
                <TextInput
                  style={styles.input}
                  value={eventName}
                  onChangeText={setEventName}
                  placeholder="Enter event name (e.g., School Trip, Sports Day)"
                  placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Description</Text>
                <TextInput
                  style={[styles.input, styles.textArea]}
                  value={eventDescription}
                  onChangeText={setEventDescription}
                  placeholder="Optional event description"
                  placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                  multiline
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Event Type *</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {['Event', 'CATs', 'Mid-term', 'End-of-term', 'Other'].map(type => (
                    <TouchableOpacity
                      key={type}
                      style={[
                        styles.pickerButton,
                        { marginRight: 10 },
                        eventType === type && {
                          backgroundColor: isDarkMode ? '#0984e3' : '#3b82f6',
                          borderColor: isDarkMode ? '#0984e3' : '#3b82f6',
                        },
                      ]}
                      onPress={() => setEventType(type)}
                    >
                      <Text
                        style={[
                          styles.pickerButtonText,
                          eventType === type && { color: '#ffffff' },
                        ]}
                      >
                        {type}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Event Start Date *</Text>
                <TouchableOpacity
                  style={styles.dateButton}
                  onPress={() => { setShowDatePicker(true); setDatePickerField('start'); }}
                >
                  <Text style={styles.dateButtonText}>
                    {formatDate(eventDate.toISOString())}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Event End Date *</Text>
                <TouchableOpacity
                  style={styles.dateButton}
                  onPress={() => { setShowDatePicker(true); setDatePickerField('end'); }}
                >
                  <Text style={styles.dateButtonText}>
                    {formatDate(eventEndDate.toISOString())}
                  </Text>
                </TouchableOpacity>
                {eventEndDate < eventDate && (
                  <Text style={{ color: '#ef4444', fontSize: 12, marginTop: 4 }}>
                    End date must be after start date
                  </Text>
                )}
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>School Term *</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {schoolCalendars
                    .filter(cal => new Date(cal.closing_date) >= new Date())
                    .map((calendar) => (
                    <TouchableOpacity
                      key={calendar.id}
                      style={[
                        styles.pickerButton,
                        { marginRight: 10 },
                        selectedCalendarId === calendar.id && {
                          backgroundColor: isDarkMode ? '#0984e3' : '#3b82f6',
                          borderColor: isDarkMode ? '#0984e3' : '#3b82f6',
                        },
                      ]}
                      onPress={() => setSelectedCalendarId(calendar.id)}
                    >
                      <Text
                        style={[
                          styles.pickerButtonText,
                          selectedCalendarId === calendar.id && { color: '#ffffff' },
                        ]}
                      >
                        {calendar.term_name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              <View style={styles.formGroup}>
                <Text style={styles.label}>Event Color</Text>
                <View style={styles.colorGrid}>
                  {eventColors.map((colorOption) => (
                    <TouchableOpacity
                      key={colorOption.color}
                      style={[
                        styles.colorOption,
                        { backgroundColor: colorOption.color },
                        eventColor === colorOption.color && styles.selectedColor,
                      ]}
                      onPress={() => setEventColor(colorOption.color)}
                    >
                      {eventColor === colorOption.color && (
                        <Icon name="check" size={20} color="#ffffff" />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity style={[styles.modalButton, styles.cancelButton]} onPress={closeModal}>
                <Text style={[styles.modalButtonText, styles.cancelButtonText]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, styles.saveButton]}
                onPress={saveEvent}
                disabled={saving}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={[styles.modalButtonText, styles.saveButtonText]}>
                    {editingEvent ? 'Update' : 'Create'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Date Picker */}
      {showDatePicker && (
        <DateTimePicker
          value={datePickerField === 'end' ? eventEndDate : eventDate}
          mode="date"
          display="default"
          onChange={(event, selectedDate) => {
            setShowDatePicker(false);
            if (selectedDate) {
              if (datePickerField === 'end') {
                setEventEndDate(selectedDate);
              } else {
                setEventDate(selectedDate);
                // Smart default: if start > end, update end
                if (selectedDate > eventEndDate) {
                  setEventEndDate(selectedDate);
                }
              }
            }
          }}
        />
      )}
    </View>
    </Screen>
  );
};

export default TermEventsManagement;
