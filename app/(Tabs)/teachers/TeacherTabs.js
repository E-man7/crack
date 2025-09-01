import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated, Alert, Text, Platform, Image } from 'react-native';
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
import Timetable from './Timetable';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

// Define tabRoutes outside of MainTabs for reuse
const tabRoutes = [
  { name: 'Home', component: Dashboard, icon: 'view-dashboard-outline', iconActive: 'view-dashboard' },
  { name: 'Classes', component: Classes, icon: 'account-group-outline', iconActive: 'account-group' },
  { name: 'Assignments', component: Assignments, icon: 'book-edit-outline', iconActive: 'book-edit' },
  { name: 'Notifications', component: Notifications, icon: 'bell-outline', iconActive: 'bell' },
  // REMOVE Timetable from here, will add below for web only
];

const MainTabs = ({ navigation }) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const [showChatIcon, setShowChatIcon] = useState(true);
  const [userInfo, setUserInfo] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [webTabIndex, setWebTabIndex] = useState(0);
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [currentTab, setCurrentTab] = useState('Home'); // Track the current tab name
  const hamburgerTimerRef = useRef(null);
  const chatIconTimerRef = useRef(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const chatIconFadeAnim = useRef(new Animated.Value(1)).current;

  const { isDarkMode, toggleTheme } = useTheme();

  useEffect(() => {
    checkUserInfo();
    // Fetch avatar URL from user metadata
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.user_metadata?.avatar_url) {
          setAvatarUrl(user.user_metadata.avatar_url);
        }
      } catch (e) {
        // ignore
      }
    })();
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
    // Always show hamburger on Dashboard (Home) tab
    if (currentTab === 'Home') {
      setShowHamburger(true);
      fadeAnim.setValue(1);
      clearTimeout(hamburgerTimerRef.current);
      return;
    }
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
  }, [showHamburger, modalVisible, currentTab]); // <-- add currentTab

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
            if (Platform.OS === 'web') {
              window.location.href = '/'; // Redirect to root instead of reload
            } else {
              navigation.replace('SignIn');
            }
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
      marginTop: (StatusBar.currentHeight || 0) + 20, // <-- fallback for web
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

  // --- WEB SIDEBAR LAYOUT ---
  const CustomWebSidebar = () => {
    // Use window.confirm for web logout confirmation
    const handleWebLogout = async () => {
      const confirmed = window.confirm('Are you sure you want to sign out?');
      if (confirmed) {
        await supabase.auth.signOut();
        window.location.href = '/'; // Redirect to root instead of reload
      }
    };

    return (
      <View style={{
        width: 220,
        backgroundColor: isDarkMode ? '#23262F' : '#fff',
        borderRightWidth: 1,
        borderRightColor: isDarkMode ? '#181A20' : '#ddd',
        height: '100vh',
        position: 'fixed',
        left: 0,
        top: 0,
        display: 'flex',
      }}>
        {/* User Info */}
        <View style={{ padding: 20, borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#333' : '#eee', alignItems: 'center' }}>
          {avatarUrl ? (
            <Image
              source={{ uri: avatarUrl }}
              style={{
                width: 64,
                height: 64,
                borderRadius: 32,
                borderWidth: 3,
                borderColor: isDarkMode ? '#0984e3' : '#037f8c',
                marginBottom: 8,
                backgroundColor: '#eee',
              }}
              onError={() => setAvatarUrl(null)}
            />
          ) : (
            <Icon name="account-circle" size={64} color={isDarkMode ? "#0984e3" : "#037f8c"} style={{ marginBottom: 8 }} />
          )}
          <Text style={{ color: isDarkMode ? '#fff' : '#000', fontWeight: 'bold', marginTop: 6 }}>
            {userInfo?.name || 'Teacher'}
          </Text>
          <Text style={{ fontSize: 12, color: isDarkMode ? '#bbb' : '#555' }}>
            {isAdmin ? 'Administrator' : 'Teacher'}
          </Text>
        </View>

        {/* Tabs */}
        {tabRoutes.map((route, index) => {
          const isFocused = webTabIndex === index;
          return (
            <TouchableOpacity
              key={route.name}
              onPress={() => setWebTabIndex(index)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 14,
                paddingHorizontal: 16,
                backgroundColor: isFocused ? (isDarkMode ? '#181A20' : '#e3f2fd') : 'transparent',
                borderLeftWidth: isFocused ? 4 : 0,
                borderLeftColor: isFocused ? (isDarkMode ? '#0984e3' : '#037f8c') : 'transparent',
              }}
            >
              <Icon
                name={isFocused ? route.iconActive : route.icon}
                size={20}
                color={isFocused ? (isDarkMode ? '#0984e3' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray')}
                style={{ marginRight: 10 }}
              />
              <Text style={{
                color: isFocused ? (isDarkMode ? '#0984e3' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray'),
                fontWeight: isFocused ? 'bold' : 'normal',
              }}>
                {route.name}
              </Text>
            </TouchableOpacity>
          );
        })}

        {/* Admin Link */}
        {isAdmin && (
          <TouchableOpacity
            onPress={() => navigation.navigate('AdminPanel')}
            style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}
          >
            <Icon name="shield-account" size={20} color="#ef4444" style={{ marginRight: 10 }} />
            <Text style={{ color: isDarkMode ? '#fff' : '#000' }}>Admin Panel</Text>
          </TouchableOpacity>
        )}

        {/* Spacer */}
        <View style={{ flex: 1 }} />

        {/* Theme Toggle */}
        <TouchableOpacity
          onPress={toggleTheme}
          style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}
        >
          <Icon name={isDarkMode ? "weather-sunny" : "weather-night"} size={20} color={isDarkMode ? "#f59e0b" : "#6366f1"} style={{ marginRight: 10 }} />
          <Text style={{ color: isDarkMode ? '#fff' : '#000' }}>
            {isDarkMode ? 'Light Mode' : 'Dark Mode'}
          </Text>
        </TouchableOpacity>

        {/* Logout */}
        <TouchableOpacity
          onPress={handleWebLogout}
          style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}
        >
          <Icon name="logout" size={20} color="#ef4444" style={{ marginRight: 10 }} />
          <Text style={{ color: isDarkMode ? '#fff' : '#000' }}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    );
  };

  // --- MAIN RETURN ---
  if (Platform.OS === 'web') {
    return (
      <View style={{ flexDirection: 'row', minHeight: '100vh' }}>
        <CustomWebSidebar />
        <View
          style={{
            flex: 1,
            marginLeft: 220,
            minHeight: '100vh',
            height: '100vh',
            backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
            overflow: 'auto', // <-- enable scrolling
          }}
        >
          {React.createElement(webTabRoutes[webTabIndex].component, { navigation })}
        </View>
      </View>
    );
  }

  // --- APP LOGIC ---
  return (
    <>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />

      {/* Floating Hamburger Menu */}
      {(showHamburger || currentTab === 'Home') && (
        <Animated.View style={[styles.hamburger, { opacity: currentTab === 'Home' ? 1 : fadeAnim }]}>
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
                {avatarUrl ? (
                  <Image
                    source={{ uri: avatarUrl }}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 24,
                      borderWidth: 2,
                      borderColor: isDarkMode ? '#0984e3' : '#037f8c',
                      marginBottom: 8,
                      backgroundColor: '#eee',
                    }}
                    onError={() => setAvatarUrl(null)}
                  />
                ) : (
                  <Icon
                    name="account-circle"
                    size={48}
                    color={isDarkMode ? "#0984e3" : "#037f8c"}
                    style={{ marginBottom: 8 }}
                  />
                )}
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
                      navigation.navigate('AdminPanel');
                    } catch (error) {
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
                    navigation.navigate('MyTerm');
                  } catch (error) {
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

              {/* --- Timetable Route --- */}
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => {
                  try {
                    setModalVisible(false);
                    navigation.navigate('Timetable');
                  } catch (error) {
                    Alert.alert('Error', 'Failed to open Timetable');
                  }
                }}
                activeOpacity={0.7}
              >
                <Icon
                  name="timetable"
                  size={20}
                  color="#0984e3"
                  style={styles.menuIcon}
                />
                <Text style={styles.menuText}>Timetable</Text>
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
          tabPress: (e) => {
            handleTabPress();
            setCurrentTab(e.target?.split('-')[0] || e.route?.name || 'Home');
          },
          state: (e) => {
            // Update currentTab on navigation state change
            const tabIndex = e.data?.state?.index ?? 0;
            const tabRoute = e.data?.state?.routes?.[tabIndex]?.name;
            if (tabRoute) setCurrentTab(tabRoute);
          }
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
      {/* <Stack.Screen name="FileUploadCenter" component={FileUploadCenter} /> */}
      <Stack.Screen name="AdminReports" component={AdminReports} />
      {/* --- Add Timetable Route --- */}
      <Stack.Screen name="Timetable" component={Timetable} />
    </Stack.Navigator>
  );
};

export default TeacherTabs;