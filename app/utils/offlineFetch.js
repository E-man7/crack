// Offline fallback for every Supabase read, so screens that load data the
// "old" way (useEffect + supabase.from / rpc) still show something offline.
//
// Successful reads are saved to files on the phone, separately for each
// signed-in account. The saved copy is used when:
//   - the phone is known to be offline,
//   - the request fails (no connection),
//   - the server answers with a 5xx error (Supabase down or overloaded),
//   - the network is too slow: after SLOW_MS the saved copy is shown and the
//     request carries on in the background to refresh it.
// Only reads are cached: table GET/HEAD requests and the read-only RPCs below.
// Writes always go to the network and fail offline as before.
//
// Screens can tell when they are looking at saved data: see subscribeSavedData().
// Native only; on web requests pass straight through.
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { isDataSaverActive } from '../../utils/dataSaver';

const ENABLED = Platform.OS !== 'web';
const DIR = `${FileSystem.documentDirectory}offline-api-cache/`;
const MAX_ENTRIES = 500;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;   // all saved responses together
const MAX_BODY_CHARS = 3 * 1024 * 1024;     // one response
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // saved copies older than this are never shown
const SLOW_MS = 8000;                       // show the saved copy if the network takes longer

// POST /rpc/<name> calls that only read data. Left out on purpose:
// - live tracking (an old bus position must never look current),
// - health, payroll and discipline records (too sensitive to keep on the phone),
// - sign-in / sign-up helpers and public links (must always be checked live),
// - anything that writes.
// Add new read-only RPCs here so their screens work offline.
const CACHEABLE_RPCS = new Set([
  'current_school_id', 'my_transport_overview', 'staff_tools', 'finance_permissions', 'my_admin', 'my_campuses',
  'school_setup_status', 'school_subjects', 'group_overview',
  // finance
  'banking_overview', 'budget_vs_actual', 'bursar_dashboard', 'cash_day_summary', 'cashbook', 'debt_aging', 'defaulters',
  'fee_structure_summary', 'finance_report', 'invoice_details', 'petty_cash_summary', 'receipt_details', 'sponsors_overview',
  'student_statement', 'supplier_overview', 'statement_import_details',
  'student_fee_breakdown', 'student_family', 'my_children',
  'fee_payment_options', 'doc_branding', 'my_group', 'group_report', 'group_transfers_list',
  // school operations
  'attendance_alert_summary', 'boarding_dashboard', 'my_boarding', 'rollcall_sheet', 'unassigned_boarders', 'director_brief',
  'early_warnings', 'exam_analysis', 'exam_entry_sheet', 'exam_progress', 'my_exam_results', 'cover_day', 'cover_plan',
  'my_cover', 'my_teaching', 'form_list', 'form_status', 'my_forms', 'preview_audience',
  // library, stores, admissions
  'book_copies', 'borrower_loans', 'library_catalogue', 'library_dashboard', 'stores_dashboard', 'stores_report',
  'admission_board',
  // transport (lists, not live positions)
  'child_trip_history', 'my_driver', 'my_driver_trips', 'my_register_trips', 'trip_manifest',
]);

// Data saver: reuse a saved read this young instead of downloading it again,
// unless something was written since (so people always see their own edits).
const DATA_SAVER_FRESH_MS = 3 * 60 * 1000;
let lastWriteAt = 0;

// Bumped on clear, so a save that started before sign-out can't write afterwards.
let generation = 0;
let dirReady = null;
let savesSincePrune = 0;
let prunedOnce = false;

const ensureDir = () => {
  dirReady ??= FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => {});
  return dirReady;
};

