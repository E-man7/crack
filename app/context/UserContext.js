import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import supabase from '../supabase'; // Ensure Supabase client is imported
import { clearQueryCache } from '../queryClient';

const UserContext = createContext();

// The session Supabase saved on the phone, read directly (see INITIAL_SESSION below).
const readStoredSession = async () => {
  try {
    const raw = await AsyncStorage.getItem(supabase.auth.storageKey);
    const s = raw ? JSON.parse(raw) : null;
    return s?.user?.id && s?.refresh_token ? s : null;
  } catch {
    return null;
  }
};

// Last loaded profile, used when the app starts without a connection.
const PROFILE_KEY = 'school360-profile';
// Account that last used the app on this phone.
const LAST_UID_KEY = 'school360-last-uid';

const saveProfile = (profile) =>
  AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(profile)).catch(() => {});

const readSavedProfile = async (uid) => {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(PROFILE_KEY)) ?? 'null');
    return saved?.id === uid ? saved : null; // never hand one account another's profile
  } catch {
    return null;
  }
};

export const UserProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  // Signed in, but the school has not let this account in yet (no profile row).
  const [missingFor, setMissingFor] = useState(null);
  const loadRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    // Each auth change bumps this; a profile fetch that finishes after a newer
    // change started is dropped, so a slow fetch for the previous account
    // can't overwrite the current one.
    let latest = 0;

    const loadProfile = async (nextSession) => {
      const request = ++latest;
      setSession(nextSession);

      let profile = null;
      let missing = null;
      if (nextSession?.user) {
        const uid = nextSession.user.id;
        // A different account on this phone than last time (e.g. the previous
        // person never signed out): wipe everything saved for the old one first.
        const lastUid = await AsyncStorage.getItem(LAST_UID_KEY).catch(() => null);
        if (lastUid && lastUid !== uid) await clearQueryCache();
        if (lastUid !== uid) AsyncStorage.setItem(LAST_UID_KEY, uid).catch(() => {});
        if (request !== latest) return;
        const { data, error } = await supabase
          .from('users')
          .select('*')
          .eq('id', uid)
          .maybeSingle();
        if (error) {
          // Usually no connection: fall back to the profile saved last time,
          // so the app can still open on the user's home screen offline.
          console.warn('Profile fetch failed, using saved copy:', error.message);
          profile = await readSavedProfile(uid);
        } else {
          profile = data ?? null;
          if (profile) saveProfile(profile); else missing = uid;
        }
      }

      if (!mounted || request !== latest) return;
      setUser(profile);
      setMissingFor(missing);
      setLoading(false);
    };
    loadRef.current = loadProfile;

    // supabase-js v2 emits INITIAL_SESSION on subscribe, so this one listener
    // covers app start as well as later sign-ins/outs. The fetch is deferred
    // because awaiting Supabase calls inside the callback can deadlock the
    // auth client.
    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'TOKEN_REFRESHED') {
        setSession(nextSession); // same user, no need to refetch the profile
        return;
      }
      if (event === 'SIGNED_OUT') {
        // Covers every sign-out button: don't leave this user's data on the phone.
        clearQueryCache();
        AsyncStorage.removeItem(PROFILE_KEY).catch(() => {});
      }
      if (event === 'INITIAL_SESSION' && !nextSession) {
        // Opened offline with an expired token: Supabase couldn't refresh it and
        // reports no session, but keeps the saved one (it only deletes it when the
        // server rejects it). Use that so cached screens open; Supabase refreshes
        // it automatically once the connection is back.
        setTimeout(async () => {
          const saved = await readStoredSession();
          loadProfile(saved);
        }, 0);
        return;
      }
      setTimeout(() => loadProfile(nextSession), 0);
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  /** Read the profile again (the school may have approved the account). */
  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (data?.session) await loadRef.current?.(data.session);
  }, []);

  const value = {
    user,
    waiting: !!session && missingFor === session.user.id,
    refreshProfile,
    setUser,
    session,
    loading,
  };

  return (
    <UserContext.Provider value={value}>
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
};
