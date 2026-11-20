import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, TouchableOpacity, RefreshControl, Modal, Pressable } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useCachedQuery } from '../../utils/useCachedQuery';
import { format } from 'date-fns/format';
import { isToday } from 'date-fns/isToday';
import { isThisWeek } from 'date-fns/isThisWeek';
import { parseISO } from 'date-fns/parseISO';
import Toast from 'react-native-toast-message';
import { useTheme } from '../../ThemeContext'; 
import Screen from '../../../components/layout/Screen';
import { useNavLayout } from '../../../components/layout/AdaptiveTabBar';

const NotificationsScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode); 
  // Phones show the floating hamburger top-right; move the count badge clear of it.
  const { isSide } = useNavLayout();

  const [selectedNotification, setSelectedNotification] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);

  // Cached on the phone (see app/queryClient.js), so it still shows offline.
  const {
    data, loading, refreshing, onRefresh, retry, setData, error: loadError,
  } = useCachedQuery('student-notifications', async ({ user }) => {
    const { data: studentData, error: studentError } = await supabase
      .from('students')
      .select('*')
      .eq('adm_no', user?.user_metadata?.adm_no || '')
      .single();
    if (studentError) throw studentError;

    const { data: allNotifications, error: notificationError } = await supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false });
    if (notificationError) throw notificationError;

    const notifications = allNotifications.filter((notification) => {
      if (notification.recipient_type === 'all') return true;
      if (notification.recipient_type === 'student' && notification.recipient_id === studentData.adm_no) return true;
      if (notification.recipient_type === 'class' && notification.recipient_id === studentData.class) return true;
      return false;
    });
    return { studentInfo: studentData, notifications };
  });

  const studentInfo = data?.studentInfo ?? null;
  const notifications = data?.notifications ?? [];
  const fetchData = onRefresh;

  useEffect(() => {
    if (loadError && !data) return; // the error screen covers this
    if (loadError) {
      Toast.show({ type: 'error', text1: 'Error', text2: 'Failed to load notifications', position: 'top' });
    }
  }, [loadError]); // eslint-disable-line react-hooks/exhaustive-deps

  // Toast notifications that arrived since the last load (not on first load).
  const seenIdsRef = useRef(null);
  useEffect(() => {
    if (!data) return;
    const ids = new Set(notifications.map(n => n.id));
    if (seenIdsRef.current) {
      notifications.filter(n => !seenIdsRef.current.has(n.id)).forEach(n => showToastNotification(n));
    }
    seenIdsRef.current = ids;
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const showToastNotification = (notification) => {
    Toast.show({
      type: notification.is_important ? 'error' : 'info',
      text1: notification.title,
      text2: notification.content,
      position: 'top',
      visibilityTime: 4000,
      autoHide: true,
      topOffset: 50,
      onPress: () => {
        setSelectedNotification(notification);
        setModalVisible(true);
        Toast.hide();
      }
    });
  };

  useEffect(() => {
    if (!studentInfo) return undefined;
    const notificationsSubscription = supabase
      .channel('notifications_changes')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
        },
        (payload) => {
          const newNotification = payload.new;
          if (
            newNotification.recipient_type === 'all' ||
            (newNotification.recipient_type === 'student' && newNotification.recipient_id === studentInfo?.adm_no) ||
            (newNotification.recipient_type === 'class' && newNotification.recipient_id === studentInfo?.class)
          ) {
            // Adding it to the cache; the effect above shows the toast.
            setData(old => (old.notifications.some(n => n.id === newNotification.id)
              ? old
              : { ...old, notifications: [newNotification, ...old.notifications] }));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(notificationsSubscription);
    };
  }, [studentInfo?.adm_no, studentInfo?.class]); // eslint-disable-line react-hooks/exhaustive-deps

  const groupNotificationsByTime = (notifications) => {
    const grouped = {
      today: [],
      thisWeek: [],
      earlier: [],
    };

    notifications.forEach((notification) => {
      const notificationDate = parseISO(notification.created_at);
      
      if (isToday(notificationDate)) {
        grouped.today.push(notification);
      } else if (isThisWeek(notificationDate, { weekStartsOn: 1 })) {
        grouped.thisWeek.push(notification);
      } else {
        grouped.earlier.push(notification);
      }
    });

    return grouped;
  };

  const groupedNotifications = groupNotificationsByTime(notifications);

  const NotificationItem = ({ notification }) => (
    <TouchableOpacity 
      style={[
        styles.notificationCard,
        notification.is_important && styles.importantCard
      ]}
      onPress={() => {
        setSelectedNotification(notification);
        setModalVisible(true);
      }}
    >
      <View style={styles.notificationHeader}>
        <View style={styles.notificationIcon}>
          <MaterialIcons 
            name={notification.is_important ? 'error' : 'notifications'} 
            size={24} 
            color={notification.is_important ? '#FF5252' : '#0984e3'} // changed from #037f8c to #0984e3
          />
        </View>
        <Text style={styles.notificationTitle}>{notification.title}</Text>
      </View>
      <Text 
        style={styles.notificationContent}
        numberOfLines={2}
        ellipsizeMode="tail"
      >
        {notification.content}
      </Text>
      <View style={styles.notificationFooter}>
        <Text style={styles.notificationDate}>
          {format(parseISO(notification.created_at), 'MMM d, h:mm a')}
        </Text>
        {notification.recipient_type !== 'all' && (
          <View style={[
            styles.recipientBadge,
            notification.recipient_type === 'class' ? styles.classBadge : styles.personalBadge
          ]}>
            <Text style={styles.recipientText}>
              {notification.recipient_type === 'class' ? 'Class' : 'Personal'}
            </Text>
          </View>
        )}
      </View>
    </TouchableOpacity>
  );

  if (loading && !refreshing) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#FAFAFA'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? "#0984e3" : "#037f8c"} />
      </View>
      </Screen>
    );
  }

  if (!studentInfo) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#FAFAFA'}>
      <View style={styles.errorContainer}>
        <MaterialIcons name="error-outline" size={48} color="#FF5252" />
        <Text style={styles.errorText}>Failed to load student data</Text>
        <TouchableOpacity style={styles.retryButton} onPress={retry}>
          <Text style={styles.retryText}>Try Again</Text>
        </TouchableOpacity>
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#f8f9fa'} topColor="#037f8c" style={styles.safeArea}>
      <View style={styles.headerContainer}>
        <Text style={styles.headerText}>Notifications</Text>
        {notifications.length > 0 && (
          <View style={[styles.notificationCount, !isSide && { right: 52 }]}>
            <Text style={styles.notificationCountText}>{notifications.length}</Text>
          </View>
        )}
      </View>
      <ScrollView 
        style={styles.container}
        refreshControl={
          <RefreshControl 
            refreshing={refreshing} 
            onRefresh={fetchData}
            colors={[isDarkMode ? '#0984e3' : '#037f8c']}
            tintColor={isDarkMode ? '#0984e3' : '#037f8c'}
          />
        }
      >
        {notifications.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons name="notifications-off" size={48} color="#037f8c" />
            <Text style={styles.emptyText}>No notifications yet</Text>
            <Text style={styles.emptySubtext}>We'll notify you when something arrives</Text>
          </View>
        ) : (
          <>
            {groupedNotifications.today.length > 0 && (
              <View style={styles.groupContainer}>
                <Text style={styles.groupHeader}>Today</Text>
                {groupedNotifications.today.map((notification) => (
                  <NotificationItem key={notification.id} notification={notification} />
                ))}
              </View>
            )}

            {groupedNotifications.thisWeek.length > 0 && (
              <View style={styles.groupContainer}>
                <Text style={styles.groupHeader}>This Week</Text>
                {groupedNotifications.thisWeek.map((notification) => (
                  <NotificationItem key={notification.id} notification={notification} />
                ))}
              </View>
            )}

            {groupedNotifications.earlier.length > 0 && (
              <View style={styles.groupContainer}>
                <Text style={styles.groupHeader}>Earlier</Text>
                {groupedNotifications.earlier.map((notification) => (
                  <NotificationItem key={notification.id} notification={notification} />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>

      <Modal
        animationType="fade"
        transparent={true}
        visible={modalVisible}
        onRequestClose={() => setModalVisible(false)}
      >
        <Pressable 
          style={styles.modalOverlay} 
          onPress={() => setModalVisible(false)}
        >
          <View style={styles.modalContainer}>
            <Pressable>
              <View style={styles.modalContent}>
                {selectedNotification && (
                  <>
                    <View style={styles.modalHeader}>
                      <Text style={styles.modalTitle}>{selectedNotification.title}</Text>
                      <Pressable
                        style={styles.closeButton}
                        onPress={() => setModalVisible(false)}
                      >
                        <MaterialIcons name="close" size={24} color="#666" />
                      </Pressable>
                    </View>
                    <Text style={styles.modalDate}>
                      {format(parseISO(selectedNotification.created_at), 'EEEE, MMMM d, yyyy - h:mm a')}
                    </Text>
                    <ScrollView 
                      style={styles.modalBody}
                      contentContainerStyle={styles.modalBodyContent}
                    >
                      <Text style={styles.modalText}>{selectedNotification.content}</Text>
                      {selectedNotification.recipient_type !== 'all' && (
                        <View style={[
                          styles.recipientBadge,
                          selectedNotification.recipient_type === 'class' ? styles.classBadge : styles.personalBadge,
                          styles.modalBadge
                        ]}>
                          <Text style={styles.recipientText}>
                            {selectedNotification.recipient_type === 'class' 
                              ? 'For your class' 
                              : 'Personal notification'}
                          </Text>
                        </View>
                      )}
                    </ScrollView>
                  </>
                )}
              </View>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

    </Screen>
  );
};

const getStyles = (isDarkMode) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
    width: '100%',
  },
  container: {
    flex: 1,
    backgroundColor: isDarkMode ? '#181A20' : '#FAFAFA',
    paddingHorizontal: '4%',
    width: '100%',
    minWidth: 0,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDarkMode ? '#181A20' : '#FAFAFA',
    width: '100%',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDarkMode ? '#181A20' : '#FAFAFA',
    padding: 20,
    width: '100%',
  },
  errorText: {
    fontSize: 18,
    color: isDarkMode ? '#FFF' : '#333',
    marginTop: 16,
    marginBottom: 24,
    fontWeight: '500',
  },
  retryButton: {
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  retryText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
  headerContainer: {
    paddingHorizontal: 0, // Remove side padding for edge-to-edge header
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
    width: '100%', // ensure full width
  },
  notificationCount: {
    backgroundColor: '#0984e3',
    minWidth: 28, // grows for larger numbers / font sizes
    minHeight: 28,
    paddingHorizontal: 6,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'absolute',
    right: 0,
    top: 0,
  },
  notificationCountText: {
    color: 'white',
    fontWeight: '600',
    fontSize: 14,
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 80,
    paddingHorizontal: '4%',
    width: '100%',
    minWidth: 0,
  },
  emptyText: {
    fontSize: 20,
    fontWeight: '600',
    color: isDarkMode ? '#FFF' : '#333',
    marginTop: 16,
    textAlign: 'center',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  emptySubtext: {
    fontSize: 16,
    color: isDarkMode ? '#BBB' : '#666',
    marginTop: 8,
    textAlign: 'center',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  groupContainer: {
    marginBottom: 24,
    width: '100%',
    minWidth: 0,
  },
  groupHeader: {
    fontSize: 18,
    fontWeight: '600',
    color: isDarkMode ? '#BBB' : '#666',
    marginBottom: 12,
    marginTop: 8,
    letterSpacing: 0.5,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  notificationCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    padding: 18,
    borderRadius: 12,
    marginBottom: 18,
    shadowColor: '#74b9ff',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 5,
    borderLeftWidth: 4,
    borderLeftColor: isDarkMode ? '#0984e3' : '#0984e3',
    width: '100%',
    minWidth: 0,
  },
  importantCard: {
    borderLeftColor: '#FF5252',
    backgroundColor: isDarkMode ? '#3A1A1A' : '#FFF6F6',
  },
  notificationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    width: '100%',
    minWidth: 0,
  },
  notificationIcon: {
    marginRight: 12,
  },
  notificationTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
    color: isDarkMode ? '#FFF' : '#2d3436',
    flex: 1,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  notificationContent: {
    fontSize: 15,
    marginBottom: 10,
    color: isDarkMode ? '#BBB' : '#555',
    lineHeight: 22,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  notificationFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    width: '100%',
    minWidth: 0,
  },
  notificationDate: {
    fontSize: 12,
    color: isDarkMode ? '#BBB' : '#636e72',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  recipientBadge: {
    fontSize: 13,
    color: '#0984e3',
    fontWeight: '600',
    backgroundColor: isDarkMode ? 'rgba(9,132,227,0.12)' : 'rgba(152, 193, 255, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    alignSelf: 'flex-start',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  classBadge: {
    backgroundColor: isDarkMode ? '#23262F' : '#E3F2FD',
  },
  personalBadge: {
    backgroundColor: isDarkMode ? '#23262F' : '#E8F5E9',
  },
  recipientText: {
    fontSize: 12,
    fontWeight: '500',
    color: isDarkMode ? '#0984e3' : '#0984e3',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
  },
  modalContainer: {
    width: '96%',
    maxWidth: 500,
    minWidth: 0,
    maxHeight: '80%',
    alignSelf: 'center',
  },
  modalContent: {
    backgroundColor: isDarkMode ? '#23262F' : 'white',
    borderRadius: 12,
    padding: 20,
    width: '100%',
    maxHeight: '100%',
    minWidth: 0,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    flexWrap: 'wrap',
    width: '100%',
    minWidth: 0,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: isDarkMode ? '#FFF' : '#333',
    flex: 1,
    marginRight: 10,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  closeButton: {
    padding: 4,
  },
  modalDate: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#666',
    marginBottom: 15,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  modalBody: {
    maxHeight: '70%',
    width: '100%',
    minWidth: 0,
  },
  modalBodyContent: {
    paddingBottom: 20,
    width: '100%',
    minWidth: 0,
  },
  modalText: {
    fontSize: 16,
    lineHeight: 24,
    color: isDarkMode ? '#FFF' : '#333',
    marginBottom: 15,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  modalBadge: {
    alignSelf: 'flex-start',
  },
  toastSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#4CAF50',
    padding: 15,
    borderRadius: 8,
    width: '96%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 5,
    alignSelf: 'center',
    minWidth: 0,
  },
  toastError: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F44336',
    padding: 15,
    borderRadius: 8,
    width: '96%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 5,
    alignSelf: 'center',
    minWidth: 0,
  },
  toastInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2196F3',
    padding: 15,
    borderRadius: 8,
    width: '96%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 5,
    alignSelf: 'center',
    minWidth: 0,
  },
  toastContent: {
    flex: 1,
    marginLeft: 10,
    minWidth: 0,
  },
  toastText1: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 16,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  toastText2: {
    color: 'white',
    fontSize: 14,
    marginTop: 2,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
});

export default NotificationsScreen;