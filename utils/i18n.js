// English / Kiswahili.
//
//   const t = useT();          // in a component (re-renders when the language changes)
//   t('fee.title')             // "Fees" / "Karo"
//   t('driver.hello', { name }) // "Hello, {name}" with the value filled in
//   t('tab.Home', null, 'Home') // third argument: text to show if the key is missing
//
// Missing Kiswahili text falls back to English, then to the key's fallback, so
// screens can be translated a piece at a time. The choice is saved on the
// phone; the first time, phones set to Kiswahili start in Kiswahili.
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'app.language';
export const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'sw', label: 'Kiswahili' },
];

const en = {
  // Common
  'common.retry': 'Try again',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.close': 'Close',
  'common.loading': 'Loading…',
  'common.signOut': 'Sign out',
  'common.signOutConfirm': 'Sign out?',
  'common.error': 'Something went wrong',
  'common.offline': 'You are offline. Showing saved information.',
  'common.yes': 'Yes',
  'common.no': 'No',

  // Tabs (all roles)
  'tab.Home': 'Home',
  'tab.Progress': 'Progress',
  'tab.Assignments': 'Assignments',
  'tab.Fee': 'Fees',
  'tab.Fees': 'Fees',
  'tab.Notifications': 'Notifications',
  'tab.Others': 'More',
  'tab.Classes': 'Classes',
  'tab.Chat': 'Chat',
  'tab.Dashboard': 'Dashboard',
  'tab.Routes': 'Routes',
  'tab.Reports': 'Reports',
  'tab.Analytics': 'Analytics',
  'tab.Staff': 'Staff',
  'tab.Finance': 'Finance',
  'tab.GPS': 'Live map',
  'tab.Import': 'Import',
  'tab.Payments': 'Payments',
  'tab.Timetable': 'Timetable',
  'tab.MyTerm': 'My term',

  // Sign in / sign up
  'auth.signIn': 'Sign In',
  'auth.welcome': 'Welcome back to L-Track',
  'auth.signUp': 'Sign Up',
  'auth.school': 'School',
  'auth.selectSchool': 'Select School',
  'auth.role': 'Select Role',
  'auth.password': 'Password',
  'auth.noAccount': "Don't have an account?",
  'auth.haveAccount': 'Already have an account?',
  'auth.registerSchool': 'Register your school',
  'auth.forgot': 'Forgot password?',
  'auth.role.parent': 'Parent',
  'auth.role.teacher': 'Teacher',
  'auth.role.driver': 'Driver',
  'auth.role.admin': 'Admin',
  'auth.admNo': 'Admission Number',
  'auth.tsc': 'TSC Number',
  'auth.phone': 'Phone Number',
  'auth.adminId': 'Admin ID or email',
  'auth.allRequired': 'All fields are required',
  'auth.invalid': 'Those details did not match an account. Check them and try again.',

  // Parent home
  'home.loadError': "We couldn't load your profile.",
  'home.attendance': 'Attendance',
  'home.average': 'Average score',
  'home.performance': 'Performance',
  'home.details': 'Details',
  'home.chooseAvatar': 'Choose an avatar',

  // Parent fee screen
  'fee.title': 'Fees',
  'fee.balance': 'Balance',
  'fee.thisTerm': 'This term',
  'fee.arrears': 'Arrears from earlier terms',
  'fee.billed': 'Billed',
  'fee.paid': 'Paid',
  'fee.howToPay': 'How to pay',
  'fee.statement': 'Statement by term',
  'fee.cleared': 'Fully paid',
  'fee.copy': 'Copy',
  'fee.copied': 'Copied',
  'fee.summary': 'Fee summary',
  'fee.credit': 'Credit',
  'fee.copyAll': 'Copy all details',
  'fee.noPayments': 'No payments recorded yet.',
  'fee.history': 'Payment history',
  'fee.callOffice': 'Call finance office',
  'fee.emailOffice': 'Email finance office',
  'fee.reference': 'Use the admission number as the account number so the school can match your payment.',
  'pay.button': 'Pay with M-PESA',
  'pay.title': 'Pay fees with M-PESA',
  'pay.phone': 'M-PESA phone number',
  'pay.amount': 'Amount (KES)',
  'pay.send': 'Send payment prompt',
  'pay.hint': 'You will get a prompt on this phone. Enter your M-PESA PIN to pay. The receipt appears here automatically.',
  'pay.waiting': 'Check your phone',
  'pay.waitingBody': 'Enter your M-PESA PIN on {phone} to pay {amount}.',
  'pay.confirming': 'Payment received, confirming with the school…',
  'pay.success': 'Payment received',
  'pay.successBody': 'Receipt {receipt}. M-PESA code {code}.',
  'pay.cancelled': 'You cancelled the payment.',
  'pay.timeout': 'The prompt expired before a PIN was entered.',
  'pay.failed': 'The payment did not go through.',
  'pay.tryAgain': 'Try again',
  'pay.close': 'Close',
  'pay.done': 'Done',
  'pay.badPhone': 'Enter a Safaricom number like 0712 345 678.',
  'pay.badAmount': 'Enter a whole amount of at least KES 1.',

  // Bus tracking (parents)
  'trip.title': 'School bus',
  'trip.noTrip': 'No bus trip is running for your child right now.',
  'trip.busComing': 'The bus is on its way',
  'trip.arrived': 'Arrived at school',
  'trip.droppedOff': 'Dropped off',
  'trip.eta': 'About {min} min away',
  'trip.nextStop': 'Next stop',
  'trip.updated': 'Updated {time}',
  'trip.callDriver': 'Call driver',
  'trip.myBus': 'My bus',
  'trip.ended': 'Live bus location sharing has ended for this trip.',
  'trip.openMap': 'Open map',
  'trip.call': 'Call',
  'trip.contactNote': 'Only contact the driver when the bus is stopped or for urgent matters.',
  'trip.noDriverPhone': "The driver's phone number hasn't been added. Contact the transport office.",
  'trip.myRoutes': 'My bus routes',
  'trip.notAssigned': 'Not assigned',

  // Driver
  'driver.hello': 'Hello, {name}',
  'driver.runningNow': 'Running now',
  'driver.today': 'Today',
  'driver.finished': 'Finished',
  'driver.noTrips': 'No trips scheduled for you today.',
  'driver.noMoreTrips': 'No more trips scheduled today.',
  'driver.start': 'Start trip',
  'driver.depart': 'Depart',
  'driver.end': 'End trip',
  'driver.share': 'Share location',
  'driver.sharing': 'Sharing location · sent {ago}',
  'driver.sharingFailed': 'Sharing location · last send failed',
  'driver.notSharing': 'Location is NOT being shared. Parents cannot see the bus.',
  'driver.stops': 'Stops',
  'driver.learners': 'Learners',
  'driver.nextStop': 'Next stop',
  'driver.endConfirm': 'End this trip?',
  'driver.endConfirmBody': 'Only end the trip when the last stop is done. Location sharing stops.',
  'driver.signOutBody': 'Location sharing stops when you sign out.',
  'driver.tip': 'Keep L-Track open on this screen during trips and the phone charged, with Location on. If you leave the app, parents stop seeing the bus until you come back.',
  'driver.notLinked': 'This account is not linked to a driver. Ask the transport manager to check your phone number.',
  'driver.status.scheduled': 'Scheduled',
  'driver.status.boarding': 'Boarding',
  'driver.status.active': 'En route',
  'driver.status.at_stop': 'At a stop',
  'driver.status.completed': 'Completed',
  'driver.status.cancelled': 'Cancelled',
  'driver.type.morning': 'Morning pickup',
  'driver.type.afternoon': 'Afternoon drop-off',
  'driver.type.special': 'Special trip',

  // Settings
  'settings.title': 'App settings',
  'settings.language': 'Language',
  'settings.dataSaver': 'Data saver',
  'settings.dataSaver.auto': 'On mobile data',
  'settings.dataSaver.on': 'Always',
  'settings.dataSaver.off': 'Off',
  'settings.dataSaver.help': 'Uses less data: reuses recent downloads, refreshes the live bus less often and shrinks photos before upload.',
  'settings.dataSaver.active': 'Data saver is on',
};

