// Shared helpers for the teacher Classes tab and the Mark Attendance form.
import { Alert, Platform } from 'react-native';

// ---- Dates ------------------------------------------------------------------
// Dates are local calendar days ("YYYY-MM-DD"). new Date('2026-11-20') is
// midnight UTC (03:00 in Kenya) and toISOString() converts back to UTC, so
// neither is used for day logic.
const pad2 = (n) => String(n).padStart(2, '0');
export const toLocalDateStr = (date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
export const dayStr = (value) => String(value || '').slice(0, 10);
export const parseLocalDate = (value) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
};
export const formatDay = (value) => parseLocalDate(value).toLocaleDateString();
export const formatShortDay = (date) =>
  date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
export const formatTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
export const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
export const isWithinTerm = (date, term) => {
  const d = toLocalDateStr(date);
  return d >= dayStr(term.opening_date) && d <= dayStr(term.closing_date);
};
/** The school term containing `date`, or null. */
export const termForDate = (date, terms) => (terms || []).find(t => isWithinTerm(date, t)) || null;

/** Morning before noon, Afternoon after. */
export const defaultSession = (now = new Date()) => (now.getHours() < 12 ? 'Morning' : 'Afternoon');

// Start/end day for the attendance history filter.
export const attendanceRange = (filter, term) => {
  const today = startOfToday();
  const mondayOffset = (today.getDay() + 6) % 7; // days since Monday
  switch (filter) {
    case 'thisWeek': {
      const start = new Date(today);
      start.setDate(today.getDate() - mondayOffset);
      return { start, end: today };
    }
    case 'lastWeek': {
      const start = new Date(today);
      start.setDate(today.getDate() - mondayOffset - 7);
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      return { start, end };
    }
    case 'month': {
      const start = new Date(today);
      start.setMonth(today.getMonth() - 1);
      return { start, end: today };
    }
    case 'term':
      if (term) return { start: parseLocalDate(term.opening_date), end: parseLocalDate(term.closing_date) };
      return { start: today, end: today };
    default:
      return { start: today, end: today };
  }
};

// "Term 2", "term 2 2026", "TERM 2" -> "Term 2" (grades/reports use this label).
export const termLabel = (termName) => {
  const m = /term\s*(\d)/i.exec(String(termName || ''));
  return m ? `Term ${m[1]}` : null;
};
/** "Term 2" -> "Term 1"; null for Term 1 (grades carry no year to compare against). */
export const previousTermLabel = (label) => {
  const m = /Term (\d)/.exec(label || '');
  return m && Number(m[1]) > 1 ? `Term ${Number(m[1]) - 1}` : null;
};

// ---- Attendance statuses ----------------------------------------------------
export const STATUS_ORDER = ['present', 'absent', 'late', 'excused'];
export const ATTENDED_STATUSES = ['present', 'late'];
export const STATUS_META = {
  present: { label: 'Present', icon: 'check-circle', color: '#2E7D32' },
  absent: { label: 'Absent', icon: 'cancel', color: '#D32F2F' },
  late: { label: 'Late', icon: 'schedule', color: '#E68A00' },
  excused: { label: 'Excused', icon: 'info', color: '#7B1FA2' },
};
export const nextStatus = (status) =>
  STATUS_ORDER[(STATUS_ORDER.indexOf(status) + 1) % STATUS_ORDER.length];
// For a day with several sessions, show the most serious status.
const SEVERITY = { absent: 3, excused: 2, late: 1, present: 0 };
export const worstStatus = (statuses) =>
  statuses.reduce((worst, s) => (worst == null || (SEVERITY[s] ?? -1) > (SEVERITY[worst] ?? -1) ? s : worst), null);

export const REASON_PRESETS = ['Sick', 'Family', 'Travel', 'Unknown'];

// ---- Grades -----------------------------------------------------------------
const GRADE_SCALE = ['E', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A'];
export const gradeRank = (grade) => GRADE_SCALE.indexOf(String(grade || '').trim().toUpperCase());
export const gradeColor = (grade) => {
  const r = gradeRank(grade);
  if (r >= 10) return '#2E7D32';
  if (r >= 7) return '#7CB342';
  if (r >= 4) return '#F9A825';
  if (r >= 0) return '#D32F2F';
  return '#607D8B';
};
/** First numeric score-like column on a grade row, if the table has one. */
export const gradeScore = (row) => {
  for (const key of ['score', 'marks', 'percentage', 'mark']) {
    const n = Number(row?.[key]);
    if (row?.[key] != null && !Number.isNaN(n)) return n;
  }
  return null;
};

// ---- Text -------------------------------------------------------------------
export const matchesSearch = (student, query) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return String(student.name ?? '').toLowerCase().includes(q) ||
    String(student.adm_no ?? '').toLowerCase().includes(q);
};
export const byName = (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''));
export const initials = (name) =>
  String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?';
const AVATAR_COLORS = ['#0984e3', '#00897B', '#6D4C41', '#5E35B1', '#C2185B', '#EF6C00', '#2E7D32', '#455A64'];
export const avatarColor = (key) => {
  let h = 0;
  for (const ch of String(key || '')) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
};
/** "4A" -> "Grade 4A", but "Grade 4A" / "Form 2" / "PP1" stay as they are. */
export const classLabel = (name) =>
  /^(grade|form|class|pp|std|year)/i.test(String(name || '').trim()) ? String(name) : `Grade ${name}`;

// Kenyan numbers: 07xx/01xx -> 2547xx/2541xx for WhatsApp links.
export const toWhatsAppNumber = (phone) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '254' + digits.slice(1);
  return digits;
};
export const formatMoney = (value) => `KES ${Number(value || 0).toLocaleString()}`;
export const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// ---- Dialogs that also work on web (Alert.alert is a no-op in react-native-web)
export const notify = (title, message) => {
  if (Platform.OS === 'web') window.alert(message ? `${title}\n\n${message}` : title);
  else Alert.alert(title, message);
};
export const confirmAsync = (title, message, confirmText = 'OK', destructive = false) => {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise(resolve => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmText, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
};

// ---- Theme ------------------------------------------------------------------
export const palette = (dark) => ({
  screen: dark ? '#181A20' : '#49AAAE',
  card: dark ? '#23262F' : '#FFFFFF',
  cardAlt: dark ? '#2C303A' : '#F4F6FA',
  text: dark ? '#F5F6FA' : '#212529',
  muted: dark ? '#A0A4AE' : '#6C757D',
  border: dark ? '#3A3F4B' : '#E3E7EC',
  primary: '#0984e3',
  primarySoft: dark ? '#1B3A57' : '#E0F2FE',
  danger: '#D32F2F',
  dangerSoft: dark ? '#4A1F1F' : '#FDECEA',
  skeleton: dark ? '#2F333D' : '#E9EDF2',
  onPrimary: '#FFFFFF',
});
