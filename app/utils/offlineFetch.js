// Offline fallback for every Supabase read, so screens that load data the
// "old" way (useEffect + supabase.from) still show something offline.
//
// Successful reads are saved to files on the phone. When the network fails
// (or the phone is known to be offline) the saved response is returned instead.
// Only reads are cached: table GET/HEAD requests and the read-only RPCs below.
// Writes always go to the network and fail offline as before.
//
// Native only; on web requests pass straight through.
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { isDataSaverActive } from '../../utils/dataSaver';

const ENABLED = Platform.OS !== 'web';
const DIR = `${FileSystem.documentDirectory}offline-api-cache/`;
const MAX_ENTRIES = 500;
const MAX_BODY_CHARS = 5 * 1024 * 1024;
// POST /rpc/<name> calls that only read data. Live-tracking RPCs are left out
// on purpose: an old bus position must never look current.
const CACHEABLE_RPCS = new Set(['current_school_id', 'my_transport_overview']);

// Data saver: reuse a saved read this young instead of downloading it again,
// unless something was written since (so people always see their own edits).
const DATA_SAVER_FRESH_MS = 3 * 60 * 1000;
let lastWriteAt = 0;

// Bumped on clear, so a save that started before sign-out can't write afterwards.
let generation = 0;
let dirReady = null;
let savesSincePrune = 0;

const ensureDir = () => {
  dirReady ??= FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => {});
  return dirReady;
};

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

function cacheKeyFor(url, method, headers, body) {
  if (!url.includes('/rest/v1/')) return null;
  // Accept (.single() vs list) and Prefer (counts) change the response shape.
  const shape = `${headers.get('accept') || ''}|${headers.get('prefer') || ''}`;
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

async function readCached(key, method, maxAgeMs) {
  try {
    const saved = JSON.parse(await FileSystem.readAsStringAsync(fileFor(key)));
    if (saved.key !== key) return null;
    if (maxAgeMs != null) {
      const at = Date.parse(saved.at) || 0;
      if (Date.now() - at > maxAgeMs || at <= lastWriteAt) return null;
    }
    const noBody = method === 'HEAD' || saved.status === 204;
    return new Response(noBody ? null : saved.body, {
      status: saved.status,
      headers: { ...saved.headers, 'x-offline-cache': saved.at },
    });
  } catch {
    return null; // not cached
  }
}

async function saveCached(key, res, gen) {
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
      JSON.stringify({ key, status: res.status, headers, body, at: new Date().toISOString() }),
    );
    if (++savesSincePrune >= 50) {
      savesSincePrune = 0;
      prune();
    }
  } catch (e) {
    console.warn('Offline cache save failed:', e?.message || e);
  }
}

// Keep the newest MAX_ENTRIES responses.
async function prune() {
  try {
    const names = await FileSystem.readDirectoryAsync(DIR);
    if (names.length <= MAX_ENTRIES) return;
    const infos = await Promise.all(
      names.map(async (n) => ({ n, t: (await FileSystem.getInfoAsync(DIR + n)).modificationTime || 0 })),
    );
    infos.sort((a, b) => a.t - b.t);
    await Promise.all(
      infos.slice(0, names.length - MAX_ENTRIES).map(({ n }) => FileSystem.deleteAsync(DIR + n, { idempotent: true })),
    );
  } catch {
    // best effort
  }
}

/** Wrap fetch for createClient({ global: { fetch } }). */
export function createOfflineFetch(baseFetch = fetch) {
  if (!ENABLED) return baseFetch;
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    const method = (init.method || input?.method || 'GET').toUpperCase();
    const key = cacheKeyFor(url, method, new Headers(init.headers || input?.headers), init.body);
    if (!key) {
      if (method !== 'GET' && method !== 'HEAD' && url.includes('/rest/v1/')) lastWriteAt = Date.now();
      return baseFetch(input, init);
    }

    // Data saver: a very recent saved copy is as good as a new download.
    if (method === 'GET' && isDataSaverActive()) {
      const fresh = await readCached(key, method, DATA_SAVER_FRESH_MS);
      if (fresh) return fresh;
    }

    // Known offline: answer from the phone at once instead of waiting on the network.
    if (!onlineManager.isOnline()) {
      const hit = await readCached(key, method);
      if (hit) return hit;
    }

    const gen = generation;
    let res;
    try {
      res = await baseFetch(input, init);
    } catch (err) {
      const hit = await readCached(key, method);
      if (hit) return hit;
      throw err;
    }
    if (res.ok) saveCached(key, res.clone(), gen); // not awaited
    return res;
  };
}

/** Delete every saved response (sign-out). */
export async function clearOfflineFetchCache() {
  generation++;
  if (!ENABLED) return;
  dirReady = null;
  await FileSystem.deleteAsync(DIR, { idempotent: true }).catch(() => {});
}