const sw = {
  'common.retry': 'Jaribu tena',
  'common.cancel': 'Ghairi',
  'common.save': 'Hifadhi',
  'common.close': 'Funga',
  'common.loading': 'Inapakia…',
  'common.signOut': 'Toka',
  'common.signOutConfirm': 'Ungependa kutoka?',
  'common.error': 'Hitilafu imetokea',
  'common.offline': 'Huna mtandao. Unaona taarifa zilizohifadhiwa.',
  'common.yes': 'Ndiyo',
  'common.no': 'Hapana',

  'tab.Home': 'Nyumbani',
  'tab.Progress': 'Maendeleo',
  'tab.Assignments': 'Kazi',
  'tab.Fee': 'Karo',
  'tab.Fees': 'Karo',
  'tab.Notifications': 'Arifa',
  'tab.Others': 'Zaidi',
  'tab.Classes': 'Madarasa',
  'tab.Chat': 'Gumzo',
  'tab.Dashboard': 'Muhtasari',
  'tab.Routes': 'Njia',
  'tab.Reports': 'Ripoti',
  'tab.Analytics': 'Takwimu',
  'tab.Staff': 'Wafanyakazi',
  'tab.Finance': 'Fedha',
  'tab.GPS': 'Ramani',
  'tab.Import': 'Pakia data',
  'tab.Payments': 'Malipo',
  'tab.Timetable': 'Ratiba',
  'tab.MyTerm': 'Muhula wangu',

  'auth.signIn': 'Ingia',
  'auth.welcome': 'Karibu tena L-Track',
  'auth.signUp': 'Jisajili',
  'auth.school': 'Shule',
  'auth.selectSchool': 'Chagua shule',
  'auth.role': 'Chagua nafasi',
  'auth.password': 'Nenosiri',
  'auth.noAccount': 'Huna akaunti?',
  'auth.haveAccount': 'Una akaunti tayari?',
  'auth.registerSchool': 'Sajili shule yako',
  'auth.forgot': 'Umesahau nenosiri?',
  'auth.role.parent': 'Mzazi',
  'auth.role.teacher': 'Mwalimu',
  'auth.role.driver': 'Dereva',
  'auth.role.admin': 'Msimamizi',
  'auth.admNo': 'Nambari ya usajili',
  'auth.tsc': 'Nambari ya TSC',
  'auth.phone': 'Nambari ya simu',
  'auth.adminId': 'Kitambulisho cha msimamizi au barua pepe',
  'auth.allRequired': 'Jaza sehemu zote',
  'auth.invalid': 'Taarifa hizo hazilingani na akaunti yoyote. Zikague kisha ujaribu tena.',

  'home.loadError': 'Hatukuweza kupakia wasifu wako.',
  'home.attendance': 'Mahudhurio',
  'home.average': 'Wastani wa alama',
  'home.performance': 'Matokeo',
  'home.details': 'Maelezo',
  'home.chooseAvatar': 'Chagua picha',

  'fee.title': 'Karo',
  'fee.balance': 'Salio',
  'fee.thisTerm': 'Muhula huu',
  'fee.arrears': 'Madeni ya mihula iliyopita',
  'fee.billed': 'Inayodaiwa',
  'fee.paid': 'Iliyolipwa',
  'fee.howToPay': 'Jinsi ya kulipa',
  'fee.statement': 'Taarifa kwa kila muhula',
  'fee.cleared': 'Imelipwa yote',
  'fee.copy': 'Nakili',
  'fee.copied': 'Imenakiliwa',
  'fee.summary': 'Muhtasari wa karo',
  'fee.credit': 'Ziada',
  'fee.copyAll': 'Nakili maelezo yote',
  'fee.noPayments': 'Bado hakuna malipo yaliyorekodiwa.',
  'fee.history': 'Historia ya malipo',
  'fee.callOffice': 'Piga simu ofisi ya fedha',
  'fee.emailOffice': 'Tuma barua pepe ofisi ya fedha',
  'fee.reference': 'Tumia nambari ya usajili ya mwanafunzi kama nambari ya akaunti ili shule itambue malipo yako.',
  'pay.button': 'Lipa kwa M-PESA',
  'pay.title': 'Lipa karo kwa M-PESA',
  'pay.phone': 'Nambari ya simu ya M-PESA',
  'pay.amount': 'Kiasi (KES)',
  'pay.send': 'Tuma ombi la malipo',
  'pay.hint': 'Utapokea ombi kwenye simu hii. Weka PIN yako ya M-PESA kulipa. Risiti itaonekana hapa yenyewe.',
  'pay.waiting': 'Angalia simu yako',
  'pay.waitingBody': 'Weka PIN yako ya M-PESA kwenye {phone} kulipa {amount}.',
  'pay.confirming': 'Malipo yamepokelewa, tunathibitisha na shule…',
  'pay.success': 'Malipo yamepokelewa',
  'pay.successBody': 'Risiti {receipt}. Msimbo wa M-PESA {code}.',
  'pay.cancelled': 'Umeghairi malipo.',
  'pay.timeout': 'Ombi limeisha muda kabla ya kuweka PIN.',
  'pay.failed': 'Malipo hayakufaulu.',
  'pay.tryAgain': 'Jaribu tena',
  'pay.close': 'Funga',
  'pay.done': 'Sawa',
  'pay.badPhone': 'Weka nambari ya Safaricom kama 0712 345 678.',
  'pay.badAmount': 'Weka kiasi kamili cha angalau KES 1.',

  'trip.title': 'Basi la shule',
  'trip.noTrip': 'Hakuna safari ya basi inayoendelea kwa mtoto wako sasa hivi.',
  'trip.busComing': 'Basi liko njiani',
  'trip.arrived': 'Amefika shuleni',
  'trip.droppedOff': 'Ameshushwa',
  'trip.eta': 'Takriban dakika {min}',
  'trip.nextStop': 'Kituo kijacho',
  'trip.updated': 'Imesasishwa {time}',
  'trip.callDriver': 'Mpigie dereva',
  'trip.myBus': 'Basi langu',
  'trip.ended': 'Kushiriki mahali pa basi kumekwisha kwa safari hii.',
  'trip.openMap': 'Fungua ramani',
  'trip.call': 'Piga simu',
  'trip.contactNote': 'Wasiliana na dereva tu basi likiwa limesimama au kwa jambo la dharura.',
  'trip.noDriverPhone': 'Nambari ya simu ya dereva haijaongezwa. Wasiliana na ofisi ya usafiri.',
  'trip.myRoutes': 'Njia zangu za basi',
  'trip.notAssigned': 'Haijapangiwa',

  'driver.hello': 'Habari, {name}',
  'driver.runningNow': 'Inaendelea sasa',
  'driver.today': 'Leo',
  'driver.finished': 'Zilizokamilika',
  'driver.noTrips': 'Huna safari zilizopangwa leo.',
  'driver.noMoreTrips': 'Hakuna safari nyingine leo.',
  'driver.start': 'Anza safari',
  'driver.depart': 'Ondoka',
  'driver.end': 'Maliza safari',
  'driver.share': 'Shiriki mahali',
  'driver.sharing': 'Unashiriki mahali · imetumwa {ago}',
  'driver.sharingFailed': 'Unashiriki mahali · utumaji wa mwisho umeshindikana',
  'driver.notSharing': 'Mahali HAPASHIRIKIWI. Wazazi hawawezi kuona basi.',
  'driver.stops': 'Vituo',
  'driver.learners': 'Wanafunzi',
  'driver.nextStop': 'Kituo kijacho',
  'driver.endConfirm': 'Maliza safari hii?',
  'driver.endConfirmBody': 'Maliza safari tu baada ya kituo cha mwisho. Kushiriki mahali kutasimama.',
  'driver.signOutBody': 'Kushiriki mahali kutasimama ukitoka.',
  'driver.tip': 'Acha L-Track ikiwa wazi kwenye skrini hii wakati wa safari, simu ikiwa na chaji na Location imewashwa. Ukitoka kwenye programu, wazazi hawataona basi hadi urudi.',
  'driver.notLinked': 'Akaunti hii haijaunganishwa na dereva. Muulize msimamizi wa usafiri akague nambari yako ya simu.',
  'driver.status.scheduled': 'Imepangwa',
  'driver.status.boarding': 'Wanapanda',
  'driver.status.active': 'Njiani',
  'driver.status.at_stop': 'Kituoni',
  'driver.status.completed': 'Imekamilika',
  'driver.status.cancelled': 'Imeghairiwa',
  'driver.type.morning': 'Kuchukua asubuhi',
  'driver.type.afternoon': 'Kushusha mchana',
  'driver.type.special': 'Safari maalum',

  'settings.title': 'Mipangilio ya programu',
  'settings.language': 'Lugha',
  'settings.dataSaver': 'Okoa data',
  'settings.dataSaver.auto': 'Kwenye data ya simu',
  'settings.dataSaver.on': 'Kila wakati',
  'settings.dataSaver.off': 'Imezimwa',
  'settings.dataSaver.help': 'Hutumia data kidogo: hutumia tena vilivyopakuliwa hivi karibuni, husasisha basi mara chache na hupunguza ukubwa wa picha kabla ya kupakia.',
  'settings.dataSaver.active': 'Okoa data imewashwa',
};

