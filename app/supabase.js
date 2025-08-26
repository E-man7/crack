import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

// Safe storage adapter for web/SSR
const safeStorage = {
  getItem: (key) => {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(key);
  },
  setItem: (key, value) => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(key, value);
  },
  removeItem: (key) => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(key);
  },
};

// Use environment variables for Supabase config
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// Use safeStorage for web, AsyncStorage for native
const storage =
  Platform.OS === 'web'
    ? safeStorage
    : AsyncStorage;

const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  // Add these global options for better storage support
  db: {
    schema: 'public',
  },
  storage: {
    // Optional: You can add custom headers if needed
    headers: {
      'X-Client-Info': 'expo-app',
    }
  }
});

// Storage health check function
const checkStorage = async () => {
  try {
    const { data, error } = await supabase.storage.listBuckets();
    if (error) {
      console.error('Storage connection error:', error);
      return false;
    }
    console.log('Available buckets:', data);
    return true;
  } catch (err) {
    console.error('Storage check failed:', err);
    return false;
  }
};

// Verify storage on startup
checkStorage().then(isReady => {
  console.log('Supabase storage ready:', isReady);
});

export default supabase;

// --- Connectivity test and config logging ---
(async () => {
  try {
    // Test Supabase connectivity
    const { data, error } = await supabase.auth.getUser();
    console.log('User fetch result:', { data, error });
  } catch (networkError) {
    console.error('Network Connection Error:', networkError);
  }
  console.log('Supabase URL:', process.env.EXPO_PUBLIC_SUPABASE_URL);
  console.log('Anon Key exists:', !!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
})();