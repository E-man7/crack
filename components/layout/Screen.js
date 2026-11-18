// Root wrapper for every screen.
//  - Keeps content clear of the status bar / notch / camera cut-out (and the
//    home indicator or Android navigation bar when `bottom` is set), on iOS AND
//    Android. react-native's own SafeAreaView only pads on iOS, and Android
//    (Expo SDK 54) always draws edge-to-edge behind the status bar.
//  - Paints the area behind the status bar (`topColor`, defaults to the
//    screen background) and picks readable status-bar icons for it.
//  - Optional keyboard avoidance and a centred maximum content width for
//    tablets / web.
import React, { createContext, useContext } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import FocusAwareStatusBar from './FocusAwareStatusBar';
import { statusBarStyleFor } from '../../utils/statusBar';
import { useTheme } from '../../app/ThemeContext';

export const SCREEN_BG = { light: '#F8F9FA', dark: '#181A20' };

// A screen rendered inside another screen (e.g. a dashboard embedded in a
// management page) must not add the status-bar inset a second time.
const InsideScreen = createContext(false);

export default function Screen({
  children,
  background,          // screen background (defaults to theme)
  topColor,            // colour behind the status bar (defaults to background)
  statusBarStyle,      // 'light' | 'dark' to override the automatic choice
  // Keep clear of the home indicator / Android nav bar. The native view only
  // pads where it really overlaps them, so this is a no-op above a tab bar.
  bottom = true,
  keyboard = false,    // move content up when the keyboard opens
  maxWidth,            // centre content at this width on large screens
  style,               // style for the content container
  testID,
}) {
  const theme = useTheme();
  const isDark = !!theme?.isDarkMode;
  const bg = background || (isDark ? SCREEN_BG.dark : SCREEN_BG.light);
  const top = topColor || bg;
  const insets = useSafeAreaInsets();
  const nested = useContext(InsideScreen);

  if (nested) {
    return (
      <View style={[styles.fill, { backgroundColor: bg }, maxWidth ? { width: '100%', maxWidth, alignSelf: 'center' } : null, style]} testID={testID}>
        {children}
      </View>
    );
  }

  const edges = ['left', 'right', ...(bottom ? ['bottom'] : [])];

  let content = (
    <View style={[styles.fill, maxWidth ? { width: '100%', maxWidth, alignSelf: 'center' } : null, style]}>
      {children}
    </View>
  );
  if (keyboard) {
    content = (
      <KeyboardAvoidingView
        style={styles.fill}
        // Android is edge-to-edge, so the window no longer resizes for the
        // keyboard by itself; padding works on both platforms.
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
      >
        {content}
      </KeyboardAvoidingView>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: bg }]} testID={testID}>
      <FocusAwareStatusBar style={statusBarStyle || statusBarStyleFor(top, isDark ? 'light' : 'dark')} />
      {/* Area behind the status bar / notch */}
      <View style={{ height: insets.top, backgroundColor: top }} />
      <SafeAreaView edges={edges} style={styles.fill}>
        <InsideScreen.Provider value>{content}</InsideScreen.Provider>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
