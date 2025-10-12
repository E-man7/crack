// NOTE: This file does not reference '<anonymous>' or attempt to open any such file.
// If you see an ENOENT error for '<anonymous>', it is not caused by this file.

import React, { useEffect, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Modal, TextInput, Button, ScrollView, Alert, Linking, ActivityIndicator, Pressable, Platform, Dimensions } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as DocumentPicker from 'expo-document-picker';
import * as Notifications from 'expo-notifications';
import * as FileSystem from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';

const { width: windowWidth } = Dimensions.get('window');
const RECENT_CARD_WIDTH = Math.max(180, Math.round(windowWidth * 0.6));
const RECENT_CARD_MARGIN = Math.max(10, windowWidth * 0.03);
const ALL_CARD_WEB_WIDTH = Math.max(220, Math.min(400, windowWidth * 0.9));
const WEB_CARD_GAP = Math.max(12, windowWidth * 0.03);
const WEB_CARD_WIDTH = Math.max(220, Math.min(820, windowWidth * 0.98));
const WEB_CARD_MIN_WIDTH = Math.max(140, Math.min(320, windowWidth * 0.5));
const WEB_CARD_MAX_WIDTH = Math.max(220, Math.min(800, windowWidth * 0.98));

const AssignmentsScreen = () => {
  const [assignments, setAssignments] = useState([]);
  const [recentAssignments, setRecentAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isAssignmentModalVisible, setIsAssignmentModalVisible] = useState(false);
  const [isEditModalVisible, setIsEditModalVisible] = useState(false);
  const [isReminderModalVisible, setIsReminderModalVisible] = useState(false);
  const [isDeleteModalVisible, setIsDeleteModalVisible] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showReminderDatePicker, setShowReminderDatePicker] = useState(false);
  const [fileLoading, setFileLoading] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [subjects, setSubjects] = useState([]);
  const [classes, setClasses] = useState([]);
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedAssignmentsToDelete, setSelectedAssignmentsToDelete] = useState([]);
  const [teacherComments, setTeacherComments] = useState('');
  const [deletedAssignment, setDeletedAssignment] = useState(null);
  const [showUndo, setShowUndo] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);

  const [newAssignment, setNewAssignment] = useState({
    name: '',
    description: '',
    content: '',
    deadline: new Date(),
    points: '',
    submissionType: 'file',
    attachments: [],
    category: '',
    status: 'Not started',
    class: null,
  });

  const [editingAssignment, setEditingAssignment] = useState({
    id: null,
    name: '',
    description: '',
    content: '',
    deadline: new Date(),
    points: '',
    submissionType: 'file',
    attachments: [],
    category: '',
    status: 'Not started',
    class: null,
  });

  const [reminder, setReminder] = useState({
    title: '',
    content: '',
    recipientType: 'all',
    recipientId: '',
    reminderDate: new Date(),
  });

  const { isDarkMode } = useTheme();

  useEffect(() => {
    const fetchCurrentUser = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setCurrentUser(session?.user);
    };

    fetchCurrentUser();
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        if (!currentUser) return;
        setLoading(true);

        // Fetch assignments created by the current user
        const { data: assignmentsData, error: assignmentsError } = await supabase
          .from('assignments')
          .select('*')
          .eq('created_by', currentUser.id)
          .order('created_at', { ascending: false });

        if (assignmentsError) throw assignmentsError;

        // Fetch files for each assignment
        const assignmentsWithFiles = await Promise.all(
          assignmentsData.map(async (assignment) => {
            const { data: filesData, error: filesError } = await supabase
              .from('assignment_files')
              .select('*')
              .eq('assignment_id', assignment.id);

            if (filesError) throw filesError;

            return {
              ...assignment,
              deadline: assignment.deadline ? new Date(assignment.deadline) : new Date(),
              points: assignment.points || 'N/A',
              subjects: Array.isArray(assignment.subjects) ? assignment.subjects : [],
              attachments: filesData || []
            };
          })
        );

        setAssignments(assignmentsWithFiles);
        setRecentAssignments(assignmentsWithFiles.slice(0, 5));

        // Fetch subjects
        const { data: subjectsData, error: subjectsError } = await supabase
          .from('subjects')
          .select('subject_name');

        if (subjectsError) throw subjectsError;
        setSubjects(subjectsData.map(subject => subject.subject_name));

        // Fetch classes
        const { data: classesData, error: classesError } = await supabase
          .from('students')
          .select('class')
          .not('class', 'is', null);

        if (classesError) throw classesError;

        const classNames = classesData
          .map(student => student.class)
          .filter(className => className && typeof className === 'string');

        const uniqueClasses = [...new Set(classNames)].sort();
        setClasses(uniqueClasses);

      } catch (error) {
        console.error('Error fetching data:', error);
        Alert.alert('Error', 'Failed to load data. Please try again.');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [currentUser]);

  const handleFileUpload = async (isNewAssignment = true) => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/*', 'application/msword', 
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 
              'application/zip'],
        multiple: true,
      });
  
      if (!result.canceled && result.assets) {
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
  
        if (!user) {
          throw new Error('User not authenticated');
        }
  
        const uploadedFiles = await Promise.all(
          result.assets.map(async (file) => {
            setFileLoading(file.uri);
            
            const fileExt = file.name?.split('.').pop() || 'file';
            const fileName = `${Math.random().toString(36).substring(2)}.${fileExt}`;
            const filePath = `assignments/${user.id}/${fileName}`;
            
            // Read the file content
            const fileContent = await FileSystem.readAsStringAsync(file.uri, {
              encoding: FileSystem.EncodingType.Base64,
            });
            
            // Upload file (without progress tracking)
            const { data: uploadData, error: uploadError } = await supabase
              .storage
              .from('assignments')
              .upload(filePath, fileContent, {
                contentType: file.mimeType || 'application/octet-stream',
                upsert: false,
                cacheControl: '3600',
              });
            
            if (uploadError) throw uploadError;
  
            // Get public URL
            const { data: { publicUrl } } = supabase
              .storage
              .from('assignments')
              .getPublicUrl(uploadData.path);
  
            return {
              file_url: uploadData.path,
              public_url: publicUrl,
              file_name: file.name || 'unnamed_file',
              mimeType: file.mimeType || 'application/octet-stream',
              size: file.size || 0,
            };
          })
        );
  
        if (isNewAssignment) {
          setNewAssignment(prev => ({
            ...prev,
            attachments: [...prev.attachments, ...uploadedFiles]
          }));
        } else {
          setEditingAssignment(prev => ({
            ...prev,
            attachments: [...prev.attachments, ...uploadedFiles]
          }));
        }
        
        Alert.alert('Success', 'Files uploaded successfully');
      }
    } catch (error) {
      console.error('File upload error:', error);
      Alert.alert('Error', error.message || 'Failed to upload files');
    } finally {
      setFileLoading(null);
      setUploadProgress(0);
    }
  };
  
  const handleAssignmentSubmit = async () => {
    try {
      if (!newAssignment.name) {
        throw new Error('Assignment name is required');
      }
      if (!newAssignment.content) {
        throw new Error('Assignment content is required');
      }
      if (!selectedClass) {
        throw new Error('Please select a class');
      }
      if (!newAssignment.deadline || isNaN(newAssignment.deadline.getTime())) {
        throw new Error('A valid deadline is required');
      }

      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;

      // Fetch teacher's TSC number and school_id
      let tscNumber = user?.user_metadata?.tsc_number;
      let teacherSchoolId = null;
      if (tscNumber) {
        const { data: teacherData, error: teacherError } = await supabase
          .from('teachers')
          .select('school_id')
          .eq('tsc_number', tscNumber)
          .maybeSingle();
        if (teacherError) throw teacherError;
        teacherSchoolId = teacherData?.school_id || null;
      }

      const { data: assignmentData, error: assignmentError } = await supabase
        .from('assignments')
        .insert([{
          name: newAssignment.name,
          description: newAssignment.description,
          content: newAssignment.content,
          deadline: newAssignment.deadline.toISOString(), // Ensure deadline is formatted as ISO string
          status: 'Not started',
          attachments: newAssignment.attachments.filter(file => file).map(file => file.file_url),
          category: newAssignment.category,
          submission_type: newAssignment.submissionType,
          subjects: selectedSubjects.length > 0 ? selectedSubjects : null,
          class: selectedClass,
          created_by: user?.id,
          school_id: teacherSchoolId // <-- set school_id field
        }])
        .select()
        .single();

      if (assignmentError) throw assignmentError;

      setAssignments([{
        ...assignmentData,
        deadline: new Date(assignmentData.deadline),
      }, ...assignments]);

      setRecentAssignments([{
        ...assignmentData,
        deadline: new Date(assignmentData.deadline),
      }, ...recentAssignments.slice(0, 4)]);

      setNewAssignment({
        name: '',
        description: '',
        content: '',
        deadline: new Date(),
        submissionType: 'file',
        attachments: [],
        category: '',
        status: 'Not started',
        class: null,
      });
      setSelectedSubjects([]);
      setIsAssignmentModalVisible(false);

      Alert.alert('Success', 'Assignment created successfully');
    } catch (error) {
      console.error('Error submitting assignment:', error.message);
      Alert.alert('Error', error.message);
    }
  };

  const getMimeType = (extension) => {
    const mimeTypes = {
      'pdf': 'application/pdf',
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'png': 'image/png',
      'gif': 'image/gif',
      'doc': 'application/msword',
      'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'xls': 'application/vnd.ms-excel',
      'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'ppt': 'application/vnd.ms-powerpoint',
      'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'zip': 'application/zip',
      'txt': 'text/plain',
    };
    
    return mimeTypes[extension.toLowerCase()] || 'application/octet-stream';
  };

  const handleViewFile = async (fileUrl, fileName = 'file') => {
    try {
      setFileLoading(fileUrl);
      
      // Get public URL
      const { data: { publicUrl } } = supabase.storage.from('assignments').getPublicUrl(fileUrl);
      
      // Try to open directly with Google Drive viewer first
      const googleDriveUrl = `https://drive.google.com/viewer?url=${encodeURIComponent(publicUrl)}&embedded=true`;
      
      const canOpen = await Linking.canOpenURL(googleDriveUrl);
      if (canOpen) {
        await Linking.openURL(googleDriveUrl);
        return;
      }
      
      // Fallback 1: Try to open with system viewer
      try {
        const fileExtension = fileName.split('.').pop()?.toLowerCase() || '';
        const downloadResumable = FileSystem.createDownloadResumable(
          publicUrl,
          FileSystem.cacheDirectory + `temp_${Date.now()}.${fileExtension}`,
          {},
          (downloadProgress) => {
            const progress = downloadProgress.totalBytesWritten / downloadProgress.totalBytesExpectedToWrite;
            setUploadProgress(progress);
          }
        );

        const { uri } = await downloadResumable.downloadAsync();
        
        await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
          data: uri,
          flags: 1,
          type: getMimeType(fileExtension),
        });
      } catch (systemError) {
        console.log('System viewer failed, trying browser...');
        
        // Fallback 2: Try to open in browser
        try {
          await Linking.openURL(publicUrl);
        } catch (browserError) {
          console.log('Browser open failed, showing download option');
          
          // Final fallback: Offer download option
          Alert.alert(
            'Open File',
            'Could not open the file directly. Would you like to download it?',
            [
              {
                text: 'Download',
                onPress: async () => {
                  const downloadUrl = `${publicUrl}?download=${fileName}`;
                  await Linking.openURL(downloadUrl);
                }
              },
              {
                text: 'Cancel',
                style: 'cancel'
              }
            ]
          );
        }
      }
    } catch (error) {
      console.error('File preview error:', error);
      Alert.alert(
        'Error',
        'Could not open the file. Make sure you have an appropriate app installed.',
        [
          {
            text: 'Try in Browser',
            onPress: async () => {
              const { data: { publicUrl } } = supabase.storage.from('assignments').getPublicUrl(fileUrl);
              await Linking.openURL(publicUrl);
            }
          },
          {
            text: 'Cancel',
            style: 'cancel'
          }
        ]
      );
    } finally {
      setFileLoading(null);
      setUploadProgress(0);
    }
  };

  const handleDeleteFile = async (fileUrl, assignmentId) => {
    try {
      if (!fileUrl) return; // Add null check
      
      Alert.alert(
        'Delete File',
        'Are you sure you want to delete this file?',
        [
          {
            text: 'Cancel',
            style: 'cancel'
          },
          {
            text: 'Delete',
            onPress: async () => {
              // Delete from storage
              const { error: storageError } = await supabase
                .storage
                .from('assignments')
                .remove([fileUrl]);
  
              if (storageError) throw storageError;
  
              // Delete from database if it's an existing assignment
              if (assignmentId) {
                const { error: dbError } = await supabase
                  .from('assignment_files')
                  .delete()
                  .eq('file_url', fileUrl);
  
                if (dbError) throw dbError;
              }
  
              // Update local state
              if (assignmentId) {
                setAssignments(prev => prev.map(assignment => {
                  if (assignment.id === assignmentId) {
                    return {
                      ...assignment,
                      attachments: assignment.attachments.filter(file => file && file.file_url !== fileUrl)
                    };
                  }
                  return assignment;
                }));
              }
  
              setEditingAssignment(prev => ({
                ...prev,
                attachments: prev.attachments.filter(file => file && file.file_url !== fileUrl)
              }));
  
              setNewAssignment(prev => ({
                ...prev,
                attachments: prev.attachments.filter(file => file && file.file_url !== fileUrl)
              }));
  
              Alert.alert('Success', 'File deleted successfully');
            }
          }
        ]
      );
    } catch (error) {
      console.error('Error deleting file:', error);
      Alert.alert('Error', 'Failed to delete file');
    }
  };

  const handleEditAssignment = async () => {
      try {
        if (!editingAssignment.name) {
          throw new Error('Assignment name is required');
        }
        if (!editingAssignment.content) {
          throw new Error('Assignment content is required');
        }
        if (!editingAssignment.class) {
          throw new Error('Please select a class');
        }
    
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
    
        const { data: updatedAssignment, error: updateError } = await supabase
          .from('assignments')
          .update({
            name: editingAssignment.name,
            description: editingAssignment.description,
            content: editingAssignment.content,
            deadline: editingAssignment.deadline.toISOString(),
            status: editingAssignment.status,
            attachments: editingAssignment.attachments.filter(file => file).map(file => file.file_url),
            category: editingAssignment.category,
            submission_type: editingAssignment.submissionType,
            subjects: selectedSubjects.length > 0 ? selectedSubjects : null,
            class: editingAssignment.class,
          })
          .eq('id', editingAssignment.id)
          .select()
          .single();
    
        if (updateError) throw updateError;
    
        // Update assignment files in database
        if (editingAssignment.attachments.length > 0) {
          // First delete existing files for this assignment
          await supabase
            .from('assignment_files')
            .delete()
            .eq('assignment_id', editingAssignment.id);
    
          // Then insert the updated files
          const { error: filesError } = await supabase
            .from('assignment_files')
            .insert(
              editingAssignment.attachments.map(file => ({
                assignment_id: editingAssignment.id,
                file_url: file.file_url,
                public_url: file.public_url,
                file_name: file.file_name,
                uploaded_by: user?.id,
                teacher_comments: teacherComments,
              }))
            );
    
          if (filesError) throw filesError;
        }
    
        // Update local state
        setAssignments(prev => 
          prev.map(assignment => 
            assignment.id === editingAssignment.id ? {
              ...updatedAssignment,
              deadline: new Date(updatedAssignment.deadline),
              attachments: editingAssignment.attachments
            } : assignment
          )
        );
    
        setRecentAssignments(prev => 
          prev.map(assignment => 
            assignment.id === editingAssignment.id ? {
              ...updatedAssignment,
              deadline: new Date(updatedAssignment.deadline),
              attachments: editingAssignment.attachments
            } : assignment
          )
        );
    
        // Reset state
        setEditingAssignment({
          id: null,
          name: '',
          description: '',
          content: '',
          deadline: new Date(),
          submissionType: 'file',
          attachments: [],
          category: '',
          status: 'Not started',
          class: null,
        });
        setSelectedSubjects([]);
        setIsEditModalVisible(false);
        
        Alert.alert('Success', 'Assignment updated successfully');
      } catch (error) {
        console.error('Error updating assignment:', error);
        Alert.alert('Error', error.message || 'Failed to update assignment');
      }
    };

  const handleDeleteAssignment = async (id) => {
    try {
      Alert.alert(
        'Delete Assignment',
        'Are you sure you want to delete this assignment?',
        [
          {
            text: 'Cancel',
            style: 'cancel'
          },
          {
            text: 'Delete',
            onPress: async () => {
              const assignmentToDelete = assignments.find(a => a.id === id);
              setDeletedAssignment(assignmentToDelete);
              setShowUndo(true);
              
              // Delete after 5 seconds if not undone
              setTimeout(() => {
                if (deletedAssignment?.id === id) {
                  setDeletedAssignment(null);
                  setShowUndo(false);
                }
              }, 5000);
    
              const { error } = await supabase
                .from('assignments')
                .delete()
                .eq('id', id);
    
              if (error) throw error;
    
              setAssignments(prev => prev.filter(assignment => assignment.id !== id));
              setRecentAssignments(prev => prev.filter(assignment => assignment.id !== id));
            }
          }
        ]
      );
    } catch (error) {
      console.error('Error deleting assignment:', error);
      Alert.alert('Error', 'Failed to delete assignment');
    }
  };
  
  const undoDelete = () => {
    if (deletedAssignment) {
      setAssignments(prev => [deletedAssignment, ...prev]);
      setRecentAssignments(prev => [deletedAssignment, ...prev.slice(0, 4)]);
      setDeletedAssignment(null);
      setShowUndo(false);
    }
  };
  
  const handleStatusUpdate = async (id, status) => {
    try {
      const { error } = await supabase
        .from('assignments')
        .update({ status })
        .eq('id', id);

      if (error) throw error;

      setAssignments(prev => 
        prev.map(assignment => 
          assignment.id === id ? { ...assignment, status } : assignment
        )
      );
      setRecentAssignments(prev => 
        prev.map(assignment => 
          assignment.id === id ? { ...assignment, status } : assignment
        )
      );
    } catch (error) {
      console.error('Error updating status:', error);
      Alert.alert('Error', 'Failed to update status');
    }
  };
  
  const saveReminder = async () => {
    try {
      if (!reminder.title) {
        throw new Error('Reminder title is required');
      }
      if (!reminder.content) {
        throw new Error('Reminder content is required');
      }
      if (reminder.recipientType !== 'all' && !reminder.recipientId) {
        throw new Error(`Please select a ${reminder.recipientType}`);
      }
  
      const { data, error } = await supabase
        .from('notifications')
        .insert([{
          title: reminder.title,
          content: reminder.content,
          recipient_type: reminder.recipientType,
          recipient_id: reminder.recipientId,
          reminder_date: reminder.reminderDate.toISOString(),
        }])
        .select()
        .single();
  
      if (error) throw error;
  
      // Schedule local notification
      await Notifications.scheduleNotificationAsync({
        content: {
          title: reminder.title,
          body: reminder.content,
        },
        trigger: { date: reminder.reminderDate },
      });
  
      setReminder({
        title: '',
        content: '',
        recipientType: 'all',
        recipientId: '',
        reminderDate: new Date(),
      });
      setIsReminderModalVisible(false);
      Alert.alert('Success', 'Reminder set successfully');
    } catch (error) {
      console.error('Error saving reminder:', error);
      Alert.alert('Error', error.message || 'Failed to save reminder');
    }
  };

  const toggleAssignmentSelection = (assignmentId) => {
    setSelectedAssignmentsToDelete(prev => 
      prev.includes(assignmentId) 
        ? prev.filter(id => id !== assignmentId) 
        : [...prev, assignmentId]
    );
  };

  const handleBulkDelete = async () => {
    try {
      const { error } = await supabase
        .from('assignments')
        .delete()
        .in('id', selectedAssignmentsToDelete);

      if (error) throw error;

      setAssignments(prev => 
        prev.filter(assignment => !selectedAssignmentsToDelete.includes(assignment.id))
      );
      setRecentAssignments(prev => 
        prev.filter(assignment => !selectedAssignmentsToDelete.includes(assignment.id))
      );
      setSelectedAssignmentsToDelete([]);
      setIsDeleteModalVisible(false);
      Alert.alert('Success', 'Selected assignments deleted successfully');
    } catch (error) {
      console.error('Error deleting assignments:', error);
      Alert.alert('Error', 'Failed to delete assignments');
    }
  };

  const sendReminder = (assignment) => {
    setReminder({
      title: `Reminder: ${assignment.name}`,
      content: `Don't forget to complete "${assignment.name}" by ${assignment.deadline.toDateString()}`,
      recipientType: 'class',
      recipientId: assignment.class,
      reminderDate: new Date(),
    });
    setIsReminderModalVisible(true);
  };

  const GOLD_ICON_COLOR = isDarkMode ? '#FFD700' : '#555';

  const renderAssignmentCard = ({ item, fullWidth }) => {
    const deadline = item.deadline ? new Date(item.deadline) : new Date();
    const subjectsList = Array.isArray(item.subjects) ? item.subjects : [];
    const isSelected = selectedAssignmentsToDelete.includes(item.id);

    let iconName = 'info';
    let iconColor = '#000';

    switch (item.status) {
      case 'Submitted':
        iconName = 'check-circle';
        iconColor = '#4CAF50';
        break;
      case 'In Progress':
        iconName = 'access-time';
        iconColor = '#FFC107';
        break;
      case 'Graded':
        iconName = 'grade';
        iconColor = '#2196F3';
        break;
      case 'Not Started':
        iconName = 'cancel';
        iconColor = '#F44336';
        break;
    }

    return (
      <TouchableOpacity
        style={[
          styles.assignmentCard,
          // Web-specific card arrangement
          Platform.OS === 'web'
            ? {
                width: fullWidth
                  ? WEB_CARD_WIDTH
                  : Math.max(180, Math.min(380, windowWidth * 0.45)),
                minWidth: WEB_CARD_MIN_WIDTH,
                maxWidth: WEB_CARD_MAX_WIDTH,
                margin: WEB_CARD_GAP / 2,
                alignSelf: 'flex-start',
                fontSize: 18,
                ...(fullWidth
                  ? {}
                  : { height: Math.max(140, windowWidth * 0.32) })
            }
            : (
              fullWidth
                ? { width: windowWidth - 30, alignSelf: 'center', marginRight: 0 }
                : { width: RECENT_CARD_WIDTH, marginRight: RECENT_CARD_MARGIN }
            ),
          isSelected
            ? { backgroundColor: isDarkMode ? '#374151' : '#1976D2' }
            : { backgroundColor: isDarkMode ? '#23262F' : '#AEF5F8' }
        ]}
        activeOpacity={0.8}
        onPress={(e) => {
          // If the event was triggered by the Picker, do nothing
          if (e && e._statusPickerTap) return;
          if (isDeleteModalVisible) {
            toggleAssignmentSelection(item.id);
          } else {
            setEditingAssignment({
              ...item,
              class: item.class || null
            });
            setSelectedSubjects(item.subjects || []);
            setIsEditModalVisible(true);
          }
        }}
        onLongPress={() => toggleAssignmentSelection(item.id)}
      >
        {isDeleteModalVisible && (
          <View style={styles.selectionIndicator}>
            <Icon 
              name={isSelected ? "check-box" : "check-box-outline-blank"} 
              size={24} 
              color={isSelected ? "#2196F3" : "#757575"} 
            />
          </View>
        )}
        
        <View style={styles.assignmentInfo}>
          <View style={styles.assignmentHeader}>
            <Icon name={iconName} size={20} color={iconColor} />
            <Text style={styles.assignmentTitle}>{item.name}</Text>
            <TouchableOpacity 
              onPress={(e) => {
                e.stopPropagation();
                sendReminder(item);
              }}
              style={styles.reminderButton}
            >
              <Icon name="notifications" size={20} color="#FF9800" />
            </TouchableOpacity>
          </View>
          
          <View style={styles.assignmentMeta}>
            <Text style={styles.assignmentText}>
              <Icon name="calendar-today" size={14} color={GOLD_ICON_COLOR} /> {deadline.toDateString()}
            </Text>
          </View>
          
          <View style={styles.assignmentMeta}>
            <Text style={styles.assignmentText}>
              <Icon name="class" size={14} color={GOLD_ICON_COLOR} /> Subjects: {subjectsList.length > 0 ? subjectsList.join(', ') : 'No subjects'}
            </Text>
          </View>
          
          {item.class && (
            <Text style={styles.assignmentText}>
              <Icon name="group" size={14} color={GOLD_ICON_COLOR} /> Class: {item.class}
            </Text>
          )}
          
          <View style={styles.statusContainer}>
            <Text style={styles.assignmentText}>
              Status: {item.status}
            </Text>
            <View
              // Prevent parent TouchableOpacity onPress when Picker is touched
              onStartShouldSetResponder={() => true}
              onResponderGrant={e => {
                // Mark this event as coming from the Picker
                if (e) e._statusPickerTap = true;
              }}
              style={{ flex: 1 }}
            >
              <Picker
                selectedValue={item.status}
                style={styles.statusPicker}
                onValueChange={(value) => handleStatusUpdate(item.id, value)}
                dropdownIconColor="#555"
              >
                <Picker.Item label="Not started" value="Not started" key="not-started" />
                <Picker.Item label="In progress" value="In progress" key="in-progress" />
                <Picker.Item label="Submitted" value="Submitted" key="submitted" />
              </Picker>
            </View>
          </View>

          {item.attachments && item.attachments.length > 0 && (
            <View style={styles.attachmentsContainer}>
              <Text style={styles.attachmentsTitle}>Attachments:</Text>
              {item.attachments.filter(file => file).map((file, index) => (
                <View key={index} style={styles.fileItem}>
                  <TouchableOpacity 
                    style={styles.filePreview}
                    onPress={() => handleViewFile(file.file_url, file.file_name || 'file')}
                  >
                    <Icon name="insert-drive-file" size={20} color={GOLD_ICON_COLOR} />
                    <Text style={styles.fileName} numberOfLines={1} ellipsizeMode="tail">
                      {file.file_name || 'Unnamed file'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity 
                    onPress={() => handleDeleteFile(file.file_url, item.id)}
                    style={styles.deleteFileButton}
                  >
                    <Icon name="delete" size={16} color="#F44336" />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
          </View>

        

        {!isDeleteModalVisible && (
          <TouchableOpacity 
            onPress={() => handleDeleteAssignment(item.id)}
            style={styles.deleteButton}
          >
            <Icon name="delete" size={24} color="#F44336" />
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    );
  };

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: isDarkMode ? '#181A20' : '#49AAAE',
      padding: Math.max(10, windowWidth * 0.03),
    },
    headerContainer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: Math.max(12, windowWidth * 0.03),
    },
    sectionTitle: {
      fontSize: 24,
      fontWeight: 'bold',
      color: isDarkMode ? '#FFF' : '#333', // already white in dark mode
    },
    subSectionTitle: {
      fontSize: 18,
      fontWeight: '600',
      color: isDarkMode ? '#FFF' : '#444', // changed to white in dark mode
      marginBottom: Math.max(8, windowWidth * 0.02),
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    addButton: {
      backgroundColor: '#2196F3',
      width: Math.max(32, windowWidth * 0.09),
      height: Math.max(32, windowWidth * 0.09),
      borderRadius: Math.max(16, windowWidth * 0.045),
      justifyContent: 'center',
      alignItems: 'center',
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    deleteActionButton: {
      width: Math.max(32, windowWidth * 0.09),
      height: Math.max(32, windowWidth * 0.09),
      borderRadius: Math.max(16, windowWidth * 0.045),
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: '#F44336',
    },
    reminderActionButton: {
      width: Math.max(32, windowWidth * 0.09),
      height: Math.max(32, windowWidth * 0.09),
      borderRadius: Math.max(16, windowWidth * 0.045),
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: '#FF9800',
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    assignmentCard: {
      backgroundColor: '#AEF5F8',
      borderRadius: 10,
      padding: Math.max(10, windowWidth * 0.025),
      marginBottom: Math.max(10, windowWidth * 0.025),
      flexDirection: 'row',
      ...Platform.select({
        ios: {
          shadowColor: '#037f8c',
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.35,
          shadowRadius: 16,
        },
        android: {
          elevation: 8,
        },
      }),
      borderWidth: 2,
      borderColor: isDarkMode ? 'rgba(9,132,227,0.35)' : 'rgba(33,150,243,0.18)',
      // width handled in renderAssignmentCard
    },
    assignmentInfo: {
      flex: 1,
    },
    assignmentHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: Math.max(4, windowWidth * 0.01),
    },
    assignmentTitle: {
      fontSize: 16,
      fontWeight: 'bold',
      marginLeft: 5,
      flex: 1,
      color: isDarkMode ? '#FFF' : '#222', // already white in dark mode
    },
    assignmentMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: Math.max(4, windowWidth * 0.01),
    },
    assignmentText: {
      fontSize: 12,
      color: isDarkMode ? '#FFF' : '#555', // changed to white in dark mode
      flex: 1,
    },
    statusContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: Math.max(4, windowWidth * 0.01),
    },
    statusPicker: {
      flex: 1,
      height: Math.max(28, windowWidth * 0.07),
      color: isDarkMode ? '#FFF' : '#222',
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
    },
    deleteButton: {
      padding: Math.max(5, windowWidth * 0.012),
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    reminderButton: {
      padding: Math.max(5, windowWidth * 0.012),
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    horizontalList: {
      paddingBottom: Math.max(10, windowWidth * 0.025),
      paddingLeft: Math.max(8, windowWidth * 0.02),
    },
    verticalList: {
      paddingBottom: Math.max(20, windowWidth * 0.05),
    },
    modalContainer: {
      padding: Math.max(15, windowWidth * 0.04),
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      width: '100%',
      marginBottom: Math.max(15, windowWidth * 0.03),
      paddingHorizontal: Math.max(8, windowWidth * 0.02),
    },
    modalTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      flex: 1,
      textAlign: 'center',
      color: isDarkMode ? '#FFF' : '#222',
    },
    loadingIndicator: {
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    backButton: {
      padding: Math.max(8, windowWidth * 0.02),
      marginRight: Math.max(8, windowWidth * 0.02),
    },
    inputGroup: {
      marginBottom: Math.max(12, windowWidth * 0.03),
    },
    inputLabel: {
      fontSize: 14,
      fontWeight: '600',
      marginBottom: 5,
      color: isDarkMode ? '#FFF' : '#333', // already white in dark mode
    },
    modalInput: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#444' : '#ddd',
      borderRadius: 5,
      padding: Math.max(12, windowWidth * 0.03),
      fontSize: 14,
      backgroundColor: isDarkMode ? '#181A20' : '#fff',
      color: isDarkMode ? '#FFF' : '#222', // already white in dark mode
    },
    pickerContainer: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#444' : '#ddd',
      borderRadius: 5,
      overflow: 'hidden',
    },
    modalPicker: {
      height: Math.max(40, windowWidth * 0.1),
      width: '100%',
      color: isDarkMode ? '#FFF' : '#222',
      backgroundColor: isDarkMode ? '#181A20' : '#fff',
    },
    subjectsContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginTop: Math.max(4, windowWidth * 0.01),
    },
    subjectButton: {
      padding: Math.max(7, windowWidth * 0.018),
      marginRight: Math.max(7, windowWidth * 0.018),
      marginBottom: Math.max(7, windowWidth * 0.018),
      borderRadius: 5,
      backgroundColor: isDarkMode ? '#333' : '#eee',
    },
    selectedSubjectButton: {
      backgroundColor: '#2196F3',
    },
    subjectButtonText: {
      color: isDarkMode ? '#FFF' : '#333', // changed to white in dark mode
    },
    selectedSubjectButtonText: {
      color: '#fff',
    },
    dateButton: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: isDarkMode ? '#444' : '#ddd',
      borderRadius: 5,
      padding: Math.max(12, windowWidth * 0.03),
      backgroundColor: isDarkMode ? '#181A20' : '#fff',
    },
    dateButtonText: {
      marginLeft: Math.max(8, windowWidth * 0.02),
      fontSize: 14,
      color: isDarkMode ? '#FFF' : '#222', // already white in dark mode
    },
    fileItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: Math.max(7, windowWidth * 0.018),
      backgroundColor: isDarkMode ? '#333' : '#f0f0f0',
      borderRadius: 5,
      marginBottom: Math.max(5, windowWidth * 0.012),
    },
    fileName: {
      marginLeft: Math.max(8, windowWidth * 0.02),
      flex: 1,
      fontSize: 12,
      color: isDarkMode ? '#FFF' : '#222', // already white in dark mode
    },
    noFilesText: {
      fontStyle: 'italic',
      color: isDarkMode ? '#FFF' : '#888', // changed to white in dark mode
    },
    uploadButton: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#2196F3',
      padding: Math.max(8, windowWidth * 0.02),
      borderRadius: 5,
      marginBottom: Math.max(8, windowWidth * 0.02),
      justifyContent: 'center',
    },
    uploadButtonText: {
      color: '#fff',
      marginLeft: Math.max(5, windowWidth * 0.012),
      fontSize: 14,
    },
    submitButton: {
      backgroundColor: '#4CAF50',
      padding: Math.max(12, windowWidth * 0.03),
      borderRadius: 5,
      alignItems: 'center',
      marginTop: Math.max(16, windowWidth * 0.04),
    },
    submitButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: 'bold',
    },
    deleteControls: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: Math.max(8, windowWidth * 0.02),
      backgroundColor: isDarkMode ? '#333' : '#f8f8f8',
      borderRadius: 5,
      marginBottom: Math.max(12, windowWidth * 0.03),
    },
    deleteInfoText: {
      fontSize: 14,
      color: isDarkMode ? '#FFF' : '#555', // changed to white in dark mode
    },
    confirmDeleteButton: {
      backgroundColor: '#F44336',
      padding: Math.max(6, windowWidth * 0.015),
      borderRadius: 5,
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    confirmDeleteText: {
      color: '#fff',
      fontSize: 12,
    },
    cancelDeleteButton: {
      backgroundColor: '#2196F3',
      padding: Math.max(6, windowWidth * 0.015),
      borderRadius: 5,
      marginLeft: Math.max(8, windowWidth * 0.02),
    },
    cancelDeleteText: {
      color: '#fff',
      fontSize: 12,
    },
    selectionIndicator: {
      marginRight: Math.max(8, windowWidth * 0.02),
    },
    undoContainer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: '#333',
      padding: Math.max(8, windowWidth * 0.02),
      borderRadius: 5,
      marginBottom: Math.max(12, windowWidth * 0.03),
    },
    undoText: {
      color: isDarkMode ? '#FFF' : '#fff', // ensure white in dark mode
      fontSize: 14,
    },
    undoButton: {
      color: '#4CAF50',
      fontSize: 14,
      fontWeight: 'bold',
    },
    attachmentsContainer: {
      marginTop: Math.max(8, windowWidth * 0.02),
    },
    attachmentsTitle: {
      fontWeight: 'bold',
      marginBottom: Math.max(4, windowWidth * 0.01),
      fontSize: 14,
      color: isDarkMode ? '#FFF' : '#222', // already white in dark mode
    },
    // New styles for dark mode
    darkContainer: {
      backgroundColor: '#181A20',
    },
    darkHeaderContainer: {
      backgroundColor: '#23262F',
    },
    darkSectionTitle: {
      color: '#FFF',
    },
    darkSubSectionTitle: {
      color: '#BBB',
    },
    darkAddButton: {
      backgroundColor: '#0984e3',
    },
    darkDeleteActionButton: {
      borderColor: '#F44336',
    },
    darkReminderActionButton: {
      borderColor: '#FF9800',
    },
    darkAssignmentCard: {
      backgroundColor: '#23262F',
      shadowColor: '#037f8c', // <-- updated to your requested color
    },
    darkAssignmentTitle: {
      color: '#FFF',
    },
    darkAssignmentText: {
      color: '#BBB',
    },
    darkStatusPicker: {
      color: '#FFF',
      backgroundColor: '#23262F',
    },
    darkDeleteButton: {
      padding: 5,
      marginLeft: 10,
      color: '#F44336',
    },
    darkReminderButton: {
      padding: 5,
      marginLeft: 10,
      color: '#FF9800',
    },
    darkModalContainer: {
      backgroundColor: '#23262F',
    },
    darkModalTitle: {
      color: '#FFF',
    },
    darkModalInput: {
      borderColor: '#444',
      backgroundColor: '#181A20',
      color: '#FFF',
    },
    darkPickerContainer: {
      borderColor: '#444',
      backgroundColor: '#181A20',
    },
    darkModalPicker: {
      color: '#FFF',
      backgroundColor: '#181A20',
    },
    darkSubjectButton: {
      backgroundColor: '#333',
    },
    darkSelectedSubjectButton: {
      backgroundColor: '#0984e3',
    },
    darkSubjectButtonText: {
      color: '#BBB',
    },
    darkSelectedSubjectButtonText: {
      color: '#fff',
    },
    darkDateButton: {
      borderColor: '#444',
      backgroundColor: '#181A20',
    },
    darkDateButtonText: {
      color: '#FFF',
    },
    darkFileItem: {
      backgroundColor: '#333',
    },
    darkFileName: {
      color: '#FFF',
    },
    darkNoFilesText: {
      color: '#888',
    },
    darkUploadButton: {
      backgroundColor: '#0984e3',
    },
    darkSubmitButton: {
      backgroundColor: '#0984e3',
    },
    darkDeleteControls: {
      backgroundColor: '#333',
    },
    darkDeleteInfoText: {
      color: '#BBB',
    },
    darkConfirmDeleteButton: {
      backgroundColor: '#F44336',
    },
    darkCancelDeleteButton: {
      backgroundColor: '#2196F3',
    },
    darkSelectionIndicator: {
      tintColor: '#2196F3',
    },
    darkUndoContainer: {
      backgroundColor: '#333',
    },
    darkUndoText: {
      color: '#fff',
    },
    darkUndoButton: {
      color: '#4CAF50',
    },
    darkAttachmentsTitle: {
      color: '#FFF',
    },
    underline: {
      height: 2,
      borderRadius: 5,
      marginTop: Math.max(2, windowWidth * 0.005),
      marginLeft: Math.max(2, windowWidth * 0.005),
    },
  });

  return (
    <View style={styles.container}>
      {showUndo && (
        <View style={styles.undoContainer}>
          <Text style={styles.undoText}>Assignment deleted</Text>
          <TouchableOpacity onPress={undoDelete}>
            <Text style={styles.undoButton}>UNDO</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.headerContainer}>
        <View>
          <Text style={styles.sectionTitle}>My Assignments</Text>
          <View
            style={[
              styles.underline,
              {
                backgroundColor: isDarkMode ? '#2196F3' : '#1B5E20',
                width: 170, // fits "My Assignments"
                alignSelf: 'flex-start',
              },
            ]}
          />
        </View>
        <View style={styles.headerActions}>
          {assignments.length > 0 && (
            <TouchableOpacity 
              style={styles.deleteActionButton}
              onPress={() => setIsDeleteModalVisible(!isDeleteModalVisible)}
            >
              <Icon 
                name="delete" 
                size={Platform.OS === 'web' ? 18 : 24} // reduced for web
                color="#F44336" 
              />
            </TouchableOpacity>
          )}
          <TouchableOpacity 
            style={styles.addButton}
            onPress={() => setIsAssignmentModalVisible(true)}
          >
            <Icon 
              name="add" 
              size={Platform.OS === 'web' ? 18 : 24} // reduced for web
              color="#fff" 
            />
          </TouchableOpacity>
        </View>
      </View>

      {isDeleteModalVisible && (
        <View style={styles.deleteControls}>
          <Text style={styles.deleteInfoText}>
            {selectedAssignmentsToDelete.length} selected
          </Text>
          <TouchableOpacity 
            style={styles.confirmDeleteButton}
            onPress={handleBulkDelete}
            disabled={selectedAssignmentsToDelete.length === 0}
          >
            <Text style={styles.confirmDeleteText}>Delete Selected</Text>
          </TouchableOpacity>
          <TouchableOpacity 
            style={styles.cancelDeleteButton}
            onPress={() => {
              setIsDeleteModalVisible(false);
              setSelectedAssignmentsToDelete([]);
            }}
          >
            <Text style={styles.cancelDeleteText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

      {assignments.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyStateText}>No assignments created</Text>
          <TouchableOpacity 
            style={styles.emptyStateButton}
            onPress={() => setIsAssignmentModalVisible(true)}
          >
            <Text style={styles.emptyStateButtonText}>Create Assignment</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <Text style={styles.subSectionTitle}>Recent Assignments</Text>
          {Platform.OS === 'web' ? (
            <div style={{
              display: 'flex',
              flexDirection: 'row',
              gap: `${WEB_CARD_GAP}px`,
              paddingBottom: 20,
              height: 220, // slightly increased height for the row
              alignItems: 'stretch',
              overflowX: 'auto',
              overflowY: 'hidden',
              scrollbarWidth: 'thin',
              scrollbarColor: '#888 #eee',
              position: 'relative',
              marginTop: 1,
            }}>
              {recentAssignments.map(item =>
                <div key={item.id} style={{ flex: '0 0 auto', height: '100%' }}>
                  {renderAssignmentCard({ item, fullWidth: false })}
                </div>
              )}
              <style>{`
                div::-webkit-scrollbar {
                  height: 6px;
                  margin-top: 12px;
                }
                div::-webkit-scrollbar-thumb {
                  background: #bbb;
                  border-radius: 3px;
                }
                div::-webkit-scrollbar-track {
                  background: #eee;
                  margin-top: 12px;
                }
              `}</style>
            </div>
          ) : (
            <FlatList
              horizontal
              data={recentAssignments}
              renderItem={({ item }) => renderAssignmentCard({ item, fullWidth: false })}
              keyExtractor={(item) => item.id.toString()}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.horizontalList}
            />
          )}

          <Text style={styles.subSectionTitle}>All Assignments</Text>
          {Platform.OS === 'web' ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: `${WEB_CARD_GAP}px`,
                alignItems: 'flex-start', // Move cards to the left
                paddingBottom: 1,
              }}
            >
              {assignments.map(item =>
                <div key={item.id} style={{ width: WEB_CARD_WIDTH, minWidth: WEB_CARD_MIN_WIDTH, maxWidth: WEB_CARD_MAX_WIDTH }}>
                  {renderAssignmentCard({ item, fullWidth: true })}
                </div>
              )}
            </div>
          ) : (
            <FlatList 
              data={assignments} 
              renderItem={({ item }) => renderAssignmentCard({ item, fullWidth: true })}
              keyExtractor={(item) => item.id.toString()}
              contentContainerStyle={styles.verticalList}
              {...(Platform.OS === 'web' ? {} : {})}
            />
          )}
        </>
      )}


      {/* Assignment Modal */}
      <Modal visible={isAssignmentModalVisible} animationType="slide">
        <ScrollView contentContainerStyle={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <TouchableOpacity 
              onPress={() => setIsAssignmentModalVisible(false)}
              style={styles.backButton}
            >
              <Icon name="arrow-back" size={24} color="#2196F3" />
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Create New Assignment</Text>
            <TouchableOpacity 
              style={styles.uploadButton}
              onPress={() => handleFileUpload(true)}
            >
              <Icon name="cloud-upload" size={20} color="#fff" />
              <Text style={styles.uploadButtonText}>Upload Files</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Assignment Name*</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Enter assignment name (required)"
              value={newAssignment.name}
              onChangeText={(text) => setNewAssignment({ ...newAssignment, name: text })}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Assignment Content*</Text>
            <TextInput
              style={[styles.modalInput, { height: 150, textAlignVertical: 'top' }]}
              placeholder="Enter assignment content (required)"
              value={newAssignment.content}
              onChangeText={(text) => setNewAssignment({ ...newAssignment, content: text })}
              multiline
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Class*</Text>
            <View style={styles.pickerContainer}>
              <Picker
                selectedValue={selectedClass}
                onValueChange={(value) => setSelectedClass(value)}
                style={styles.modalPicker}
                dropdownIconColor="#555"
              >
                <Picker.Item label="Select a class" value="" />
                {classes.map((className) => (
                  <Picker.Item 
                    key={className} 
                    label={className} 
                    value={className} 
                  />
                ))}
              </Picker>
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Subjects</Text>
            <View style={styles.subjectsContainer}>
              {subjects.map((subject) => (
                <Pressable
                  key={subject}
                  style={[
                    styles.subjectButton,
                    selectedSubjects.includes(subject) && styles.selectedSubjectButton
                  ]}
                  onPress={() => {
                    if (selectedSubjects.includes(subject)) {
                      setSelectedSubjects(selectedSubjects.filter((s) => s !== subject));
                    } else {
                      setSelectedSubjects([...selectedSubjects, subject]);
                    }
                  }}
                >
                  <Text style={[
                    styles.subjectButtonText,
                    selectedSubjects.includes(subject) && styles.selectedSubjectButtonText
                  ]}>
                    {subject}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Deadline</Text>
            <TouchableOpacity 
              style={styles.dateButton}
              onPress={() => setShowDatePicker(true)}
            >
              <Icon name="event" size={20} color="#555" />
              <Text style={styles.dateButtonText}>
                {newAssignment.deadline.toDateString()}
              </Text>
            </TouchableOpacity>
            {showDatePicker && (
              <DateTimePicker
                value={newAssignment.deadline}
                mode="date"
                display="default"
                onChange={(event, date) => {
                  setShowDatePicker(false);
                  if (date) setNewAssignment({ ...newAssignment, deadline: date });
                }}
              />
            )}
          </View>

          <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>Attached Files</Text>
          {newAssignment.attachments.length > 0 ? (
            newAssignment.attachments.filter(file => file).map((file, index) => (
              <View key={index} style={styles.fileItem}>
                <TouchableOpacity 
                  style={styles.filePreview}
                  onPress={() => handleViewFile(file.file_url, file.file_name || 'file')}
                >
                  <Icon name="insert-drive-file" size={20} color={GOLD_ICON_COLOR} />
                  <Text style={styles.fileName} numberOfLines={1} ellipsizeMode="tail">
                    {file.file_name || 'Unnamed file'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity 
                  onPress={() => handleDeleteFile(file.file_url, null)}
                  style={styles.deleteFileButton}
                >
                  <Icon name="delete" size={16} color="#F44336" />
                </TouchableOpacity>
              </View>
            ))
          ) : (
            <Text style={styles.noFilesText}>No files attached</Text>
          )}
        </View>

          <TouchableOpacity 
            style={styles.submitButton}
            onPress={handleAssignmentSubmit}
          >
            <Text style={styles.submitButtonText}>Create Assignment</Text>
          </TouchableOpacity>
        </ScrollView>
      </Modal>

      {/* Edit Modal */}
      <Modal visible={isEditModalVisible} animationType="slide">
<ScrollView contentContainerStyle={styles.modalContainer}>
  <View style={styles.modalHeader}>
    <TouchableOpacity 
      onPress={() => setIsEditModalVisible(false)}
      style={styles.backButton}
    >
      <Icon name="arrow-back" size={24} color="#2196F3" />
    </TouchableOpacity>
    <Text style={styles.modalTitle}>Edit Assignment</Text>
    <TouchableOpacity 
      style={styles.uploadButton}
      onPress={() => handleFileUpload(false)}
    >
      <Icon name="cloud-upload" size={20} color="#fff" />
      <Text style={styles.uploadButtonText}>Upload Files</Text>
    </TouchableOpacity>
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Assignment Name*</Text>
    <TextInput
      style={styles.modalInput}
      placeholder="Enter assignment name (required)"
      value={editingAssignment.name}
      onChangeText={(text) => setEditingAssignment({ ...editingAssignment, name: text })}
    />
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Assignment Content*</Text>
    <TextInput
      style={[styles.modalInput, { height: 150, textAlignVertical: 'top' }]}
      placeholder="Enter assignment content (required)"
      value={editingAssignment.content}
      onChangeText={(text) => setEditingAssignment({ ...editingAssignment, content: text })}
      multiline
    />
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Class*</Text>
    <View style={styles.pickerContainer}>
      <Picker
        selectedValue={editingAssignment.class}
        onValueChange={(value) => setEditingAssignment({ ...editingAssignment, class: value })}
        style={styles.modalPicker}
        dropdownIconColor="#555"
      >
        <Picker.Item label="Select a class" value="" />
        {classes.map((className) => (
          <Picker.Item 
            key={className} 
            label={className} 
            value={className} 
          />
        ))}
      </Picker>
    </View>
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Subjects</Text>
    <View style={styles.subjectsContainer}>
      {subjects.map((subject) => (
        <Pressable
          key={subject}
          style={[
            styles.subjectButton,
            selectedSubjects.includes(subject) && styles.selectedSubjectButton
          ]}
          onPress={() => {
            if (selectedSubjects.includes(subject)) {
              setSelectedSubjects(selectedSubjects.filter((s) => s !== subject));
            } else {
              setSelectedSubjects([...selectedSubjects, subject]);
            }
          }}
        >
          <Text style={[
            styles.subjectButtonText,
            selectedSubjects.includes(subject) && styles.selectedSubjectButtonText
          ]}>
            {subject}
          </Text>
        </Pressable>
      ))}
    </View>
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Deadline</Text>
    <TouchableOpacity 
      style={styles.dateButton}
      onPress={() => setShowDatePicker(true)}
    >
      <Icon name="event" size={20} color="#555" />
      <Text style={styles.dateButtonText}>
        {editingAssignment.deadline.toDateString()}
      </Text>
    </TouchableOpacity>
    {showDatePicker && (
      <DateTimePicker
        value={editingAssignment.deadline}
        mode="date"
        display="default"
        onChange={(event, date) => {
          setShowDatePicker(false);
          if (date) setEditingAssignment({ ...editingAssignment, deadline: date });
        }}
      />
    )}
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Attached Files</Text>
    {editingAssignment.attachments.length > 0 ? (
      editingAssignment.attachments.filter(file => file).map((file, index) => (
        <View key={index} style={styles.fileItem}>
          <TouchableOpacity 
            style={styles.filePreview}
            onPress={() => handleViewFile(file.file_url, file.file_name || 'file')}
            disabled={fileLoading === file.file_url}
          >
            <Icon name="insert-drive-file" size={20} color={GOLD_ICON_COLOR} />
            <Text style={styles.fileName} numberOfLines={1} ellipsizeMode="tail">
              {file.file_name || 'Unnamed file'}
            </Text>
            {fileLoading === file.file_url && (
              <ActivityIndicator size="small" color="#2196F3" style={styles.loadingIndicator} />
            )}
          </TouchableOpacity>
          <TouchableOpacity 
            onPress={() => handleDeleteFile(file.file_url, editingAssignment.id)}
            style={styles.deleteFileButton}
          >
            <Icon name="delete" size={16} color="#F44336" />
          </TouchableOpacity>
        </View>
      ))
    ) : (
      <Text style={styles.noFilesText}>No files attached</Text>
    )}
  </View>

  <View style={styles.inputGroup}>
    <Text style={styles.inputLabel}>Status</Text>
    <View style={styles.pickerContainer}>
      <Picker
        selectedValue={editingAssignment.status}
        onValueChange={(value) => setEditingAssignment({ ...editingAssignment, status: value })}
        style={styles.modalPicker}
        dropdownIconColor="#555"
      >
        <Picker.Item label="Not started" value="Not started" />
        <Picker.Item label="In progress" value="In progress" />
        <Picker.Item label="Submitted" value="Submitted" />
      </Picker>
    </View>
  </View>

  <TouchableOpacity 
    style={styles.submitButton}
    onPress={handleEditAssignment}
  >
    <Text style={styles.submitButtonText}>Update Assignment</Text>
  </TouchableOpacity>
</ScrollView>
      </Modal>
    </View>
  );
};

export default AssignmentsScreen;