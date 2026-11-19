// Set a new password after following the reset email
// (screen ResetPassword at /reset-password, see app/navigation/linking.js).
//
// Supabase sends the user back to the redirect URL with the recovery session
// in the address:
//   …/reset-password#access_token=…&refresh_token=…&type=recovery   (default)
//   …/reset-password?code=…                                          (PKCE)
//   …/reset-password#error=…&error_description=…                     (expired)
// This screen turns that into a session, asks for the new password, then signs
// out so the user signs in normally with it.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Linking from 'expo-linking';
import supabase from './supabase';
import AuthShell, { authStyles as a, AUTH_PLACEHOLDER } from '../components/layout/AuthShell';

const MIN_PASSWORD_LENGTH = 8; // same rule as SignUp

type Phase = 'checking' | 'ready' | 'saving' | 'done' | 'error';

// Query and hash parameters of a URL, hash winning.
function authParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const [beforeHash, hash = ''] = url.split('#');
  const query = beforeHash.split('?')[1] || '';
  for (const part of [query, hash]) {
    new URLSearchParams(part).forEach((v, k) => { out[k] = v; });
  }
  return out;
}

// Phones: when the app is already open, the link event can fire before this
// screen mounts (React Navigation handles that same event). Remember the last
// reset link from app start so it is not missed.
let lastResetLink: string | null = null;
if (Platform.OS !== 'web') {
  Linking.addEventListener('url', ({ url }) => {
    if (url.includes('reset-password')) lastResetLink = url;
  });
}

export default function UpdatePassword({ navigation }: { navigation?: any }) {
  const linkUrl = Linking.useURL();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 1500);
    return () => clearTimeout(t);
  }, []);
  // The reset link if we have it; after a short wait, carry on without one
  // (falls back to an existing recovery session, else shows the error).
  const url = linkUrl?.includes('reset-password')
    ? linkUrl
    : lastResetLink ?? (waited ? linkUrl ?? '' : null);

  const [phase, setPhase] = useState<Phase>('checking');
  const [message, setMessage] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (url === null || handled.current === url) return;
    handled.current = url;

    (async () => {
      const p = authParams(url || '');
      try {
        if (p.error_description || p.error) {
          throw new Error((p.error_description || p.error).replace(/\+/g, ' '));
        }
        if (p.access_token && p.refresh_token) {
          const { error } = await supabase.auth.setSession({
            access_token: p.access_token,
            refresh_token: p.refresh_token,
          });
          if (error) throw error;
        } else if (p.code) {
          const { error } = await supabase.auth.exchangeCodeForSession(p.code);
          if (error) throw error;
        } else {
          // No tokens (e.g. the page was refreshed after they were read):
          // carry on only if the recovery session is still there.
          const { data } = await supabase.auth.getSession();
          if (!data.session) throw new Error('This reset link is invalid or has expired.');
        }

        // Keep the tokens out of the browser history and address bar.
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.history.replaceState(null, '', window.location.pathname);
        }
        setPhase('ready');
      } catch (e) {
        setMessage(`${(e as Error).message} Request a new link from "Forgot password" on the sign-in page.`);
        setPhase('error');
      }
    })();
  }, [url]);

  const handleSubmit = async () => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setMessage(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setMessage('Passwords do not match.');
      return;
    }
    setMessage('');
    setPhase('saving');
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setMessage(error.message);
      setPhase('ready');
      return;
    }
    await supabase.auth.signOut();
    setPhase('done');
  };

  const goToSignIn = () => navigation?.replace('SignIn');

  return (
    <AuthShell title="New password" subtitle="Choose a new password for your L-Track account.">
      {phase === 'checking' && (
        <View style={{ alignItems: 'center', paddingVertical: 8 }}>
          <ActivityIndicator size="large" color="#93c5fd" />
          <Text style={[a.hint, { marginTop: 12, marginBottom: 0 }]}>Checking your reset link…</Text>
        </View>
      )}

      {phase === 'error' && (
        <>
          <Text style={a.error}>{message}</Text>
          <TouchableOpacity style={a.button} onPress={goToSignIn} accessibilityRole="button">
            <Text style={a.buttonText}>Go to sign in</Text>
          </TouchableOpacity>
        </>
      )}

      {phase === 'done' && (
        <>
          <Text style={a.success}>Your password has been changed. Sign in with your new password.</Text>
          <TouchableOpacity style={a.button} onPress={goToSignIn} accessibilityRole="button">
            <Text style={a.buttonText}>Go to sign in</Text>
          </TouchableOpacity>
        </>
      )}

      {(phase === 'ready' || phase === 'saving') && (
        <>
          <Text style={a.label}>New password</Text>
          <TextInput
            style={a.input}
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
            placeholderTextColor={AUTH_PLACEHOLDER}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            value={password}
            onChangeText={setPassword}
            editable={phase === 'ready'}
          />
          <Text style={a.label}>Confirm password</Text>
          <TextInput
            style={a.input}
            placeholder="Type it again"
            placeholderTextColor={AUTH_PLACEHOLDER}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            onSubmitEditing={handleSubmit}
            editable={phase === 'ready'}
          />
          {!!message && <Text style={a.error}>{message}</Text>}
          <TouchableOpacity
            style={[a.button, phase === 'saving' && a.buttonDisabled]}
            onPress={handleSubmit}
            disabled={phase === 'saving'}
            accessibilityRole="button"
          >
            <Text style={a.buttonText}>{phase === 'saving' ? 'Saving…' : 'Update password'}</Text>
          </TouchableOpacity>
        </>
      )}
    </AuthShell>
  );
}
