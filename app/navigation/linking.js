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
import { SCHOOL_PATHS, SCHOOL_TITLES } from '../../components/school/paths';

// Bursar's office (components/finance/screens.js), under /admin/finance/… and
// /teacher/finance/… (Director).
const FINANCE_PATHS = {
  FinFeeDesk: 'fee-desk', FinLedger: 'transactions', FinCashbook: 'cashbook', FinBanking: 'banking',
  FinOtherIncome: 'other-income', FinVerify: 'verify', FinBilling: 'billing', FinInvoices: 'invoices',
  FinAdjustments: 'adjustments', FinSponsors: 'sponsors', FinDefaulters: 'collections', FinPlans: 'plans',
  FinStatements: 'statements', FinReconcile: 'reconcile', FinExpenses: 'expenses', FinSuppliers: 'suppliers',
  FinBudget: 'budget', FinApprovals: 'approvals', FinReports: 'reports', FinAudit: 'audit', FinSettings: 'settings',
  FinPaymentDetails: 'payment-details',
};
const financeScreens = (home) => Object.fromEntries([
  ['FinHome', home],
  ...Object.entries(FINANCE_PATHS).map(([name, path]) => [name, `finance/${path}`]),
]);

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
      PendingAccount: 'waiting',
      ForgotPassword: 'forgot-password',
      ResetPassword: 'reset-password',
      DriverHome: 'driver',
      RegisterSchool: 'register-school',
      // Public: check a receipt / invoice / certificate QR code.
      Verify: 'verify/:code?',
      PublicForm: 'form/:token',
      PublicApply: 'apply/:code',
      ApplicationTrack: 'application/:token',
      PublicGive: 'give/:code',
      PublicAlumni: 'alumni/:code',
      Clock: 'clock/:code',
      AdminHome: {
        path: 'admin',
        screens: {
          Main: {
            path: '',
            screens: { Home: '', Import: 'import', Finance: 'finance', School: 'school-hub', Staff: 'staff' },
          },
          Calendar: 'term-dates',
          ScheduleManagement: 'timetable',
          PaymentsPage: 'how-parents-pay',
          ...financeScreens('finance/home'),
          ...SCHOOL_PATHS,
        },
      },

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
          TripHistory: 'bus-history',
          ParentForms: 'forms',
          ParentReportCards: 'report-cards',
          ParentMeetings: 'meetings',
          ParentChat: 'chat',
          ParentClubs: 'clubs',
          MyCertificates: 'certificates',
          ParentLibrary: 'library',
          ParentConduct: 'conduct',
          ParentHealth: 'health',
          MyChildren: 'children',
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
          ...financeScreens('finance'),
          ...SCHOOL_PATHS,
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
  SignIn: 'Sign in', SignUp: 'Sign up', PendingAccount: 'Waiting for the school', ForgotPassword: 'Forgot password', ResetPassword: 'Reset password',
  Fee: 'Fees', Others: 'More', TripMonitor: 'Trip monitor', TripHistory: 'Bus trip history', CalendarViewer: 'Calendar',
  ChatScreen: 'Assistant', MyTerm: 'My term', AdminPanel: 'Admin', eventsmngr: 'Events', academicpanel: 'Academic',
  CalendarManagement: 'Calendar management', TermEventsManagement: 'Term events', ScheduleManagement: 'Schedule',
  AnnouncementManagement: 'Announcements', ExamManagement: 'Exams', AdminReports: 'Reports',
  DirectorDashboard: 'Director', GPS: 'Live GPS', Verify: 'Check a document', PublicForm: 'Reply to the school', PublicApply: 'Apply for admission', ApplicationTrack: 'Your application', PublicGive: 'Give', PublicAlumni: 'Alumni', ParentForms: 'Forms & RSVPs', ParentReportCards: 'Report cards', ParentMeetings: 'Meetings', ParentChat: 'Chat with teachers', ParentClubs: 'Clubs & sports', MyCertificates: 'Certificates', Clock: 'Staff clock-in', ParentLibrary: 'Library books', ParentConduct: 'Conduct', ParentHealth: 'Health record', MyChildren: 'My children',
  Finance: 'Finance', FinHome: 'Finance', FinFeeDesk: 'Fee desk', FinLedger: 'Transactions', FinCashbook: 'Cashbook',
  FinBanking: 'Banking', FinOtherIncome: 'Other income', FinVerify: 'Verify', FinBilling: 'Billing', FinInvoices: 'Invoices',
  FinAdjustments: 'Adjustments', FinSponsors: 'Sponsors', FinDefaulters: 'Collections', FinPlans: 'Payment plans',
  FinStatements: 'Statements', FinReconcile: 'Reconcile', FinExpenses: 'Expenses', FinSuppliers: 'Suppliers',
  FinBudget: 'Budget', FinApprovals: 'Approvals', FinReports: 'Finance reports', FinAudit: 'Audit trail',
  FinSettings: 'Finance settings', FinPaymentDetails: 'Payment details',
  ...SCHOOL_TITLES,
};

export const documentTitle = {
  formatter: (options, route) => {
    const name = route?.name;
    const title = (typeof options?.title === 'string' && options.title) || TITLES[name] || name;
    return title ? `${title} · L-Track` : 'L-Track';
  },
};
