// App-wide data cache. Screens load data with useQuery; results are saved to
// the phone (files on phones, localStorage on web) so they still show when
// there is no connection, and refresh when the connection comes back.
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import { Platform } from 'react-native';
import { fileStorage } from './utils/fileStorage';
import { clearOfflineFetchCache } from './utils/offlineFetch';
import { isDataSaverActive, subscribeDataSaver } from '../utils/dataSaver';

const WEEK = 1000 * 60 * 60 * 24 * 7;

// Phones: follow expo-network. Web: React Query already listens to the
// browser's online/offline events, so leave its default alone.
if (Platform.OS !== 'web') {
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((s) => {
      // isInternetReachable can be null while unknown; only treat an explicit false as offline.
      setOnline(!!s.isConnected && s.isInternetReachable !== false);
    });
    return () => sub.remove();
  });
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: WEEK,               // keep unused results this long (must be >= persist maxAge)
      staleTime: 1000 * 60 * 5,   // refetch on screen open only if older than 5 min
      networkMode: 'offlineFirst',
      retry: 2,
    },
  },
});

// Data saver: keep results longer and don't reload a screen just because the
// app came back to the foreground.
const applyDataSaver = () => {
  const saving = isDataSaverActive();
  queryClient.setDefaultOptions({
    queries: {
      ...queryClient.getDefaultOptions().queries,
      staleTime: saving ? 1000 * 60 * 30 : 1000 * 60 * 5,
      refetchOnWindowFocus: !saving,
    },
  });
};
applyDataSaver();
subscribeDataSaver(applyDataSaver);

export const persister = createAsyncStoragePersister({
  // Phones: files, since Android AsyncStorage fails on entries over ~2MB.
  storage: Platform.OS === 'web' ? AsyncStorage : fileStorage,
  key: 'school360-query-cache',
  throttleTime: 2000,
});

export const persistOptions = {
  persister,
  maxAge: WEEK,
  // Bump when the shape of cached data changes, so old saved data is thrown away.
  buster: 'v1',
};

/** Wipe all cached data (memory + phone). Called when a user signs out. */
export async function clearQueryCache() {
  queryClient.cancelQueries();
  queryClient.clear();
  await clearOfflineFetchCache();
  try {
    await persister.removeClient();
  } catch {
    // nothing saved yet
  }
}
