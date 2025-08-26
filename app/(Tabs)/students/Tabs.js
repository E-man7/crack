import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated, Text, Platform, Alert, Image } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator } from '@react-navigation/stack';
import { Ionicons } from '@expo/vector-icons';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Home from './Home';
import Progress from './Progress';
import Assignments from './Assignments';
import Fee from './Fee';
import Others from './Others';
import Notifications from './Notifications';
import TripMonitorScreen from './TripMonitorScreen';
import Profile from '../../Profile'; // Adjust path if needed
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import CalendarViewer from '../teachers/CalendarViewer'; // <-- Add this import

const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();

// Tab routes for both mobile and web
const tabRoutes = [
  { name: 'Home', component: Home, icon: 'home-outline', iconActive: 'home' },
  { name: 'Progress', component: Progress, icon: 'trending-up-outline', iconActive: 'trending-up' },
  { name: 'Assignments', component: Assignments, icon: 'book-outline', iconActive: 'book' },
  { name: 'Fee', component: Fee, icon: 'wallet-outline', iconActive: 'wallet' },
  { name: 'Notifications', component: Notifications, icon: 'bell-outline', iconActive: 'bell' },
  { name: 'Others', component: Others, icon: 'dots-horizontal', iconActive: 'dots-horizontal' },
];