// ── "Showing saved data" signal ─────────────────────────────────────────────
// Set when a saved copy is served while the network was tried (slow, failing
// or down) or the phone is offline; cleared by the next fresh answer.
let savedState = { showing: false, at: null };
const savedListeners = new Set();
function setSaved(showing, at = null) {
  if (savedState.showing === showing && (!showing || savedState.at === at)) return;
  // Keep the OLDEST time while several saved answers are on screen.
  const keepAt = showing && savedState.showing && savedState.at && at && savedState.at < at ? savedState.at : at;
  savedState = { showing, at: showing ? keepAt : null };
  savedListeners.forEach((l) => l());
}
export const getSavedDataState = () => savedState;
export function subscribeSavedData(listener) {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

// ── Keys ────────────────────────────────────────────────────────────────────
// Two FNV-1a passes -> 16 hex chars; the full key is stored and checked on read.
function hash(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function b64urlDecode(s) {
  const str = s.replace(/-/g, '+').replace(/_/g, '/');
  let out = '';
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < str.length; i++) {
    const v = B64.indexOf(str[i]);
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buf >> bits) & 0xff);
    }
  }
  return out;
}

// Who is asking: the account id inside the access token ("anon" when signed out).
// Many reads return different rows for different people from the same URL
// (row-level security), so saved copies are kept per account.
function accountOf(headers) {
  const auth = headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  try {
    const payload = JSON.parse(b64urlDecode(token.split('.')[1] || ''));
    return payload?.sub || 'anon';
  } catch {
    return 'anon';
  }
}

function cacheKeyFor(url, method, headers, body) {
  if (!url.includes('/rest/v1/')) return null;
  // Accept (.single() vs list) and Prefer (counts) change the response shape.
  const shape = `${accountOf(headers)}|${headers.get('accept') || ''}|${headers.get('prefer') || ''}`;
  if (method === 'GET' || method === 'HEAD') return `${method} ${url} ${shape}`;
  if (method === 'POST') {
    const rpc = /\/rest\/v1\/rpc\/([A-Za-z0-9_]+)/.exec(url)?.[1];
    if (rpc && CACHEABLE_RPCS.has(rpc)) {
      return `POST ${url} ${shape} ${typeof body === 'string' ? body : ''}`;
    }
  }
  return null;
}

const fileFor = (key) => `${DIR}${hash(key)}.json`;

// ── Read / save ─────────────────────────────────────────────────────────────
async function readCached(key, method, maxAgeMs) {
  try {
    const saved = JSON.parse(await FileSystem.readAsStringAsync(fileFor(key)));
    if (saved.key !== key) return null;
    const at = Date.parse(saved.at) || 0;
    if (Date.now() - at > MAX_AGE_MS) {
      FileSystem.deleteAsync(fileFor(key), { idempotent: true }).catch(() => {});
      return null;
    }
    if (maxAgeMs != null && (Date.now() - at > maxAgeMs || at <= lastWriteAt)) return null;
    const noBody = method === 'HEAD' || saved.status === 204;
    return {
      at: saved.at,
      response: new Response(noBody ? null : saved.body, {
        status: saved.status,
        headers: { ...saved.headers, 'x-offline-cache': saved.at },
      }),
    };
  } catch {
    return null; // not cached
  }
}

async function saveCached(key, res, gen, startedAt) {
  try {
    const body = await res.text();
    if (body.length > MAX_BODY_CHARS || gen !== generation) return;
    const headers = {};
    ['content-type', 'content-range'].forEach((h) => {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    });
    await ensureDir();
    if (gen !== generation) return;
    await FileSystem.writeAsStringAsync(
      fileFor(key),
      // Stamped with when the read STARTED, so a write made while it was on its
      // way counts as newer (data saver then won't reuse it).
      JSON.stringify({ key, status: res.status, headers, body, at: new Date(startedAt).toISOString() }),
    );
    if (gen !== generation) {
      // Signed out while writing: don't leave this account's data behind.
      FileSystem.deleteAsync(fileFor(key), { idempotent: true }).catch(() => {});
      return;
    }
    if (!prunedOnce || ++savesSincePrune >= 50 || body.length > 512 * 1024) {
      prunedOnce = true;
      savesSincePrune = 0;
      prune();
    }
  } catch (e) {
    console.warn('Offline cache save failed:', e?.message || e);
  }
}

