import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, TextInput, Platform } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import PinchZoomView from 'react-native-pinch-zoom-view';
// Pinch needs two fingers; on the web use a plain view (browser zoom works there).
const ZoomView = Platform.OS === 'web' ? View : PinchZoomView;
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../../utils/schoolFilter';
import { loadTimetableSettings, computePeriodTimes, normalizeSettings } from '../../../utils/bellSchedule';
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
  const [loading, setLoading] = useState(true);
  const [schoolId, setSchoolId] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [activeTab, setActiveTab] = useState('view');
  const [zoomScale, setZoomScale] = useState(1);

  // Settings the saved timetable was generated with (drives the View tab).
  const [savedSettings, setSavedSettings] = useState(() => normalizeSettings(null));

  // --- VIEW MODE STATE ---
  // One grid shows one class or one teacher: an "all classes" grid can only
  // show one lesson per slot and would hide the rest.
  const [viewMode, setViewMode] = useState('class'); // 'class' | 'teacher'
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  // --- CREATE MODE STATE (a draft; only saved when generation succeeds) ---
  const [subjectsConfig, setSubjectsConfig] = useState([]); // [{ subject_name, lessons_per_week }]
  const [periodsPerDay, setPeriodsPerDay] = useState('8');
  const [minutesPerLesson, setMinutesPerLesson] = useState('40');
  const [changeoverMinutes, setChangeoverMinutes] = useState('5');
  const [startTime, setStartTime] = useState('08:00');
  const [breaks, setBreaks] = useState([]); // [{ after_period, minutes, label }]
  const [newBreak, setNewBreak] = useState({ after_period: '', minutes: '20', label: '' });
  // Ticked lower-grade classes -> class teacher id ('' until chosen).
  const [lowerGrades, setLowerGrades] = useState({});

  // --- Fetch data ---
  // Classes = distinct student classes in this school (paged past the 1000-row API limit).
  const fetchClasses = async (schoolIdParam) => {
    try {
      const found = new Set();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from('students')
          .select('class')
          .eq('school_id', schoolIdParam)
          .not('class', 'is', null)
          .order('class')
          .range(from, from + 999);
        if (error) throw error;
        (data || []).forEach(row => { if (String(row.class).trim()) found.add(String(row.class).trim()); });
        if (!data || data.length < 1000) break;
      }
      // Numeric-aware so "Grade 2" sorts before "Grade 10".
      const sorted = [...found].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      setClasses(sorted);
      return sorted;
    } catch (error) {
      console.error('[fetchClasses] Error:', error);
      Alert.alert('Error', 'Failed to load classes');
      return [];
    }
  };

  const fetchSubjects = async () => {
    try {
      const { data, error } = await supabase
        .from('subjects')
        .select('subject_name, lessons_per_week')
        .order('subject_name');
      if (error) throw error;
      return data || [];
    } catch (error) {
      console.error('[fetchSubjects] Error:', error);
      Alert.alert('Error', 'Failed to load subjects');
      return [];
    }
  };

  const loadTeachers = async (schoolIdParam) => {
    if (!schoolIdParam) return [];
    try {
      const { data, error } = await supabase
        .from('teachers')
        .select('id, name, subjects, max_lessons_per_day')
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

  // Copy saved settings into the Create-tab draft.
  const applySettingsToDraft = (s, subjectRows) => {
    setPeriodsPerDay(String(s.periods_per_day));
    setMinutesPerLesson(String(s.lesson_minutes));
    setChangeoverMinutes(String(s.changeover_minutes));
    setStartTime(s.start_time);
    setBreaks(s.breaks.map(b => ({ ...b })));
    setLowerGrades({ ...s.lower_grades });
    setSubjectsConfig(subjectRows.map(row => ({
      subject_name: row.subject_name,
      lessons_per_week: s.subject_lessons[row.subject_name] ?? row.lessons_per_week ?? 0,
    })));
  };

  useEffect(() => {
    const init = async () => {
      try {
        const id = await getCurrentUserSchoolId();
        setSchoolId(id);
        if (id) {
          const [classesData, teachersData, subjectRows, settings] = await Promise.all([
            fetchClasses(id),
            loadTeachers(id),
            fetchSubjects(),
            loadTimetableSettings(supabase, id),
          ]);
          setSavedSettings(settings);
          applySettingsToDraft(settings, subjectRows);
          setSelectedClass(classesData[0] || '');
          setSelectedTeacherId(teachersData[0]?.id ? String(teachersData[0].id) : '');
          await loadTimetable(id);
        }
      } catch (error) {
        console.error('[init] Error:', error);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, []);

  // --- CREATE MODE: Subject updates ---
  const updateSubjectLessons = (index, value) => {
    const digits = value.replace(/[^0-9]/g, '');
    setSubjectsConfig(prev => prev.map((s, i) => (i === index ? { ...s, lessons_per_week: digits } : s)));
  };

  // --- CREATE MODE: Breaks (a break comes AFTER the given period) ---
  const addBreak = () => {
    const after = parseInt(newBreak.after_period, 10);
    const minutes = parseInt(newBreak.minutes, 10);
    const periods = parseInt(periodsPerDay, 10) || 0;
    if (!newBreak.label.trim()) return Alert.alert('Invalid', 'Break label cannot be empty');
    if (!Number.isInteger(after) || after < 1 || after >= periods) {
      return Alert.alert('Invalid', `A break must come after a period between 1 and ${periods - 1}`);
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      return Alert.alert('Invalid', 'Break length must be 1–240 minutes');
    }
    if (breaks.some(b => b.after_period === after)) {
      return Alert.alert('Invalid', `There is already a break after period ${after}`);
    }
    setBreaks([...breaks, { after_period: after, minutes, label: newBreak.label.trim() }]
      .sort((a, b) => a.after_period - b.after_period));
    setNewBreak({ after_period: '', minutes: '20', label: '' });
  };

  const removeBreak = (index) => {
    setBreaks(breaks.filter((_, i) => i !== index));
  };

  // --- CREATE MODE: Lower grades (only ticked classes count) ---
  const toggleLowerGrade = (cls) => {
    setLowerGrades(prev => {
      const next = { ...prev };
      if (cls in next) delete next[cls];
      else next[cls] = '';
      return next;
    });
  };

  const assignTeacherToLowerGrade = (cls, teacherId) => {
    setLowerGrades(prev => ({ ...prev, [cls]: teacherId }));
  };

  // Draft settings as numbers (what is sent and previewed).
  const draftSettings = useMemo(() => normalizeSettings({
    periods_per_day: periodsPerDay,
    lesson_minutes: minutesPerLesson,
    changeover_minutes: changeoverMinutes,
    start_time: startTime,
    breaks,
  }), [periodsPerDay, minutesPerLesson, changeoverMinutes, startTime, breaks]);

  const draftLessonsPerClass = subjectsConfig.reduce((n, s) => n + (parseInt(s.lessons_per_week, 10) || 0), 0);
  const draftSlots = draftSettings.days.length * draftSettings.periods_per_day;

  // --- GENERATE TIMETABLE ---
  const validateDraft = () => {
    const periods = parseInt(periodsPerDay, 10);
    const minutes = parseInt(minutesPerLesson, 10);
    const changeover = parseInt(changeoverMinutes, 10);
    if (!Number.isInteger(periods) || periods < 1 || periods > 14) return 'Periods per day must be 1–14.';
    if (!Number.isInteger(minutes) || minutes < 10 || minutes > 180) return 'Lesson length must be 10–180 minutes.';
    if (!Number.isInteger(changeover) || changeover < 0 || changeover > 60) return 'Time between lessons must be 0–60 minutes.';
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(startTime)) return 'Start time must be HH:MM, e.g. 08:00.';
    const lateBreak = breaks.find(b => b.after_period >= periods);
    if (lateBreak) return `"${lateBreak.label}" comes after period ${lateBreak.after_period}, but there are only ${periods} periods.`;
    if (draftLessonsPerClass === 0) return 'Set lessons per week for at least one subject.';
    if (draftLessonsPerClass > draftSlots) {
      return `Each class needs ${draftLessonsPerClass} lessons a week but there are only ${draftSlots} slots. Reduce lessons or add periods.`;
    }
    if (classes.length === 0) return 'No classes found. Add students first.';
    if (teachers.length === 0) return 'No teachers found. Add teachers first.';
    const noTeacher = Object.keys(lowerGrades).find(cls => !lowerGrades[cls]);
    if (noTeacher) return `Choose a class teacher for ${noTeacher}, or untick it.`;
    return null;
  };

  const runGenerate = async (allowPartial) => {
    const config = {
      days: draftSettings.days,
      periods_per_day: draftSettings.periods_per_day,
      lesson_minutes: draftSettings.lesson_minutes,
      changeover_minutes: draftSettings.changeover_minutes,
      start_time: draftSettings.start_time,
      breaks: draftSettings.breaks,
      subject_lessons: Object.fromEntries(
        subjectsConfig.map(s => [s.subject_name, parseInt(s.lessons_per_week, 10) || 0])
      ),
      lower_grades: Object.fromEntries(
        Object.entries(lowerGrades).map(([cls, id]) => [cls, Number(id)])
      ),
      allow_partial: allowPartial,
    };

    setGenerating(true);
    try {
      // functions.invoke sends the signed-in user's token; the server works out
      // the school from it and replaces the timetable in one transaction.
      const { data, error } = await supabase.functions.invoke('generate-timetable', { body: { config } });
      if (error) {
        let payload = null;
        try { payload = await error.context?.json(); } catch (_) { /* not JSON */ }
        if (error.context?.status === 422 && payload?.unplaced) {
          const lines = payload.unplaced.slice(0, 8)
            .map(u => `• ${u.class_name} ${u.subject}: ${u.missing} missing (${u.reason})`);
          if (payload.unplaced.length > 8) lines.push(`…and ${payload.unplaced.length - 8} more`);
          Alert.alert(
            'Not everything fits',
            `${payload.error}\n\n${lines.join('\n')}\n\nAdd teachers, raise teachers' max lessons per day, or reduce lessons per week. You can also save the ${payload.placed} lessons that fit.`,
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Save anyway', onPress: () => runGenerate(true) },
            ]
          );
          return;
        }
        const details = payload?.errors?.length > 1 ? `\n\n${payload.errors.join('\n')}` : '';
        throw new Error((payload?.error || error.message || 'Failed to generate timetable') + details);
      }

      const missing = (data.unplaced || []).reduce((n, u) => n + u.missing, 0);
      const warnings = (data.warnings || []).join('\n');
      Alert.alert(
        'Timetable saved',
        `Generated ${data.count} lessons.` +
          (missing ? `\n${missing} lessons did not fit.` : '') +
          (warnings ? `\n\n${warnings}` : '')
      );
      const settings = await loadTimetableSettings(supabase, schoolId);
      setSavedSettings(settings);
      await loadTimetable(schoolId);
      setActiveTab('view');
    } catch (err) {
      console.error('[handleGenerateTimetable] Error:', err);
      Alert.alert('Error', err.message || 'Failed to generate timetable');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateTimetable = () => {
    const problem = validateDraft();
    if (problem) {
      Alert.alert('Check settings', problem);
      return;
    }
    runGenerate(false);
  };

  // --- VIEW MODE: one class or one teacher ---
  const days = savedSettings.days;
  const filteredTimetable = useMemo(() => {
    if (viewMode === 'class') return timetable.filter(l => l.class_name === selectedClass);
    return timetable.filter(l => String(l.teacher_id) === String(selectedTeacherId));
  }, [timetable, viewMode, selectedClass, selectedTeacherId]);

  // Show every saved period, even if the timetable has more than the settings say.
  const maxPeriods = Math.max(
    savedSettings.periods_per_day,
    ...timetable.map(l => Number(l.period) || 0)
  );
  const periodTimes = useMemo(
    () => computePeriodTimes(savedSettings, maxPeriods),
    [savedSettings, maxPeriods]
  );

  // --- VIEW MODE: Grid structure (TRANSPOSED) ---
  const gridData = useMemo(() => {
    const grid = {};
    days.forEach(day => {
      grid[day] = {};
      for (let p = 1; p <= maxPeriods; p++) grid[day][p] = null;
    });
    // At most one lesson per slot: the database forbids class and teacher clashes.
    filteredTimetable.forEach(lesson => {
      if (grid[lesson.day]) grid[lesson.day][lesson.period] = lesson;
    });
    return grid;
  }, [filteredTimetable, maxPeriods, days]);

  const getPeriodTime = useCallback((period) => {
    const t = periodTimes[period];
    return t ? `${t.start}–${t.end}` : '';
  }, [periodTimes]);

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
            {/* Filters: one class or one teacher per grid */}
            <View style={styles.filterContainer}>
              <View style={[styles.filterPicker, { flex: 0.8 }]}>
                <Picker
                  selectedValue={viewMode}
                  onValueChange={setViewMode}
                  style={{ width: '100%', color: isDarkMode ? '#fff' : '#000' }}
                >
                  <Picker.Item label="By class" value="class" />
                  <Picker.Item label="By teacher" value="teacher" />
                </Picker>
              </View>
              <View style={styles.filterPicker}>
                {viewMode === 'class' ? (
                  <Picker
                    selectedValue={selectedClass}
                    onValueChange={setSelectedClass}
                    style={{ width: '100%', color: isDarkMode ? '#fff' : '#000' }}
                  >
                    {classes.length === 0 && <Picker.Item label="No classes" value="" />}
                    {classes.map(cls => (
                      <Picker.Item key={cls} label={cls} value={cls} />
                    ))}
                  </Picker>
                ) : (
                  <Picker
                    selectedValue={selectedTeacherId}
                    onValueChange={(v) => setSelectedTeacherId(String(v))}
                    style={{ width: '100%', color: isDarkMode ? '#fff' : '#000' }}
                  >
                    {teachers.length === 0 && <Picker.Item label="No teachers" value="" />}
                    {teachers.map(t => (
                      <Picker.Item key={t.id} label={t.name} value={String(t.id)} />
                    ))}
                  </Picker>
                )}
              </View>
            </View>
            {timetable.length === 0 && (
              <Text style={[styles.gridEmptyText, { fontSize: 13, marginBottom: 8 }]}>
                No timetable yet. Open Create to generate one.
              </Text>
            )}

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
              <Text style={styles.sectionTitle}>Lessons per week (every class)</Text>
              {subjectsConfig.length === 0 ? (
                <Text style={{ color: isDarkMode ? '#94a3b8' : '#64748b', fontStyle: 'italic', marginLeft: 4 }}>
                  No subjects found. Add subjects in the Subjects section.
                </Text>
              ) : (
                subjectsConfig.map((subj, i) => (
                  <View key={subj.subject_name} style={styles.inputRow}>
                    <Text style={[styles.inputLabel]}>{subj.subject_name}</Text>
                    <TextInput
                      value={String(subj.lessons_per_week)}
                      onChangeText={(text) => updateSubjectLessons(i, text)}
                      keyboardType="numeric"
                      maxLength={2}
                      style={[styles.input, { width: 80 }]}
                      placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                    />
                    <Text style={{ color: isDarkMode ? '#94a3b8' : '#64748b', marginLeft: 5, fontSize: 12 }}>lessons/week</Text>
                  </View>
                ))
              )}
              <Text style={{ marginLeft: 4, fontSize: 12, color: draftLessonsPerClass > draftSlots ? '#ef4444' : (isDarkMode ? '#94a3b8' : '#64748b') }}>
                {draftLessonsPerClass} of {draftSlots} weekly slots used per class
              </Text>
            </View>

            {/* Schedule Settings */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Bell schedule</Text>
              {[
                ['Day starts (HH:MM):', startTime, setStartTime, 'default'],
                ['Periods per day:', periodsPerDay, setPeriodsPerDay, 'numeric'],
                ['Minutes per lesson:', minutesPerLesson, setMinutesPerLesson, 'numeric'],
                ['Minutes between lessons:', changeoverMinutes, setChangeoverMinutes, 'numeric'],
              ].map(([label, value, setter, kb]) => (
                <View key={label} style={styles.inputRow}>
                  <Text style={styles.inputLabel}>{label}</Text>
                  <TextInput
                    value={value}
                    onChangeText={(text) => setter(kb === 'numeric' ? text.replace(/[^0-9]/g, '') : text)}
                    keyboardType={kb}
                    maxLength={kb === 'numeric' ? 3 : 5}
                    style={[styles.input, { width: 80 }]}
                    placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                  />
                </View>
              ))}
            </View>

            {/* Breaks */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Breaks</Text>
              {breaks.map((brk, i) => (
                <View key={`${brk.after_period}-${i}`} style={styles.itemContainer}>
                  <Text style={styles.itemText}>
                    After period {brk.after_period}: {brk.label} ({brk.minutes} min)
                  </Text>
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
                  placeholder="After P"
                  value={String(newBreak.after_period)}
                  onChangeText={(text) => setNewBreak({ ...newBreak, after_period: text.replace(/[^0-9]/g, '') })}
                  keyboardType="numeric"
                  maxLength={2}
                  style={[styles.input, { width: 70, marginLeft: 6 }]}
                  placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                />
                <TextInput
                  placeholder="Min"
                  value={String(newBreak.minutes)}
                  onChangeText={(text) => setNewBreak({ ...newBreak, minutes: text.replace(/[^0-9]/g, '') })}
                  keyboardType="numeric"
                  maxLength={3}
                  style={[styles.input, { width: 60, marginLeft: 6 }]}
                  placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                />
                <TouchableOpacity onPress={addBreak} style={styles.addButton}>
                  <Text style={styles.addButtonText}>Add</Text>
                </TouchableOpacity>
              </View>
              <Text style={{ marginLeft: 4, fontSize: 12, color: isDarkMode ? '#94a3b8' : '#64748b' }}>
                Times: {Object.entries(computePeriodTimes(draftSettings))
                  .map(([p, t]) => `P${p} ${t.start}`).join(' · ')}
              </Text>
            </View>

            {/* Lower Grades */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Lower Grades</Text>
              <View style={{ marginBottom: 8, marginLeft: 4 }}>
                <Text style={{ color: isDarkMode ? '#94a3b8' : '#64748b', fontSize: 12 }}>
                  Tick classes where one class teacher teaches every subject. Other classes get
                  teachers by the subjects each teacher has chosen.
                </Text>
              </View>
              {classes.map(cls => {
                const ticked = cls in lowerGrades;
                return (
                  <View key={cls} style={styles.inputRow}>
                    <TouchableOpacity onPress={() => toggleLowerGrade(cls)} style={{ justifyContent: 'center', marginRight: 8 }}>
                      <Icon
                        name={ticked ? 'checkbox-marked' : 'checkbox-blank-outline'}
                        size={20}
                        color={ticked ? '#8b5cf6' : (isDarkMode ? '#64748b' : '#94a3b8')}
                      />
                    </TouchableOpacity>
                    <Text style={[styles.inputLabel, { flex: 1 }]}>{cls}</Text>
                    {ticked && (
                      <View style={{ flex: 2 }}>
                        <Picker
                          selectedValue={String(lowerGrades[cls] ?? '')}
                          onValueChange={(val) => assignTeacherToLowerGrade(cls, val)}
                          style={{ width: '100%', backgroundColor: isDarkMode ? '#2d303a' : '#fff', color: isDarkMode ? '#fff' : '#000' }}
                        >
                          <Picker.Item label="Choose class teacher" value="" />
                          {teachers.map(t => (
                            <Picker.Item key={t.id} label={t.name} value={String(t.id)} />
                          ))}
                        </Picker>
                      </View>
                    )}
                  </View>
                );
              })}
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