const TabNavigator = ({ navigation }) => {
  const { isDarkMode, toggleTheme } = useTheme();

  // Hamburger menu state and animation
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const hamburgerTimerRef = useRef(null);

  useEffect(() => {
    if (showHamburger && !modalVisible) {
      fadeAnim.setValue(1);
      if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
      hamburgerTimerRef.current = setTimeout(() => {
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }).start(() => setShowHamburger(false));
      }, 3000);
    }
    if (modalVisible) {
      if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
      fadeAnim.setValue(1);
    }
    return () => {
      if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
    };
  }, [showHamburger, fadeAnim, modalVisible]);

  const handleTabPress = () => {
    setShowHamburger(true);
    closeModal();
  };

  const openModal = () => {
    setModalVisible(true);
    if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
    fadeAnim.setValue(1);
    setShowHamburger(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setShowHamburger(true);
  };

  // --- WEB SIDEBAR LAYOUT ---
  const [webTabIndex, setWebTabIndex] = useState(0);

  // Add: student profile image state for web sidebar
  const [profileImage, setProfileImage] = useState(null);

  useEffect(() => {
    if (Platform.OS === 'web') {
      (async () => {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (user?.user_metadata?.adm_no) {
            const { data: student } = await supabase
              .from('students')
              .select('profile_image')
              .eq('adm_no', user.user_metadata.adm_no)
              .maybeSingle();
            if (student?.profile_image) setProfileImage(student.profile_image);
          }
        } catch (e) {
          // ignore
        }
      })();
    }
  }, []);

  const handleWebSignOut = async () => {
    const confirmed = window.confirm('Are you sure you want to sign out?');
    if (confirmed) {
      await supabase.auth.signOut();
      window.location.reload();
    }
  };

  if (Platform.OS === 'web') {
    return (
      <View style={{ flexDirection: 'row', minHeight: '100vh' }}>
        {/* Sidebar */}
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
          {/* User Info/Profile Icon */}
          <View style={{ padding: 20, borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#333' : '#eee', alignItems: 'center' }}>
            {profileImage ? (
              <TouchableOpacity onPress={() => setWebTabIndex(-1)}>
                <Image
                  source={{ uri: profileImage }}
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 32,
                    borderWidth: 3,
                    borderColor: isDarkMode ? '#0984e3' : '#037f8c',
                    marginBottom: 8,
                  }}
                />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity onPress={() => setWebTabIndex(-1)}>
                <Icon name="account-circle" size={64} color={isDarkMode ? "#49AAAE" : "#037f8c"} style={{ marginBottom: 8 }} />
              </TouchableOpacity>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
              <TouchableOpacity onPress={() => setWebTabIndex(-1)} style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ color: isDarkMode ? '#fff' : '#000', fontWeight: 'bold', fontSize: 16 }}>
                  Profile
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setWebTabIndex(-1)}
                style={{ marginLeft: 6 }}
                title="Edit Profile"
              >
                <Icon name="pencil" size={18} color={isDarkMode ? "#49AAAE" : "#037f8c"} />
              </TouchableOpacity>
            </View>
          </View>
          {/* Tabs */}
          {tabRoutes.map((route, idx) => {
            // Render all tabs except Others (skip Others for now)
            if (route.name === 'Others') return null;
            const isFocused = webTabIndex === idx;
            return (
              <TouchableOpacity
                key={route.name}
                onPress={() => setWebTabIndex(idx)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 14,
                  paddingHorizontal: 16,
                  backgroundColor: isFocused ? (isDarkMode ? '#181A20' : '#e3f2fd') : 'transparent',
                  borderLeftWidth: isFocused ? 4 : 0,
                  borderLeftColor: isFocused ? (isDarkMode ? '#49AAAE' : '#037f8c') : 'transparent',
                }}
              >
                <Icon
                  name={isFocused ? route.iconActive : route.icon}
                  size={20}
                  color={isFocused ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray')}
                  style={{ marginRight: 10 }}
                />
                <Text style={{
                  color: isFocused ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray'),
                  fontWeight: isFocused ? 'bold' : 'normal',
                }}>
                  {route.name}
                </Text>
              </TouchableOpacity>
            );
          })}
          {/* Calendar tab for web (placed before Others) */}
          <TouchableOpacity
            onPress={() => setWebTabIndex(-2)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 14,
              paddingHorizontal: 16,
              backgroundColor: webTabIndex === -2 ? (isDarkMode ? '#181A20' : '#e3f2fd') : 'transparent',
              borderLeftWidth: webTabIndex === -2 ? 4 : 0,
              borderLeftColor: webTabIndex === -2 ? (isDarkMode ? '#49AAAE' : '#037f8c') : 'transparent',
            }}
          >
            <Icon
              name="calendar-month"
              size={20}
              color={webTabIndex === -2 ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray')}
              style={{ marginRight: 10 }}
            />
            <Text style={{
              color: webTabIndex === -2 ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray'),
              fontWeight: webTabIndex === -2 ? 'bold' : 'normal',
            }}>
              Calendar
            </Text>
          </TouchableOpacity>
          {/* Others tab (render after Calendar) */}
          {tabRoutes.map((route, idx) => {
            if (route.name !== 'Others') return null;
            const isFocused = webTabIndex === idx;
            return (
              <TouchableOpacity
                key={route.name}
                onPress={() => setWebTabIndex(idx)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 14,
                  paddingHorizontal: 16,
                  backgroundColor: isFocused ? (isDarkMode ? '#181A20' : '#e3f2fd') : 'transparent',
                  borderLeftWidth: isFocused ? 4 : 0,
                  borderLeftColor: isFocused ? (isDarkMode ? '#49AAAE' : '#037f8c') : 'transparent',
                }}
              >
                <Icon
                  name={isFocused ? route.iconActive : route.icon}
                  size={20}
                  color={isFocused ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray')}
                  style={{ marginRight: 10 }}
                />
                <Text style={{
                  color: isFocused ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray'),
                  fontWeight: isFocused ? 'bold' : 'normal',
                }}>
                  {route.name}
                </Text>
              </TouchableOpacity>
            );
          })}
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
          {/* Sign Out */}
          <TouchableOpacity
            onPress={handleWebSignOut}
            style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}
          >
            <Icon name="logout" size={20} color="#ef4444" style={{ marginRight: 10 }} />
            <Text style={{ color: isDarkMode ? '#fff' : '#000' }}>Sign Out</Text>
          </TouchableOpacity>
        </View>
        {/* Main Content */}
        <View
          style={{
            flex: 1,
            marginLeft: 220,
            minHeight: '100vh',
            height: '100vh',
            backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
            overflow: 'auto',
          }}
        >
          <StatusBar
            barStyle={isDarkMode ? 'light-content' : 'dark-content'}
            backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
          />
          {webTabIndex === -1
            ? <Profile navigation={navigation} />
            : webTabIndex === -2
              ? <CalendarViewer navigation={navigation} />
              : React.createElement(tabRoutes[webTabIndex].component, { navigation })}
        </View>
      </View>
    );
  }

  // Hamburger and modal styles
  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: 0,
      right: 0,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 20,
      padding: 4,
      elevation: 5,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: isDarkMode ? 'rgba(24,26,32,0.4)' : 'rgba(0,0,0,0.2)',
      justifyContent: 'flex-start',
      alignItems: 'flex-end',
    },
    modalContent: {
      marginTop: 60,
      marginRight: 20,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 15,
      padding: 0,
      flexDirection: 'column',
      elevation: 10,
      alignItems: 'center',
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
      minWidth: 200,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.3,
      shadowRadius: 10,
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
    menuIcon: {
      marginRight: 12,
      width: 24,
    },
    menuText: {
      fontSize: 14,
      color: isDarkMode ? '#ffffff' : '#1e293b',
      fontWeight: '500',
    },
    divider: {
      height: 1,
      backgroundColor: isDarkMode ? '#333' : '#e2e8f0',
      marginVertical: 4,
    },
  });

  // Student info for modal header
  const [studentInfo, setStudentInfo] = useState(null);
  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.user_metadata?.adm_no) {
          const { data: student } = await supabase
            .from('students')
            .select('name, profile_image')
            .eq('adm_no', user.user_metadata.adm_no)
            .maybeSingle();
          setStudentInfo(student);
        }
      } catch (e) {
        // ignore
      }
    })();
  }, []);

  return (
    <>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />
      {/* Hamburger Icon with fade animation */}
      {showHamburger && (
        <Animated.View style={[styles.hamburger, { opacity: fadeAnim }]}>
          <TouchableOpacity onPress={openModal}>
            <Icon name="menu" size={32} color={isDarkMode ? "#49AAAE" : "#037f8c"} />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* Modal for actions */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeModal}
      >
        <TouchableOpacity style={styles.modalOverlay} onPress={closeModal} activeOpacity={1}>
          <View style={styles.modalContent}>
            {/* User Info Header */}
            <View style={styles.modalHeader}>
              <View style={styles.userInfo}>
                {studentInfo?.profile_image ? (
                  <Image
                    source={{ uri: studentInfo.profile_image }}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 24,
                      borderWidth: 2,
                      borderColor: isDarkMode ? '#0984e3' : '#037f8c',
                      marginBottom: 8,
                    }}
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
                  {studentInfo?.name || 'Student'}
                </Text>
                <Text style={styles.userRole}>Student</Text>
              </View>
            </View>
            {/* Menu Items */}
            <View style={styles.menuSection}>
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  closeModal();
                  navigation.navigate('Profile');
                }}
                activeOpacity={0.7}
              >
                <Icon name="account" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} style={styles.menuIcon} />
                <Text style={styles.menuText}>Profile</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  closeModal();
                  navigation.navigate('CalendarViewer');
                }}
                activeOpacity={0.7}
              >
                <Icon name="calendar-month" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} style={styles.menuIcon} />
                <Text style={styles.menuText}>Calendar</Text>
              </TouchableOpacity>
              <View style={styles.divider} />
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  toggleTheme();
                  closeModal();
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
              <TouchableOpacity
                style={styles.menuItem}
                onPress={async () => {
                  closeModal();
                  await supabase.auth.signOut();
                  if (Platform.OS === 'web') {
                    window.location.reload();
                  } else {
                    navigation.replace('SignIn');
                  }
                }}
                activeOpacity={0.7}
              >
                <Icon name="logout" size={20} color="#ef4444" style={styles.menuIcon} />
                <Text style={styles.menuText}>Sign Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        screenOptions={({ route }) => ({
          tabBarIcon: ({ focused, color, size }) => {
            let iconName;
            if (route.name === 'Home') iconName = focused ? 'home' : 'home-outline';
            if (route.name === 'Progress') iconName = focused ? 'trending-up' : 'trending-up-outline';
            if (route.name === 'Assignments') iconName = focused ? 'book' : 'book-outline';
            if (route.name === 'Fee') iconName = focused ? 'wallet' : 'wallet-outline';
            if (route.name === 'Notifications') iconName = focused ? 'notifications' : 'notifications-outline';
            if (route.name === 'Others') iconName = focused ? 'ellipsis-horizontal' : 'ellipsis-horizontal-outline';
            return <Ionicons name={iconName} size={size} color={color} />;
          },
          tabBarActiveTintColor: isDarkMode ? '#0984e3' : '#037f8c',
          tabBarInactiveTintColor: isDarkMode ? '#BBB' : 'gray',
          tabBarLabelStyle: {
            fontSize: 14,
            fontWeight: 'bold',
          },
          tabBarStyle: {
            height: 60,
            justifyContent: 'center',
            backgroundColor: isDarkMode ? '#23262F' : '#fff',
            borderTopColor: isDarkMode ? '#181A20' : '#eee',
          },
          tabBarLabelPosition: 'below-icon',
          headerShown: false,
        })}
        screenListeners={{
          tabPress: handleTabPress,
        }}
      >
        <Tab.Screen name="Home" component={Home} />
        <Tab.Screen name="Progress" component={Progress} />
        <Tab.Screen name="Assignments" component={Assignments} />
        <Tab.Screen name="Fee" component={Fee} />
        <Tab.Screen name="Notifications" component={Notifications} />
        <Tab.Screen name="Others" component={Others} />
      </Tab.Navigator>
    </>
  );
};

const Tabs = ({ navigation }) => {
  return (
    <Stack.Navigator>
      <Stack.Screen
        name="Main"
        options={{ headerShown: false }}
      >
        {props => <TabNavigator {...props} />}
      </Stack.Screen>
      <Stack.Screen 
        name="TripMonitor" 
        component={TripMonitorScreen} 
        options={{ 
          title: 'Trip Monitor',
          headerTitleAlign: 'center',
          headerBackTitle: 'Back',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      />
      <Stack.Screen
        name="Profile"
        component={Profile}
        options={{
          title: 'Profile',
          headerTitleAlign: 'center',
          headerBackTitle: 'Back',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      />
      {/* Add CalendarViewer to the stack */}
      <Stack.Screen
        name="CalendarViewer"
        component={CalendarViewer}
        options={{
          title: 'Calendar',
          headerTitleAlign: 'center',
          headerBackTitle: 'Back',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      />
    </Stack.Navigator>
  );
};

export default Tabs;