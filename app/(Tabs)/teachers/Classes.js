// Teacher "Classes" tab.
// Phone: class screen (overview + student list) -> student screen (back button).
// Web:   class overview + student list on the left, student details on the right.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, ScrollView, TextInput, Platform, RefreshControl, BackHandler, Linking } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Clipboard from 'expo-clipboard';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import { getCurrentUserSchoolId } from '../../../utils/schoolFilter';
import AttendanceModal from '../../../components/classes/AttendanceModal';
import { pendingRows } from '../../../utils/attendanceOutbox';
import {
  toLocalDateStr, parseLocalDate, formatTime, startOfToday, isWithinTerm, attendanceRange,
  termLabel, previousTermLabel, STATUS_META, worstStatus, gradeRank, gradeColor, gradeScore,
  matchesSearch, byName, initials, avatarColor, classLabel, toWhatsAppNumber, formatMoney,
  notify, palette,
} from '../../../utils/classroom';
import Screen from '../../../components/layout/Screen';
import { MAX_SCALE } from '../../../constants/typography';

const isWeb = Platform.OS === 'web';
const ATTENDANCE_FILTERS = [
  { key: 'today', label: 'Today' },
  { key: 'thisWeek', label: 'This week' },
  { key: 'lastWeek', label: 'Last week' },
  { key: 'month', label: 'Last month' },
  { key: 'term', label: 'Whole term' },
];
const EMPTY_DETAILS = { attendance: [], scores: [], prevScores: {}, reports: [], fees: [], contacts: [] };
const EMPTY_OVERVIEW = { todayStatus: {}, sessions: {}, termRate: null, balances: {} };

// Shared styles for the small building blocks below. They live outside the
// screen component so React keeps them mounted (inner scroll positions survive).
const StyleCtx = React.createContext(null);
const useStyles = () => React.useContext(StyleCtx);

const Avatar = ({ student, size = 40 }) => {
  const { s } = useStyles();
  return (
    <View style={[s.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(student.adm_no) }]}>
      <Text style={[s.avatarText, { fontSize: size * 0.38 }]}>{initials(student.name)}</Text>
    </View>
  );
};

const Chip = ({ label, active, onPress, icon }) => {
  const { s, c } = useStyles();
  return (
    <TouchableOpacity onPress={onPress} style={[s.chip, active && s.chipActive]} accessibilityState={{ selected: !!active }}>
      {icon ? <MaterialIcons name={icon} size={16} color={active ? '#fff' : c.primary} style={{ marginRight: 4 }} /> : null}
      <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.chipText, active && s.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
};

const StatusPill = ({ status, small }) => {
  const { s } = useStyles();
  const meta = STATUS_META[status];
  if (!meta) return null;
  return (
    <View style={[s.statusPill, { backgroundColor: meta.color }, small && { paddingHorizontal: 6, paddingVertical: 2 }]}>
      <MaterialIcons name={meta.icon} size={small ? 12 : 14} color="#fff" />
      <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.statusPillText, small && { fontSize: 11 }]}>{meta.label}</Text>
    </View>
  );
};

