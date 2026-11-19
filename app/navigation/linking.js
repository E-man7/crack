// Web addresses (and phone deep links) for every screen.
//
// React Navigation keeps the browser address bar in sync with this map, so on
// the web refresh keeps you where you were, the back / forward buttons work and
// any page can be bookmarked. The same paths open from school360:// links on
// phones (e.g. school360://reset-password).
//
// Screen names on the left must match the navigators:
//   root stack        app/AppNavigator.js
//   student           app/(Tabs)/students/Tabs.js
//   teacher           app/(Tabs)/teachers/TeacherTabs.js
//   transport         app/(Tabs)/Transport/TransportTabs.js
//   director          app/(Tabs)/Director/Navigator.tsx
// Renaming a screen there means renaming it here too.
import * as Linking from 'expo-linking';

const transportScreens = {
  Dashboard: '',
  Routes: 'routes',
  Reports: 'reports',
};

export const linking = {
  prefixes: [Linking.createURL('/'), 'school360://'],
  config: {
    screens: {
      SignIn: 'sign-in',
      SignUp: 'sign-up',
      ForgotPassword: 'forgot-password',
      ResetPassword: 'reset-password',
      MapPreview: 'dev-map-preview',

      // Students and parents
      Home: {
        path: 'student',
        screens: {
          Main: {
            path: '',
            screens: {
              Home: '',
              Progress: 'progress',
              Assignments: 'assignments',
              Fee: 'fees',
              Notifications: 'notifications',
              Others: 'more',
            },
          },
          TripMonitor: 'trip',
          Profile: 'profile',
          CalendarViewer: 'calendar',
        },
      },

      // Teachers (directors, deans and transport managers are teachers too)
      TeacherTabs: {
        path: 'teacher',
        screens: {
          Main: {
            path: '',
            screens: {
              Home: '',
              Classes: 'classes',
              Assignments: 'assignments',
              Notifications: 'notifications',
            },
          },
          ChatScreen: 'assistant',
          MyTerm: 'term',
          Timetable: 'timetable',
          AdminPanel: 'admin',
          eventsmngr: 'events',
          academicpanel: 'academic',
          CalendarManagement: 'admin/calendar',
          TermEventsManagement: 'admin/term-events',
          ScheduleManagement: 'admin/schedule',
          AnnouncementManagement: 'admin/announcements',
          ExamManagement: 'admin/exams',
          AdminReports: 'admin/reports',
          Transport: { path: 'transport', screens: transportScreens },
          DirectorDashboard: 'director/overview',
          Navigator: {
            path: 'director',
            screens: {
              Dashboard: '',
              Analytics: 'analytics',
              Staff: 'staff',
              Finance: 'finance',
              GPS: 'gps',
            },
          },
        },
      },

      // Transport manager signed in through the admin flow
      TransportTabs: { path: 'transport', screens: transportScreens },
    },
  },
};

// Browser tab title: "<screen> · L-Track".
const TITLES = {
  // Shown briefly while a role section loads (before its tabs mount).
  TeacherTabs: 'Teacher', TransportTabs: 'Transport',
  SignIn: 'Sign in', SignUp: 'Sign up', ForgotPassword: 'Forgot password', ResetPassword: 'Reset password',
  Fee: 'Fees', Others: 'More', TripMonitor: 'Trip monitor', CalendarViewer: 'Calendar',
  ChatScreen: 'Assistant', MyTerm: 'My term', AdminPanel: 'Admin', eventsmngr: 'Events', academicpanel: 'Academic',
  CalendarManagement: 'Calendar management', TermEventsManagement: 'Term events', ScheduleManagement: 'Schedule',
  AnnouncementManagement: 'Announcements', ExamManagement: 'Exams', AdminReports: 'Reports',
  DirectorDashboard: 'Director', GPS: 'Live GPS',
};

export const documentTitle = {
  formatter: (options, route) => {
    const name = route?.name;
    const title = (typeof options?.title === 'string' && options.title) || TITLES[name] || name;
    return title ? `${title} · L-Track` : 'L-Track';
  },
};
