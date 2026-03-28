import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, SafeAreaView, FlatList, TouchableOpacity, ActivityIndicator,
  ScrollView, TextInput, Dimensions, Image, Modal, Alert, Platform
} from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
import { Linking } from 'react-native';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import { FaWhatsapp, FaPhone, FaEnvelope } from "react-icons/fa6";
import { getCurrentUserSchoolId, filterBySchoolId } from '../../../utils/schoolFilter';

const { width: screenWidth } = Dimensions.get('window');
const cardMaxWidth = Math.min(screenWidth * 0.98, 600);
const classItemMinWidth = Math.max(80, Math.min(140, screenWidth * 0.22));
const pickerWidth = Math.max(90, Math.min(140, screenWidth * 0.32));
const badgeSize = Math.max(28, Math.min(38, screenWidth * 0.09));
const avatarSizeSmall = Math.max(32, Math.min(44, screenWidth * 0.11));
const avatarSizeLarge = Math.max(48, Math.min(70, screenWidth * 0.18));

const ClassesTab = () => {
  const [classes, setClasses] = useState([]);
  const [selectedClass, setSelectedClass] = useState(null);
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [studentDetails, setStudentDetails] = useState({
    attendance: [],
    scores: [], 
    reports: [], 
    fees: []
  });
  const [displayOption, setDisplayOption] = useState('progress');
  const [selectedTerm, setSelectedTerm] = useState('Term 1');
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [teacherClass, setTeacherClass] = useState(null);
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [attendanceDate, setAttendanceDate] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [attendanceRecords, setAttendanceRecords] = useState({});
  const [absentReasons, setAbsentReasons] = useState({});
  const [isMarkingAttendance, setIsMarkingAttendance] = useState(false);
  const [attendanceSession, setAttendanceSession] = useState('Morning');
  const [attendanceFilter, setAttendanceFilter] = useState('today');
  const [schoolTerms, setSchoolTerms] = useState([]);
  const [selectedSchoolTerm, setSelectedSchoolTerm] = useState(null);
  const [schoolId, setSchoolId] = useState(null);
  const { isDarkMode } = useTheme();

  // Add a collapsed state for the student list when a student is selected
  const [studentsCollapsed, setStudentsCollapsed] = useState(false);
  const [showStudentListModal, setShowStudentListModal] = useState(false);
  const [myClasses, setMyClasses] = useState([]);
  const [activeClassMode, setActiveClassMode] = useState('my'); // 'my' or 'all'

  
  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#181A20' : '#49AAAE',
      padding: 15,
    },

    // Class management card (main card at the top)
    header: {
      padding: 16,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#23262F' : '#e9ecef',
      elevation: 12,
      borderRadius: 16,
      margin: 12,
      marginBottom: 0,
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.25,
      shadowRadius: 16,
      width: '98%',
      maxWidth: cardMaxWidth,
      alignSelf: 'center',
    },
    title: {
      fontSize: 22,
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#212529',
      textAlign: 'center',
      fontFamily: 'sans-serif-medium',
    },
    subtitle: {
      fontSize: 14,
      color: isDarkMode ? '#FFF' : '#6c757d',
      textAlign: 'center',
      marginTop: 4,
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: isDarkMode ? 'rgba(24,26,32,0.7)' : 'rgba(255,255,255,0.7)',
    },
    section: {
      margin: Platform.OS === 'web' ? 20 : 12,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: Platform.OS === 'web' ? 24 : 18,
      elevation: 12,
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: Platform.OS === 'web' ? 12 : 8 },
      shadowOpacity: 0.25,
      shadowRadius: Platform.OS === 'web' ? 24 : 16,
      width: Platform.OS === 'web' ? '100%' : '98%',
      maxWidth: Platform.OS === 'web' ? 800 : cardMaxWidth,
      alignSelf: 'center',
      borderWidth: isDarkMode ? 1.5 : 1,
      borderColor: isDarkMode ? '#2196F3' : '#e9ecef',
      ...(Platform.OS === 'web' && {
        boxShadow: '0 8px 16px rgba(9,132,227,0.25)',
      }),
    },
    classHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: Platform.OS === 'web' ? 20 : 12,
      paddingHorizontal: Platform.OS === 'web' ? 8 : 0,
    },
    attendanceButtonsContainer: {
      flexDirection: 'row',
      gap: 8,
    },
    markAttendanceButton: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#0984e3',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      elevation: 2,
    },
    markAttendanceButtonText: {
      color: '#ffffff',
      marginLeft: 6,
      fontSize: 14,
      fontWeight: '500',
    },
    sectionTitle: {
      fontSize: 17,
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#343a40',
      marginBottom: 8,
    },
    horizontalList: {
      paddingVertical: 8,
    },
    // Small cards for available classes
    classItem: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#283046' : '#e9ecef',
      borderRadius: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginRight: 8,
      minWidth: classItemMinWidth,
      maxWidth: classItemMinWidth + 30,
      justifyContent: 'center',
      elevation: 1,
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 2,
    },
    selectedItem: {
      backgroundColor: '#0984e3',
      borderColor: '#0984e3',
      elevation: 4,
      shadowOpacity: 0.4,
    },
    teacherClassItem: {
      backgroundColor: '#0984e3',
      borderWidth: 1,
      borderColor: '#5a32a3',
    },
    classText: {
      marginLeft: 6,
      fontSize: 15,
      fontWeight: '500',
      color: isDarkMode ? '#FFF' : '#495057',
    },
    teacherClassText: {
      color: '#ffffff',
    },
    searchContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#181A20' : '#e3f2fd',
      borderRadius: 8, // reduced from 10
      paddingHorizontal: 10, // reduced from 16
      paddingVertical: 6, // reduced from 10
      marginBottom: 12, // reduced from 16
      borderWidth: 2,
      borderColor: isDarkMode ? '#0984e3' : '#0984e3',
      elevation: 2, // reduced from 3
      shadowColor: '#0984e3',
      shadowOffset: { width: 0, height: 1 }, // reduced
      shadowOpacity: 0.12, // reduced
      shadowRadius: 3, // reduced
      minHeight: 36, // ensure smaller height
      maxHeight: 40,
    },
    searchIcon: {
      marginRight: 6, // reduced from 10
      color: '#0984e3',
    },
    searchInput: {
      flex: 1,
      height: 32, // reduced from 40
      color: isDarkMode ? '#FFF' : '#212529',
      fontSize: 15, // reduced from 17
      fontWeight: '500',
      backgroundColor: 'transparent',
      paddingLeft: 0,
    },
    listContent: {
      paddingBottom: 8,
    },
    studentItem: {
      flexDirection: 'column', // changed from 'row'
      alignItems: 'flex-start', // changed from 'center'
      backgroundColor: isDarkMode ? '#23262F' : '#f1f3f5', // lighter in light mode
      borderRadius: 8,
      padding: 10, // reduced from 12
      marginBottom: 8,
      borderWidth: 2, // thicker border
      borderColor: isDarkMode ? '#343a40' : '#0984e3', // blue border in light mode
      elevation: 1,
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 2,
      minHeight: 38, // ensure compactness
      justifyContent: 'center',
    },
    selectedItem: {
      backgroundColor: '#0984e3', // strong blue
      borderColor: '#0984e3',
      elevation: 4,
      shadowOpacity: 0.4,
    },
    studentName: {
      fontSize: 15,
      fontWeight: '600', // bolder
      color: isDarkMode ? '#FFF' : '#212529',
    },
    studentAdmNo: {
      fontSize: 13,
      color: isDarkMode ? '#FFF' : '#6c757d',
      marginTop: 2,
    },
    detailsContainer: {
      flex: 1,
      backgroundColor: isDarkMode ? '#000000' : '#f8f9fa',
      paddingHorizontal: 12,
      width: '96%',
      alignSelf: 'center',
      borderRadius: 10,
    },
    studentHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 10,
      padding: 16,
      marginVertical: 12,
      elevation: 12,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.25,
      shadowRadius: 16,
    },
    studentHeaderInfo: {
      flex: 1,
      marginLeft: 12,
    },
    studentHeaderName: {
      fontSize: 18,
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#212529',
    },
    studentHeaderDetails: {
      fontSize: 14,
      color: isDarkMode ? '#FFF' : '#6c757d', // changed to white
      marginTop: 4,
    },
    tabsContainer: {
      flexDirection: 'row',
      backgroundColor: isDarkMode ? '#23262F' : '#e9ecef',
      borderRadius: 8,
      padding: 2,
      marginBottom: 12,
    },
    tabButton: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 6,
      alignItems: 'center',
    },
    activeTab: {
      backgroundColor: '#0984e3',
    },
    tabText: {
      fontSize: 14,
      fontWeight: '500',
      color: isDarkMode ? '#FFF' : '#6c757d', // changed to white
    },
    activeTabText: {
      color: '#ffffff',
    },
    pickerContainer: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 8,
      marginBottom: 12,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
    },
    picker: {
      height: 46,
      color: isDarkMode ? '#FFF' : '#212529',
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
    },
    card: {
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
      borderRadius: 10,
      padding: Platform.OS === 'web' ? 24 : 16,
      marginBottom: Platform.OS === 'web' ? 20 : 12,
      elevation: 12,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      width: Platform.OS === 'web' ? '100%' : '98%',
      maxWidth: Platform.OS === 'web' ? 800 : cardMaxWidth,
      alignSelf: 'center',
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: Platform.OS === 'web' ? 12 : 8 },
      shadowOpacity: 0.25,
      shadowRadius: Platform.OS === 'web' ? 24 : 16,
      ...(Platform.OS === 'web' && {
        boxShadow: '0 8px 16px rgba(9,132,227,0.25)',
      }),
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: Platform.OS === 'web' ? 20 : 12,
      paddingHorizontal: Platform.OS === 'web' ? 8 : 0,
    },
    cardTitle: {
      fontSize: Platform.OS === 'web' ? 18 : 16,
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#212529',
      marginLeft: 8,
    },
    attendanceTable: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      borderRadius: 8,
      overflow: 'hidden',
    },
    attendanceTableHeader: {
      flexDirection: 'row',
      backgroundColor: isDarkMode ? '#23262F' : '#f1f3f5',
      paddingVertical: 10,
    },
    attendanceTableHeaderText: {
      flex: 1,
      textAlign: 'center',
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#495057',
    },
    attendanceTableRow: {
      flexDirection: 'row',
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#23262F' : '#e9ecef',
      alignItems: 'center',
    },
    attendanceTableCell: {
      flex: 1,
      textAlign: 'center',
      color: isDarkMode ? '#FFF' : '#495057',
      fontSize: 14,
    },
    statusBadge: {
      flex: 1,
      paddingVertical: 4,
      borderRadius: 6,
      marginHorizontal: 4,
      alignItems: 'center',
    },
    statusText: {
      color: '#ffffff',
      fontWeight: '500',
      fontSize: 12,
    },
    table: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      borderRadius: 8,
      overflow: 'hidden',
      marginVertical: 8,
    },
    tableHeader: {
      flexDirection: 'row',
      backgroundColor: isDarkMode ? '#23262F' : '#f1f3f5',
      paddingVertical: 12,
      paddingHorizontal: 4,
    },
    tableHeaderText: {
      flex: 1,
      textAlign: 'center',
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#495057',
      fontSize: 14,
      paddingVertical: 4,
    },
    tableRow: {
      flexDirection: 'row',
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#23262F' : '#e9ecef',
      alignItems: 'center',
      paddingHorizontal: 4,
    },
    tableCell: {
      flex: 1,
      textAlign: 'left',
      color: isDarkMode ? '#FFF' : '#495057',
      fontSize: 14,
      paddingVertical: 4,
      marginHorizontal: 2,
    },
    gradeBadge: {
      width: Platform.OS === 'web' ? 32 : badgeSize,
      height: Platform.OS === 'web' ? 32 : badgeSize,
      borderRadius: Platform.OS === 'web' ? 16 : badgeSize / 2,
      justifyContent: 'center',
      alignItems: 'center',
      marginHorizontal: 'auto',
      elevation: 1,
    },
    gradeText: {
      color: '#ffffff',
      fontWeight: 'bold',
      fontSize: 13,
      textAlign: 'center',
      width: '100%',
    },
    reportItem: {
      backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
      borderRadius: 8,
      padding: Platform.OS === 'web' ? 20 : 12,
      marginBottom: Platform.OS === 'web' ? 16 : 8,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      elevation: 5,
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: Platform.OS === 'web' ? 8 : 5 },
      shadowOpacity: 0.18,
      shadowRadius: Platform.OS === 'web' ? 12 : 7,
      ...(Platform.OS === 'web' && {
        boxShadow: '0 4px 12px rgba(9,132,227,0.12)',
      }),
    },
    feeItem: {
      marginBottom: Platform.OS === 'web' ? 20 : 12,
      padding: Platform.OS === 'web' ? 16 : 0,
      borderRadius: Platform.OS === 'web' ? 8 : 0,
      backgroundColor: Platform.OS === 'web' ? (isDarkMode ? '#23262F' : '#f8f9fa') : 'transparent',
      ...(Platform.OS === 'web' && {
        boxShadow: '0 2px 8px rgba(9,132,227,0.08)',
      }),
    },
    noDataText: {
      textAlign: 'center',
      color: isDarkMode ? '#FFF' : '#6c757d', // changed to white
      fontStyle: 'italic',
      paddingVertical: 16,
    },
    sessionPickerContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#23262F' : '#e9ecef',
    },
    sessionLabel: {
      fontSize: 15,
      marginRight: 10,
      color: isDarkMode ? '#FFF' : '#495057',
      fontWeight: '500',
    },
    dateLabel: {
      fontSize: 15,
      marginRight: 10,
      color: isDarkMode ? '#FFF' : '#495057',
      fontWeight: '500',
    },
    modalContainer: {
      flex: 1,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: 16,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#23262F' : '#e9ecef',
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#212529',
    },
    datePickerContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#23262F' : '#e9ecef',
    },
    dateInput: {
      flex: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: 10,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      borderRadius: 6,
      backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
    },
    attendanceList: {
      flex: 1,
      padding: 12,
    },
    attendanceRecord: {
      marginBottom: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      borderRadius: 8,
      backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
      elevation: 5,
      shadowColor: isDarkMode ? '#0984e3' : '#037f8c',
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.18,
      shadowRadius: 7,
    },
    smallPicker: {
      width: pickerWidth,
      height: 30,
      fontSize: 12,
      color: isDarkMode ? '#FFF' : '#212529',
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
    },
    studentInfoContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 8,
    },
    studentInfoText: {
      marginLeft: 12,
    },
    attendanceOptions: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 8,
      gap: 4,
    },
    attendanceOption: {
      flex: 1,
      padding: 8,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    },
    selectedOption: {
      backgroundColor: '#0984e3',
      borderColor: '#0984e3',
    },
    selectedOptionAbsent: {
      backgroundColor: '#dc3545',
      borderColor: '#dc3545',
    },
    selectedOptionLate: {
      backgroundColor: '#ffc107',
      borderColor: '#ffc107',
    },
    selectedOptionExcused: {
      backgroundColor: '#0984e3',
      borderColor: '#0984e3',
    },
    optionText: {
      color: isDarkMode ? '#FFF' : '#495057',
      fontSize: 12,
      fontWeight: '500',
    },
    selectedOptionText: {
      color: '#ffffff',
    },
    reasonInput: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      borderRadius: 6,
      padding: 10,
      marginTop: 8,
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      color: isDarkMode ? '#FFF' : '#212529',
    },
    modalFooter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      padding: 12,
      borderTopWidth: 1,
      borderTopColor: isDarkMode ? '#23262F' : '#e9ecef',
      gap: 8,
    },
    cancelButton: {
      flex: 1,
      padding: 12,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#e9ecef',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    },
    cancelButtonText: {
      color: isDarkMode ? '#FFF' : '#495057',
      fontWeight: '500',
    },
    submitButton: {
      flex: 1,
      padding: 12,
      borderRadius: 6,
      backgroundColor: '#0984e3',
      alignItems: 'center',
      ...(Platform.OS === 'web' && {
        boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
      }),
    },
    submitButtonText: {
      color: '#ffffff',
      fontWeight: '500',
    },
    progressText: {
      color: isDarkMode ? '#FFF' : '#212529',
      fontSize: 12,
      marginLeft: 8,
    },
    studentAvatar: {
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: '#0984e3',
      overflow: 'hidden',
    },
    webStudentRow: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderBottomWidth: 1,
      borderBottomColor: '#e0e0e0',
      backgroundColor: '#fff',
    },
    webStudentRowSelected: {
      backgroundColor: '#e0f2fe',
      borderLeftWidth: 4,
      borderLeftColor: '#0984e3',
    },
  });

  useEffect(() => {
    // Fetch schoolId first, then fetch classes, teacher class, school terms, and myClasses
    const init = async () => {
      const id = await getCurrentUserSchoolId();
      setSchoolId(id);
      fetchClasses(id);
      fetchTeacherClass(id);
      fetchSchoolTerms();
      fetchMyClasses(id);
    };
    init();
  }, []);

  const fetchSchoolTerms = async () => {
    try {
      const { data, error } = await supabase
        .from('school_calendar')
        .select('id, term_name, academic_year, opening_date, closing_date, status')
        .eq('status', 'active')
        .order('opening_date', { ascending: false });

      if (error) throw error;

      setSchoolTerms(data || []);
      
      // Auto-select the current active term
      if (data && data.length > 0) {
        const currentDate = new Date();
        const activeTerm = data.find(term => {
          const openingDate = new Date(term.opening_date);
          const closingDate = new Date(term.closing_date);
          return currentDate >= openingDate && currentDate <= closingDate;
        });
        
        setSelectedSchoolTerm(activeTerm || data[0]);
      }
    } catch (error) {
      console.error('Error fetching school terms:', error);
    }
  };

  // Update fetchTeacherClass to accept schoolId and filter by it
  const fetchTeacherClass = async (schoolIdParam) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data, error } = await supabase
        .from('teachers')
        .select('class_teacher, school_id')
        .eq('tsc_number', user.user_metadata?.tsc_number)
        .maybeSingle();

      if (error) throw error;
      // Only set if teacher is in this school
      if (data && data.class_teacher && (!schoolIdParam || data.school_id === schoolIdParam)) {
        setTeacherClass(data.class_teacher);
        setSelectedClass(data.class_teacher);
        fetchStudentsByClass(data.class_teacher, schoolIdParam);
      }
    } catch (error) {
      console.error('Error fetching teacher class:', error);
    }
  };

  // Update fetchClasses to accept schoolId and filter by it
  const fetchClasses = async (schoolIdParam) => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('students')
        .select('class, school_id')
        .neq('class', null);

      if (error) throw error;

      // Use filterBySchoolId utility
      const filtered = schoolIdParam ? filterBySchoolId(data, schoolIdParam) : data;
      const uniqueClasses = [...new Set(filtered.map(item => item.class))];
      
      if (teacherClass) {
        const teacherClassIndex = uniqueClasses.indexOf(teacherClass);
        if (teacherClassIndex > -1) {
          uniqueClasses.splice(teacherClassIndex, 1);
          uniqueClasses.unshift(teacherClass);
        }
      }

      setClasses(uniqueClasses);
    } catch (error) {
      console.error('Error fetching classes:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch classes the current teacher is teaching from timetable table
  const fetchMyClasses = async (schoolIdParam) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      // Get teacher id
      const { data: teacher, error: teacherError } = await supabase
        .from('teachers')
        .select('id')
        .eq('tsc_number', user.user_metadata?.tsc_number)
        .single();
      if (teacherError || !teacher) return;

      // Get classes from timetable for this teacher
      const { data: timetable, error: timetableError } = await supabase
        .from('timetable')
        .select('class_name, school_id')
        .eq('teacher_id', teacher.id);

      if (timetableError) return;

      // Filter by school
      const filtered = schoolIdParam ? timetable.filter(item => item.school_id === schoolIdParam) : timetable;
      // Unique class names
      const uniqueClasses = [...new Set(filtered.map(item => item.class_name).filter(Boolean))];
      setMyClasses(uniqueClasses);
    } catch (error) {
      // ignore
    }
  };

  // Remove fetchStudentDetails from fetchStudentsByClass
  const fetchStudentsByClass = async (className, schoolIdParam) => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('students')
        .select('*')
        .eq('class', className);

      if (error) throw error;

      const filtered = schoolIdParam || schoolId ? filterBySchoolId(data, schoolIdParam || schoolId) : data;
      // Use first student, not random
      setStudents(filtered);

      const initialRecords = {};
      const initialReasons = {};
      filtered.forEach(student => {
        initialRecords[student.adm_no] = 'present';
        initialReasons[student.adm_no] = '';
      });
      setAttendanceRecords(initialRecords);
      setAbsentReasons(initialReasons);

      if (filtered.length > 0) {
        setSelectedStudent(filtered[0]);
        // REMOVE: fetchStudentDetails(filtered[0].adm_no);
      } else {
        setSelectedStudent(null);
      }
    } catch (error) {
      console.error('Error fetching students:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // Add useEffect to fetch student details when selectedStudent changes
  React.useEffect(() => {
    if (selectedStudent && selectedStudent.adm_no) {
      fetchStudentDetails(selectedStudent.adm_no);
    }
  }, [selectedStudent, selectedTerm, attendanceFilter, selectedSchoolTerm]);

  const fetchStudentDetails = async (admNo) => {
    setIsLoading(true);
    try {
      const now = new Date();
      let startDate = new Date();
      let endDate = new Date();

      // Use school term dates if available, otherwise use filter dates
      if (selectedSchoolTerm && attendanceFilter === 'term') {
        startDate = new Date(selectedSchoolTerm.opening_date);
        endDate = new Date(selectedSchoolTerm.closing_date);
      } else {
        switch (attendanceFilter) {
          case 'week':
            startDate.setDate(now.getDate() - 7);
            break;
          case 'month':
            startDate.setMonth(now.getMonth() - 1);
            break;
          case 'threeMonths':
            startDate.setMonth(now.getMonth() - 3);
            break;
          default:
            startDate = now;
            endDate = now;
        }
      }

      const startDateStr = startDate.toISOString().split('T')[0];
      const endDateStr = endDate.toISOString().split('T')[0];

      // Attendance
      let attendanceData = [];
      {
        const { data: attendanceDataRaw, error } = await supabase
          .from('attendance')
          .select('*')
          .eq('adm_no', admNo)
          .gte('date', startDateStr)
          .lte('date', endDateStr)
          .order('date', { ascending: false });
        if (error) {
          console.error('Attendance fetch error:', error);
        }
        attendanceData = attendanceDataRaw || [];
      }

      // Grades (use grades table, join subject)
      let gradesData = [];
      {
        const { data: gradesDataRaw, error: gradesError } = await supabase
          .from('grades')
          .select(`
            *,
            subjects:subject_id (subject_name)
          `)
          .eq('adm_no', admNo)
          .eq('term', selectedTerm);
        if (gradesError) {
          console.error('Grades fetch error:', gradesError);
        }
        gradesData = gradesDataRaw || [];
      }

      // Reports
      let reportsData = [];
      {
        const { data: reportsDataRaw, error } = await supabase
          .from('reports')
          .select('*')
          .eq('adm_no', admNo)
          .eq('period', selectedTerm);
        if (error) {
          console.error('Reports fetch error:', error);
        }
        reportsData = reportsDataRaw || [];
      }

      // Fees (use fees table, adm_no as PK)
      let feesData = [];
      if (teacherClass === selectedClass) {
        const { data: feesRaw, error } = await supabase
          .from('fees')
          .select('*')
          .eq('adm_no', admNo);
        if (error) {
          console.error('Fees fetch error:', error);
        }
        feesData = feesRaw || [];
      }

      // Emergency contacts
      const emergencyContacts = await fetchEmergencyContacts(admNo);

      setStudentDetails({
        attendance: attendanceData,
        scores: gradesData,
        reports: reportsData,
        fees: feesData,
        emergency_contacts: emergencyContacts
      });
    } catch (error) {
      console.error('Error fetching student details:', error);
      setStudentDetails({
        attendance: [],
        scores: [],
        reports: [],
        fees: [],
        emergency_contacts: []
      });
    } finally {
      setIsLoading(false);
    }
  };

  const getGrade = (score) => {
    if (score >= 80) return 'A';
    if (score >= 75) return 'A-';
    if (score >= 70) return 'B+';
    if (score >= 65) return 'B';
    if (score >= 60) return 'B-';
    if (score >= 55) return 'C+';
    if (score >= 50) return 'C';
    if (score >= 45) return 'C-';
    if (score >= 40) return 'D+';
    if (score >= 35) return 'D';
    if (score >= 30) return 'D-';
    return 'E';
  };

  const getGradeColor = (grade) => {
    switch (grade) {
      case 'A': return '#4CAF50';
      case 'A-': return '#8BC34A';
      case 'B+': return '#CDDC39';
      case 'B': return '#FFEB3B';
      case 'B-': return '#FFC107';
      case 'C+': return '#FF9800';
      case 'C': return '#FF5722';
      case 'C-': return '#F44336';
      case 'D+': return '#E91E63';
      case 'D': return '#9C27B0';
      case 'D-': return '#673AB7';
      default: return '#607D8B';
    }
  };

  const renderAvatar = (student, size = avatarSizeSmall) => {
    // Always show a neutral empty person icon, no blue background
    return (
      <View style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: 'transparent',
        borderWidth: 1,
        borderColor: '#ccc'
      }}>
        <MaterialIcons name="person" size={size * 0.7} color="#bbb" />
      </View>
    );
  };

  const handleDateChange = (event, selectedDate) => {
    setShowDatePicker(false);
    if (selectedDate && selectedSchoolTerm) {
      const openingDate = new Date(selectedSchoolTerm.opening_date);
      const closingDate = new Date(selectedSchoolTerm.closing_date);
      
      // Validate that the selected date is within the school term
      if (selectedDate < openingDate || selectedDate > closingDate) {
        Alert.alert(
          'Invalid Date',
          `Please select a date between ${openingDate.toLocaleDateString()} and ${closingDate.toLocaleDateString()} for ${selectedSchoolTerm.term_name}.`
        );
        return;
      }
      
      setAttendanceDate(selectedDate);
    } else if (selectedDate) {
      setAttendanceDate(selectedDate);
    }
  };

  const handleAttendanceChange = (admNo, status) => {
    setAttendanceRecords(prev => ({
      ...prev,
      [admNo]: status
    }));
  };

  const handleReasonChange = (admNo, reason) => {
    setAbsentReasons(prev => ({
      ...prev,
      [admNo]: reason
    }));
  };

  const submitAttendance = async () => {
    setIsMarkingAttendance(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('User not authenticated');

      // Additional validation for future dates
      const today = new Date();
      today.setHours(23, 59, 59, 999); // Set to end of today

      // FIX: Use attendanceDate directly (it's a Date object)
      if (attendanceDate > today) {
        Alert.alert(
          'Invalid Date', 
          'Attendance cannot be marked for future dates.'
        );
        return;
      }

      // Check if the attendance date falls within the selected school term
      if (selectedSchoolTerm) {
        const openingDate = new Date(selectedSchoolTerm.opening_date);
        const closingDate = new Date(selectedSchoolTerm.closing_date);

        if (attendanceDate < openingDate || attendanceDate > closingDate) {
          Alert.alert(
            'Invalid Date', 
            `Attendance can only be marked between ${openingDate.toLocaleDateString()} and ${closingDate.toLocaleDateString()} for ${selectedSchoolTerm.term_name}.`
          );
          return;
        }
      }
  
      const dateStr = attendanceDate.toISOString().split('T')[0];
      const month = attendanceDate.toLocaleString('default', { month: 'long' });
      const year = attendanceDate.getFullYear();
      
      // Check for existing attendance for each student
      const attendanceChecks = await Promise.all(
        students.map(async student => {
          const { data, error } = await supabase
            .from('attendance')
            .select('*')
            .eq('adm_no', student.adm_no)
            .eq('date', dateStr)
            .eq('session', attendanceSession);
          
          if (error) throw error;
          return data && data.length > 0;
        })
      );
      
      if (attendanceChecks.some(check => check)) {
        throw new Error('Attendance already marked for this session on selected date');
      }
  
      const recordsToInsert = students.map(student => ({
        adm_no: student.adm_no,
        date: dateStr,
        status: attendanceRecords[student.adm_no],
        reason: attendanceRecords[student.adm_no] === 'absent' ? absentReasons[student.adm_no] : null,
        month,
        year,
        term: selectedSchoolTerm ? selectedSchoolTerm.term_name : selectedTerm,
        school_calendar_id: selectedSchoolTerm ? selectedSchoolTerm.id : null,
        teacher_tsc_number: user.user_metadata?.tsc_number,
        attendance: attendanceRecords[student.adm_no] === 'present' ? 1 : 0,
        total_days: 1,
        session: attendanceSession,
        notes: '',
        modified_at: new Date().toISOString()
      }));
  
      const { error } = await supabase
        .from('attendance')
        .insert(recordsToInsert);
  
      if (error) throw error;
  
      Alert.alert('Success', 'Attendance marked successfully');
      setShowAttendanceModal(false);
      if (selectedStudent) {
        fetchStudentDetails(selectedStudent.adm_no);
      }
    } catch (error) {
      console.error('Error submitting attendance:', error);
      Alert.alert('Error', error.message || 'Failed to mark attendance');
    } finally {
      setIsMarkingAttendance(false);
    }
  };

  const downloadAttendanceSheet = async () => {
    try {
      if (!selectedClass || students.length === 0) {
        Alert.alert('Error', 'No students data available to download');
        return;
      }

      const dateStr = attendanceDate.toISOString().split('T')[0];
      const formattedDate = attendanceDate.toLocaleDateString();
      
      let csvContent = 'Admission No,Name,Status,Date,Class,Session\n';
      
      students.forEach(student => {
        const status = attendanceRecords[student.adm_no] === 'late' ? 'present' : 
                       attendanceRecords[student.adm_no] === 'excused' ? 'absent' : 
                       attendanceRecords[student.adm_no];
        csvContent += `${student.adm_no},${student.name},${status},${formattedDate},${selectedClass},${attendanceSession}\n`;
      });

      const fileUri = FileSystem.documentDirectory + `attendance_${selectedClass}_${dateStr}.csv`;
      await FileSystem.writeAsStringAsync(fileUri, csvContent, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      await Sharing.shareAsync(fileUri, {
        mimeType: 'text/csv',
        dialogTitle: `Attendance Sheet - ${selectedClass} - ${formattedDate}`,
        UTI: 'public.comma-separated-values-text',
      });
    } catch (error) {
      console.error('Error downloading attendance sheet:', error);
      Alert.alert('Error', 'Failed to download attendance sheet');
    }
  };

  const renderClassItem = ({ item }) => (
    <TouchableOpacity
      style={[
        styles.classItem,
        selectedClass === item && styles.selectedItem,
        teacherClass === item && styles.teacherClassItem
      ]}
      onPress={() => {
        setSelectedClass(item);
        fetchStudentsByClass(item);
        // REMOVE: setSelectedStudent(null);
      }}
    >
      <MaterialCommunityIcons 
        name={selectedClass === item ? 'account-group' : 'account-group-outline'} 
        size={24} 
        color={
          selectedClass === item || teacherClass === item
            ? '#fff'
            : '#0984e3'
        }
      />
      <Text style={[
        styles.classText,
        teacherClass === item && styles.teacherClassText
      ]}>
        {item}
      </Text>
    </TouchableOpacity>
  );

  const renderAttendanceSection = () => {
    // Summary for last month and term
    let summary = null;
    if ((attendanceFilter === 'month' || attendanceFilter === 'term') && studentDetails.attendance.length > 0) {
      const counts = { present: 0, absent: 0, late: 0, excused: 0 };
      studentDetails.attendance.forEach(att => {
        if (counts[att.status] !== undefined) counts[att.status]++;
      });
      summary = (
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginVertical: 12 }}>
          <View style={{ alignItems: 'center' }}>
            <Text style={{ color: '#4CAF50', fontWeight: 'bold' }}>Present</Text>
            <Text style={{ fontSize: 18, fontWeight: 'bold' }}>{counts.present}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Text style={{ color: '#F44336', fontWeight: 'bold' }}>Absent</Text>
            <Text style={{ fontSize: 18, fontWeight: 'bold' }}>{counts.absent}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Text style={{ color: '#FFC107', fontWeight: 'bold' }}>Late</Text>
            <Text style={{ fontSize: 18, fontWeight: 'bold' }}>{counts.late}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Text style={{ color: '#0984e3', fontWeight: 'bold' }}>Excused</Text>
            <Text style={{ fontSize: 18, fontWeight: 'bold' }}>{counts.excused}</Text>
          </View>
        </View>
      );
    }
    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <MaterialIcons name="calendar-today" size={20} color="#0984e3" />
          <Text style={styles.cardTitle}>Attendance</Text>
          <Picker
            selectedValue={attendanceFilter}
            style={styles.smallPicker}
            onValueChange={(itemValue) => {
              setAttendanceFilter(itemValue);
              if (selectedStudent?.adm_no) fetchStudentDetails(selectedStudent.adm_no);
            }}
            dropdownIconColor="#0984e3"
          >
            <Picker.Item label="Today" value="today" />
            <Picker.Item label="This Week" value="thisWeek" />
            <Picker.Item label="Last Week" value="lastWeek" />
            <Picker.Item label="Last Month" value="month" />
            {selectedSchoolTerm && (
              <Picker.Item 
                label={`${selectedSchoolTerm.term_name} (Full Term)`} 
                value="term" 
              />
            )}
          </Picker>
        </View>
        {(attendanceFilter === 'month' || attendanceFilter === 'term') && summary}
        {(attendanceFilter !== 'month' && attendanceFilter !== 'term') && studentDetails.attendance.length > 0 ? (
          <View style={styles.attendanceTable}>
            <View style={styles.attendanceTableHeader}>
              <Text style={styles.attendanceTableHeaderText}>Date</Text>
              <Text style={styles.attendanceTableHeaderText}>Session</Text>
              <Text style={styles.attendanceTableHeaderText}>Status</Text>
            </View>
            {studentDetails.attendance.map((att, index) => (
              <View key={index} style={styles.attendanceTableRow}>
                <Text style={styles.attendanceTableCell}>
                  {new Date(att.date).toLocaleDateString()}
                </Text>
                <Text style={styles.attendanceTableCell}>{att.session}</Text>
                <View style={[
                  styles.statusBadge,
                  { 
                    backgroundColor: 
                      att.status === 'present' ? '#4CAF50' : 
                      att.status === 'absent' ? '#F44336' :
                      att.status === 'late' ? '#FFC107' : '#9C27B0'
                  }
                ]}>
                  <Text style={styles.statusText}>{att.status}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : (attendanceFilter !== 'month' && attendanceFilter !== 'term') ? (
          <Text style={styles.noDataText}>No attendance records found</Text>
        ) : null}
        {(attendanceFilter === 'month' || attendanceFilter === 'term') && !summary && (
          <Text style={styles.noDataText}>No attendance records found</Text>
        )}
      </View>
    );
  };

  const renderAcademicPerformance = () => (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <MaterialIcons name="assessment" size={20} color="#0984e3" />
        <Text style={styles.cardTitle}>Academic Performance</Text>
      </View>
      {studentDetails.scores && studentDetails.scores.length > 0 ? (
        <View style={styles.table}>
          <View style={styles.tableHeader}>
            <Text style={styles.tableHeaderText}>Subject</Text>
            <Text style={styles.tableHeaderText}>Grade</Text>
          </View>
          {studentDetails.scores.map((grade, index) => (
            <View key={index} style={styles.tableRow}>
              <Text style={styles.tableCell}>{grade.subjects?.subject_name || ''}</Text>
              <View style={[
                styles.gradeBadge,
                { backgroundColor: getGradeColor(grade.grade) }
              ]}>
                <Text style={styles.gradeText}>{grade.grade}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.noDataText}>No academic records found</Text>
      )}
    </View>
  );

  const renderReportsSection = () => (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <MaterialIcons 
          name="description" 
          size={20} 
          color={isDarkMode ? '#64b5f6' : '#0984e3'}
        />
        <Text style={[styles.cardTitle, { color: isDarkMode ? '#FFFFFF' : '#000000' }]}>
          Reports
        </Text>
      </View>
      {studentDetails.reports && studentDetails.reports.length > 0 ? (
        studentDetails.reports.map((report, index) => (
          <View key={index} style={styles.reportItem}>
            <Text style={[styles.reportType, { color: isDarkMode ? '#FFFFFF' : '#000000' }]}>
              {report.report_type}
            </Text>
            <Text style={[styles.reportContent, { color: isDarkMode ? '#E0E0E0' : '#333333' }]}>
              {report.content}
            </Text>
            <Text style={[styles.reportPeriod, { color: isDarkMode ? '#BDBDBD' : '#666666' }]}>
              Term: {report.period}
            </Text>
            <Text style={[styles.reportDate, { color: isDarkMode ? '#9E9E9E' : '#888888' }]}>
              {report.created_at ? new Date(report.created_at).toLocaleDateString() : ''}
            </Text>
          </View>
        ))
      ) : (
        <Text style={[styles.noDataText, { color: isDarkMode ? '#BDBDBD' : '#666666' }]}>
          No reports found
        </Text>
      )}
    </View>
  );

  // Helper to wrap content for scrollability on web
  const MainContent = (
    <>
      <View style={styles.header}>
        <Text style={styles.title}>Class Management</Text>
        {teacherClass && (
          <Text style={styles.subtitle}>Class Teacher: {teacherClass}</Text>
        )}
      </View>
      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#5D3FD3" />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: 8, marginBottom: 8, gap: 8 }}>
          <TouchableOpacity
            style={{
              backgroundColor: activeClassMode === 'my' ? '#0984e3' : (isDarkMode ? '#23262F' : '#e9ecef'),
              borderRadius: 8,
              paddingHorizontal: 16,
              paddingVertical: 6,
              marginRight: 8,
              borderWidth: 1,
              borderColor: '#0984e3',
            }}
            onPress={() => {
              setActiveClassMode('my');
              setClasses(myClasses);
              if (myClasses.length > 0) {
                setSelectedClass(myClasses[0]);
                fetchStudentsByClass(myClasses[0]);
              }
            }}
          >
            <Text style={{ color: activeClassMode === 'my' ? '#fff' : '#0984e3', fontWeight: 'bold' }}>My Classes</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{
              backgroundColor: activeClassMode === 'all' ? '#0984e3' : (isDarkMode ? '#23262F' : '#e9ecef'),
              borderRadius: 8,
              paddingHorizontal: 16,
              paddingVertical: 6,
              borderWidth: 1,
              borderColor: '#0984e3',
            }}
            onPress={() => {
              setActiveClassMode('all');
              fetchClasses(schoolId);
            }}
          >
            <Text style={{ color: activeClassMode === 'all' ? '#fff' : '#0984e3', fontWeight: 'bold' }}>All Classes</Text>
          </TouchableOpacity>
        </View>
      )}

      {selectedClass && (
        Platform.OS === 'web' ? (
          <View style={{ flexDirection: 'row', gap: 16, padding: 16, alignItems: 'flex-start' }}>
            {/* LEFT: class picker + student list */}
            <View style={{ width: 260, flexShrink: 0, backgroundColor: '#fff', borderRadius: 12, 
                           borderWidth: 1, borderColor: '#e0e0e0', overflow: 'hidden' }}>
              {/* class picker header + Mark Attendance button */}
              <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, borderBottomWidth: 1, borderBottomColor: '#e0e0e0' }}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Picker
                    selectedValue={selectedClass}
                    style={{ height: 32, color: '#212529' }}
                    onValueChange={(itemValue) => {
                      setSelectedClass(itemValue);
                      fetchStudentsByClass(itemValue);
                    }}
                    dropdownIconColor="#0984e3"
                  >
                    {classes.map((item) => (
                      <Picker.Item
                        key={item}
                        label={`Grade ${item}`}
                        value={item}
                        color={teacherClass === item ? '#0984e3' : undefined}
                      />
                    ))}
                  </Picker>
                </View>
                {teacherClass === selectedClass && (
                  <TouchableOpacity
                    style={[styles.markAttendanceButton, { height: 32, paddingVertical: 4 }]}
                    onPress={() => setShowAttendanceModal(true)}
                  >
                    <MaterialIcons name="event-available" size={16} color="#fff" />
                    <Text style={[styles.markAttendanceButtonText, { fontSize: 12 }]}>Mark</Text>
                  </TouchableOpacity>
                )}
              </View>
              {/* search bar */}
              <View style={styles.searchContainer}>
                <MaterialIcons name="search" size={20} color="#0984e3" style={styles.searchIcon} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Name/AdmNo"
                  placeholderTextColor="#888"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
              </View>
              {/* FULL student list — always visible, no collapse */}
              <ScrollView style={{ maxHeight: 480 }}>
                {students.filter(student =>
                  student.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                  student.adm_no.toLowerCase().includes(searchQuery.toLowerCase())
                ).map(student => (
                  <TouchableOpacity key={student.adm_no}
                    style={[styles.webStudentRow, selectedStudent?.adm_no === student.adm_no && styles.webStudentRowSelected]}
                    onPress={() => setSelectedStudent(student)}
                  >
                    <Text style={styles.studentName}>{student.name}</Text>
                    <Text style={styles.studentAdmNo}>{student.adm_no}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
            {/* RIGHT: student details */}
            <View style={{ flex: 1, minWidth: 0 }}>
              {selectedStudent && (
                <ScrollView style={styles.detailsContainer}>
                  <View style={styles.studentHeader}>
                    {renderAvatar(selectedStudent, avatarSizeLarge)}
                    <View style={styles.studentHeaderInfo}>
                      <Text style={styles.studentHeaderName}>{selectedStudent.name}</Text>
                      <Text style={styles.studentHeaderDetails}>
                        {selectedStudent.adm_no} • {selectedClass}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.tabsContainer}>
                    <TouchableOpacity
                      style={[
                        styles.tabButton,
                        displayOption === 'progress' && styles.activeTab
                      ]}
                      onPress={() => setDisplayOption('progress')}
                    >
                      <Text style={[
                        styles.tabText,
                        displayOption === 'progress' && styles.activeTabText
                      ]}>
                        Progress
                      </Text>
                    </TouchableOpacity>
                    {teacherClass === selectedClass && (
                      <TouchableOpacity
                        style={[
                          styles.tabButton,
                          displayOption === 'fees' && styles.activeTab
                        ]}
                        onPress={() => setDisplayOption('fees')}
                      >
                        <Text style={[
                          styles.tabText,
                          displayOption === 'fees' && styles.activeTabText
                        ]}>
                          Fees
                        </Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={[
                        styles.tabButton,
                        displayOption === 'contacts' && styles.activeTab
                      ]}
                      onPress={() => setDisplayOption('contacts')}
                    >
                      <Text style={[
                        styles.tabText,
                        displayOption === 'contacts' && styles.activeTabText
                      ]}>
                        Emergency Contacts
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {displayOption === 'progress' && (
                    <>
                      <View style={{ flexDirection: 'row', alignItems: 'center', 
                                     padding: 10, backgroundColor: '#fff', borderRadius: 8, marginBottom: 12 }}>
                        <Text style={{ fontSize: 13, fontWeight: '500', color: '#495057', marginRight: 10 }}>Term:</Text>
                        <View style={{ maxWidth: 200, flex: 1, borderRadius: 6, borderWidth: 1, borderColor: '#ccc', overflow: 'hidden' }}>
                          <Picker
                            selectedValue={selectedTerm}
                            style={{ height: 32, color: '#212529' }}
                            onValueChange={(itemValue) => {
                              setSelectedTerm(itemValue);
                              if (selectedStudent?.adm_no) fetchStudentDetails(selectedStudent.adm_no);
                            }}
                            dropdownIconColor="#0984e3"
                          >
                            <Picker.Item label="Term 1" value="Term 1" />
                            <Picker.Item label="Term 2" value="Term 2" />
                            <Picker.Item label="Term 3" value="Term 3" />
                          </Picker>
                        </View>
                      </View>

                      {renderAttendanceSection()}
                      {renderAcademicPerformance()}
                      {renderReportsSection()}
                    </>
                  )}

                  {displayOption === 'fees' && teacherClass === selectedClass && (
                    <View style={styles.card}>
                      <View style={styles.cardHeader}>
                        <MaterialIcons name="attach-money" size={20} color="#0984e3" />
                        <Text style={styles.cardTitle}>Fees Information</Text>
                      </View>
                      {studentDetails.fees.length > 0 ? (
                        studentDetails.fees.map((fee, index) => (
                          <View key={index} style={styles.feeItem}>
                            <View style={styles.feeInfo}>
                              <Text style={styles.feeLabel}>Total Fees:</Text>
                              <Text style={styles.feeAmount}>${fee.total_fees}</Text>
                            </View>
                            <View style={styles.feeInfo}>
                              <Text style={styles.feeLabel}>Paid:</Text>
                              <Text style={styles.feeAmount}>${fee.paid_fees}</Text>
                            </View>
                            <View style={styles.feeInfo}>
                              <Text style={styles.feeLabel}>Balance:</Text>
                              <Text style={[
                                styles.feeAmount,
                                { color: fee.total_fees - fee.paid_fees > 0 ? '#E53935' : '#4CAF50' }
                              ]}>
                                ${fee.total_fees - fee.paid_fees}
                              </Text>
                            </View>
                            <View style={styles.progressContainer}>
                              <View style={styles.progressBar}>
                                <View style={[
                                  styles.progressFill,
                                  { 
                                    width: `${(fee.paid_fees / fee.total_fees) * 100}%`,
                                    backgroundColor: fee.paid_fees / fee.total_fees >= 1 ? '#4CAF50' : '#5D3FD3'
                                  }
                                ]} />
                              </View>
                              <Text style={styles.progressText}>
                                {Math.round((fee.paid_fees / fee.total_fees) * 100)}% paid
                              </Text>
                            </View>
                          </View>
                        ))
                      ) : (
                        <Text style={styles.noDataText}>No fees records found</Text>
                      )}
                    </View>
                  )}

                  {displayOption === 'contacts' && (
                    <View style={styles.card}>
                      <View style={styles.cardHeader}>
                        <MaterialIcons name="contacts" size={20} color="#0984e3" />
                        <Text style={styles.cardTitle}>Emergency Contacts</Text>
                      </View>
                      {studentDetails.emergency_contacts && studentDetails.emergency_contacts.length > 0 ? (
                        studentDetails.emergency_contacts.map((contact, index) => (
                          <View
                            key={contact.id}
                            style={{
                              marginBottom: 12,
                              padding: 10,
                              borderRadius: 8,
                              backgroundColor: isDarkMode ? '#23262F' : '#f4f6fa'
                            }}
                          >
                            <Text style={{ fontWeight: 'bold', fontSize: 16, color: isDarkMode ? '#FFF' : '#333' }}>
                              {contact.full_name} ({contact.relationship}) {contact.is_primary ? '⭐' : ''}
                            </Text>
                            <Text style={{ color: '#0984e3', marginTop: 2 }}>{contact.phone_number}</Text>
                            {contact.alternate_phone_number && (
                              <Text style={{ color: '#888' }}>Alt: {contact.alternate_phone_number}</Text>
                            )}
                            {contact.email && (
                              <Text style={{ color: '#888' }}>{contact.email}</Text>
                            )}
                            {/* Actions */}
                            <View style={{ flexDirection: 'row', marginTop: 8, gap: 16 }}>
                              {/* Copy phone number */}
                              <TouchableOpacity
                                onPress={() => {
                                  Clipboard.setStringAsync(contact.phone_number);
                                  Alert.alert('Copied', 'Phone number copied to clipboard');
                                }}
                                style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}
                              >
                                <MaterialIcons name="content-copy" size={18} color="#0984e3" />
                                <Text style={{ color: '#0984e3', marginLeft: 4 }}>Copy</Text>
                              </TouchableOpacity>
                              {/* Call */}
                              <TouchableOpacity
                                onPress={() => Linking.openURL(`tel:${contact.phone_number.replace(/\s/g, '')}`)}
                                style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}
                              >
                                <MaterialIcons name="call" size={18} color="#0984e3" />
                                <Text style={{ color: '#0984e3', marginLeft: 4 }}>Call</Text>
                              </TouchableOpacity>
                              {/* WhatsApp */}
                              <TouchableOpacity
                                onPress={() => Linking.openURL(`https://wa.me/${contact.phone_number.replace(/\D/g, '')}`)}
                                style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}
                              >
                                <MaterialCommunityIcons name="whatsapp" size={18} color="#25D366" />
                                <Text style={{ color: '#25D366', marginLeft: 4 }}>WhatsApp</Text>
                              </TouchableOpacity>
                              {/* Email */}
                              {contact.email ? (
                                <TouchableOpacity
                                  onPress={() => Linking.openURL(`mailto:${contact.email}`)}
                                  style={{ flexDirection: 'row', alignItems: 'center' }}
                                >
                                  <MaterialIcons name="email" size={18} color="#0984e3" />
                                  <Text style={{ color: '#0984e3', marginLeft: 4 }}>Email</Text>
                                </TouchableOpacity>
                              ) : null}
                            </View>
                          </View>
                        ))
                      ) : (
                        <Text style={styles.noDataText}>No emergency contacts found</Text>
                      )}
                    </View>
                  )}
                </ScrollView>
              )}
            </View>
          </View>
        ) : (
          // existing mobile layout unchanged
          <View style={styles.section}>
            <View className="classHeader" style={styles.classHeader}>
              {/* Dropdown for class/grade selection */}
              <View style={{ flex: 1, marginRight: 8, marginBottom: 16 }}>
                <Picker
                  selectedValue={selectedClass}
                  style={styles.picker}
                  onValueChange={(itemValue) => {
                    setSelectedClass(itemValue);
                    fetchStudentsByClass(itemValue);
                  }}
                  dropdownIconColor="#0984e3"
                >
                  {classes.map((item) => (
                    <Picker.Item
                      key={item}
                      label={`Grade ${item}`}
                      value={item}
                      color={teacherClass === item ? '#0984e3' : undefined}
                    />
                  ))}
                </Picker>
              </View>
              {teacherClass === selectedClass && (
                <View style={styles.attendanceButtonsContainer}>
                  <TouchableOpacity
                    style={[styles.markAttendanceButton, { marginRight: 8 }]}
                    onPress={() => setShowAttendanceModal(true)}
                  >
                    <MaterialIcons name="event-available" size={20} color="#fff" />
                    <Text style={styles.markAttendanceButtonText}>Mark Attendance</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
            <View style={styles.searchContainer}>
              <MaterialIcons name="search" size={20} color="#0984e3" style={styles.searchIcon} />
              <TextInput
                style={styles.searchInput}
                placeholder="Name/AdmNo"
                placeholderTextColor="#888"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
            </View>
            {/* Collapse all except selected student when a student is selected */}
            <FlatList
              style={{ maxHeight: 220 }}
              data={students.filter(student =>
                student.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                student.adm_no.toLowerCase().includes(searchQuery.toLowerCase())
              )}
              keyExtractor={(item) => item.adm_no}
              renderItem={({ item }) => {
                // If a student is selected, only show the selected student fully, others collapsed
                const isSelected = selectedStudent?.adm_no === item.adm_no;
                const isCollapsed = !!selectedStudent && !isSelected;
                return (
                  <TouchableOpacity
                    style={[
                      styles.studentItem,
                      isSelected && styles.selectedItem,
                      isCollapsed && {
                        height: 0,
                        opacity: 0,
                        marginBottom: 0,
                        paddingVertical: 0,
                        paddingHorizontal: 0,
                        borderWidth: 0,
                        overflow: 'hidden'
                      }
                    ]}
                    onPress={() => setSelectedStudent(item)}
                    disabled={isSelected}
                  >
                    <Text style={styles.studentName}>{item.name}</Text>
                    <Text style={[
                      styles.studentAdmNo,
                      isSelected && { color: '#fff' }
                    ]}>
                      {item.adm_no}
                    </Text>
                  </TouchableOpacity>
                );
              }}
              contentContainerStyle={styles.listContent}
            />
            {/* Button to open modal with all students */}
            {selectedStudent && (
              <TouchableOpacity
                style={{
                  alignSelf: 'center',
                  marginTop: 4,
                  marginBottom: 8,
                  paddingVertical: 4,
                  paddingHorizontal: 16,
                  borderRadius: 16,
                  backgroundColor: isDarkMode ? '#23262F' : '#e0f2fe',
                  borderWidth: 1,
                  borderColor: isDarkMode ? '#0984e3' : '#037f8c'
                }}
                onPress={() => setShowStudentListModal(true)}
              >
                <Text style={{
                  color: isDarkMode ? '#0984e3' : '#037f8c',
                  fontWeight: 'bold',
                  fontSize: 14
                }}>
                  Show All Students
                </Text>
              </TouchableOpacity>
            )}
            {/* Modal for all students */}
            <Modal
              visible={showStudentListModal}
              animationType="slide"
              transparent={false}
              onRequestClose={() => setShowStudentListModal(false)}
            >
              <SafeAreaView style={styles.modalContainer}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>All Students</Text>
                  <TouchableOpacity onPress={() => setShowStudentListModal(false)}>
                    <MaterialIcons name="close" size={24} color="#0984e3" />
                  </TouchableOpacity>
                </View>
                <View style={styles.searchContainer}>
                  <MaterialIcons name="search" size={20} color="#0984e3" style={styles.searchIcon} />
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Name/AdmNo"
                    placeholderTextColor="#888"
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                  />
                </View>
                <ScrollView style={{ flex: 1 }}>
                  {students.filter(student =>
                    student.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    student.adm_no.toLowerCase().includes(searchQuery.toLowerCase())
                  ).map(student => (
                    <TouchableOpacity
                      key={student.adm_no}
                      style={styles.studentItem}
                      onPress={() => {
                        setSelectedStudent(student);
                        setShowStudentListModal(false);
                      }}
                    >
                      <Text style={styles.studentName}>{student.name}</Text>
                      <Text style={styles.studentAdmNo}>{student.adm_no}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </SafeAreaView>
            </Modal>
          </View>
        )
      )}

      {selectedStudent && Platform.OS !== 'web' && (
        <ScrollView style={styles.detailsContainer}>
          <View style={styles.studentHeader}>
            {renderAvatar(selectedStudent, avatarSizeLarge)}
            <View style={styles.studentHeaderInfo}>
              <Text style={styles.studentHeaderName}>{selectedStudent.name}</Text>
              <Text style={styles.studentHeaderDetails}>
                {selectedStudent.adm_no} • {selectedClass}
              </Text>
            </View>
          </View>

          <View style={styles.tabsContainer}>
            <TouchableOpacity
              style={[
                styles.tabButton,
                displayOption === 'progress' && styles.activeTab
              ]}
              onPress={() => setDisplayOption('progress')}
            >
              <Text style={[
                styles.tabText,
                displayOption === 'progress' && styles.activeTabText
              ]}>
                Progress
              </Text>
            </TouchableOpacity>
            {teacherClass === selectedClass && (
              <TouchableOpacity
                style={[
                  styles.tabButton,
                  displayOption === 'fees' && styles.activeTab
                ]}
                onPress={() => setDisplayOption('fees')}
              >
                <Text style={[
                  styles.tabText,
                  displayOption === 'fees' && styles.activeTabText
                ]}>
                  Fees
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.tabButton,
                displayOption === 'contacts' && styles.activeTab
              ]}
              onPress={() => setDisplayOption('contacts')}
            >
              <Text style={[
                styles.tabText,
                displayOption === 'contacts' && styles.activeTabText
              ]}>
                Emergency Contacts
              </Text>
            </TouchableOpacity>
          </View>

          {displayOption === 'progress' && (
            <>
              <View style={styles.pickerContainer}>
                <Picker
                  selectedValue={selectedTerm}
                  style={styles.picker}
                  onValueChange={(itemValue) => {
                    setSelectedTerm(itemValue);
                    // Use selectedStudent.adm_no only
                    if ( selectedStudent?.adm_no) fetchStudentDetails(selectedStudent.adm_no);
                  }}
                  dropdownIconColor="#0984e3"
                >
                  <Picker.Item label="Term 1" value="Term 1" />
                  <Picker.Item label="Term 2" value="Term 2" />
                  <Picker.Item label="Term 3" value="Term 3" />
                </Picker>
              </View>

              {renderAttendanceSection()}
              {renderAcademicPerformance()}
              {renderReportsSection()}
            </>
          )}

          {displayOption === 'fees' && teacherClass === selectedClass && (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <MaterialIcons name="attach-money" size={20} color="#0984e3" />
                <Text style={styles.cardTitle}>Fees Information</Text>
              </View>
              {studentDetails.fees.length > 0 ? (
                studentDetails.fees.map((fee, index) => (
                  <View key={index} style={styles.feeItem}>
                    <View style={styles.feeInfo}>
                      <Text style={styles.feeLabel}>Total Fees:</Text>
                      <Text style={styles.feeAmount}>${fee.total_fees}</Text>
                    </View>
                    <View style={styles.feeInfo}>
                      <Text style={styles.feeLabel}>Paid:</Text>
                      <Text style={styles.feeAmount}>${fee.paid_fees}</Text>
                    </View>
                    <View style={styles.feeInfo}>
                      <Text style={styles.feeLabel}>Balance:</Text>
                      <Text style={[
                        styles.feeAmount,
                        { color: fee.total_fees - fee.paid_fees > 0 ? '#E53935' : '#4CAF50' }
                      ]}>
                        ${fee.total_fees - fee.paid_fees}
                      </Text>
                    </View>
                    <View style={styles.progressContainer}>
                      <View style={styles.progressBar}>
                        <View style={[
                          styles.progressFill,
                          { 
                            width: `${(fee.paid_fees / fee.total_fees) * 100}%`,
                            backgroundColor: fee.paid_fees / fee.total_fees >= 1 ? '#4CAF50' : '#5D3FD3'
                          }
                        ]} />
                      </View>
                      <Text style={styles.progressText}>
                        {Math.round((fee.paid_fees / fee.total_fees) * 100)}% paid
                      </Text>
                    </View>
                  </View>
                ))
              ) : (
                <Text style={styles.noDataText}>No fees records found</Text>
              )}
            </View>
          )}

          {displayOption === 'contacts' && (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <MaterialIcons name="contacts" size={20} color="#0984e3" />
                <Text style={styles.cardTitle}>Emergency Contacts</Text>
              </View>
              {studentDetails.emergency_contacts && studentDetails.emergency_contacts.length > 0 ? (
                studentDetails.emergency_contacts.map((contact, index) => (
                  <View
                    key={contact.id}
                    style={{
                      marginBottom: 12,
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: isDarkMode ? '#23262F' : '#f4f6fa'
                    }}
                  >
                    <Text style={{ fontWeight: 'bold', fontSize: 16, color: isDarkMode ? '#FFF' : '#333' }}>
                      {contact.full_name} ({contact.relationship}) {contact.is_primary ? '⭐' : ''}
                    </Text>
                    <Text style={{ color: '#0984e3', marginTop: 2 }}>{contact.phone_number}</Text>
                    {contact.alternate_phone_number && (
                      <Text style={{ color: '#888' }}>Alt: {contact.alternate_phone_number}</Text>
                    )}
                    {contact.email && (
                      <Text style={{ color: '#888' }}>{contact.email}</Text>
                    )}
                    {/* Actions */}
                    <View style={{ flexDirection: 'row', marginTop: 8, gap: 16 }}>
                      {/* Copy phone number */}
                      <TouchableOpacity
                        onPress={() => {
                          Clipboard.setStringAsync(contact.phone_number);
                          Alert.alert('Copied', 'Phone number copied to clipboard');
                        }}
                        style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}
                      >
                        <MaterialIcons name="content-copy" size={18} color="#0984e3" />
                        <Text style={{ color: '#0984e3', marginLeft: 4 }}>Copy</Text>
                      </TouchableOpacity>
                      {/* Call */}
                      <TouchableOpacity
                        onPress={() => Linking.openURL(`tel:${contact.phone_number.replace(/\s/g, '')}`)}
                        style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}
                      >
                        <MaterialIcons name="call" size={18} color="#0984e3" />
                        <Text style={{ color: '#0984e3', marginLeft: 4 }}>Call</Text>
                      </TouchableOpacity>
                      {/* WhatsApp */}
                      <TouchableOpacity
                        onPress={() => Linking.openURL(`https://wa.me/${contact.phone_number.replace(/\D/g, '')}`)}
                        style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}
                      >
                        <MaterialCommunityIcons name="whatsapp" size={18} color="#25D366" />
                        <Text style={{ color: '#25D366', marginLeft: 4 }}>WhatsApp</Text>
                      </TouchableOpacity>
                      {/* Email */}
                      {contact.email ? (
                        <TouchableOpacity
                          onPress={() => Linking.openURL(`mailto:${contact.email}`)}
                          style={{ flexDirection: 'row', alignItems: 'center' }}
                        >
                          <MaterialIcons name="email" size={18} color="#0984e3" />
                          <Text style={{ color: '#0984e3', marginLeft: 4 }}>Email</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                ))
              ) : (
                <Text style={styles.noDataText}>No emergency contacts found</Text>
              )}
            </View>
          )}
        </ScrollView>
      )}

      <Modal
        visible={showAttendanceModal}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setShowAttendanceModal(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Mark Attendance</Text>
            <TouchableOpacity onPress={() => setShowAttendanceModal(false)}>
              <MaterialIcons name="close" size={24} color="#0984e3" />
            </TouchableOpacity>
          </View>

          <View style={styles.datePickerContainer}>
            <Text style={styles.dateLabel}>Date:</Text>
            <TouchableOpacity 
              style={styles.dateInput}
              onPress={() => setShowDatePicker(true)}
            >
              <Text>{attendanceDate.toDateString()}</Text>
              <MaterialIcons name="calendar-today" size={20} color="#0984e3" />
            </TouchableOpacity>
            {selectedSchoolTerm && (
              <Text style={[styles.dateLabel, { fontSize: 12, marginTop: 4, color: '#666' }]}>
                Valid range: {new Date(selectedSchoolTerm.opening_date).toLocaleDateString()} - {new Date(selectedSchoolTerm.closing_date).toLocaleDateString()}
              </Text>
            )}
            {showDatePicker && (
              <DateTimePicker
                value={attendanceDate}
                mode="date"
                display="default"
                onChange={handleDateChange}
                minimumDate={selectedSchoolTerm ? new Date(selectedSchoolTerm.opening_date) : undefined}
                maximumDate={selectedSchoolTerm ? new Date(selectedSchoolTerm.closing_date) : undefined}
              />
            )}
          </View>

          <View style={styles.sessionPickerContainer}>
            <Text style={styles.sessionLabel}>School Term:</Text>
            <Picker
              selectedValue={selectedSchoolTerm?.id}
              style={styles.sessionPicker}
              onValueChange={(itemValue) => {
                const term = schoolTerms.find(t => t.id === itemValue);
                setSelectedSchoolTerm(term);
                
                // Update attendance date to be within term range if needed
                if (term) {
                  const openingDate = new Date(term.opening_date);
                  const closingDate = new Date(term.closing_date);
                  const currentDate = new Date(attendanceDate);
                  
                  if (currentDate < openingDate) {
                    setAttendanceDate(openingDate);
                  } else if (currentDate > closingDate) {
                    setAttendanceDate(closingDate);
                  }
                }
              }}
              dropdownIconColor="#0984e3"
            >
              {schoolTerms.map(term => (
                <Picker.Item 
                  key={term.id}
                  label={`${term.term_name} (${term.academic_year})`} 
                  value={term.id} 
                />
              ))}
            </Picker>
          </View>

          <View style={styles.sessionPickerContainer}>
            <Text style={styles.sessionLabel}>Session:</Text>
            <Picker
              selectedValue={attendanceSession}
              style={styles.sessionPicker}
              onValueChange={(itemValue) => setAttendanceSession(itemValue)}
              dropdownIconColor="#0984e3"
            >
              <Picker.Item label="Morning" value="Morning" />
              <Picker.Item label="Afternoon" value="Afternoon" />
            </Picker>
          </View>

          <ScrollView style={styles.attendanceList}>
            {students.map(student => (
              <View key={student.adm_no} style={styles.attendanceRecord}>
                <View style={styles.studentInfoContainer}>
                  {renderAvatar(student)}
                  <View style={styles.studentInfoText}>
                    <Text style={styles.studentName}>{student.name}</Text>
                    <Text style={styles.studentAdmNo}>{student.adm_no}</Text>
                  </View>
                </View>
                
                <View style={styles.attendanceOptions}>
                  <TouchableOpacity
                    style={[
                      styles.attendanceOption,
                      attendanceRecords[student.adm_no] === 'present' && styles.selectedOption
                    ]}
                    onPress={() => handleAttendanceChange(student.adm_no, 'present')}
                  >
                    <Text style={[
                      styles.optionText,
                      attendanceRecords[student.adm_no] === 'present' && styles.selectedOptionText
                    ]}>
                      Present
                    </Text>
                  </TouchableOpacity>
                  
                  <TouchableOpacity
                    style={[
                      styles.attendanceOption,
                      attendanceRecords[student.adm_no] === 'absent' && styles.selectedOptionAbsent
                    ]}
                    onPress={() => handleAttendanceChange(student.adm_no, 'absent')}
                  >
                    <Text style={[
                      styles.optionText,
                      attendanceRecords[student.adm_no] === 'absent' && styles.selectedOptionText
                    ]}>
                      Absent
                    </Text>
                  </TouchableOpacity>
                  
                  <TouchableOpacity
                    style={[
                      styles.attendanceOption,
                      attendanceRecords[student.adm_no] === 'late' && styles.selectedOptionLate
                    ]}
                    onPress={() => handleAttendanceChange(student.adm_no, 'late')}
                  >
                    <Text style={[
                      styles.optionText,
                      attendanceRecords[student.adm_no] === 'late' && styles.selectedOptionText
                    ]}>
                      Late
                    </Text>
                  </TouchableOpacity>
                  
                  <TouchableOpacity
                    style={[
                      styles.attendanceOption,
                      attendanceRecords[student.adm_no] === 'excused' && styles.selectedOptionExcused
                    ]}
                    onPress={() => handleAttendanceChange(student.adm_no, 'excused')}
                  >
                    <Text style={[
                      styles.optionText,
                      attendanceRecords[student.adm_no] === 'excused' && styles.selectedOptionText
                    ]}>
                      Excused
                    </Text>
                  </TouchableOpacity>
                </View>

                {['absent', 'late', 'excused'].includes(attendanceRecords[student.adm_no]) && (
                  <TextInput
                    style={styles.reasonInput}
                    placeholder="Enter reason..."
                    value={absentReasons[student.adm_no]}
                    onChangeText={(text) => handleReasonChange(student.adm_no, text)}
                  />
                )}
              </View>
            ))}
          </ScrollView>

          <View style={styles.modalFooter}>
            <TouchableOpacity
              style={styles.cancelButton}
              onPress={() => setShowAttendanceModal(false)}
              disabled={isMarkingAttendance}
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.submitButton}
              onPress={submitAttendance}
              disabled={isMarkingAttendance}
            >
              {isMarkingAttendance ? (

                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.submitButtonText}>Submit Attendance</Text>
              )}
            </TouchableOpacity>
            {/* Moved Download Sheet button here */}
            <TouchableOpacity
              style={[styles.submitButton, { backgroundColor: '#4CAF50', marginLeft: 8 }]}
              onPress={downloadAttendanceSheet}
              disabled={isMarkingAttendance}
            >
              <MaterialIcons name="file-download" size={20} color="#fff" />
              <Text style={styles.submitButtonText}>Download Sheet</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );

  // Only return one wrapper based on platform
  return Platform.OS === 'web' ? (
    <ScrollView style={{ flex: 1, backgroundColor: isDarkMode ? '#181A20' : '#49AAAE' }}>
      <View style={{ flex: 1 }}>{MainContent}</View>
    </ScrollView>
  ) : (
    <SafeAreaView style={styles.container}>
      {MainContent}
    </SafeAreaView>
  );
};

const fetchEmergencyContacts = async (admNo) => {
  try {
    const { data, error } = await supabase
      .from('parents')
      .select(`
        id,
        emergency_contact_full_name,
        emergency_contact_relationship,
        emergency_contact_phone_number,
        emergency_contact_alternate_phone,
        emergency_contact_is_primary,
        email
      `)
      .eq('adm_no', admNo)
      .order('emergency_contact_is_primary', { ascending: false });

    if (error) throw error;
    return (data || []).map(row => ({
      id: row.id,
      full_name: row.emergency_contact_full_name,
      relationship: row.emergency_contact_relationship,
      phone_number: row.emergency_contact_phone_number,
      alternate_phone_number: row.emergency_contact_alternate_phone,
      is_primary: row.emergency_contact_is_primary,
      email: row.email,
    }));
  } catch (error) {
    console.error('Error fetching emergency contacts:', error);
    return [];
  }
};

export default ClassesTab;