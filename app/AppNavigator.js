import React, { useEffect } from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { NavigationContainer } from '@react-navigation/native';
import { ActivityIndicator, View } from 'react-native';
import SignIn from './SignIn';
import SignUp from './SignUp';
import PendingAccount from './PendingAccount';
import TeacherTabs from './(Tabs)/teachers/TeacherTabs';
import StudentTabs from './(Tabs)/students/Tabs';
import TransportTabs from './(Tabs)/Transport/TransportTabs';
import DriverHome from './(Tabs)/Driver/DriverHome';
import AdminPortal from './(Tabs)/Admin/AdminPortal';
import RegisterSchool from './RegisterSchool';
import PublicVerify from './PublicVerify';
import PublicFormPage from './PublicFormPage';
import { PublicApplyPage, ApplicationTrackPage } from './PublicAdmissionPage';
import { PublicAlumniPage, PublicGivePage } from './PublicGivingPage';
import { useUser } from './context/UserContext';
import ForgotPassword from './ForgotPassword';
import UpdatePassword from './UpdatePassword';
import supabase from './supabase';
import { linking, documentTitle } from './navigation/linking';
import PushBridge, { navigationRef } from './navigation/pushBridge';
import { ClockByCode } from '../components/school/StaffAttendance';

const Stack = createStackNavigator();

const Loading = () => (
  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
    <ActivityIndicator size="large" />
  </View>
);

// Where a signed-in account belongs.
const homeFor = (user) => {
  switch (user?.role) {
    case 'teacher': return 'TeacherTabs';
    case 'parent':
    case 'student': return 'Home';
    case 'driver': return 'DriverHome';
    case 'admin': return 'AdminHome';
    default: return 'SignIn';
  }
};

// Role guard. Every screen stays registered (sign-in navigates to them by
// name), but opening one by address – a bookmark, a refresh, a typed URL –
// only shows it to the right account:
//   signed out          → Sign in
//   wrong role          → that account's own home
//   profile still loading (just signed in) → wait
//   not let in by the school yet → the waiting page
function guarded(Component, roles) {
  function Guarded(props) {
    const { session, user, waiting } = useUser();
    const pending = !!session && !waiting && user?.id !== session.user.id;
    const allowed = !!session && !pending && roles.includes(user?.role);

    useEffect(() => {
      if (allowed || pending) return undefined;
      let cancelled = false;
      if (waiting) {
        props.navigation.replace('PendingAccount');
      } else if (session) {
        props.navigation.replace(homeFor(user));
      } else {
        // Sign-in navigates here before the auth listener has caught up;
        // ask the client directly before sending anyone away.
        supabase.auth.getSession().then(({ data }) => {
          if (!cancelled && !data.session) props.navigation.replace('SignIn');
        });
      }
      return () => { cancelled = true; };
    }, [allowed, pending, session, user, waiting]);

    return allowed ? <Component {...props} /> : <Loading />;
  }
  Guarded.displayName = `Guarded(${Component.displayName || Component.name || 'Screen'})`;
  return Guarded;
}

const StudentScreen = guarded(StudentTabs, ['parent', 'student']);
const TeacherScreen = guarded(TeacherTabs, ['teacher']);
const DriverScreen = guarded(DriverHome, ['driver']);
const AdminScreen = guarded(AdminPortal, ['admin']);
// Teachers open it from their menu; non-teaching transport managers sign in to it.
const TransportScreen = guarded(TransportTabs, ['teacher', 'admin']);
// Opened by scanning the QR code on the office screen.
const ClockScreen = guarded(ClockByCode, ['teacher', 'admin']);

const AppNavigator = () => {
  const { session, loading, user, waiting } = useUser();

  if (loading) return <Loading />;

  // Initial screen when the address does not name one (e.g. "/").
  const initialRoute = session && user ? homeFor(user) : waiting ? 'PendingAccount' : 'SignIn';

  return (
    <NavigationContainer ref={navigationRef} linking={linking} documentTitle={documentTitle} fallback={<Loading />}>
      <PushBridge />
      <Stack.Navigator initialRouteName={initialRoute} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="SignIn" component={SignIn} />
        <Stack.Screen name="SignUp" component={SignUp} />
        <Stack.Screen name="PendingAccount" component={PendingAccount} />
        <Stack.Screen name="ForgotPassword" component={ForgotPassword} />
        <Stack.Screen name="ResetPassword" component={UpdatePassword} />
        <Stack.Screen name="Home" component={StudentScreen} />
        <Stack.Screen name="TeacherTabs" component={TeacherScreen} />
        <Stack.Screen name="DriverHome" component={DriverScreen} />
        <Stack.Screen name="AdminHome" component={AdminScreen} />
        <Stack.Screen name="RegisterSchool" component={RegisterSchool} />
        <Stack.Screen name="Verify" component={PublicVerify} />
        <Stack.Screen name="PublicForm" component={PublicFormPage} />
        <Stack.Screen name="PublicApply" component={PublicApplyPage} />
        <Stack.Screen name="ApplicationTrack" component={ApplicationTrackPage} />
        <Stack.Screen name="PublicGive" component={PublicGivePage} />
        <Stack.Screen name="PublicAlumni" component={PublicAlumniPage} />
        <Stack.Screen name="TransportTabs" component={TransportScreen} />
        <Stack.Screen name="Clock" component={ClockScreen} options={{ headerShown: true, title: 'Staff clock-in' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
};

export default AppNavigator;
