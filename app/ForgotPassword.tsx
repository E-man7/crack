import { useState } from 'react';
import { Text, TextInput, TouchableOpacity, Platform, ActivityIndicator } from 'react-native';
import supabase from './supabase';
import AuthShell, { authStyles as a, AUTH_PLACEHOLDER } from '../components/layout/AuthShell';

// Where the reset email sends the user (ResetPassword screen, /reset-password):
//   web    → https://<this site>/reset-password
//   phones → school360://reset-password
// Both must be listed under Supabase → Authentication → URL Configuration →
// Redirect URLs, or Supabase falls back to the Site URL.
// (Not Linking.createURL: in release builds it yields school360:///reset-password,
// which neither the Android intent filter nor the allow-list matches.)
const resetRedirectUrl = () =>
  Platform.OS === 'web' && typeof window !== 'undefined'
    ? `${window.location.origin}/reset-password`
    : 'school360://reset-password';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPassword({ navigation }: { navigation?: any }) {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const handleReset = async () => {
    if (sending) return;
    const address = email.trim();
    if (!EMAIL_RE.test(address)) {
      setError('Enter the email address of your account.');
      return;
    }
    setError('');
    setSending(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(address, {
      redirectTo: resetRedirectUrl(),
    });
    setSending(false);
    if (resetError) setError(resetError.message);
    else setSent(true);
  };

  return (
    <AuthShell
      title="Forgot password"
      subtitle="We'll email you a link to set a new password."
      footer={
        // Sign-in lives in the React Navigation stack (app/AppNavigator.js).
        <TouchableOpacity onPress={() => navigation?.navigate('SignIn')} accessibilityRole="link">
          <Text style={a.link}>Back to sign in</Text>
        </TouchableOpacity>
      }
    >
      {sent ? (
        <Text style={a.success}>
          If an account uses {email.trim()}, a reset link is on its way. Check your inbox and spam folder.
        </Text>
      ) : (
        <>
          <Text style={a.label} nativeID="forgot-email-label">Email</Text>
          <TextInput
            style={a.input}
            placeholder="you@example.com"
            placeholderTextColor={AUTH_PLACEHOLDER}
            accessibilityLabelledBy="forgot-email-label"
            value={email}
            onChangeText={(v) => { setEmail(v); if (error) setError(''); }}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={handleReset} // Enter on desktop, "send" on phones
            editable={!sending}
          />
          {!!error && <Text style={a.error}>{error}</Text>}
          <TouchableOpacity
            style={[a.button, sending && a.buttonDisabled]}
            onPress={handleReset}
            disabled={sending}
            accessibilityRole="button"
          >
            {sending ? <ActivityIndicator color="#fff" /> : <Text style={a.buttonText}>Send reset link</Text>}
          </TouchableOpacity>
        </>
      )}
    </AuthShell>
  );
}
