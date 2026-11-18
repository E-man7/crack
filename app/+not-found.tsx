import { useEffect } from 'react';
import { Text, View, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import supabase from './supabase';
import Screen from '../components/layout/Screen';

export default function NotFound() {
  const router = useRouter();

  useEffect(() => {
    const handleDeepLink = async ({ url }: { url: string }) => {
      try {
        // Handle both direct deep links and web fallback
        if (url.includes('school360://reset-password')) {
          const token = new URL(url).searchParams.get('token');
          if (!token) {
            Alert.alert('Error', 'No token found in reset-password link (location: reset-password handler)');
            return;
          }
          router.replace({
            pathname: '/UpdatePassword',
            params: { token }
          });
        }
        // Handle Supabase auth callback URL
        else if (url.includes('access_token')) {
          const accessToken = url.split('access_token=')[1]?.split('&')[0];
          const refreshToken = url.split('refresh_token=')[1]?.split('&')[0];
          if (!accessToken || !refreshToken) {
            Alert.alert('Error', 'Missing access or refresh token in callback URL (location: supabase callback handler)');
            return;
          }
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken
          });

          if (error) {
            Alert.alert('Error', `Failed to set session (location: supabase setSession): ${error.message}`);
            return;
          }

          router.replace('/UpdatePassword');
        }
      } catch (error) {
        Alert.alert('Error', 'Invalid reset link (location: catch block): ' + (error as Error).message);
      }
    };

    // Check if app was launched from a deep link
    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink({ url });
    });

    // Listen for incoming links
    const subscription = Linking.addEventListener('url', handleDeepLink);

    return () => {
      subscription.remove();
    };
  }, []);

  return (
    <Screen background="#FFFFFF">
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text>Loading...</Text>
    </View>
    </Screen>
  );
}