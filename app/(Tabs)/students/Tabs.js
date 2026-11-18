import React, { useState, useEffect } from 'react';
import { View, TouchableOpacity, Modal, StyleSheet, Text, Platform, Alert, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator } from '@react-navigation/stack';
import { Ionicons } from '@expo/vector-icons';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { registerForPushNotifications, unregisterPushNotifications } from '../../../utils/pushNotifications';
import Home from './Home';
import Progress from './Progress';
import Assignments from './Assignments';
import Fee from './Fee';
import Others from './Others';
import Notifications from './Notifications';
import TripMonitorScreen from './TripMonitorScreen';
import Profile from '../../Profile';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import CalendarViewer from '../teachers/CalendarViewer';

const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();

// Tab routes for both mobile and web
const tabRoutes = [
  { name: 'Home', component: Home, icon: 'view-dashboard-outline', iconActive: 'view-dashboard' },
  { name: 'Progress', component: Progress, icon: 'chart-line', iconActive: 'chart-line' },
  { name: 'Assignments', component: Assignments, icon: 'book-outline', iconActive: 'book' },
  { name: 'Fee', component: Fee, icon: 'wallet-outline', iconActive: 'wallet' },
  { name: 'Notifications', component: Notifications, icon: 'bell-outline', iconActive: 'bell' },
  { name: 'Others', component: Others, icon: 'dots-horizontal', iconActive: 'dots-horizontal' },
];

