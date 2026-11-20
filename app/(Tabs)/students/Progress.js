// Student academic progress: per-term scores, trends, targets, attendance and
// report export.
//
// Terms come from the student's own school calendar (school_calendar,
// active + archived, filtered by school_id). Report rows only carry a term
// *name* (`period`), so each report is matched to the calendar term with that
// name that had opened by the report's date and closed no more than
// GRACE_DAYS before it. Reports the calendar doesn't cover (earlier years, or
// schools with no calendar) are grouped as "<period> <year of the report>",
// so "Term 1 2025" and "Term 1 2026" stay apart and older years stay visible.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Pressable,
  Modal,
  TextInput,
  Alert,
  Platform,
  RefreshControl,
} from 'react-native';
import { Picker } from '@react-native-picker/picker';
import LineChart from '../../../components/ui/LazyLineChart'; // chart-kit loads on first use
import Icon from 'react-native-vector-icons/MaterialIcons';
import * as Notifications from 'expo-notifications';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import AsyncStorage from '@react-native-async-storage/async-storage';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';
import { toLocalDateStr, dayStr, parseLocalDate } from '../../../utils/classroom';
import {
  fetchSchoolTerms,
  pickCurrentTerm,
  termLabel,
  fetchTermAttendance,
  fetchAttendanceByTermName,
} from '../../../utils/studentTerms';

const MIN_SLOT_WIDTH = 80; // chart px per subject before it starts scrolling
const CHART_HEIGHT = 220;

const scoreColor = (score) => (score >= 70 ? '#28B463' : score >= 50 ? '#F39C12' : '#E74C3C');
const norm = (s) => String(s || '').trim().toLowerCase();

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const csvCell = (value) => {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const formatTrend = (trend) => {
  if (trend == null) return 'N/A';
  const arrow = trend > 0 ? '↑' : trend < 0 ? '↓' : '→';
  return `${arrow} ${Math.abs(trend)}%`;
};

// Marks are often entered in the holiday after a term closes.
const GRACE_DAYS = 60;
const YEAR_RE = /\b(?:19|20)\d{2}\b/;

// Report timestamps are UTC; use the device's local calendar day.
const localDay = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? dayStr(ts) : toLocalDateStr(d);
};
const addDays = (day, n) => {
  const d = parseLocalDate(day);
  d.setDate(d.getDate() + n);
  return toLocalDateStr(d);
};
// First small number in a term name ("Term 2 2025" -> 2), for ordering terms within a year.
const termNumber = (name) => {
  const m = /(?:^|\D)(\d{1,2})(?!\d)/.exec(String(name || ''));
  return m ? Number(m[1]) : 99;
};
const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const compareTerms = (a, b) => {
  // Two non-calendar terms of the same year: order by term number (seeded or
  // bulk-entered reports often share a date).
  if (!a.calendar && !b.calendar && a.year === b.year) {
    return termNumber(a.termName) - termNumber(b.termName) || a.sortDay.localeCompare(b.sortDay);
  }
  return a.sortDay.localeCompare(b.sortDay) || termNumber(a.termName) - termNumber(b.termName);
};

/**
 * Build the selectable terms (oldest first) and the term key of every report.
 * @returns {{ termsAsc: object[], keyOf: (report) => string | null }}
 */
function buildTerms(calendarTerms, reports) {
  const today = toLocalDateStr(new Date());
  const calendar = calendarTerms
    .filter(t => dayStr(t.opening_date) && dayStr(t.opening_date) <= today)
    .map(t => ({
      key: t.id,
      label: termLabel(t),
      termName: t.term_name,
      calendar: t,
      sortDay: dayStr(t.opening_date),
      year: dayStr(t.opening_date).slice(0, 4),
    }))
    .sort(compareTerms);

  const calendarByLabel = new Map(calendar.map(t => [norm(t.label), t]));
  const extra = new Map(); // normalised label -> non-calendar term
  const keys = new Map(); // report id -> term key

  reports.forEach(report => {
    const period = String(report.period || '').trim();
    if (!period) return;
    const created = localDay(report.created_at);

    // Latest calendar term with this name that covers the report date.
    const fits = calendar.filter(t =>
      norm(t.termName) === norm(period)
      && t.sortDay <= created
      && created <= addDays(dayStr(t.calendar.closing_date) || t.sortDay, GRACE_DAYS));
    if (fits.length) {
      keys.set(report.id, fits[fits.length - 1].key);
      return;
    }

    const year = (YEAR_RE.exec(period) || [created.slice(0, 4)])[0];
    const label = capitalise(YEAR_RE.test(period) ? period : `${period} ${year}`);
    const k = norm(label);
    // e.g. "term 1" entered just before "Term 1 2025" opened belongs to it.
    if (calendarByLabel.has(k)) {
      keys.set(report.id, calendarByLabel.get(k).key);
      return;
    }
    const existing = extra.get(k);
    if (!existing) {
      extra.set(k, { key: `period:${k}`, label, termName: period, calendar: null, sortDay: created, year });
    } else if (created < existing.sortDay) {
      existing.sortDay = created;
    }
    keys.set(report.id, `period:${k}`);
  });

  const termsAsc = [...calendar, ...extra.values()].sort(compareTerms);
  return { termsAsc, keyOf: (report) => keys.get(report.id) || null };
}

const ProgressScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = useMemo(() => getStyles(isDarkMode), [isDarkMode]);
  const accent = isDarkMode ? '#0984e3' : '#4A6FA5';

  const [student, setStudent] = useState(null);
  const [calendarTerms, setCalendarTerms] = useState([]);
  const [allReports, setAllReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedTermKey, setSelectedTermKey] = useState(null);
  const [attendance, setAttendance] = useState({ status: 'idle', value: null });

  const [targetScores, setTargetScores] = useState({});
  const [targetsLoaded, setTargetsLoaded] = useState(false);

  const [isTargetModalVisible, setIsTargetModalVisible] = useState(false);
  const [selectedSubject, setSelectedSubject] = useState(null);
  const [isDownloadModalVisible, setIsDownloadModalVisible] = useState(false);
  const [downloadTermKey, setDownloadTermKey] = useState(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [showAllSubjects, setShowAllSubjects] = useState(false);
  const [chartAreaWidth, setChartAreaWidth] = useState(0);

  const loadRequestRef = useRef(0);
  const attendanceRequestRef = useRef(0);
  const exportCancelledRef = useRef(false);

  const admNo = student?.adm_no;

  // --- Loading ----------------------------------------------------------------

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const userAdmNo = user?.user_metadata?.adm_no;
      if (!userAdmNo) throw new Error('Admission number missing from account');

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('name, adm_no, class, school_id')
        .eq('adm_no', userAdmNo)
        .single();
      if (studentError) throw studentError;

      const [terms, reportsRes] = await Promise.all([
        fetchSchoolTerms(studentData.school_id, { includeArchived: true }),
        supabase
          .from('reports')
          .select('id, report_type, score, period, created_at')
          .eq('adm_no', userAdmNo)
          .order('created_at', { ascending: true }),
      ]);
      if (reportsRes.error) throw reportsRes.error;
      if (requestId !== loadRequestRef.current) return;

      setStudent(studentData);
      setCalendarTerms(terms);
      setAllReports(reportsRes.data || []);
      setLoadError(false);
    } catch (error) {
      if (requestId !== loadRequestRef.current) return;
      console.error('Error loading progress:', error?.message || error);
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, [load]);

  // --- Derived term data --------------------------------------------------

  const { termsAsc, byTerm } = useMemo(() => {
    const { termsAsc: list, keyOf } = buildTerms(calendarTerms, allReports);
    // term key -> Map(subject -> latest report in that term)
    const map = new Map();
    allReports.forEach(r => {
      const score = Number(r.score);
      if (typeof r.report_type !== 'string' || !Number.isFinite(score)) return;
      const key = keyOf(r);
      if (!key) return;
      if (!map.has(key)) map.set(key, new Map());
      // reports are ordered oldest first, so later rows overwrite earlier ones
      map.get(key).set(r.report_type, { ...r, score: Math.max(0, Math.min(100, Math.round(score))) });
    });
    return { termsAsc: list, byTerm: map };
  }, [calendarTerms, allReports]);

  const termsDesc = useMemo(() => [...termsAsc].reverse(), [termsAsc]);

  // Default to the current term (or the newest one) once terms are known,
  // and recover if the selected term disappears after a refresh.
  useEffect(() => {
    if (!termsAsc.length) {
      setSelectedTermKey(null);
      return;
    }
    const keys = termsAsc.map(t => t.key);
    setSelectedTermKey(prev => {
      if (prev && keys.includes(prev)) return prev;
      const current = pickCurrentTerm(calendarTerms.filter(t => t.status === 'active'));
      return current && keys.includes(current.id) ? current.id : keys[keys.length - 1];
    });
    setDownloadTermKey(prev => (prev && keys.includes(prev) ? prev : null));
  }, [termsAsc, calendarTerms]);

  const selectedTerm = termsAsc.find(t => t.key === selectedTermKey) || null;

  const reportsForTerm = useCallback(
    (key) => [...(byTerm.get(key)?.values() || [])].sort((a, b) => a.report_type.localeCompare(b.report_type)),
    [byTerm],
  );

  const termReports = useMemo(
    () => (selectedTermKey ? reportsForTerm(selectedTermKey) : []),
    [selectedTermKey, reportsForTerm],
  );
  const subjects = termReports.map(r => r.report_type);

  /** Score change versus the most recent earlier term with a score for this subject. */
  const trendFor = useCallback((subject, termKey) => {
    const idx = termsAsc.findIndex(t => t.key === termKey);
    const current = byTerm.get(termKey)?.get(subject);
    if (idx < 1 || !current) return null;
    for (let i = idx - 1; i >= 0; i--) {
      const prev = byTerm.get(termsAsc[i].key)?.get(subject);
      if (prev) return current.score - prev.score;
    }
    return null;
  }, [termsAsc, byTerm]);

  const analysisFor = useCallback((subject) => {
    const scoresByTerm = termsAsc
      .map(t => ({ term: t.label, score: byTerm.get(t.key)?.get(subject)?.score }))
      .filter(s => s.score != null);
    const averageScore = scoresByTerm.length
      ? scoresByTerm.reduce((sum, s) => sum + s.score, 0) / scoresByTerm.length
      : 0;
    return { subject_name: subject, scoresByTerm, averageScore };
  }, [termsAsc, byTerm]);

  const badges = useMemo(() => {
    const out = {};
    termReports.forEach(r => {
      if (r.score >= 90) out[r.report_type] = `${r.report_type} Master`;
      else if (r.score >= 80) out[r.report_type] = `${r.report_type} Expert`;
      else if (r.score >= 70) out[r.report_type] = `${r.report_type} Achiever`;
    });
    return out;
  }, [termReports]);

  // --- Attendance for the selected term -------------------------------------

  const attendanceFor = useCallback(async (term) => {
    if (!admNo || !term) return null;
    return term.calendar
      ? fetchTermAttendance(admNo, term.calendar)
      : fetchAttendanceByTermName(admNo, term.termName, term.year);
  }, [admNo]);

  const loadAttendance = useCallback(async () => {
    const requestId = ++attendanceRequestRef.current;
    if (!selectedTerm) {
      setAttendance({ status: 'idle', value: null });
      return;
    }
    setAttendance(prev => ({ status: 'loading', value: prev.value }));
    try {
      const value = await attendanceFor(selectedTerm);
      if (requestId === attendanceRequestRef.current) setAttendance({ status: 'ok', value });
    } catch (error) {
      console.error('Error loading attendance:', error?.message || error);
      if (requestId === attendanceRequestRef.current) setAttendance({ status: 'error', value: null });
    }
  }, [selectedTerm, attendanceFor]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    await loadAttendance();
    setRefreshing(false);
  }, [load, loadAttendance]);

  const retry = useCallback(async () => {
    setLoading(true);
    await load();
    setLoading(false);
  }, [load]);

  // --- New-results notification (native only) --------------------------------

  useEffect(() => {
    if (Platform.OS === 'web' || !admNo) return undefined;
    let cancelled = false;
    const storageKey = `lastReportSeen:${admNo}`;

    const check = async () => {
      try {
        const { data, error } = await supabase
          .from('reports')
          .select('created_at')
          .eq('adm_no', admNo)
          .order('created_at', { ascending: false })
          .limit(1);
        if (error) throw error;
        const latest = data?.[0]?.created_at;
        if (!latest || cancelled) return;

        const lastSeen = await AsyncStorage.getItem(storageKey);
        await AsyncStorage.setItem(storageKey, latest);
        // First run on this device: remember what exists, don't announce old results.
        if (!lastSeen || new Date(latest) <= new Date(lastSeen)) return;

        const { status } = await Notifications.requestPermissionsAsync();
        if (status !== 'granted' || cancelled) return;
        Notifications.setNotificationHandler({
          handleNotification: async () => ({
            shouldShowAlert: true,
            shouldShowBanner: true,
            shouldShowList: true,
            shouldPlaySound: true,
            shouldSetBadge: false,
          }),
        });
        await Notifications.scheduleNotificationAsync({
          content: {
            title: 'New Results Available!',
            body: 'Your latest academic results have been published.',
          },
          trigger: null,
        });
      } catch (error) {
        console.warn('Results check failed:', error?.message || error);
      }
    };

    check();
    const interval = setInterval(check, 60 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [admNo]);

  // --- Target scores (stored per student on this device) ----------------------

  useEffect(() => {
    if (!admNo) return;
    let cancelled = false;
    setTargetsLoaded(false);
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(`targetScores:${admNo}`)
          // one-off migration from the old device-wide key
          ?? await AsyncStorage.getItem('targetScores');
        if (!cancelled) setTargetScores(stored ? JSON.parse(stored) : {});
      } catch {
        if (!cancelled) setTargetScores({});
      } finally {
        if (!cancelled) setTargetsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [admNo]);

  useEffect(() => {
    if (!admNo || !targetsLoaded) return; // never overwrite before the stored value has loaded
    AsyncStorage.setItem(`targetScores:${admNo}`, JSON.stringify(targetScores)).catch(() => {});
  }, [admNo, targetsLoaded, targetScores]);

  const setTarget = (subject, text) => {
    const digits = text.replace(/[^0-9]/g, '').slice(0, 3);
    setTargetScores(prev => {
      const next = { ...prev };
      if (!digits) delete next[subject];
      else next[subject] = String(Math.min(100, Number(digits)));
      return next;
    });
  };

  // --- Export -------------------------------------------------------------------

  const closeDownloadModal = () => {
    exportCancelledRef.current = true;
    setIsDownloadModalVisible(false);
    setIsDownloading(false);
  };

  const handleExport = async (format) => {
    const term = termsAsc.find(t => t.key === (downloadTermKey || selectedTermKey));
    if (!term) return;
    const rows = reportsForTerm(term.key);
    if (!rows.length) {
      Alert.alert('No Data', `No report data found for ${term.label}.`);
      return;
    }

    exportCancelledRef.current = false;
    setIsDownloading(true);
    try {
      let att = null;
      try {
        att = await attendanceFor(term);
      } catch (error) {
        console.warn('Attendance unavailable for export:', error?.message || error);
      }
      if (exportCancelledRef.current) return;

      const rate = att?.rate != null ? `${att.rate.toFixed(1)}%` : 'N/A';
      const fileBase = `report_${term.label.replace(/[^A-Za-z0-9]+/g, '_')}`;
      const table = rows.map(r => ({
        subject: r.report_type,
        score: r.score,
        target: targetScores[r.report_type] || 'N/A',
        trend: formatTrend(trendFor(r.report_type, term.key)),
      }));

      if (format === 'pdf') {
        const html = `
          <html>
            <head>
              <meta name="viewport" content="width=device-width, initial-scale=1" />
              <style>
                body { font-family: Arial, sans-serif; padding: 20px; }
                h1 { color: #4A6FA5; text-align: center; }
                h2 { color: #2C3E50; margin-top: 20px; }
                table { width: 100%; border-collapse: collapse; margin-top: 10px; }
                th { background-color: #4A6FA5; color: white; padding: 10px; text-align: left; }
                td { padding: 8px; border-bottom: 1px solid #ddd; }
                .footer { margin-top: 30px; font-size: 12px; color: #7F8C8D; text-align: center; }
              </style>
            </head>
            <body>
              <h1>Academic Report - ${escapeHtml(term.label)}</h1>
              <h2>Student Information</h2>
              <p><strong>Name:</strong> ${escapeHtml(student?.name || 'N/A')}</p>
              <p><strong>Admission No:</strong> ${escapeHtml(student?.adm_no || 'N/A')}</p>
              <p><strong>Class:</strong> ${escapeHtml(student?.class || 'N/A')}</p>
              <h2>Subject Performance</h2>
              <table>
                <tr><th>Subject</th><th>Score</th><th>Target</th><th>Trend</th></tr>
                ${table.map(r => `
                  <tr>
                    <td>${escapeHtml(r.subject)}</td>
                    <td style="color:${scoreColor(r.score)}">${r.score}%</td>
                    <td>${escapeHtml(r.target)}</td>
                    <td>${escapeHtml(r.trend)}</td>
                  </tr>`).join('')}
              </table>
              ${att && att.total > 0 ? `
                <h2>Attendance</h2>
                <p>Sessions attended: ${att.attended}</p>
                <p>Sessions recorded: ${att.total}</p>
                <p>Rate: ${rate}</p>` : ''}
              <div class="footer"><p>Generated on ${new Date().toLocaleDateString()}</p></div>
            </body>
          </html>`;

        if (Platform.OS === 'web') {
          await Print.printAsync({ html }); // browser print dialog → "Save as PDF"
        } else {
          const { uri } = await Print.printToFileAsync({ html });
          if (exportCancelledRef.current) return;
          if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
          await Sharing.shareAsync(uri, {
            mimeType: 'application/pdf',
            UTI: 'com.adobe.pdf',
            dialogTitle: `${fileBase}.pdf`,
          });
        }
      } else {
        const lines = [
          ['Subject', 'Score', 'Target', 'Trend'],
          ...table.map(r => [r.subject, r.score, r.target, r.trend]),
        ];
        if (att && att.total > 0) {
          lines.push([], ['Attendance', 'Attended', 'Recorded', 'Rate'], ['', att.attended, att.total, rate]);
        }
        const csv = '﻿' + lines.map(l => l.map(csvCell).join(',')).join('\n');

        if (Platform.OS === 'web') {
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `${fileBase}.csv`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } else {
          const uri = `${FileSystem.cacheDirectory}${fileBase}.csv`;
          await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
          if (exportCancelledRef.current) return;
          if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
          await Sharing.shareAsync(uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: `${fileBase}.csv` });
        }
      }
      setIsDownloadModalVisible(false);
    } catch (error) {
      console.error('Export failed:', error);
      Alert.alert('Error', `Failed to export ${format.toUpperCase()}: ${error?.message || 'unknown error'}`);
    } finally {
      setIsDownloading(false);
    }
  };

  // --- Small render helpers -----------------------------------------------------

  const trendView = (subject) => {
    const diff = trendFor(subject, selectedTermKey);
    if (diff == null) return <Text style={styles.trendNeutral}>—</Text>;
    if (diff > 0) return <Text style={styles.trendUp}>↑ {diff}%</Text>;
    if (diff < 0) return <Text style={styles.trendDown}>↓ {Math.abs(diff)}%</Text>;
    return <Text style={styles.trendNeutral}>→ 0%</Text>;
  };

  const termPicker = (value, onChange) => (
    <View style={styles.pickerWrapper}>
      <Picker
        selectedValue={value}
        onValueChange={onChange}
        style={styles.picker}
        dropdownIconColor={isDarkMode ? '#FFF' : '#4A6FA5'}
      >
        {termsDesc.map(t => (
          <Picker.Item
            key={t.key}
            label={t.label}
            value={t.key}
            style={{
              color: isDarkMode ? '#FFF' : '#2C3E50',
              backgroundColor: isDarkMode ? '#23262F' : '#fff',
            }}
          />
        ))}
      </Picker>
    </View>
  );

  // --- Modals ---------------------------------------------------------------------

  const renderGoalSettingModal = () => (
    <Modal
      visible={isTargetModalVisible}
      animationType="slide"
      transparent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={() => setIsTargetModalVisible(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>Set Target Scores</Text>
          <ScrollView style={styles.modalScrollView} keyboardShouldPersistTaps="handled">
            {subjects.length === 0 ? (
              <Text style={styles.noDataText}>No subjects for this term yet.</Text>
            ) : subjects.map(subject => (
              <View key={subject} style={styles.modalRow}>
                <Text style={styles.modalLabel}>{subject}</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="0–100"
                  placeholderTextColor="#7F8C8D"
                  keyboardType="number-pad"
                  maxLength={3}
                  onChangeText={(text) => setTarget(subject, text)}
                  value={targetScores[subject]?.toString() || ''}
                  accessibilityLabel={`Target score for ${subject}`}
                />
              </View>
            ))}
          </ScrollView>
          <View style={styles.modalButtonContainer}>
            <TouchableOpacity
              style={[styles.modalButton, styles.saveButton]}
              onPress={() => setIsTargetModalVisible(false)}
            >
              <Text style={styles.buttonText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderSubjectAnalysisModal = () => (
    <Modal
      visible={!!selectedSubject}
      animationType="slide"
      transparent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={() => setSelectedSubject(null)}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>{selectedSubject?.subject_name} Analysis</Text>
          <ScrollView style={styles.modalScrollView}>
            <Text style={styles.sectionTitle}>Performance by Term:</Text>
            {selectedSubject?.scoresByTerm.map(item => (
              <View key={item.term} style={styles.termRow}>
                <Text style={styles.termLabel}>{item.term}:</Text>
                <Text style={[styles.termScore, { color: scoreColor(item.score) }]}>{item.score}%</Text>
              </View>
            ))}
            <Text style={styles.averageScore}>
              Average Score: {selectedSubject?.averageScore.toFixed(1)}%
            </Text>
          </ScrollView>
          <TouchableOpacity
            style={[styles.modalButton, styles.closeButton]}
            onPress={() => setSelectedSubject(null)}
          >
            <Text style={styles.buttonText}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const renderDownloadModal = () => (
    <Modal
      visible={isDownloadModalVisible}
      animationType="slide"
      transparent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={closeDownloadModal}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>Export Report</Text>
          {termPicker(downloadTermKey || selectedTermKey, setDownloadTermKey)}
          {isDownloading ? (
            <View style={styles.downloadingContainer}>
              <ActivityIndicator size="large" color="#4A6FA5" />
              <Text style={styles.downloadingText}>Generating report...</Text>
              <TouchableOpacity
                style={[styles.exportButton, styles.cancelExportButton, { marginTop: 10 }]}
                onPress={closeDownloadModal}
              >
                <Text style={styles.exportButtonText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.exportButtonsContainer}>
              <TouchableOpacity style={[styles.exportButton, styles.pdfButton]} onPress={() => handleExport('pdf')}>
                <Icon name="picture-as-pdf" size={20} color="#fff" />
                <Text style={styles.exportButtonText}>Export as PDF</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.exportButton, styles.csvButton]} onPress={() => handleExport('csv')}>
                <Icon name="grid-on" size={20} color="#fff" />
                <Text style={styles.exportButtonText}>Export as CSV</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.exportButton, styles.cancelExportButton]} onPress={closeDownloadModal}>
                <Text style={styles.exportButtonText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );

  // --- Screen states ------------------------------------------------------------

  const screenBg = isDarkMode ? '#181A20' : '#037f8c';

  if (loading) {
    return (
      <Screen maxWidth={900} background={screenBg}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={isDarkMode ? '#0984e3' : '#fff'} />
          <Text style={styles.loadingText}>Loading your progress...</Text>
        </View>
      </Screen>
    );
  }

  if (loadError && !student) {
    return (
      <Screen maxWidth={900} background={screenBg}>
        <View style={styles.loadingContainer}>
          <Icon name="cloud-off" size={48} color={isDarkMode ? '#0984e3' : '#fff'} />
          <Text style={styles.loadingText}>We couldn't load your progress.</Text>
          <TouchableOpacity style={[styles.modalButton, styles.saveButton, { marginTop: 16, flex: 0, paddingHorizontal: 32 }]} onPress={retry}>
            <Text style={styles.buttonText}>Try again</Text>
          </TouchableOpacity>
        </View>
      </Screen>
    );
  }

  const chartWidth = Math.max(chartAreaWidth, subjects.length * MIN_SLOT_WIDTH);
  const visibleReports = showAllSubjects ? termReports : termReports.slice(0, 5);
  const att = attendance.value;

  return (
    <Screen maxWidth={900} background={screenBg} keyboard>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.headerContainer}>
          <Text style={styles.headerTitle}>Academic Progress</Text>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => setIsDownloadModalVisible(true)}
              disabled={!termsAsc.length}
              accessibilityRole="button"
              accessibilityLabel="Export report"
            >
              <Icon name="download" size={24} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => setIsTargetModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Set target scores"
            >
              <Icon name="flag" size={24} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Term Selector */}
        {termsAsc.length > 0 ? (
          <View style={styles.termSelectorContainer}>
            <Text style={styles.sectionLabel}>Select Term</Text>
            {termPicker(selectedTermKey, setSelectedTermKey)}
          </View>
        ) : null}

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        >
          {loadError ? (
            <Text style={[styles.noDataText, { color: '#fff', marginBottom: 12 }]}>
              Couldn't refresh. Showing the last loaded data — pull down to try again.
            </Text>
          ) : null}

          {/* Performance Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>
                <Text style={styles.cardTitle}>Performance Overview</Text>
                <Icon name="insights" size={20} color={accent} style={{ marginLeft: 8 }} />
              </View>
              {selectedTerm ? <Text style={styles.termBadge}>{selectedTerm.label}</Text> : null}
            </View>
            <View onLayout={e => setChartAreaWidth(Math.floor(e.nativeEvent.layout.width))}>
              {termReports.length === 0 ? (
                <View style={styles.noDataContainer}>
                  <Icon name="error-outline" size={24} color="#7F8C8D" />
                  <Text style={styles.noDataText}>
                    {selectedTerm ? `No results yet for ${selectedTerm.label}` : 'No results yet'}
                  </Text>
                </View>
              ) : chartAreaWidth === 0 ? (
                <View style={{ height: CHART_HEIGHT }} />
              ) : (
                <ScrollView
                  horizontal
                  scrollEnabled={chartWidth > chartAreaWidth}
                  showsHorizontalScrollIndicator={chartWidth > chartAreaWidth}
                  accessible
                  accessibilityLabel={`Scores for ${selectedTerm?.label}: ${termReports.map(r => `${r.report_type} ${r.score}%`).join(', ')}`}
                >
                  <LineChart
                    data={{
                      labels: subjects,
                      datasets: [
                        { data: termReports.map(r => r.score), strokeWidth: 2 },
                        // invisible anchors so the y-axis always spans 0–100
                        { data: [100], withDots: false, color: () => 'transparent' },
                      ],
                    }}
                    width={chartWidth}
                    height={CHART_HEIGHT}
                    yAxisSuffix="%"
                    fromZero
                    segments={4}
                    chartConfig={{
                      backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
                      backgroundGradientFrom: isDarkMode ? '#23262F' : '#FFFFFF',
                      backgroundGradientTo: isDarkMode ? '#23262F' : '#FFFFFF',
                      decimalPlaces: 0,
                      color: (opacity = 1) =>
                        isDarkMode ? `rgba(9, 132, 227, ${opacity})` : `rgba(74, 111, 165, ${opacity})`,
                      labelColor: (opacity = 1) =>
                        isDarkMode ? `rgba(255,255,255,${opacity})` : `rgba(0,0,0,${opacity})`,
                      propsForDots: { r: 5, strokeWidth: 2, stroke: accent },
                      propsForLabels: { fontSize: 10 },
                    }}
                    formatXLabel={(label) => (label.length > 10 ? `${label.slice(0, 9)}…` : label)}
                    bezier
                    style={{ marginVertical: 4, borderRadius: 12 }}
                    renderDotContent={({ x, y, index, indexData }) => {
                      const report = termReports[index];
                      // skip the invisible 0–100 anchor series
                      if (!report || indexData !== report.score) return null;
                      return (
                        <Text
                          key={`dot-label-${index}`}
                          style={{
                            position: 'absolute',
                            left: x - 18,
                            top: y - 26,
                            width: 36,
                            textAlign: 'center',
                            color: scoreColor(report.score),
                            fontWeight: 'bold',
                            fontSize: 12,
                          }}
                        >
                          {report.score}%
                        </Text>
                      );
                    }}
                  />
                </ScrollView>
              )}
            </View>
          </View>

          {/* Subjects Card */}
          <View style={[styles.card, { marginBottom: 20 }]}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={styles.cardTitle}>Subject Performance</Text>
                <Icon name="bar-chart" size={20} color={accent} style={{ marginLeft: 8 }} />
              </View>
            </View>
            <View style={styles.tableHeader}>
              <Text style={[styles.headerCell, { flex: 2, textAlign: 'left' }]}>Subject</Text>
              <Text style={[styles.headerCell, { flex: 1 }]}>Score</Text>
              <Text style={[styles.headerCell, { flex: 1 }]}>Target</Text>
              <Text style={[styles.headerCell, { flex: 1 }]}>Trend</Text>
            </View>
            {termReports.length > 0 ? (
              visibleReports.map((report, index) => (
                <Pressable
                  key={report.report_type}
                  onPress={() => setSelectedSubject(analysisFor(report.report_type))}
                  accessibilityRole="button"
                  accessibilityLabel={`${report.report_type}, ${report.score} percent. View history`}
                  style={({ pressed }) => [
                    styles.tableRow,
                    index % 2 === 0 ? styles.evenRow : styles.oddRow,
                    pressed && { opacity: 0.6 },
                  ]}
                >
                  <View style={{ flex: 2, justifyContent: 'center' }}>
                    <Text style={[styles.cell, { textAlign: 'left', fontWeight: '500' }]}>{report.report_type}</Text>
                    {badges[report.report_type] ? <Text style={styles.badge}>{badges[report.report_type]}</Text> : null}
                  </View>
                  <View style={{ flex: 1, justifyContent: 'center' }}>
                    <Text style={[styles.cell, { textAlign: 'center', color: scoreColor(report.score), fontWeight: '600' }]}>
                      {report.score}%
                    </Text>
                  </View>
                  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={styles.cell}>{targetScores[report.report_type] ? `${targetScores[report.report_type]}%` : '—'}</Text>
                  </View>
                  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                    {trendView(report.report_type)}
                  </View>
                </Pressable>
              ))
            ) : (
              <View style={styles.noDataContainer}>
                <Icon name="error-outline" size={24} color="#7F8C8D" />
                <Text style={styles.noDataText}>
                  {selectedTerm ? `No data available for ${selectedTerm.label}` : 'No data available'}
                </Text>
              </View>
            )}
            {termReports.length > 5 && (
              <View style={{ alignItems: 'center', marginTop: 12 }}>
                <TouchableOpacity
                  style={{
                    paddingHorizontal: 24,
                    paddingVertical: 10,
                    backgroundColor: '#4A6FA5',
                    borderRadius: 20,
                    minWidth: 120,
                    alignItems: 'center',
                  }}
                  onPress={() => setShowAllSubjects(prev => !prev)}
                >
                  <Text style={{ color: '#fff', fontWeight: '600', fontSize: 15 }}>
                    {showAllSubjects ? 'View Less' : `View All (${termReports.length})`}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Attendance Card */}
          {selectedTerm ? (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={styles.cardTitle}>Attendance Summary</Text>
                  <Icon name="event-available" size={20} color={accent} style={{ marginLeft: 8 }} />
                </View>
                {attendance.status === 'loading' ? <ActivityIndicator size="small" color={accent} /> : null}
              </View>
              {attendance.status === 'error' ? (
                <Text style={styles.noDataText}>Couldn't load attendance. Pull down to try again.</Text>
              ) : !att ? (
                attendance.status === 'loading' ? null : <Text style={styles.noDataText}>No attendance data.</Text>
              ) : att.total === 0 ? (
                <Text style={styles.noDataText}>No attendance recorded for {selectedTerm.label} yet.</Text>
              ) : (
                <View style={styles.attendanceContent}>
                  <View style={styles.attendanceStats}>
                    <View style={styles.statItem}>
                      <Text style={styles.statValue}>{att.attended}</Text>
                      <Text style={styles.statLabel}>Sessions Attended</Text>
                    </View>
                    <View style={styles.statItem}>
                      <Text style={styles.statValue}>{att.total}</Text>
                      <Text style={styles.statLabel}>Sessions Recorded</Text>
                    </View>
                    <View style={styles.statItem}>
                      <Text style={[styles.statValue, { color: accent }]}>{att.rate.toFixed(1)}%</Text>
                      <Text style={styles.statLabel}>Attendance Rate</Text>
                    </View>
                  </View>
                  <View style={styles.progressBarContainer}>
                    <View
                      style={styles.progressBar}
                      accessibilityRole="progressbar"
                      accessibilityValue={{ min: 0, max: 100, now: Math.round(att.rate) }}
                    >
                      <View style={{ width: `${att.rate}%`, height: '100%', backgroundColor: accent, borderRadius: 5 }} />
                    </View>
                  </View>
                </View>
              )}
            </View>
          ) : null}
        </ScrollView>

        {renderGoalSettingModal()}
        {renderSubjectAnalysisModal()}
        {renderDownloadModal()}
      </View>
    </Screen>
  );
};

// Dynamic styles with dark mode support
const getStyles = (isDarkMode) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: isDarkMode ? '#181A20' : '#037f8c',
    paddingHorizontal: '3%',
    paddingTop: 8, // status bar space comes from <Screen maxWidth={900}>
    width: '100%',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDarkMode ? '#181A20' : '#037f8c',
    width: '100%',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: isDarkMode ? '#0984e3' : '#fff',
  },
  headerContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
    paddingHorizontal: 0,
    width: '100%',
    flexWrap: 'wrap',
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: isDarkMode ? '#0984e3' : '#fff',
    marginLeft: 0,
    flexShrink: 1,
    flexWrap: 'wrap',
    maxWidth: '70%',
  },
  headerActions: {
    flexDirection: 'row',
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  iconButton: {
    marginLeft: 16,
    padding: 8,
  },
  termSelectorContainer: {
    marginBottom: 20,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: isDarkMode ? '#0984e3' : '#fff',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: 4,
  },
  pickerWrapper: {
    backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
    borderRadius: 12,
    overflow: 'hidden',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  picker: {
    width: '100%',
    minHeight: 50,
    color: isDarkMode ? '#FFF' : '#2C3E50',
    backgroundColor: isDarkMode ? '#23262F' : '#fff', // dark in dark mode, white in light
  },
  card: {
    backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    width: '100%',
    maxWidth: 900,
    alignSelf: 'center',
    minWidth: 0,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: isDarkMode ? '#FFF' : '#2C3E50',
  },
  termBadge: {
    backgroundColor: isDarkMode ? '#181A20' : '#EAF2F8',
    color: isDarkMode ? '#0984e3' : '#4A6FA5',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    fontSize: 14,
    fontWeight: '500',
  },
  tableHeader: {
    flexDirection: 'row',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: isDarkMode ? '#23262F' : '#EAEDED',
    marginBottom: 8,
    width: '100%',
    minWidth: 0,
    flexWrap: 'wrap',
  },
  headerCell: {
    fontSize: 14,
    fontWeight: '600',
    color: isDarkMode ? '#BBB' : '#7F8C8D',
    flex: 1,
    textAlign: 'center',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 60,
  },
  tableScroll: {
    maxHeight: 300,
    width: '100%',
    minWidth: 0,
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 12,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: isDarkMode ? '#23262F' : '#F5F7FA',
    width: '100%',
    minWidth: 0,
    flexWrap: 'wrap',
  },
  evenRow: {
    backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
  },
  oddRow: {
    backgroundColor: isDarkMode ? '#181A20' : '#F9FAFC',
  },
  cell: {
    fontSize: 14,
    color: isDarkMode ? '#FFF' : '#2C3E50',
    textAlign: 'center',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 60,
  },
  scoreContainer: {
    flex: 1,
    alignItems: 'center',
    minWidth: 60,
  },
  targetContainer: {
    flex: 1,
    alignItems: 'center',
    minWidth: 60,
  },
  trendContainer: {
    flex: 1,
    alignItems: 'center',
    minWidth: 60,
  },
  badge: {
    fontSize: 12,
    color: isDarkMode ? '#0984e3' : '#4A6FA5',
    backgroundColor: isDarkMode ? '#23262F' : '#EAF2F8',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  trendUp: {
    color: '#28B463',
    fontSize: 14,
    fontWeight: '600',
  },
  trendDown: {
    color: '#E74C3C',
    fontSize: 14,
    fontWeight: '600',
  },
  trendNeutral: {
    color: isDarkMode ? '#BBB' : '#7F8C8D',
    fontSize: 14,
    fontWeight: '600',
  },
  noDataContainer: {
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noDataText: {
    fontSize: 16,
    color: isDarkMode ? '#BBB' : '#7F8C8D',
    marginTop: 10,
    textAlign: 'center',
  },
  attendanceContent: {
    marginTop: 10,
  },
  attendanceStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 15,
  },
  statItem: {
    alignItems: 'center',
    flex: 1,
  },
  statValue: {
    fontSize: 24,
    fontWeight: '700',
    color: isDarkMode ? '#FFF' : '#2C3E50',
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 12,
    color: isDarkMode ? '#BBB' : '#7F8C8D',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  progressBarContainer: {
    marginTop: 5,
  },
  progressBar: {
    height: 8,
    backgroundColor: isDarkMode ? '#23262F' : '#EAEDED',
    borderRadius: 4,
    overflow: 'hidden',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  modalContainer: {
    backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    width: '96%',
    maxWidth: 420,
    minWidth: 0,
    maxHeight: '80%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 5,
    alignSelf: 'center',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: isDarkMode ? '#0984e3' : '#2C3E50',
    marginBottom: 20,
    textAlign: 'center',
  },
  modalScrollView: {
    marginBottom: 20,
  },
  modalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalLabel: {
    flex: 1,
    color: isDarkMode ? '#FFF' : '#2C3E50',
    fontSize: 16,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: isDarkMode ? '#444' : '#D6DBDF',
    borderRadius: 8,
    padding: 12,
    width: 100,
    textAlign: 'center',
    fontSize: 16,
    color: isDarkMode ? '#FFF' : '#2C3E50',
    backgroundColor: isDarkMode ? '#181A20' : '#fff',
  },
  modalButtonContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 20,
  },
  modalButton: {
    padding: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    marginHorizontal: 5,
    flexDirection: 'row',
  },
  saveButton: {
    backgroundColor: '#4A6FA5',
  },
  cancelButton: {
    backgroundColor: isDarkMode ? '#23262F' : '#7F8C8D',
  },
  closeButton: {
    backgroundColor: '#4A6FA5',
    width: '100%',
  },
  buttonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 16,
    marginLeft: 8,
  },
  sectionTitle: {
    fontWeight: '600',
    fontSize: 16,
    color: isDarkMode ? '#FFF' : '#2C3E50',
    marginBottom: 12,
  },
  termRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingVertical: 8,
  },
  termLabel: {
    color: isDarkMode ? '#FFF' : '#2C3E50',
    fontSize: 16,
  },
  termScore: {
    fontWeight: '600',
    color: isDarkMode ? '#0984e3' : '#4A6FA5',
    fontSize: 16,
  },
  averageScore: {
    fontWeight: '600',
    marginTop: 16,
    color: '#28B463',
    fontSize: 18,
    textAlign: 'center',
  },
  downloadingContainer: {
    alignItems: 'center',
    padding: 20,
  },
  downloadingText: {
    marginTop: 10,
    color: isDarkMode ? '#BBB' : '#7F8C8D',
  },
  exportButtonsContainer: {
    marginTop: 16,
  },
  exportButton: {
    padding: 14,
    borderRadius: 8,
    marginBottom: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  pdfButton: {
    backgroundColor: '#E74C3C',
  },
  csvButton: {
    backgroundColor: '#28B463',
  },
  cancelExportButton: {
    backgroundColor: isDarkMode ? '#23262F' : '#7F8C8D',
  },
  exportButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 16,
    marginLeft: 8,
  },
  subjectAnalysisContainer: {
    padding: 16,
  },
  analysisHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  analysisTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: isDarkMode ? '#FFF' : '#2C3E50',
  },
  analysisSubtitle: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#7F8C8D',
    marginBottom: 8,
  },
  trendIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  performanceChartContainer: {
    height: 200,
    marginVertical: 16,
  },
  performanceMetrics: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: 16,
    width: '100%',
    flexWrap: 'wrap',
  },
  metricCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#F5F7FA',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    width: '30%',
    minWidth: 100,
    maxWidth: 200,
    marginBottom: 8,
    marginHorizontal: 4,
    flexGrow: 1,
    flexShrink: 1,
  },
});

export default ProgressScreen;
