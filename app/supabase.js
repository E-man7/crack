import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { createOfflineFetch } from './utils/offlineFetch';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase URL or anon key in environment.');
}

const storage = Platform.OS === 'web'
  ? {
      getItem:    (key) => typeof window !== 'undefined' ? window.localStorage.getItem(key) : null,
      setItem:    (key, value) => { if (typeof window !== 'undefined') window.localStorage.setItem(key, value); },
      removeItem: (key) => { if (typeof window !== 'undefined') window.localStorage.removeItem(key); },
    }
  : AsyncStorage;

const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage,
    autoRefreshToken:   true,
    persistSession:     true,
    detectSessionInUrl: false,
  },
  // Saves reads on the phone and answers from them when offline (app/utils/offlineFetch.js).
  global: { fetch: createOfflineFetch((...args) => fetch(...args)) },
});

// getUser() asks the server, so it fails offline and screens that start with it
// load nothing. Offline, answer with the user saved with the session instead.
// (Only network failures; a rejected or missing session still returns its error.)
const getUserOnline = supabase.auth.getUser.bind(supabase.auth);
supabase.auth.getUser = async (jwt) => {
  const res = await getUserOnline(jwt);
  if (jwt || !res.error || !isAuthRetryableFetchError(res.error)) return res;
  try {
    const raw = await storage.getItem(supabase.auth.storageKey);
    const saved = raw ? JSON.parse(raw) : null;
    if (saved?.user?.id) return { data: { user: saved.user }, error: null };
  } catch {
    // fall through
  }
  return res;
};

export default supabase;