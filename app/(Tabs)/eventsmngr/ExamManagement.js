import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Alert, Modal, Platform, RefreshControl, useWindowDimensions } from 'react-native';
import DateTimePicker from '../../../components/ui/DateTimePicker'; // web-safe
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';

const ExamManagement = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [examEvents, setExamEvents] = useState([]);
  const [calendars, setCalendars] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingExam, setEditingExam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showDatePicker, setShowDatePicker] = useState({ field: null, show: false });
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const [formData, setFormData] = useState({
    calendar_id: '',
    exam_type: 'CATs',
    exam_name: '',
    start_date: new Date(),
    end_date: new Date(),
    subjects: [],
    grade_levels: [],
    color_code: '#ef4444',
    notes: '',
    is_active: true,
  });

  const examTypes = ['CATs', 'Mid-term', 'End-of-term', 'Other'];
  const examColors = [
    { name: 'Red', value: '#ef4444' },
    { name: 'Blue', value: '#3b82f6' },
    { name: 'Green', value: '#10b981' },
    { name: 'Orange', value: '#f59e0b' },
    { name: 'Purple', value: '#8b5cf6' },
    { name: 'Pink', value: '#ec4899' },
  ];

  const subjects = [
    'Mathematics', 'English', 'Kiswahili', 'Science', 'Social Studies',
    'Religious Education', 'Physical Education', 'Creative Arts', 'Life Skills'
  ];

  const gradeLevels = [
    'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 
    'Grade 6', 'Grade 7', 'Grade 8'
  ];

  // Load calendar terms for display and selection
  useEffect(() => {
    loadCalendars();
    loadExamEvents();
  }, []);

  const loadCalendars = async () => {
    try {
      // Get current user's details
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        setCalendars([]);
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
        setCalendars([]);
        return;
      }

      // Fetch all terms for this school
      const { data, error } = await supabase
        .from('school_calendar')
        .select('id, term_name, academic_year, opening_date, closing_date, term_color, status')
        .eq('school_id', school_id)
        .order('opening_date', { ascending: false });

      if (error) {
        console.error('Error loading calendar terms:', error);
        setCalendars([]);
        return;
      }

      setCalendars(data || []);
    } catch (error) {
      console.error('Error in loadCalendars:', error);
      setCalendars([]);
    }
  };

  const loadExamEvents = async () => {
    try {
      // Get current user's school_id
      const { data: { user } } = await supabase.auth.getUser();
      const school_id = user?.user_metadata?.school_id;
      const { data, error } = await supabase
        .from('exam_events')
        .select(`
          *,
          school_calendar (term_name, academic_year),
          teachers:created_by (name, tsc_number)
        `)
        .eq('school_id', school_id)
        .order('start_date', { ascending: true });

      if (error) {
        Alert.alert('Error', 'Failed to load exam events');
        console.error('Error loading exam events:', error);
        return;
      }

      // Parse JSON strings back into arrays
      const processedData = (data || []).map(exam => ({
        ...exam,
        subjects: exam.subjects ? (typeof exam.subjects === 'string' ? JSON.parse(exam.subjects) : exam.subjects) : [],
        grade_levels: exam.grade_levels ? (typeof exam.grade_levels === 'string' ? JSON.parse(exam.grade_levels) : exam.grade_levels) : [],
      }));

      setExamEvents(processedData);
    } catch (error) {
      console.error('Error in loadExamEvents:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveExam = async () => {
    // Validate required fields
    if (!formData.calendar_id) {
      Alert.alert('Error', 'Please select a calendar term');
      return;
    }
    if (!formData.exam_name?.trim()) {
      Alert.alert('Error', 'Please enter an exam name');
      return;
    }
    if (!formData.subjects || formData.subjects.length === 0) {
      Alert.alert('Error', 'Please select at least one subject');
      return;
    }
    if (!formData.grade_levels || formData.grade_levels.length === 0) {
      Alert.alert('Error', 'Please select at least one grade level');
      return;
    }
    if (!(formData.start_date instanceof Date) || !(formData.end_date instanceof Date)) {
      Alert.alert('Error', 'Please select valid start and end dates');
      return;
    }
    if (formData.start_date > formData.end_date) {
      Alert.alert('Error', 'End date must be on or after start date');
      return;
    }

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

      const examData = {
        ...formData,
        start_date: formData.start_date.toISOString().split('T')[0],
        end_date: formData.end_date.toISOString().split('T')[0],
        subjects: JSON.stringify(formData.subjects),
        grade_levels: JSON.stringify(formData.grade_levels),
        created_by: teacherData.tsc_number,
        school_id: school_id,
      };

      let result;
      if (editingExam) {
        result = await supabase
          .from('exam_events')
          .update(examData)
          .eq('id', editingExam.id);
      } else {
        result = await supabase
          .from('exam_events')
          .insert([examData]);
      }

      if (result.error) {
        Alert.alert('Error', 'Failed to save exam event');
        console.error('Error saving exam event:', result.error);
        return;
      }

      Alert.alert('Success', `Exam event ${editingExam ? 'updated' : 'created'} successfully`);
      setShowModal(false);
      resetForm();
      loadExamEvents();
    } catch (error) {
      console.error('Error in handleSaveExam:', error);
      Alert.alert('Error', 'An unexpected error occurred');
    }
  };

  const handleEditExam = (exam) => {
    setEditingExam(exam);
    
    // Parse subjects and grade_levels if they are JSON strings
    let subjects = [];
    let grade_levels = [];
    
    if (exam.subjects) {
      if (typeof exam.subjects === 'string') {
        try {
          subjects = JSON.parse(exam.subjects);
        } catch (e) {
          subjects = [];
        }
      } else if (Array.isArray(exam.subjects)) {
        subjects = exam.subjects;
      }
    }
    
    if (exam.grade_levels) {
      if (typeof exam.grade_levels === 'string') {
        try {
          grade_levels = JSON.parse(exam.grade_levels);
        } catch (e) {
          grade_levels = [];
        }
      } else if (Array.isArray(exam.grade_levels)) {
        grade_levels = exam.grade_levels;
      }
    }
    
    setFormData({
      calendar_id: exam.calendar_id,
      exam_type: exam.exam_type,
      exam_name: exam.exam_name,
      start_date: new Date(exam.start_date),
      end_date: new Date(exam.end_date),
      subjects: subjects,
      grade_levels: grade_levels,
      color_code: exam.color_code || '#ef4444',
      notes: exam.notes || '',
      is_active: exam.is_active,
    });
    setShowModal(true);
  };

  const handleDeleteExam = (exam) => {
    Alert.alert(
      'Delete Exam Event',
      `Are you sure you want to delete "${exam.exam_name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteExam(exam.id) },
      ]
    );
  };

  const handleToggleActive = async (exam) => {
    try {
      const { error } = await supabase
        .from('exam_events')
        .update({ is_active: !exam.is_active })
        .eq('id', exam.id);

      if (error) {
        Alert.alert('Error', 'Failed to update exam status');
        console.error('Error updating exam:', error);
        return;
      }

      loadExamEvents();
    } catch (error) {
      console.error('Error in handleToggleActive:', error);
    }
  };

  const deleteExam = async (id) => {
    try {
      const { error } = await supabase
        .from('exam_events')
        .delete()
        .eq('id', id);

      if (error) {
        Alert.alert('Error', 'Failed to delete exam event');
        console.error('Error deleting exam event:', error);
        return;
      }

      Alert.alert('Success', 'Exam event deleted successfully');
      loadExamEvents();
    } catch (error) {
      console.error('Error in deleteExam:', error);
    }
  };

  const resetForm = () => {
    setFormData({
      calendar_id: '',
      exam_type: 'CATs',
      exam_name: '',
      start_date: new Date(),
      end_date: new Date(),
      subjects: [],
      grade_levels: [],
      color_code: '#ef4444',
      notes: '',
      is_active: true,
    });
    setEditingExam(null);
  };

  const handleDateChange = (event, selectedDate, field) => {
    setShowDatePicker({ field: null, show: false });
    
    // Handle different event types (dismissal vs selection)
    if (event?.type === 'set' && selectedDate) {
      setFormData({ ...formData, [field]: selectedDate });
    } else if (event?.type === 'dismissed') {
      // Date picker was dismissed without selection
      return;
    } else if (selectedDate) {
      // Fallback for when event type is not available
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

  const toggleArrayItem = (array, item) => {
    if (array.includes(item)) {
      return array.filter(i => i !== item);
    } else {
      return [...array, item];
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadExamEvents();
    setRefreshing(false);
  };

  const filteredExams = examEvents.filter(exam =>
    exam.exam_name.toLowerCase().includes(search.toLowerCase()) ||
    exam.exam_type.toLowerCase().includes(search.toLowerCase())
  );

  const getExamTypeColor = (type) => {
    switch(type) {
      case 'CATs': return '#f59e0b';
      case 'Mid-term': return '#3b82f6';
      case 'End-of-term': return '#8b5cf6';
      default: return '#6b7280';
    }
  };

  const getExamTypeIcon = (type) => {
    switch(type) {
      case 'CATs': return 'book-open-variant';
      case 'Mid-term': return 'calendar-month';
      case 'End-of-term': return 'calendar-check';
      default: return 'clipboard-text';
    }
  };

  const getDurationText = (start, end) => {
    const startDate = new Date(start);
    const endDate = new Date(end);
    const diffTime = endDate - startDate;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    return diffDays === 1 ? '1 day' : `${diffDays} days`;
  };

  const { width: screenWidth } = useWindowDimensions(); // updates on rotation / resize
  const colorOptionSize = 28; // Reduced size for color picker circles
  const checkboxItemWidth = Math.floor((screenWidth - 20 * 2 - 10) / 2); // 2 columns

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
      backgroundColor: '#ef4444',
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
    examItem: {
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
      borderLeftWidth: 4,
    },
    examHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 10,
    },
    examTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      flex: 1,
      marginRight: 10,
    },
    examTypeBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: '#8b5cf6',
    },
    examTypeText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#ffffff',
    },
    examInfo: {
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
    tagContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginTop: 5,
    },
    tag: {
      backgroundColor: isDarkMode ? '#374151' : '#e5e7eb',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      marginRight: 5,
      marginBottom: 5,
    },
    tagText: {
      fontSize: 12,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    statusContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 10,
    },
    statusDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      marginRight: 5,
    },
    statusText: {
      fontSize: 12,
      fontWeight: '600',
    },
    examActions: {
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
    textArea: {
      minHeight: 80,
      textAlignVertical: 'top',
    },
    picker: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
      marginBottom: 5,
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
    colorGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginTop: 5,
    },
    colorOption: {
      // width and height set dynamically above
      marginRight: 10,
      marginBottom: 10,
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 2,
      borderColor: 'transparent',
    },
    colorOptionSelected: {
      borderColor: isDarkMode ? '#ffffff' : '#1e293b',
    },
    checkboxGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginTop: 8,
      gap: 8,
    },
    checkboxItem: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#1f2937' : '#f1f5f9',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: isDarkMode ? '#374151' : '#d1d5db',
      marginBottom: 8,
      marginRight: 8,
    },
    checkbox: {
      width: 20,
      height: 20,
      borderRadius: 4,
      borderWidth: 2,
      borderColor: isDarkMode ? '#6b7280' : '#9ca3af',
      marginRight: 8,
      justifyContent: 'center',
      alignItems: 'center',
    },
    checkboxSelected: {
      backgroundColor: '#3b82f6',
      borderColor: '#3b82f6',
    },
    checkboxText: {
      fontSize: 14,
      color: isDarkMode ? '#e2e8f0' : '#1e293b',
      flexShrink: 1,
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
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      marginRight: 10,
      borderWidth: 1,
      borderColor: isDarkMode ? '#374151' : '#d1d5db',
      backgroundColor: isDarkMode ? '#1f2937' : '#f1f5f9',
      flexDirection: 'row',
      alignItems: 'center',
    },
    chipSelected: {
      backgroundColor: '#ef4444',
      borderColor: '#ef4444',
    },
    chipText: {
      fontSize: 14,
      color: isDarkMode ? '#e2e8f0' : '#374151',
    },
    chipTextSelected: {
      color: '#ffffff',
      fontWeight: '600',
    },
    searchInput: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#374151' : '#d1d5db',
      borderRadius: 12,
      padding: 12,
      fontSize: 16,
      backgroundColor: isDarkMode ? '#1f2937' : '#ffffff',
      marginBottom: 15,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
  });

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f8fafc'} topColor={isDarkMode ? '#23262F' : '#ffffff'} keyboard>
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon name="chevron-left" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Exam Events</Text>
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

      <TextInput
        style={styles.searchInput}
        placeholder="Search exams..."
        value={search}
        onChangeText={setSearch}
        clearButtonMode="always"
        placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
      />

      <ScrollView
        style={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        {filteredExams.length === 0 ? (
          <View style={styles.emptyState}>
            <Icon name="school" size={60} color={isDarkMode ? '#374151' : '#9ca3af'} />
            <Icon name="clipboard-check" size={40} color={isDarkMode ? '#374151' : '#9ca3af'} style={{ position: 'absolute', bottom: 20, right: 20 }} />
            <Text style={styles.emptyStateText}>
              No exam events found.{'\n'}Create your first exam event to get started.
            </Text>
          </View>
        ) : (
          filteredExams.map((exam) => (
            <View 
              key={exam.id} 
              style={[styles.examItem, { borderLeftColor: exam.color_code, padding: 18 }]}
            >
              <View style={styles.examHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                  <View style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: exam.color_code,
                    marginRight: 10,
                  }} />
                  <Text style={styles.examTitle}>{exam.exam_name}</Text>
                </View>
                <View style={[styles.examTypeBadge, { backgroundColor: getExamTypeColor(exam.exam_type), flexDirection: 'row', alignItems: 'center' }]}>
                  <Icon 
                    name={getExamTypeIcon(exam.exam_type)} 
                    size={16} 
                    color="#fff" 
                    style={{ marginRight: 4 }} 
                  />
                  <Text style={styles.examTypeText}>{exam.exam_type}</Text>
                </View>
              </View>

              <View style={styles.examInfo}>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Term:</Text>
                  <Text style={styles.infoValue}>
                    {exam.school_calendar?.term_name} ({exam.school_calendar?.academic_year})
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Duration:</Text>
                  <Text style={styles.infoValue}>
                    {formatDate(exam.start_date)} – {formatDate(exam.end_date)} ({getDurationText(exam.start_date, exam.end_date)})
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Created by:</Text>
                  <Text style={styles.infoValue}>{exam.teachers?.name}</Text>
                </View>
              </View>

              {exam.subjects && Array.isArray(exam.subjects) && exam.subjects.length > 0 && (
                <View>
                  <Text style={styles.infoLabel}>Subjects:</Text>
                  <View style={styles.tagContainer}>
                    {exam.subjects.map((subject, index) => (
                      <View key={index} style={styles.tag}>
                        <Text style={styles.tagText}>{subject}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {exam.grade_levels && Array.isArray(exam.grade_levels) && exam.grade_levels.length > 0 && (
                <View>
                  <Text style={styles.infoLabel}>Grade Levels:</Text>
                  <View style={styles.tagContainer}>
                    {exam.grade_levels.map((grade, index) => (
                      <View key={index} style={styles.tag}>
                        <Text style={styles.tagText}>{grade}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              <View style={styles.statusContainer}>
                <View 
                  style={[
                    styles.statusDot, 
                    { backgroundColor: exam.is_active ? '#10b981' : '#6b7280' }
                  ]} 
                />
                <Text 
                  style={[
                    styles.statusText, 
                    { color: exam.is_active ? '#10b981' : '#6b7280' }
                  ]}
                >
                  {exam.is_active ? 'Active' : 'Inactive'}
                </Text>
              </View>

              {exam.notes && (
                <Text style={[styles.infoLabel, { marginBottom: 10 }]}>
                  Notes: {exam.notes}
                </Text>
              )}

              <View style={styles.examActions}>
                <TouchableOpacity
                  style={[styles.actionButton, { 
                    backgroundColor: exam.is_active ? '#6b7280' : '#10b981' 
                  }]}
                  onPress={() => handleToggleActive(exam)}
                >
                  <Icon 
                    name={exam.is_active ? 'pause' : 'play'} 
                    size={12} 
                    color="#ffffff" 
                  />
                  <Text style={styles.actionButtonText}>
                    {exam.is_active ? 'Deactivate' : 'Activate'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#3b82f6' }]}
                  onPress={() => handleEditExam(exam)}
                >
                  <Icon name="pencil" size={12} color="#ffffff" />
                  <Text style={styles.actionButtonText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#ef4444' }]}
                  onPress={() => handleDeleteExam(exam)}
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
                {editingExam ? 'Edit Exam Event' : 'New Exam Event'}
              </Text>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={() => setShowModal(false)}
              >
                <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            {/* Calendar Term Chips */}
            <View style={styles.formGroup}>
              <Text style={styles.label}>Calendar Term *</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {calendars.map((calendar) => (
                  <TouchableOpacity
                    key={calendar.id}
                    style={[
                      styles.chip,
                      formData.calendar_id === calendar.id && styles.chipSelected
                    ]}
                    onPress={() => setFormData({ ...formData, calendar_id: calendar.id })}
                  >
                    <Text style={[
                      styles.chipText,
                      formData.calendar_id === calendar.id && styles.chipTextSelected
                    ]}>
                      {calendar.term_name} ({calendar.academic_year})
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {calendars.length === 0 && (
                <Text style={{ color: '#ef4444', marginTop: 8 }}>
                  No calendar terms found. Please create a term first.
                </Text>
              )}
            </View>

            {/* Exam Type Chips */}
            <View style={styles.formGroup}>
              <Text style={styles.label}>Exam Type</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {examTypes.map((type) => (
                  <TouchableOpacity
                    key={type}
                    style={[
                      styles.chip,
                      formData.exam_type === type && styles.chipSelected
                    ]}
                    onPress={() => setFormData({ ...formData, exam_type: type })}
                  >
                    <Icon
                      name={getExamTypeIcon(type)}
                      size={16}
                      color={formData.exam_type === type ? "#fff" : getExamTypeColor(type)}
                      style={{ marginRight: 4 }}
                    />
                    <Text style={[
                      styles.chipText,
                      formData.exam_type === type && styles.chipTextSelected
                    ]}>
                      {type}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Exam Name *</Text>
              <TextInput
                style={styles.input}
                value={formData.exam_name}
                onChangeText={(text) => setFormData({ ...formData, exam_name: text })}
                placeholder="e.g., Term 1 CATs, Mid-term Exams"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Start Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => setShowDatePicker({ field: 'start_date', show: true })}
              >
                <Text style={styles.dateButtonText}>{formatDate(formData.start_date)}</Text>
                <Icon name="calendar" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>End Date *</Text>
              <TouchableOpacity
                style={styles.dateButton}
                onPress={() => setShowDatePicker({ field: 'end_date', show: true })}
              >
                <Text style={styles.dateButtonText}>{formatDate(formData.end_date)}</Text>
                <Icon name="calendar" size={20} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            {/* Color Picker */}
            <View style={styles.formGroup}>
              <Text style={styles.label}>Color</Text>
              <View style={styles.colorGrid}>
                {examColors.map((color) => (
                  <TouchableOpacity
                    key={color.value}
                    style={[
                      styles.colorOption,
                      { backgroundColor: color.value, width: colorOptionSize, height: colorOptionSize, borderRadius: colorOptionSize / 2 },
                      formData.color_code === color.value && styles.colorOptionSelected
                    ]}
                    onPress={() => setFormData({ ...formData, color_code: color.value })}
                  >
                    {formData.color_code === color.value && (
                      <Icon name="check" size={16} color="#ffffff" />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Subjects - Multi-select */}
            <View style={styles.formGroup}>
              <Text style={styles.label}>Subjects</Text>
              <View style={styles.checkboxGrid}>
                {subjects.map((subject) => (
                  <TouchableOpacity
                    key={subject}
                    style={styles.checkboxItem}
                    onPress={() => setFormData({
                      ...formData,
                      subjects: toggleArrayItem(formData.subjects, subject)
                    })}
                  >
                    <View style={[
                      styles.checkbox,
                      formData.subjects.includes(subject) && styles.checkboxSelected
                    ]}>
                      {formData.subjects.includes(subject) && (
                        <Icon name="check" size={14} color="#ffffff" />
                      )}
                    </View>
                    <Text style={styles.checkboxText}>{subject}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Grade Levels - Multi-select */}
            <View style={styles.formGroup}>
              <Text style={styles.label}>Grade Levels</Text>
              <View style={styles.checkboxGrid}>
                {gradeLevels.map((grade) => (
                  <TouchableOpacity
                    key={grade}
                    style={styles.checkboxItem}
                    onPress={() => setFormData({
                      ...formData,
                      grade_levels: toggleArrayItem(formData.grade_levels, grade)
                    })}
                  >
                    <View style={[
                      styles.checkbox,
                      formData.grade_levels.includes(grade) && styles.checkboxSelected
                    ]}>
                      {formData.grade_levels.includes(grade) && (
                        <Icon name="check" size={14} color="#ffffff" />
                      )}
                    </View>
                    <Text style={styles.checkboxText}>{grade}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Notes</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={formData.notes}
                onChangeText={(text) => setFormData({ ...formData, notes: text })}
                placeholder="Additional notes about this exam event"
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
                style={[styles.modalButton, { backgroundColor: '#ef4444' }]}
                onPress={handleSaveExam}
              >
                <Text style={[styles.modalButtonText, { color: '#ffffff' }]}>
                  {editingExam ? 'Update' : 'Create'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Date Picker */}
      {showDatePicker.show && formData[showDatePicker.field] && (
        <DateTimePicker
          value={formData[showDatePicker.field]}
          mode="date"
          display="default"
          onChange={(event, selectedDate) =>
            handleDateChange(event, selectedDate, showDatePicker.field)
          }
          minimumDate={new Date()} // Prevent selecting past dates
        />
      )}
    </View>
    </Screen>
  );
};

export default ExamManagement;