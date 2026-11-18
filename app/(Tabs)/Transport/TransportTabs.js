import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';

import TransportDashboard from './TransportDashboard';
import TransportRoutes from './TransportRoutes';
import TransportReports from './TransportReports';

const Tab = createBottomTabNavigator();

const TransportTabs = () => {
  // Grows with the home indicator / Android nav bar and the user's font size.
  const tabBarStyle = useTabBarStyle({ backgroundColor: '#fff', borderTopColor: '#eee' });
  return (
  <Tab.Navigator
    screenOptions={({ route }) => ({
      headerShown: false,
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
      tabBarActiveTintColor: '#037f8c',
      tabBarInactiveTintColor: 'gray',
    })}
  >
    <Tab.Screen name="Dashboard" component={TransportDashboard} />
    <Tab.Screen name="Routes" component={TransportRoutes} />
    <Tab.Screen name="Reports" component={TransportReports} />
  </Tab.Navigator>
  );
};

export default TransportTabs;