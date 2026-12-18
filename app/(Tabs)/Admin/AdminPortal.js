// Office admin area (non-teaching staff: School Admin, Bursar, Secretary,
// Transport Manager). Built to work well on a desk computer in the browser:
// sidebar on wide screens, bottom tabs on phones.
//
// Tabs depend on the admin's role (my_admin()):
//   Home      everyone           setup checklist + school numbers
//   Import    setup or fees      CSV import of students / teachers / fees
//   Finance   finance staff      bursar's office: fee desk, receipts, billing,
//                                collections, expenses, approvals, reports
//                                (Bursar, Accounts Clerk, School Admin)
//   School    everyone           messages, attendance alerts, exams, boarding
//   Staff     everyone           office staff + Admin IDs (manage: School Admin)
// Transport Managers go straight to the transport area.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator } from '@react-navigation/stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import { signOutOfApp } from '../../utils/signOut';
import { useTheme } from '../../ThemeContext';
import { useColors, space } from '../../../constants/theme';
import { type, TOUCH } from '../../../constants/typography';
import { useTabBarStyle, renderTabLabel } from '../../../components/layout/tabBar';
import AdaptiveTabBar, { useNavLayout } from '../../../components/layout/AdaptiveTabBar';
import Screen from '../../../components/layout/Screen';
import { Button, EmptyState } from '../../../components/ui/kit';
import { confirmAsync } from '../../../utils/classroom';
import SetupChecklist from '../../../components/admin/SetupChecklist';
import ImportCenter from '../../../components/admin/ImportCenter';
import PaymentMethods from '../../../components/admin/PaymentMethods';
import FinanceHome from '../../../components/finance/FinanceHome';
import { renderFinanceScreens } from '../../../components/finance/screens';
import SchoolHub from '../../../components/school/SchoolHub';
import { renderSchoolScreens } from '../../../components/school/screens';
import AdminStaff from '../../../components/admin/AdminStaff';
import CalendarManagement from '../eventsmngr/CalendarManagement';
import ScheduleManagement from '../eventsmngr/ScheduleManagement';
import AppSettings from '../../../components/settings/AppSettings';
import { StackPage, asStackPage } from '../../../components/admin/StackPage';
import { ScrollView } from 'react-native';

const PaymentsPage = asStackPage(PaymentMethods, 'How parents pay');

function SettingsPage({ navigation }) {
  return (
    <StackPage title="Settings" navigation={navigation}>
      <ScrollView contentContainerStyle={{ padding: space.lg, width: '100%', maxWidth: 700, alignSelf: 'center' }}>
        <AppSettings />
      </ScrollView>
    </StackPage>
  );
}

const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();

const ICONS = {
  Home: ['home', 'home-outline'],
  Import: ['database-import', 'database-import-outline'],
  Finance: ['finance', 'finance'],
  School: ['school', 'school-outline'],
  Staff: ['account-group', 'account-group-outline'],
};

const signOut = async () => {
  if (!(await confirmAsync('Sign out?', 'You will need your Admin ID and password to sign in again.', 'Sign out', true))) return;
  await signOutOfApp();
  if (Platform.OS === 'web') window.location.href = '/';
};

// Phones: a slim header with the actions the sidebar shows on wide screens.
function PhoneHeader({ admin, onTransport, onSettings }) {
  const c = useColors();
  const { isDarkMode, toggleTheme } = useTheme();
  return (
    <View style={[styles.header, { backgroundColor: c.card, borderBottomColor: c.border }]}>
      <View style={{ flex: 1 }}>
        <Text style={[type.bodyStrong, { color: c.text }]} numberOfLines={1}>{admin.name}</Text>
        <Text style={[type.caption, { color: c.muted }]} numberOfLines={1}>{admin.role} · {admin.school_name}</Text>
      </View>
      {onTransport && (
        <Pressable onPress={onTransport} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Transport">
          <Icon name="bus-school" size={22} color={c.primary} />
        </Pressable>
      )}
      <Pressable onPress={onSettings} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Settings">
        <Icon name="cog-outline" size={22} color={c.muted} />
      </Pressable>
      <Pressable onPress={toggleTheme} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Switch theme">
        <Icon name={isDarkMode ? 'weather-sunny' : 'weather-night'} size={22} color={c.muted} />
      </Pressable>
      <Pressable onPress={signOut} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Sign out">
        <Icon name="logout" size={22} color={c.danger} />
      </Pressable>
    </View>
  );
}

