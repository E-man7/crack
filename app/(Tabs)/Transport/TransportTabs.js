import React from 'react';
import { useColors } from '../../../constants/theme';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';
import AdaptiveTabBar, { useNavLayout } from '../../../components/layout/AdaptiveTabBar';

import TransportDashboard from './TransportDashboard';
import TransportRoutes from './TransportRoutes';
import TransportReports from './TransportReports';

const Tab = createBottomTabNavigator();

const TransportTabs = ({ navigation }) => {
  // Grows with the home indicator / Android nav bar and the user's font size.
  const c = useColors();
  const tabBarStyle = useTabBarStyle({ backgroundColor: c.card, borderTopColor: c.border });
  // Bottom tabs on phones, rail / sidebar on tablets and desktop.
  const nav = useNavLayout();
  // Opened from the teacher menu: offer the way back in the sidebar.
  const menu = [{
    key: 'back',
    label: 'Back',
    icon: 'arrow-left',
    hidden: !navigation?.canGoBack?.(),
    onPress: () => navigation.goBack(),
  }];
  return (
  <Tab.Navigator
    tabBar={props => <AdaptiveTabBar {...props} mode={nav.mode} menu={menu} />}
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarPosition: nav.position,
      tabBarStyle,
      tabBarLabel: renderTabLabel,
      tabBarIcon: ({ focused, color, size }) => {
        const icons = {
          Dashboard: focused ? 'view-dashboard' : 'view-dashboard-outline',
          Routes: focused ? 'bus-clock' : 'bus',
          Reports: focused ? 'chart-bar' : 'chart-bar-stacked',
        };
        return <Icon name={icons[route.name]} size={size} color={color} />;
      },
      tabBarActiveTintColor: c.primary,
      tabBarInactiveTintColor: c.muted,
    })}
  >
    <Tab.Screen name="Dashboard" component={TransportDashboard} />
    <Tab.Screen name="Routes" component={TransportRoutes} />
    <Tab.Screen name="Reports" component={TransportReports} />
  </Tab.Navigator>
  );
};

export default TransportTabs;
