import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated, Alert, Text } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Dashboard from './Dashboard';
import Assignments from './Assignments';
import Notifications from './Notifications';
import Classes from './Classes';
import ChatScreen from './ChatScreen';
import MyTerm from './MyTerm';
import AdminPanel from './admin/AdminPanel';
import CalendarManagement from './admin/CalendarManagement';
import TermEventsManagement from './admin/TermEventsManagement';
import ScheduleManagement from './admin/ScheduleManagement';
import AnnouncementManagement from './admin/AnnouncementManagement';
import ExamManagement from './admin/ExamManagement';
import FileUploadCenter from './admin/FileUploadCenter';
import AdminReports from './admin/AdminReports';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

const MainTabs = ({ navigation }) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const [showChatIcon, setShowChatIcon] = useState(true);
  const [userInfo, setUserInfo] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const hamburgerTimerRef = useRef(null);
  const chatIconTimerRef = useRef(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const chatIconFadeAnim = useRef(new Animated.Value(1)).current;

  const { isDarkMode, toggleTheme } = useTheme();

  useEffect(() => {
    checkUserInfo();
  }, []);

  const checkUserInfo = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        // Method 1: Try TSC number from user metadata first
        const tscNumber = user.user_metadata?.tsc_number;
        let teacherData = null;
        let error = null;

        if (tscNumber) {
          console.log('TeacherTabs - Trying TSC number:', tscNumber);
          const result = await supabase
            .from('teachers')
            .select('*')
            .eq('tsc_number', tscNumber)
            .maybeSingle(); // Use maybeSingle() instead of single() to handle 0 rows

          teacherData = result.data;
          error = result.error;
        }

        // Method 2: Fallback to UUID if TSC number didn't work
        if (!teacherData && !error) {
          console.log('TeacherTabs - TSC lookup failed, trying UUID:', user.id);
          const result = await supabase
            .from('teachers')
            .select('*')
            .eq('uuid_id', user.id)
            .maybeSingle(); // Use maybeSingle() to handle 0 rows

          teacherData = result.data;
          error = result.error;
        }

        if (error) {
          console.error('TeacherTabs - Error checking teacher:', error);
          return;
        }

        if (teacherData) {
          setUserInfo(teacherData);
          setIsAdmin(teacherData.is_admin || false);
          console.log('TeacherTabs - Admin status:', teacherData.is_admin);
          console.log('TeacherTabs - Teacher found:', teacherData.name, teacherData.tsc_number);
        } else {
          console.log('TeacherTabs - No teacher record found for user');
        }
      }
    } catch (error) {
      console.error('TeacherTabs - Error checking user info:', error);
    }
  };

  // Hamburger icon timeout effect
  useEffect(() => {
    if (showHamburger && !modalVisible) {
      fadeAnim.setValue(1);
      clearTimeout(hamburgerTimerRef.current);
      hamburgerTimerRef.current = setTimeout(() => {
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }).start(() => setShowHamburger(false));
      }, 3000);
    }
    return () => clearTimeout(hamburgerTimerRef.current);
  }, [showHamburger, modalVisible]);

  // Chat icon timeout effect
  useEffect(() => {
    if (showChatIcon) {
      chatIconFadeAnim.setValue(1);
      clearTimeout(chatIconTimerRef.current);
      chatIconTimerRef.current = setTimeout(() => {
        Animated.timing(chatIconFadeAnim, {
          toValue: 0.3,
          duration: 500,
          useNativeDriver: true,
        }).start();
      }, 3000);
    }
    return () => clearTimeout(chatIconTimerRef.current);
  }, [showChatIcon]);

  const handleTabPress = () => {
    setShowHamburger(true);
    setShowChatIcon(true);
    setModalVisible(false);
  };

  const handleChatPress = () => {
    setShowChatIcon(true);
    navigation.navigate('ChatScreen');
  };

  const handleLogout = async () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        { 
          text: 'Sign Out', 
          style: 'destructive',
          onPress: async () => {
            await supabase.auth.signOut();
            navigation.replace('SignIn');
          }
        },
      ]
    );
  };

  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: 0,
      right: 0,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 20,
      padding: 8,
      elevation: 5,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    chatIcon: {
      position: 'absolute',
      bottom: 80,
      right: 20,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 25,
      width: 50,
      height: 50,
      justifyContent: 'center',
      alignItems: 'center',
      elevation: 5,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: isDarkMode ? 'rgba(24,26,32,0.8)' : 'rgba(0,0,0,0.5)',
      justifyContent: 'flex-start',
      alignItems: 'flex-end',
    },
    modalContent: {
      marginTop: StatusBar.currentHeight + 20,
      marginRight: 20,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 15,
      padding: 0,
      elevation: 10,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.3,
      shadowRadius: 10,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
      minWidth: 200,
    },
    modalHeader: {
      padding: 16,
      borderBottomWidth: 1,
      borderBottomColor: isDarkMode ? '#333' : '#e2e8f0',
      alignItems: 'center',
    },
    userInfo: {
      alignItems: 'center',
    },
    userName: {
      fontSize: 16,
      fontWeight: 'bold',
      color: isDarkMode ? '#ffffff' : '#1e293b',
      marginBottom: 4,
    },
    userRole: {
      fontSize: 12,
      color: isDarkMode ? '#94a3b8' : '#64748b',
      backgroundColor: isDarkMode ? '#374151' : '#f1f5f9',
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 10,
    },
    menuSection: {
      padding: 8,
    },
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderRadius: 8,
      marginVertical: 2,
    },
    menuItemPressed: {
      backgroundColor: isDarkMode ? '#374151' : '#f1f5f9',
    },
    menuIcon: {
      marginRight: 12,
      width: 24,
    },
    menuText: {
      fontSize: 14,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      fontWeight: '500',
    },
    adminBadge: {
      backgroundColor: '#ef4444',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 8,
      marginLeft: 8,
    },
    adminBadgeText: {
      fontSize: 10,
      color: '#ffffff',
      fontWeight: 'bold',
    },
    divider: {
      height: 1,
      backgroundColor: isDarkMode ? '#333' : '#e2e8f0',
      marginVertical: 4,
    },
  });

  return (
    <>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />

      {/* Floating Hamburger Menu */}
      {showHamburger && (
        <Animated.View style={[styles.hamburger, { opacity: fadeAnim }]}>
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Icon name="menu" size={28} color={isDarkMode ? "#0984e3" : "#037f8c"} />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* Floating Chat Icon */}
      <Animated.View style={[styles.chatIcon, { opacity: chatIconFadeAnim }]}>
        <TouchableOpacity onPress={handleChatPress}>
          <Icon name="robot" size={26} color={isDarkMode ? "#0984e3" : "#037f8c"} />
        </TouchableOpacity>
      </Animated.View>

      {/* Settings Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity 
          style={styles.modalOverlay} 
          activeOpacity={1}
          onPress={() => setModalVisible(false)}
        >
          <View style={styles.modalContent}>
            {/* User Info Header */}
            <View style={styles.modalHeader}>
              <View style={styles.userInfo}>
                <Icon
                  name="account-circle"
                  size={32}
                  color={isDarkMode ? "#0984e3" : "#037f8c"}
                />
                <Text style={styles.userName}>
                  {userInfo?.name || 'Teacher'}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={styles.userRole}>
                    {isAdmin ? 'Administrator' : 'Teacher'}
                  </Text>
                  {isAdmin && (
                    <View style={styles.adminBadge}>
                      <Text style={styles.adminBadgeText}>ADMIN</Text>
                    </View>
                  )}
                </View>
              </View>
            </View>

            {/* Menu Items */}
            <View style={styles.menuSection}>
              {/* Admin Panel - Only for admins */}
              {isAdmin && (
                <TouchableOpacity 
                  style={styles.menuItem}
                  onPress={() => {
                    try {
                      setModalVisible(false);
                      console.log('TeacherTabs - Navigating to AdminPanel');
                      navigation.navigate('AdminPanel');
                    } catch (error) {
                      console.error('TeacherTabs - Navigation error:', error);
                      Alert.alert('Error', 'Failed to open admin panel');
                    }
                  }}
                  activeOpacity={0.7}
                >
                  <Icon
                    name="shield-account"
                    size={20}
                    color="#ef4444"
                    style={styles.menuIcon}
                  />
                  <Text style={styles.menuText}>Admin Panel</Text>
                </TouchableOpacity>
              )}

              {isAdmin && <View style={styles.divider} />}

              {/* My Term - Calendar, Exam Events, Term Events */}
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => {
                  try {
                    setModalVisible(false);
                    console.log('TeacherTabs - Navigating to MyTerm');
                    navigation.navigate('MyTerm');
                  } catch (error) {
                    console.error('TeacherTabs - Navigation error:', error);
                    Alert.alert('Error', 'Failed to open My Term');
                  }
                }}
                activeOpacity={0.7}
              >
                <Icon
                  name="calendar-month"
                  size={20}
                  color="#10b981"
                  style={styles.menuIcon}
                />
                <Text style={styles.menuText}>My Term</Text>
              </TouchableOpacity>

              <View style={styles.divider} />

              {/* Theme Toggle */}
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => {
                  toggleTheme();
                  setModalVisible(false);
                }}
                activeOpacity={0.7}
              >
                <Icon
                  name={isDarkMode ? "weather-sunny" : "weather-night"}
                  size={20}
                  color={isDarkMode ? "#f59e0b" : "#6366f1"}
                  style={styles.menuIcon}
                />
                <Text style={styles.menuText}>
                  {isDarkMode ? 'Light Mode' : 'Dark Mode'}
                </Text>
              </TouchableOpacity>

              <View style={styles.divider} />

              {/* Logout */}
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={handleLogout}
                activeOpacity={0.7}
              >
                <Icon
                  name="logout"
                  size={20}
                  color="#ef4444"
                  style={styles.menuIcon}
                />
                <Text style={styles.menuText}>Sign Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: isDarkMode ? '#23262F' : '#fff',
            borderTopColor: isDarkMode ? '#181A20' : '#eee',
            height: 60,
            paddingBottom: 5,
          },
          tabBarIcon: ({ focused, color, size }) => {
            const icons = {
              Home: focused ? 'view-dashboard' : 'view-dashboard-outline',
              Assignments: focused ? 'book-edit' : 'book-edit-outline',
              Classes: focused ? 'account-group' : 'account-group-outline',
              Notifications: focused ? 'bell' : 'bell-outline',
            };
            return (
              <Icon name={icons[route.name]} size={size} color={color} />
            );
          },
          tabBarActiveTintColor: isDarkMode ? '#0984e3' : '#037f8c',
          tabBarInactiveTintColor: isDarkMode ? '#BBB' : 'gray',
        })}
        screenListeners={{
          tabPress: handleTabPress,
        }}
      >
        <Tab.Screen name="Home" component={Dashboard} />
        <Tab.Screen name="Classes" component={Classes} />
        <Tab.Screen name="Assignments" component={Assignments} />
        <Tab.Screen name="Notifications" component={Notifications} />
      </Tab.Navigator>
    </>
  );
};

const TeacherTabs = () => {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Main" component={MainTabs} />
      <Stack.Screen name="ChatScreen" component={ChatScreen} />
      <Stack.Screen name="MyTerm" component={MyTerm} />
      <Stack.Screen name="AdminPanel" component={AdminPanel} />
      <Stack.Screen name="CalendarManagement" component={CalendarManagement} />
      <Stack.Screen name="TermEventsManagement" component={TermEventsManagement} />
      <Stack.Screen name="ScheduleManagement" component={ScheduleManagement} />
      <Stack.Screen name="AnnouncementManagement" component={AnnouncementManagement} />
      <Stack.Screen name="ExamManagement" component={ExamManagement} />
      <Stack.Screen name="FileUploadCenter" component={FileUploadCenter} />
      <Stack.Screen name="AdminReports" component={AdminReports} />
    </Stack.Navigator>
  );
};

export default TeacherTabs;