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
import { Picker } from '@react-native-picker/picker';
import DateTimePicker from '@react-native-community/datetimepicker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../../ThemeContext';
import supabase from '../../../supabase';

const screenWidth = Dimensions.get('window').width;
const scheduleListPadding = Math.max(10, Math.floor(screenWidth * 0.04));
const modalContentWidth = Math.min(screenWidth - 40, 500);

const ScheduleManagement = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [schedules, setSchedules] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showTimePicker, setShowTimePicker] = useState({ field: null, show: false });
  const [selectedDay, setSelectedDay] = useState('Monday');

  const [formData, setFormData] = useState({
    day: 'Monday',
    start_time: new Date(),
    end_time: new Date(),
    subject: '',
    grade: '',
    stream: '',
    lesson_order: 1,
    lesson_type: 'Lesson',
    tsc_number: '',
  });

  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  const lessonTypes = ['Lesson', 'Break', 'Lunch'];
  const grades = ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'];

  useEffect(() => {
    loadSchedules();
    loadTeachers();
  }, []);

  const loadSchedules = async () => {
    try {
      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;
      const { data, error } = await supabase
        .from('lesson_schedule')
        .select(`
          *,
          teachers:tsc_number (name, tsc_number)
        `)
        .eq('school_id', school_id)
        .order('day')
        .order('lesson_order');

      if (error) {
        Alert.alert('Error', 'Failed to load schedules');
        console.error('Error loading schedules:', error);
        return;
      }

      setSchedules(data || []);
    } catch (error) {
      console.error('Error in loadSchedules:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadTeachers = async () => {
    try {
      const { data, error } = await supabase
        .from('teachers')
        .select('tsc_number, name')
        .order('name');

      if (error) {
        console.error('Error loading teachers:', error);
        return;
      }

      setTeachers(data || []);
    } catch (error) {
      console.error('Error in loadTeachers:', error);
    }
  };

  const handleSaveSchedule = async () => {
    try {
      if (!formData.day || !formData.start_time || !formData.end_time) {
        Alert.alert('Error', 'Please fill in all required fields');
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }
      // Get teacher's TSC number from user metadata
      const tscNumber = user.user_metadata?.tsc_number;
      const school_id = user.user_metadata?.school_id;
      if (!tscNumber) {
        Alert.alert('Error', 'TSC number not found in user profile');
        return;
      }

      const scheduleData = {
        ...formData,
        start_time: formatTimeForDB(formData.start_time),
        end_time: formatTimeForDB(formData.end_time),
        created_by: tscNumber,
        school_id: school_id, // Use user's school_id
      };

      let result;
      if (editingSchedule) {
        result = await supabase
          .from('lesson_schedule')
          .update(scheduleData)
          .eq('id', editingSchedule.id);
      } else {
        result = await supabase
          .from('lesson_schedule')
          .insert([scheduleData]);
      }

      if (result.error) {
        Alert.alert('Error', 'Failed to save schedule');
        console.error('Error saving schedule:', result.error);
        return;
      }

      Alert.alert('Success', `Schedule ${editingSchedule ? 'updated' : 'created'} successfully`);
      setShowModal(false);
      resetForm();
      loadSchedules();
    } catch (error) {
      console.error('Error in handleSaveSchedule:', error);
      Alert.alert('Error', 'An unexpected error occurred');
    }
  };

  const handleEditSchedule = (schedule) => {
    setEditingSchedule(schedule);
    setFormData({
      day: schedule.day,
      start_time: timeStringToDate(schedule.start_time),
      end_time: timeStringToDate(schedule.end_time),
      subject: schedule.subject || '',
      grade: schedule.grade || '',
      stream: schedule.stream || '',
      lesson_order: schedule.lesson_order || 1,
      lesson_type: schedule.lesson_type || 'Lesson',
      tsc_number: schedule.tsc_number || '',
    });
    setShowModal(true);
  };

  const handleDeleteSchedule = (schedule) => {
    Alert.alert(
      'Delete Schedule',
      `Are you sure you want to delete this schedule?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteSchedule(schedule.id) },
      ]
    );
  };

  const deleteSchedule = async (id) => {
    try {
      const { error } = await supabase
        .from('lesson_schedule')
        .delete()
        .eq('id', id);

      if (error) {
        Alert.alert('Error', 'Failed to delete schedule');
        console.error('Error deleting schedule:', error);
        return;
      }

      Alert.alert('Success', 'Schedule deleted successfully');
      loadSchedules();
    } catch (error) {
      console.error('Error in deleteSchedule:', error);
    }
  };

  const resetForm = () => {
    setFormData({
      day: 'Monday',
      start_time: new Date(),
      end_time: new Date(),
      subject: '',
      grade: '',
      stream: '',
      lesson_order: 1,
      lesson_type: 'Lesson',
      tsc_number: '',
    });
    setEditingSchedule(null);
  };

  const handleTimeChange = (event, selectedTime, field) => {
    setShowTimePicker({ field: null, show: false });
    if (selectedTime) {
      setFormData({ ...formData, [field]: selectedTime });
    }
  };

  const formatTime = (time) => {
    if (typeof time === 'string') {
      return time;
    }
    return time.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };

  const formatTimeForDB = (time) => {
    const hours = time.getHours().toString().padStart(2, '0');
    const minutes = time.getMinutes().toString().padStart(2, '0');
    return `${hours}:${minutes}:00`;
  };

  const timeStringToDate = (timeString) => {
    if (!timeString) return new Date();
    const [hours, minutes] = timeString.split(':');
    const date = new Date();
    date.setHours(parseInt(hours), parseInt(minutes), 0, 0);
    return date;
  };

  const getSchedulesByDay = (day) => {
    return schedules.filter(schedule => schedule.day === day);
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
      backgroundColor: '#10b981',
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
    },
    dayTabs: {
      flexDirection: 'row',
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#333' : '#e2e8f0',
    },
    dayTab: {
      flex: 1,
      paddingVertical: 15,
      alignItems: 'center',
    },
    dayTabActive: {
      borderBottomWidth: 2,
      borderBottomColor: '#10b981',
    },
    dayTabText: {
      fontSize: 14,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      fontWeight: '500',
    },
    dayTabTextActive: {
      color: '#10b981',
      fontWeight: '600',
    },
    scheduleList: {
      flex: 1,
      padding: scheduleListPadding,
    },
    scheduleItem: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: 15,
      marginBottom: 10,
      elevation: 2,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.1,
      shadowRadius: 2,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#333' : 'transparent',
    },
    scheduleHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    scheduleTime: {
      fontSize: 16,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    lessonOrder: {
      backgroundColor: '#10b981',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
    },
    lessonOrderText: {
      color: '#ffffff',
      fontSize: 12,
      fontWeight: '600',
    },
    scheduleDetails: {
      marginBottom: 8,
    },
    detailRow: {
      flexDirection: 'row',
      marginBottom: 4,
    },
    detailLabel: {
      fontSize: 14,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      fontWeight: '500',
      width: 80,
    },
    detailValue: {
      fontSize: 14,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      flex: 1,
    },
    scheduleActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      borderTopWidth: 1,
      borderTopColor: isDarkMode ? '#333' : '#e2e8f0',
      paddingTop: 8,
    },
    actionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 6,
      marginLeft: 8,
    },
    actionButtonText: {
      color: '#ffffff',
      fontWeight: '600',
      marginLeft: 4,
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
    picker: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    timeButton: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    timeButtonText: {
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

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon name="arrow-left" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Lesson Schedule</Text>
        <TouchableOpacity
          style={styles.addButton}
          onPress={() => {
            resetForm();
            setShowModal(true);
          }}
        >
          <Icon name="plus" size={16} color="#ffffff" />
          <Text style={styles.addButtonText}>Add</Text>
        </TouchableOpacity>
      </View>

      {/* Day Tabs */}
      <View style={styles.dayTabs}>
        {days.map((day) => (
          <TouchableOpacity
            key={day}
            style={[styles.dayTab, selectedDay === day && styles.dayTabActive]}
            onPress={() => setSelectedDay(day)}
          >
            <Text style={[styles.dayTabText, selectedDay === day && styles.dayTabTextActive]}>
              {day.substring(0, 3)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView style={styles.scheduleList} showsVerticalScrollIndicator={false}>
        {getSchedulesByDay(selectedDay).length === 0 ? (
          <View style={styles.emptyState}>
            <Icon name="timetable" size={80} color={isDarkMode ? '#374151' : '#9ca3af'} />
            <Text style={styles.emptyStateText}>
              No schedules found for {selectedDay}.{'\n'}Add a lesson to get started.
            </Text>
          </View>
        ) : (
          getSchedulesByDay(selectedDay).map((schedule, index) => (
            <View key={schedule.id} style={styles.scheduleItem}>
              <View style={styles.scheduleHeader}>
                <Text style={styles.scheduleTime}>
                  {formatTime(schedule.start_time)} - {formatTime(schedule.end_time)}
                </Text>
                <View style={styles.lessonOrder}>
                  <Text style={styles.lessonOrderText}>{schedule.lesson_order}</Text>
                </View>
              </View>

              <View style={styles.scheduleDetails}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Type:</Text>
                  <Text style={styles.detailValue}>{schedule.lesson_type}</Text>
                </View>
                {schedule.subject && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Subject:</Text>
                    <Text style={styles.detailValue}>{schedule.subject}</Text>
                  </View>
                )}
                {schedule.grade && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Grade:</Text>
                    <Text style={styles.detailValue}>{schedule.grade}</Text>
                  </View>
                )}
                {schedule.stream && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Stream:</Text>
                    <Text style={styles.detailValue}>{schedule.stream}</Text>
                  </View>
                )}
                {schedule.teachers && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Teacher:</Text>
                    <Text style={styles.detailValue}>{schedule.teachers.name}</Text>
                  </View>
                )}
              </View>

              <View style={styles.scheduleActions}>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#3b82f6' }]}
                  onPress={() => handleEditSchedule(schedule)}
                >
                  <Icon name="pencil" size={12} color="#ffffff" />
                  <Text style={styles.actionButtonText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#ef4444' }]}
                  onPress={() => handleDeleteSchedule(schedule)}
                >
                  <Icon name="delete" size={12} color="#ffffff" />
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
                {editingSchedule ? 'Edit Schedule' : 'Add Schedule'}
              </Text>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={() => setShowModal(false)}
              >
                <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Day *</Text>
              <View style={styles.picker}>
                <Picker
                  selectedValue={formData.day}
                  onValueChange={(value) => setFormData({ ...formData, day: value })}
                  style={{ color: isDarkMode ? '#ffffff' : '#1e293b' }}
                >
                  {days.map((day) => (
                    <Picker.Item key={day} label={day} value={day} />
                  ))}
                </Picker>
              </View>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Start Time *</Text>
              <TouchableOpacity
                style={styles.timeButton}
                onPress={() => setShowTimePicker({ field: 'start_time', show: true })}
              >
                <Text style={styles.timeButtonText}>{formatTime(formData.start_time)}</Text>
                <Icon name="clock" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>End Time *</Text>
              <TouchableOpacity
                style={styles.timeButton}
                onPress={() => setShowTimePicker({ field: 'end_time', show: true })}
              >
                <Text style={styles.timeButtonText}>{formatTime(formData.end_time)}</Text>
                <Icon name="clock" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Lesson Type</Text>
              <View style={styles.picker}>
                <Picker
                  selectedValue={formData.lesson_type}
                  onValueChange={(value) => setFormData({ ...formData, lesson_type: value })}
                  style={{ color: isDarkMode ? '#ffffff' : '#1e293b' }}
                >
                  {lessonTypes.map((type) => (
                    <Picker.Item key={type} label={type} value={type} />
                  ))}
                </Picker>
              </View>
            </View>

            {formData.lesson_type === 'Lesson' && (
              <>
                <View style={styles.formGroup}>
                  <Text style={styles.label}>Subject</Text>
                  <TextInput
                    style={styles.input}
                    value={formData.subject}
                    onChangeText={(text) => setFormData({ ...formData, subject: text })}
                    placeholder="e.g., Mathematics, English"
                    placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                  />
                </View>

                <View style={styles.formGroup}>
                  <Text style={styles.label}>Grade</Text>
                  <View style={styles.picker}>
                    <Picker
                      selectedValue={formData.grade}
                      onValueChange={(value) => setFormData({ ...formData, grade: value })}
                      style={{ color: isDarkMode ? '#ffffff' : '#1e293b' }}
                    >
                      <Picker.Item label="Select Grade" value="" />
                      {grades.map((grade) => (
                        <Picker.Item key={grade} label={grade} value={grade} />
                      ))}
                    </Picker>
                  </View>
                </View>

                <View style={styles.formGroup}>
                  <Text style={styles.label}>Stream</Text>
                  <TextInput
                    style={styles.input}
                    value={formData.stream}
                    onChangeText={(text) => setFormData({ ...formData, stream: text })}
                    placeholder="e.g., A, B, North, South"
                    placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                  />
                </View>

                <View style={styles.formGroup}>
                  <Text style={styles.label}>Teacher</Text>
                  <View style={styles.picker}>
                    <Picker
                      selectedValue={formData.tsc_number}
                      onValueChange={(value) => setFormData({ ...formData, tsc_number: value })}
                      style={{ color: isDarkMode ? '#ffffff' : '#1e293b' }}
                    >
                      <Picker.Item label="Select Teacher" value="" />
                      {teachers.map((teacher) => (
                        <Picker.Item 
                          key={teacher.tsc_number} 
                          label={teacher.name} 
                          value={teacher.tsc_number} 
                        />
                      ))}
                    </Picker>
                  </View>
                </View>
              </>
            )}

            <View style={styles.formGroup}>
              <Text style={styles.label}>Lesson Order</Text>
              <TextInput
                style={styles.input}
                value={formData.lesson_order.toString()}
                onChangeText={(text) => setFormData({ ...formData, lesson_order: parseInt(text) || 1 })}
                placeholder="1"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                keyboardType="numeric"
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
                style={[styles.modalButton, { backgroundColor: '#10b981' }]}
                onPress={handleSaveSchedule}
              >
                <Text style={[styles.modalButtonText, { color: '#ffffff' }]}>
                  {editingSchedule ? 'Update' : 'Create'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Time Picker */}
      {showTimePicker.show && (
        <DateTimePicker
          value={formData[showTimePicker.field]}
          mode="time"
          display="default"
          onChange={(event, selectedTime) =>
            handleTimeChange(event, selectedTime, showTimePicker.field)
          }
        />
      )}
    </View>
  );
};

export default ScheduleManagement;