const TabNavigator = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const { isDarkMode, toggleTheme } = useTheme();
  // Grows with the home indicator / Android nav bar and the user's font size.
  const tabBarStyle = useTabBarStyle({
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    borderTopColor: isDarkMode ? '#181A20' : '#eee',
  });

  // All hooks must be called unconditionally at the top
  const [modalVisible, setModalVisible] = useState(false);
  const [currentTab, setCurrentTab] = useState('Home');
  const [webTabIndex, setWebTabIndex] = useState(0);
  const [profileImage, setProfileImage] = useState(null);
  const [isSmallWeb, setIsSmallWeb] = useState(false);
  const [studentInfo, setStudentInfo] = useState(null);

  // Register this phone for transport push alerts (student and parent accounts).
  useEffect(() => {
    registerForPushNotifications().catch(error =>
      console.warn('Push registration failed:', error?.message || error));
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') {
      const checkSize = () => setIsSmallWeb(window.innerWidth < 800);
      checkSize();
      window.addEventListener('resize', checkSize);
      return () => window.removeEventListener('resize', checkSize);
    }
  }, []);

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
        } catch (e) {}
      })();
    }
  }, []);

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
      } catch (e) {}
    })();
  }, []);

  const handleTabPress = (e) => {
    if (navigation && navigation.getState) {
      const navState = navigation.getState();
      const tabIndex = navState?.routes?.[0]?.state?.index ?? 0;
      const tabName = tabRoutes[tabIndex]?.name || 'Home';
      setCurrentTab(tabName);
    }
    closeModal();
  };

  const openModal = () => {
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
  };

  const handleWebSignOut = async () => {
    const confirmed = window.confirm('Are you sure you want to sign out?');
    if (confirmed) {
      await supabase.auth.signOut();
      window.location.reload();
    }
  };

  // Sidebar for large web screens
  if (Platform.OS === 'web' && !isSmallWeb) {
    return (
      <View style={{ flexDirection: 'row', minHeight: '100vh' }}>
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
          {tabRoutes.map((route, idx) => {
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
          <TouchableOpacity
            onPress={() => setWebTabIndex(-3)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 14,
              paddingHorizontal: 16,
              backgroundColor: webTabIndex === -3 ? (isDarkMode ? '#181A20' : '#e3f2fd') : 'transparent',
              borderLeftWidth: webTabIndex === -3 ? 4 : 0,
              borderLeftColor: webTabIndex === -3 ? (isDarkMode ? '#49AAAE' : '#037f8c') : 'transparent',
            }}
          >
            <Icon
              name="map-marker-path"
              size={20}
              color={webTabIndex === -3 ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray')}
              style={{ marginRight: 10 }}
            />
            <Text style={{
              color: webTabIndex === -3 ? (isDarkMode ? '#49AAAE' : '#037f8c') : (isDarkMode ? '#BBB' : 'gray'),
              fontWeight: webTabIndex === -3 ? 'bold' : 'normal',
            }}>
              Trip Monitor
            </Text>
          </TouchableOpacity>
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
          <TouchableOpacity
            onPress={toggleTheme}
            style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}
          >
            <Icon name={isDarkMode ? "weather-sunny" : "weather-night"} size={20} color={isDarkMode ? "#f59e0b" : "#6366f1"} style={{ marginRight: 10 }} />
            <Text style={{ color: isDarkMode ? '#fff' : '#000' }}>
              {isDarkMode ? 'Light Mode' : 'Dark Mode'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleWebSignOut}
            style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}
          >
            <Icon name="logout" size={20} color="#ef4444" style={{ marginRight: 10 }} />
            <Text style={{ color: isDarkMode ? '#fff' : '#000' }}>Sign Out</Text>
          </TouchableOpacity>
        </View>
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
          {webTabIndex === -1
            ? <Profile navigation={navigation} />
            : webTabIndex === -2
              ? <CalendarViewer navigation={navigation} />
            : webTabIndex === -3
              ? <TripMonitorScreen navigation={navigation} />
              : React.createElement(tabRoutes[webTabIndex].component, { navigation })}
        </View>
      </View>
    );
  }

  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: insets.top + 4, // below the status bar / notch
      right: 8,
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
      marginTop: insets.top + 12, // below the status bar / notch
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

  return (
    <>
      {/* Hamburger menu always visible on Home tab */}
      {(Platform.OS !== 'web' || isSmallWeb) && currentTab === 'Home' && (
        <View style={styles.hamburger}>
          <TouchableOpacity onPress={openModal}>
            <Icon name="menu" size={32} color={isDarkMode ? "#49AAAE" : "#037f8c"} />
          </TouchableOpacity>
        </View>
      )}

      <Modal
        visible={modalVisible}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={closeModal}
      >
        <TouchableOpacity style={styles.modalOverlay} onPress={closeModal} activeOpacity={1}>
          <View style={styles.modalContent}>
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
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  closeModal();
                  navigation.navigate('TripMonitor');
                }}
                activeOpacity={0.7}
              >
                <Icon name="map-marker-path" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} style={styles.menuIcon} />
                <Text style={styles.menuText}>Trip Monitor</Text>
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
                  await unregisterPushNotifications();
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
            // Use MaterialCommunityIcons for all icons for consistency
            let iconName;
            if (route.name === 'Home') iconName = focused ? 'view-dashboard' : 'view-dashboard-outline';
            if (route.name === 'Progress') iconName = 'chart-line';
            if (route.name === 'Assignments') iconName = focused ? 'book' : 'book-outline';
            if (route.name === 'Fee') iconName = focused ? 'wallet' : 'wallet-outline';
            if (route.name === 'Notifications') iconName = focused ? 'bell' : 'bell-outline';
            if (route.name === 'Others') iconName = focused ? 'dots-horizontal' : 'dots-horizontal';
            return <Icon name={iconName} size={size} color={color} />;
          },
          tabBarActiveTintColor: isDarkMode ? '#0984e3' : '#037f8c',
          tabBarInactiveTintColor: isDarkMode ? '#BBB' : 'gray',
          // Six tabs: small labels (capped scaling) so none are cut off.
          tabBarLabel: renderTabLabel,
          tabBarStyle,
          tabBarLabelPosition: 'below-icon',
          headerShown: false,
        })}
        screenListeners={{
          tabPress: (e) => {
            // Update currentTab on tab press
            const tabName = e.target
              ? tabRoutes.find(r => e.target.includes(r.name))?.name
              : undefined;
            setCurrentTab(tabName || 'Home');
            handleTabPress(e);
          },
          state: (e) => {
            // Update currentTab on navigation state change (for swipes, etc.)
            const tabIndex = e.data?.state?.index ?? 0;
            const tabRoute = tabRoutes[tabIndex]?.name;
            if (tabRoute) setCurrentTab(tabRoute);
          }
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
          headerShown: false, // <-- Hide the stack header for TripMonitor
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
      <Stack.Screen
        name="CalendarViewer"
        component={CalendarViewer}
        options={{
          headerShown: false,
        }}
      />
    </Stack.Navigator>
  );
};

export default Tabs;