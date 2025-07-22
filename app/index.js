// Polyfill for structuredClone (Hermes fallback)
if (typeof structuredClone === 'undefined') {
  global.structuredClone = (obj) => JSON.parse(JSON.stringify(obj));
}

// Polyfill for crypto.getRandomValues (React Native fallback)
if (typeof global.crypto === 'undefined') {
  global.crypto = {};
}
if (typeof global.crypto.getRandomValues === 'undefined') {
  global.crypto.getRandomValues = (array) => {
    for (let i = 0; i < array.length; i++) {
      array[i] = Math.floor(Math.random() * 256);
    }
    return array;
  };
}

import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image, LogBox } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn, FadeOut, useSharedValue, withRepeat, withTiming, interpolateColor } from 'react-native-reanimated';
import AppNavigator from './AppNavigator';
import { UserProvider } from './context/UserContext';
import { ThemeProvider } from './ThemeContext'; // Adjust path if needed

const AnimatedGradient = Animated.createAnimatedComponent(LinearGradient);

LogBox.ignoreLogs([
  'expo-notifications: Android Push notifications (remote notifications) functionality provided by expo-notifications was removed from Expo Go with the release of SDK 53. Use a development build instead of Expo Go. Read more at https://docs.expo.dev/develop/development-builds/introduction/.',
]);

export default function App() {
  const [showNavigator, setShowNavigator] = useState(false);
  const progress = useSharedValue(0);

  // TODO: Get userId from your auth logic or context
  const userId = null; // Replace with actual user id

  useEffect(() => {
    progress.value = withRepeat(
      withTiming(1, { duration: 8000 }),
      -1,
      true
    );
  }, []);

  if (showNavigator) {
    return (
      <UserProvider>
        <ThemeProvider userId={userId}>
          <AppNavigator />
        </ThemeProvider>
      </UserProvider>
    );
  }

  const gradientColors = [
    interpolateColor(
      progress.value,
      [0, 1],
      ['#205072', '#1a4369']
    ),
    interpolateColor(
      progress.value,
      [0, 1],
      ['#1D5FA3', '#1a4b8a']
    ),
    interpolateColor(
      progress.value,
      [0, 1],
      ['#143865', '#0e2a4a']
    )
  ];

  return (
    <AnimatedGradient
      colors={gradientColors}
      locations={[0, 0.5, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={styles.container}
    >
      <Animated.View entering={FadeIn.duration(800)} exiting={FadeOut}>
        <Image
          source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360//plain.png' }}
          style={styles.logo}
        />
      </Animated.View>

      <Text style={styles.title}>Welcome to L-Track</Text>
      <Text style={styles.subtitle}>Efficiency Meets Education</Text>

      <StatusBar style="light" />

      <Animated.View entering={FadeIn.delay(400).duration(800)}>
        <TouchableOpacity 
          style={styles.button} 
          onPress={() => setShowNavigator(true)}
          activeOpacity={0.7}
        >
          <Text style={styles.buttonText}>Get Started</Text>
        </TouchableOpacity>
      </Animated.View>
    </AnimatedGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  logo: {
    width: 350,         
    height: 350,          
    marginBottom: 24,
    marginTop: 40,
  },
  title: {
    fontSize: 32,
    fontWeight: '700',
    marginBottom: 12,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.3)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  subtitle: {
    fontSize: 18,
    marginBottom: 40,
    color: 'rgba(255,255,255,0.9)',
    letterSpacing: 0.5,
  },
  button: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 40,
    paddingVertical: 15,
    borderRadius: 30,
    shadowColor: '#0E294A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 8,
  },
  buttonText: {
    color: '#1C6EB6',
    fontSize: 18,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
      navigator.serviceWorker.register('/service-worker.js')
          .then((registration) => {
              console.log('Service Worker registered with scope:', registration.scope);
          })
          .catch((error) => {
              console.error('Service Worker registration failed:', error);
          });
  });
}