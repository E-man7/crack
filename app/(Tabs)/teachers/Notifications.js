import React, { useState, useEffect } from 'react';
import { EmptyState } from '../../../components/ui/kit';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Modal, TextInput, ActivityIndicator, Alert, Platform } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import Toast from 'react-native-toast-message';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import { getCurrentUserSchoolId, filterBySchoolId } from '../../../utils/schoolFilter';
import Screen from '../../../components/layout/Screen';

// Spacing is sized for a typical phone width. It used to scale with the
// screen width read once at startup, which gave huge padding on tablets and
// stale values after rotation; layout now adapts through flex instead.
const windowWidth = 390;

const NotificationsScreen = () => {
  const [modalVisible, setModalVisible] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [recipientType, setRecipientType] = useState('all');
  const [recipientId, setRecipientId] = useState('');
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [teacherClass, setTeacherClass] = useState(null);
  const [classes, setClasses] = useState([]);
  const [students, setStudents] = useState([]);
  const [selectedClass, setSelectedClass] = useState(null);
  const [studentAdmNo, setStudentAdmNo] = useState('');
  const [currentUser, setCurrentUser] = useState(null);
  const [selectedNotification, setSelectedNotification] = useState(null);
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [schoolId, setSchoolId] = useState(null);

  const { isDarkMode } = useTheme();

  useEffect(() => {
    const init = async () => {
      const id = await getCurrentUserSchoolId();
      setSchoolId(id);
      fetchCurrentUser();
      fetchClasses(id);
      fetchTeacherClass(id);
      fetchNotifications();
    };
    init();
  }, []);

  const fetchCurrentUser = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setCurrentUser(user);
    } catch (error) {
      console.error('Error fetching current user:', error);
    }
  };

  // Update fetchTeacherClass to accept schoolId and filter by it
  const fetchTeacherClass = async (schoolIdParam) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data, error } = await supabase
        .from('teachers')
        .select('class_teacher, tsc_number, school_id')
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
    setLoading(true);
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
      setLoading(false);
    }
  };

  // Update fetchStudentsByClass to accept schoolId and filter by it
  const fetchStudentsByClass = async (classId, schoolIdParam) => {
    try {
      const { data, error } = await supabase
        .from('students')
        .select('id, name, adm_no, school_id')
        .eq('class', classId);

      if (error) throw error;
      // Always filter students by schoolId using filterBySchoolId
      const filtered = schoolIdParam || schoolId ? filterBySchoolId(data, schoolIdParam || schoolId) : data;
      setStudents(filtered || []);
    } catch (error) {
      console.error('Error fetching students:', error);
    }
  };

  const fetchNotifications = async () => {
    setLoading(true);
    try {
      // Always filter by school_id first
      let schoolFilter = schoolId;
      if (!schoolFilter && currentUser?.user_metadata?.tsc_number) {
        const { data: teacherData, error: teacherError } = await supabase
          .from('teachers')
          .select('school_id')
          .eq('tsc_number', currentUser.user_metadata.tsc_number)
          .maybeSingle();
        if (!teacherError && teacherData?.school_id) {
          schoolFilter = teacherData.school_id;
        }
      }

      let query = supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false });

      if (schoolFilter) {
        query = query.eq('school_id', schoolFilter);
      }

      const { data: notificationsData, error } = await query;
      if (error) throw error;

      // Filter notifications by school_id match FIRST
      let filteredNotifications = (notificationsData || []).filter(
        n => n.school_id === schoolFilter
      );

      // Only show notifications created by this teacher (if teacherClass and currentUser are set)
      if (currentUser?.user_metadata?.tsc_number) {
        filteredNotifications = filteredNotifications.filter(
          n => n.created_by === currentUser.user_metadata.tsc_number
        );
      }

      if (!teacherClass) {
        filteredNotifications = filteredNotifications.filter(n =>
          n.recipient_type === 'all' ||
          (n.recipient_type === 'class_teacher' && n.recipient_id === null)
        );
        setNotifications(filteredNotifications);
        return;
      }

      const finalNotifications = [];
      for (const notification of filteredNotifications) {
        if (notification.recipient_type === 'all') {
          finalNotifications.push(notification);
          continue;
        }
        if (notification.recipient_type === 'class' &&
            notification.recipient_id === teacherClass) {
          finalNotifications.push(notification);
          continue;
        }
        if (notification.recipient_type === 'class_teacher' &&
            (notification.recipient_id === teacherClass || notification.recipient_id === null)) {
          finalNotifications.push(notification);
          continue;
        }
        if (notification.recipient_type === 'student') {
          const { data: studentData, error: studentError } = await supabase
            .from('students')
            .select('class')
            .eq('adm_no', notification.recipient_id)
            .single();
          if (!studentError && studentData && studentData.class === teacherClass) {
            finalNotifications.push(notification);
          }
        }
      }

      setNotifications(finalNotifications);
      showToast('Notifications updated');
    } catch (error) {
      console.error('Error fetching notifications:', error.message);
      showToast('Failed to fetch notifications');
    } finally {
      setLoading(false);
    }
  };

  // App-wide toast (host in app/_layout.tsx); ToastAndroid only exists on Android.
  const showToast = (message) => {
    Toast.show({ type: 'info', text1: message, position: 'top', visibilityTime: 2500 });
  };

  const handleSendNotification = async () => {
    if (!title.trim() || !content.trim()) {
      showToast('Please fill in the title and content');
      return;
    }
  
    if (recipientType !== 'all' && !recipientId.trim() && !studentAdmNo.trim() && recipientType !== 'class-teacher') {
      showToast(`Please provide a ${recipientType === 'class' ? 'Class' : 'Admission No'}`);
      return;
    }
  
    setLoading(true);
    try {
      if (recipientType === 'student') {
        const { data: studentData, error: studentError } = await supabase
          .from('students')
          .select('class')
          .eq('adm_no', studentAdmNo)
          .single();
  
        if (studentError || !studentData) {
          throw new Error('Student not found');
        }
  
        if (teacherClass && studentData.class !== teacherClass) {
          throw new Error('Student is not in your class');
        }
      }
  
      const finalRecipientId = recipientType === 'student' ? studentAdmNo : 
                            (recipientType === 'class-teacher' ? teacherClass : recipientId);
  
      // Get teacher's TSC number from current user metadata
      const tscNumber = currentUser?.user_metadata?.tsc_number;
      if (!tscNumber) {
        throw new Error('Unable to verify your identity');
      }

      // Fetch teacher's school_id using TSC number
      let teacherSchoolId = null;
      const { data: teacherData, error: teacherError } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('tsc_number', tscNumber)
        .maybeSingle();
      if (teacherError) throw teacherError;
      teacherSchoolId = teacherData?.school_id || null;

      const { data, error } = await supabase
        .from('notifications')
        .insert([{
          title,
          content,
          recipient_type: recipientType,
          recipient_id: recipientType === 'all' ? null : finalRecipientId,
          created_at: new Date().toISOString(),
          created_by: tscNumber, // <-- set created_by field
          school_id: teacherSchoolId // <-- set school_id field
        }]);
  
      if (error) throw error;
  
      fetchNotifications();
      setModalVisible(false);
      setTitle('');
      setContent('');
      setRecipientType('all');
      setRecipientId('');
      setStudentAdmNo('');
      showToast('Notification sent successfully');
    } catch (error) {
      console.error('Error sending notification:', error.message);
      showToast(error.message || 'Failed to send notification');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteNotification = async (id, senderId) => {
    if (!currentUser) {
      showToast('You must be logged in to delete notifications');
      return;
    }
  
    // Get current teacher's TSC number
    const currentTeacherTsc = currentUser?.user_metadata?.tsc_number;
    if (!currentTeacherTsc) {
      showToast('Unable to verify your identity');
      return;
    }
  
    // Verify the notification was sent by this teacher
    if (senderId !== currentTeacherTsc) {
      showToast('You can only delete your own notifications');
      return;
    }
  
    Alert.alert(
      'Confirm Delete',
      'Are you sure you want to delete this notification?',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Delete',
          onPress: async () => {
            try {
              setLoading(true);
              const { error } = await supabase
                .from('notifications')
                .delete()
                .eq('id', id);
  
              if (error) throw error;
  
              fetchNotifications();
              showToast('Notification deleted');
            } catch (error) {
              console.error('Error deleting notification:', error);
              showToast('Failed to delete notification');
            } finally {
              setLoading(false);
            }
          },
          style: 'destructive',
        },
      ],
      { cancelable: true }
    );
  };

  const showNotificationDetail = (notification) => {
    setSelectedNotification(notification);
    setDetailModalVisible(true);
  };

  const getRecipientText = (notification) => {
    switch (notification.recipient_type) {
      case 'all':
        return 'All';
      case 'class':
        return `Class ${notification.recipient_id}`;
      case 'student':
        return `Student (Admission No: ${notification.recipient_id})`;
      case 'class_teacher':
        return notification.recipient_id 
          ? `Class Teacher of ${notification.recipient_id}`
          : 'All Class Teachers';
      default:
        return notification.recipient_type;
    }
  };

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      padding: Math.max(12, windowWidth * 0.04),
      backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
    },
    header: {
      fontSize: 24,
      fontWeight: 'bold',
      color: isDarkMode ? '#FFF' : '#2d3436',
      marginBottom: Math.max(14, windowWidth * 0.04),
      textAlign: 'center',
    },
    notificationCard: {
      backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
      padding: Math.max(12, windowWidth * 0.04),
      borderRadius: 12,
      marginBottom: Math.max(12, windowWidth * 0.04),
      borderLeftWidth: 4,
      borderLeftColor: '#0984e3',
      shadowColor: '#0984e3',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.18,
      shadowRadius: 16,
      elevation: 8,
      zIndex: 1, 
    },
    notificationHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: Math.max(4, windowWidth * 0.01),
    },
    notificationDate: {
      fontSize: 12,
      color: isDarkMode ? '#BBB' : '#636e72',
    },
    deleteButton: {
      backgroundColor: '#ff7675',
      paddingHorizontal: Math.max(7, windowWidth * 0.02),
      paddingVertical: Math.max(3, windowWidth * 0.01),
      borderRadius: 5,
    },
    deleteButtonText: {
      color: '#fff',
      fontSize: 12,
    },
    notificationTitle: {
      fontSize: 18,
      fontWeight: '700',
      marginBottom: Math.max(6, windowWidth * 0.015),
      color: isDarkMode ? '#FFF' : '#2d3436',
    },
    notificationMessage: {
      fontSize: 15,
      marginBottom: Math.max(8, windowWidth * 0.02),
      color: isDarkMode ? '#BBB' : '#555',
      lineHeight: 22,
    },
    notificationRecipient: {
      fontSize: 13,
      color: '#0984e3',
      fontWeight: '600',
      backgroundColor: isDarkMode ? 'rgba(9,132,227,0.12)' : 'rgba(152, 193, 255, 0.2)',
      paddingHorizontal: Math.max(7, windowWidth * 0.02),
      paddingVertical: Math.max(3, windowWidth * 0.01),
      borderRadius: 10,
      alignSelf: 'flex-start',
    },
    emptyState: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: Math.max(12, windowWidth * 0.04),
    },
    emptyStateText: {
      fontSize: 16,
      color: isDarkMode ? '#BBB' : '#636e72',
      textAlign: 'center',
    },
    announcementButton: {
      position: 'absolute',
      bottom: Math.max(14, windowWidth * 0.04),
      right: Math.max(14, windowWidth * 0.04),
      backgroundColor: '#007bff',
      padding: Platform.OS === 'web' ? 10 : Math.max(12, windowWidth * 0.04), // reduced for web
      borderRadius: Platform.OS === 'web' ? 18 : Math.max(24, windowWidth * 0.08), // reduced for web
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 3,
      minWidth: Platform.OS === 'web' ? 120 : undefined, // ensure button is not too small
    },
    announcementButtonText: {
      color: '#fff',
      fontSize: Platform.OS === 'web' ? 13 : 16, // reduced for web
    },
    modalOverlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0, 0, 0, 0.3)',
    },
    modalContent: {
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: Math.max(18, windowWidth * 0.045),
      maxHeight: '80%',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -2 },
      shadowOpacity: 0.1,
      shadowRadius: 10,
    },
    detailModalContent: {
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: Math.max(18, windowWidth * 0.045),
      maxHeight: '80%',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -2 },
      shadowOpacity: 0.1,
      shadowRadius: 10,
    },
    detailModalScroll: {
      maxHeight: '70%',
      marginVertical: Math.max(10, windowWidth * 0.025),
    },
    modalTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      marginBottom: Math.max(14, windowWidth * 0.04),
      textAlign: 'center',
      color: isDarkMode ? '#FFF' : '#2d3436',
    },
    detailModalTitle: {
      fontSize: 22,
      fontWeight: 'bold',
      marginBottom: Math.max(4, windowWidth * 0.01),
      color: isDarkMode ? '#FFF' : '#2d3436',
    },
    detailModalDate: {
      fontSize: 14,
      color: isDarkMode ? '#BBB' : '#636e72',
      marginBottom: Math.max(8, windowWidth * 0.02),
    },
    detailModalRecipient: {
      fontSize: 16,
      color: '#0984e3',
      marginBottom: Math.max(10, windowWidth * 0.025),
      fontWeight: '600',
    },
    detailModalContentText: {
      fontSize: 16,
      color: isDarkMode ? '#BBB' : '#555',
      lineHeight: 24,
    },
    input: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#dfe6e9',
      borderRadius: 10,
      padding: Math.max(10, windowWidth * 0.025),
      marginBottom: Math.max(12, windowWidth * 0.03),
      fontSize: 16,
      backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
      color: isDarkMode ? '#FFF' : '#212529',
    },
    multilineInput: {
      minHeight: 120,
      textAlignVertical: 'top',
    },
    picker: {
      minHeight: 50,
      width: '100%',
      marginBottom: Math.max(12, windowWidth * 0.03),
      backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDarkMode ? '#23262F' : '#dfe6e9',
      color: isDarkMode ? '#FFF' : '#212529',
    },
    sendButton: {
      backgroundColor: '#00b894',
      padding: Math.max(10, windowWidth * 0.025),
      borderRadius: 10,
      alignItems: 'center',
      marginBottom: Math.max(10, windowWidth * 0.025),
      shadowColor: '#00b894',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 6,
    },
    sendButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '600',
    },
    closeButtonText: {
      color: isDarkMode ? '#BBB' : '#636e72',
      fontSize: 16,
      fontWeight: '600',
      textAlign: 'center',
      padding: Math.max(8, windowWidth * 0.02),
    },
    closeDetailButton: {
      backgroundColor: '#0984e3',
      padding: Math.max(10, windowWidth * 0.025),
      borderRadius: 10,
      alignItems: 'center',
      marginTop: Math.max(10, windowWidth * 0.025),
    },
    closeDetailButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '600',
    },
    noteText: {
      fontSize: 12,
      color: isDarkMode ? '#BBB' : '#636e72',
      marginBottom: Math.max(8, windowWidth * 0.02),
      fontStyle: 'italic',
    },
  });

  return (
    <Screen maxWidth={900} keyboard>
    <View style={styles.container}>
      <Text style={styles.header}>Notifications</Text>
      
      <ScrollView>
        {loading ? (
          <ActivityIndicator size="large" color="#007bff" />
        ) : notifications.length > 0 ? (
          notifications.map((notification) => (
            <TouchableOpacity 
              key={notification.id}
              style={styles.notificationCard}
              onPress={() => showNotificationDetail(notification)}
            >
              <View style={styles.notificationHeader}>
                <Text style={styles.notificationDate}>
                  {new Date(notification.created_at).toLocaleString()}
                </Text>
                {currentUser && (
                  <TouchableOpacity 
                    onPress={(e) => {
                      e.stopPropagation();
                    }}
                    style={styles.deleteButton}
                  >
                    <Text style={styles.deleteButtonText}>Delete</Text>
                  </TouchableOpacity>
                )}
              </View>
              <Text style={styles.notificationTitle}>{notification.title}</Text>
              <Text style={styles.notificationMessage} numberOfLines={2}>
                {notification.content}
              </Text>
              <Text style={styles.notificationRecipient}>
                Sent to: {getRecipientText(notification)}
              </Text>
            </TouchableOpacity>
          ))
        ) : (
          <EmptyState
            icon="bell-outline"
            title="No notifications yet"
            message="Announcements you send or receive will appear here. Use the + button to send one."
          />
        )}
      </ScrollView>

      <TouchableOpacity 
        style={styles.announcementButton} 
        onPress={() => setModalVisible(true)}
      >
        <Text style={styles.announcementButtonText}>Make an announcement</Text>
      </TouchableOpacity>

      {/* Notification Detail Modal */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={detailModalVisible}
        onRequestClose={() => setDetailModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.detailModalContent}>
            {selectedNotification && (
              <>
                <Text style={styles.detailModalTitle}>{selectedNotification.title}</Text>
                <Text style={styles.detailModalDate}>
                  {new Date(selectedNotification.created_at).toLocaleString()}
                </Text>
                <Text style={styles.detailModalRecipient}>
                  To: {getRecipientText(selectedNotification)}
                </Text>
                <ScrollView style={styles.detailModalScroll}>
                  <Text style={styles.detailModalContentText}>
                    {selectedNotification.content}
                  </Text>
                </ScrollView>
                <TouchableOpacity 
                  style={styles.closeDetailButton}
                  onPress={() => setDetailModalVisible(false)}
                >
                  <Text style={styles.closeDetailButtonText}>Close</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

      <Modal
        animationType="slide"
        transparent={true}
        visible={modalVisible}
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <ScrollView contentContainerStyle={styles.modalContent}>
            <Text style={styles.modalTitle}>Make an Announcement</Text>
            
            <TextInput
              style={styles.input}
              placeholder="Title"
              value={title}
              onChangeText={setTitle}
            />
            
            <TextInput
              style={[styles.input, styles.multilineInput]}
              placeholder="Content"
              value={content}
              onChangeText={setContent}
              multiline
            />
            
            <Picker
              selectedValue={recipientType}
              style={styles.picker}
              onValueChange={(itemValue) => {
                setRecipientType(itemValue);
                setRecipientId('');
                setStudentAdmNo('');
              }}
            >
              <Picker.Item label="All" value="all" />
              <Picker.Item label="Class" value="class" />
              {teacherClass && <Picker.Item label="Class Teacher" value="class-teacher" />}
              <Picker.Item label="Student" value="student" />
            </Picker>
            
            {recipientType === 'class' && (
              <Picker
                selectedValue={recipientId}
                style={styles.picker}
                onValueChange={(itemValue) => setRecipientId(itemValue)}
              >
                <Picker.Item label="Select a class" value="" />
                {classes.map((classItem) => (
                  <Picker.Item 
                    key={classItem} 
                    label={`Class ${classItem}`} 
                    value={classItem} 
                  />
                ))}
              </Picker>
            )}
            
            {recipientType === 'student' && (
              <>
                <TextInput
                  style={styles.input}
                  placeholder="Enter Student Admission Number"
                  value={studentAdmNo}
                  onChangeText={setStudentAdmNo}
                  keyboardType="numeric"
                />
                {teacherClass && (
                  <Text style={styles.noteText}>
                    Note: You can only send to students in your class ({teacherClass})
                  </Text>
                )}
              </>
            )}
            
            {recipientType === 'class-teacher' && teacherClass && (
              <Text style={styles.noteText}>
                This will be sent to the teacher of class {teacherClass}
              </Text>
            )}
            
            <TouchableOpacity 
              style={styles.sendButton} 
              onPress={handleSendNotification}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.sendButtonText}>Send</Text>
              )}
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={styles.closeButton} 
              onPress={() => setModalVisible(false)}
              disabled={loading}
            >
              <Text style={styles.closeButtonText}>Close</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
    </View>
    </Screen>
  );
};

export default NotificationsScreen;