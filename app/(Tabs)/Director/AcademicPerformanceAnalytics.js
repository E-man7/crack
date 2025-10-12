// AcademicPerformanceAnalytics.jsx
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  SafeAreaView,
  Platform,
  Alert,
  TextInput,
  Dimensions,
} from 'react-native';
import { Picker } from '@react-native-picker/picker';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import { getCurrentUserSchoolId } from '../../../utils/schoolFilter';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons'; // For graph icon

const { width: screenWidth } = Dimensions.get('window');
const cardMaxWidth = Math.min(screenWidth * 0.96, 700);

// Utility functions
const gradeToNumeric = (grade) => {
  if (!grade) return 0;
  const gradeScale = {
    'A': 95, 'A-': 90, 'B+': 85, 'B': 80, 'B-': 75,
    'C+': 70, 'C': 65, 'C-': 60, 'D+': 55, 'D': 50,
    'D-': 45, 'E': 35, 'F': 25
  };
  return gradeScale[grade.toUpperCase().trim()] ?? 0;
};

const numericToGrade = (num) => {
  if (num >= 95) return 'A';
  if (num >= 90) return 'A-';
  if (num >= 85) return 'B+';
  if (num >= 80) return 'B';
  if (num >= 75) return 'B-';
  if (num >= 70) return 'C+';
  if (num >= 65) return 'C';
  if (num >= 60) return 'C-';
  if (num >= 55) return 'D+';
  if (num >= 50) return 'D';
  if (num >= 45) return 'D-';
  if (num >= 35) return 'E';
  return 'F';
};

