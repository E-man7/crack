import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Modal,
  ActivityIndicator,
  Platform,
  Dimensions,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../../ThemeContext';
import supabase from '../../../supabase';

const FileUploadCenter = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [uploads, setUploads] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadType, setUploadType] = useState('schedule');
  const [loading, setLoading] = useState(true);

  const screenWidth = Dimensions.get('window').width;
  const cardGridItemWidth = Math.floor((screenWidth - 15 * 2 - 10) / 2); // padding:15*2, margin:10

  const uploadTypes = [
    {
      id: 'schedule',
      title: 'Lesson Schedule',
      description: 'Upload lesson schedules via CSV or PDF',
      icon: 'timetable',
      acceptedFormats: ['application/pdf', 'text/csv', 'application/vnd.ms-excel'],
      color: '#10b981',
    },
    {
      id: 'exam',
      title: 'Exam Timetable',
      description: 'Upload exam schedules and timetables',
      icon: 'clipboard-text',
      acceptedFormats: ['application/pdf', 'text/csv', 'application/vnd.ms-excel'],
      color: '#ef4444',
    },
    {
      id: 'calendar',
      title: 'Calendar Events',
      description: 'Upload calendar events and holidays',
      icon: 'calendar-multiple',
      acceptedFormats: ['application/pdf', 'text/csv', 'application/vnd.ms-excel'],
      color: '#3b82f6',
    },
    {
      id: 'teachers',
      title: 'Teacher Data',
      description: 'Upload teacher information and assignments',
      icon: 'account-group',
      acceptedFormats: ['text/csv', 'application/vnd.ms-excel'],
      color: '#8b5cf6',
    },
  ];

  useEffect(() => {
    loadUploads();
  }, []);

  const loadUploads = async () => {
    try {
      // This is a placeholder - you would implement actual file upload tracking
      // For now, we'll simulate some upload history
      setUploads([
        {
          id: '1',
          name: 'Grade_7_Schedule.csv',
          type: 'schedule',
          status: 'completed',
          uploadDate: new Date(Date.now() - 86400000).toISOString(),
          size: '15.2 KB',
          recordsProcessed: 45,
        },
        {
          id: '2',
          name: 'Term_1_Exams.pdf',
          type: 'exam',
          status: 'processing',
          uploadDate: new Date(Date.now() - 3600000).toISOString(),
          size: '234.5 KB',
          recordsProcessed: null,
        },
      ]);
    } catch (error) {
      console.error('Error loading uploads:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = async (type) => {
    try {
      const typeConfig = uploadTypes.find(t => t.id === type);
      
      const result = await DocumentPicker.getDocumentAsync({
        type: typeConfig.acceptedFormats,
        copyToCacheDirectory: true,
      });

      if (result.type === 'cancel') {
        return;
      }

      setSelectedFile({
        ...result,
        uploadType: type,
      });
      setUploadType(type);
      setShowModal(true);
    } catch (error) {
      Alert.alert('Error', 'Failed to select file');
      console.error('File selection error:', error);
    }
  };

  const confirmUpload = async () => {
    if (!selectedFile) return;

    setUploading(true);
    setShowModal(false);

    try {
      // Get current user info
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }

      // Get teacher's TSC number using robust TSC/UUID fallback logic
      const tscNumber = user.user_metadata?.tsc_number;
      let teacherData;

      if (tscNumber) {
        // Try with TSC number first
        const { data, error } = await supabase
          .from('teachers')
          .select('tsc_number, name')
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
          .select('tsc_number, name')
          .eq('uuid_id', user.id)
          .maybeSingle();

        if (error || !data) {
          Alert.alert('Error', 'Failed to get teacher information');
          return;
        }
        teacherData = data;
      }

      // Simulate file upload process
      const uploadId = Date.now().toString();
      const fileName = selectedFile.name;
      
      // Here you would implement actual file upload to Supabase Storage
      // and then process the file based on its type
      
      // For demonstration, we'll simulate different processing based on file type
      await simulateFileProcessing(selectedFile, teacherData);

      Alert.alert(
        'Upload Successful',
        `File "${fileName}" has been uploaded and is being processed. You'll receive a notification when processing is complete.`
      );

      // Refresh uploads list
      loadUploads();
      
    } catch (error) {
      Alert.alert('Upload Failed', 'An error occurred while uploading the file');
      console.error('Upload error:', error);
    } finally {
      setUploading(false);
      setSelectedFile(null);
    }
  };

  const simulateFileProcessing = async (file, teacherData) => {
    // This is where you would implement actual file processing logic
    // For different file types, you would:
    
    switch (file.uploadType) {
      case 'schedule':
        return await processScheduleFile(file, teacherData);
      case 'exam':
        return await processExamFile(file, teacherData);
      case 'calendar':
        return await processCalendarFile(file, teacherData);
      case 'teachers':
        return await processTeacherFile(file, teacherData);
      default:
        throw new Error('Unknown file type');
    }
  };

  const processScheduleFile = async (file, teacherData) => {
    // Simulate processing a schedule CSV/PDF
    // In real implementation, you would:
    // 1. Parse the CSV/PDF file
    // 2. Validate the data
    // 3. Insert into lesson_schedule table
    console.log('Processing schedule file:', file.name);
    
    // Example of what you might insert:
    // const scheduleData = parsedData.map(row => ({
    //   day: row.day,
    //   start_time: row.start_time,
    //   end_time: row.end_time,
    //   subject: row.subject,
    //   grade: row.grade,
    //   stream: row.stream,
    //   lesson_order: row.lesson_order,
    //   tsc_number: row.teacher_tsc || teacherData.tsc_number,
    //   created_by: teacherData.tsc_number,
    // }));
    
    // const { error } = await supabase
    //   .from('lesson_schedule')
    //   .insert(scheduleData);
    
    return Promise.resolve();
  };

  const processExamFile = async (file, teacherData) => {
    // Process exam timetable file
    console.log('Processing exam file:', file.name);
    return Promise.resolve();
  };

  const processCalendarFile = async (file, teacherData) => {
    // Process calendar events file
    console.log('Processing calendar file:', file.name);
    return Promise.resolve();
  };

  const processTeacherFile = async (file, teacherData) => {
    // Process teacher data file
    console.log('Processing teacher file:', file.name);
    return Promise.resolve();
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'completed': return 'check-circle';
      case 'processing': return 'clock';
      case 'failed': return 'close-circle';
      default: return 'help-circle';
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'completed': return '#10b981';
      case 'processing': return '#f59e0b';
      case 'failed': return '#ef4444';
      default: return '#6b7280';
    }
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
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
    content: {
      flex: 1,
      padding: 15,
    },
    section: {
      marginBottom: 25,
    },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 15,
    },
    uploadGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
    },
    uploadTypeCard: {
      width: cardGridItemWidth,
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
      marginRight: 10,
    },
    uploadTypeIcon: {
      width: 50,
      height: 50,
      borderRadius: 25,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 10,
    },
    uploadTypeTitle: {
      fontSize: 16,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 5,
    },
    uploadTypeDescription: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      lineHeight: 16,
    },
    uploadHistoryItem: {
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
    uploadHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 10,
    },
    uploadFileName: {
      fontSize: 16,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      flex: 1,
      marginRight: 10,
    },
    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
    },
    statusText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#ffffff',
      marginLeft: 4,
    },
    uploadDetails: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    uploadMeta: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
    },
    recordsCount: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      fontWeight: '600',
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
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 20,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    closeButton: {
      padding: 5,
    },
    fileInfo: {
      backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
      borderRadius: 8,
      padding: 15,
      marginBottom: 20,
    },
    fileInfoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 5,
    },
    fileInfoLabel: {
      fontSize: 14,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      fontWeight: '500',
    },
    fileInfoValue: {
      fontSize: 14,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      fontWeight: '600',
    },
    uploadInstructions: {
      backgroundColor: isDarkMode ? '#1e3a8a20' : '#dbeafe',
      borderRadius: 8,
      padding: 15,
      marginBottom: 20,
      borderLeftWidth: 4,
      borderLeftColor: '#3b82f6',
    },
    instructionsTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: isDarkMode ? '#60a5fa' : '#1e40af',
      marginBottom: 5,
    },
    instructionsText: {
      fontSize: 12,
      color: isDarkMode ? '#93c5fd' : '#1e40af',
      lineHeight: 16,
    },
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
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
    loadingOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 1000,
    },
    loadingContent: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      borderRadius: 12,
      padding: 30,
      alignItems: 'center',
    },
    loadingText: {
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginTop: 15,
      textAlign: 'center',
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
        <Text style={styles.headerTitle}>File Upload Center</Text>
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* Upload Types Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Upload Files</Text>
          <View style={styles.uploadGrid}>
            {uploadTypes.map((type) => (
              <TouchableOpacity
                key={type.id}
                style={styles.uploadTypeCard}
                onPress={() => handleFileUpload(type.id)}
                disabled={uploading}
              >
                <View style={[styles.uploadTypeIcon, { backgroundColor: type.color + '20' }]}>
                  <Icon name={type.icon} size={24} color={type.color} />
                </View>
                <Text style={styles.uploadTypeTitle}>{type.title}</Text>
                <Text style={styles.uploadTypeDescription}>{type.description}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Upload History Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Recent Uploads</Text>
          {uploads.length === 0 ? (
            <View style={styles.emptyState}>
              <Icon name="file-upload" size={80} color={isDarkMode ? '#374151' : '#9ca3af'} />
              <Text style={styles.emptyStateText}>
                No uploads yet.{'\n'}Upload your first file to get started.
              </Text>
            </View>
          ) : (
            uploads.map((upload) => (
              <View key={upload.id} style={styles.uploadHistoryItem}>
                <View style={styles.uploadHeader}>
                  <Text style={styles.uploadFileName}>{upload.name}</Text>
                  <View style={[styles.statusBadge, { backgroundColor: getStatusColor(upload.status) }]}>
                    <Icon name={getStatusIcon(upload.status)} size={12} color="#ffffff" />
                    <Text style={styles.statusText}>{upload.status.toUpperCase()}</Text>
                  </View>
                </View>
                <View style={styles.uploadDetails}>
                  <Text style={styles.uploadMeta}>
                    {upload.size} • {formatDate(upload.uploadDate)}
                  </Text>
                  {upload.recordsProcessed && (
                    <Text style={styles.recordsCount}>
                      {upload.recordsProcessed} records processed
                    </Text>
                  )}
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {/* Upload Confirmation Modal */}
      <Modal
        visible={showModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Confirm Upload</Text>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={() => setShowModal(false)}
              >
                <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            {selectedFile && (
              <>
                <View style={styles.fileInfo}>
                  <View style={styles.fileInfoRow}>
                    <Text style={styles.fileInfoLabel}>File Name:</Text>
                    <Text style={styles.fileInfoValue}>{selectedFile.name}</Text>
                  </View>
                  <View style={styles.fileInfoRow}>
                    <Text style={styles.fileInfoLabel}>File Size:</Text>
                    <Text style={styles.fileInfoValue}>
                      {(selectedFile.size / 1024).toFixed(1)} KB
                    </Text>
                  </View>
                  <View style={styles.fileInfoRow}>
                    <Text style={styles.fileInfoLabel}>Upload Type:</Text>
                    <Text style={styles.fileInfoValue}>
                      {uploadTypes.find(t => t.id === selectedFile.uploadType)?.title}
                    </Text>
                  </View>
                </View>

                <View style={styles.uploadInstructions}>
                  <Text style={styles.instructionsTitle}>Upload Instructions:</Text>
                  <Text style={styles.instructionsText}>
                    • Ensure your file follows the required format{'\n'}
                    • CSV files should have proper headers{'\n'}
                    • PDF files will be processed automatically{'\n'}
                    • You'll receive a notification when processing is complete
                  </Text>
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
                    style={[styles.modalButton, { backgroundColor: '#3b82f6' }]}
                    onPress={confirmUpload}
                  >
                    <Text style={[styles.modalButtonText, { color: '#ffffff' }]}>
                      Upload File
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Loading Overlay */}
      {uploading && (
        <View style={styles.loadingOverlay}>
          <View style={styles.loadingContent}>
            <ActivityIndicator size="large" color="#3b82f6" />
            <Text style={styles.loadingText}>
              Uploading and processing file...{'\n'}Please wait
            </Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default FileUploadCenter;