function AdminTabsInner({ admin, navigation }) {
  const c = useColors();
  const { isDarkMode, toggleTheme } = useTheme();
  const nav = useNavLayout();
  const tabBarStyle = useTabBarStyle({ backgroundColor: c.card, borderTopColor: c.border });
  const canTransport = ['School Admin', 'Transport Manager'].includes(admin.role);
  const openTransport = canTransport ? () => navigation.getParent()?.navigate('TransportTabs') : null;
  const canImport = admin.can_setup || admin.can_manage_fees;
  const canFinance = !!(admin.can_record_payments || admin.can_manage_fees);

  const onAction = (action) => {
    if (action === 'calendar') navigation.navigate('Calendar');
    else if (action.startsWith('import:')) navigation.navigate('Main', { screen: 'Import', params: { type: action.slice(7) } });
    else if (action === 'payments') navigation.navigate(canFinance ? 'FinPaymentDetails' : 'PaymentsPage');
    else if (action === 'staff') navigation.navigate('Main', { screen: 'Staff' });
    else if (action === 'transport' && openTransport) openTransport();
  };

  return (
    // One Screen around everything: it pads for the status bar once, and the
    // tab screens inside (also Screens) then don't pad a second time.
    <Screen bottom={false}>
      {nav.mode === 'bottom' && <PhoneHeader admin={admin} onTransport={openTransport} onSettings={() => navigation.navigate('Settings')} />}
      <Tab.Navigator
        tabBar={(props) => (
          <AdaptiveTabBar
            {...props}
            mode={nav.mode}
            header={{ name: admin.name, subtitle: `${admin.role} · ${admin.school_name}` }}
            menu={[
              { key: 'calendar', label: 'Term dates', icon: 'calendar-range', onPress: () => navigation.navigate('Calendar'), hidden: !admin.can_setup },
              { key: 'transport', label: 'Transport', icon: 'bus-school', onPress: openTransport, hidden: !openTransport },
              { key: 'settings', label: 'Settings', icon: 'cog-outline', onPress: () => navigation.navigate('Settings') },
              { key: 'theme', label: isDarkMode ? 'Light mode' : 'Dark mode', icon: isDarkMode ? 'weather-sunny' : 'weather-night', onPress: toggleTheme },
              { key: 'signout', label: 'Sign out', icon: 'logout', danger: true, onPress: signOut },
            ]}
          />
        )}
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarPosition: nav.position,
          tabBarStyle,
          tabBarLabel: renderTabLabel,
          tabBarIcon: ({ focused, color, size }) => (
            <Icon name={ICONS[route.name][focused ? 0 : 1]} size={size} color={color} />
          ),
          tabBarActiveTintColor: c.primary,
          tabBarInactiveTintColor: c.muted,
        })}
      >
        <Tab.Screen name="Home">
          {() => <SetupChecklist schoolName={admin.school_name} onAction={onAction} />}
        </Tab.Screen>
        {canImport && (
          <Tab.Screen name="Import">
            {({ route }) => {
              const t = route.params?.type || (admin.can_setup ? 'students' : 'fees');
              return <ImportCenter key={t} initialType={t} />;
            }}
          </Tab.Screen>
        )}
        {canFinance && <Tab.Screen name="Finance" component={FinanceHome} />}
        <Tab.Screen name="School" component={SchoolHub} />
        <Tab.Screen name="Staff">{() => <AdminStaff canManage={admin.can_manage_staff} />}</Tab.Screen>
      </Tab.Navigator>
    </Screen>
  );
}

export default function AdminPortal({ navigation }) {
  const c = useColors();
  const [admin, setAdmin] = useState(undefined);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('my_admin');
    if (err) { setError(err.message); setAdmin(null); return; }
    setError('');
    setAdmin(data || null);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Transport managers only need the transport area.
  useEffect(() => {
    if (admin?.role === 'Transport Manager') navigation.replace('TransportTabs');
  }, [admin, navigation]);

  if (admin === undefined || admin?.role === 'Transport Manager') {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        <ActivityIndicator size="large" color={c.primary} />
      </View>
    );
  }

  if (!admin) {
    return (
      <Screen>
        <EmptyState
          icon="account-lock-outline"
          title="No admin role found"
          message={error || 'This account is not linked to an admin role at the school. Ask the School Admin to check your Admin ID.'}
          actionLabel="Try again"
          onAction={load}
        />
        <Button label="Sign out" tone="ghost" onPress={signOut} style={{ alignSelf: 'center' }} />
      </Screen>
    );
  }

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Main">{(props) => <AdminTabsInner {...props} admin={admin} />}</Stack.Screen>
      {/* Calendar draws its own back button and status-bar padding. */}
      <Stack.Screen name="Calendar" component={CalendarManagement} />
      <Stack.Screen name="ScheduleManagement" component={ScheduleManagement} />
      <Stack.Screen name="PaymentsPage" component={PaymentsPage} />
      <Stack.Screen name="Settings" component={SettingsPage} />
      {renderFinanceScreens(Stack)}
      {renderSchoolScreens(Stack)}
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
});