const DICTS = { en, sw };

const deviceLang = () => {
  try {
    const loc = Intl.DateTimeFormat().resolvedOptions().locale || '';
    return /^sw/i.test(loc) ? 'sw' : 'en';
  } catch {
    return 'en';
  }
};

let lang = deviceLang();
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const getLang = () => lang;

export function t(key, vars, fallback) {
  let s = DICTS[lang]?.[key] ?? en[key] ?? fallback ?? key;
  if (vars) Object.entries(vars).forEach(([k, v]) => { s = s.split(`{${k}}`).join(String(v ?? '')); });
  return s;
}

export async function setLanguage(next) {
  if (!DICTS[next] || next === lang) return;
  lang = next;
  listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  try { await AsyncStorage.setItem(KEY, next); } catch { /* ignore */ }
}

export const getLanguage = getLang;

/** Hook: returns t and re-renders the component when the language changes. */
export function useT() {
  useSyncExternalStore(subscribe, getLang, getLang);
  return t;
}

export function useLanguage() {
  const current = useSyncExternalStore(subscribe, getLang, getLang);
  return { language: current, setLanguage };
}

(async () => {
  try {
    const saved = await AsyncStorage.getItem(KEY);
    if (saved && DICTS[saved] && saved !== lang) {
      lang = saved;
      listeners.forEach((fn) => fn());
    }
  } catch { /* keep default */ }
})();
