// Lesson reminders: weekly local notifications a few minutes before each lesson
// on the teacher's timetable.
//
// Only notifications whose identifier starts with REMINDER_PREFIX are touched, so
// other scheduled notifications (assignment reminders, etc.) are left alone.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

export const REMINDER_LEAD_MINUTES = 5;
const REMINDER_PREFIX = 'lesson-reminder:';
const CHANNEL_ID = 'lesson-reminders';
const MINUTES_PER_WEEK = 7 * 24 * 60;
// iOS keeps at most 64 pending local notifications per app.
const MAX_SCHEDULED = 60;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Bell schedule: period number -> start/end (HH:MM, device local time).
const PERIOD_TIMES = {
  1: { start: '08:00', end: '08:40' },
  2: { start: '08:45', end: '09:25' },
  3: { start: '09:30', end: '10:10' },
  4: { start: '10:30', end: '11:10' },
  5: { start: '11:15', end: '11:55' },
  6: { start: '12:00', end: '12:40' },
  7: { start: '14:00', end: '14:40' },
  8: { start: '14:45', end: '15:25' },
};

/** Start/end for a period, or null when the period has no bell time. */
export function getPeriodTime(period) {
  return PERIOD_TIMES[Number(period)] || null;
}

/** Day name for a Date, e.g. "Monday". */
export function dayName(date = new Date()) {
  return WEEKDAYS[date.getDay()];
}

export function isBreak(subject) {
  return !subject || /break|lunch|games|assembly/i.test(subject);
}

/**
 * Weekly trigger time `leadMinutes` before the lesson, wrapping across midnight
 * and across the week (a 00:03 Monday lesson is reminded on Sunday 23:58).
 * Returns null for an unknown day or malformed time.
 */
export function reminderSlot(day, startTime, leadMinutes = REMINDER_LEAD_MINUTES) {
  const dayIdx = WEEKDAYS.findIndex(d => d.toLowerCase() === String(day || '').trim().toLowerCase());
  const match = /^(\d{1,2}):(\d{2})/.exec(String(startTime || ''));
  if (dayIdx < 0 || !match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;

  const total = (dayIdx * 1440 + hours * 60 + minutes - leadMinutes + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
  return {
    weekday: Math.floor(total / 1440) + 1, // expo: 1 = Sunday … 7 = Saturday
    hour: Math.floor((total % 1440) / 60),
    minute: total % 60,
  };
}

let handlerInstalled = false;

/** Show reminders while the app is in the foreground and set up the Android channel. */
export async function initLessonReminders() {
  if (Platform.OS === 'web') return;
  if (!handlerInstalled) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    handlerInstalled = true;
  }
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Lesson reminders',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
    });
  }
}

/** Ask for permission when needed; returns true when notifications may be shown. */
export async function ensureNotificationPermission() {
  if (Platform.OS === 'web') return false;
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || current.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) {
    return true;
  }
  if (!current.canAskAgain) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return !!requested.granted;
}

async function cancelPending() {
  if (Platform.OS === 'web') return;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter(n => n.identifier?.startsWith(REMINDER_PREFIX))
      .map(n => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );
  lastSignature = null;
}

let lastSignature = null;

function buildRequests(lessons) {
  const list = [];
  const seen = new Set();
  let skipped = 0;
  for (const lesson of lessons || []) {
    if (isBreak(lesson.subject)) continue;
    const slot = reminderSlot(lesson.day, lesson.start_time);
    if (!slot) {
      skipped++;
      continue;
    }
    const identifier = `${REMINDER_PREFIX}${slot.weekday}-${slot.hour}-${slot.minute}`;
    if (seen.has(identifier)) continue; // one reminder per time slot (a clash shows once)
    if (list.length >= MAX_SCHEDULED) {
      skipped++;
      continue;
    }
    seen.add(identifier);

    const classPart = lesson.class && lesson.class !== '—' ? ` with ${lesson.class}` : '';
    list.push({
      identifier,
      content: {
        title: `${lesson.subject} at ${lesson.start_time}`,
        body: `Your ${lesson.subject} lesson${classPart} starts in ${REMINDER_LEAD_MINUTES} minutes.`,
        sound: 'default',
        priority: Notifications.AndroidNotificationPriority.HIGH,
        data: { type: 'lesson-reminder', day: lesson.day, start_time: lesson.start_time },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        channelId: CHANNEL_ID,
        ...slot,
      },
    });
  }
  return { list, skipped };
}

// Serialises syncs so two overlapping calls cannot interleave cancel/schedule
// and leave duplicates behind.
let queue = Promise.resolve();

/**
 * Replace the scheduled lesson reminders with one weekly reminder per lesson.
 * `lessons`: [{ day, start_time, subject, class }]. Breaks are skipped.
 * Returns { scheduled, skipped, permission }.
 */
export function syncLessonReminders(lessons) {
  return enqueue(() => doSync(lessons));
}

/** Remove every scheduled lesson reminder (other notifications are kept). */
export function cancelLessonReminders() {
  return enqueue(cancelPending);
}

function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

async function doSync(lessons) {
  if (Platform.OS === 'web') return { scheduled: 0, skipped: 0, permission: false };

  await initLessonReminders();
  const permission = await ensureNotificationPermission();
  if (!permission) {
    await cancelPending();
    return { scheduled: 0, skipped: 0, permission };
  }

  const requests = buildRequests(lessons);
  const skipped = requests.skipped;
  const signature = JSON.stringify(requests.list);

  // Nothing changed and every reminder is still pending: leave them alone.
  const pending = (await Notifications.getAllScheduledNotificationsAsync())
    .filter(n => n.identifier?.startsWith(REMINDER_PREFIX))
    .map(n => n.identifier);
  if (
    signature === lastSignature &&
    pending.length === requests.list.length &&
    requests.list.every(r => pending.includes(r.identifier))
  ) {
    return { scheduled: requests.list.length, skipped, permission, unchanged: true };
  }

  await cancelPending();
  for (const request of requests.list) {
    await Notifications.scheduleNotificationAsync(request);
  }
  lastSignature = signature;
  const scheduled = requests.list.length;
  if (skipped) console.warn(`[lessonReminders] ${skipped} lesson(s) got no reminder (unknown day/time or over the limit).`);
  return { scheduled, skipped, permission };
}
