import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

// ✅ Correct relative paths — adjust if your folder structure is different:
import Dashboard from './Dashboard';
import Reports from './Reports';
import UserManagement from './UserManagement';
import Alerts from './Alerts';
import TransportManagement from './TransportManagement';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

// ✅ Nested stack for management
const ManagementStack = () => (
  <Stack.Navigator>
    <Stack.Screen 
      name="UserManagement" 
      component={UserManagement} 
      options={{ title: 'User Management' }} 
    />
    <Stack.Screen 
      name="Alerts" 
      component={Alerts} 
      options={{ title: 'Alerts' }} 
    />
  </Stack.Navigator>
);

// ✅ Main tabs
const MainTabs = () => (
  <Tab.Navigator
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarStyle: {
        backgroundColor: '#fff',
        borderTopColor: '#eee',
        height: 60,
        paddingBottom: 5,
      },
      tabBarIcon: ({ focused, color, size }) => {
        const icons = {
          Dashboard: focused ? 'view-dashboard' : 'view-dashboard-outline',
          Reports: focused ? 'chart-line' : 'chart-line-variant',
          Management: focused ? 'cog' : 'cog-outline',
          Transport: focused ? 'bus' : 'bus-outline',
        };
        return <Icon name={icons[route.name]} size={size} color={color} />;
      },
      tabBarActiveTintColor: '#037f8c',
      tabBarInactiveTintColor: 'gray',
    })}
  >
    <Tab.Screen name="Dashboard" component={Dashboard} />
    <Tab.Screen name="Reports" component={Reports} />
    <Tab.Screen name="Management" component={ManagementStack} />
    <Tab.Screen name="Transport" component={TransportManagement} />
  </Tab.Navigator>
);

// ✅ Wrap tabs in a root stack
const AdminTabs = () => (
  <Stack.Navigator screenOptions={{ headerShown: false }}>
    <Stack.Screen name="Main" component={MainTabs} />
  </Stack.Navigator>
);

export default AdminTabs;
