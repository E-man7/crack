import React, { createContext, useContext, useState, useEffect } from 'react';
import supabase from './supabase';

const ThemeContext = createContext();

export const ThemeProvider = ({ children, userId }) => {
  const [isDarkMode, setIsDarkMode] = useState(false);

  // Load preference from Supabase
  useEffect(() => {
    if (!userId) return;
    const fetchPreference = async () => {
      const { data, error } = await supabase
        .from('user_preferences')
        .select('dark_mode')
        .eq('user_id', userId)
        .single();
      if (!error) setIsDarkMode(data?.dark_mode ?? false);
    };
    fetchPreference();
  }, [userId]);

  // Save preference to Supabase
  const toggleDarkMode = async () => {
    const newMode = !isDarkMode;
    setIsDarkMode(newMode);
    if (userId) {
      await supabase
        .from('user_preferences')
        .upsert({
          user_id: userId,
          dark_mode: newMode,
          updated_at: new Date().toISOString(),
        });
    }
  };

  return (
    <ThemeContext.Provider value={{ isDarkMode, toggleDarkMode }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);