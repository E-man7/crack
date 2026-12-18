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
//   (adm_no, date, session) unique index rejects the duplicate). A queued
//   correction is also skipped when the server's record changed after the
//   teacher last saw it, or when the marking it corrects was skipped.
// - Each account has its own queue. Uploads stop if a different account signs
//   in, so one teacher's registers are never sent with another's login.
// - A save that gets no answer in SEND_TIMEOUT_MS is treated as offline and queued.
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { onlineManager } from '@tanstack/react-query';
import supabase from '../app/supabase';
import { fileStorage } from '../app/utils/fileStorage';

const storage = Platform.OS === 'web' ? AsyncStorage : fileStorage;
const keyFor = (uid) => `attendance-outbox:${uid}`;

const SEND_TIMEOUT_MS = 15000;

let cachedUid = null;
const queues = new Map(); // uid -> entries (loaded from storage on first use)
let flushing = null;
const listeners = new Set();

const queueOf = (uid) => (uid && queues.get(uid)) || [];
const emit = () => { const n = queueOf(cachedUid).length; listeners.forEach((l) => l(n)); };
const rowKey = (adm, date, session) => `${adm}|${date}|${session}`;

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

// The account signed in on this phone right now (read locally, works offline).
async function sessionUid() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.id ?? null;
}

async function currentUid() {
  if (cachedUid) return cachedUid;
  cachedUid = await sessionUid();
  return cachedUid;
}

async function loadQueue() {
  const uid = await currentUid();
  if (!uid) { emit(); return null; }
  if (!queues.has(uid)) {
    let saved = [];
    try {
      saved = JSON.parse((await storage.getItem(keyFor(uid))) ?? '[]');
    } catch {
      saved = [];
    }
    if (!queues.has(uid)) queues.set(uid, Array.isArray(saved) ? saved : []);
    emit();
  }
  return uid;
}

async function persist(uid) {
  await storage.setItem(keyFor(uid), JSON.stringify(queueOf(uid)));
  emit();
}

/** Number of saves waiting to upload, and a listener for changes. */
export const getPendingCount = () => queueOf(cachedUid).length;
export function subscribePending(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Queued rows, as the server will hold them once uploaded, for these students
 * on `date` (and `session`, if given). Returns adm_no+session -> row.
 */
export async function pendingRows(admNos, date, session = null) {
  const queue = queueOf(await loadQueue());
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

// Runs one request with a time limit; no answer counts as a network error.
async function timed(build) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await build().abortSignal(ctl.signal);
    if (res.error && ctl.signal.aborted) {
      return { ...res, error: { message: 'Request timed out (abort)', details: '' } };
    }
    return res;
  } catch (error) {
    if (ctl.signal.aborted) return { error: { message: 'Request timed out (abort)', details: '' } };
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Send inserts then updates. Returns { conflicts } or throws.
// `step.inserts` is emptied as soon as they're in, so a retry doesn't resend them.
// queued = uploading saved-offline work: keep other devices' records instead of
// overwriting them. `blocked` collects students whose record was kept.
async function send(step, { queued, blocked = new Set() }) {
  let conflicts = 0;
  if (step.inserts.length) {
    const { error } = await timed(() => supabase.from('attendance').insert(step.inserts));
    if (error?.code === '23505' && queued) {
      // Some were marked elsewhere meanwhile: insert one by one, keep theirs.
      for (const row of step.inserts) {
        const { error: e } = await timed(() => supabase.from('attendance').insert(row));
        if (e?.code === '23505') { conflicts++; blocked.add(rowKey(row.adm_no, row.date, row.session)); }
        else if (e) throw e;
      }
    } else if (error) {
      throw error;
    }
    step.inserts = [];
  }
  while (step.updates.length) {
    const u = step.updates[0];
    const k = rowKey(u.adm_no, u.date, u.session);
    if (queued && blocked.has(k)) {
      // The marking this corrects was skipped; the other device's record stays.
      conflicts++;
      step.updates.shift();
      continue;
    }
    const check = queued && u.expect !== undefined;
    const { data, error } = await timed(() => {
      let q = supabase.from('attendance').update(u.patch)
        .eq('adm_no', u.adm_no).eq('date', u.date).eq('session', u.session);
      // Only if the record is still the one the teacher corrected.
      if (check) q = u.expect == null ? q.is('modified_at', null) : q.eq('modified_at', u.expect);
      return check ? q.select('adm_no') : q;
    });
    if (error) throw error;
    if (check && !(data || []).length) { conflicts++; blocked.add(k); }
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
  const queue = queueOf(uid);
  const step = { inserts: [...inserts], updates: [...updates] };

  // Earlier saves still waiting: queue behind them to keep the order.
  if (!queue.length && onlineManager.isOnline()) {
    try {
      await send(step, { queued: false });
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
    let uid = null;
    try {
      uid = await loadQueue();
      const queue = queueOf(uid);
      if (!uid || !queue.length || !onlineManager.isOnline()) return;

      let uploaded = 0;
      let conflicts = 0;
      const failed = [];
      const blocked = new Set();
      while (queue.length) {
        // Someone else signed in meanwhile: stop; this queue waits for its owner.
        if ((await sessionUid()) !== uid) break;
        const entry = queue[0];
        try {
          const res = await send(entry, { queued: true, blocked });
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
            ? `${uploaded} saved register(s) uploaded. ${conflicts} student(s) were marked or changed from another device meanwhile; that record was kept.`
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
    // A different account signed in while this ran: upload theirs now.
    if (uid && (await sessionUid().catch(() => uid)) !== uid) {
      cachedUid = null;
      setTimeout(() => flushAttendanceOutbox(), 0);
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
      // Queues stay in memory per account; only "who is signed in" changes.
      cachedUid = null;
      emit();
    }
    if (event !== 'SIGNED_OUT') setTimeout(() => flushAttendanceOutbox(), 0);
  });
  onlineManager.subscribe((online) => { if (online) flushAttendanceOutbox(); });
  AppState.addEventListener('change', (s) => { if (s === 'active') flushAttendanceOutbox(); });
}
