import React, { useState, useRef, useEffect } from 'react';
import { palette } from '../../../constants/theme';
import { View, TouchableOpacity, Modal, StyleSheet, Animated, Alert, Text, Platform, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';
import AdaptiveTabBar, { useNavLayout } from '../../../components/layout/AdaptiveTabBar';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Dashboard from './Dashboard';
import Assignments from './Assignments';
import Notifications from './Notifications';
import Classes from './Classes';
import ChatScreen from './ChatScreen';
import MyTerm from './MyTerm';
import AdminPanel from '../eventsmngr/academicpanel';
import CalendarManagement from '../eventsmngr/CalendarManagement';
import { asStackPage } from '../../../components/admin/StackPage';
import ImportCenter from '../../../components/admin/ImportCenter';
import FeeDesk from '../../../components/admin/FeeDesk';
import PaymentMethods from '../../../components/admin/PaymentMethods';

// Director tools shared with the office admin area. The database decides who
// may use them (can_setup_school / can_manage_fees).
const ImportPage = asStackPage(ImportCenter, 'Import');
const FeeDeskPage = asStackPage(FeeDesk, 'Fee desk');
const PaymentMethodsPage = asStackPage(PaymentMethods, 'How parents pay');
import TermEventsManagement from '../eventsmngr/TermEventsManagement';
import ScheduleManagement from '../eventsmngr/ScheduleManagement';
import AnnouncementManagement from '../eventsmngr/ExamManagement';
import ExamManagement from '../eventsmngr/ExamManagement';
import FileUploadCenter from '../eventsmngr/FileUploadCenter';
import AdminReports from '../eventsmngr/AdminReports';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { signOutOfApp } from '../../utils/signOut';
import { useTheme } from '../../ThemeContext';
import Timetable from './Timetable';
import { cancelLessonReminders } from '../../../utils/lessonReminders';
import TransportTabs from '../Transport/TransportTabs';
import { renderFinanceScreens } from '../../../components/finance/screens';
import { renderSchoolScreens } from '../../../components/school/screens';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

// Define tabRoutes outside of MainTabs for reuse
const tabRoutes = [
  { name: 'Home', component: Dashboard, icon: 'view-dashboard-outline', iconActive: 'view-dashboard' },
  { name: 'Classes', component: Classes, icon: 'account-group-outline', iconActive: 'account-group' },
  { name: 'Assignments', component: Assignments, icon: 'book-edit-outline', iconActive: 'book-edit' },
  { name: 'Notifications', component: Notifications, icon: 'bell-outline', iconActive: 'bell' },
  // Timetable and My Term open from the menu (hamburger on phones, sidebar on wide screens).
];

const MainTabs = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const [modalVisible, setModalVisible] = useState(false);
  const [showChatIcon, setShowChatIcon] = useState(true);
  const [userInfo, setUserInfo] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false); // will be set by admin_roles lookup
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [currentTab, setCurrentTab] = useState('Home');
  const [adminRole, setAdminRole] = useState(null); // <-- admin role from admin_roles
  // Bottom tabs on phones, rail / sidebar on tablets and desktop (web and native).
  const nav = useNavLayout();
  const chatIconTimerRef = useRef(null);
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
        // Try TSC number from user metadata first
        const tscNumber = user.user_metadata?.tsc_number;
        let teacherData = null;
        let error = null;

        if (tscNumber) {
          const result = await supabase
            .from('teachers')
            .select('*')
            .eq('tsc_number', tscNumber)
            .maybeSingle();
          teacherData = result.data;
          error = result.error;
        }

        // Fallback to UUID if TSC number didn't work
        if (!teacherData && !error) {
          const result = await supabase
            .from('teachers')
            .select('*')
            .eq('uuid_id', user.id)
            .maybeSingle();
          teacherData = result.data;
          error = result.error;
        }

        if (error) {
          console.error('TeacherTabs - Error checking teacher:', error);
          return;
        }

        if (teacherData) {
          setUserInfo(teacherData);

          // --- Check admin status from admin_roles table using tsc_number ---
          if (teacherData.tsc_number) {
            const { data: roleData, error: roleError } = await supabase
              .from('admin_roles')
              .select('role')
              .eq('teacher_tsc_number', teacherData.tsc_number)
              .maybeSingle();
            if (roleData !== null) {
              setIsAdmin(true);
              setAdminRole(roleData.role || 'Admin');
            } else {
              setIsAdmin(false);
              setAdminRole(null);
            }
            if (roleError) {
              console.error('TeacherTabs - Error fetching admin role:', roleError);
            }
          } else {
            setIsAdmin(false);
            setAdminRole(null);
          }

          // --- Redirect School Director to DirectorDashboard or Navigator ---
          if (teacherData.role === "School Director") {
            // Prefer Navigator if available, else fallback to DirectorDashboard
            if (navigation.canGoBack && navigation.navigate) {
              navigation.replace('Navigator');
            } else {
              navigation.replace('DirectorDashboard');
            }
            return;
          }
          // --- Redirect DeanAcademic to academicpanel ---
          if (teacherData.role === "DeanAcademic") {
            navigation.replace('academicpanel');
            return;
          }
        } else {
          setIsAdmin(false);
          setAdminRole(null);
          console.log('TeacherTabs - No teacher record found for user');
        }
      }
    } catch (error) {
      console.error('TeacherTabs - Error checking user info:', error);
    }
  };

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
            await cancelLessonReminders().catch(() => {});
            await signOutOfApp();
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

  // Grows with the home indicator / Android nav bar and the user's font size.
  const tabBarStyle = useTabBarStyle({
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    borderTopColor: isDarkMode ? '#181A20' : '#eee',
  });

  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: insets.top + 8, // below the status bar / notch
      right: 16,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 20,
      padding: 12,
      elevation: 5,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    chatIcon: {
      position: 'absolute',
      bottom: nav.isSide ? insets.bottom + 24 : tabBarStyle.height + 16, // above the tab bar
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
      marginTop: insets.top + 12, // below the status bar / notch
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

  // --- Helper: Get admin panel route based on role ---
  const getAdminPanelRoute = () => {
    if (adminRole === 'Transport Manager' || adminRole === 'RTransport Manager') return 'Transport';
    if (adminRole === 'Academic Dean') return 'eventsmngr';
    if (adminRole === 'DeanAcademic') return 'academicpanel';
    if (adminRole === 'School Director') return 'Navigator';
    return 'AdminPanel';
  };

  // Admin / director / dean panel for this account (same rules as the menu).
  const openAdminPanel = () => {
    try {
      setModalVisible(false);
      if (userInfo?.role === "School Director") {
        if (navigation.canGoBack && navigation.navigate) {
          navigation.navigate('Navigator');
        } else {
          navigation.navigate('DirectorDashboard');
        }
      } else if (userInfo?.role === "DeanAcademic") {
        navigation.navigate('academicpanel');
      } else {
        navigation.navigate(getAdminPanelRoute());
      }
    } catch (error) {
      Alert.alert('Error', 'Failed to open admin panel');
    }
  };
  const adminPanelLabel =
    userInfo?.role === "School Director"
      ? "Director Panel"
      : userInfo?.role === "DeanAcademic"
        ? "Academic Panel"
        : (adminRole ? `${adminRole} Panel` : 'Admin Panel');

  // Sidebar / rail on wide screens: the hamburger menu's items, always visible.
  const renderTabBar = (props) => (
    <AdaptiveTabBar
      {...props}
      mode={nav.mode}
      header={{
        name: userInfo?.name || 'Teacher',
        subtitle: isAdmin ? (adminRole || 'Administrator') : 'Teacher',
        avatarUrl,
      }}
      menu={[
        { key: 'admin', label: adminPanelLabel, icon: 'shield-account', iconColor: '#ef4444', hidden: !isAdmin, onPress: openAdminPanel },
        { key: 'term', label: 'My Term', icon: 'calendar-month', iconColor: '#10b981', onPress: () => navigation.navigate('MyTerm') },
        { key: 'timetable', label: 'Timetable', icon: 'timetable', iconColor: '#0984e3', onPress: () => navigation.navigate('Timetable') },
        { key: 'clock', label: 'Clock in & leave', icon: 'account-clock-outline', iconColor: '#10b981', onPress: () => navigation.navigate('SchStaff') },
        { key: 'chat', label: 'Chat with parents', icon: 'forum-outline', iconColor: '#0984e3', onPress: () => navigation.navigate('SchChat') },
        { key: 'school', label: 'School: forms, exams, messages, bus, AI', icon: 'school-outline', iconColor: '#037f8c', onPress: () => navigation.navigate('SchHub') },
        { key: 'theme', label: isDarkMode ? 'Light Mode' : 'Dark Mode', icon: isDarkMode ? 'weather-sunny' : 'weather-night', iconColor: isDarkMode ? '#f59e0b' : '#6366f1', onPress: toggleTheme },
        { key: 'signout', label: 'Sign Out', icon: 'logout', danger: true, onPress: handleLogout },
      ]}
    />
  );

  // For mobile and small web screens, use mobile-style tabs
  return (
    <>

      {/* Floating Hamburger Menu - ONLY show on Dashboard (Home) tab, NO animation */}
      {/* On wide screens the same actions are in the sidebar. */}
      {currentTab === 'Home' && !nav.isSide && (
        <View style={styles.hamburger}>
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Icon name="menu" size={28} color={isDarkMode ? "#0984e3" : "#037f8c"} />
          </TouchableOpacity>
        </View>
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
        statusBarTranslucent
        navigationBarTranslucent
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
                    {isAdmin ? (adminRole || 'Administrator') : 'Teacher'}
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
                  onPress={openAdminPanel}
                  activeOpacity={0.7}
                >
                  <Icon
                    name="shield-account"
                    size={20}
                    color="#ef4444"
                    style={styles.menuIcon}
                  />
                  <Text style={styles.menuText}>
                    {adminPanelLabel}
                  </Text>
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

              {[['Clock in & leave', 'account-clock-outline', 'SchStaff'], ['Chat with parents', 'forum-outline', 'SchChat']].map(([label, icon, screen]) => (
                <TouchableOpacity key={screen} style={styles.menuItem} activeOpacity={0.7} onPress={() => { setModalVisible(false); navigation.navigate(screen); }}>
                  <Icon name={icon} size={20} color="#037f8c" style={styles.menuIcon} />
                  <Text style={styles.menuText}>{label}</Text>
                </TouchableOpacity>
              ))}

              {/* Exams (marks entry, analysis), messages to parents, boarding */}
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => { setModalVisible(false); navigation.navigate('SchHub'); }}
                activeOpacity={0.7}
              >
                <Icon name="school-outline" size={20} color="#037f8c" style={styles.menuIcon} />
                <Text style={styles.menuText}>Exams, messages & boarding</Text>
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
        tabBar={renderTabBar}
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarPosition: nav.position,
          tabBarStyle,
          tabBarLabel: renderTabLabel,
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
          // Same brand colours for every role (constants/theme.js).
          tabBarActiveTintColor: palette[isDarkMode ? 'dark' : 'light'].primary,
          tabBarInactiveTintColor: palette[isDarkMode ? 'dark' : 'light'].muted,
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
      <Stack.Screen name="Transport" component={TransportTabs} />
      <Stack.Screen name="eventsmngr" component={AdminPanel} />
      <Stack.Screen name="CalendarManagement" component={CalendarManagement} />
      <Stack.Screen name="SchoolImport" component={ImportPage} />
      <Stack.Screen name="FeeDesk" component={FeeDeskPage} />
      <Stack.Screen name="PaymentMethods" component={PaymentMethodsPage} />
      <Stack.Screen name="TermEventsManagement" component={TermEventsManagement} />
      <Stack.Screen name="ScheduleManagement" component={ScheduleManagement} />
      <Stack.Screen name="AnnouncementManagement" component={AnnouncementManagement} />
      <Stack.Screen name="ExamManagement" component={ExamManagement} />
      {/* <Stack.Screen name="FileUploadCenter" component={FileUploadCenter} /> */}
      <Stack.Screen name="AdminReports" component={AdminReports} />
      {/* --- Add Timetable Route --- */}
      <Stack.Screen name="Timetable" component={Timetable} />
      {/* --- Add Director Dashboard Route --- */}
      <Stack.Screen name="Navigator" component={require('../Director/Navigator').default} />
      {/* Old route name for the director area; same gated screens as "Navigator". */}
      <Stack.Screen name="DirectorDashboard" component={require('../Director/Navigator').default} />
      <Stack.Screen name="academicpanel" component={require('../eventsmngr/academicpanel').default} />
      {/* Bursar's office (Director / School Admin open it from the Director dashboard). */}
      {renderFinanceScreens(Stack)}
      {renderSchoolScreens(Stack)}
    </Stack.Navigator>
  );
};

export default TeacherTabs;