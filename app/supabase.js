import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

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
});

export default supabase;