// Drop expired copies, then the oldest ones until both limits are met.
let pruning = null;
function prune() {
  pruning ??= (async () => {
    try {
      const names = await FileSystem.readDirectoryAsync(DIR);
      const infos = await Promise.all(names.map(async (n) => {
        const i = await FileSystem.getInfoAsync(DIR + n, { size: true }).catch(() => ({}));
        return { n, t: (i.modificationTime || 0) * 1000, size: i.size || 0 };
      }));
      infos.sort((a, b) => b.t - a.t); // newest first
      let total = 0;
      const drop = [];
      infos.forEach((f, idx) => {
        total += f.size;
        if (idx >= MAX_ENTRIES || total > MAX_TOTAL_BYTES || Date.now() - f.t > MAX_AGE_MS) drop.push(f.n);
      });
      await Promise.all(drop.map((n) => FileSystem.deleteAsync(DIR + n, { idempotent: true })));
    } catch {
      // best effort
    } finally {
      pruning = null;
    }
  })();
  return pruning;
}

const isServerDown = (status) => status >= 500 && status !== 501;

/** Wrap fetch for createClient({ global: { fetch } }). */
export function createOfflineFetch(baseFetch = fetch) {
  if (!ENABLED) return baseFetch;
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    const method = (init.method || input?.method || 'GET').toUpperCase();
    const key = cacheKeyFor(url, method, new Headers(init.headers || input?.headers), init.body);
    if (!key) {
      if (method !== 'GET' && method !== 'HEAD' && (url.includes('/rest/v1/') || url.includes('/functions/v1/'))) {
        lastWriteAt = Date.now();
      }
      return baseFetch(input, init);
    }

    // Data saver: a very recent saved copy is as good as a new download.
    if (method === 'GET' && isDataSaverActive()) {
      const fresh = await readCached(key, method, DATA_SAVER_FRESH_MS);
      if (fresh) return fresh.response;
    }

    // Known offline: answer from the phone at once instead of waiting on the network.
    if (!onlineManager.isOnline()) {
      const hit = await readCached(key, method);
      if (hit) { setSaved(true, hit.at); return hit.response; }
    }

    const gen = generation;
    const startedAt = Date.now();
    const network = baseFetch(input, init).then((res) => {
      if (res.ok) saveCached(key, res.clone(), gen, startedAt); // not awaited
      return res;
    });

    // Slow network: show the saved copy after SLOW_MS; the request keeps going
    // and saves its answer for next time.
    let timer;
    const first = await Promise.race([
      network.then(() => 'net', () => 'net'),
      new Promise((r) => { timer = setTimeout(() => r('slow'), SLOW_MS); }),
    ]);
    clearTimeout(timer);
    if (first === 'slow') {
      const hit = await readCached(key, method);
      if (hit) {
        network.catch(() => {}); // finishes in the background
        setSaved(true, hit.at);
        return hit.response;
      }
    }

    let res;
    try {
      res = await network;
    } catch (err) {
      const hit = await readCached(key, method);
      if (hit) { setSaved(true, hit.at); return hit.response; }
      throw err;
    }
    if (isServerDown(res.status)) {
      const hit = await readCached(key, method);
      if (hit) { setSaved(true, hit.at); return hit.response; }
    }
    // A fresh answer reached a screen: the "saved data" note can go. (Not when a
    // slow request finishes in the background, since its screen still shows the saved copy.)
    if (res.ok) setSaved(false);
    return res;
  };
}

/** Delete every saved response (sign-out, account change, campus switch). */
export async function clearOfflineFetchCache() {
  generation++;
  setSaved(false);
  if (!ENABLED) return;
  dirReady = null;
  await FileSystem.deleteAsync(DIR, { idempotent: true }).catch(() => {});
}
