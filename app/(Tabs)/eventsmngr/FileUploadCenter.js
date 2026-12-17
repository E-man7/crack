import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Modal, ActivityIndicator, Platform, TextInput, useWindowDimensions } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File as FSFile } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { isDataSaverActive } from '../../../utils/dataSaver';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';
import { getMySchoolId } from '../../../utils/schoolFilter';

const FileUploadCenter = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [uploads, setUploads] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('upload'); // 'upload' or 'view'
  const [fileDescription, setFileDescription] = useState('');

  const { width: screenWidth } = useWindowDimensions(); // updates on rotation / resize
  const cardGridItemWidth = Math.floor((screenWidth - 15 * 2 - 10) / 2); // padding:15*2, margin:10

  useEffect(() => {
    loadUploads();
  }, []);

  // Fetch uploads for current user
  const loadUploads = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setUploads([]);
        setLoading(false);
        return;
      }
      // Get user's school_id
      const school_id = await getMySchoolId();
      // Join file_uploads with file_upload_processing for status
      const { data, error } = await supabase
        .from('file_uploads')
        .select(`
          id, name, upload_type, size, uploaded_at, file_path, storage_bucket, original_filename, mime_type, school_id,
          file_upload_processing: file_upload_processing (
            status, records_processed, total_records, error_message
          )
        `)
        .eq('uploaded_by', user.id)
        .eq('school_id', school_id)
        .order('uploaded_at', { ascending: false });
      if (!error && data) {
        setUploads(data.map(u => ({
          ...u,
          status: u.file_upload_processing?.status || 'pending',
          recordsProcessed: u.file_upload_processing?.records_processed,
          errorMessage: u.file_upload_processing?.error_message,
        })));
      }
    } catch (error) {
      console.error('Error loading uploads:', error);
    } finally {
      setLoading(false);
    }
  };

  // Pick image from gallery and treat as file upload
  const handlePickFromGallery = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission required', 'Please allow access to your gallery.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.All,
        allowsEditing: false,
        quality: 1,
        base64: false,
      });
      if (result.canceled || !result.assets?.length) return;

      let asset = result.assets[0];
      // On web the uri is a blob:/data: URL, so prefer the picker's file name.
      let fileName = asset.fileName || asset.file?.name || asset.uri.split('/').pop();

      // Phone photos are often 3–8 MB: shrink them before upload (smaller still
      // with data saver on). Web keeps the browser's File as-is.
      if (Platform.OS !== 'web' && asset.type === 'image') {
        const saving = isDataSaverActive();
        const maxSide = saving ? 1280 : 1920;
        const big = Math.max(asset.width || 0, asset.height || 0) > maxSide;
        const resize = big
          ? [{ resize: (asset.width || 0) >= (asset.height || 0) ? { width: maxSide } : { height: maxSide } }]
          : [];
        const small = await manipulateAsync(asset.uri, resize, { compress: saving ? 0.6 : 0.75, format: SaveFormat.JPEG });
        const info = await fetch(small.uri).then((r) => r.blob()).then((b) => b.size).catch(() => 0);
        asset = { ...asset, uri: small.uri, width: small.width, height: small.height, fileSize: info || asset.fileSize, mimeType: 'image/jpeg' };
        fileName = fileName.replace(/\.[^.]+$/, '') + '.jpg';
      }

      setSelectedFile({
        uri: asset.uri,
        name: fileName,
        size: asset.fileSize || asset.file?.size || 0,
        mimeType: asset.mimeType || asset.file?.type || 'image/jpeg',
        type: asset.type,
        file: asset.file, // web only: the browser File, uploaded as-is
      });
    } catch (error) {
      Alert.alert('Error', 'Failed to pick file from gallery');
      console.error('Gallery picker error:', error);
    }
  };

  // Update handleFileUpload to allow a variety of file types (PDF, Word, Excel, images, etc.)
  const handleFileUpload = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'image/*',
          'text/csv',
          'text/plain',
          '*/*'
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });

      // expo-document-picker (SDK 50+) returns { canceled, assets: [...] }.
      if (result.canceled || !result.assets?.length) {
        return;
      }

      const asset = result.assets[0];
      setSelectedFile({
        uri: asset.uri,
        name: asset.name,
        size: asset.size || 0,
        mimeType: asset.mimeType || 'application/octet-stream',
        file: asset.file, // web only: the browser File, uploaded as-is
      });
    } catch (error) {
      Alert.alert('Error', 'Failed to select file');
      console.error('File selection error:', error);
    }
  };

  // Remove all file validations
  const validateFile = (file) => {
    return true;
  };

  const confirmUpload = async () => {
    if (!selectedFile) return;

    setUploading(true);
    setShowModal(false);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        setUploading(false);
        return;
      }
      // Get user's school_id
      const school_id = await getMySchoolId();
      // Ensure fileUri is not null or undefined
      const fileUri = selectedFile.uri || selectedFile.fileCopyUri;
      if (!fileUri) {
        Alert.alert('Upload Failed', 'Could not read file. Please select a file from your device storage.');
        setUploading(false);
        return;
      }

      // No validation check here
      // Upload to storage
      const storageBucket = 'uploads';
      const fileExt = selectedFile.name ? selectedFile.name.split('.').pop() : '';
      const filePath = `${user.id}/${Date.now()}_${selectedFile.name || 'file'}`;
      // Web: the browser File (or a Blob fetched from its URL).
      // Native: the file's bytes. (Buffer is not available in React Native.)
      let body;
      if (Platform.OS === 'web') {
        body = selectedFile.file || (await (await fetch(fileUri)).blob());
      } else {
        const bytes = await new FSFile(fileUri).bytes();
        body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      }
      const { error: uploadError } = await supabase.storage
        .from(storageBucket)
        .upload(filePath, body, {
          contentType: selectedFile.mimeType,
          upsert: false,
        });
      if (uploadError) {
        Alert.alert('Upload Failed', uploadError.message);
        setUploading(false);
        return;
      }
      // Insert into file_uploads (add description and school_id)
      const { data: uploadData, error: insertError } = await supabase
        .from('file_uploads')
        .insert([{
          name: selectedFile.name,
          size: selectedFile.size,
          uploaded_by: user.id,
          file_path: filePath,
          storage_bucket: storageBucket,
          original_filename: selectedFile.name,
          mime_type: selectedFile.mimeType,
          description: fileDescription,
          school_id: school_id,
        }])
        .select()
        .single();
      if (insertError) {
        Alert.alert('Upload Failed', insertError.message);
        setUploading(false);
        return;
      }
      // Insert into file_upload_processing (add school_id)
      await supabase
        .from('file_upload_processing')
        .insert([{
          file_upload_id: uploadData.id,
          status: 'pending',
          processed_by: user.id,
          school_id: school_id,
        }]);
      Alert.alert(
        'Upload Successful',
        `File "${selectedFile.name}" has been uploaded and is being processed.`
      );
      loadUploads();
    } catch (error) {
      Alert.alert('Upload Failed', 'An error occurred while uploading the file');
      console.error('Upload error:', error);
    } finally {
      setUploading(false);
      setSelectedFile(null);
      setFileDescription('');
    }
  };

  // Download/view file from Supabase Storage
  const handleDownload = async (upload) => {
    try {
      const { data, error } = await supabase.storage
        .from(upload.storage_bucket)
        .createSignedUrl(upload.file_path, 60 * 10); // 10 min
      if (error) {
        Alert.alert('Download Failed', error.message);
        return;
      }
      // Open URL in browser
      if (Platform.OS === 'web') {
        window.open(data.signedUrl, '_blank');
      } else {
        // Use Linking for mobile
        import('react-native').then(({ Linking }) => {
          Linking.openURL(data.signedUrl);
        });
      }
    } catch (e) {
      Alert.alert('Download Failed', 'Could not download file');
    }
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
    tabSwitcher: {
      flexDirection: 'row',
      justifyContent: 'center',
      marginTop: 10,
      marginBottom: 10,
    },
    tabButton: {
      flex: 1,
      paddingVertical: 10,
      backgroundColor: 'transparent',
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
      alignItems: 'center',
    },
    tabButtonActive: {
      borderBottomColor: '#3b82f6',
      backgroundColor: 'rgba(59,130,246,0.07)',
    },
    tabButtonText: {
      fontSize: 16,
      color: '#64748b',
      fontWeight: '600',
    },
    tabButtonTextActive: {
      color: '#3b82f6',
    },
    addButton: {
      marginLeft: 10,
      padding: 6,
      borderRadius: 9999,
      backgroundColor: 'transparent',
      alignSelf: 'center',
    },
  });

  const handleAddFileButton = () => {
    setSelectedFile(null);
    setFileDescription('');
    setShowModal(true);
  };

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f8fafc'} topColor={isDarkMode ? '#23262F' : '#ffffff'} keyboard>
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
      <View style={styles.content}>
        <View style={styles.tabSwitcher}>
          <TouchableOpacity
            style={[styles.tabButton, tab === 'upload' && styles.tabButtonActive]}
            onPress={() => setTab('upload')}
          >
            <Text style={[styles.tabButtonText, tab === 'upload' && styles.tabButtonTextActive]}>
              Upload
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabButton, tab === 'view' && styles.tabButtonActive]}
            onPress={() => setTab('view')}
          >
            <Text style={[styles.tabButtonText, tab === 'view' && styles.tabButtonTextActive]}>
              View Uploads
            </Text>
          </TouchableOpacity>
        </View>
        {tab === 'upload' && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Upload New File</Text>
            {/* Remove uploadTypes grid */}
            <TouchableOpacity
              style={[styles.modalButton, { backgroundColor: '#3b82f6', marginBottom: 10 }]}
              onPress={handleFileUpload}
            >
              <Text style={[styles.modalButtonText, { color: '#fff' }]}>Choose File</Text>
            </TouchableOpacity>
            {/* Show preview of selected file */}
            {selectedFile && (
              <View style={styles.fileInfo}>
                <View style={styles.fileInfoRow}>
                  <Text style={styles.fileInfoLabel}>File Name:</Text>
                  <Text style={styles.fileInfoValue}>{selectedFile.name}</Text>
                </View>
                <View style={styles.fileInfoRow}>
                  <Text style={styles.fileInfoLabel}>File Type:</Text>
                  <Text style={styles.fileInfoValue}>{selectedFile.mimeType}</Text>
                </View>
                <View style={styles.fileInfoRow}>
                  <Text style={styles.fileInfoLabel}>File Size:</Text>
                  <Text style={styles.fileInfoValue}>
                    {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                  </Text>
                </View>
              </View>
            )}
            <Text style={styles.sectionTitle}>Description (optional)</Text>
            <TextInput
              style={{
                minHeight: 60,
                borderColor: isDarkMode ? '#333' : '#ccc',
                borderWidth: 1,
                borderRadius: 8,
                padding: 10,
                backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
                color: isDarkMode ? '#ffffff' : '#1e293b',
                marginBottom: 15,
              }}
              placeholder="Enter a brief description of the file"
              placeholderTextColor={isDarkMode ? '#94a3b8' : '#64748b'}
              value={fileDescription}
              onChangeText={setFileDescription}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: isDarkMode ? '#3b82f6' : '#2563eb' }]}
                onPress={confirmUpload}
                disabled={!selectedFile}
              >
                <Text style={styles.modalButtonText}>
                  {uploading ? 'Uploading...' : 'Confirm Upload'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
        {tab === 'view' && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>My Uploads</Text>
            {loading ? (
              <ActivityIndicator size="large" color={isDarkMode ? '#60a5fa' : '#3b82f6'} />
            ) : (
              <ScrollView>
                {uploads.length === 0 ? (
                  <View style={styles.emptyState}>
                    <Icon name="cloud-upload" size={48} color={isDarkMode ? '#94a3b8' : '#64748b'} />
                    <Text style={styles.emptyStateText}>
                      No uploads found. Tap "Upload" to add new files.
                    </Text>
                  </View>
                ) : (
                  uploads.map(upload => (
                    <View key={upload.id} style={styles.uploadHistoryItem}>
                      <View style={styles.uploadHeader}>
                        <Text style={styles.uploadFileName}>{upload.name}</Text>
                        <View style={styles.statusBadge}>
                          <Icon
                            name={getStatusIcon(upload.status)}
                            size={16}
                            color={getStatusColor(upload.status)}
                          />
                          <Text style={styles.statusText}>{upload.status}</Text>
                        </View>
                      </View>
                      <View style={styles.uploadDetails}>
                        <Text style={styles.uploadMeta}>
                          {formatDate(upload.uploaded_at)} • {(upload.size / (1024 * 1024)).toFixed(2)} MB
                        </Text>
                        <TouchableOpacity onPress={() => handleDownload(upload)}>
                          <Icon name="download" size={18} color={isDarkMode ? '#60a5fa' : '#3b82f6'} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))
                )}
              </ScrollView>
            )}
          </View>
        )}
      </View>
      {showModal && (
        <Modal
          transparent
          animationType="slide"
          visible={showModal}
          onRequestClose={() => setShowModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Upload File</Text>
                <TouchableOpacity
                  style={styles.closeButton}
                  onPress={() => setShowModal(false)}
                >
                  <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
                </TouchableOpacity>
              </View>
              <View style={styles.fileInfo}>
                <View style={styles.fileInfoRow}>
                  <Text style={styles.fileInfoLabel}>File Name:</Text>
                  <Text style={styles.fileInfoValue}>{selectedFile?.name || '-'}</Text>
                </View>
                <View style={styles.fileInfoRow}>
                  <Text style={styles.fileInfoLabel}>File Type:</Text>
                  <Text style={styles.fileInfoValue}>{selectedFile?.mimeType || '-'}</Text>
                </View>
                <View style={styles.fileInfoRow}>
                  <Text style={styles.fileInfoLabel}>File Size:</Text>
                  <Text style={styles.fileInfoValue}>
                    {selectedFile ? (selectedFile.size / (1024 * 1024)).toFixed(2) + ' MB' : '-'}
                  </Text>
                </View>
              </View>
              {/* Button to pick file from device (not gallery) */}
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: '#3b82f6', marginBottom: 10 }]}
                onPress={handleFileUpload}
              >
                <Text style={[styles.modalButtonText, { color: '#fff' }]}>Choose File</Text>
              </TouchableOpacity>
              <Text style={styles.sectionTitle}>Description (optional)</Text>
              <TextInput
                style={{
                  minHeight: 60,
                  borderColor: isDarkMode ? '#333' : '#ccc',
                  borderWidth: 1,
                  borderRadius: 8,
                  padding: 10,
                  backgroundColor: isDarkMode ? '#181A20' : '#f8fafc',
                  color: isDarkMode ? '#ffffff' : '#1e293b',
                  marginBottom: 15,
                }}
                placeholder="Enter a brief description of the file"
                placeholderTextColor={isDarkMode ? '#94a3b8' : '#64748b'}
                value={fileDescription}
                onChangeText={setFileDescription}
              />
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalButton, { backgroundColor: isDarkMode ? '#3b82f6' : '#2563eb' }]}
                  onPress={confirmUpload}
                >
                  <Text style={styles.modalButtonText}>
                    {uploading ? 'Uploading...' : 'Confirm Upload'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, { backgroundColor: 'transparent' }]}
                  onPress={() => setShowModal(false)}
                >
                  <Text style={[styles.modalButtonText, { color: isDarkMode ? '#60a5fa' : '#1e40af' }]}>
                    Cancel
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
      {uploading && (
        <View style={styles.loadingOverlay}>
          <View style={styles.loadingContent}>
            <ActivityIndicator size="large" color={isDarkMode ? '#60a5fa' : '#3b82f6'} />
            <Text style={styles.loadingText}>
              {`Uploading ${selectedFile?.name}...\nPlease wait.`}
            </Text>
          </View>
        </View>
      )}
    </View>
    </Screen>
  );
};

export default FileUploadCenter;