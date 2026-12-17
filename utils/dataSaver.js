// Data saver: use less mobile data on expensive bundles and slow phones.
//
// Modes (saved on the phone):
//   'auto'  on while the phone is on mobile data, off on Wi-Fi (default)
//   'on'    always
//   'off'   never
//
// While active:
//   - recent saved answers (< 3 min old) are reused instead of downloading the
//     same list again (app/utils/offlineFetch.js); any change you make clears
//     this, so you always see your own edits
//   - screens don't reload just because you switched back to the app
//   - live bus positions refresh less often (still live, just slower)
//   - photos are shrunk more before uploading
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';

const KEY = 'dataSaver.mode';
const MODES = ['auto', 'on', 'off'];

let mode = 'auto';
let onCellular = false;
const listeners = new Set();

const emit = () => listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });

export const isDataSaverActive = () => mode === 'on' || (mode === 'auto' && onCellular);
export const getDataSaverMode = () => mode;

export function subscribeDataSaver(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function setDataSaverMode(next) {
  if (!MODES.includes(next)) return;
  mode = next;
  emit();
  try { await AsyncStorage.setItem(KEY, next); } catch { /* ignore */ }
}

/** Polling interval to use for live screens: slower while saving data. */
export const pollInterval = (baseMs) => (isDataSaverActive() ? baseMs * 3 : baseMs);

/** React hook: { mode, active, setMode }. */
export function useDataSaver() {
  const active = useSyncExternalStore(subscribeDataSaver, isDataSaverActive, isDataSaverActive);
  const m = useSyncExternalStore(subscribeDataSaver, getDataSaverMode, getDataSaverMode);
  return { mode: m, active, setMode: setDataSaverMode };
}

// Load the saved mode and follow the network type.
(async () => {
  try {
    const saved = await AsyncStorage.getItem(KEY);
    if (MODES.includes(saved)) mode = saved;
  } catch { /* default */ }
  if (Platform.OS !== 'web') {
    try {
      const s = await Network.getNetworkStateAsync();
      onCellular = s.type === Network.NetworkStateType.CELLULAR;
    } catch { /* unknown → treat as Wi-Fi */ }
    Network.addNetworkStateListener((s) => {
      const next = s.type === Network.NetworkStateType.CELLULAR;
      if (next !== onCellular) { onCellular = next; emit(); }
    });
  } else if (typeof navigator !== 'undefined' && navigator.connection) {
    // Chrome / Android browsers: honour the browser's own "Lite mode" / Save-Data.
    const conn = navigator.connection;
    const update = () => { onCellular = !!conn.saveData || conn.type === 'cellular'; emit(); };
    update();
    conn.addEventListener?.('change', update);
  }
  emit();
})();
