// Offline attendance: saves that can't reach the server are kept on the phone
// and uploaded automatically when the connection is back.
//
// - The queue is per teacher account and is NOT wiped on sign-out (that would
//   lose marked registers); it uploads next time that teacher is signed in
//   and online.
// - Uploads run oldest first, so a correction made offline is applied after
//   the marking it corrects.
// - If a student was marked for the same date/session from another device in
//   the meantime, that record is kept and the queued one is skipped (the
//   (adm_no, date, session) unique index rejects the duplicate).
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { onlineManager } from '@tanstack/react-query';
import supabase from '../app/supabase';
import { fileStorage } from '../app/utils/fileStorage';

const storage = Platform.OS === 'web' ? AsyncStorage : fileStorage;
const keyFor = (uid) => `attendance-outbox:${uid}`;

let cachedUid = null;
let queue = [];          // entries for cachedUid
let loadedFor = null;
let flushing = null;
const listeners = new Set();

const emit = () => listeners.forEach((l) => l(queue.length));

// Absence alerts are queued in the database when attendance is saved; nudge
// the SMS sender so parents get them now rather than at the next daily run.
// Best effort: no SMS provider / no permission just leaves them queued.
const nudgeSms = () => { supabase.functions.invoke('sms-send', { body: {} }).catch(() => {}); };

/** No connection (as opposed to the server refusing the request). */
export function isNetworkError(error) {
  if (!onlineManager.isOnline()) return true;
  if (!error || error.code) return false; // Postgres/PostgREST errors carry a code
  return /network|failed to fetch|fetch failed|timed? ?out|abort/i.test(`${error.message || ''} ${error.details || ''}`);
}

async function currentUid() {
  if (cachedUid) return cachedUid;
  const { data } = await supabase.auth.getUser(); // works offline (see app/supabase.js)
  cachedUid = data?.user?.id ?? null;
  return cachedUid;
}

async function loadQueue() {
  const uid = await currentUid();
  if (!uid) { queue = []; loadedFor = null; emit(); return null; }
  if (loadedFor !== uid) {
    try {
      queue = JSON.parse((await storage.getItem(keyFor(uid))) ?? '[]');
    } catch {
      queue = [];
    }
    loadedFor = uid;
    emit();
  }
  return uid;
}

async function persist(uid) {
  await storage.setItem(keyFor(uid), JSON.stringify(queue));
  emit();
}

/** Number of saves waiting to upload, and a listener for changes. */
export const getPendingCount = () => queue.length;
export function subscribePending(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Queued rows, as the server will hold them once uploaded, for these students
 * on `date` (and `session`, if given). Returns adm_no+session -> row.
 */
export async function pendingRows(admNos, date, session = null) {
  await loadQueue();
  const want = new Set(admNos);
  const out = {};
  const k = (adm, sess) => `${adm}|${sess}`;
  queue.forEach((entry) => {
    entry.inserts.forEach((row) => {
      if (want.has(row.adm_no) && row.date === date && (!session || row.session === session)) {
        out[k(row.adm_no, row.session)] = { ...row, pending: true };
      }
    });
    entry.updates.forEach((u) => {
      if (want.has(u.adm_no) && u.date === date && (!session || u.session === session)) {
        const prev = out[k(u.adm_no, u.session)] || { adm_no: u.adm_no, date: u.date, session: u.session };
        out[k(u.adm_no, u.session)] = { ...prev, ...u.patch, pending: true };
      }
    });
  });
  return Object.values(out);
}

// Send inserts then updates. Returns { done, conflicts } or throws.
// `step.inserts` is emptied as soon as they're in, so a retry doesn't resend them.
async function send(step, { skipConflicts }) {
  let conflicts = 0;
  if (step.inserts.length) {
    const { error } = await supabase.from('attendance').insert(step.inserts);
    if (error?.code === '23505' && skipConflicts) {
      // Some were marked elsewhere meanwhile: insert one by one, keep theirs.
      for (const row of step.inserts) {
        const { error: e } = await supabase.from('attendance').insert(row);
        if (e?.code === '23505') conflicts++;
        else if (e) throw e;
      }
    } else if (error) {
      throw error;
    }
    step.inserts = [];
  }
  while (step.updates.length) {
    const u = step.updates[0];
    const { error } = await supabase
      .from('attendance')
      .update(u.patch)
      .eq('adm_no', u.adm_no)
      .eq('date', u.date)
      .eq('session', u.session);
    if (error) throw error;
    step.updates.shift();
  }
  return { conflicts };
}

/**
 * Save attendance now, or queue it if there's no connection. Server errors
 * (permissions, duplicates from another device) are thrown as before.
 * Resolves { queued: boolean }.
 */
export async function saveAttendance({ inserts, updates, label }) {
  const uid = await loadQueue();
  if (!uid) throw new Error('You are signed out. Please sign in again.');
  const step = { inserts: [...inserts], updates: [...updates] };

  // Earlier saves still waiting: queue behind them to keep the order.
  if (!queue.length && onlineManager.isOnline()) {
    try {
      await send(step, { skipConflicts: false });
      nudgeSms();
      return { queued: false };
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      // fall through: queue whatever didn't go
    }
  }

  queue.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, label, createdAt: new Date().toISOString(), ...step });
  await persist(uid);
  flushAttendanceOutbox(); // in case we're actually online
  return { queued: true };
}

/** Upload everything queued for the signed-in teacher. Safe to call any time. */
export function flushAttendanceOutbox() {
  flushing ??= (async () => {
    try {
      const uid = await loadQueue();
      if (!uid || !queue.length || !onlineManager.isOnline()) return;

      let uploaded = 0;
      let conflicts = 0;
      const failed = [];
      while (queue.length) {
        const entry = queue[0];
        try {
          const res = await send(entry, { skipConflicts: true });
          conflicts += res.conflicts;
          uploaded++;
          queue.shift();
          await persist(uid);
        } catch (error) {
          await persist(uid); // keep partial progress
          if (isNetworkError(error)) break; // try again when back online
          // Refused by the server (e.g. no longer allowed): drop it so it can't
          // block everything behind it, and tell the teacher.
          console.error('Queued attendance rejected:', error);
          failed.push(entry.label || 'attendance');
          queue.shift();
          await persist(uid);
        }
      }

      if (uploaded) {
        nudgeSms();
        Toast.show({
          type: 'success',
          text1: 'Attendance uploaded',
          text2: conflicts
            ? `${uploaded} saved register(s) uploaded. ${conflicts} student(s) were already marked from another device; that record was kept.`
            : `${uploaded} register(s) saved offline are now uploaded.`,
        });
      }
      if (failed.length) {
        Toast.show({
          type: 'error',
          text1: "Some attendance couldn't be uploaded",
          text2: `${failed.join(', ')}: the server refused it. Please mark it again.`,
          visibilityTime: 8000,
        });
      }
    } catch (error) {
      console.warn('Attendance upload failed:', error?.message || error);
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

let started = false;
/** Upload on app start, when the connection returns, and when the app comes to the front. */
export function startAttendanceSync() {
  if (started) return;
  started = true;
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
      cachedUid = null;
      loadedFor = null;
      queue = [];
      emit();
    }
    if (event !== 'SIGNED_OUT') setTimeout(() => flushAttendanceOutbox(), 0);
  });
  onlineManager.subscribe((online) => { if (online) flushAttendanceOutbox(); });
  AppState.addEventListener('change', (s) => { if (s === 'active') flushAttendanceOutbox(); });
}
