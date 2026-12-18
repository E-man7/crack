import React, { useState } from "react";
import { palette } from '../../../constants/theme';
import { View, TouchableOpacity, StyleSheet, Modal, Text, Alert, Platform } from "react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';
import AdaptiveTabBar, { useNavLayout } from '../../../components/layout/AdaptiveTabBar';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import { useTheme } from '../../ThemeContext';
import { signOutOfApp } from '../../utils/signOut';
import DashboardOverview from "./DirectorDashboard";
import AcademicPerformanceAnalytics from "./AcademicPerformanceAnalytics";
import StaffManagement from "./StaffManagement";
import FinancialOversight from "./FinancialOversight";
import RealTimeGPSMonitoring from "./RealTimeGPSMonitoring";
import { DirectorGate, useDirector } from "../../../utils/director";

const Tab = createBottomTabNavigator();

const DirectorTabs: React.FC = () => {
  const navigation = useNavigation<any>();
  const { director } = useDirector();
  const { isDarkMode, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  // Grows with the home indicator / Android nav bar and the user's font size.
  const tabBarStyle = useTabBarStyle({
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    borderTopColor: isDarkMode ? '#181A20' : '#eee',
  });
  const [modalVisible, setModalVisible] = useState(false);
  const [currentTab, setCurrentTab] = useState('Dashboard');
  // Bottom tabs on phones, rail / sidebar on tablets and desktop.
  const nav = useNavLayout();

  // Directors are teachers too: back to the normal teacher screens.
  const openTeacherView = () => {
    setModalVisible(false);
    navigation.navigate('Main');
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
            await signOutOfApp();
            if (Platform.OS === 'web') {
              window.location.href = '/';
            }
          }
        },
      ]
    );
  };

  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: insets.top + 8, // below the status bar / notch
      right: 0,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 20,
      padding: 8,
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

      {/* Floating Hamburger Menu - Only show on Dashboard tab */}
      {/* On wide screens the same actions are in the sidebar. */}
      {currentTab === 'Dashboard' && !nav.isSide && (
        <View style={styles.hamburger}>
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Icon name="menu" size={28} color={isDarkMode ? "#037f8c" : "#037f8c"} />
          </TouchableOpacity>
        </View>
      )}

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
              <View style={{ alignItems: 'center' }}>
                <Icon
                  name="account-circle"
                  size={48}
                  color={isDarkMode ? "#037f8c" : "#037f8c"}
                  style={{ marginBottom: 8 }}
                />
                <Text style={styles.userName}>
                  {director?.name || 'Director'}
                </Text>
                <Text style={styles.userRole}>
                  School Director
                </Text>
              </View>
            </View>

            {/* Menu Items */}
            <View style={styles.menuSection}>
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

              <TouchableOpacity style={styles.menuItem} onPress={openTeacherView} activeOpacity={0.7}>
                <Icon name="school-outline" size={20} color="#037f8c" style={styles.menuIcon} />
                <Text style={styles.menuText}>Teacher view</Text>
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
        tabBar={(props: any) => (
          <AdaptiveTabBar
            {...props}
            mode={nav.mode}
            header={{ name: director?.name || 'Director', subtitle: 'School Director' }}
            menu={[
              { key: 'teacher', label: 'Teacher view', icon: 'school-outline', iconColor: '#037f8c', onPress: openTeacherView },
              { key: 'theme', label: isDarkMode ? 'Light Mode' : 'Dark Mode', icon: isDarkMode ? 'weather-sunny' : 'weather-night', iconColor: isDarkMode ? '#f59e0b' : '#6366f1', onPress: toggleTheme },
              { key: 'signout', label: 'Sign Out', icon: 'logout', danger: true, onPress: handleLogout },
            ]}
          />
        )}
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarPosition: nav.position,
          tabBarStyle,
          tabBarLabel: renderTabLabel,
          tabBarIcon: ({ focused, color, size }) => {
            const icons = {
              Dashboard: focused ? 'home' : 'home-outline',
              Analytics: focused ? 'chart-bar' : 'chart-bar',
              Staff: focused ? 'account-group' : 'account-group-outline',
              Finance: focused ? 'wallet' : 'wallet-outline',
              GPS: focused ? 'map-marker' : 'map-marker-outline',
            };
            return (
              <Icon name={icons[route.name]} size={size} color={color} />
            );
          },
          tabBarActiveTintColor: palette[isDarkMode ? 'dark' : 'light'].primary,
          tabBarInactiveTintColor: palette[isDarkMode ? 'dark' : 'light'].muted,
        })}
        // Follows the open tab however it was reached (tap, sidebar, link, back).
        screenListeners={({ route }) => ({
          focus: () => setCurrentTab(route.name),
        })}
      >
        <Tab.Screen name="Dashboard" component={DashboardOverview} />
        <Tab.Screen name="Analytics" component={AcademicPerformanceAnalytics} />
        <Tab.Screen name="Staff" component={StaffManagement} />
        <Tab.Screen name="Finance" component={FinancialOversight} />
        <Tab.Screen name="GPS" component={RealTimeGPSMonitoring} />
      </Tab.Navigator>
    </>
  );
};

// Only the school's director gets in (see utils/director.js).
const Navigator: React.FC = () => {
  const navigation = useNavigation<any>();
  return (
    <DirectorGate onLeave={() => navigation.navigate('Main')}>
      <DirectorTabs />
    </DirectorGate>
  );
};

export default Navigator;
