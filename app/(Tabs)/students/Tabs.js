import React, { useState } from 'react';
import { palette } from '../../../constants/theme';
import { View, TouchableOpacity, Modal, StyleSheet, Text, Platform, Alert, Image, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';
import AdaptiveTabBar, { useNavLayout } from '../../../components/layout/AdaptiveTabBar';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator } from '@react-navigation/stack';
import Ionicons from '@expo/vector-icons/Ionicons';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Home from './Home';
import Progress from './Progress';
import Assignments from './Assignments';
import Fee from './Fee';
import Others from './Others';
import Notifications from './Notifications';
import TripMonitorScreen from './TripMonitorScreen';
import { TripHistory } from '../../../components/school/Bus';
import { ParentForms } from '../../../components/school/Forms';
import { ParentLibrary } from '../../../components/school/Library';
import { ParentConduct } from '../../../components/school/Conduct';
import { ParentHealth } from '../../../components/school/Health';
import MyChildren from '../../../components/school/Family';
import { ParentReportCards } from '../../../components/school/Cbe';
import { ParentMeetings } from '../../../components/school/Meetings';
import { ParentChat } from '../../../components/school/Chat';
import { ParentClubs } from '../../../components/school/Clubs';
import { MyCertificates } from '../../../components/school/Certificates';
import { useUser } from '../../context/UserContext';
import Profile from '../../Profile';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import { signOutOfApp } from '../../utils/signOut';
import { useCachedQuery } from '../../utils/useCachedQuery';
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
  // Bottom tabs on phones, rail / sidebar on tablets and desktop (web and native).
  const nav = useNavLayout();

  // Name + photo for the header/menu; cached so it shows offline too.
  const { data: studentInfo } = useCachedQuery('student-header', async ({ user }) => {
    if (!user?.user_metadata?.adm_no) return null;
    const { data: student, error } = await supabase
      .from('students')
      .select('name, profile_image')
      .eq('adm_no', user.user_metadata.adm_no)
      .maybeSingle();
    if (error) throw error;
    return student ?? null;
  });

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

  const signOut = async () => {
    await signOutOfApp();
    if (Platform.OS === 'web') {
      window.location.reload();
    } else {
      navigation.replace('SignIn');
    }
  };

  // Family screens, listed in the wide-screen sidebar and in the phone menu.
  const isParent = useUser().user?.role === 'parent';
  const parentLinks = [
    ...(isParent ? [{ key: 'chat', label: 'Chat with teachers', icon: 'forum-outline', screen: 'ParentChat' }] : []),
    { key: 'children', label: 'My children', icon: 'account-switch-outline', screen: 'MyChildren' },
    { key: 'reportcards', label: 'Report cards', icon: 'file-document-outline', screen: 'ParentReportCards' },
    { key: 'meetings', label: 'Meetings', icon: 'calendar-account-outline', screen: 'ParentMeetings' },
    { key: 'clubs', label: 'Clubs & sports', icon: 'soccer', screen: 'ParentClubs' },
    { key: 'certificates', label: 'Certificates', icon: 'certificate-outline', screen: 'MyCertificates' },
    { key: 'forms', label: 'Forms & RSVPs', icon: 'file-sign', screen: 'ParentForms' },
    { key: 'library', label: 'Library books', icon: 'bookshelf', screen: 'ParentLibrary' },
    { key: 'conduct', label: 'Conduct', icon: 'star-check-outline', screen: 'ParentConduct' },
    { key: 'health', label: 'Health record', icon: 'heart-pulse', screen: 'ParentHealth' },
    { key: 'triphistory', label: 'Bus trip history', icon: 'bus-clock', screen: 'TripHistory' },
  ].map((l) => ({ ...l, onPress: () => navigation.navigate(l.screen) }));

  // Sidebar / rail on wide screens: the hamburger menu's items, always visible.
  const renderTabBar = (props) => (
    <AdaptiveTabBar
      {...props}
      mode={nav.mode}
      header={{
        name: studentInfo?.name || 'Student',
        subtitle: 'Student',
        avatarUrl: studentInfo?.profile_image,
        onPress: () => navigation.navigate('Profile'),
      }}
      menu={[
        { key: 'calendar', label: 'Calendar', icon: 'calendar-month', onPress: () => navigation.navigate('CalendarViewer') },
        { key: 'trip', label: 'Trip Monitor', icon: 'map-marker-path', onPress: () => navigation.navigate('TripMonitor') },
        ...parentLinks,
        { key: 'theme', label: isDarkMode ? 'Light Mode' : 'Dark Mode', icon: isDarkMode ? 'weather-sunny' : 'weather-night', iconColor: isDarkMode ? '#f59e0b' : '#6366f1', onPress: toggleTheme },
        {
          key: 'signout', label: 'Sign Out', icon: 'logout', danger: true,
          onPress: () => Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign Out', style: 'destructive', onPress: signOut },
          ]),
        },
      ]}
    />
  );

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
      maxHeight: '88%',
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
      {/* Hamburger menu on every tab (phones). Progress and Notifications keep
          their top-right controls clear of it. On wide screens the same
          actions are in the sidebar. */}
      {!nav.isSide && (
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
            <ScrollView style={{ alignSelf: 'stretch' }} contentContainerStyle={styles.menuSection}>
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
              {parentLinks.map((l) => (
                <TouchableOpacity key={l.key} style={styles.menuItem} activeOpacity={0.7} onPress={() => { closeModal(); l.onPress(); }}>
                  <Icon name={l.icon} size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} style={styles.menuIcon} />
                  <Text style={styles.menuText}>{l.label}</Text>
                </TouchableOpacity>
              ))}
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
                  await signOut();
                }}
                activeOpacity={0.7}
              >
                <Icon name="logout" size={20} color="#ef4444" style={styles.menuIcon} />
                <Text style={styles.menuText}>Sign Out</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        tabBar={renderTabBar}
        screenOptions={({ route }) => ({
          tabBarPosition: nav.position,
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
          // Same brand colours for every role (constants/theme.js).
          tabBarActiveTintColor: palette[isDarkMode ? 'dark' : 'light'].primary,
          tabBarInactiveTintColor: palette[isDarkMode ? 'dark' : 'light'].muted,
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
      <Stack.Screen name="ParentReportCards" component={ParentReportCards} options={{ title: 'Report cards', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentMeetings" component={ParentMeetings} options={{ title: 'Meetings', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentChat" component={ParentChat} options={{ title: 'Chat with teachers', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentClubs" component={ParentClubs} options={{ title: 'Clubs & sports', headerBackTitle: 'Back' }} />
      <Stack.Screen name="MyCertificates" component={MyCertificates} options={{ title: 'Certificates', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentForms" component={ParentForms} options={{ title: 'Forms & RSVPs', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentLibrary" component={ParentLibrary} options={{ title: 'Library books', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentConduct" component={ParentConduct} options={{ title: 'Conduct', headerBackTitle: 'Back' }} />
      <Stack.Screen name="ParentHealth" component={ParentHealth} options={{ title: 'Health record', headerBackTitle: 'Back' }} />
      <Stack.Screen name="MyChildren" component={MyChildren} options={{ title: 'My children', headerBackTitle: 'Back' }} />
      <Stack.Screen name="TripHistory" component={TripHistory} options={{ title: 'Bus trip history', headerBackTitle: 'Back' }} />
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