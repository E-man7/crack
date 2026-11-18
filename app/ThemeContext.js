import React, { createContext, useContext, useState, useEffect } from 'react';
import { useColorScheme } from 'react-native';
import supabase from './supabase';

const ThemeContext = createContext();

export const ThemeProvider = ({ children, userId }) => {
  const [themePreference, setThemePreference] = useState('light'); // 'light' | 'dark' | 'system'

  // Load preference from Supabase
  useEffect(() => {
    if (!userId) return;
    const fetchPreference = async () => {
      const { data, error } = await supabase
        .from('user_preferences')
        .select('theme_preference')
        .eq('user_id', userId)
        .single();
      if (!error && data?.theme_preference) {
        setThemePreference(data.theme_preference);
      }
    };
    fetchPreference();
  }, [userId]);

  // Save preference to Supabase
  const toggleTheme = async () => {
    const newTheme =
      themePreference === 'light'
        ? 'dark'
        : themePreference === 'dark'
        ? 'light'
        : 'light'; // fallback for 'system'
    setThemePreference(newTheme);
    if (userId) {
      await supabase
        .from('user_preferences')
        .upsert({
          user_id: userId,
          theme_preference: newTheme,
          updated_at: new Date().toISOString(),
        });
    }
  };

  // 'system' follows the phone's own light/dark setting.
  const deviceScheme = useColorScheme();
  const isDarkMode = themePreference === 'dark' || (themePreference === 'system' && deviceScheme === 'dark');

  return (
    <ThemeContext.Provider value={{ isDarkMode, themePreference, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);