// Polyfill for structuredClone (Hermes fallback)
if (typeof structuredClone === 'undefined') {
  global.structuredClone = (obj) => JSON.parse(JSON.stringify(obj));
}
import 'react-native-get-random-values';
import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image, LogBox, Linking, Modal, ScrollView, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn, FadeOut, useSharedValue, withRepeat, withTiming, interpolateColor } from 'react-native-reanimated';
import AppNavigator from './AppNavigator';
import { UserProvider } from './context/UserContext';
import { ThemeProvider } from './ThemeContext'; 
import * as Font from 'expo-font';
import { PrivacyPolicyText } from './PrivacyPolicy';
import { SafeAreaView } from 'react-native-safe-area-context';

const AnimatedGradient = Animated.createAnimatedComponent(LinearGradient);

LogBox.ignoreLogs([
  'expo-notifications: Android Push notifications (remote notifications) functionality provided by expo-notifications was removed from Expo Go with the release of SDK 53. Use a development build instead of Expo Go. Read more at https://docs.expo.dev/develop/development-builds/introduction/.',
]);

// Opened at a specific page (a refresh, bookmark, typed address or a
// school360:// link such as reset-password): skip the welcome screen and go
// straight there. "/" and a plain app start still show it.
const openedAtWebPage = () =>
  Platform.OS === 'web' && typeof window !== 'undefined' && window.location.pathname !== '/';

export default function App() {
  const [showNavigator, setShowNavigator] = useState(openedAtWebPage);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    Linking.getInitialURL().then((url) => {
      if (url && /^school360:\/\/[^?#/]+/.test(url)) setShowNavigator(true);
    }).catch(() => {});
  }, []);
  const progress = useSharedValue(0);
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const [privacyVisible, setPrivacyVisible] = useState(false); // Modal state

  // TODO: Get userId from your auth logic or context
  const userId = null; // Replace with actual user id

  useEffect(() => {
    (async () => {
      await Font.loadAsync({
        'CalifornianFB': require('../assets/fonts/californian-fb.ttf'),
      });
      setFontsLoaded(true);
    })();
    progress.value = withRepeat(
      withTiming(1, { duration: 8000 }),
      -1,
      true
    );
  }, []);

  if (!fontsLoaded) {
    return null;
  }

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

  // Helper to render styled privacy policy
  const renderPrivacyPolicy = () => {
    // Headings to highlight
    const headings = [
      'Introduction',
      'Information Collected',
      'How Data is Used',
      'Third-Party Sharing',
      'User Rights',
      'Security Measures',
      'Children’s Policy',
      'Contact Information'
    ];
    // Regex for email and phone
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const phoneRegex = /\+\d{9,}/g;

    // Split by lines
    return PrivacyPolicyText.split('\n').map((line, idx) => {
      const trimmed = line.trim();
      if (headings.includes(trimmed)) {
        return (
          <Text key={idx} style={[styles.modalHeading, { color: '#1C6EB6' }]}>
            {trimmed}
          </Text>
        );
      }
      // Highlight email and phone
      let parts = [];
      let lastIdx = 0;
      let match;
      let regex = new RegExp(`${emailRegex.source}|${phoneRegex.source}`, 'g');
      while ((match = regex.exec(line)) !== null) {
        if (match.index > lastIdx) {
          parts.push(<Text key={lastIdx}>{line.slice(lastIdx, match.index)}</Text>);
        }
        parts.push(
          <Text key={match.index} style={{ color: '#1C6EB6' }}>
            {match[0]}
          </Text>
        );
        lastIdx = match.index + match[0].length;
      }
      if (lastIdx < line.length) {
        parts.push(<Text key={lastIdx + 1000}>{line.slice(lastIdx)}</Text>);
      }
      if (parts.length > 0) {
        return (
          <Text key={idx} style={styles.modalText}>
            {parts}
          </Text>
        );
      }
      // Default
      return (
        <Text key={idx} style={styles.modalText}>
          {line}
        </Text>
      );
    });
  };

  return (
    <AnimatedGradient
      colors={gradientColors}
      locations={[0, 0.5, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={styles.container}
    >
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.safeFill}>
      <ScrollView contentContainerStyle={styles.splashContent} showsVerticalScrollIndicator={false}>
      <Animated.View entering={FadeIn.duration(800)} exiting={FadeOut}>
        {Platform.OS === 'web' ? (
          <img
            src="https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png"
            style={{
              width: 250,
              height: 250,
              marginBottom: 24,
              marginTop: 40,
              objectFit: 'contain',
              borderRadius: 0,
              display: 'block'
            }}
            alt="Logo"
          />
        ) : (
          <Image
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png' }}
            style={styles.logo}
          />
        )}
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

      </ScrollView>
      </SafeAreaView>

      {/* Privacy Policy Modal */}
      <Modal
        visible={privacyVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setPrivacyVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <ScrollView contentContainerStyle={{ padding: 16 }}>
              <Text style={styles.modalTitle}>Privacy Policy</Text>
              {renderPrivacyPolicy()}
            </ScrollView>
            <TouchableOpacity
              style={styles.closeButton}
              onPress={() => setPrivacyVisible(false)}
            >
              <Text style={styles.closeButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add Privacy Policy link at the bottom */}
      <View style={styles.privacyContainer}>
        <Text
          style={styles.privacyText}
          onPress={() => setPrivacyVisible(true)}
        >
          Privacy Policy
        </Text>
      </View>
    </AnimatedGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeFill: {
    flex: 1,
    alignSelf: 'stretch',
  },
  splashContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  logo: {
    width: 250,         
    height: 250,          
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
  privacyContainer: {
    position: 'absolute',
    bottom: 24,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  privacyText: {
    color: '#FFFFFF',
    textDecorationLine: 'underline',
    fontSize: 14,
    opacity: 0.8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderRadius: 16,
    width: '90%',
    maxHeight: '80%',
    paddingBottom: 12,
    overflow: 'hidden',
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 12,
    color: '#1C6EB6',
    textAlign: 'center',
  },
  modalText: {
    fontSize: 15,
    color: '#222',
    lineHeight: 22,
  },
  modalHeading: {
    fontSize: 17,
    fontWeight: '700',
    marginTop: 18,
    marginBottom: 4,
  },
  closeButton: {
    alignSelf: 'center',
    marginTop: 8,
    backgroundColor: '#1C6EB6',
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 8,
  },
  closeButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 16,
  },
});