const EmptyState = ({ icon, title, message, actionLabel, onAction }) => {
  const { s, c } = useStyles();
  return (
    <View style={s.emptyState}>
      <MaterialIcons name={icon} size={40} color={c.muted} />
      <Text style={s.emptyTitle}>{title}</Text>
      {message ? <Text style={s.emptyMessage}>{message}</Text> : null}
      {actionLabel ? (
        <TouchableOpacity style={s.secondaryButton} onPress={onAction}>
          <Text style={s.secondaryButtonText}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const SkeletonRows = ({ count = 6 }) => {
  const { s } = useStyles();
  return (
    <View>
      {Array.from({ length: count }).map((_, i) => (
        <View key={i} style={s.studentRow}>
          <View style={[s.skeleton, { width: 40, height: 40, borderRadius: 20 }]} />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={[s.skeleton, { width: '60%', height: 12 }]} />
            <View style={[s.skeleton, { width: '30%', height: 10 }]} />
          </View>
        </View>
      ))}
    </View>
  );
};

const Card = ({ icon, title, right, children }) => {
  const { s, c } = useStyles();
  return (
    <View style={s.card}>
      <View style={s.cardHeader}>
        <MaterialIcons name={icon} size={20} color={c.primary} />
        <Text style={s.cardTitle}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
};

const ClassesTab = () => {
  const { isDarkMode } = useTheme();
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]);
  const styleValue = useMemo(() => ({ s, c }), [s]);

  // School, terms and classes
  const [schoolId, setSchoolId] = useState(null);
  const [schoolError, setSchoolError] = useState(null);
  const [initializing, setInitializing] = useState(true);
  const [schoolTerms, setSchoolTerms] = useState([]);
  const [selectedSchoolTerm, setSelectedSchoolTerm] = useState(null);
  const [manualTerm, setManualTerm] = useState('Term 1'); // when the calendar has no usable terms
  const [teacherClass, setTeacherClass] = useState(null);
  const [allClasses, setAllClasses] = useState([]);
  const [myClasses, setMyClasses] = useState([]);
  const [classMode, setClassMode] = useState('all'); // 'my' | 'all'
  const [selectedClass, setSelectedClass] = useState(null);

  // Students and class overview
  const [students, setStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [overview, setOverview] = useState(EMPTY_OVERVIEW);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const overviewRequestRef = useRef(0);

  // Selected student
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [phoneView, setPhoneView] = useState('class'); // 'class' | 'student'
  const [displayOption, setDisplayOption] = useState('progress');
  const [attendanceFilter, setAttendanceFilter] = useState('thisWeek');
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const detailsRequestRef = useRef(0);

  const [showAttendance, setShowAttendance] = useState(false);

  const isClassTeacher = !!teacherClass && teacherClass === selectedClass;
  const gradeTerm = (selectedSchoolTerm && termLabel(selectedSchoolTerm.term_name)) || manualTerm;
  const classes = classMode === 'my' ? myClasses : allClasses;
  // The class-teacher's own class is always listed first.
  const orderedClasses = useMemo(() => {
    if (!teacherClass || !classes.includes(teacherClass)) return classes;
    return [teacherClass, ...classes.filter(x => x !== teacherClass)];
  }, [classes, teacherClass]);
  const filteredStudents = useMemo(() => students.filter(st => matchesSearch(st, search)), [students, search]);

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------
  const init = useCallback(async () => {
    setInitializing(true);
    setSchoolError(null);
    try {
      const id = await getCurrentUserSchoolId();
      if (!id) {
        // Without a school every query would be unfiltered: show nothing instead.
        setSchoolError('We could not find your school. Sign out and sign in again, or ask the admin to link your account to a school.');
        return;
      }
      setSchoolId(id);
      fetchSchoolTerms();
      const [all, mine, ownClass] = await Promise.all([fetchClasses(id), fetchMyClasses(id), fetchTeacherClass(id)]);
      setClassMode(mine.length > 0 ? 'my' : 'all');
      const first = ownClass || (mine.length > 0 ? mine[0] : all[0]);
      if (first) selectClass(first, id);
    } finally {
      setInitializing(false);
    }
  }, []);

  useEffect(() => { init(); }, [init]);

  const fetchSchoolTerms = async () => {
    try {
      const { data, error } = await supabase
        .from('school_calendar')
        .select('id, term_name, academic_year, opening_date, closing_date, status')
        .eq('status', 'active')
        .order('opening_date', { ascending: false });
      if (error) throw error;
      const terms = data || [];
      setSchoolTerms(terms);
      if (terms.length > 0) {
        setSelectedSchoolTerm(terms.find(t => isWithinTerm(new Date(), t)) || terms[0]);
      }
    } catch (error) {
      console.error('Error fetching school terms:', error);
    }
  };

  const fetchTeacherClass = async (sid) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;
      const { data, error } = await supabase
        .from('teachers')
        .select('class_teacher, school_id')
        .eq('tsc_number', user.user_metadata?.tsc_number)
        .maybeSingle();
      if (error) throw error;
      if (data?.class_teacher && data.school_id === sid) {
        setTeacherClass(data.class_teacher);
        return data.class_teacher;
      }
      return null;
    } catch (error) {
      console.error('Error fetching teacher class:', error);
      return null;
    }
  };

  // Class names in this school (filtered by the database, not after download).
  const fetchClasses = async (sid) => {
    try {
      const { data, error } = await supabase
        .from('students')
        .select('class')
        .eq('school_id', sid)
        .not('class', 'is', null);
      if (error) throw error;
      const list = [...new Set((data || []).map(r => r.class))].sort();
      setAllClasses(list);
      return list;
    } catch (error) {
      console.error('Error fetching classes:', error);
      return [];
    }
  };

  // Classes the teacher teaches, from the timetable.
  const fetchMyClasses = async (sid) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];
      const { data: teacher, error: teacherError } = await supabase
        .from('teachers')
        .select('id')
        .eq('tsc_number', user.user_metadata?.tsc_number)
        .single();
      if (teacherError || !teacher) return [];
      const { data, error } = await supabase
        .from('timetable')
        .select('class_name')
        .eq('teacher_id', teacher.id)
        .eq('school_id', sid);
      if (error) throw error;
      const list = [...new Set((data || []).map(r => r.class_name).filter(Boolean))].sort();
      setMyClasses(list);
      return list;
    } catch (error) {
      console.error('Error fetching my classes:', error);
      return [];
    }
  };

  const fetchStudentsByClass = async (className, sidParam, { keepSelection = false } = {}) => {
    const sid = sidParam || schoolId;
    if (!sid || !className) return;
    setStudentsLoading(true);
    try {
      const { data, error } = await supabase
        .from('students')
        .select('*')
        .eq('class', className)
        .eq('school_id', sid);
      if (error) throw error;
      const list = (data || []).sort(byName);
      setStudents(list);
      setSelectedStudent(prev => {
        if (keepSelection && prev) return list.find(st => st.adm_no === prev.adm_no) || null;
        return isWeb ? list[0] || null : null; // web shows details beside the list
      });
    } catch (error) {
      console.error('Error fetching students:', error);
      setStudents([]);
      setSelectedStudent(null);
    } finally {
      setStudentsLoading(false);
    }
  };

  const selectClass = (className, sid) => {
    setSelectedClass(className);
    setSearch('');
    setDisplayOption('progress');
    setPhoneView('class');
    setOverview(EMPTY_OVERVIEW);
    fetchStudentsByClass(className, sid);
  };

  const switchClassMode = (mode) => {
    if (mode === classMode) return;
    if (mode === 'my' && myClasses.length === 0) {
      notify('No timetable classes', 'You have no classes on the timetable yet, so all classes are shown.');
      return;
    }
    const list = mode === 'my' ? myClasses : allClasses;
    setClassMode(mode);
    if (!list.includes(selectedClass)) {
      if (list.length > 0) selectClass(list[0]);
      else {
        setSelectedClass(null);
        setStudents([]);
        setSelectedStudent(null);
      }
    }
  };

  // Class overview: today's sessions, per-student status, term rate, fee balances.
  const loadOverview = async () => {
    const requestId = ++overviewRequestRef.current;
    const ids = students.map(st => st.adm_no);
    if (ids.length === 0) {
      setOverview(EMPTY_OVERVIEW);
      return;
    }
    setOverviewLoading(true);
    try {
      const today = toLocalDateStr(new Date());
      const term = selectedSchoolTerm;
      const termEnd = term ? (today < term.closing_date.slice(0, 10) ? today : term.closing_date.slice(0, 10)) : null;
      const countQuery = (attendedOnly) => {
        let q = supabase.from('attendance').select('adm_no', { count: 'exact', head: true })
          .in('adm_no', ids).gte('date', term.opening_date.slice(0, 10)).lte('date', termEnd);
        if (attendedOnly) q = q.eq('attendance', 1);
        return q;
      };
      const [todayRes, totalRes, attendedRes, feesRes] = await Promise.all([
        supabase.from('attendance').select('adm_no, session, status, modified_at').in('adm_no', ids).eq('date', today),
        term ? countQuery(false) : Promise.resolve({ count: null }),
        term ? countQuery(true) : Promise.resolve({ count: null }),
        isClassTeacher
          ? supabase.from('fees').select('adm_no, total_fees, paid_fees').in('adm_no', ids)
          : Promise.resolve({ data: [] }),
      ]);
      if (requestId !== overviewRequestRef.current) return;
      [todayRes, totalRes, attendedRes, feesRes].forEach(r => r.error && console.error('Overview error:', r.error));

      // Include today's attendance saved offline and not uploaded yet.
      const queued = await pendingRows(ids, today).catch(() => []);
      if (requestId !== overviewRequestRef.current) return;
      const todayRows = new Map((todayRes.data || []).map(r => [`${r.adm_no}|${r.session}`, r]));
      queued.forEach(r => todayRows.set(`${r.adm_no}|${r.session}`, { ...todayRows.get(`${r.adm_no}|${r.session}`), ...r }));

      const perStudent = {};
      const sessions = {};
      [...todayRows.values()].forEach(row => {
        (perStudent[row.adm_no] = perStudent[row.adm_no] || []).push(row.status);
        const sess = sessions[row.session] || { count: 0, last: null };
        sess.count++;
        if (!sess.last || (row.modified_at && row.modified_at > sess.last)) sess.last = row.modified_at;
        sessions[row.session] = sess;
      });
      const todayStatus = {};
      Object.entries(perStudent).forEach(([adm, list]) => { todayStatus[adm] = worstStatus(list); });

      const balances = {};
      (feesRes.data || []).forEach(f => {
        balances[f.adm_no] = (balances[f.adm_no] || 0) + (Number(f.total_fees) || 0) - (Number(f.paid_fees) || 0);
      });

      setOverview({
        todayStatus,
        sessions,
        termRate: totalRes.count ? Math.round((attendedRes.count / totalRes.count) * 100) : null,
        balances,
      });
    } catch (error) {
      console.error('Error loading class overview:', error);
    } finally {
      if (requestId === overviewRequestRef.current) setOverviewLoading(false);
    }
  };

  useEffect(() => { loadOverview(); }, [students, selectedSchoolTerm, teacherClass]);

  const fetchStudentDetails = async (admNo) => {
    // Only the newest request may update the screen (fast taps / filter changes).
    const requestId = ++detailsRequestRef.current;
    const isCurrent = () => requestId === detailsRequestRef.current;
    setDetailsLoading(true);
    try {
      const { start, end } = attendanceRange(attendanceFilter, selectedSchoolTerm);
      const prevTerm = previousTermLabel(gradeTerm);
      const [attendanceRes, gradesRes, prevRes, reportsRes, feesRes, contacts] = await Promise.all([
        supabase.from('attendance').select('*').eq('adm_no', admNo)
          .gte('date', toLocalDateStr(start)).lte('date', toLocalDateStr(end))
          .order('date', { ascending: false }),
        supabase.from('grades').select('*, subjects:subject_id (subject_name)').eq('adm_no', admNo).eq('term', gradeTerm),
        prevTerm
          ? supabase.from('grades').select('subject_id, grade').eq('adm_no', admNo).eq('term', prevTerm)
          : Promise.resolve({ data: [] }),
        supabase.from('reports').select('*').eq('adm_no', admNo).eq('period', gradeTerm),
        isClassTeacher ? supabase.from('fees').select('*').eq('adm_no', admNo) : Promise.resolve({ data: [] }),
        fetchEmergencyContacts(admNo),
      ]);
      [attendanceRes, gradesRes, prevRes, reportsRes, feesRes].forEach(r => r.error && console.error('Details error:', r.error));
      if (!isCurrent()) return;
      const prevScores = {};
      (prevRes.data || []).forEach(g => { prevScores[g.subject_id] = g.grade; });
      setDetails({
        attendance: attendanceRes.data || [],
        scores: gradesRes.data || [],
        prevScores,
        reports: reportsRes.data || [],
        fees: feesRes.data || [],
        contacts,
      });
    } catch (error) {
      console.error('Error fetching student details:', error);
      if (isCurrent()) setDetails(EMPTY_DETAILS);
    } finally {
      if (isCurrent()) setDetailsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedStudent?.adm_no) fetchStudentDetails(selectedStudent.adm_no);
  }, [selectedStudent, gradeTerm, attendanceFilter, selectedSchoolTerm]);

  const onRefresh = async () => {
    if (!selectedClass) return init();
    setRefreshing(true);
    await fetchStudentsByClass(selectedClass, undefined, { keepSelection: true });
    setRefreshing(false);
  };

  const openStudent = (student) => {
    setSelectedStudent(student);
    if (displayOption === 'fees' && !isClassTeacher) setDisplayOption('progress');
    if (!isWeb) setPhoneView('student');
  };

  // Android back button returns from the student screen to the class screen.
  useEffect(() => {
    if (isWeb || phoneView !== 'student') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPhoneView('class');
      return true;
    });
    return () => sub.remove();
  }, [phoneView]);

  // ---------------------------------------------------------------------------
  // Class header: mode toggle + class chips
  // ---------------------------------------------------------------------------
  const renderClassPicker = () => (
    <View style={s.pickerBlock}>
      <View style={s.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Classes</Text>
          <Text style={s.subtitle}>
            {teacherClass ? `Class teacher of ${classLabel(teacherClass)}` : 'You are not a class teacher'}
          </Text>
        </View>
        {isWeb && (
          <TouchableOpacity onPress={onRefresh} style={s.iconButton} accessibilityLabel="Refresh">
            {refreshing ? <ActivityIndicator color={c.primary} /> : <MaterialIcons name="refresh" size={24} color={c.primary} />}
          </TouchableOpacity>
        )}
      </View>
      <View style={s.segment}>
        {[{ key: 'my', label: `My classes (${myClasses.length})` }, { key: 'all', label: `All classes (${allClasses.length})` }].map(opt => (
          <TouchableOpacity
            key={opt.key}
            style={[s.segmentItem, classMode === opt.key && s.segmentItemActive]}
            onPress={() => switchClassMode(opt.key)}
          >
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.segmentText, classMode === opt.key && s.segmentTextActive]}>{opt.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {classMode === 'all' && (
        <Text style={s.helperText}>All classes in your school. Only the class teacher can mark attendance or see fees.</Text>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.classChips}>
        {orderedClasses.map(name => (
          <Chip
            key={name}
            label={classLabel(name)}
            icon={name === teacherClass ? 'star' : undefined}
            active={name === selectedClass}
            onPress={() => selectClass(name)}
          />
        ))}
      </ScrollView>
    </View>
  );

  // ---------------------------------------------------------------------------
  // Class overview card
  // ---------------------------------------------------------------------------
  const renderOverview = () => {
    const sessionLine = (name) => {
      const info = overview.sessions[name];
      if (!info) return { text: `${name}: not taken yet`, done: false };
      const time = formatTime(info.last);
      const complete = info.count >= students.length;
      return {
        text: `${name}: ${complete ? 'taken' : `${info.count}/${students.length} marked`}${time ? ` at ${time}` : ''}`,
        done: complete,
      };
    };
    const morning = sessionLine('Morning');
    const afternoon = sessionLine('Afternoon');
    const allTaken = morning.done && afternoon.done;
    return (
      <View style={s.card}>
        <View style={s.overviewTop}>
          <View>
            <Text style={s.overviewClass}>{classLabel(selectedClass)}</Text>
            <Text style={s.mutedText}>{students.length} student{students.length === 1 ? '' : 's'}</Text>
          </View>
          {overviewLoading ? <ActivityIndicator color={c.primary} /> : null}
        </View>
        {overview.termRate != null && (
          <View style={{ marginTop: 10 }}>
            <Text style={s.mutedText}>
              {selectedSchoolTerm?.term_name} attendance: <Text style={s.strong}>{overview.termRate}%</Text>
            </Text>
            <View style={s.bar}><View style={[s.barFill, { width: `${overview.termRate}%` }]} /></View>
          </View>
        )}
        <View style={{ marginTop: 10, gap: 4 }}>
          {[morning, afternoon].map(line => (
            <View key={line.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <MaterialIcons
                name={line.done ? 'check-circle' : 'radio-button-unchecked'}
                size={16}
                color={line.done ? STATUS_META.present.color : c.muted}
              />
              <Text style={s.bodyText}>{line.text}</Text>
            </View>
          ))}
        </View>
        {isClassTeacher ? (
          <TouchableOpacity
            style={[s.primaryButton, students.length === 0 && { opacity: 0.5 }]}
            onPress={() => setShowAttendance(true)}
            disabled={students.length === 0}
          >
            <MaterialIcons name="event-available" size={20} color="#fff" />
            <Text style={s.primaryButtonText}>{allTaken ? 'Review attendance' : 'Take attendance'}</Text>
          </TouchableOpacity>
        ) : (
          <View style={s.infoNote}>
            <MaterialIcons name="info-outline" size={16} color={c.muted} />
            <Text style={s.infoNoteText}>
              Only this class's class teacher can mark attendance.
              {teacherClass ? ` You can mark attendance for ${classLabel(teacherClass)}.` : ''}
            </Text>
          </View>
        )}
      </View>
    );
  };

  // ---------------------------------------------------------------------------
  // Student list
  // ---------------------------------------------------------------------------
  const renderSearch = () => (
    <View style={s.searchBox}>
      <MaterialIcons name="search" size={20} color={c.muted} />
      <TextInput
        style={s.searchInput}
        placeholder="Search name or adm no"
        placeholderTextColor={c.muted}
        value={search}
        onChangeText={setSearch}
      />
      {search ? (
        <TouchableOpacity onPress={() => setSearch('')} accessibilityLabel="Clear search">
          <MaterialIcons name="close" size={18} color={c.muted} />
        </TouchableOpacity>
      ) : null}
    </View>
  );

  const renderStudentRow = (student) => {
    const status = overview.todayStatus[student.adm_no];
    const balance = overview.balances[student.adm_no];
    const selected = isWeb && selectedStudent?.adm_no === student.adm_no;
    return (
      <TouchableOpacity
        key={student.adm_no}
        style={[s.studentRow, selected && s.studentRowSelected]}
        onPress={() => openStudent(student)}
      >
        <Avatar student={student} />
        <View style={{ flex: 1 }}>
          <Text style={s.studentName} numberOfLines={1}>{student.name || 'Unnamed student'}</Text>
          <Text style={s.mutedText}>{student.adm_no}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          {status ? (
            <StatusPill status={status} small />
          ) : (
            <Text style={[s.mutedText, { fontSize: 11 }]}>Not marked</Text>
          )}
          {isClassTeacher && balance > 0 ? (
            <View style={s.feeFlag}><Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.feeFlagText}>{formatMoney(balance)} due</Text></View>
          ) : null}
        </View>
        {!isWeb && <MaterialIcons name="chevron-right" size={22} color={c.muted} />}
      </TouchableOpacity>
    );
  };

  const studentListEmpty = () => {
    if (studentsLoading) return <SkeletonRows />;
    if (students.length > 0) {
      return <EmptyState icon="search-off" title="No matches" message={`No student matches "${search}".`} actionLabel="Clear search" onAction={() => setSearch('')} />;
    }
    return (
      <EmptyState
        icon="groups"
        title={`No students in ${classLabel(selectedClass)}`}
        message="Ask the school admin to assign students to this class."
        actionLabel="Refresh"
        onAction={onRefresh}
      />
    );
  };

  // ---------------------------------------------------------------------------
  // Student details
  // ---------------------------------------------------------------------------
  const renderTermSelector = () => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.termChips}>
      {schoolTerms.length > 0
        ? schoolTerms.map(term => (
            <Chip
              key={term.id}
              label={`${term.term_name} ${term.academic_year || ''}`.trim()}
              active={selectedSchoolTerm?.id === term.id}
              onPress={() => setSelectedSchoolTerm(term)}
            />
          ))
        : ['Term 1', 'Term 2', 'Term 3'].map(t => (
            <Chip key={t} label={t} active={manualTerm === t} onPress={() => setManualTerm(t)} />
          ))}
    </ScrollView>
  );

  const renderTermCalendar = () => {
    if (!selectedSchoolTerm) return null;
    const open = parseLocalDate(selectedSchoolTerm.opening_date);
    const close = parseLocalDate(selectedSchoolTerm.closing_date);
    const today = startOfToday();
    const last = close < today ? close : today;
    const byDay = {};
    details.attendance.forEach(a => {
      const d = String(a.date).slice(0, 10);
      (byDay[d] = byDay[d] || []).push(a.status);
    });
    const weeks = [];
    const cursor = new Date(open);
    cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7)); // Monday of first week
    while (cursor <= last) {
      const days = [];
      for (let i = 0; i < 5; i++) {
        const day = new Date(cursor);
        day.setDate(cursor.getDate() + i);
        const key = toLocalDateStr(day);
        const inRange = day >= open && day <= last;
        days.push({ key, inRange, status: inRange && byDay[key] ? worstStatus(byDay[key]) : null });
      }
      weeks.push(days);
      cursor.setDate(cursor.getDate() + 7);
    }
    return (
      <View style={{ marginTop: 8 }}>
        <View style={s.calRow}>
          <Text style={s.calWeekLabel} />
          {['M', 'T', 'W', 'T', 'F'].map((d, i) => <Text key={i} style={s.calHead}>{d}</Text>)}
        </View>
        {weeks.map((week, wi) => (
          <View key={wi} style={s.calRow}>
            <Text style={s.calWeekLabel}>W{wi + 1}</Text>
            {week.map(day => (
              <View
                key={day.key}
                style={[
                  s.calCell,
                  !day.inRange && { backgroundColor: 'transparent' },
                  day.status && { backgroundColor: STATUS_META[day.status].color },
                ]}
                accessibilityLabel={`${day.key}: ${day.status || 'no record'}`}
              />
            ))}
          </View>
        ))}
        <View style={s.legend}>
          {Object.entries(STATUS_META).map(([key, meta]) => (
            <View key={key} style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: meta.color }]} />
              <Text style={s.mutedText}>{meta.label}</Text>
            </View>
          ))}
          <View style={s.legendItem}>
            <View style={[s.legendDot, { backgroundColor: c.skeleton }]} />
            <Text style={s.mutedText}>No record</Text>
          </View>
        </View>
      </View>
    );
  };

  const renderAttendanceCard = () => {
    const rows = details.attendance;
    const attended = rows.filter(r => r.status === 'present' || r.status === 'late').length;
    const rate = rows.length ? Math.round((attended / rows.length) * 100) : null;
    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    rows.forEach(r => { if (counts[r.status] !== undefined) counts[r.status]++; });
    return (
      <Card icon="calendar-today" title="Attendance" right={detailsLoading ? <ActivityIndicator size="small" color={c.primary} /> : null}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingBottom: 8 }}>
          {ATTENDANCE_FILTERS.filter(f => f.key !== 'term' || selectedSchoolTerm).map(f => (
            <Chip key={f.key} label={f.label} active={attendanceFilter === f.key} onPress={() => setAttendanceFilter(f.key)} />
          ))}
        </ScrollView>
        {rate != null ? (
          <>
            <Text style={s.bodyText}>
              Attended <Text style={s.strong}>{rate}%</Text> of {rows.length} session{rows.length === 1 ? '' : 's'}
            </Text>
            <View style={s.bar}><View style={[s.barFill, { width: `${rate}%`, backgroundColor: rate >= 90 ? STATUS_META.present.color : rate >= 75 ? STATUS_META.late.color : STATUS_META.absent.color }]} /></View>
            <View style={s.countRow}>
              {Object.entries(counts).map(([key, n]) => (
                <View key={key} style={s.countItem}>
                  <MaterialIcons name={STATUS_META[key].icon} size={14} color={STATUS_META[key].color} />
                  <Text style={s.mutedText}>{n} {STATUS_META[key].label.toLowerCase()}</Text>
                </View>
              ))}
            </View>
          </>
        ) : (
          <Text style={s.noData}>No attendance records for this period.</Text>
        )}
        {attendanceFilter === 'term' ? renderTermCalendar() : rows.map((att, i) => (
          <View key={att.id ?? `${att.date}-${att.session}-${i}`} style={s.listRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.bodyText}>{parseLocalDate(att.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
              <Text style={s.mutedText}>{att.session}{att.reason ? ` · ${att.reason}` : ''}</Text>
            </View>
            <StatusPill status={att.status} small />
          </View>
        ))}
      </Card>
    );
  };

  const renderGradesCard = () => (
    <Card icon="assessment" title={`Grades · ${gradeTerm}`}>
      {details.scores.length > 0 ? (
        [...details.scores]
          .sort((a, b) => String(a.subjects?.subject_name || '').localeCompare(String(b.subjects?.subject_name || '')))
          .map((g, i) => {
            const score = gradeScore(g);
            const prev = details.prevScores[g.subject_id];
            const diff = prev ? gradeRank(g.grade) - gradeRank(prev) : 0;
            return (
              <View key={g.id ?? i} style={s.listRow}>
                <Text style={[s.bodyText, { flex: 1 }]}>{g.subjects?.subject_name || 'Subject'}</Text>
                {score != null ? <Text style={[s.mutedText, { marginRight: 8 }]}>{score}%</Text> : null}
                <View style={[s.gradeBadge, { backgroundColor: gradeColor(g.grade) }]}>
                  <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.gradeText}>{g.grade || '—'}</Text>
                </View>
                <View style={{ width: 28, alignItems: 'center' }}>
                  {prev && gradeRank(prev) >= 0 && gradeRank(g.grade) >= 0 ? (
                    <MaterialIcons
                      name={diff > 0 ? 'arrow-upward' : diff < 0 ? 'arrow-downward' : 'remove'}
                      size={18}
                      color={diff > 0 ? STATUS_META.present.color : diff < 0 ? STATUS_META.absent.color : c.muted}
                      accessibilityLabel={`Last term: ${prev}`}
                    />
                  ) : null}
                </View>
              </View>
            );
          })
      ) : (
        <Text style={s.noData}>No grades recorded for {gradeTerm}.</Text>
      )}
      {details.scores.length > 0 && previousTermLabel(gradeTerm) ? (
        <Text style={[s.mutedText, { marginTop: 6 }]}>Arrows compare with {previousTermLabel(gradeTerm)}.</Text>
      ) : null}
    </Card>
  );

  const renderReportsCard = () => (
    <Card icon="description" title="Reports">
      {details.reports.length > 0 ? details.reports.map((r, i) => (
        <View key={r.id ?? i} style={s.reportItem}>
          <Text style={s.strong}>{r.report_type}</Text>
          <Text style={s.bodyText}>{r.content}</Text>
          <Text style={s.mutedText}>
            {r.period}{r.created_at ? ` · ${new Date(r.created_at).toLocaleDateString()}` : ''}
          </Text>
        </View>
      )) : <Text style={s.noData}>No reports for {gradeTerm}.</Text>}
    </Card>
  );

  const renderFeesCard = () => (
    <Card icon="payments" title="Fees">
      {details.fees.length > 0 ? details.fees.map((fee, i) => {
        const total = Number(fee.total_fees) || 0;
        const paid = Number(fee.paid_fees) || 0;
        const balance = total - paid;
        // A zero total counts as fully paid instead of NaN%.
        const ratio = total > 0 ? Math.min(Math.max(paid / total, 0), 1) : 1;
        return (
          <View key={fee.id ?? i} style={{ gap: 6, marginBottom: 12 }}>
            <View style={s.listRow}><Text style={s.bodyText}>Total</Text><Text style={s.strong}>{formatMoney(total)}</Text></View>
            <View style={s.listRow}><Text style={s.bodyText}>Paid</Text><Text style={s.strong}>{formatMoney(paid)}</Text></View>
            <View style={s.listRow}>
              <Text style={s.bodyText}>Balance</Text>
              <Text style={[s.strong, { color: balance > 0 ? c.danger : STATUS_META.present.color }]}>{formatMoney(balance)}</Text>
            </View>
            <View style={s.bar}><View style={[s.barFill, { width: `${ratio * 100}%`, backgroundColor: ratio >= 1 ? STATUS_META.present.color : c.primary }]} /></View>
            <Text style={s.mutedText}>{Math.round(ratio * 100)}% paid</Text>
          </View>
        );
      }) : <Text style={s.noData}>No fee records.</Text>}
    </Card>
  );

  const callNumber = (phone) =>
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => notify('Error', 'Calling is not available on this device'));

  const renderContactsCard = () => {
    const contacts = [...details.contacts].sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary));
    return (
      <Card icon="contacts" title="Emergency contacts">
        {contacts.length > 0 ? contacts.map((ct, i) => {
          const phone = String(ct.phone_number || '').trim();
          const primary = !!ct.is_primary;
          return (
            <View key={ct.id ?? i} style={[s.contactCard, primary && s.contactCardPrimary]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[s.strong, { flex: 1 }]}>
                  {ct.full_name || 'Unnamed contact'}{ct.relationship ? ` · ${ct.relationship}` : ''}
                </Text>
                {primary && <View style={s.primaryBadge}><Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.primaryBadgeText}>Primary</Text></View>}
              </View>
              <Text style={[s.bodyText, !phone && { color: c.muted }]}>{phone || 'No phone number'}</Text>
              {ct.alternate_phone_number ? <Text style={s.mutedText}>Alt: {ct.alternate_phone_number}</Text> : null}
              {ct.email ? <Text style={s.mutedText}>{ct.email}</Text> : null}
              {phone && primary ? (
                <TouchableOpacity style={s.primaryButton} onPress={() => callNumber(phone)}>
                  <MaterialIcons name="call" size={20} color="#fff" />
                  <Text style={s.primaryButtonText}>Call {ct.full_name?.split(' ')[0] || 'contact'}</Text>
                </TouchableOpacity>
              ) : null}
              <View style={s.contactActions}>
                {phone && !primary ? (
                  <TouchableOpacity style={s.contactAction} onPress={() => callNumber(phone)}>
                    <MaterialIcons name="call" size={18} color={c.primary} />
                    <Text style={s.linkText}>Call</Text>
                  </TouchableOpacity>
                ) : null}
                {phone ? (
                  <>
                    <TouchableOpacity
                      style={s.contactAction}
                      onPress={() => Linking.openURL(`https://wa.me/${toWhatsAppNumber(phone)}`).catch(() => notify('Error', 'Could not open WhatsApp'))}
                    >
                      <MaterialCommunityIcons name="whatsapp" size={18} color="#25D366" />
                      <Text style={[s.linkText, { color: '#25D366' }]}>WhatsApp</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={s.contactAction}
                      onPress={async () => { await Clipboard.setStringAsync(phone); notify('Copied', 'Phone number copied'); }}
                    >
                      <MaterialIcons name="content-copy" size={18} color={c.primary} />
                      <Text style={s.linkText}>Copy</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
                {ct.email ? (
                  <TouchableOpacity style={s.contactAction} onPress={() => Linking.openURL(`mailto:${ct.email}`)}>
                    <MaterialIcons name="email" size={18} color={c.primary} />
                    <Text style={s.linkText}>Email</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          );
        }) : <Text style={s.noData}>No emergency contacts on file.</Text>}
      </Card>
    );
  };

  const renderStudentDetails = () => {
    if (!selectedStudent) {
      return <EmptyState icon="person-search" title="Select a student" message="Pick a student from the list to see attendance, grades and contacts." />;
    }
    const todayStatus = overview.todayStatus[selectedStudent.adm_no];
    const tabs = [
      { key: 'progress', label: 'Progress' },
      ...(isClassTeacher ? [{ key: 'fees', label: 'Fees' }] : []),
      { key: 'contacts', label: 'Contacts' },
    ];
    return (
      <View>
        <View style={[s.card, s.studentHeader]}>
          <Avatar student={selectedStudent} size={56} />
          <View style={{ flex: 1 }}>
            <Text style={s.overviewClass}>{selectedStudent.name || 'Unnamed student'}</Text>
            <Text style={s.mutedText}>{selectedStudent.adm_no} · {classLabel(selectedClass)}</Text>
          </View>
          {todayStatus ? <StatusPill status={todayStatus} /> : null}
        </View>
        <View style={s.tabs}>
          {tabs.map(t => (
            <TouchableOpacity key={t.key} style={[s.tab, displayOption === t.key && s.tabActive]} onPress={() => setDisplayOption(t.key)}>
              <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.tabText, displayOption === t.key && s.tabTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {displayOption === 'progress' && (
          <>
            {renderTermSelector()}
            {renderAttendanceCard()}
            {renderGradesCard()}
            {renderReportsCard()}
          </>
        )}
        {displayOption === 'fees' && isClassTeacher && renderFeesCard()}
        {displayOption === 'contacts' && renderContactsCard()}
      </View>
    );
  };

  // ---------------------------------------------------------------------------
  // Screens
  // ---------------------------------------------------------------------------
  const attendanceModal = (
    <AttendanceModal
      visible={showAttendance}
      onClose={() => setShowAttendance(false)}
      onSaved={() => {
        loadOverview();
        if (selectedStudent) fetchStudentDetails(selectedStudent.adm_no);
      }}
      students={students}
      className={selectedClass}
      schoolTerms={schoolTerms}
      fallbackTerm={gradeTerm}
      isDarkMode={isDarkMode}
    />
  );

  let body;
  if (initializing && !selectedClass) {
    body = <View style={s.card}><SkeletonRows count={4} /></View>;
  } else if (schoolError) {
    body = <EmptyState icon="school" title="School not found" message={schoolError} actionLabel="Try again" onAction={init} />;
  } else if (allClasses.length === 0) {
    body = (
      <EmptyState
        icon="class"
        title="No classes yet"
        message="Classes appear here once the school admin assigns students to them."
        actionLabel="Refresh"
        onAction={init}
      />
    );
  } else if (!selectedClass) {
    body = <EmptyState icon="class" title="Choose a class" message="Pick a class above to see its students." />;
  }

  // ---- Web: side by side ----
  if (isWeb) {
    return (
      <StyleCtx.Provider value={styleValue}>
      <ScrollView style={{ flex: 1, backgroundColor: c.screen }} contentContainerStyle={{ padding: 16 }}>
        <View style={[s.card, { maxWidth: 1200, alignSelf: 'center', width: '100%' }]}>{renderClassPicker()}</View>
        <View style={{ maxWidth: 1200, alignSelf: 'center', width: '100%' }}>
          {body || (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <View style={{ width: 360, maxWidth: '100%' }}>
                {renderOverview()}
                <View style={s.card}>
                  {renderSearch()}
                  <View style={{ maxHeight: 560 }}>
                    <ScrollView>
                      {filteredStudents.length > 0 && !studentsLoading
                        ? filteredStudents.map(renderStudentRow)
                        : studentListEmpty()}
                    </ScrollView>
                  </View>
                </View>
              </View>
              <View style={{ flex: 1, minWidth: 320 }}>{renderStudentDetails()}</View>
            </View>
          )}
        </View>
        {attendanceModal}
      </ScrollView>
      </StyleCtx.Provider>
    );
  }

  // ---- Phone: student screen ----
  if (phoneView === 'student' && selectedStudent) {
    return (
      <StyleCtx.Provider value={styleValue}>
      <Screen background={c.screen} maxWidth={1100}>
        <TouchableOpacity style={s.backBar} onPress={() => setPhoneView('class')} accessibilityLabel="Back to class">
          <MaterialIcons name="arrow-back" size={24} color="#fff" />
          <Text style={s.backText}>{classLabel(selectedClass)}</Text>
        </TouchableOpacity>
        <ScrollView
          contentContainerStyle={{ padding: 12, paddingBottom: 32 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await Promise.all([fetchStudentDetails(selectedStudent.adm_no), loadOverview()]);
                setRefreshing(false);
              }}
              tintColor="#fff"
            />
          }
        >
          {renderStudentDetails()}
        </ScrollView>
        {attendanceModal}
      </Screen>
      </StyleCtx.Provider>
    );
  }

  // ---- Phone: class screen ----
  return (
    <StyleCtx.Provider value={styleValue}>
    <Screen background={c.screen} maxWidth={1100}>
      {body ? (
        <ScrollView
          contentContainerStyle={{ padding: 12 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={init} tintColor="#fff" />}
        >
          <View style={s.card}>{renderClassPicker()}</View>
          {body}
        </ScrollView>
      ) : (
        <FlatList
          data={studentsLoading ? [] : filteredStudents}
          keyExtractor={item => String(item.adm_no)}
          renderItem={({ item }) => <View style={s.listCardRow}>{renderStudentRow(item)}</View>}
          ListHeaderComponent={
            <View>
              <View style={s.card}>{renderClassPicker()}</View>
              {renderOverview()}
              <View style={[s.card, s.listCardTop]}>
                {renderSearch()}
                <Text style={[s.mutedText, { marginTop: 6 }]}>
                  {filteredStudents.length} of {students.length} students · tap a student for details
                </Text>
              </View>
            </View>
          }
          ListEmptyComponent={<View style={s.listCardRow}>{studentListEmpty()}</View>}
          ListFooterComponent={<View style={s.listCardBottom} />}
          contentContainerStyle={{ padding: 12, paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
          keyboardShouldPersistTaps="handled"
        />
      )}
      {attendanceModal}
    </Screen>
    </StyleCtx.Provider>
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

const makeStyles = (c) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.screen },
  card: {
    backgroundColor: c.card, borderRadius: 12, padding: 14, marginBottom: 12,
    borderWidth: 1, borderColor: c.border,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  // Student list as one visual card split across FlatList header / rows / footer
  listCardTop: { marginBottom: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderBottomWidth: 0, elevation: 0, shadowOpacity: 0 },
  listCardRow: { backgroundColor: c.card, paddingHorizontal: 6, borderLeftWidth: 1, borderRightWidth: 1, borderColor: c.border },
  listCardBottom: { height: 12, backgroundColor: c.card, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, borderWidth: 1, borderTopWidth: 0, borderColor: c.border },

  pickerBlock: { gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  title: { fontSize: 22, fontWeight: '800', color: c.text },
  subtitle: { fontSize: 13, color: c.muted, marginTop: 2 },
  helperText: { fontSize: 12, color: c.muted },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  segment: { flexDirection: 'row', borderRadius: 10, borderWidth: 1, borderColor: c.primary, overflow: 'hidden' },
  segmentItem: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  segmentItemActive: { backgroundColor: c.primary },
  segmentText: { color: c.primary, fontWeight: '700', fontSize: 13 },
  segmentTextActive: { color: '#fff' },
  classChips: { gap: 8, paddingVertical: 2 },
  termChips: { gap: 8, paddingBottom: 12 },
  chip: {
    flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingHorizontal: 14, borderRadius: 20,
    borderWidth: 1, borderColor: c.primary, backgroundColor: c.card,
  },
  chipActive: { backgroundColor: c.primary },
  chipText: { color: c.primary, fontWeight: '600', fontSize: 14 },
  chipTextActive: { color: '#fff' },

  overviewTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  overviewClass: { fontSize: 18, fontWeight: '800', color: c.text },
  bar: { height: 8, borderRadius: 4, backgroundColor: c.skeleton, overflow: 'hidden', marginTop: 6 },
  barFill: { height: '100%', borderRadius: 4, backgroundColor: c.primary },
  primaryButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48,
    marginTop: 12, borderRadius: 10, backgroundColor: c.primary,
  },
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  secondaryButton: { minHeight: 44, paddingHorizontal: 18, borderRadius: 10, borderWidth: 1, borderColor: c.primary, justifyContent: 'center', marginTop: 12 },
  secondaryButtonText: { color: c.primary, fontWeight: '700' },
  infoNote: { flexDirection: 'row', gap: 6, marginTop: 12, padding: 10, borderRadius: 8, backgroundColor: c.cardAlt },
  infoNoteText: { flex: 1, color: c.muted, fontSize: 13 },

  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 10,
    borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.cardAlt,
  },
  searchInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 8 },
  studentRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 8, paddingVertical: 8,
    borderBottomWidth: 1, borderBottomColor: c.border,
  },
  studentRowSelected: { backgroundColor: c.primarySoft, borderRadius: 8 },
  studentName: { color: c.text, fontSize: 15, fontWeight: '600' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '700' },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12 },
  statusPillText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  feeFlag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, backgroundColor: c.dangerSoft },
  feeFlagText: { color: c.danger, fontSize: 11, fontWeight: '700' },
  skeleton: { backgroundColor: c.skeleton, borderRadius: 6 },

  emptyState: { alignItems: 'center', padding: 24, gap: 6, backgroundColor: c.card, borderRadius: 12 },
  emptyTitle: { color: c.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyMessage: { color: c.muted, fontSize: 14, textAlign: 'center' },

  backBar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12 },
  backText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  studentHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tabs: { flexDirection: 'row', backgroundColor: c.card, borderRadius: 10, padding: 4, marginBottom: 12, borderWidth: 1, borderColor: c.border },
  tab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  tabActive: { backgroundColor: c.primary },
  tabText: { color: c.muted, fontWeight: '700' },
  tabTextActive: { color: '#fff' },

  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  cardTitle: { flex: 1, color: c.text, fontSize: 16, fontWeight: '700' },
  bodyText: { color: c.text, fontSize: 14 },
  mutedText: { color: c.muted, fontSize: 13 },
  strong: { color: c.text, fontWeight: '700' },
  noData: { color: c.muted, fontStyle: 'italic', paddingVertical: 6 },
  listRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, borderBottomWidth: 1, borderBottomColor: c.border, gap: 8 },
  countRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8, marginBottom: 4 },
  countItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  gradeBadge: { minWidth: 40, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignItems: 'center' },
  gradeText: { color: '#fff', fontWeight: '800' },
  reportItem: { gap: 4, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border },

  calRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  calHead: { width: 28, textAlign: 'center', color: c.muted, fontSize: 12, fontWeight: '700' },
  calWeekLabel: { width: 30, color: c.muted, fontSize: 11 },
  calCell: { width: 28, height: 28, borderRadius: 6, backgroundColor: c.skeleton },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 12, height: 12, borderRadius: 3 },

  contactCard: { padding: 12, borderRadius: 10, backgroundColor: c.cardAlt, marginBottom: 10, gap: 4 },
  contactCardPrimary: { borderWidth: 1.5, borderColor: c.primary },
  primaryBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: c.primary },
  primaryBadgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  contactActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6 },
  contactAction: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 10 },
  linkText: { color: c.primary, fontWeight: '600' },
});

export default ClassesTab;
