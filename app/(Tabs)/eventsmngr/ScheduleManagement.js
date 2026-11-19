import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, TextInput, Platform } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import PinchZoomView from 'react-native-pinch-zoom-view';
// Pinch needs two fingers; on the web use a plain view (browser zoom works there).
const ZoomView = Platform.OS === 'web' ? View : PinchZoomView;
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import { getCurrentUserSchoolId, filterBySchoolId } from '../../../utils/schoolFilter';
import Screen from '../../../components/layout/Screen';

const HEADER_HEIGHT = Platform.OS === 'ios' ? 88 : 60; // iOS status bar + header

// Generate consistent color from string
const stringToColor = (str) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const c = (hash & 0x00ffffff).toString(16).toUpperCase();
  return '#' + '00000'.substring(0, 6 - c.length) + c;
};

const ScheduleManagement = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [timetable, setTimetable] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjectsFromDB, setSubjectsFromDB] = useState([]);
  const [loading, setLoading] = useState(true);
  const [schoolId, setSchoolId] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [activeTab, setActiveTab] = useState('view');
  const [selectedClassFilter, setSelectedClassFilter] = useState('All');
  const [selectedTeacherFilter, setSelectedTeacherFilter] = useState('All');
  const [zoomScale, setZoomScale] = useState(1);

  // --- CREATE MODE STATE ---
  const [subjectsConfig, setSubjectsConfig] = useState([]);
  const [periodsPerDay, setPeriodsPerDay] = useState(8);
  const [minutesPerLesson, setMinutesPerLesson] = useState(40);
  const [breaks, setBreaks] = useState([
    { period: 3, label: 'Tea Break' },
    { period: 6, label: 'Lunch Break' },
  ]);
  const [newBreak, setNewBreak] = useState({ period: 4, label: '' });
  const [lowerGrades, setLowerGrades] = useState([]);
  const [lowerGradeTeachers, setLowerGradeTeachers] = useState({});

  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  const maxPeriods = periodsPerDay;

  // --- Fetch data ---
  // --- Fetch classes from students ---
  const fetchClasses = async (schoolIdParam) => {
    try {
      const { data, error } = await supabase
        .from('students')
        .select('class, school_id')
        .neq('class', null);

      if (error) throw error;

      const filtered = schoolIdParam ? filterBySchoolId(data, schoolIdParam) : data;
      const uniqueClasses = [...new Set(filtered.map(item => item.class))].sort();
      setClasses(uniqueClasses);
      
      // Don't auto-assign teachers here - do it after teachers are loaded
      return uniqueClasses;
    } catch (error) {
      console.error('[fetchClasses] Error:', error);
      Alert.alert('Error', 'Failed to load classes');
      return [];
    }
  };

  // --- Auto-assign lower grade teachers (call this AFTER both classes and teachers are loaded) ---
  const autoAssignLowerGradeTeachers = (classesList, teachersList) => {
    if (lowerGrades.length === 0 && classesList.length > 0 && teachersList.length > 0) {
      const defaultLower = classesList.slice(0, 2);
      setLowerGrades(defaultLower);
      const initialMap = {};
      defaultLower.forEach(cls => {
        initialMap[cls] = teachersList[0]?.id || null;
      });
      setLowerGradeTeachers(initialMap);
    }
  };

  const fetchSubjects = async (schoolIdParam) => {
    // No schoolId filter since subjects table has no school_id column
    try {
      const { data, error } = await supabase
        .from('subjects')
        .select('subject_name, lessons_per_week')
        .order('subject_name');

      if (error) throw error;
      setSubjectsFromDB(data || []);
      setSubjectsConfig(data.map(s => ({ ...s })));
    } catch (error) {
      console.error('[fetchSubjects] Error:', error);
      Alert.alert('Error', 'Failed to load subjects');
    }
  };

  const loadTeachers = async (schoolIdParam) => {
    if (!schoolIdParam) return [];
    try {
      const { data, error } = await supabase
        .from('teachers')
        .select('id, name, subjects') // include subjects for assignment
        .eq('school_id', schoolIdParam)
        .order('name');

      if (error) throw error;
      setTeachers(data || []);
      return data || [];
    } catch (error) {
      console.error('[loadTeachers] Error:', error);
      return [];
    }
  };

  const loadTimetable = async (schoolIdParam) => {
    if (!schoolIdParam) return;
    try {
      const { data, error } = await supabase
        .from('timetable')
        .select(`
          *,
          teacher_details:teacher_id (name)
        `)
        .eq('school_id', schoolIdParam)
        .order('day')
        .order('period');

      if (error) throw error;
      setTimetable(data || []);
    } catch (error) {
      console.error('[loadTimetable] Error:', error);
    }
  };

  useEffect(() => {
    const init = async () => {
      try {
        const id = await getCurrentUserSchoolId();
        setSchoolId(id);
        if (id) {
          // Load classes and teachers in parallel
          const [classesData, teachersData] = await Promise.all([
            fetchClasses(id),
            loadTeachers(id)
          ]);
          
          // Now auto-assign teachers to lower grades
          autoAssignLowerGradeTeachers(classesData, teachersData);
          
          await fetchSubjects(id);
          await loadTimetable(id);
        }
        setLoading(false);
      } catch (error) {
        console.error('[init] Error:', error);
        setLoading(false);
      }
    };
    init();
  }, []);

  // --- CREATE MODE: Subject updates ---
  const updateSubjectLessons = (index, value) => {
    const num = Number(value) || 0;
    const updated = [...subjectsConfig];
    updated[index] = { ...updated[index], lessons_per_week: num };
    setSubjectsConfig(updated);
  };

  // --- CREATE MODE: Breaks ---
  const addBreak = () => {
    if (!newBreak.label.trim()) {
      Alert.alert('Invalid', 'Break label cannot be empty');
      return;
    }
    if (breaks.some(b => b.period === newBreak.period)) {
      Alert.alert('Invalid', 'A break already exists at this period');
      return;
    }
    setBreaks([...breaks, { ...newBreak }]);
    setNewBreak({ period: breaks.length > 0 ? Math.max(...breaks.map(b => b.period)) + 1 : 4, label: '' });
  };

  const removeBreak = (index) => {
    setBreaks(breaks.filter((_, i) => i !== index));
  };

  // --- CREATE MODE: Lower grade teacher assignment ---
  const assignTeacherToLowerGrade = (className, teacherId) => {
    setLowerGradeTeachers(prev => ({ ...prev, [className]: teacherId }));
  };

  // --- DELETE OLD TIMETABLE ---
  const deleteOldTimetable = async () => {
    if (!schoolId) return;
    try {
      const { error } = await supabase
        .from('timetable')
        .delete()
        .eq('school_id', schoolId);
      
      if (error) throw error;
    } catch (error) {
      console.error('[deleteOldTimetable] Error:', error);
      // Don't block generation if delete fails
    }
  };

  // --- GENERATE TIMETABLE ---
  const handleGenerateTimetable = async () => {
    if (subjectsConfig.length === 0) {
      Alert.alert('Required', 'Please add at least one subject');
      return;
    }
    if (classes.length === 0) {
      Alert.alert('Required', 'No classes found. Add students first.');
      return;
    }
    if (teachers.length === 0) {
      Alert.alert('Required', 'No teachers found. Add teachers first.');
      return;
    }
    for (const cls of lowerGrades) {
      if (!lowerGradeTeachers[cls]) {
        Alert.alert('Required', `Please assign a teacher to ${cls}`);
        return;
      }
    }

    // ✅ DELETE OLD TIMETABLE FIRST
    await deleteOldTimetable();

    // --- Prepare lower grade assignments ---
    const lowerGradeList = lowerGrades.length > 0 ? lowerGrades : classes.slice(0, 2);
    
    // Only send lower grade teacher assignments, let backend handle upper grades
    const lowerGradeTeacherAssignments = {};
    for (const cls of lowerGradeList) {
      const teacherId = lowerGradeTeachers[cls];
      if (teacherId) {
        lowerGradeTeacherAssignments[cls] = Number(teacherId);
      }
    }

    const config = {
      school_id: schoolId,
      classes: classes, // Send ALL classes
      subjects: subjectsConfig,
      lower_grades: lowerGradeList,
      lower_grade_teachers: lowerGradeTeacherAssignments, // Only lower grade assignments
      days,
      periods_per_day: periodsPerDay,
      lessons_per_day: Math.min(periodsPerDay, 6),
      lesson_duration: minutesPerLesson,
      breaks: breaks.map(b => ({ period: b.period, type: b.label })),
    };

    setGenerating(true);
    try {
      const response = await fetch('https://mgtkcujpiitudmzldjsy.supabase.co/functions/v1/generate-timetable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || `HTTP ${response.status}`);
      }

      Alert.alert('Success', `Generated ${result.count} lessons`);
      await loadTimetable(schoolId);
      setActiveTab('view');
    } catch (err) {
      console.error('[handleGenerateTimetable] Error:', err);
      Alert.alert('Error', err.message || 'Failed to generate timetable');
    } finally {
      setGenerating(false);
    }
  };

  // --- VIEW MODE: Filtered timetable ---
  const filteredTimetable = useMemo(() => {
    return timetable.filter(lesson => {
      const classMatch = selectedClassFilter === 'All' || lesson.class_name === selectedClassFilter;
      const teacherMatch = selectedTeacherFilter === 'All' || 
        (lesson.teacher_details?.name && lesson.teacher_details.name === selectedTeacherFilter);
      return classMatch && teacherMatch;
    });
  }, [timetable, selectedClassFilter, selectedTeacherFilter]);

  // --- VIEW MODE: Grid structure (TRANSPOSED) ---
  const gridData = useMemo(() => {
    const grid = {};
    // Initialize grid: grid[day][period] = lesson
    days.forEach(day => {
      grid[day] = {};
      for (let p = 1; p <= maxPeriods; p++) {
        grid[day][p] = null;
      }
    });

    filteredTimetable.forEach(lesson => {
      if (grid[lesson.day] && grid[lesson.day][lesson.period] === null) {
        grid[lesson.day][lesson.period] = lesson;
      }
    });
    return grid;
  }, [filteredTimetable, maxPeriods]);

  // --- VIEW MODE: Time calculation ---
  const getPeriodTime = useCallback((period) => {
    let currentMinutes = 8 * 60; // 8:00 AM
    const breakAfterPeriods = breaks.map(b => b.period);

    for (let p = 1; p <= period; p++) {
      if (breakAfterPeriods.includes(p)) {
        currentMinutes += 20;
      }
      if (p === period) break;
      currentMinutes += minutesPerLesson;
    }

    const startHour = Math.floor(currentMinutes / 60);
    const startMin = currentMinutes % 60;
    const endMinutes = currentMinutes + minutesPerLesson;
    const endHour = Math.floor(endMinutes / 60);
    const endMin = endMinutes % 60;

    const formatTime = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    return `${formatTime(startHour, startMin)}–${formatTime(endHour, endMin)}`;
  }, [breaks, minutesPerLesson]);

  // --- STYLES ---
  const styles = StyleSheet.create({
    container: { 
      flex: 1, 
      backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
      paddingTop: Platform.OS === 'android' ? 20 : 0 // Adjust for Android status bar
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 15,
      minHeight: 50,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#333' : '#e2e8f0',
    },
    backButton: { marginRight: 10 },
    tabContainer: { 
      flexDirection: 'row', 
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff', 
      minHeight: 45,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#333' : '#e2e8f0',
    },
    tab: { 
      flex: 1, 
      justifyContent: 'center',
      alignItems: 'center',
    },
    activeTab: { borderBottomWidth: 2, borderBottomColor: '#8b5cf6' },
    tabText: { fontSize: 14, color: isDarkMode ? '#94a3b8' : '#64748b' },
    activeTabText: { color: '#8b5cf6', fontWeight: '600' },
    content: { 
      flex: 1, 
      padding: 8,
    },
    section: { marginBottom: 16 },
    sectionTitle: { 
      fontSize: 15, 
      fontWeight: '600', 
      color: isDarkMode ? '#e2e8f0' : '#1e293b', 
      marginBottom: 8,
      marginLeft: 4
    },
    inputRow: { 
      flexDirection: 'row', 
      alignItems: 'center', 
      marginBottom: 8,
      paddingHorizontal: 4
    },
    inputLabel: { 
      width: 130, 
      fontSize: 13, 
      color: isDarkMode ? '#cbd5e1' : '#475569',
      marginRight: 8
    },
    input: {
      flex: 1,
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#cbd5e1',
      borderRadius: 6,
      padding: 6,
      color: isDarkMode ? '#fff' : '#000',
      backgroundColor: isDarkMode ? '#2d303a' : '#fff',
      fontSize: 13
    },
    addButton: { 
      backgroundColor: '#8b5cf6', 
      paddingVertical: 5, 
      paddingHorizontal: 10, 
      borderRadius: 5, 
      marginLeft: 8 
    },
    addButtonText: { 
      color: '#fff', 
      fontWeight: '600', 
      fontSize: 12 
    },
    itemContainer:
    {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: 8,
      backgroundColor: isDarkMode ? '#2d303a' : '#f1f5f9',
      borderRadius: 6,
      marginBottom: 6,
      paddingHorizontal: 10
    },
    itemText: { 
      color: isDarkMode ? '#e2e8f0' : '#1e293b', 
      flex: 1,
      fontSize: 13
    },
    deleteButton: { padding: 4 },
    generateButton: {
      backgroundColor: '#8b5cf6',
      padding: 12,
      borderRadius: 8,
      alignItems: 'center',
      marginTop: 16,
      marginHorizontal: 8
    },
    generateButtonText: { 
      color: '#fff', 
      fontSize: 15, 
      fontWeight: '600' 
    },
    // --- GRID STYLES (TRANSPOSED) ---
    gridContainer: { 
      flex: 1,
      marginTop: 10
    },
    gridRow: { 
      flexDirection: 'row', 
      marginBottom: 6 
    },
    gridDayCell: { 
      width: 70, 
      padding: 6,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDarkMode ? '#2d303a' : '#e2e8f0',
      borderRadius: 4,
    },
    gridDayText: { 
      fontWeight: 'bold', 
      color: isDarkMode ? '#cbd5e1' : '#334155',
      fontSize: 12,
      textAlign: 'center'
    },
    gridPeriodCell: { 
      flex: 1, 
      marginHorizontal: 3,
      borderRadius: 6,
      padding: 6,
      minHeight: 50,
      justifyContent: 'center',
      alignItems: 'center',
    },
    gridLesson: { 
      borderRadius: 4,
      padding: 4,
      width: '100%',
      alignItems: 'center'
    },
    gridLessonText: { 
      fontSize: 10, 
      textAlign: 'center',
      includeFontPadding: false
    },
    gridEmpty: { 
      backgroundColor: isDarkMode ? '#23262F' : '#f8fafc',
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#e2e8f0',
      borderRadius: 4,
    },
    gridEmptyText: { 
      fontSize: 10, 
      color: isDarkMode ? '#64748b' : '#94a3b8', 
      textAlign: 'center',
      includeFontPadding: false
    },
    // --- FILTERS ---
    filterContainer: { 
      flexDirection: 'row', 
      marginBottom: 12, 
      gap: 8,
      paddingHorizontal: 4
    },
    filterLabel: { 
      fontSize: 13, 
      color: isDarkMode ? '#cbd5e1' : '#475569', 
      marginRight: 4,
      alignSelf: 'center'
    },
    filterPicker: {
      flex: 1,
      backgroundColor: isDarkMode ? '#2d303a' : '#fff',
      color: isDarkMode ? '#fff' : '#000',
      borderRadius: 6,
    }
  });

  if (loading) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ color: isDarkMode ? '#cbd5e1' : '#475569' }}>Loading...</Text>
      </View>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f8fafc'} topColor={isDarkMode ? '#23262F' : '#ffffff'} style={styles.container} keyboard>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" size={22} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        {activeTab === 'view' && (
          <TouchableOpacity 
            style={[styles.generateButton, { 
              paddingVertical: 6, 
              paddingHorizontal: 12, 
              marginLeft: 'auto',
              minHeight: 36,
              borderRadius: 18
            }]}
            onPress={() => setActiveTab('create')}
          >
            <Text style={[styles.generateButtonText, { fontSize: 13 }]}>Create New</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'view' && styles.activeTab]}
          onPress={() => setActiveTab('view')}
        >
          <Text style={[styles.tabText, activeTab === 'view' && styles.activeTabText]}>View</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'create' && styles.activeTab]}
          onPress={() => setActiveTab('create')}
        >
          <Text style={[styles.tabText, activeTab === 'create' && styles.activeTabText]}>Create</Text>
        </TouchableOpacity>
      </View>

      <ScrollView 
        style={styles.content} 
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled={true}
      >
        {activeTab === 'view' ? (
          <>
            {/* Filters */}
            <View style={styles.filterContainer}>
              <Text style={styles.filterLabel}>Class:</Text>
              <View style={styles.filterPicker}>
                <Picker
                  selectedValue={selectedClassFilter}
                  onValueChange={setSelectedClassFilter}
                  style={{ width: '100%', color: isDarkMode ? '#fff' : '#000' }}
                >
                  <Picker.Item label="All Classes" value="All" />
                  {classes.map(cls => (
                    <Picker.Item key={cls} label={cls} value={cls} />
                  ))}
                </Picker>
              </View>

              <Text style={styles.filterLabel}>Teacher:</Text>
              <View style={styles.filterPicker}>
                <Picker
                  selectedValue={selectedTeacherFilter}
                  onValueChange={setSelectedTeacherFilter}
                  style={{ width: '100%', color: isDarkMode ? '#fff' : '#000' }}
                >
                  <Picker.Item label="All Teachers" value="All" />
                  {teachers.map(t => (
                    <Picker.Item key={t.id} label={t.name} value={t.name} />
                  ))}
                </Picker>
              </View>
            </View>

            {/* ZOOMABLE GRID */}
            <ZoomView
              style={{ flex: 1, minHeight: 300 }}
              maxScale={3}
              minScale={0.8}
              onZoomEnd={(scale) => setZoomScale(scale)}
            >
              <View style={styles.gridContainer}>
                {/* Period Headers (Top Row) */}
                <View style={styles.gridRow}>
                  <View style={styles.gridDayCell} />
                  {Array.from({ length: maxPeriods }, (_, i) => i + 1).map(period => (
                    <View key={period} style={[styles.gridPeriodCell, { backgroundColor: isDarkMode ? '#2d303a' : '#e2e8f0' }]}>
                      <Text style={[styles.gridLessonText, { fontWeight: 'bold', color: isDarkMode ? '#cbd5e1' : '#334155' }]}>
                        P{period}
                      </Text>
                      <Text style={[styles.gridLessonText, { fontSize: 9, color: isDarkMode ? '#94a3b8' : '#64748b' }]}>
                        {getPeriodTime(period)}
                      </Text>
                    </View>
                  ))}
                </View>

                {/* Day Rows */}
                {days.map(day => (
                  <View key={day} style={styles.gridRow}>
                    <View style={styles.gridDayCell}>
                      <Text style={styles.gridDayText}>{day.substring(0, 3)}</Text>
                    </View>
                    {Array.from({ length: maxPeriods }, (_, i) => i + 1).map(period => {
                      const lesson = gridData[day][period];
                      const teacherColor = lesson?.teacher_details?.name 
                        ? stringToColor(lesson.teacher_details.name) 
                        : '#64748b';
                      
                      return (
                        <View 
                          key={period} 
                          style={[
                            styles.gridPeriodCell, 
                            lesson ? {} : styles.gridEmpty
                          ]}
                        >
                          {lesson ? (
                            <View style={[styles.gridLesson, { backgroundColor: isDarkMode ? teacherColor + '40' : teacherColor + '20' }]}>
                              <Text style={[styles.gridLessonText, { fontWeight: '600' }]} numberOfLines={1} ellipsizeMode="tail">
                                {lesson.class_name}
                              </Text>
                              <Text style={styles.gridLessonText} numberOfLines={1} ellipsizeMode="tail">
                                {lesson.subject}
                              </Text>
                              <Text style={[styles.gridLessonText, { fontSize: 9, color: isDarkMode ? '#e2e8f0' : '#1e293b' }]}>
                                {lesson.teacher_details?.name?.split(' ')[0] || '—'}
                              </Text>
                            </View>
                          ) : (
                            <Text style={styles.gridEmptyText}>Free</Text>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </ZoomView>
          </>
        ) : (
          /* CREATE MODE */
          <>
            {/* Subjects */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Subjects</Text>
              {subjectsConfig.length === 0 ? (
                <Text style={{ color: isDarkMode ? '#94a3b8' : '#64748b', fontStyle: 'italic', marginLeft: 4 }}>
                  No subjects found. Add subjects in the Subjects section.
                </Text>
              ) : (
                subjectsConfig.map((subj, i) => (
                  <View key={i} style={styles.inputRow}>
                    <Text style={[styles.inputLabel]}>{subj.subject_name}</Text>
                    <TextInput
                      value={String(subj.lessons_per_week)}
                      onChangeText={(text) => updateSubjectLessons(i, text)}
                      keyboardType="numeric"
                      style={[styles.input, { width: 80 }]}
                      placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                    />
                    <Text style={{ color: isDarkMode ? '#94a3b8' : '#64748b', marginLeft: 5, fontSize: 12 }}>lessons/week</Text>
                  </View>
                ))
              )}
            </View>

            {/* Breaks */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Breaks</Text>
              {breaks.map((brk, i) => (
                <View key={i} style={styles.itemContainer}>
                  <Text style={styles.itemText}>Period {brk.period}: {brk.label}</Text>
                  <TouchableOpacity onPress={() => removeBreak(i)} style={styles.deleteButton}>
                    <Icon name="delete" size={16} color="#ef4444" />
                  </TouchableOpacity>
                </View>
              ))}
              <View style={styles.inputRow}>
                <TextInput
                  placeholder="Break label"
                  value={newBreak.label}
                  onChangeText={(text) => setNewBreak({ ...newBreak, label: text })}
                  style={[styles.input, { flex: 2 }]}
                  placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                />
                <TextInput
                  placeholder="Period"
                  value={String(newBreak.period)}
                  onChangeText={(text) => setNewBreak({ ...newBreak, period: Number(text) || 1 })}
                  keyboardType="numeric"
                  style={[styles.input, { width: 70, marginLeft: 6 }]}
                  placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                />
                <TouchableOpacity onPress={addBreak} style={styles.addButton}>
                  <Text style={styles.addButtonText}>Add</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Schedule Settings */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Schedule Settings</Text>
              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>Periods per day:</Text>
                <TextInput
                  value={String(periodsPerDay)}
                  onChangeText={(text) => setPeriodsPerDay(Number(text) || 1)}
                  keyboardType="numeric"
                  style={[styles.input, { width: 80 }]}
                  placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                />
              </View>
              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>Minutes per lesson:</Text>
                <TextInput
                  value={String(minutesPerLesson)}
                  onChangeText={(text) => setMinutesPerLesson(Number(text) || 1)}
                  keyboardType="numeric"
                  style={[styles.input, { width: 80 }]}
                  placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                />
              </View>
            </View>

            {/* Lower Grades */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Lower Grades</Text>
              <View style={{ marginBottom: 8, marginLeft: 4 }}>
                <Text style={{ color: isDarkMode ? '#94a3b8' : '#64748b', fontSize: 12 }}>
                  Select classes with dedicated teachers:
                </Text>
              </View>
              {classes.map(cls => (
                <View key={cls} style={styles.inputRow}>
                  <Text style={[styles.inputLabel, { flex: 1 }]}>{cls}</Text>
                  <View style={{ flex: 2, marginRight: 8 }}>
                    <Picker
                      selectedValue={lowerGradeTeachers[cls] || ''}
                      onValueChange={(val) => assignTeacherToLowerGrade(cls, val)}
                      style={{ width: '100%', backgroundColor: isDarkMode ? '#2d303a' : '#fff', color: isDarkMode ? '#fff' : '#000' }}
                    >
                      <Picker.Item label="Select teacher" value="" />
                      {teachers.map(t => (
                        <Picker.Item key={t.id} label={t.name} value={t.id} />
                      ))}
                    </Picker>
                  </View>
                  <TouchableOpacity
                    onPress={() => {
                      const newLower = lowerGrades.includes(cls)
                        ? lowerGrades.filter(c => c !== cls)
                        : [...lowerGrades, cls];
                      setLowerGrades(newLower);
                      if (!newLower.includes(cls)) {
                        setLowerGradeTeachers(prev => {
                          const updated = { ...prev };
                          delete updated[cls];
                          return updated;
                        });
                      } else if (!lowerGradeTeachers[cls]) {
                        setLowerGradeTeachers(prev => ({ ...prev, [cls]: teachers[0]?.id || '' }));
                      }
                    }}
                    style={{ justifyContent: 'center' }}
                  >
                    <Icon 
                      name={lowerGrades.includes(cls) ? "checkbox-marked" : "checkbox-blank-outline"} 
                      size={20} 
                      color={lowerGrades.includes(cls) ? "#8b5cf6" : (isDarkMode ? "#64748b" : "#94a3b8")} 
                    />
                  </TouchableOpacity>
                </View>
              ))}
            </View>

            {/* Generate Button */}
            <TouchableOpacity
              style={[styles.generateButton, { opacity: generating ? 0.7 : 1 }]}
              onPress={handleGenerateTimetable}
              disabled={generating}
            >
              <Text style={styles.generateButtonText}>
                {generating ? 'Generating...' : 'Generate Timetable'}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </Screen>
  );
};

export default ScheduleManagement;