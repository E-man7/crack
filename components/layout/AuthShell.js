// Page frame for the small auth pages (Forgot password, Reset password) so
// they match Sign in / Sign up: dark page, logo, title, glass card capped at
// 380 px and centred. Field styles are exported so the pages look the same.
import React from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Screen from './Screen';

const LOGO_URI = 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png';
const PAGE_BG = '#111827';

export default function AuthShell({ title, subtitle, children, footer }) {
  return (
    <Screen background={PAGE_BG} statusBarStyle="light" keyboard>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Image source={{ uri: LOGO_URI }} style={styles.logo} accessibilityLabel="L-Track logo" />
        <Text style={styles.title} accessibilityRole="header">{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        <View style={styles.card}>{children}</View>
        {footer}
      </ScrollView>
    </Screen>
  );
}

export const authStyles = StyleSheet.create({
  label: { color: '#d1d5db', fontSize: 15, marginBottom: 8, marginLeft: 4 },
  input: {
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    borderRadius: 9999,
    paddingHorizontal: 20,
    paddingVertical: 14,
    fontSize: 16,
    color: '#111827',
    marginBottom: 16,
  },
  button: {
    width: '100%',
    backgroundColor: '#2563eb',
    borderRadius: 9999,
    paddingVertical: 15,
    alignItems: 'center',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  error: { color: '#fca5a5', marginBottom: 14, fontSize: 14, lineHeight: 20 },
  success: { color: '#86efac', marginBottom: 14, fontSize: 14, lineHeight: 20 },
  hint: { color: '#d1d5db', marginBottom: 14, fontSize: 14, lineHeight: 20 },
  link: { color: '#93c5fd', fontWeight: '700', fontSize: 15, textAlign: 'center', marginTop: 20 },
});

export const AUTH_PLACEHOLDER = '#6b7280';

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 32,
  },
  logo: { width: 120, height: 120, marginBottom: 12 },
  title: { color: '#fff', fontSize: 28, fontWeight: '700', textAlign: 'center' },
  subtitle: { color: '#d1d5db', fontSize: 16, textAlign: 'center', marginTop: 6, maxWidth: 380 },
  card: {
    width: '100%',
    maxWidth: 380,
    marginTop: 24,
    padding: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    backgroundColor: 'rgba(255,255,255,0.08)',
    ...(Platform.OS === 'web' ? { boxShadow: '0 8px 32px rgba(31, 38, 135, 0.37)' } : {}),
  },
});
