import React, { Suspense } from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { ActivityIndicator, View } from 'react-native';
import SignIn from './SignIn';
import SignUp from './SignUp';
import TeacherTabs from './(Tabs)/teachers/TeacherTabs';
import StudentTabs from './(Tabs)/students/Tabs';
import AdminTabs from './(Tabs)/admin/AdminTabs';
import { useUser } from './context/UserContext';
import ForgotPassword from './ForgotPassword';

const Stack = createStackNavigator();

const AppNavigator = () => {
  const { session, loading, user } = useUser();

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  // Determine initial route based on session and user role
  const getInitialRoute = () => {
    if (!session || !user) {
      return 'SignIn';
    }
    switch (user.role) {
      case 'teacher':
        return 'TeacherTabs';
      case 'admin':
        return 'AdminTabs';
      case 'parent':
      case 'student':
        return 'Home';
      default:
        return 'SignIn';
    }
  };

  return (
    <Stack.Navigator initialRouteName={getInitialRoute()}>
      {session && user ? (
        <>
          <Stack.Screen
            name="Home"
            component={StudentTabs}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="TeacherTabs"
            component={TeacherTabs}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AdminTabs"
            component={AdminTabs}
            options={{ headerShown: false }}
          />
        </>
      ) : (
        <>
          <Stack.Screen name="SignIn" component={SignIn} options={{ headerShown: false }} />
          <Stack.Screen name="SignUp" component={SignUp} options={{ headerShown: false }} />
          <Stack.Screen name="ForgotPassword" component={ForgotPassword} options={{ headerShown: false }} />
        </>
      )}
    </Stack.Navigator>
  );
};

export default AppNavigator;