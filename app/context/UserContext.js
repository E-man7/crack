import React, { createContext, useState, useEffect, useContext } from 'react';
import supabase from '../supabase'; // Ensure Supabase client is imported

const UserContext = createContext();

export const UserProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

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
      if (nextSession?.user) {
        const { data, error } = await supabase
          .from('users')
          .select('*')
          .eq('id', nextSession.user.id)
          .maybeSingle();
        if (error) console.error('Error fetching user profile:', error);
        profile = data ?? null;
      }

      if (!mounted || request !== latest) return;
      setUser(profile);
      setLoading(false);
    };

    // supabase-js v2 emits INITIAL_SESSION on subscribe, so this one listener
    // covers app start as well as later sign-ins/outs. The fetch is deferred
    // because awaiting Supabase calls inside the callback can deadlock the
    // auth client.
    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'TOKEN_REFRESHED') {
        setSession(nextSession); // same user, no need to refetch the profile
        return;
      }
      setTimeout(() => loadProfile(nextSession), 0);
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const value = {
    user,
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
