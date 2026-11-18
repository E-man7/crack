import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Alert, Modal, Platform, useWindowDimensions } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../../utils/schoolFilter';
import Screen from '../../../components/layout/Screen';

const AnnouncementManagement = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [announcements, setAnnouncements] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState(null);
  const [loading, setLoading] = useState(true);
  const [schoolId, setSchoolId] = useState(null);

  const [formData, setFormData] = useState({
    title: '',
    content: '',
    priority: 'normal',
    is_active: true,
  });

  const priorities = [
    { label: 'Low', value: 'low', color: '#10b981' },
    { label: 'Normal', value: 'normal', color: '#3b82f6' },
    { label: 'High', value: 'high', color: '#f59e0b' },
    { label: 'Urgent', value: 'urgent', color: '#ef4444' },
  ];

  const { width: screenWidth } = useWindowDimensions(); // updates on rotation / resize
  const modalContentWidth = Math.min(screenWidth - 40, 500);

  useEffect(() => {
    // Fetch schoolId first, then load announcements
    const init = async () => {
      const id = await getCurrentUserSchoolId();
      setSchoolId(id);
      if (id) loadAnnouncements(id);
    };
    init();
  }, []);

  // Accept schoolId as param
  const loadAnnouncements = async (schoolIdParam) => {
    try {
      if (!schoolIdParam) {
        setLoading(false);
        return;
      }
      // 1. Fetch announcements from notifications table
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('notification_type', 'announcement')
        .eq('school_id', schoolIdParam)
        .order('created_at', { ascending: false });

      if (error) {
        Alert.alert('Error', 'Failed to load announcements');
        console.error('Error loading announcements:', error);
        return;
      }

      // 2. Fetch all teachers for sender name lookup
      const { data: teachers, error: teachersError } = await supabase
        .from('teachers')
        .select('tsc_number, name')
        .eq('school_id', schoolIdParam);

      if (teachersError) {
        Alert.alert('Error', 'Failed to load teacher info');
        console.error('Error loading teachers:', teachersError);
        return;
      }

      // 3. Attach teacher info to each announcement
      const announcementsWithSender = (data || []).map(a => ({
        ...a,
        teachers: teachers?.find(t => t.tsc_number === a.created_by) || null,
      }));

      setAnnouncements(announcementsWithSender);
    } catch (error) {
      console.error('Error in loadAnnouncements:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveAnnouncement = async () => {
    try {
      if (!formData.title.trim() || !formData.content.trim()) {
        Alert.alert('Error', 'Please fill in title and content');
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }
      // Get teacher's TSC number using robust TSC/UUID fallback logic
      const tscNumber = user.user_metadata?.tsc_number;
      // Use schoolId from state
      const school_id = schoolId;
      let teacherData;

      if (tscNumber) {
        const { data, error } = await supabase
          .from('teachers')
          .select('tsc_number')
          .eq('tsc_number', tscNumber)
          .eq('school_id', school_id)
          .maybeSingle();

        if (!error && data) {
          teacherData = data;
        }
      }

      if (!teacherData) {
        const { data, error } = await supabase
          .from('teachers')
          .select('tsc_number')
          .eq('uuid_id', user.id)
          .eq('school_id', school_id)
          .maybeSingle();

        if (error || !data) {
          Alert.alert('Error', 'Failed to get teacher information');
          return;
        }
        teacherData = data;
      }

      const announcementData = {
        ...formData,
        created_by: teacherData.tsc_number, // <-- use created_by instead of sender_id
        notification_type: 'announcement', // Always set type
        school_id: school_id,
      };

      let result;
      if (editingAnnouncement) {
        result = await supabase
          .from('notifications')
          .update(announcementData)
          .eq('id', editingAnnouncement.id);
      } else {
        result = await supabase
          .from('notifications')
          .insert([announcementData]);
      }

      if (result.error) {
        // Handle RLS error with a user-friendly message
        if (
          result.error.code === '42501' &&
          result.error.message &&
          result.error.message.includes('row-level security')
        ) {
          Alert.alert(
            'Permission Error',
            'You do not have permission to create or update announcements. Please contact your administrator.'
          );
        } else {
          Alert.alert('Error', 'Failed to save announcement');
        }
        console.error('Error saving announcement:', result.error);
        return;
      }

      Alert.alert('Success', `Announcement ${editingAnnouncement ? 'updated' : 'created'} successfully`);
      setShowModal(false);
      resetForm();
      loadAnnouncements(school_id);
    } catch (error) {
      console.error('Error in handleSaveAnnouncement:', error);
      Alert.alert('Error', 'An unexpected error occurred');
    }
  };

  const handleEditAnnouncement = (announcement) => {
    setEditingAnnouncement(announcement);
    setFormData({
      title: announcement.title,
      content: announcement.content,
      priority: announcement.priority || 'normal',
      is_active: announcement.is_active,
    });
    setShowModal(true);
  };

  const handleDeleteAnnouncement = (announcement) => {
    Alert.alert(
      'Delete Announcement',
      `Are you sure you want to delete "${announcement.title}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteAnnouncement(announcement.id) },
      ]
    );
  };

  const handleToggleActive = async (announcement) => {
    try {
      const { error } = await supabase
        .from('notifications')
        .update({ is_active: !announcement.is_active })
        .eq('id', announcement.id);

      if (error) {
        Alert.alert('Error', 'Failed to update announcement status');
        console.error('Error updating announcement:', error);
        return;
      }

      loadAnnouncements();
    } catch (error) {
      console.error('Error in handleToggleActive:', error);
    }
  };

  const deleteAnnouncement = async (id) => {
    try {
      const { error } = await supabase
        .from('notifications')
        .delete()
        .eq('id', id);

      if (error) {
        Alert.alert('Error', 'Failed to delete announcement');
        console.error('Error deleting announcement:', error);
        return;
      }

      Alert.alert('Success', 'Announcement deleted successfully');
      loadAnnouncements();
    } catch (error) {
      console.error('Error in deleteAnnouncement:', error);
    }
  };

  const resetForm = () => {
    setFormData({
      title: '',
      content: '',
      priority: 'normal',
      is_active: true,
    });
    setEditingAnnouncement(null);
  };

  const formatTimeAgo = (date) => {
    const now = new Date();
    const created = new Date(date);
    const diffMs = now - created;
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMinutes = Math.floor(diffMs / (1000 * 60));

    if (diffDays > 0) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;
    if (diffHours > 0) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
    if (diffMinutes > 0) return `${diffMinutes} minute${diffMinutes > 1 ? 's' : ''} ago`;
    return 'Just now';
  };

  const getPriorityColor = (priority) => {
    const priorityObj = priorities.find(p => p.value === priority);
    return priorityObj ? priorityObj.color : '#3b82f6';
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
    addButton: {
      backgroundColor: '#f59e0b',
      paddingHorizontal: 15,
      paddingVertical: 8,
      borderRadius: 8,
      flexDirection: 'row',
      alignItems: 'center',
    },
    addButtonText: {
      color: '#ffffff',
      fontWeight: '600',
      marginLeft: 5,
    },
    content: {
      flex: 1,
      padding: 15,
    },
    announcementItem: {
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
    },
    announcementHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 10,
    },
    announcementTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      flex: 1,
      marginRight: 10,
    },
    priorityBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      flexDirection: 'row',
      alignItems: 'center',
    },
    priorityText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#ffffff',
      marginLeft: 4,
    },
    announcementContent: {
      fontSize: 16,
      color: isDarkMode ? '#d1d5db' : '#374151',
      lineHeight: 22,
      marginBottom: 15,
    },
    announcementMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },
    metaText: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#6b7280',
    },
    statusContainer: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    statusDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      marginRight: 5,
    },
    statusText: {
      fontSize: 12,
      fontWeight: '600',
    },
    announcementActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      borderTopWidth: 1,
      borderTopColor: isDarkMode ? '#333' : '#e2e8f0',
      paddingTop: 10,
    },
    actionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 6,
      marginLeft: 8,
    },
    actionButtonText: {
      color: '#ffffff',
      fontWeight: '600',
      marginLeft: 4,
      fontSize: 12,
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
      maxHeight: '90%',
      width: modalContentWidth,
      alignSelf: 'center',
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 20,
    },
    modalTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    closeButton: {
      padding: 5,
    },
    formGroup: {
      marginBottom: 15,
    },
    label: {
      fontSize: 14,
      fontWeight: '600',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 5,
    },
    input: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    textArea: {
      minHeight: 100,
      textAlignVertical: 'top',
    },
    picker: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    dateButton: {
      borderWidth: 1,
      borderColor: isDarkMode ? '#333' : '#d1d5db',
      borderRadius: 8,
      padding: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: isDarkMode ? '#181A20' : '#ffffff',
    },
    dateButtonText: {
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    clearDateButton: {
      marginLeft: 10,
      padding: 5,
    },
    switchContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    switchLabel: {
      fontSize: 16,
      color: isDarkMode ? '#ffffff' : '#1e293b',
    },
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      marginTop: 20,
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
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f8fafc'} topColor={isDarkMode ? '#23262F' : '#ffffff'} keyboard>
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Icon name="arrow-left" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Announcements</Text>
        <TouchableOpacity
          style={styles.addButton}
          onPress={() => {
            resetForm();
            setShowModal(true);
          }}
        >
          <Icon name="bullhorn" size={16} color="#ffffff" />
          <Text style={styles.addButtonText}>New</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {announcements.length === 0 ? (
          <View style={styles.emptyState}>
            <Icon name="bullhorn" size={80} color={isDarkMode ? '#374151' : '#9ca3af'} />
            <Text style={styles.emptyStateText}>
              No announcements found.{'\n'}Create your first announcement to notify all teachers.
            </Text>
          </View>
        ) : (
          announcements.map((announcement) => (
            <View key={announcement.id} style={styles.announcementItem}>
              <View style={styles.announcementHeader}>
                <Text style={styles.announcementTitle}>{announcement.title}</Text>
                <View style={[styles.priorityBadge, { backgroundColor: getPriorityColor(announcement.priority) }]}>
                  <Icon 
                    name={announcement.priority === 'urgent' ? 'alert' : 'flag'} 
                    size={12} 
                    color="#ffffff" 
                  />
                  <Text style={styles.priorityText}>
                    {announcement.priority.toUpperCase()}
                  </Text>
                </View>
              </View>

              <Text style={styles.announcementContent}>{announcement.content}</Text>

              <View style={styles.announcementMeta}>
                <Text style={styles.metaText}>
                  By {announcement.teachers?.name} • {formatTimeAgo(announcement.created_at)}
                </Text>
                <View style={styles.statusContainer}>
                  <View 
                    style={[
                      styles.statusDot, 
                      { backgroundColor: announcement.is_active ? '#10b981' : '#6b7280' }
                    ]} 
                  />
                  <Text 
                    style={[
                      styles.statusText, 
                      { color: announcement.is_active ? '#10b981' : '#6b7280' }
                    ]}
                  >
                    {announcement.is_active ? 'Active' : 'Inactive'}
                  </Text>
                </View>
              </View>

              <View style={styles.announcementActions}>
                <TouchableOpacity
                  style={[styles.actionButton, { 
                    backgroundColor: announcement.is_active ? '#6b7280' : '#10b981' 
                  }]}
                  onPress={() => handleToggleActive(announcement)}
                >
                  <Icon 
                    name={announcement.is_active ? 'pause' : 'play'} 
                    size={12} 
                    color="#ffffff" 
                  />
                  <Text style={styles.actionButtonText}>
                    {announcement.is_active ? 'Deactivate' : 'Activate'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#3b82f6' }]}
                  onPress={() => handleEditAnnouncement(announcement)}
                >
                  <Icon name="pencil" size={12} color="#ffffff" />
                  <Text style={styles.actionButtonText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionButton, { backgroundColor: '#ef4444' }]}
                  onPress={() => handleDeleteAnnouncement(announcement)}
                >
                  <Icon name="delete" size={12} color="#ffffff" />
                  <Text style={styles.actionButtonText}>Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Add/Edit Modal */}
      <Modal
        visible={showModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowModal(false)}
      >
        <View style={styles.modalOverlay}>
          <ScrollView style={styles.modalContent} showsVerticalScrollIndicator={false}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingAnnouncement ? 'Edit Announcement' : 'New Announcement'}
              </Text>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={() => setShowModal(false)}
              >
                <Icon name="close" size={24} color={isDarkMode ? '#ffffff' : '#1e293b'} />
              </TouchableOpacity>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Title *</Text>
              <TextInput
                style={styles.input}
                value={formData.title}
                onChangeText={(text) => setFormData({ ...formData, title: text })}
                placeholder="Enter announcement title"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Content *</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                value={formData.content}
                onChangeText={(text) => setFormData({ ...formData, content: text })}
                placeholder="Enter announcement content"
                placeholderTextColor={isDarkMode ? '#6b7280' : '#9ca3af'}
                multiline
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>Priority</Text>
              <View style={styles.picker}>
                <Picker
                  selectedValue={formData.priority}
                  onValueChange={(value) => setFormData({ ...formData, priority: value })}
                  style={{ color: isDarkMode ? '#ffffff' : '#1e293b' }}
                >
                  {priorities.map((priority) => (
                    <Picker.Item 
                      key={priority.value} 
                      label={priority.label} 
                      value={priority.value} 
                    />
                  ))}
                </Picker>
              </View>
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
                style={[styles.modalButton, { backgroundColor: '#f59e0b' }]}
                onPress={handleSaveAnnouncement}
              >
                <Text style={[styles.modalButtonText, { color: '#ffffff' }]}>
                  {editingAnnouncement ? 'Update' : 'Publish'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
    </Screen>
  );
};

export default AnnouncementManagement;