import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

// Import screens for tabs
import AcademicPanel from './academicpanel';
// import other screens as needed
// import CalendarManagement from './CalendarManagement';
// import TermEventsManagement from './TermEventsManagement';
// ...existing code...

const Tab = createBottomTabNavigator();

const EventTabs = () => (
  <Tab.Navigator
    screenOptions={({ route }) => ({
      headerShown: false,
      tabBarIcon: ({ color, size }) => {
        let iconName;
        if (route.name === 'AcademicPanel') iconName = 'shield-account';
        // Add icon mapping for other screens
        // if (route.name === 'CalendarManagement') iconName = 'calendar-multiple';
        // if (route.name === 'TermEventsManagement') iconName = 'calendar-star';
        // ...existing code...
        return <Icon name={iconName} size={size} color={color} />;
      },
    })}
  >
    <Tab.Screen name="AcademicPanel" component={AcademicPanel} options={{ tabBarLabel: 'Academic' }} />
    {/* Add other screens as tabs below */}
    {/* <Tab.Screen name="CalendarManagement" component={CalendarManagement} options={{ tabBarLabel: 'Calendar' }} /> */}
    {/* <Tab.Screen name="TermEventsManagement" component={TermEventsManagement} options={{ tabBarLabel: 'Events' }} /> */}
    {/* ...existing code... */}
  </Tab.Navigator>
);

export default EventTabs;