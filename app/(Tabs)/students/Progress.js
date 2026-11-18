import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, TouchableOpacity, Modal, TextInput, Alert, useWindowDimensions } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { LineChart } from 'react-native-chart-kit';
import Icon from 'react-native-vector-icons/MaterialIcons';
import * as Notifications from 'expo-notifications';
import supabase from '../../supabase';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import * as MediaLibrary from 'expo-media-library';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme
import AsyncStorage from '@react-native-async-storage/async-storage';
import Screen from '../../../components/layout/Screen';

const ProgressScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode); // <-- This line is required
  const { width: windowWidth } = useWindowDimensions();

  const [selectedTerm, setSelectedTerm] = useState('Term 1');
  const [subjects, setSubjects] = useState([]);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [userData, setUserData] = useState(null);
  const [chartData, setChartData] = useState(null);
  const [targetScores, setTargetScores] = useState({});
  const [subjectTrends, setSubjectTrends] = useState({});
  const [attendance, setAttendance] = useState(null);
  const [isTargetModalVisible, setIsTargetModalVisible] = useState(false);
  const [isSubjectModalVisible, setIsSubjectModalVisible] = useState(false);
  const [isDownloadModalVisible, setIsDownloadModalVisible] = useState(false);
  const [selectedDownloadTerm, setSelectedDownloadTerm] = useState('Term 1');
  const [isDownloading, setIsDownloading] = useState(false);
  const [badges, setBadges] = useState({});
  const [selectedSubject, setSelectedSubject] = useState(null); // Add this line
  const [showAllSubjects, setShowAllSubjects] = useState(false);
  const terms = ['Term 1', 'Term 2', 'Term 3'];

  // Notification setup
  useEffect(() => {
    const setupNotifications = async () => {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Notifications permission not granted');
      }

      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: true,
        }),
      });

      const checkForNewResults = async () => {
        const { data: { user } } = await supabase.auth.getUser();
        const { data: latestReport } = await supabase
          .from('reports')
          .select('created_at')
          .eq('adm_no', user.user_metadata.adm_no)
          .order('created_at', { ascending: false })
          .limit(1)
          .single();

        if (latestReport) {
          const lastChecked = await AsyncStorage.getItem('lastReportCheck');
          if (!lastChecked || new Date(latestReport.created_at) > new Date(lastChecked)) {
            await Notifications.scheduleNotificationAsync({
              content: {
                title: 'New Results Available!',
                body: 'Your latest academic results have been published.',
              },
              trigger: null,
            });
            await AsyncStorage.setItem('lastReportCheck', new Date().toISOString());
          }
        }
      };

      const interval = setInterval(checkForNewResults, 60 * 60 * 1000);
      return () => clearInterval(interval);
    };

    setupNotifications();
  }, []);

  // Fetch all data for the selected term
  const fetchTermData = async (term) => {
    try {
      setLoading(true);
      // Always use the student's adm_no from supabase user metadata
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const admNo = user.user_metadata.adm_no; // <-- use adm_no for all queries

      // 2. Fetch student record by adm_no
      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('*')
        .eq('adm_no', admNo)
        .single();
      if (studentError) throw studentError;

      // 3. Fetch reports for the selected term
      const { data: reportsData, error: reportsError } = await supabase
        .from('reports')
        .select('*')
        .eq('adm_no', admNo)
        .ilike('period', term); // <-- case-insensitive

      // 4. Fetch attendance for the selected term
      const { data: attendanceData, error: attendanceError } = await supabase
        .from('attendance')
        .select('*')
        .eq('adm_no', admNo)
        .ilike('term', term); // <-- case-insensitive

      // 5. Fetch school calendar for opening/closing dates for the term
      const { data: calendarData, error: calendarError } = await supabase
        .from('school_calendar')
        .select('opening_date, closing_date')
        .ilike('term_name', term) // <-- case-insensitive
        .maybeSingle();

      // 6. Calculate total days in term from calendar
      let totalDays = undefined;
      if (calendarData?.opening_date && calendarData?.closing_date) {
        const opening = new Date(calendarData.opening_date);
        const closing = new Date(calendarData.closing_date);
        totalDays = Math.floor((closing - opening) / (1000 * 60 * 60 * 24)) + 1;
      }

      // 7. Set state for subjects, reports, attendance, and chart data
      // --- Fallback: Show popup if no records found ---
      if ((!reportsData || reportsData.length === 0) && (!attendanceData || attendanceData.length === 0)) {
        Alert.alert('No Records', `No records found for ${term}.`);
      }

      const uniqueSubjects = [...new Set(reportsData.map(report => report.report_type))];

      // Calculate trends for all subjects
      const trends = {};
      for (const subject of uniqueSubjects) {
        const analysis = await fetchSubjectAnalysis(subject);
        if (analysis) {
          trends[subject] = analysis;
        }
      }
      setSubjectTrends(trends);

      setUserData({
        student: studentData,
        reports: reportsData,
      });
      setSubjects(uniqueSubjects);
      setReports(reportsData);

      // Use attendanceData[0] but override total_days if calendar provided
      if (!attendanceError && attendanceData[0]) {
        setAttendance({
          ...attendanceData[0],
          total_days: totalDays !== undefined ? totalDays : attendanceData[0].total_days
        });
      } else {
        setAttendance(null);
      }

      // Ensure chart data is always valid numbers
      setChartData({
        labels: uniqueSubjects,
        datasets: [
          {
            data: uniqueSubjects.map(subject => {
              const report = reportsData.find(r => r.report_type === subject);
              const score = Number.isFinite(report?.score) ? report.score : 0;
              // Clamp to 0–100 range
              return Math.max(0, Math.min(100, score));
            }),
            color: (opacity = 1) => `rgba(74, 111, 165, ${opacity})`,
            strokeWidth: 2,
          },
        ],
      });
    } catch (error) {
      console.error('Error fetching term data:', error);
      Alert.alert('Error', 'Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  // Calculate badges when reports change
  useEffect(() => {
    if (reports.length > 0) {
      const newBadges = {};
      reports.forEach(report => {
        if (report.score >= 90) {
          newBadges[report.report_type] = `${report.report_type} Master`;
        } else if (report.score >= 80) {
          newBadges[report.report_type] = `${report.report_type} Expert`;
        } else if (report.score >= 70) {
          newBadges[report.report_type] = `${report.report_type} Achiever`;
        }
      });
      setBadges(newBadges);
    }
  }, [reports]);

  // Fetch data when term changes
  useEffect(() => {
    fetchTermData(selectedTerm);
  }, [selectedTerm]);

  // Fetch subject analysis across all terms
  const fetchSubjectAnalysis = async (subjectName) => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      const { data: reportsData, error: reportsError } = await supabase
        .from('reports')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .eq('report_type', subjectName)
        .order('period', { ascending: true });

      if (reportsError) throw reportsError;

      const scoresByTerm = reportsData.map(report => ({
        term: report.period,
        score: report.score,
      }));

      const averageScore = scoresByTerm.length > 0 
        ? scoresByTerm.reduce((sum, report) => sum + report.score, 0) / scoresByTerm.length
        : 0;

      // Calculate trend
      let trend = null;
      if (scoresByTerm.length >= 2) {
        const lastScore = scoresByTerm[scoresByTerm.length - 1].score;
        const prevScore = scoresByTerm[scoresByTerm.length - 2].score;
        trend = lastScore - prevScore;
      }

      return {
        subject_name: subjectName,
        scoresByTerm,
        averageScore,
        trend
      };
    } catch (error) {
      console.error('Error fetching subject analysis:', error);
      return null;
    }
  };

  // Get trend indicator for a subject
  const getTrendIndicator = (subject) => {
    const trendData = subjectTrends[subject];
    if (!trendData || trendData.trend === null) return null;
    
    const difference = trendData.trend;
    
    if (difference > 0) {
      return <Text style={styles.trendUp}>↑ {Math.abs(difference)}%</Text>;
    } else if (difference < 0) {
      return <Text style={styles.trendDown}>↓ {Math.abs(difference)}%</Text>;
    }
    return <Text style={styles.trendNeutral}>→ 0%</Text>;
  };

  // Helper: Get all terms in correct order
  const getOrderedTerms = (allPeriods) => {
    // Example: ['Term 1', 'Term 2', 'Term 3']
    // If periods are not standard, sort by date or string
    const unique = Array.from(new Set(allPeriods));
    return unique.sort((a, b) => {
      // Try to extract number, fallback to string compare
      const numA = parseInt(a.replace(/\D/g, ''), 10);
      const numB = parseInt(b.replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return a.localeCompare(b);
    });
  };

  // Helper: Get trend for a subject up to and including the selected term
  const getDownloadTrend = async (subject, selectedTerm) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data: reportsData } = await supabase
      .from('reports')
      .select('period, score')
      .eq('adm_no', user.user_metadata.adm_no)
      .eq('report_type', subject)
      .order('period', { ascending: true });

    if (!reportsData || reportsData.length < 2) return null;

    // Only consider reports up to and including the selected term
    const allTerms = getOrderedTerms(reportsData.map(r => r.period));
    const termIdx = allTerms.indexOf(selectedTerm);
    if (termIdx < 1) return null; // Need at least 2 terms

    // Find the two most recent reports up to selectedTerm
    const relevantTerms = allTerms.slice(0, termIdx + 1);
    const filtered = reportsData.filter(r => relevantTerms.includes(r.period));
    if (filtered.length < 2) return null;

    const lastScore = filtered[filtered.length - 1].score;
    const prevScore = filtered[filtered.length - 2].score;
    if (!Number.isFinite(lastScore) || !Number.isFinite(prevScore)) return null;
    return lastScore - prevScore;
  };

  // (Optional) Helper: Get target score for a subject and term
  const getTargetScore = (subject, term, targetScores) => {
    // If you want to support per-term targets, use: targetScores?.[term]?.[subject]
    // For now, fallback to global:
    return targetScores[subject] || 'N/A';
  };

  // Add a ref to track if export is cancelled
  const exportCancelledRef = React.useRef(false);

  // Handle export
  const handleExport = async (format) => {
    setIsDownloading(true);
    exportCancelledRef.current = false;
    try {
      // Get the data for the selected download term
      const { data: { user } } = await supabase.auth.getUser();
      if (exportCancelledRef.current) return setIsDownloading(false);

      const { data: downloadReports } = await supabase
        .from('reports')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .ilike('period', selectedDownloadTerm);

      if (exportCancelledRef.current) return setIsDownloading(false);

      const { data: downloadAttendance } = await supabase
        .from('attendance')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .ilike('term', selectedDownloadTerm);

      if (exportCancelledRef.current) return setIsDownloading(false);

      // Defensive: If no reports, show error and abort
      if (!downloadReports || downloadReports.length === 0) {
        Alert.alert('No Data', 'No report data found for the selected term.');
        setIsDownloading(false);
        return;
      }

      // Defensive: If attendance data missing, set attendanceRate to 'N/A'
      let attendanceRate = 'N/A';
      if (downloadAttendance?.[0] && Number(downloadAttendance[0].total_days) > 0) {
        attendanceRate = ((downloadAttendance[0].attendance / downloadAttendance[0].total_days) * 100).toFixed(1) + '%';
      }

      // Calculate trends for each subject in downloadReports
      const trendsBySubject = {};
      for (const report of downloadReports) {
        if (exportCancelledRef.current) {
          setIsDownloading(false);
          Alert.alert('Export Cancelled', 'The export process was cancelled.');
          return;
        }
        trendsBySubject[report.report_type] = await getDownloadTrend(report.report_type, selectedDownloadTerm);
      }

      // Defensive: Check for malformed report data
      const safeReports = downloadReports.filter(r =>
        r && typeof r.report_type === 'string' && Number.isFinite(r.score)
      );

      // Create HTML content for PDF
      const htmlContent = `
        <html>
          <head>
            <style>
              body { font-family: Arial, sans-serif; padding: 20px; }
              h1 { color: #4A6FA5; text-align: center; }
              h2 { color: #2C3E50; margin-top: 20px; }
              table { width: 100%; border-collapse: collapse; margin-top: 10px; }
              th { background-color: #4A6FA5; color: white; padding: 10px; text-align: left; }
              td { padding: 8px; border-bottom: 1px solid #ddd; }
              .good { color: #28B463; }
              .average { color: #F39C12; }
              .poor { color: #E74C3C; }
              .footer { margin-top: 30px; font-size: 12px; color: #7F8C8D; text-align: center; }
            </style>
          </head>
          <body>
            <h1>Academic Report - ${selectedDownloadTerm}</h1>
            <h2>Student Information</h2>
            <p><strong>Name:</strong> ${userData?.student?.name || 'N/A'}</p>
            <p><strong>Admission No:</strong> ${userData?.student?.adm_no || 'N/A'}</p>
              
            <h2>Subject Performance</h2>
            <table>
              <tr>
                <th>Subject</th>
                <th>Score</th>
                <th>Target</th>
                <th>Trend</th>
              </tr>
              ${safeReports.map(report => `
                <tr>
                  <td>${report.report_type}</td>
                  <td class="${report.score >= 70 ? 'good' : report.score >= 50 ? 'average' : 'poor'}">
                    ${report.score}%
                  </td>
                  <td>${getTargetScore(report.report_type, selectedDownloadTerm, targetScores)}</td>
                  <td>
                    ${trendsBySubject[report.report_type] > 0 ? '↑' : 
                      trendsBySubject[report.report_type] < 0 ? '↓' : '→'}
                    ${trendsBySubject[report.report_type] !== null && trendsBySubject[report.report_type] !== undefined ? 
                      Math.abs(trendsBySubject[report.report_type]) + '%' : 'N/A'}
                  </td>
                </tr>
              `).join('')}
            </table>
            
            ${downloadAttendance?.[0] ? `
              <h2>Attendance</h2>
              <p>Present: ${downloadAttendance[0].attendance ?? 'N/A'} days</p>
              <p>Total: ${downloadAttendance[0].total_days ?? 'N/A'} days</p>
              <p>Rate: ${attendanceRate}</p>
            ` : ''}
            
            <div class="footer">
              <p>Generated on ${new Date().toLocaleDateString()}</p>
            </div>
          </body>
        </html>
      `;

      if (exportCancelledRef.current) {
        setIsDownloading(false);
        Alert.alert('Export Cancelled', 'The export process was cancelled.');
        return;
      }

      if (format === 'pdf') {
        try {
          const { uri } = await Print.printToFileAsync({
            html: htmlContent,
            width: 612,
            height: 792,
          });
          if (exportCancelledRef.current) {
            setIsDownloading(false);
            Alert.alert('Export Cancelled', 'The export process was cancelled.');
            return;
          }
          const { status } = await MediaLibrary.requestPermissionsAsync();
          if (status === 'granted') {
            try {
              const asset = await MediaLibrary.createAssetAsync(uri);
              await MediaLibrary.createAlbumAsync('Reports', asset, false);
              Alert.alert(
                'PDF Saved',
                `The report has been saved to your device's media library.`,
                [{ text: 'OK', onPress: () => setIsDownloadModalVisible(false) }]
              );
            } catch (err) {
              // If saving to media library fails, offer sharing as fallback
              Alert.alert(
                'Failed to Save PDF',
                'Could not save PDF to media library. Would you like to share or open it instead?',
                [
                  { text: 'Share', onPress: () => Sharing.shareAsync(uri) },
                  { text: 'OK', onPress: () => setIsDownloadModalVisible(false) }
                ]
              );
            }
          } else {
            try {
              Alert.alert(
                'PDF Generated',
                `The report has been generated but couldn't be saved to your gallery.`,
                [
                  { text: 'View', onPress: () => Sharing.shareAsync(uri) },
                  { text: 'OK', onPress: () => setIsDownloadModalVisible(false) }
                ]
              );
            } catch (err) {
              Alert.alert('Error', 'Failed to share PDF.');
            }
          }
        } catch (err) {
          Alert.alert('Error', 'Failed to generate PDF.');
        }
      } else {
        // Generate CSV
        let csvContent = 'Subject,Score,Target,Trend\n';
        safeReports.forEach(report => {
          const trend = trendsBySubject[report.report_type];
          const trendSymbol = trend > 0 ? '↑' : trend < 0 ? '↓' : '→';
          const trendValue = trend !== null && trend !== undefined ? `${trendSymbol} ${Math.abs(trend)}%` : 'N/A';
          csvContent += `${report.report_type},${report.score},${getTargetScore(report.report_type, selectedDownloadTerm, targetScores)},${trendValue}\n`;
        });

        if (downloadAttendance?.[0]) {
          csvContent += `\nAttendance,${downloadAttendance[0].attendance ?? 'N/A'},${downloadAttendance[0].total_days ?? 'N/A'},${attendanceRate}`;
        }

        try {
          const uri = `${FileSystem.documentDirectory}report_${selectedDownloadTerm}.csv`;
          await FileSystem.writeAsStringAsync(uri, csvContent, {
            encoding: FileSystem.EncodingType.UTF8,
          });
          if (exportCancelledRef.current) {
            setIsDownloading(false);
            Alert.alert('Export Cancelled', 'The export process was cancelled.');
            return;
          }
          Alert.alert(
            'CSV Saved',
            `The report has been saved as CSV.`,
            [
              { text: 'Share', onPress: () => Sharing.shareAsync(uri) },
              { text: 'OK', onPress: () => setIsDownloadModalVisible(false) }
            ]
          );
        } catch (err) {
          Alert.alert('Error', 'Failed to generate or save CSV.');
        }
      }
    } catch (error) {
      Alert.alert('Error', `Failed to export ${format.toUpperCase()}`);
    } finally {
      setIsDownloading(false);
    }
  };

  // Render goal setting modal
  const renderGoalSettingModal = () => (
    <Modal visible={isTargetModalVisible} animationType="slide" transparent>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>Set Target Scores</Text>
          <ScrollView style={styles.modalScrollView}>
            {subjects.map(subject => (
              <View key={subject} style={styles.modalRow}>
                <Text style={styles.modalLabel}>{subject}</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="Target"
                  keyboardType="numeric"
                  onChangeText={(text) => setTargetScores(prev => ({
                    ...prev,
                    [subject]: text
                  }))}
                  value={targetScores[subject]?.toString() || ''}
                />
              </View>
            ))}
          </ScrollView>
          <View style={styles.modalButtonContainer}>
            <TouchableOpacity 
              style={[styles.modalButton, styles.saveButton]}
              onPress={() => {
                setIsTargetModalVisible(false);
                Alert.alert('Success', 'Target scores saved');
              }}
            >
              <Text style={styles.buttonText}>Save Targets</Text>
            </TouchableOpacity>
            <TouchableOpacity 
              style={[styles.modalButton, styles.cancelButton]}
              onPress={() => setIsTargetModalVisible(false)}
            >
              <Text style={styles.buttonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  // Render subject analysis modal
  const renderSubjectAnalysisModal = () => (
    <Modal visible={isSubjectModalVisible} animationType="slide" transparent>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>{selectedSubject?.subject_name} Analysis</Text>
          <ScrollView style={styles.modalScrollView}>
            <Text style={styles.sectionTitle}>Performance by Term:</Text>
            {selectedSubject?.scoresByTerm.map((term, index) => (
              <View key={index} style={styles.termRow}>
                <Text style={styles.termLabel}>{term.term}:</Text>
                <Text style={styles.termScore}>{term.score}%</Text>
              </View>
            ))}
            <Text style={styles.averageScore}>
              Average Score: {selectedSubject?.averageScore.toFixed(1)}%
            </Text>
          </ScrollView>
          <TouchableOpacity 
            style={[styles.modalButton, styles.closeButton]}
            onPress={() => setIsSubjectModalVisible(false)}
          >
            <Text style={styles.buttonText}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  // Render download modal
  const renderDownloadModal = () => (
    <Modal visible={isDownloadModalVisible} animationType="slide" transparent>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContainer}>
          <Text style={styles.modalTitle}>Export Report</Text>
          <View style={styles.pickerWrapper}>
            <Picker
              selectedValue={selectedDownloadTerm}
              onValueChange={setSelectedDownloadTerm}
              style={styles.picker}
              dropdownIconColor={isDarkMode ? "#FFF" : "#4A6FA5"}
            >
              {terms.map(term => (
                <Picker.Item
                  key={term}
                  label={term}
                  value={term}
                  style={{
                    color: isDarkMode ? '#FFF' : '#2C3E50',
                    backgroundColor: isDarkMode ? '#23262F' : '#fff',
                  }}
                />
              ))}
            </Picker>
          </View>
          {isDownloading ? (
            <View style={styles.downloadingContainer}>
              <ActivityIndicator size="large" color="#4A6FA5" />
              <Text style={styles.downloadingText}>Generating report...</Text>
              <TouchableOpacity
                style={[styles.exportButton, styles.cancelExportButton, { marginTop: 10 }]}
                onPress={() => {
                  exportCancelledRef.current = true;
                  setIsDownloadModalVisible(false);
                  setIsDownloading(false);
                }}
              >
                <Text style={styles.exportButtonText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.exportButtonsContainer}>
              <TouchableOpacity
                style={[styles.exportButton, styles.pdfButton]}
                onPress={() => handleExport('pdf')}
              >
                <Icon name="picture-as-pdf" size={20} color="#fff" />
                <Text style={styles.exportButtonText}>Export as PDF</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.exportButton, styles.csvButton]}
                onPress={() => handleExport('csv')}
              >
                <Icon name="grid-on" size={20} color="#fff" />
                <Text style={styles.exportButtonText}>Export as CSV</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.exportButton, styles.cancelExportButton]}
                onPress={() => {
                  exportCancelledRef.current = true;
                  setIsDownloadModalVisible(false);
                  setIsDownloading(false);
                }}
              >
                <Text style={styles.exportButtonText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );

  // Load target scores from AsyncStorage on mount
  useEffect(() => {
    const loadTargets = async () => {
      try {
        const stored = await AsyncStorage.getItem('targetScores');
        if (stored) setTargetScores(JSON.parse(stored));
      } catch {}
    };
    loadTargets();
  }, []);

  // Save target scores to AsyncStorage when changed
  useEffect(() => {
    AsyncStorage.setItem('targetScores', JSON.stringify(targetScores)).catch(() => {});
  }, [targetScores]);

  // Helper to determine if chart needs scrolling
  const chartNeedsScroll = subjects.length > 6;

  if (loading) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#037f8c'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? "#0984e3" : "#037f8c"} />
        <Text style={styles.loadingText}>Loading {selectedTerm} data...</Text>
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#037f8c'} keyboard>
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.headerContainer}>
        <Text style={styles.headerTitle}>Academic Progress</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity 
            style={styles.iconButton}
            onPress={() => setIsDownloadModalVisible(true)}
          >
            <Icon name="download" size={24} color="#fff" />
          </TouchableOpacity>
          <TouchableOpacity 
            style={styles.iconButton}
            onPress={() => setIsTargetModalVisible(true)}
            accessibilityLabel="Add/Edit Targets"
          >
            <Icon name="add" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Term Selector */}
      <View style={styles.termSelectorContainer}>
        <Text style={styles.sectionLabel}>Select Term</Text>
        <View style={styles.pickerWrapper}>
          <Picker
            selectedValue={selectedTerm}
            onValueChange={setSelectedTerm}
            style={styles.picker}
            dropdownIconColor={isDarkMode ? "#FFF" : "#4A6FA5"}
          >
            {terms.map(term => (
              <Picker.Item 
                key={term} 
                label={term} 
                value={term} 
                style={{
                  color: isDarkMode ? '#FFF' : '#2C3E50',
                  backgroundColor: isDarkMode ? '#23262F' : '#fff',
                }}
              />
            ))}
          </Picker>
        </View>
      </View>

      {/* Scrollable Cards Section */}
      <ScrollView
        style={{ flex: 1, backgroundColor: isDarkMode ? '#181A20' : '#037f8c' }}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 }}
        nestedScrollEnabled={true}
      >
        {/* Performance Card */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.cardTitle}>Performance Overview</Text>
              <Icon name="insights" size={20} color={isDarkMode ? '#0984e3' : '#4A6FA5'} style={{ marginLeft: 8 }} />
            </View>
            <Text style={styles.termBadge}>{selectedTerm}</Text>
          </View>
          {/* Always render chart in a horizontal ScrollView for swiping */}
          {chartData && chartData.datasets[0].data.some(v => typeof v === 'number' && isFinite(v) && v !== 0) ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ minWidth: Math.max(600, subjects.length * 100), paddingBottom: 8 }}>
              <View style={{ minWidth: Math.max(600, subjects.length * 100) }}>
                {/* We create a NEW dataset that includes 0 and 100 as anchors */}
                {(() => {
                  const originalLabels = chartData.labels || [];
                  const originalScores = chartData.datasets[0].data || [];
                  // No anchor points, just use real subjects and scores
                  return (
                    <LineChart
                      data={{
                        labels: originalLabels,
                        datasets: [
                          {
                            data: originalScores,
                            color: chartData.datasets[0].color,
                            strokeWidth: chartData.datasets[0].strokeWidth,
                          },
                        ],
                      }}
                      width={Math.max(600, subjects.length * 100)}
                      height={220}
                      yAxisLabel=""
                      yAxisSuffix="%"
                      fromZero={true}
                      yAxisInterval={25}
                      segments={4} // 0, 25, 50, 75, 100
                      chartConfig={{
                        backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
                        backgroundGradientFrom: isDarkMode ? '#23262F' : '#FFFFFF',
                        backgroundGradientTo: isDarkMode ? '#23262F' : '#FFFFFF',
                        decimalPlaces: 0,
                        color: (opacity = 1) =>
                          isDarkMode
                            ? `rgba(9, 132, 227, ${opacity})`
                            : `rgba(74, 111, 165, ${opacity})`,
                        labelColor: (opacity = 1) =>
                          isDarkMode
                            ? `rgba(255,255,255,${opacity})`
                            : `rgba(0,0,0,${opacity})`,
                        style: {
                          borderRadius: 16,
                        },
                        propsForDots: {
                          r: 5,
                          strokeWidth: 2,
                          stroke: isDarkMode ? '#0984e3' : '#4A6FA5',
                        },
                        propsForLabels: {
                          fontSize: 10,
                          textAlign: 'center',
                        },
                        formatYLabel: (value) => `${value}%`,
                        horizontalGridLines: {
                          color: isDarkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
                        },
                        contentInset: { top: 10, bottom: 10 },
                      }}
                      bezier
                      style={{
                        marginVertical: 4,
                        borderRadius: 12,
                        alignSelf: 'stretch',
                        minWidth: Math.max(600, subjects.length * 100),
                        maxWidth: 900,
                      }}
                      renderDotContent={({ x, y, index, indexData }) => {
                        const realIndex = index;
                        if (!subjects[realIndex]) return null;
                        const report = reports.find(r => r.report_type === subjects[realIndex]);
                        return (
                          <Text
                            key={`dot-label-${realIndex}`}
                            style={{
                              position: 'absolute',
                              left: x - 16,
                              top: y - 28,
                              width: 32,
                              textAlign: 'center',
                              color: report?.score >= 70 ? '#28B463' : report?.score >= 50 ? '#F39C12' : '#E74C3C',
                              fontWeight: 'bold',
                              fontSize: 13,
                              backgroundColor: 'rgba(255,255,255,0.85)',
                              borderRadius: 6,
                              overflow: 'hidden',
                              paddingHorizontal: 2,
                            }}
                          >
                            {report ? `${report.score}%` : 'N/A'}
                          </Text>
                        );
                      }}
                    />
                  );
                })()}
              </View>
            </ScrollView>
          ) : (
            <View style={styles.noDataContainer}>
              <Icon name="error-outline" size={24} color="#7F8C8D" />
              <Text style={styles.noDataText}>No chart data available for {selectedTerm}</Text>
            </View>
          )}
        </View>

        {/* Subjects Card */}
        <View style={[styles.card, { marginBottom: 20 }]}> 
          <View style={styles.cardHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={styles.cardTitle}>Subject Performance</Text>
              <Icon name="bar-chart" size={20} color={isDarkMode ? '#0984e3' : '#4A6FA5'} style={{ marginLeft: 8 }} />
            </View>
          </View>
          <ScrollView
            style={{ maxHeight: 600 }}
            contentContainerStyle={{ flexGrow: 1 }}
            nestedScrollEnabled={true}
          >
            <View>
              <View className="tableHeader" style={styles.tableHeader}>
                <Text style={[styles.headerCell, { flex: 2, textAlign: 'left' }]}>Subject</Text>
                <Text style={[styles.headerCell, { flex: 1 }]}>Score</Text>
                <Text style={[styles.headerCell, { flex: 1 }]}>Target</Text>
                <Text style={[styles.headerCell, { flex: 1 }]}>Trend</Text>
              </View>
              {subjects.length > 0 ? (
                (showAllSubjects ? subjects : subjects.slice(0, 5)).map((subject, index) => {
                  const report = reports.find(r => r.report_type === subject);
                  return (
                    <View
                      key={`${subject}-${index}`}
                      style={[
                        styles.tableRow,
                        index % 2 === 0 ? styles.evenRow : styles.oddRow
                      ]}
                    >
                      {/* Subject */}
                      <View style={{ flex: 2, flexDirection: 'column', justifyContent: 'center' }}>
                        <Text style={[styles.cell, { textAlign: 'left', fontWeight: '500' }]}>{subject}</Text>
                        {badges[subject] && (
                          <Text style={styles.badge}>{badges[subject]}</Text>
                        )}
                      </View>
                      {/* Score */}
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.cell,
                            {
                              textAlign: 'center',
                              color: report?.score >= 70
                                ? '#28B463'
                                : report?.score >= 50
                                ? '#F39C12'
                                : '#E74C3C',
                              fontWeight: '600'
                            }
                          ]}
                        >
                          {report ? `${report.score}%` : 'N/A'}
                        </Text>
                      </View>
                      {/* Target */}
                      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={styles.cell}>
                          {targetScores[subject] || 'N/A'}
                        </Text>
                      </View>
                      {/* Trend */}
                      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                        {getTrendIndicator(subject)}
                      </View>
                    </View>
                  );
                })
              ) : (
                <View style={styles.noDataContainer}>
                  <Icon name="error-outline" size={24} color="#7F8C8D" />
                  <Text style={styles.noDataText}>No data available for {selectedTerm}</Text>
                </View>
              )}
            </View>
          </ScrollView>
          {subjects.length > 5 && (
            <View style={{ alignItems: 'center', marginTop: 12 }}>
              <TouchableOpacity
                style={{
                  paddingHorizontal: 24,
                  paddingVertical: 10,
                  backgroundColor: '#4A6FA5',
                  borderRadius: 20,
                  minWidth: 120,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onPress={() => setShowAllSubjects(prev => !prev)}
              >
                <Text style={{ color: '#fff', fontWeight: '600', fontSize: 15 }}>
                  {showAllSubjects ? 'View Less' : 'View All'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Attendance Card */}
        {attendance && attendance.total_days > 0 ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={styles.cardTitle}>Attendance Summary</Text>
                <Icon name="event-available" size={20} color={isDarkMode ? '#0984e3' : '#4A6FA5'} style={{ marginLeft: 8 }} />
              </View>
            </View>
            <View style={styles.attendanceContent}>
              <View style={styles.attendanceStats}>
                <View style={styles.statItem}>
                  <Text style={styles.statValue}>{attendance.attendance}</Text>
                  <Text style={styles.statLabel}>Days Present</Text>
                </View>
                <View style={styles.statItem}>
                  <Text style={styles.statValue}>{attendance.total_days}</Text>
                  <Text style={styles.statLabel}>Total Days</Text>
                </View>
                <View style={styles.statItem}>
                  <Text style={[styles.statValue, { color: '#4A6FA5' }]}>
                    {
                      attendance.total_days > 0
                        ? ((attendance.attendance / attendance.total_days) * 100).toFixed(1) + '%'
                        : 'N/A'
                    }
                  </Text>
                  <Text style={styles.statLabel}>Attendance Rate</Text>
                </View>
              </View>
              <View style={styles.progressBarContainer}>
                <View style={styles.progressBar}>
                  <View style={{
                    width: attendance.total_days > 0
                      ? `${(attendance.attendance / attendance.total_days) * 100}%`
                      : '0%',
                    height: '100%',
                    backgroundColor: '#4A6FA5',
                    borderRadius: 5,
                  }} />
                </View>
              </View>
            </View>
          </View>
        ) : null}

        {/* Modals */}
        {renderGoalSettingModal()}
        {renderSubjectAnalysisModal()}
        {renderDownloadModal()}
      </ScrollView>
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
