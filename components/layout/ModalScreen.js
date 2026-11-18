// Full-screen modal that behaves like <Screen>: content stays clear of the
// status bar, notch and home indicator / navigation bar on iOS and Android,
// and the status-bar icons stay readable on the modal's background.
//
// Use `transparent` for dialogs and bottom sheets: the backdrop then covers
// the whole screen (including behind the status bar) and the children get
// correct safe-area insets from useSafeAreaInsets().
import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { statusBarStyleFor } from '../../utils/statusBar';
import { useTheme } from '../../app/ThemeContext';

export default function ModalScreen({
  visible,
  onRequestClose,
  animationType = 'slide',
  transparent = false,
  background,
  statusBarStyle,
  keyboard = true,
  children,
  style,
}) {
  const theme = useTheme();
  const isDark = !!theme?.isDarkMode;
  const bg = background || (isDark ? '#23262F' : '#FFFFFF');

  const body = keyboard ? (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
      {children}
    </KeyboardAvoidingView>
  ) : children;

  return (
    <Modal
      visible={visible}
      onRequestClose={onRequestClose}
      animationType={animationType}
      transparent={transparent}
      // Draw under the system bars on Android so insets below are exact.
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
    >
      <SafeAreaProvider>
        {transparent ? (
          <View style={[styles.fill, style]}>
            <StatusBar style={statusBarStyle || 'light'} translucent />
            {body}
          </View>
        ) : (
          <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={[styles.fill, { backgroundColor: bg }, style]}>
            <StatusBar style={statusBarStyle || statusBarStyleFor(bg, isDark ? 'light' : 'dark')} translucent />
            {body}
          </SafeAreaView>
        )}
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
