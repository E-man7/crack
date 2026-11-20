// Key/value storage in files (AsyncStorage-compatible API). Used for caches
// that can grow past Android AsyncStorage's ~2MB-per-entry limit.
import * as FileSystem from 'expo-file-system/legacy';

const DIR = `${FileSystem.documentDirectory}kv-store/`;
let dirReady = null;

const ensureDir = () => {
  dirReady ??= FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => {});
  return dirReady;
};

const pathFor = (key) => `${DIR}${encodeURIComponent(key)}.json`;

export const fileStorage = {
  async getItem(key) {
    try {
      return await FileSystem.readAsStringAsync(pathFor(key));
    } catch {
      return null; // missing
    }
  },
  async setItem(key, value) {
    await ensureDir();
    await FileSystem.writeAsStringAsync(pathFor(key), value);
  },
  async removeItem(key) {
    await FileSystem.deleteAsync(pathFor(key), { idempotent: true });
  },
};
