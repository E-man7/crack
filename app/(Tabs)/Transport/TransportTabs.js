import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import TransportDashboard from './TransportDashboard';
import TransportRoutes from './TransportRoutes';
import TransportReports from './TransportReports';

const Tab = createBottomTabNavigator();

// ✅ Wrap tabs in a root stack
const TransportTabs = () => (
  <Tab.Navigator
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarStyle: {
        backgroundColor: '#fff', // Explicit color, no theme reference
        borderTopColor: '#eee',
        height: 60,
        paddingBottom: 5,
      },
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

export default TransportTabs;