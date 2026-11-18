import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, Modal, ScrollView, Linking, Pressable } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { format } from 'date-fns';
import Screen from '../../../components/layout/Screen';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme

interface Assignment {
  id: string;
  name: string;
  description: string;
  deadline: string;
  status: string;
  class: string | string[];
  points?: number;
  attachments?: string[];
  category?: string;
  submission_type?: string;
  subjects?: string[];
  content?: string;
  created_at: string;
  updated_at: string;
}

interface AssignmentFile {
  id: string;
  file_url: string;
  public_url: string | null;
  file_name: string;
  file_type: string | null;
  file_size: number | null;
  uploaded_by: string | null;
  teacher_comments: string | null;
}


const getStyles = (isDarkMode: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: isDarkMode ? '#181A20' : '#f5f5f5',
    width: '100%',
  },
  listContainer: {
    paddingHorizontal: '4%',
    paddingTop: 16,
    paddingBottom: 16,
    width: '100%',
    minWidth: 0,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDarkMode ? '#181A20' : '#f5f5f5',
    width: '100%',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    width: '100%',
  },
  emptyText: {
    fontSize: 16,
    color: isDarkMode ? '#BBB' : '#666',
    textAlign: 'center',
    flexWrap: 'wrap',
  },
  headerContainer: {
    paddingHorizontal: '4%',
    paddingTop: 16,
    paddingBottom: 8,
    marginBottom: 24, // Add gap below header
    backgroundColor: '#037f8c', 
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  headerText: {
    fontSize: 22,
    fontWeight: '900',
    color: '#fff', // White text for contrast
    flexShrink: 1,
    flexWrap: 'wrap',
    textAlign: 'center',
    width: '100%',
  },
  assignmentCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    padding: 16,
    borderRadius: 12,
    marginBottom: 18,
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
    width: '100%',
    minWidth: 0,
    maxWidth: 600,
    alignSelf: 'center',
    // Add blue tag/line at the beginning
    borderLeftWidth: 4,
    borderLeftColor: isDarkMode ? '#0984e3' : '#0984e3',
    minHeight: 110, // <-- Uniform card height
  },
  assignmentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
    flexWrap: 'wrap',
    width: '100%',
    minWidth: 0,
  },
  assignmentName: {
    fontSize: 16,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
    flex: 1,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  assignmentDeadline: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#666',
    marginLeft: 8,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    textAlign: 'right',
  },
  assignmentDescription: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#444',
    marginBottom: 8,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  assignmentFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    width: '100%',
    minWidth: 0,
  },
  assignmentStatus: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#444',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  assignmentCategory: {
    fontSize: 14,
    color: isDarkMode ? '#0984e3' : '#037f8c',
    fontWeight: 'bold',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    textAlign: 'right',
  },
  statusSubmitted: {
    color: '#4CAF50',
    fontWeight: 'bold',
  },
  statusInProgress: {
    color: '#FFC107',
    fontWeight: 'bold',
  },
  statusNotStarted: {
    color: '#F44336',
    fontWeight: 'bold',
  },
  modalContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    width: '100%',
  },
  modalContent: {
    width: '96%',
    maxWidth: 500,
    minWidth: 0,
    maxHeight: '85%', // of the screen, also after rotation
    backgroundColor: isDarkMode ? '#23262F' : 'white',
    borderRadius: 12,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.30,
    shadowRadius: 24,
    elevation: 16,
    alignSelf: 'center',
  },
  closeButton: {
    alignSelf: 'flex-end',
    padding: 5,
  },
  modalHeader: {
    marginBottom: 20,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: isDarkMode ? '#23262F' : '#eee',
    width: '100%',
    minWidth: 0,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
    marginBottom: 8,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    textAlign: 'center',
  },
  modalDeadline: {
    fontSize: 15,
    color: isDarkMode ? '#BBB' : '#666',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    textAlign: 'center',
  },
  detailItem: {
    marginBottom: 15,
    width: '100%',
    minWidth: 0,
  },
  detailLabel: {
    fontSize: 15,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
    marginBottom: 3,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  detailValue: {
    fontSize: 15,
    color: isDarkMode ? '#FFF' : '#333',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  arrayContainer: {
    marginTop: 5,
    width: '100%',
    minWidth: 0,
  },
  attachmentsSection: {
    marginTop: 15,
    width: '100%',
    minWidth: 0,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
    marginBottom: 10,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  attachmentItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    backgroundColor: isDarkMode ? '#181A20' : '#f9f9f9',
    borderRadius: 5,
    marginBottom: 8,
    width: '100%',
    minWidth: 0,
    flexWrap: 'wrap',
  },
  attachmentInfo: {
    flex: 1,
    marginLeft: 10,
    marginRight: 10,
    minWidth: 0,
  },
  attachmentText: {
    color: isDarkMode ? '#FFF' : '#333',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  fileSize: {
    fontSize: 12,
    color: isDarkMode ? '#BBB' : '#666',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
});

const AssignmentScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode); // <-- This line is required

  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userClass, setUserClass] = useState<string | null>(null);
  const [selectedAssignment, setSelectedAssignment] = useState<Assignment | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [assignmentFiles, setAssignmentFiles] = useState<Record<string, AssignmentFile[]>>({});
  const [fileLoading, setFileLoading] = useState<string | null>(null);

  const fetchUserClass = async (): Promise<string | null> => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      if (!user) {
        console.error('No user found');
        return null;
      }

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('class')
        .eq('adm_no', user.user_metadata.adm_no)
        .single();

      if (studentError) throw studentError;

      setUserClass(studentData.class);
      return studentData.class;
    } catch (error) {
      console.error('Error fetching user class:', error);
      return null;
    }
  };

  const fetchAssignmentFiles = async (assignmentId: string) => {
    try {
      const { data, error } = await supabase
        .from('assignment_files')
        .select('*')
        .eq('assignment_id', assignmentId);

      if (error) throw error;

      return data || [];
    } catch (error) {
      console.error('Error fetching assignment files:', error);
      return [];
    }
  };

  const fetchAssignments = async () => {
    try {
      const classValue = userClass || await fetchUserClass();
      if (!classValue) return;

      // First try the array approach
      let { data, error } = await supabase
        .from('assignments')
        .select('*')
        .contains('class', [classValue])
        // Teachers' drafts are private (NULL status = older assignments, still shown)
        .or('status.is.null,status.neq.Draft')
        .order('deadline', { ascending: true });

      // If no results, try the text approach
      if (!data || data.length === 0) {
        const { data: textData, error: textError } = await supabase
          .from('assignments')
          .select('*')
          .eq('class', classValue)
          .or('status.is.null,status.neq.Draft')
          .order('deadline', { ascending: true });
        
        data = textData;
        error = textError;
      }

      if (error) throw error;

      setAssignments(data || []);

      // Fetch files for each assignment
      const filesMap: Record<string, AssignmentFile[]> = {};
      for (const assignment of data || []) {
        const files = await fetchAssignmentFiles(assignment.id);
        filesMap[assignment.id] = files;
      }
      setAssignmentFiles(filesMap);
    } catch (error) {
      console.error('Error fetching assignments:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchAssignments();
  }, [userClass]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchAssignments();
  };

  const handleAssignmentPress = (assignment: Assignment) => {
    setSelectedAssignment(assignment);
    setModalVisible(true);
  };

  const getFileIcon = (fileType: string | null) => {
    if (!fileType) return 'insert-drive-file';
    
    const lowerType = fileType.toLowerCase();
    if (lowerType.includes('pdf')) return 'picture-as-pdf';
    if (lowerType.includes('image')) return 'image';
    if (lowerType.includes('word') || lowerType.includes('msword') || lowerType.includes('officedocument.word')) return 'description';
    if (lowerType.includes('excel') || lowerType.includes('spreadsheet')) return 'grid-on';
    if (lowerType.includes('powerpoint') || lowerType.includes('presentation')) return 'slideshow';
    if (lowerType.includes('zip') || lowerType.includes('compressed')) return 'folder-zip';
    return 'insert-drive-file';
  };

  const handleAttachmentPress = async (file: AssignmentFile) => {
    try {
      setFileLoading(file.id);
      
      // First try to open the public URL if available
      if (file.public_url) {
        const canOpen = await Linking.canOpenURL(file.public_url);
        if (canOpen) {
          await Linking.openURL(file.public_url);
          return;
        }
      }
      
      // If no public URL or can't open it, try to download and open the file
      const { data, error } = await supabase.storage
        .from('assignments')
        .createSignedUrl(file.file_url, 3600);

      if (error) {
        console.error('Supabase storage error:', error);
        throw new Error(`Storage error: ${error.message}`);
      }
      
      if (data?.signedUrl) {
        const canOpen = await Linking.canOpenURL(data.signedUrl);
        if (canOpen) {
          await Linking.openURL(data.signedUrl);
        } else {
          // Fallback: Download the file
          alert(`Cannot open file directly. Please download ${file.file_name}`);
        }
      } else {
        throw new Error('No signed URL generated');
      }
    } catch (error) {
      console.error('Failed to open attachment:', error);
      alert(`Failed to open file: ${file.file_name}. Please try again later.`);
    } finally {
      setFileLoading(null);
    }
  };

  // Helper function to validate and fix URLs
  const getValidUrl = (url: string): string | null => {
    if (!url) return null;
    
    // If URL already has a scheme, return as is
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return url;
    }
    
    // If it's a relative path, construct the full URL
    if (url.startsWith('assignments/')) {
      // Use the actual Supabase URL from the configuration
      const supabaseUrl = 'https://mgtkcujpiitudmzldjsy.supabase.co';
      return `${supabaseUrl}/storage/v1/object/public/assignments/${url.replace('assignments/', '')}`;
    }
    
    return null;
  };

  const handleLegacyAttachmentPress = async (url: string, index: number) => {
    try {
      const validUrl = getValidUrl(url);
      if (!validUrl) {
        alert(`Invalid attachment URL for attachment ${index + 1}`);
        return;
      }

      const canOpen = await Linking.canOpenURL(validUrl);
      if (canOpen) {
        await Linking.openURL(validUrl);
      } else {
        alert(`Cannot open attachment ${index + 1}. Please try downloading it manually.`);
      }
    } catch (error) {
      console.error('Failed to open legacy attachment:', error);
      alert(`Failed to open attachment ${index + 1}. Please try again later.`);
    }
  };

  const getStatusStyle = (status: string) => {
    switch (status) {
      case 'Submitted':
        return styles.statusSubmitted;
      case 'In progress':
        return styles.statusInProgress;
      default:
        return styles.statusNotStarted;
    }
  };

  const renderDetailItem = (label: string, value: string | number | string[] | undefined) => {
    if (!value) return null;
    
    return (
      <View style={styles.detailItem}>
        <Text style={styles.detailLabel}>{label}:</Text>
        {Array.isArray(value) ? (
          <View style={styles.arrayContainer}>
            {value.map((item, index) => (
              <Text key={index} style={styles.detailValue}>
                • {item}
              </Text>
            ))}
          </View>
        ) : (
          <Text style={styles.detailValue}>{value}</Text>
        )}
      </View>
    );
  };

  if (loading) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f5f5f5'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? "#0984e3" : "#037f8c"} />
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f5f5f5'} topColor={isDarkMode ? '#0984e3' : '#037f8c'}>
    <View style={styles.container}>
      <View style={[styles.headerContainer, { backgroundColor: isDarkMode ? '#0984e3' : '#037f8c' }]}>
        <Text style={styles.headerText}>Assignments</Text>
      </View>
      
      <FlatList
        data={assignments}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.assignmentCard}
            onPress={() => handleAssignmentPress(item)}
          >
            <View style={styles.assignmentHeader}>
              <Text style={styles.assignmentName}>{item.name}</Text>
              <Text style={styles.assignmentDeadline}>
                Due: {format(new Date(item.deadline), 'MMM dd, yyyy')}
              </Text>
            </View>
            
            {item.description && (
              <Text style={styles.assignmentDescription} numberOfLines={2}>
                {item.description}
              </Text>
            )}
            
            <View style={styles.assignmentFooter}>
              <Text style={styles.assignmentStatus}>
                Status: <Text style={getStatusStyle(item.status)}>{item.status}</Text>
              </Text>
              {item.category && (
                <Text style={styles.assignmentCategory}>
                  {item.category}
                </Text>
              )}
            </View>
          </TouchableOpacity>
        )}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>No assignments found for your class</Text>
          </View>
        }
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      />

      <Modal
        animationType="slide"
        transparent={true}
        visible={modalVisible}
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <Pressable 
              style={styles.closeButton}
              onPress={() => setModalVisible(false)}
            >
              <Icon name="close" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
            </Pressable>

            <ScrollView>
              {selectedAssignment && (
                <>
                  <View style={styles.modalHeader}>
                    <Text style={styles.modalTitle}>{selectedAssignment.name}</Text>
                    <Text style={styles.modalDeadline}>
                      Due: {format(new Date(selectedAssignment.deadline), 'MMMM dd, yyyy')}
                    </Text>
                  </View>

                  {renderDetailItem('Status', selectedAssignment.status)}
                  {renderDetailItem('Description', selectedAssignment.description)}
                  {renderDetailItem('Content', selectedAssignment.content)}
                  {renderDetailItem('Points', selectedAssignment.points)}
                  {renderDetailItem('Category', selectedAssignment.category)}
                  {renderDetailItem('Submission Type', selectedAssignment.submission_type)}
                  {renderDetailItem('Class', selectedAssignment.class)}
                  {renderDetailItem('Subjects', selectedAssignment.subjects)}
                  {renderDetailItem('Created At', format(new Date(selectedAssignment.created_at), 'MMMM dd, yyyy HH:mm'))}
                  {renderDetailItem('Updated At', format(new Date(selectedAssignment.updated_at), 'MMMM dd, yyyy HH:mm'))}
                  {assignmentFiles[selectedAssignment.id]?.length > 0 && (
                    <View style={styles.attachmentsSection}>
                      <Text style={styles.sectionTitle}>Attachments</Text>
                      {assignmentFiles[selectedAssignment.id].map((file) => (
                        <TouchableOpacity
                          key={file.id}
                          style={styles.attachmentItem}
                          onPress={() => handleAttachmentPress(file)}
                          disabled={fileLoading === file.id}
                        >
                          <Icon 
                            name={getFileIcon(file.file_type)} 
                            size={20} 
                            color={isDarkMode ? "#0984e3" : "#037f8c"} 
                          />
                          <View style={styles.attachmentInfo}>
                            <Text style={styles.attachmentText} numberOfLines={1}>
                              {file.file_name}
                            </Text>
                            {file.file_size && (
                              <Text style={styles.fileSize}>
                                {(file.file_size / 1024).toFixed(1)} KB
                              </Text>
                            )}
                          </View>
                          {fileLoading === file.id ? (
                            <ActivityIndicator size="small" color={isDarkMode ? "#0984e3" : "#037f8c"} />
                          ) : (
                            <Icon name="download" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                          )}
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {/* Fallback for old attachments array if needed */}
                  {selectedAssignment.attachments && selectedAssignment.attachments.length > 0 && (
                    <View style={styles.attachmentsSection}>
                      <Text style={styles.sectionTitle}>Legacy Attachments</Text>
                      {selectedAssignment.attachments.map((url, index) => (
                        <TouchableOpacity
                          key={index}
                          style={styles.attachmentItem}
                          onPress={() => handleLegacyAttachmentPress(url, index)}
                        >
                          <Icon name="insert-drive-file" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                          <Text style={styles.attachmentText} numberOfLines={1}>
                            Attachment {index + 1}
                          </Text>
                          <Icon name="download" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
    </Screen>
  );
};

export default AssignmentScreen;