const AcademicPerformanceAnalytics = () => {
  const { isDarkMode } = useTheme();
  const [filterType, setFilterType] = useState('class');
  const [selectedFilter, setSelectedFilter] = useState('');
  const [schoolId, setSchoolId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [performanceData, setPerformanceData] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [schoolTerms, setSchoolTerms] = useState([]);
  const [selectedTerm, setSelectedTerm] = useState('');
  const [previousTerm, setPreviousTerm] = useState('');
  const [compareClassA, setCompareClassA] = useState('');
  const [compareClassB, setCompareClassB] = useState('');
  const [compareStudentA, setCompareStudentA] = useState('');
  const [compareStudentB, setCompareStudentB] = useState('');
  const [allStudents, setAllStudents] = useState([]);
  const [schoolAvgCurrent, setSchoolAvgCurrent] = useState(0);
  const [schoolAvgPrevious, setSchoolAvgPrevious] = useState(0);

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#121418' : '#f0f4f8',
    },
    scrollViewContent: {
      paddingBottom: 32,
    },
    header: {
      fontSize: 26,
      fontWeight: '800',
      marginBottom: 8,
      color: isDarkMode ? '#FFFFFF' : '#1976d2',
      textAlign: 'center',
      marginTop: 16,
    },
    subHeader: {
      fontSize: 15,
      color: isDarkMode ? '#A0AEC0' : '#64748B',
      textAlign: 'center',
      marginBottom: 24,
    },
    card: {
      backgroundColor: isDarkMode ? '#1E293B' : '#FFFFFF',
      borderRadius: 16,
      padding: Platform.OS === 'web' ? 24 : 20,
      marginHorizontal: 16,
      marginBottom: 20,
      borderWidth: 1,
      borderColor: isDarkMode ? '#334155' : '#E2E8F0',
      shadowColor: isDarkMode ? '#000' : '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.06,
      shadowRadius: 12,
      elevation: 4,
      maxWidth: cardMaxWidth,
      alignSelf: 'center',
      width: '100%',
    },
    label: {
      fontSize: 16,
      marginBottom: 12,
      color: isDarkMode ? '#E2E8F0' : '#334155',
      fontWeight: '600',
    },
    pickerContainer: {
      flexDirection: 'row',
      gap: 12,
      marginBottom: 16,
      flexWrap: 'wrap',
    },
    pickerWrapper: {
      flex: 1,
      minWidth: 140,
    },
    picker: {
      height: 48,
      color: isDarkMode ? '#E2E8F0' : '#1E293B',
      backgroundColor: isDarkMode ? '#334155' : '#F8FAFC',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDarkMode ? '#475569' : '#CBD5E1',
      paddingHorizontal: 8,
    },
    buttonRow: {
      flexDirection: 'row',
      gap: 12,
      marginHorizontal: 16,
      marginBottom: 20,
      justifyContent: 'center',
    },
    exportButton: {
      flex: 1,
      backgroundColor: '#1976d2',
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 12,
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'center',
      gap: 8,
      maxWidth: 300,
      width: '100%',
    },
    exportButtonText: {
      color: '#fff',
      fontWeight: '600',
      fontSize: 16,
    },
    row: {
      flexDirection: 'row',
      borderBottomWidth: 1,
      borderColor: isDarkMode ? '#334155' : '#E2E8F0',
      paddingVertical: 14,
      alignItems: 'center',
    },
    cell: {
      flex: 1,
      padding: 6,
      color: isDarkMode ? '#E2E8F0' : '#1E293B',
      fontSize: 15,
    },
    cellHeader: {
      fontWeight: '700',
      backgroundColor: isDarkMode ? '#1E293B' : '#F1F5F9',
      textAlign: 'center',
      color: isDarkMode ? '#94A3B8' : '#475569',
      fontSize: 14,
      paddingVertical: 10,
    },
    subheading: {
      fontSize: 19,
      fontWeight: '700',
      marginBottom: 16,
      color: isDarkMode ? '#FFFFFF' : '#1E293B',
    },
    listItem: {
      fontSize: 16,
      marginBottom: 10,
      color: isDarkMode ? '#E2E8F0' : '#1E293B',
      paddingLeft: 12,
      fontWeight: '500',
    },
    avgRow: {
      flexDirection: 'row',
      marginTop: 16,
      paddingTop: 16,
      borderTopWidth: 1,
      borderTopColor: isDarkMode ? '#334155' : '#E2E8F0',
    },
    avgText: {
      flex: 1,
      fontWeight: '700',
      color: '#1976d2',
      textAlign: 'center',
      fontSize: 16,
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    searchContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#334155' : '#F1F5F9',
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: isDarkMode ? '#475569' : '#CBD5E1',
    },
    searchIcon: {
      marginRight: 10,
      color: '#1976d2',
    },
    searchInput: {
      flex: 1,
      height: 40,
      color: isDarkMode ? '#E2E8F0' : '#1E293B',
      fontSize: 16,
      fontWeight: '500',
      backgroundColor: 'transparent',
    },
    noDataContainer: {
      paddingVertical: 32,
      alignItems: 'center',
    },
    noDataText: {
      fontSize: 16,
      color: isDarkMode ? '#94A3B8' : '#64748B',
      fontStyle: 'italic',
      textAlign: 'center',
      paddingHorizontal: 20,
    },
    gradeBadge: {
      justifyContent: 'center',
      alignItems: 'center',
    },
    gradeText: {
      color: '#FFFFFF',
      fontWeight: 'bold',
      fontSize: 14,
    },
    studentRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#334155' : '#E2E8F0',
    },
    studentInfo: {
      flex: 2,
    },
    studentName: {
      fontSize: 15,
      fontWeight: '600',
      color: isDarkMode ? '#E2E8F0' : '#1E293B',
    },
    studentClass: {
      fontSize: 13,
      color: isDarkMode ? '#94A3B8' : '#64748B',
      marginTop: 2,
    },
    gradeColumn: {
      flex: 1,
      alignItems: 'center',
    },
  });

  // Initialize
  useEffect(() => {
    const init = async () => {
      try {
        const id = await getCurrentUserSchoolId();
        if (!id) throw new Error('No school assigned to your account');
        setSchoolId(id);
        await Promise.all([
          fetchSchoolTerms(id),
          fetchClasses(id),
          fetchSubjects(),
          fetchAllStudents(id), // <-- fetch all students
        ]);
      } catch (err) {
        console.error('Init error:', err);
        setError(err.message || 'Failed to load analytics setup');
      } finally {
        setIsLoading(false);
      }
    };
    init();
  }, []);

  useEffect(() => {
    if (schoolTerms.length > 0 && !selectedTerm) {
      setSelectedTerm(schoolTerms[0]);
      setPreviousTerm(schoolTerms[1] || schoolTerms[0]);
    }
    if (classes.length > 0 && !selectedFilter) {
      setSelectedFilter(classes[0]);
    }
  }, [schoolTerms, classes]);

  const fetchSchoolTerms = async (schoolIdParam) => {
    const { data, error } = await supabase
      .from('school_calendar')
      .select('term_name')
      .eq('school_id', schoolIdParam)
      .order('opening_date', { ascending: false });
    if (error) throw error;
    setSchoolTerms(data.map(t => t.term_name));
  };

  const fetchClasses = async (schoolIdParam) => {
    const { data, error } = await supabase
      .from('students')
      .select('class, school_id')
      .neq('class', null);
    if (error) throw error;
    const filtered = schoolIdParam ? data.filter(s => s.school_id === schoolIdParam) : data;
    setClasses([...new Set(filtered.map(s => s.class))]);
  };

  const fetchSubjects = async () => {
    const { data, error } = await supabase
      .from('subjects')
      .select('subject_name');
    if (error) throw error;
    setSubjects(data.map(s => s.subject_name));
  };

  const fetchAllStudents = async (schoolIdParam) => {
    const { data, error } = await supabase
      .from('students')
      .select('adm_no, name, school_id');
    if (error) throw error;
    const filtered = schoolIdParam ? data.filter(s => s.school_id === schoolIdParam) : data;
    setAllStudents(filtered);
  };

  const fetchData = useCallback(async () => {
    if (!schoolId || !selectedFilter || !selectedTerm) return;

    setIsLoading(true);
    try {
      let query = supabase
        .from('grades')
        .select(`
          adm_no,
          term,
          grade,
          subject_id,
          subjects:subject_id(subject_name),
          students:adm_no(name, class, school_id)
        `)
        .eq('term', selectedTerm)
        .eq('students.school_id', schoolId);

      if (filterType === 'class') {
        query = query.eq('students.class', selectedFilter);
      } else if (filterType === 'subject') {
        query = query.eq('subjects.subject_name', selectedFilter);
      }

      const { data: currentData, error } = await query;
      if (error) throw error;

      const validCurrentData = currentData.filter(g => g.students != null);
      if (validCurrentData.length === 0) {
        setPerformanceData([]);
        setIsLoading(false);
        return;
      }

      const { data: prevData } = await supabase
        .from('grades')
        .select('adm_no, grade')
        .eq('term', previousTerm)
        .in('adm_no', validCurrentData.map(g => g.adm_no));

      const prevMap = {};
      prevData.forEach(g => {
        if (g.adm_no) prevMap[g.adm_no] = g.grade;
      });

      const enriched = validCurrentData.map(g => ({
        name: g.students.name || 'Unknown Student',
        class: g.students.class || '—',
        subject: g.subjects?.subject_name || '—',
        currentTermGrade: g.grade || '—',
        previousTermGrade: prevMap[g.adm_no] || '—',
        currentNumeric: gradeToNumeric(g.grade),
        previousNumeric: gradeToNumeric(prevMap[g.adm_no]),
      }));

      setPerformanceData(enriched);
    } catch (err) {
      console.error('Fetch error:', err);
      setError('Failed to load performance data');
    } finally {
      setIsLoading(false);
    }
  }, [schoolId, filterType, selectedFilter, selectedTerm, previousTerm]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // School-wide progress calculation
  const fetchSchoolAverages = useCallback(async () => {
    if (!schoolId || !selectedTerm || !previousTerm) return;
    try {
      const { data: currentData } = await supabase
        .from('grades')
        .select('grade, students:adm_no(school_id)')
        .eq('term', selectedTerm)
        .eq('students.school_id', schoolId);

      const { data: prevData } = await supabase
        .from('grades')
        .select('grade, students:adm_no(school_id)')
        .eq('term', previousTerm)
        .eq('students.school_id', schoolId);

      const validCurrent = currentData.filter(g => g.students != null);
      const validPrev = prevData.filter(g => g.students != null);

      const avgCurrent = validCurrent.length
        ? validCurrent.reduce((sum, g) => sum + gradeToNumeric(g.grade), 0) / validCurrent.length
        : 0;
      const avgPrev = validPrev.length
        ? validPrev.reduce((sum, g) => sum + gradeToNumeric(g.grade), 0) / validPrev.length
        : 0;

      setSchoolAvgCurrent(avgCurrent);
      setSchoolAvgPrevious(avgPrev);
    } catch (err) {
      setSchoolAvgCurrent(0);
      setSchoolAvgPrevious(0);
    }
  }, [schoolId, selectedTerm, previousTerm]);

  useEffect(() => {
    fetchSchoolAverages();
  }, [fetchSchoolAverages]);

  // Memoized calculations
  const avgCurrentNumeric = useMemo(() => 
    performanceData.length
      ? performanceData.reduce((sum, s) => sum + s.currentNumeric, 0) / performanceData.length
      : 0,
    [performanceData]
  );

  const avgPreviousNumeric = useMemo(() => 
    performanceData.length
      ? performanceData.reduce((sum, s) => sum + s.previousNumeric, 0) / performanceData.length
      : 0,
    [performanceData]
  );

  const avgCurrentGrade = performanceData.length ? numericToGrade(avgCurrentNumeric) : '—';
  const avgPreviousGrade = performanceData.length ? numericToGrade(avgPreviousNumeric) : '—';

  const getTopStudents = (data, count = 3) =>
    [...data].sort((a, b) => b.currentNumeric - a.currentNumeric).slice(0, count);

  const getStrugglingStudents = (data, count = 3) =>
    [...data].sort((a, b) => a.currentNumeric - b.currentNumeric).slice(0, count);

  const exportData = async (type) => {
    if (performanceData.length === 0) {
      Alert.alert('No Data', 'Nothing to export.');
      return;
    }

    try {
      const headers = ['Name', 'Class', 'Subject', 'Current Term', 'Previous Term'];
      const rows = performanceData.map(r =>
        `"${r.name}","${r.class}","${r.subject}","${r.currentTermGrade}","${r.previousTermGrade}"`
      );

      let content, filename, mimeType;
      if (type === 'excel') {
        content = [headers.join(','), ...rows].join('\n');
        filename = `academic_performance_${selectedFilter}_${selectedTerm}.csv`;
        mimeType = 'text/csv';
      } else {
        content = [headers.join('\t'), ...rows].join('\n');
        filename = `academic_performance_${selectedFilter}_${selectedTerm}.txt`;
        mimeType = 'text/plain';
      }

      const fileUri = `${FileSystem.documentDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, content);
      await Sharing.shareAsync(fileUri, { mimeType, dialogTitle: `Export ${type.toUpperCase()}` });
    } catch (err) {
      console.error('Export error:', err);
      Alert.alert('Export Failed', 'Could not generate report.');
    }
  };

  const filteredOptions = useMemo(() => {
    const opts = filterType === 'class' ? classes : subjects;
    return opts.filter(opt =>
      opt.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [filterType, classes, subjects, searchQuery]);

  // Class comparison calculation
  const getClassAverage = (className, term) => {
    const filtered = performanceData.filter(s => s.class === className);
    if (!filtered.length) return 0;
    if (term === 'current') {
      return filtered.reduce((sum, s) => sum + s.currentNumeric, 0) / filtered.length;
    } else {
      return filtered.reduce((sum, s) => sum + s.previousNumeric, 0) / filtered.length;
    }
  };

  // Student comparison calculation
  const getStudentGrades = (studentName) => {
    const student = performanceData.find(s => s.name === studentName);
    if (!student) return { current: '—', previous: '—' };
    return {
      current: student.currentTermGrade,
      previous: student.previousTermGrade,
    };
  };

  if (isLoading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#1976d2" />
        <Text style={{ marginTop: 12, color: isDarkMode ? '#E2E8F0' : '#475569' }}>
          Loading analytics...
        </Text>
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <MaterialIcons name="error-outline" size={48} color="#EF4444" />
        <Text style={{ 
          marginTop: 16, 
          fontSize: 18, 
          color: isDarkMode ? '#F87171' : '#DC2626',
          textAlign: 'center',
          paddingHorizontal: 20,
        }}>
          {error}
        </Text>
        <TouchableOpacity 
          style={{ 
            marginTop: 20, 
            backgroundColor: '#1976d2', 
            paddingHorizontal: 24, 
            paddingVertical: 10, 
            borderRadius: 8 
          }}
          onPress={() => window.location.reload()}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Retry</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // Grade badge component
  const GradeBadge = ({ grade, size = 32 }) => {
    const getGradeColor = (g) => {
      if (!g || g === '—') return '#6c757d';
      const num = gradeToNumeric(g);
      if (num >= 80) return '#4CAF50';    // A, A-
      if (num >= 70) return '#8BC34A';    // B+, B, B-
      if (num >= 60) return '#FFC107';    // C+, C, C-
      if (num >= 50) return '#FF9800';    // D+, D
      return '#F44336';                   // D-, E, F
    };

    return (
      <View style={[styles.gradeBadge, { 
        width: size, 
        height: size, 
        borderRadius: size / 2,
        backgroundColor: getGradeColor(grade)
      }]}>
        <Text style={styles.gradeText}>{grade}</Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView 
        contentContainerStyle={styles.scrollViewContent}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.header}>Academic Performance Analytics</Text>
        <Text style={styles.subHeader}>
          Track student progress, compare terms, and identify support needs
        </Text>

        {/* School-wide Progress Comparison */}
        <View style={styles.card}>
          <Text style={styles.subheading}>
            School Progress Comparison
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 80, marginBottom: 12 }}>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontWeight: '600', marginBottom: 4 }}>Current</Text>
              <View style={{
                width: 40,
                height: Math.max(10, schoolAvgCurrent / 100 * 60),
                backgroundColor: '#1976d2',
                borderRadius: 8,
                justifyContent: 'flex-end',
                alignItems: 'center',
              }}>
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{numericToGrade(schoolAvgCurrent)}</Text>
              </View>
              <Text style={{ marginTop: 4, color: '#64748B', fontSize: 13 }}>{selectedTerm}</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontWeight: '600', marginBottom: 4 }}>Previous</Text>
              <View style={{
                width: 40,
                height: Math.max(10, schoolAvgPrevious / 100 * 60),
                backgroundColor: '#8BC34A',
                borderRadius: 8,
                justifyContent: 'flex-end',
                alignItems: 'center',
              }}>
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{numericToGrade(schoolAvgPrevious)}</Text>
              </View>
              <Text style={{ marginTop: 4, color: '#64748B', fontSize: 13 }}>{previousTerm}</Text>
            </View>
          </View>
          <Text style={{ textAlign: 'center', color: '#1976d2', fontWeight: '600', marginTop: 8 }}>
            {schoolAvgCurrent > schoolAvgPrevious
              ? 'School average improved'
              : schoolAvgCurrent < schoolAvgPrevious
                ? 'School average declined'
                : 'No change in school average'}
          </Text>
        </View>

        {/* Class Comparison Section */}
        <View style={styles.card}>
          <Text style={styles.subheading}>Compare Classes</Text>
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareClassA}
                style={styles.picker}
                onValueChange={setCompareClassA}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Class A" value="" />
                {classes.map(cls => (
                  <Picker.Item key={cls} label={cls} value={cls} />
                ))}
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareClassB}
                style={styles.picker}
                onValueChange={setCompareClassB}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Class B" value="" />
                {classes.map(cls => (
                  <Picker.Item key={cls} label={cls} value={cls} />
                ))}
              </Picker>
            </View>
          </View>
          {(compareClassA && compareClassB) && (
            <View style={{ flexDirection: 'row', marginTop: 16 }}>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareClassA}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassA, 'current'))} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassA, 'previous'))} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareClassB}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassB, 'current'))} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassB, 'previous'))} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Student Comparison Section */}
        <View style={styles.card}>
          <Text style={styles.subheading}>Compare Students</Text>
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareStudentA}
                style={styles.picker}
                onValueChange={setCompareStudentA}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Student A" value="" />
                {allStudents.map(stu => (
                  <Picker.Item key={stu.adm_no} label={stu.name} value={stu.name} />
                ))}
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareStudentB}
                style={styles.picker}
                onValueChange={setCompareStudentB}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Student B" value="" />
                {allStudents.map(stu => (
                  <Picker.Item key={stu.adm_no} label={stu.name} value={stu.name} />
                ))}
              </Picker>
            </View>
          </View>
          {(compareStudentA && compareStudentB) && (
            <View style={{ flexDirection: 'row', marginTop: 16 }}>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareStudentA}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentA).current} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentA).previous} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareStudentB}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentB).current} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentB).previous} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Filters Card */}
        <View style={styles.card}>
          <Text style={styles.label}>Analysis Scope</Text>
          
          <View style={styles.searchContainer}>
            <MaterialIcons name="search" size={22} color="#1976d2" style={styles.searchIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder={filterType === 'class' ? "Search class..." : "Search subject..."}
              placeholderTextColor={isDarkMode ? '#94A3B8' : '#94A3B8'}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>
          
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={filterType}
                style={styles.picker}
                onValueChange={(v) => {
                  setFilterType(v);
                  setSearchQuery('');
                  const opts = v === 'class' ? classes : subjects;
                  setSelectedFilter(opts[0] || '');
                }}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Class" value="class" />
                <Picker.Item label="Subject" value="subject" />
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={selectedFilter}
                style={styles.picker}
                onValueChange={setSelectedFilter}
                dropdownIconColor="#1976d2"
              >
                {filteredOptions.length > 0 ? (
                  filteredOptions.map(opt => (
                    <Picker.Item key={opt} label={opt} value={opt} />
                  ))
                ) : (
                  <Picker.Item label="No results" value="" />
                )}
              </Picker>
            </View>
          </View>

          <Text style={styles.label}>Term Comparison</Text>
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={selectedTerm}
                style={styles.picker}
                onValueChange={setSelectedTerm}
                dropdownIconColor="#1976d2"
              >
                {schoolTerms.map(term => (
                  <Picker.Item key={term} label={term} value={term} />
                ))}
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={previousTerm}
                style={styles.picker}
                onValueChange={setPreviousTerm}
                dropdownIconColor="#1976d2"
              >
                {schoolTerms.map(term => (
                  <Picker.Item key={term} label={`Prev: ${term}`} value={term} />
                ))}
              </Picker>
            </View>
          </View>
        </View>

        {/* Export Buttons */}
        <View style={styles.buttonRow}>
          <TouchableOpacity style={styles.exportButton} onPress={() => exportData('excel')}>
            <MaterialIcons name="table-chart" size={20} color="#fff" />
            <Text style={styles.exportButtonText}>Export Excel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.exportButton} onPress={() => exportData('pdf')}>
            <MaterialIcons name="picture-as-pdf" size={20} color="#fff" />
            <Text style={styles.exportButtonText}>Export PDF</Text>
          </TouchableOpacity>
        </View>

        {/* Performance Table */}
        <View style={styles.card}>
          <Text style={styles.subheading}>
            Performance Comparison: {selectedTerm} vs {previousTerm}
          </Text>
          
          <View style={[styles.row, { backgroundColor: isDarkMode ? '#1E293B' : '#F1F5F9' }]}>
            <Text style={[styles.cell, styles.cellHeader]}>Student</Text>
            <Text style={[styles.cell, styles.cellHeader]}>Current</Text>
            <Text style={[styles.cell, styles.cellHeader]}>Previous</Text>
          </View>
          
          {performanceData.length > 0 ? (
            performanceData.map((row, idx) => (
              <View key={row.name + idx} style={styles.studentRow}>
                <View style={styles.studentInfo}>
                  <Text style={styles.studentName}>{row.name}</Text>
                  <Text style={styles.studentClass}>{row.class} • {row.subject}</Text>
                </View>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={row.currentTermGrade} size={36} />
                </View>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={row.previousTermGrade} size={36} />
                </View>
              </View>
            ))
          ) : (
            <View style={styles.noDataContainer}>
              <MaterialIcons name="analytics" size={48} color={isDarkMode ? '#475569' : '#94A3B8'} />
              <Text style={styles.noDataText}>
                No performance data available for the selected filters
              </Text>
            </View>
          )}
          
          <View style={styles.avgRow}>
            <Text style={styles.avgText}>Avg Current: {avgCurrentGrade}</Text>
            <Text style={styles.avgText}>Avg Previous: {avgPreviousGrade}</Text>
          </View>
        </View>

        {/* Top & Struggling Students */}
        <View style={styles.card}>
          <Text style={styles.subheading}>Top Performers</Text>
          {getTopStudents(performanceData).length > 0 ? (
            getTopStudents(performanceData).map((s, idx) => (
              <View key={s.name + idx} style={styles.row}>
                <Text style={[styles.cell, { flex: 2 }]}>{s.name}</Text>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={s.currentTermGrade} size={32} />
                </View>
              </View>
            ))
          ) : (
            <Text style={[styles.listItem, { fontStyle: 'italic', paddingLeft: 0 }]}>
              No top performers found
            </Text>
          )}

          <Text style={[styles.subheading, { marginTop: 24 }]}>Students Needing Support</Text>
          {getStrugglingStudents(performanceData).length > 0 ? (
            getStrugglingStudents(performanceData).map((s, idx) => (
              <View key={s.name + idx} style={styles.row}>
                <Text style={[styles.cell, { flex: 2 }]}>{s.name}</Text>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={s.currentTermGrade} size={32} />
                </View>
              </View>
            ))
          ) : (
            <Text style={[styles.listItem, { fontStyle: 'italic', paddingLeft: 0 }]}>
              All students are meeting expectations
            </Text>
          )}
        </View>

        {/* School-wide Progress Comparison */}
        <View style={styles.card}>
          <Text style={styles.subheading}>
            School Progress Comparison
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 80, marginBottom: 12 }}>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontWeight: '600', marginBottom: 4 }}>Current</Text>
              <View style={{
                width: 40,
                height: Math.max(10, schoolAvgCurrent / 100 * 60),
                backgroundColor: '#1976d2',
                borderRadius: 8,
                justifyContent: 'flex-end',
                alignItems: 'center',
              }}>
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{numericToGrade(schoolAvgCurrent)}</Text>
              </View>
              <Text style={{ marginTop: 4, color: '#64748B', fontSize: 13 }}>{selectedTerm}</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontWeight: '600', marginBottom: 4 }}>Previous</Text>
              <View style={{
                width: 40,
                height: Math.max(10, schoolAvgPrevious / 100 * 60),
                backgroundColor: '#8BC34A',
                borderRadius: 8,
                justifyContent: 'flex-end',
                alignItems: 'center',
              }}>
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{numericToGrade(schoolAvgPrevious)}</Text>
              </View>
              <Text style={{ marginTop: 4, color: '#64748B', fontSize: 13 }}>{previousTerm}</Text>
            </View>
          </View>
          <Text style={{ textAlign: 'center', color: '#1976d2', fontWeight: '600', marginTop: 8 }}>
            {schoolAvgCurrent > schoolAvgPrevious
              ? 'School average improved'
              : schoolAvgCurrent < schoolAvgPrevious
                ? 'School average declined'
                : 'No change in school average'}
          </Text>
        </View>

        {/* Class Comparison Section */}
        <View style={styles.card}>
          <Text style={styles.subheading}>Compare Classes</Text>
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareClassA}
                style={styles.picker}
                onValueChange={setCompareClassA}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Class A" value="" />
                {classes.map(cls => (
                  <Picker.Item key={cls} label={cls} value={cls} />
                ))}
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareClassB}
                style={styles.picker}
                onValueChange={setCompareClassB}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Class B" value="" />
                {classes.map(cls => (
                  <Picker.Item key={cls} label={cls} value={cls} />
                ))}
              </Picker>
            </View>
          </View>
          {(compareClassA && compareClassB) && (
            <View style={{ flexDirection: 'row', marginTop: 16 }}>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareClassA}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassA, 'current'))} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassA, 'previous'))} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareClassB}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassB, 'current'))} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={numericToGrade(getClassAverage(compareClassB, 'previous'))} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Student Comparison Section */}
        <View style={styles.card}>
          <Text style={styles.subheading}>Compare Students</Text>
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareStudentA}
                style={styles.picker}
                onValueChange={setCompareStudentA}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Student A" value="" />
                {allStudents.map(stu => (
                  <Picker.Item key={stu.adm_no} label={stu.name} value={stu.name} />
                ))}
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={compareStudentB}
                style={styles.picker}
                onValueChange={setCompareStudentB}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Select Student B" value="" />
                {allStudents.map(stu => (
                  <Picker.Item key={stu.adm_no} label={stu.name} value={stu.name} />
                ))}
              </Picker>
            </View>
          </View>
          {(compareStudentA && compareStudentB) && (
            <View style={{ flexDirection: 'row', marginTop: 16 }}>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareStudentA}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentA).current} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentA).previous} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ fontWeight: '600', marginBottom: 4 }}>{compareStudentB}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentB).current} size={36} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Current: {selectedTerm}</Text>
                <GradeBadge grade={getStudentGrades(compareStudentB).previous} size={32} />
                <Text style={{ color: '#64748B', fontSize: 13, marginTop: 4 }}>Previous: {previousTerm}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Filters Card */}
        <View style={styles.card}>
          <Text style={styles.label}>Analysis Scope</Text>
          
          <View style={styles.searchContainer}>
            <MaterialIcons name="search" size={22} color="#1976d2" style={styles.searchIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder={filterType === 'class' ? "Search class..." : "Search subject..."}
              placeholderTextColor={isDarkMode ? '#94A3B8' : '#94A3B8'}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>
          
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={filterType}
                style={styles.picker}
                onValueChange={(v) => {
                  setFilterType(v);
                  setSearchQuery('');
                  const opts = v === 'class' ? classes : subjects;
                  setSelectedFilter(opts[0] || '');
                }}
                dropdownIconColor="#1976d2"
              >
                <Picker.Item label="Class" value="class" />
                <Picker.Item label="Subject" value="subject" />
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={selectedFilter}
                style={styles.picker}
                onValueChange={setSelectedFilter}
                dropdownIconColor="#1976d2"
              >
                {filteredOptions.length > 0 ? (
                  filteredOptions.map(opt => (
                    <Picker.Item key={opt} label={opt} value={opt} />
                  ))
                ) : (
                  <Picker.Item label="No results" value="" />
                )}
              </Picker>
            </View>
          </View>

          <Text style={styles.label}>Term Comparison</Text>
          <View style={styles.pickerContainer}>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={selectedTerm}
                style={styles.picker}
                onValueChange={setSelectedTerm}
                dropdownIconColor="#1976d2"
              >
                {schoolTerms.map(term => (
                  <Picker.Item key={term} label={term} value={term} />
                ))}
              </Picker>
            </View>
            <View style={styles.pickerWrapper}>
              <Picker
                selectedValue={previousTerm}
                style={styles.picker}
                onValueChange={setPreviousTerm}
                dropdownIconColor="#1976d2"
              >
                {schoolTerms.map(term => (
                  <Picker.Item key={term} label={`Prev: ${term}`} value={term} />
                ))}
              </Picker>
            </View>
          </View>
        </View>

        {/* Export Buttons */}
        <View style={styles.buttonRow}>
          <TouchableOpacity style={styles.exportButton} onPress={() => exportData('excel')}>
            <MaterialIcons name="table-chart" size={20} color="#fff" />
            <Text style={styles.exportButtonText}>Export Excel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.exportButton} onPress={() => exportData('pdf')}>
            <MaterialIcons name="picture-as-pdf" size={20} color="#fff" />
            <Text style={styles.exportButtonText}>Export PDF</Text>
          </TouchableOpacity>
        </View>

        {/* Performance Table */}
        <View style={styles.card}>
          <Text style={styles.subheading}>
            Performance Comparison: {selectedTerm} vs {previousTerm}
          </Text>
          
          <View style={[styles.row, { backgroundColor: isDarkMode ? '#1E293B' : '#F1F5F9' }]}>
            <Text style={[styles.cell, styles.cellHeader]}>Student</Text>
            <Text style={[styles.cell, styles.cellHeader]}>Current</Text>
            <Text style={[styles.cell, styles.cellHeader]}>Previous</Text>
          </View>
          
          {performanceData.length > 0 ? (
            performanceData.map((row, idx) => (
              <View key={row.name + idx} style={styles.studentRow}>
                <View style={styles.studentInfo}>
                  <Text style={styles.studentName}>{row.name}</Text>
                  <Text style={styles.studentClass}>{row.class} • {row.subject}</Text>
                </View>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={row.currentTermGrade} size={36} />
                </View>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={row.previousTermGrade} size={36} />
                </View>
              </View>
            ))
          ) : (
            <View style={styles.noDataContainer}>
              <MaterialIcons name="analytics" size={48} color={isDarkMode ? '#475569' : '#94A3B8'} />
              <Text style={styles.noDataText}>
                No performance data available for the selected filters
              </Text>
            </View>
          )}
          
          <View style={styles.avgRow}>
            <Text style={styles.avgText}>Avg Current: {avgCurrentGrade}</Text>
            <Text style={styles.avgText}>Avg Previous: {avgPreviousGrade}</Text>
          </View>
        </View>

        {/* Top & Struggling Students */}
        <View style={styles.card}>
          <Text style={styles.subheading}>Top Performers</Text>
          {getTopStudents(performanceData).length > 0 ? (
            getTopStudents(performanceData).map((s, idx) => (
              <View key={s.name + idx} style={styles.row}>
                <Text style={[styles.cell, { flex: 2 }]}>{s.name}</Text>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={s.currentTermGrade} size={32} />
                </View>
              </View>
            ))
          ) : (
            <Text style={[styles.listItem, { fontStyle: 'italic', paddingLeft: 0 }]}>
              No top performers found
            </Text>
          )}

          <Text style={[styles.subheading, { marginTop: 24 }]}>Students Needing Support</Text>
          {getStrugglingStudents(performanceData).length > 0 ? (
            getStrugglingStudents(performanceData).map((s, idx) => (
              <View key={s.name + idx} style={styles.row}>
                <Text style={[styles.cell, { flex: 2 }]}>{s.name}</Text>
                <View style={styles.gradeColumn}>
                  <GradeBadge grade={s.currentTermGrade} size={32} />
                </View>
              </View>
            ))
          ) : (
            <Text style={[styles.listItem, { fontStyle: 'italic', paddingLeft: 0 }]}>
              All students are meeting expectations
            </Text>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

export default AcademicPerformanceAnalytics;